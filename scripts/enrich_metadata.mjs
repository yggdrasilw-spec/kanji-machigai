#!/usr/bin/env node
/* Phase 2 自動メタデータ下書きジェネレータ。
 *
 * engineId・対象画・kvgPosition・幾何パラメータ・変形前後の座標から、
 * ヒント／お医者さん操作／アドバイスカード／短文をルールベースで付与する。
 * バッチ生成（batch_generate_1026.mjs）から import されるほか、
 * 既存の学年別JSONへ後から再適用するCLIとしても使える:
 *   node scripts/enrich_metadata.mjs [data/recipes/grade1.json ...]
 * 例文は data/sentences/wordbank_gradeN.json（対象漢字を含む語と短文）を使い、
 * 無い字は学年範囲内で読める定型文へフォールバックする。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Core, ROOT, readJson, writeJson, loadGrades, gradeSafeSentence, pathPoints } from './lib_dataset.mjs';

export function loadWordbanks() {
  const banks = {};
  for (let g = 1; g <= 6; g++) {
    const p = path.join(ROOT, 'data', 'sentences', `wordbank_grade${g}.json`);
    banks[g] = fs.existsSync(p) ? (readJson(p).entries || {}) : {};
  }
  return banks;
}

const POSITION_LABEL = {
  left: '左がわ（へん）', right: '右がわ（つくり）', top: '上（かんむり）',
  bottom: '下（あし）', nyo: '左下（にょう）', nyoc: '右上', tare: '左上（たれ）',
  tarec: '右下', kamae: 'まわり（かまえ）', kamaec: '中', middle: 'まん中',
};

function hashCode(text) {
  let h = 0;
  for (const ch of text) h = ((h << 5) - h + ch.codePointAt(0)) | 0;
  return Math.abs(h);
}

function targetInfo(recipe) {
  const ti = recipe.targetStrokeIndices.find((i) => i < recipe.strokeCount);
  const base = ti !== undefined ? recipe.baseStrokes[ti] : null;
  const pos = base ? base.kvgPosition : null;
  const element = base ? base.kvgElement : null;
  let positionHint = pos && POSITION_LABEL[pos] ? POSITION_LABEL[pos] : null;
  if (recipe.engineId === 'E_RADICAL_ONE_STROKE_DIFF') {
    const from = recipe.engineParams?.fromRadical;
    positionHint = ['厂', '广'].includes(from) ? '左上（たれ）' : '左がわ（へん）';
  }
  if (!positionHint) {
    // 追加画のみのレシピ（部首混同・余分な点等）は追加画の重心で位置を決める。
    // 以前は一律「まん中」になり、左下のしんにょう等で助言が事実と食い違っていた。
    const added = recipe.mistakeStrokes.find((m) => m.index >= recipe.strokeCount);
    const src = base || added;
    if (src) {
      const c = Core.centroid(pathPoints(src.d));
      const horiz = c[0] < 36 ? '左' : c[0] > 73 ? '右' : '';
      const vert = c[1] < 36 ? '上' : c[1] > 73 ? '下' : '';
      positionHint = horiz && vert ? `${horiz}${vert}` :
        horiz ? `${horiz}がわ` : vert || 'まん中';
    }
  }
  if (element && element !== recipe.char) positionHint += `・「${element}」の部分`;
  return {
    ti,
    base,
    positionHint: positionHint || 'まん中',
    strokeLabel: ti !== undefined ? `${ti + 1}画目` : 'まちがいの部分',
    element,
  };
}

function categoryHint(recipe) {
  const p = recipe.engineParams || {};
  switch (recipe.engineId) {
    case 'E_VBAR_PIERCE_CLOSE':
      return p.pierceAmount < 0 ? 'たて画の長さ・とどき方' : 'たて画の突き抜け';
    case 'E_HBAR_PIERCE_CLOSE':
      return p.pierceAmount < 0 ? 'よこ画の長さ・わくとの関係' : 'よこ画の突き抜け';
    case 'E_DOT_ADD_REMOVE':
      return p.addedDots > 0 ? 'よけいな点' : '点の有無';
    case 'E_DOT_COUNT': return '点の数';
    case 'E_TSUKURI_ONE_POINT': return 'つくり縦画の位置';
    case 'E_LONG_HARAI_CROSS_SHIFT': return '左はらいの通る場所';
    case 'E_KIHEN_LONG_HARAI': return 'きへんの4画目の長さ';
    case 'E_HEN_HARAIAGE_FLAT': return 'へんの最後の画の向き（書写）';
    case 'E_SHORT_HARAI_TO_HBAR': return '短い左はらいの向き（書写）';
    case 'E_RIGHT_HARAI_ORIGIN': return '右はらいの始まる場所（書写）';
    case 'E_RADICAL_ONE_STROKE_DIFF': return '部首の形・画数';
    case 'E_HEN_TSUKURI_SWAP': return 'へんとつくりの位置';
    case 'E_HBAR_LENGTH_SWAP': return 'よこ画の長さ';
    case 'E_HANE_TOME': return 'はね・とめ（書写）';
    case 'E_STROKE_DETACH': return '線のくっつき方（書写）';
    case 'E_CROSS_SHIFT': return '線の交わる場所';
    case 'E_VERTICAL_SPLIT': return 'たて画のつながり';
    case 'E_VERTICAL_BALANCE': return 'たて画の位置・バランス';
    case 'E_HBAR_COUNT': return 'よこ画の本数';
    case 'E_VBAR_COUNT': return 'たて画の本数';
    default: return Core.ENGINE_META[recipe.engineId]?.category || '字の形';
  }
}

/* アドバイス文: 正解1＋誤答候補プール。対象画・位置・パラメータで具体化する。 */
function adviceSet(recipe, info) {
  const p = recipe.engineParams || {};
  const s = info.strokeLabel;
  const pos = info.positionHint;
  const sets = {
    E_VBAR_PIERCE_CLOSE: p.pierceAmount < 0
      ? [`${s}の たて画は、よこ画まで しっかり とどかせよう。`,
         [`${s}の たて画は、よこ画の手前で 止めよう。`, 'よこ画を へらそう。', 'たて画を なくそう。']]
      : [`${s}の たて画は、よこ画の所で 止まる長さにしよう。`,
         [`${s}の たて画は、下まで つきぬけさせよう。`, 'よこ画を ふやそう。', 'たて画を もっと 長くしよう。']],
    E_HBAR_PIERCE_CLOSE: p.pierceAmount < 0
      ? [`${s}の よこ画は、わくの外まで しっかり 出そう。`,
         [`${s}の よこ画は、わくの中に おさめよう。`, 'たて画を へらそう。', 'よこ画を なくそう。']]
      : [`${s}の よこ画の はしは、わくを つきぬけさせないようにしよう。`,
         [`${s}の よこ画は、わくの外まで 出そう。`, 'たて画を ふやそう。', 'よこ画を もっと 長くしよう。']],
    E_DOT_ADD_REMOVE: p.addedDots > 0
      ? [`${pos}の よけいな点は いらないよ。点を なくそう。`,
         ['点は もう1つ 打とう。', '点を 大きくしよう。', '点を 線に しよう。']]
      : [`${pos}に 点が たりないよ。点を 1つ 打とう。`,
         ['点は いらないよ。', '点を 2つ 打とう。', '点を 線に しよう。']],
    E_DOT_COUNT: [
      `${pos}の点は ${p.baseDotCount}つだよ。数を 数えて たしかめよう。`,
      [`点は ${p.dotCount}つで よいよ。`, '点は 多いほど よいよ。', '点を 線に しよう。'],
    ],
    E_TSUKURI_ONE_POINT: [
      `つくりの たて画は、上の よこ画の まん中あたりから 下ろそう。`,
      ['つくりの たて画は、左はしに くっつけよう。', 'よこ画を もっと 長くしよう。', 'たて画を なくそう。'],
    ],
    E_LONG_HARAI_CROSS_SHIFT: [
      `長い 左はらいは、下の よこ画と 交わる所を 通ろう。`,
      ['左はらいは 一番上の 交わる所を 通ろう。', '左はらいを 短くしよう。', '左はらいを なくそう。'],
    ],
    E_KIHEN_LONG_HARAI: [
      'きへんの 4画目は 短く とめよう。',
      ['きへんの 4画目は 長く はらおう。', 'きへんの たて画を へらそう。', 'きへんを 大きくしよう。'],
    ],
    E_HEN_HARAIAGE_FLAT: [
      `${pos}の 最後の画は、右上がりに はらい上げよう。`,
      [`${pos}の 最後の画は ねかせて 書こう。`, 'へんを 大きくしよう。', '最後の画を なくそう。'],
    ],
    E_SHORT_HARAI_TO_HBAR: [
      `${s}の 短い 左はらいは、右上から 左下へ はらおう。`,
      [`${s}は 左から右へ よこ画に 引こう。`, '左はらいを なくそう。', '左はらいを 長くしよう。'],
    ],
    E_RIGHT_HARAI_ORIGIN: [
      `右はらいは、上から${p.correctBarIndex}本目の よこ画と 左はらいの 交わる所から 出そう。`,
      [`右はらいは、上から${p.originBarIndex}本目の よこ画から 出そう。`, '右はらいを 短くしよう。', '右はらいを なくそう。'],
    ],
    E_RADICAL_ONE_STROKE_DIFF: [
      `${pos}は「${p.fromRadical}」だよ。「${p.toRadical}」と まちがえないように、画数を 数えよう。`,
      [`${pos}は「${p.toRadical}」で よいよ。`, 'にている部首は どちらでも よいよ。', '部首を なくそう。'],
    ],
    E_HEN_TSUKURI_SWAP: [
      'へんは 左、つくりは 右に 置こう。',
      ['へんは 右に 置こう。', 'つくりを なくそう。', 'へんと つくりを かさねよう。'],
    ],
    E_HBAR_LENGTH_SWAP: [
      `${s}と もう1本の よこ画、どちらが 長いか 教科書の字で たしかめよう。`,
      ['よこ画は 全部 同じ長さに しよう。', 'よこ画を ふやそう。', '短い方を もっと 短くしよう。'],
    ],
    E_HANE_TOME: p.direction === 'remove_hane'
      ? [`${s}は、はねを つけて 書こう。`,
         ['はねは いらないよ。', `${s}は 真横に 止めよう。`, `${s}を なくそう。`]]
      : [`${s}は、はねないで 止めよう。`,
         ['はねを つけよう。', `${s}を なくそう。`, 'はねは いつも つけよう。']],
    E_STROKE_DETACH: [
      `${s}は、となりの線に くっつけて 書こう。`,
      [`${s}は、はなして 書こう。`, '線を ふやそう。', `${s}を 短くしよう。`],
    ],
    E_CROSS_SHIFT: [
      `${s}が 交わる場所を、教科書の字で たしかめよう。`,
      ['交わる場所は どこでも よいよ。', '線を 短くしよう。', '線を ふやそう。'],
    ],
    E_VERTICAL_SPLIT: [
      `${s}の たて画は、まっすぐ 一本で 下ろそう。`,
      ['たて画は とちゅうで ずらそう。', 'たて画を 2本に しよう。', 'たて画を なくそう。'],
    ],
    E_VERTICAL_BALANCE: [
      `${s}の たて画は、決まった位置に 下ろそう。`,
      ['たて画は どこに 置いても よいよ。', 'たて画を なくそう。', 'たて画を はしに よせよう。'],
    ],
    E_VBAR_COUNT: p.barCount > p.baseBarCount
      ? [`${pos}の たて画は ${p.baseBarCount}本だよ。よけいな1本を なくそう。`,
         [`たて画は ${p.barCount}本で よいよ。`, 'たて画は 多いほど よいよ。', 'たて画を 点に しよう。']]
      : [`${pos}の たて画は ${p.baseBarCount}本だよ。1本 足りないから 書き足そう。`,
         [`たて画は ${p.barCount}本で よいよ。`, 'たて画は 少ないほど よいよ。', 'たて画を 点に しよう。']],
    E_HBAR_COUNT: p.barCount > p.baseBarCount
      ? [`${pos}の よこ画は ${p.baseBarCount}本だよ。よけいな1本を なくそう。`,
         [`よこ画は ${p.barCount}本で よいよ。`, 'よこ画は 多いほど よいよ。', 'よこ画を 点に しよう。']]
      : [`${pos}の よこ画は ${p.baseBarCount}本だよ。1本 足りないから 書き足そう。`,
         [`よこ画は ${p.barCount}本で よいよ。`, 'よこ画は 少ないほど よいよ。', 'よこ画を 点に しよう。']],
  };
  const [correct, pool] = sets[recipe.engineId] || [
    Core.ENGINE_META[recipe.engineId]?.advice || '教科書の字を よく見て たしかめよう。',
    Core.ENGINE_META[recipe.engineId]?.distractors || ['そのままで よいよ。', '画を へらそう。'],
  ];
  const start = hashCode(recipe.char + recipe.engineId + recipe.targetStrokeIndices.join('.')) % pool.length;
  const distractors = [pool[start], pool[(start + 1) % pool.length]]
    .filter((v, i, a) => v !== correct && a.indexOf(v) === i);
  while (distractors.length < 2) distractors.push('そのままで よいよ。');
  return { correct, distractors: distractors.slice(0, 3) };
}

