#!/usr/bin/env node
/* スタジオv3 数値検証（Node）
 * dist/kanji_studio_v3.html に埋め込まれた実データで全1,026字の候補生成を回し、
 * 例外・NaN・枠外逸脱（0〜109を8px超）がないこと、検出カバレッジとTier内訳、
 * デモ26字の分類期待値を検証する。結果を verify/coverage.json に保存。
 * あわせてデモ26字の非EXEMPT候補レシピを verify/recipes_sample.json に書き出す
 * （スキーマ検証は scripts/validate_schema.py のバリデータで別途行う）。
 * 使い方: node verify/coverage_check.mjs
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const Core = require(path.join(ROOT, 'studio', 'core.js'));

const html = fs.readFileSync(path.join(ROOT, 'dist', 'kanji_studio_v3.html'), 'utf8');
const m = html.match(/const EMBEDDED = (\{.*?\});<\/script>/s);
if (!m) { console.error('埋め込みJSONが見つかりません'); process.exit(1); }
const EMBEDDED = JSON.parse(m[1]);
const guard = EMBEDDED.guard;

const results = [];
function check(cond, label, extra = '') {
  results.push({ ok: !!cond, label, extra });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + extra : ''}`);
}

const t0 = Date.now();
let charsWith = 0, total = 0, nan = 0, outFrame = 0, maxDev = -Infinity;
const tierCount = {}, engineCount = {}, engineChars = {}, noCandidate = [];
const byChar = new Map();
for (const rec of EMBEDDED.chars) {
  const K = Core.makeKanji(rec);
  const cands = Core.detectCandidates(K, guard, 8);
  // スタジオ本体（app.js getCandidates）と同じく手作りレシピも候補に含める
  for (const def of (EMBEDDED.manual || []).filter((d) => d.char === rec[0])) {
    const cand = Core.buildManualCandidate(K, guard, def.engineId, def.targetIdx, def.opts || {});
    if (!cand) continue;
    cand.label = def.label;
    if (def.tierOverride) { cand.tier = def.tierOverride; cand.defaultTier = def.tierOverride; }
    if (!cands.some((c) => c.key() === cand.key())) cands.push(cand);
  }
  byChar.set(rec[0], cands);
  if (cands.length) charsWith++;
  else noCandidate.push(rec[0] + rec[1]);
  const seenEng = new Set();
  for (const c of cands) {
    total++;
    tierCount[c.tier] = (tierCount[c.tier] || 0) + 1;
    engineCount[c.engineId] = (engineCount[c.engineId] || 0) + 1;
    seenEng.add(c.engineId);
    const applied = c.apply(1);
    const checkPts = (pts) => {
      for (const p of pts) {
        if (!isFinite(p[0]) || !isFinite(p[1])) nan++;
        const dev = Math.max(-p[0], p[0] - 109, -p[1], p[1] - 109);
        if (dev > maxDev) maxDev = dev;
        if (dev > 8) outFrame++;
      }
    };
    for (const k of Object.keys(applied.strokes)) checkPts(applied.strokes[k].pts);
    for (const e of applied.extra) checkPts(e.pts);
    // morph中間（0.5）でもNaNが出ないこと
    const mid = c.apply(0.5);
    for (const k of Object.keys(mid.strokes)) checkPts(mid.strokes[k].pts);
  }
  for (const e of seenEng) engineChars[e] = (engineChars[e] || 0) + 1;
}
const elapsed = Date.now() - t0;
check(EMBEDDED.chars.length === 1026, '埋め込み1,026字', `strokes=${EMBEDDED.meta.strokeCount}`);
check(nan === 0, 'NaNなし', `nan=${nan}`);
check(outFrame === 0, '枠外逸脱8px超なし', `maxDev=${maxDev.toFixed(2)}px`);
check(charsWith === 1026, '候補が出る字数（全字カバー）', `${charsWith}/1026字・候補${total}件・${elapsed}ms`);
for (const id of Core.ENGINE_IDS) {
  check((engineCount[id] || 0) > 0, `エンジン検出 ${id}`, `候補${engineCount[id] || 0}件・${engineChars[id] || 0}字`);
}

/* デモ26字の分類期待値 */
const DEMO = [...'黒女末里博才寸作著好考和目川王質'.replace('著', '者'), ...'天糸春道神令北反口母'];
const demoItems = DEMO.flatMap((ch) => byChar.get(ch) || []);
const demoTier = {};
for (const c of demoItems) demoTier[c.tier] = (demoTier[c.tier] || 0) + 1;
check(DEMO.every((ch) => (byChar.get(ch) || []).length > 0), 'デモ26字全字に候補', JSON.stringify(demoTier));
const find = (ch, eng, pred) => (byChar.get(ch) || []).find((c) => c.engineId === eng && (!pred || pred(c)));
check(find('天', 'E_HBAR_LENGTH_SWAP')?.tier === 'EXEMPT', '天・横画長短はEXEMPT');
check(find('糸', 'E_HANE_TOME')?.tier === 'EXEMPT', '糸・はねはEXEMPT');
check(find('春', 'E_RIGHT_HARAI_ORIGIN')?.tier === 'TIER_2_CALLIGRAPHY', '春・右払いはTier2');
check(find('道', 'E_DOT_COUNT', (c) => c.params.dotCount === 2)?.tier === 'TIER_2_CALLIGRAPHY', '道・2点はTier2');
check(find('道', 'E_DOT_COUNT', (c) => c.params.dotCount === 0)?.tier === 'TIER_1_TYPO', '道・0点はTier1');
check(find('神', 'E_RADICAL_ONE_STROKE_DIFF')?.tier === 'TIER_1_TYPO', '神・ネ→衤はTier1');
check(find('反', 'E_SHORT_HARAI_TO_HBAR')?.tier === 'TIER_2_CALLIGRAPHY', '反・短左払い横画化はTier2');
check(find('口', 'E_HBAR_PIERCE_CLOSE', (c) => c.params.pierceAmount <= 4)?.tier === 'EXEMPT', '口・微小突き出しはEXEMPT');
check(find('口', 'E_HBAR_PIERCE_CLOSE', (c) => c.params.pierceAmount > 4)?.tier === 'TIER_1_TYPO', '口・大きな突き抜けはTier1');
check(find('母', 'E_HBAR_PIERCE_CLOSE')?.tier === 'TIER_1_TYPO', '母・横画閉じはTier1');
const saku = find('作', 'E_TSUKURI_ONE_POINT');
check(!!saku && JSON.stringify(saku.params.subBarIndices) === '[5,6]', '作・1点集中＋横棒2本連動',
  saku ? `dx=${saku.params.dx}` : '候補なし');
