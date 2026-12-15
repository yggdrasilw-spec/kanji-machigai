#!/usr/bin/env node
/* Phase 2 品質自動バリデーション（CLIチェッカー）。
 *
 * data/recipes/grade1.json〜grade6.json と短文・ワードバンクを全件検査し、
 * data/recipes/quality_report.json と docs/phase2-quality-report.md を出す。
 * エラーが1件でもあれば終了コード1。
 *
 * 検査項目:
 *  1. スキーマ準拠（kanji_recipe_schema_v1）・ID重複・学年/画数/対象画の整合
 *  2. 1,026字の網羅率と候補なし字
 *  3. EXEMPT混入ゼロ・ガード判定とtierの一致
 *  4. Tier1/Tier2・エンジン内訳と偏り
 *  5. パス構文・NaN・枠外逸脱（morph 0.0/0.5/1.0）
 *  6. 変形量の過小・過大、doctorActionドラッグ距離
 *  7. メタデータ欠落、アドバイス重複、例文の配当外漢字・gradeSafe整合
 *  8. 短文セット・ワードバンクの学年範囲
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  Core, ROOT, readJson, writeJson, validateSchema, loadGrades,
  pathPoints, boundsOfPoints, sentenceKanji, gradeSafeSentence, canonical,
} from './lib_dataset.mjs';
import { assessRecipe } from './quality_check.mjs';
import { loadSentenceSets, validateSentenceSets } from './merge_sentences.mjs';
import { loadWordbanks } from './enrich_metadata.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const DATA_DIR = path.resolve(opt('--data-dir', path.join(ROOT, 'data', 'recipes')));
const REPORT_JSON = path.resolve(opt('--report', path.join(DATA_DIR, 'quality_report.json')));
const REPORT_MD = opt('--md', path.join(ROOT, 'docs', 'phase2-quality-report.md'));

const { grades, gradeOf, allowedByGrade } = loadGrades();
const schema = readJson(path.join(ROOT, 'schemas', 'kanji_recipe_schema_v1.json'));
const guard = readJson(path.join(ROOT, 'data', 'exception_guard_v2.json'));

const errors = [];
const warnings = [];
const err = (msg) => { if (errors.length < 200) errors.push(msg); };
const warn = (msg) => { if (warnings.length < 200) warnings.push(msg); };

const allRecipes = [];
const qualityRows = [];
const fileStats = {};
for (let g = 1; g <= 6; g++) {
  const file = path.join(DATA_DIR, `grade${g}.json`);
  if (!fs.existsSync(file)) { err(`grade${g}.json が無い`); continue; }
  const data = readJson(file);
  const recipes = data.recipes || [];
  fileStats[g] = {
    bytes: fs.statSync(file).size,
    recipeCount: recipes.length,
    charCount: new Set(recipes.map((r) => r.char)).size,
  };
  for (const r of recipes) allRecipes.push(r);
  // 同梱qualityと実レシピの対応
  const qIds = new Set((data.quality || []).map((q) => q.id));
  for (const r of recipes) if (!qIds.has(r.id)) err(`${r.id}: quality行が無い`);
  if ((data.quality || []).length !== recipes.length) {
    err(`grade${g}: quality件数 ${(data.quality || []).length} != レシピ件数 ${recipes.length}`);
  }
  for (const q of data.quality || []) qualityRows.push(q);
}

const seenIds = new Set();
const seenSignatures = new Set();
const charsWith = new Set();
const tierCount = {};
const engineCount = {};
const gradeTier = {};
let maxDeviation = -Infinity;
let reviewCount = 0;
const reviewReasons = {};
let fallbackSentences = 0;
let sentenceTotal = 0;

for (const r of allRecipes) {
  const label = `${r.id || '?'}(${r.char || '?'})`;
  const schemaErrs = validateSchema(r, schema, schema.$defs);
  if (schemaErrs.length) err(`${label} スキーマ: ${schemaErrs.slice(0, 3).join('; ')}`);
  if (seenIds.has(r.id)) err(`${label} ID重複`);
  seenIds.add(r.id);
  if (gradeOf.get(r.char) !== r.grade) err(`${label} 学年不一致（配当${gradeOf.get(r.char)}年）`);
  if (r.unicodeHex !== r.char.codePointAt(0).toString(16).padStart(4, '0')) err(`${label} unicodeHex不一致`);
  if (r.strokeCount !== r.baseStrokes.length) err(`${label} 画数不一致`);
  if (r.mistakeStrokes.length < r.strokeCount) err(`${label} mistakeStrokes不足`);
  for (const i of r.targetStrokeIndices) {
    if (i < 0 || i >= r.strokeCount + (r.virtualStrokes?.length || 0) + 1) err(`${label} 対象画範囲外 ${i}`);
  }
  if (r.tier === 'EXEMPT') err(`${label} EXEMPT混入`);
  charsWith.add(r.char);
  tierCount[r.tier] = (tierCount[r.tier] || 0) + 1;
  engineCount[r.engineId] = (engineCount[r.engineId] || 0) + 1;
  gradeTier[r.grade] = gradeTier[r.grade] || {};
  gradeTier[r.grade][r.tier] = (gradeTier[r.grade][r.tier] || 0) + 1;

  const signature = r.char + '|' + r.engineId + '|' + canonical(r.mistakeStrokes.map((s) => [s.index, s.d, s.opacity ?? 1]));
  if (seenSignatures.has(signature)) err(`${label} 同一誤字形状の重複`);
  seenSignatures.add(signature);

  // パス・枠外（morph 0 / 0.5 / 1）
  const mistakeByIndex = new Map(r.mistakeStrokes.map((s) => [s.index, s]));
  for (const s of [...r.baseStrokes, ...r.mistakeStrokes, ...(r.virtualStrokes || [])]) {
    if (/NaN|Infinity/.test(s.d)) err(`${label} パスにNaN/Infinity`);
    let pts;
    try { pts = pathPoints(s.d); } catch (e) { err(`${label} パス解析失敗: ${e.message}`); continue; }
    if (!pts.length || pts.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) {
      err(`${label} パス座標が有限でない`);
    }
    const dev = boundsOfPoints(pts);
    if (dev > maxDeviation) maxDeviation = dev;
    if (dev > 8) err(`${label} 枠外逸脱 ${dev.toFixed(1)}px`);
  }
  for (const base of r.baseStrokes) {
    const mis = mistakeByIndex.get(base.index);
    if (!mis || base.d === mis.d) continue;
    const a = Core.resample(pathPoints(base.d), Core.MORPH_N);
    const b = Core.resample(pathPoints(mis.d), Core.MORPH_N);
    const mid = a.map((p, i) => [(p[0] + b[i][0]) / 2, (p[1] + b[i][1]) / 2]);
    if (boundsOfPoints(mid) > 8) err(`${label} morph中間で枠外逸脱`);
  }

  // ガード再判定
  const ti = r.targetStrokeIndices.find((i) => i < r.strokeCount);
  const elements = [...new Set(r.targetStrokeIndices
    .filter((i) => i < r.strokeCount)
    .map((i) => r.baseStrokes[i].kvgElement).filter(Boolean))];
  const position = ti !== undefined ? r.baseStrokes[ti].kvgPosition : null;
  const g = Core.guardCheck(guard, {
    char: r.char, engineId: r.engineId, params: r.engineParams, elements, position,
  });
  if (g.tier === 'EXEMPT') err(`${label} ガード再判定でEXEMPT（${g.matched.map((m) => m.id).join(',')}）`);
  if (r.tier === 'TIER_1_TYPO' && g.tier === 'TIER_2_CALLIGRAPHY') {
    err(`${label} ガードはTier2なのにTier1で収録`);
  }
  if (r.guardCheck.checkedVersion !== guard.meta.version) warn(`${label} ガード版が古い`);

  // メタデータ
  const md = r.modeData || {};
  if (!md.strokeTap?.partPositionHint || !md.strokeTap?.categoryHint) err(`${label} ヒント欠落`);
  if (!md.doctor?.type || !md.doctor?.handleStart || !md.doctor?.handleEnd) err(`${label} doctor欠落`);
  if (md.doctor?.type?.startsWith('drag_')) {
    const d = Math.hypot(md.doctor.handleStart[0] - md.doctor.handleEnd[0],
      md.doctor.handleStart[1] - md.doctor.handleEnd[1]);
    if (d < 2) err(`${label} ドラッグ距離が短すぎる ${d.toFixed(1)}`);
  }
  const rp = md.redPen || {};
  if (!rp.adviceCorrect) err(`${label} adviceCorrect欠落`);
  const distractors = rp.adviceDistractors || [];
  if (distractors.length < 2) err(`${label} adviceDistractors不足`);
  if (new Set(distractors).size !== distractors.length) err(`${label} adviceDistractors重複`);
  if (distractors.includes(rp.adviceCorrect)) err(`${label} 正解アドバイスが誤答候補に混入`);
  for (const s of rp.sampleSentences || []) {
    sentenceTotal++;
    if (s.text[s.targetCharIndex] !== r.char) err(`${label} 例文の対象字位置不一致: ${s.text}`);
    const safe = gradeSafeSentence(s.text, r.grade, allowedByGrade);
    if (safe !== s.gradeSafe) err(`${label} gradeSafe判定不一致: ${s.text}`);
    if (!safe) err(`${label} 例文に配当外漢字: ${s.text}`);
    if (/<script|https?:|src=/.test(s.rubyHtml)) err(`${label} rubyHtmlに外部参照`);
    if (/の字を|の字の/.test(s.text)) fallbackSentences++;
  }
  if (!(rp.sampleSentences || []).length) err(`${label} 例文欠落`);
  if (!r.shortExplanation) err(`${label} shortExplanation欠落`);

  // 品質再判定（exclude相当が混入していたらエラー）
  const q = assessRecipe(r, {});
  if (q.level === 'exclude') err(`${label} 自動除外相当が混入: ${q.reasons.join('／')}`);
}

for (const q of qualityRows) {
  if (q.level === 'review') {
    reviewCount++;
    for (const reason of q.reasons) reviewReasons[reason] = (reviewReasons[reason] || 0) + 1;
  }
  if (q.level === 'exclude') err(`${q.id} qualityがexcludeなのに収録`);
}

// 網羅率
const allChars = Object.values(grades).join('');
const missingChars = [...allChars].filter((ch) => !charsWith.has(ch));
const excludedLogPath = path.join(DATA_DIR, 'excluded_log.json');
const excludedLog = fs.existsSync(excludedLogPath) ? readJson(excludedLogPath) : { excluded: [], noCandidateChars: [] };
const exemptCount = (excludedLog.excluded || []).filter((e) => e.tier === 'EXEMPT').length;
const autoExcluded = (excludedLog.excluded || []).filter((e) => e.tier !== 'EXEMPT');

// 偏りチェック
const total = allRecipes.length || 1;
for (const [engine, n] of Object.entries(engineCount)) {
  if (n / total > 0.35) warn(`エンジン偏り ${engine} が ${(n / total * 100).toFixed(1)}%`);
}
for (const id of Core.ENGINE_IDS) {
  if (!engineCount[id]) warn(`エンジン ${id} のレシピが0件`);
}

// 短文セット・ワードバンク
const sets = loadSentenceSets();
for (const e of validateSentenceSets(sets, allowedByGrade)) err('短文セット: ' + e);
const wordbanks = loadWordbanks();
const wordbankStats = {};
for (let g = 1; g <= 6; g++) {
  const entries = wordbanks[g] || {};
  const chars = [...grades[String(g)]];
  const missing = chars.filter((ch) => !entries[ch]);
  wordbankStats[g] = { entries: Object.keys(entries).length, expected: chars.length, missing: missing.join('') };
  if (missing.length) warn(`ワードバンク${g}年 欠け${missing.length}字: ${missing.join('')}`);
  for (const [ch, entry] of Object.entries(entries)) {
    if (!entry.word?.includes(ch)) err(`ワードバンク${g}年 ${ch}: wordに対象字なし`);
    if (!entry.sentence?.includes(ch)) err(`ワードバンク${g}年 ${ch}: 例文に対象字なし`);
    else if (!gradeSafeSentence(entry.sentence, g, allowedByGrade)) {
      err(`ワードバンク${g}年 ${ch}: 例文に配当外漢字 ${entry.sentence}`);
    }
  }
}

const report = {
  dataset: 'kanji-machigai-phase2',
  ok: errors.length === 0,
  totalRecipes: allRecipes.length,
  charsWithRecipes: charsWith.size,
  coverageRate: Math.round(charsWith.size / 1026 * 1000) / 10,
  missingChars: missingChars.map((ch) => ({ char: ch, grade: gradeOf.get(ch) })),
  tierCount,
  gradeTier,
  engineCount,
  fileStats,
  exemptExcluded: exemptCount,
  autoExcluded: autoExcluded.length,
  autoExcludedByReason: autoExcluded.reduce((a, e) => ((a[e.reason] = (a[e.reason] || 0) + 1), a), {}),
  reviewCount,
  reviewReasons,
  sentenceTotal,
  fallbackSentences,
  maxDeviationPx: Math.round(maxDeviation * 100) / 100,
  sentenceSets: sets.length,
  wordbankStats,
  errors,
  warnings,
};
writeJson(REPORT_JSON, report, true);

if (REPORT_MD && REPORT_MD !== 'none') {
  const gradeRows = [1, 2, 3, 4, 5, 6].map((g) => {
    const f = fileStats[g] || {};
    const t = gradeTier[g] || {};
    return `| ${g}年 | ${f.recipeCount || 0} | ${f.charCount || 0} | ${t.TIER_1_TYPO || 0} | ${t.TIER_2_CALLIGRAPHY || 0} | ${((f.bytes || 0) / 1048576).toFixed(2)}MB |`;
  }).join('\n');
  const engineRows = Object.entries(engineCount).sort((a, b) => b[1] - a[1])
    .map(([e, n]) => `| ${e} | ${n} | ${(n / total * 100).toFixed(1)}% |`).join('\n');
  const reviewRows = Object.entries(reviewReasons).sort((a, b) => b[1] - a[1])
    .map(([r, n]) => `| ${r} | ${n} |`).join('\n') || '| なし | 0 |';
  const md = `# Phase 2 品質レポート（自動生成）

生成: \`node scripts/validate_dataset.mjs\`（数値は実行時点のデータセットに対する実測）

## 概要
- レシピ総数: ${report.totalRecipes}件／収録字数 ${report.charsWithRecipes}/1,026字（網羅率 ${report.coverageRate}%）
- Tier内訳: Tier1 ${tierCount.TIER_1_TYPO || 0}件／Tier2 ${tierCount.TIER_2_CALLIGRAPHY || 0}件
- EXEMPT除外: ${exemptCount}件（混入ゼロを検証済み）／自動除外: ${autoExcluded.length}件
- 要検品フラグ: ${reviewCount}件
- 例文: ${sentenceTotal}件（定型文フォールバック ${fallbackSentences}件）
- 枠外逸脱の最大: ${report.maxDeviationPx}px（許容8px、負は全て枠内）
- エラー: ${errors.length}件／警告: ${warnings.length}件

## 学年別
| 学年 | レシピ | 字数 | Tier1 | Tier2 | サイズ |
|---|---|---|---|---|---|
${gradeRows}

## エンジン別
| エンジン | 件数 | 割合 |
|---|---|---|
${engineRows}

## 要検品の理由
| 理由 | 件数 |
|---|---|
${reviewRows}

## 候補なし・未収録字
${missingChars.length ? missingChars.map((ch) => `${ch}（${gradeOf.get(ch)}年）`).join('、') : 'なし'}

## 自動除外の内訳
${Object.entries(report.autoExcludedByReason).map(([r, n]) => `- ${r}: ${n}件`).join('\n') || '- なし'}

## エラー
${errors.length ? errors.map((e) => '- ' + e).join('\n') : '- なし'}

## 警告
${warnings.length ? warnings.map((e) => '- ' + e).join('\n') : '- なし'}
`;
  fs.mkdirSync(path.dirname(path.resolve(REPORT_MD)), { recursive: true });
  fs.writeFileSync(path.resolve(REPORT_MD), md, 'utf8');
}

console.log(`レシピ ${report.totalRecipes}件 / ${report.charsWithRecipes}字（網羅率${report.coverageRate}%）`);
console.log(`Tier1 ${tierCount.TIER_1_TYPO || 0} / Tier2 ${tierCount.TIER_2_CALLIGRAPHY || 0} / EXEMPT除外 ${exemptCount} / 自動除外 ${autoExcluded.length} / 要検品 ${reviewCount}`);
console.log(`候補なし字 ${missingChars.length}字: ${missingChars.join('')}`);
for (const e of errors.slice(0, 30)) console.log('FAIL ' + e);
for (const w of warnings.slice(0, 20)) console.log('WARN ' + w);
console.log(errors.length ? `${errors.length} ERRORS` : 'ALL PASS');
process.exit(errors.length ? 1 : 0);