function doctorAction(recipe, info) {
  const p = recipe.engineParams || {};
  const meta = Core.ENGINE_META[recipe.engineId];
  let type = meta ? meta.doctor : 'drag_slide';
  const virtual = recipe.virtualStrokes || [];
  const isRemoval = p.removedDots > 0 ||
    (p.dotCount !== undefined && p.baseDotCount !== undefined && p.dotCount < p.baseDotCount) ||
    (p.barCount !== undefined && p.baseBarCount !== undefined && p.barCount < p.baseBarCount) ||
    virtual.some((v) => v.role === 'removed_stroke_marker');
  const isAddition = p.addedDots > 0 ||
    (p.dotCount !== undefined && p.baseDotCount !== undefined && p.dotCount > p.baseDotCount) ||
    (p.barCount !== undefined && p.baseBarCount !== undefined && p.barCount > p.baseBarCount) ||
    virtual.some((v) => v.role === 'added_stroke');
  // doctor.type は「治療アクション」: 点が足りない誤字はタップで点を打ち、
  // 余分な点がある誤字はタップで点を消す（Phase 3 工程2仕様）。
  if (isRemoval) type = 'tap_add_dot';
  else if (isAddition) type = 'tap_remove_dot';

  const clampPt = (pt) => [Core.r2(Core.clamp(pt[0], -20, 129)), Core.r2(Core.clamp(pt[1], -20, 129))];
  let handleStart;
  let handleEnd;
  const missing = recipe.modeData?.strokeTap?.missingDotHitArea;
  if (type.startsWith('tap_') && missing) {
    handleStart = [missing.cx, missing.cy];
    handleEnd = [missing.cx, missing.cy];
  } else if (type === 'swap_parts' && recipe.targetStrokeIndices.length >= 2) {
    const centers = recipe.targetStrokeIndices
      .filter((i) => i < recipe.strokeCount)
      .map((i) => Core.centroid(pathPoints(recipe.baseStrokes[i].d)));
    centers.sort((a, b) => a[0] - b[0]);
    handleStart = clampPt(centers[0]);
    handleEnd = clampPt(centers[centers.length - 1]);
  } else if (info.ti !== undefined) {
    const basePts = Core.resample(pathPoints(recipe.baseStrokes[info.ti].d), Core.MORPH_N);
    const mis = recipe.mistakeStrokes.find((s) => s.index === info.ti);
    const misPts = mis ? Core.resample(pathPoints(mis.d), Core.MORPH_N) : basePts;
    // 最も大きく動いた点をドラッグ始点（誤字側）・終点（正字側）にする
    let best = 0;
    let bestD = -1;
    for (let i = 0; i < basePts.length; i++) {
      const d = Math.hypot(basePts[i][0] - misPts[i][0], basePts[i][1] - misPts[i][1]);
      if (d > bestD) { bestD = d; best = i; }
    }
    if (type.startsWith('tap_')) {
      const c = Core.centroid(misPts);
      handleStart = clampPt(c);
      handleEnd = clampPt(c);
    } else {
      handleStart = clampPt(misPts[best]);
      handleEnd = clampPt(basePts[best]);
      if (Math.hypot(handleStart[0] - handleEnd[0], handleStart[1] - handleEnd[1]) < 2) {
        handleEnd = clampPt([handleStart[0] + 6, handleStart[1]]);
      }
    }
  } else {
    handleStart = [54, 54];
    handleEnd = [60, 54];
  }
  const dragDist = Math.hypot(handleStart[0] - handleEnd[0], handleStart[1] - handleEnd[1]);
  const snapThreshold = type.startsWith('tap_') ? 0.12
    : Math.round(Core.clamp(7 / Math.max(dragDist, 1), 0.08, 0.2) * 100) / 100;
  return { type, handleStart, handleEnd, snapThreshold };
}