check(!!find('者', 'E_LONG_HARAI_CROSS_SHIFT'), '者・長左払い上交点候補');
check(!!find('考', 'E_SHORT_HARAI_TO_HBAR'), '考・短左払い横画化候補');
check(!!find('和', 'E_HEN_TSUKURI_SWAP'), '和・左右入替候補');
check(!!find('黒', 'E_VBAR_PIERCE_CLOSE'), '黒・縦画突き抜け候補');
check(!!find('女', 'E_HBAR_PIERCE_CLOSE'), '女・横画閉じ候補（舟は配当外のため女で代替）');
check(find('目', 'E_HBAR_COUNT')?.tier === 'TIER_1_TYPO', '目・横画本数増減はTier1');
check(find('川', 'E_VBAR_COUNT')?.tier === 'TIER_1_TYPO', '川・縦画本数増減はTier1');
function positionAt(points, axis, cross) {
  const across = 1 - axis;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const delta = b[across] - a[across];
    if (Math.abs(delta) < 0.01 || (a[across] - cross) * (b[across] - cross) > 0) continue;
    return a[axis] + (b[axis] - a[axis]) * (cross - a[across]) / delta;
  }
  return NaN;
}
for (const [char, axis, delta, edges, base] of [
  ['日', 1, 1, [1, 3], 2],
  ['目', 1, -1, [1, 4], 3],
  ['田', 0, 1, [0, 1], 2],
  ['皿', 0, 1, [0, 1], 3],
  ['皿', 0, -1, [0, 1], 3],
  ['川', 0, 1, [], 3],
]) {
  const engine = axis === 0 ? 'E_VBAR_COUNT' : 'E_HBAR_COUNT';
  const cand = find(char, engine, (c) => c.params.barCount - c.params.baseBarCount === delta);
  const K = Core.makeKanji(EMBEDDED.chars.find((rec) => rec[0] === char));
  const shape = cand?.apply(1) || { strokes: {}, extra: [] };
  const visible = [...Object.values(shape.strokes).filter((s) => s.opacity > 0), ...shape.extra];
  const positions = edges.length
    ? [...edges.map((i) => K.strokes[i].pts), ...visible.map((s) => s.pts)]
        .map((pts) => positionAt(pts, axis, 55))
    : visible.map((s) => Core.centroid(s.pts)[axis]);
  positions.sort((a, b) => a - b);
  const gaps = positions.slice(1).map((p, i) => p - positions[i]);
  check(cand?.params.baseBarCount === base &&
    positions.length === base + delta + Number(edges.length > 0) &&
    edges.every((i) => !Object.hasOwn(shape.strokes, i)) &&
    Math.max(...gaps) - Math.min(...gaps) < 2.5,
    `${char}・${axis === 0 ? '縦' : '横'}画${delta > 0 ? '追加' : '除去'}後の間隔`,
    gaps.map(Core.r2).join(' / '));
}
check(!!find('王', 'E_DOT_ADD_REMOVE', (c) => /玉/.test(c.label)), '王・点追加で玉化候補');
check(!!find('黒', 'E_DOT_COUNT', (c) => c.params.dotCount === 5), '黒・れっか5点化候補');
check(!!find('黒', 'E_VBAR_PIERCE_CLOSE', (c) => /複合/.test(c.label)), '黒・複合誤字候補');
check(!!find('質', 'E_SHORT_HARAI_TO_HBAR', (c) => /複合/.test(c.label)), '質・斤2つ両方横画化（複合）候補');
check(find('考', 'E_SHORT_HARAI_TO_HBAR')?.tier === 'TIER_1_TYPO', '考・短左払い横画化はTier1（反系のみTier2）');
check(find('者', 'E_LONG_HARAI_CROSS_SHIFT')?.params.dx === 0, '者・長左払いは純粋な上下平行移動（dx=0）');

