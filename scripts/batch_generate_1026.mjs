#!/usr/bin/env node
/* Phase 2 CLIバッチ生成。
 *
 * ローカルのKanjiVG SVG（既定 data/kanjivg/）へ Phase 1 と同一の幾何エンジン
 * （studio/core.js）と exception_guard_v2 を適用し、学年別レシピJSONを生成する。
 * メタデータ付与（enrich_metadata.mjs）と品質判定（quality_check.mjs）まで含む。
 *
 * 使い方:
 *   node scripts/batch_generate_1026.mjs [--kanjivg-dir DIR] [--out-dir DIR]
 *        [--grades 1,2,...] [--cap 8] [--mock]
 * --mock はデモ22字だけを対象にする動作テスト用（出力先を分けること）。
 * KanjiVGディレクトリが無い環境では --mock 時に内蔵の簡易モックSVGで実行する。
 *
 * 出力（既定 data/recipes/）:
 *   grade1.json 〜 grade6.json   学年別レシピ（EXEMPT・自動除外は含まない）
 *   excluded_log.json            EXEMPT／自動除外／候補なし字のログ
 *   manifest.json                件数・Tier/エンジン内訳・品質内訳・ファイルハッシュ
 * 品質判定の詳細は validate_dataset.mjs が quality_report.json へ出す。
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  Core, ROOT, readJson, writeJson, sha256, canonical, candidateKey,
  loadGrades, loadKanjiRecords, parseKanjiVgSvg, DATASET_META,
} from './lib_dataset.mjs';
import { enrichRecipe, loadWordbanks } from './enrich_metadata.mjs';
import { assessRecipe } from './quality_check.mjs';

const DEMO_CHARS = [...'黒女末里博才者好考和天糸春道神令北反口母'];

function parseArgs(argv) {
  const args = { kanjivgDir: path.join(ROOT, 'data', 'kanjivg'), outDir: path.join(ROOT, 'data', 'recipes'), grades: [1, 2, 3, 4, 5, 6], cap: 8, mock: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--kanjivg-dir') args.kanjivgDir = path.resolve(argv[++i]);
    else if (a === '--out-dir') args.outDir = path.resolve(argv[++i]);
    else if (a === '--grades') args.grades = argv[++i].split(',').map(Number);
    else if (a === '--cap') args.cap = Number(argv[++i]);
    else if (a === '--mock') args.mock = true;
    else throw new Error(`不明な引数: ${a}`);
  }
  return args;
}

/* KanjiVG未配置環境用の簡易モック（作・春・黒の骨格だけを模したSVG） */
function mockRecords() {
  const svg = (char, strokes) => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:kvg="https://kanjivg.tagaini.net" viewBox="0 0 109 109">` +
    `<g id="kvg:StrokePaths_mock"><g kvg:element="${char}">` +
    strokes.map((d) => `<path d="${d}"/>`).join('') + '</g></g></svg>';
  const defs = [
    ['作', 2, ['M35,14C30,32 24,44 13,58', 'M28,41C28,55 28,75 28,93', 'M61,12C57,26 52,38 44,47',
      'M57,32C66,31 76,29 87,27', 'M68,34C68,50 68,75 68,97', 'M73,53C80,52 88,51 93,50', 'M73,73C82,72 90,71 97,70']],
    ['春', 2, ['M20,30C35,26 70,24 90,27', 'M54,14C48,30 38,42 24,52', 'M54,14C62,28 74,40 88,48',
      'M28,46C45,43 68,42 84,44', 'M35,60C50,57 68,56 80,58', 'M38,62C38,75 38,88 38,96',
      'M38,79C50,77 64,77 76,78', 'M76,62C76,75 76,88 76,96', 'M38,96C52,94 66,94 76,96']],
    ['黒', 2, ['M30,25C45,22 65,21 80,23', 'M32,25C32,38 32,48 32,56', 'M80,23C80,36 80,47 80,55',
      'M32,42C48,40 66,39 80,41', 'M56,16C56,35 56,55 56,72', 'M30,56C47,54 66,53 82,55',
      'M35,78C37,84 39,88 41,92', 'M50,80C51,86 52,90 53,94', 'M64,80C66,86 68,90 70,93', 'M78,78C80,84 83,88 86,91']],
  ];
  return defs.map(([ch, g, strokes]) => parseKanjiVgSvg(svg(ch, strokes), g));
}

function countBy(items, fn) {
  const out = {};
  for (const it of items) { const k = fn(it); out[k] = (out[k] || 0) + 1; }
  return out;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const { grades, gradeOf, allowedByGrade } = loadGrades();
  const guard = readJson(path.join(ROOT, 'data', 'exception_guard_v2.json'));
  const wordbanks = loadWordbanks();
  const manualDefs = readJson(path.join(ROOT, 'data', 'manual_recipes.json')).recipes;

  let records;
  let missing = [];
  if (args.mock && !fs.existsSync(args.kanjivgDir)) {
    records = mockRecords();
    console.log('モックSVG（内蔵3字）で実行します');
  } else {
    ({ records, missing } = loadKanjiRecords({ kanjivgDir: args.kanjivgDir, grades, gradeOf }));
    if (missing.length) console.log(`WARN KanjiVG欠け ${missing.length}字: ${missing.join('')}`);
    if (args.mock) {
      records = records.filter((r) => DEMO_CHARS.includes(r[0]));
      console.log(`モック実行: デモ${records.length}字`);
    }
  }
  records = records.filter((r) => args.grades.includes(r[1]));

  const byGrade = new Map(args.grades.map((g) => [g, []]));
  const qualityByGrade = new Map(args.grades.map((g) => [g, []]));
  const excluded = [];
  const noCandidateChars = [];
  const charsWithRecipes = new Set();
  const seenCandidateKeys = new Set();
  const seenSignatures = new Set();
  const warnings = [];

  for (const rec of records) {
    const K = Core.makeKanji(rec);
    const candidates = Core.detectCandidates(K, guard, args.cap);
    // 候補なし字への手作りレシピ（data/manual_recipes.json）を末尾へ追加。
    // 既存候補の順序・ID採番は変えない。
    for (const def of manualDefs.filter((d) => d.char === K.char)) {
      const cand = Core.buildManualCandidate(K, guard, def.engineId, def.targetIdx, def.opts || {});
      if (!cand) {
        warnings.push(`手作りレシピ生成不可: ${def.char} ${def.engineId}`);
        continue;
      }
      cand.label = def.label;
      cand.score = 90;
      cand._manual = def;
      candidates.push(cand);
    }
    if (!candidates.length) {
      noCandidateChars.push({ char: K.char, grade: K.grade, reason: '候補なし' });
      continue;
    }
    let seq = 0;
    let included = 0;
    for (const cand of candidates) {
      const key = candidateKey(cand);
      if (cand.tier === 'EXEMPT') {
        excluded.push({
          char: K.char, grade: K.grade, engineId: cand.engineId, label: cand.label,
          tier: 'EXEMPT', reason: '例外ガードEXEMPT（許容字形）',
          matchedRules: cand.matchedRules.map((r) => r.id), key,
        });
        continue;
      }
      if (seenCandidateKeys.has(key)) {
        excluded.push({ char: K.char, grade: K.grade, engineId: cand.engineId, label: cand.label, tier: cand.tier, reason: '重複候補', key });
        continue;
      }
      seenCandidateKeys.add(key);
      const built = Core.buildRecipe(K, cand, {
        seq: seq + 1, guardVersion: guard.meta.version,
        tierOverride: cand._manual?.tierOverride,
      });
      if (!built.recipe) {
        excluded.push({ char: K.char, grade: K.grade, engineId: cand.engineId, label: cand.label, tier: cand.tier, reason: built.error || 'レシピ生成不可', key });
        continue;
      }
      const sentenceFallback = !wordbanks[K.grade]?.[K.char];
      const recipe = enrichRecipe(built.recipe, {
        label: cand.label, wordbanks, allowedByGrade, warnings,
      });
      const quality = assessRecipe(recipe, {
        score: cand.score, label: cand.label, sentenceFallback,
        manual: !!cand._manual,
      });
      const signature = K.char + '|' + cand.engineId + '|' +
        sha256(canonical(recipe.mistakeStrokes.map((s) => [s.index, s.d, s.opacity ?? 1])));
      if (quality.level !== 'exclude' && seenSignatures.has(signature)) {
        quality.level = 'exclude';
        quality.reasons.push('同一誤字形状の重複');
      }
      seenSignatures.add(signature);
      if (quality.level === 'exclude') {
        excluded.push({
          char: K.char, grade: K.grade, engineId: cand.engineId, label: cand.label,
          tier: cand.tier, reason: quality.reasons.join('／'), key,
        });
        continue;
      }
      seq++;
      included++;
      recipe.id = Core.recipeId(K.char, seq);
      byGrade.get(K.grade).push(recipe);
      qualityByGrade.get(K.grade).push({
        id: recipe.id, char: K.char, grade: K.grade, engineId: cand.engineId,
        tier: recipe.tier, level: quality.level, reasons: quality.reasons,
        score: Math.round(cand.score * 10) / 10, label: cand.label, key,
        metrics: quality.metrics,
      });
      charsWithRecipes.add(K.char);
    }
    if (!included) {
      noCandidateChars.push({ char: K.char, grade: K.grade, reason: '採用可能な候補なし（EXEMPT・自動除外のみ）' });
    }
  }

  fs.mkdirSync(args.outDir, { recursive: true });
  const manifestGrades = {};
  let totalRecipes = 0;
  for (const g of args.grades) {
    const recipes = byGrade.get(g);
    const quality = qualityByGrade.get(g);
    totalRecipes += recipes.length;
    const data = {
      meta: {
        ...DATASET_META,
        grade: g,
        recipeCount: recipes.length,
        charCount: new Set(recipes.map((r) => r.char)).size,
        tierCount: countBy(recipes, (r) => r.tier),
        qualityCount: countBy(quality, (q) => q.level),
        note: '自動検品済みデータセット（docs/auto-review-report.md）。品質okは児童向け出題可、要検品は出題せずスタジオv3のバッチ検品で判断する。',
      },
      recipes,
      quality,
    };
    const file = path.join(args.outDir, `grade${g}.json`);
    const bytes = writeJson(file, data);
    manifestGrades[g] = {
      file: `grade${g}.json`, bytes, sha256: sha256(fs.readFileSync(file, 'utf8')),
      recipeCount: recipes.length,
      charCount: data.meta.charCount,
      tierCount: data.meta.tierCount,
      engineCount: countBy(recipes, (r) => r.engineId),
      qualityCount: data.meta.qualityCount,
    };
    console.log(`grade${g}.json: ${recipes.length}件 / ${data.meta.charCount}字 / ${(bytes / 1048576).toFixed(2)}MB ` +
      `(Tier1 ${data.meta.tierCount.TIER_1_TYPO || 0}・Tier2 ${data.meta.tierCount.TIER_2_CALLIGRAPHY || 0}・要検品 ${data.meta.qualityCount.review || 0})`);
  }

  const allQuality = [...qualityByGrade.values()].flat();
  const manifest = {
    meta: {
      ...DATASET_META,
      scope: args.mock ? 'mock' : 'grade1-6',
      kanjivgRelease: readJson(path.join(ROOT, 'data', 'kanjivg_manifest.json')).release,
      guardVersion: guard.meta.version,
      candidateCapPerChar: args.cap,
    },
    totalRecipes,
    charsWithRecipes: charsWithRecipes.size,
    tierCount: countBy(allQuality, (q) => q.tier),
    engineCount: countBy(allQuality, (q) => q.engineId),
    qualityCount: countBy(allQuality, (q) => q.level),
    qualityReasonCount: countBy(allQuality.flatMap((q) => q.reasons), (r) => r),
    excludedCount: excluded.length,
    excludedByReason: countBy(excluded, (e) => e.reason),
    noCandidateChars,
    grades: manifestGrades,
  };
  writeJson(path.join(args.outDir, 'manifest.json'), manifest, true);
  writeJson(path.join(args.outDir, 'excluded_log.json'), {
    meta: { ...DATASET_META, note: 'EXEMPT・自動除外・重複のログ。出題レシピには含めない。' },
    excluded,
    noCandidateChars,
  }, true);
  for (const w of warnings.slice(0, 10)) console.log('WARN ' + w);
  console.log(`合計 ${totalRecipes}件 / ${charsWithRecipes.size}字、除外${excluded.length}件、候補なし${noCandidateChars.length}字、要検品${manifest.qualityCount.review || 0}件`);
}

main();