const FALLBACK_SENTENCES = [
  (ch) => `「${ch}」の字を れんしゅうする。`,
  (ch) => `きょうは「${ch}」の字を ていねいに かく。`,
  (ch) => `「${ch}」の字の かきじゅんを たしかめる。`,
  (ch) => `ノートに「${ch}」の字を かく。`,
];

function sampleSentence(recipe, ctx) {
  const entry = ctx.wordbanks?.[recipe.grade]?.[recipe.char];
  if (entry && entry.sentence && entry.sentence.includes(recipe.char)) {
    const text = entry.sentence;
    let rubyHtml = text;
    if (entry.word && entry.reading && text.includes(entry.word)) {
      rubyHtml = text.replace(entry.word, `<ruby>${entry.word}<rt>${entry.reading}</rt></ruby>`);
    }
    const safe = gradeSafeSentence(text, recipe.grade, ctx.allowedByGrade);
    if (safe) {
      return { text, rubyHtml, targetCharIndex: text.indexOf(recipe.char), gradeSafe: true };
    }
    ctx.warnings?.push(`${recipe.id} 例文が学年範囲外のため定型文へ差し替え: ${text}`);
  }
  const text = FALLBACK_SENTENCES[hashCode(recipe.char + recipe.engineId) % FALLBACK_SENTENCES.length](recipe.char);
  return {
    text,
    rubyHtml: text,
    targetCharIndex: text.indexOf(recipe.char),
    gradeSafe: gradeSafeSentence(text, recipe.grade, ctx.allowedByGrade),
  };
}