/* 手動上書き: 検出の無いエンジン×対象画でも生成できるか（全22エンジン×作） */
{
  const rec = EMBEDDED.chars.find((r) => r[0] === '作');
  const K = Core.makeKanji(rec);
  let okCount = 0;
  for (const id of Core.ENGINE_IDS) {
    const cand = Core.buildManualCandidate(K, guard, id, 4);
    if (cand && cand.apply(1)) okCount++;
  }
  check(okCount === 22, '手動上書きで全22エンジン生成可（作）', `${okCount}/22`);
}

/* デモ26字レシピ書き出し（スキーマ検証用） */
const recipes = [];
for (const ch of DEMO) {
  const rec = EMBEDDED.chars.find((r) => r[0] === ch);
  const K = Core.makeKanji(rec);
  (byChar.get(ch) || []).forEach((cand, i) => {
    if (cand.tier === 'EXEMPT') return;
    const res = Core.buildRecipe(K, cand, { seq: i + 1, guardVersion: guard.meta.version });
    if (res.recipe) recipes.push(res.recipe);
  });
}
fs.writeFileSync(path.join(ROOT, 'verify', 'recipes_sample.json'),
  JSON.stringify({ meta: { schema: 'kanji_recipe_schema_v1', note: 'デモ26字・非EXEMPT候補の検証用書き出し' }, recipes }, null, 1));
check(recipes.length > 80, 'デモ26字レシピ書き出し', `${recipes.length}件`);

const summary = {
  generatedAt: new Date().toISOString(),
  htmlBytes: Buffer.byteLength(html),
  chars: EMBEDDED.chars.length,
  strokes: EMBEDDED.meta.strokeCount,
  charsWithCandidates: charsWith,
  noCandidateChars: noCandidate,
  totalCandidates: total,
  tierCount, engineCount, engineChars,
  nan, outFrameOver8px: outFrame, maxDeviationPx: Number(maxDev.toFixed(2)),
  demoTierCount: demoTier,
  elapsedMs: elapsed,
};
fs.writeFileSync(path.join(ROOT, 'verify', 'coverage.json'), JSON.stringify(summary, null, 2));
console.log('\n' + JSON.stringify(summary, null, 1));
const failed = results.filter((r) => !r.ok);
console.log(`${results.length - failed.length}/${results.length} PASS`);
process.exit(failed.length ? 1 : 0);