/* レシピ1件へメタデータを付与して返す（入力は変更しない）。 */
export function enrichRecipe(recipe, ctx = {}) {
  const out = structuredClone(recipe);
  const info = targetInfo(out);
  const advice = adviceSet(out, info);
  const strokeTap = {
    partPositionHint: info.positionHint,
    categoryHint: categoryHint(out),
  };
  if (out.modeData?.strokeTap?.missingDotHitArea) {
    strokeTap.missingDotHitArea = out.modeData.strokeTap.missingDotHitArea;
  } else {
    // れっか3点化など、消えた画（opacity 0）の位置を点忘れヒットエリアにする
    const faded = out.mistakeStrokes.find((m) => (m.opacity ?? 1) < 0.5 && m.index < out.strokeCount);
    if (faded && (out.engineId === 'E_DOT_COUNT' || out.engineId === 'E_DOT_ADD_REMOVE' || out.engineId === 'E_HBAR_COUNT' || out.engineId === 'E_VBAR_COUNT')) {
      const c = Core.centroid(pathPoints(faded.d));
      strokeTap.missingDotHitArea = { cx: Core.r2(c[0]), cy: Core.r2(c[1]), r: 9 };
    }
  }
  out.modeData = {
    strokeTap,
    doctor: doctorAction(out, info),
    redPen: {
      adviceCorrect: advice.correct,
      adviceDistractors: advice.distractors,
      sampleSentences: [sampleSentence(out, ctx)],
    },
  };
  const meta = Core.ENGINE_META[out.engineId];
  // 児童向け解説は、その問題の方向・有無を特定した一文にする。
  // 以前は「つきぬけている／とじこもっている」の両論併記＋技術的ラベル前置きで、
  // 半分が当てはまらない文を提示していた（敵対的レビュー指摘）。
  const prm = out.engineParams || {};
  let body = meta ? meta.explanation : '字の形が ちがうよ。';
  if (out.engineId === 'E_VBAR_PIERCE_CLOSE')
    body = prm.pierceAmount < 0 ? 'たて画が よこ画まで とどいていないよ。' : 'たて画が よこ画を つきぬけているよ。';
  else if (out.engineId === 'E_HBAR_PIERCE_CLOSE')
    body = prm.pierceAmount < 0 ? 'よこ画が わくの中に とじこもっているよ。' : 'よこ画が わくを つきぬけているよ。';
  else if (out.engineId === 'E_DOT_ADD_REMOVE')
    body = prm.addedDots > 0 ? 'よけいな点が あるよ。' : '点が たりないよ。';
  else if (out.engineId === 'E_HBAR_COUNT')
    body = prm.barCount > prm.baseBarCount ? 'よこ画が 1本 多いよ。' : 'よこ画が 1本 たりないよ。';
  else if (out.engineId === 'E_VBAR_COUNT')
    body = prm.barCount > prm.baseBarCount ? 'たて画が 1本 多いよ。' : 'たて画が 1本 たりないよ。';
  // Tier1へ上書きしたレシピ（人↔入など）に「きれいな字チェック」を付けない。
  if (out.tier !== 'TIER_2_CALLIGRAPHY')
    body = body.replace('きれいな字チェックだよ。', '');
  const explanation = `「${out.char}」の字は、${body}`;
  out.shortExplanation = explanation.slice(0, 80);
  return out;
}

export function enrichDataset(data, ctx = {}) {
  const warnings = [];
  const recipes = (data.recipes || []).map((r) => enrichRecipe(r, { ...ctx, warnings }));
  return { data: { ...data, recipes }, warnings };
}

function main() {
  const args = process.argv.slice(2);
  const files = args.length ? args : [1, 2, 3, 4, 5, 6].map((g) => path.join(ROOT, 'data', 'recipes', `grade${g}.json`));
  const { allowedByGrade } = loadGrades();
  const wordbanks = loadWordbanks();
  let total = 0;
  for (const file of files) {
    if (!fs.existsSync(file)) { console.error(`無い: ${file}`); process.exitCode = 1; continue; }
    const data = readJson(file);
    const { data: enriched, warnings } = enrichDataset(data, { wordbanks, allowedByGrade });
    writeJson(file, enriched);
    total += enriched.recipes.length;
    console.log(`${path.relative(ROOT, file)}: ${enriched.recipes.length}件へメタデータ付与` +
      (warnings.length ? `（警告${warnings.length}件）` : ''));
    for (const w of warnings.slice(0, 10)) console.log('  WARN ' + w);
  }
  console.log(`合計 ${total}件`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
