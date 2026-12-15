/* Phase 2 品質判定（バッチ生成と検証ツールで共有）。
 *
 * level:
 *  - exclude: 客観的に出題へ回せない（EXEMPT・同一要素の左右入替・変形がほぼ無い・
 *             枠外逸脱が大きい・重複）。学年別JSONへ入れず除外ログへ残す。
 *  - review : 検出範囲が広いエンジンや変形量の偏りなど、人の検品で落とす可能性が
 *             高いもの。データには含め、スタジオで要検品として絞り込めるようにする。
 *  - ok     : 上記に当たらないもの（それでも最終採用は検品で決める）。
 */
import { deformationMetrics, pathPoints, boundsOfPoints } from './lib_dataset.mjs';

export function assessRecipe(recipe, ctx = {}) {
  const reasons = [];
  let level = 'ok';
  const review = (code) => { reasons.push(code); if (level === 'ok') level = 'review'; };
  const exclude = (code) => { reasons.push(code); level = 'exclude'; };

  if (recipe.tier === 'EXEMPT') exclude('EXEMPT');

  // 偏とつくりが同一要素の左右入替は見た目が変わらず誤字にならない
  if (recipe.engineId === 'E_HEN_TSUKURI_SWAP' && ctx.label) {
    const m = ctx.label.match(/偏（(.+?)）とつくり（(.+?)）/);
    if (m && m[1] === m[2]) exclude('同一要素の左右入替');
  }

  const metrics = deformationMetrics(recipe);
  if (metrics.structural === 0 && metrics.meanMove < 0.35 && metrics.maxMove < 1.2) {
    exclude('変形量がほぼ無い');
  } else if (metrics.structural === 0 && (metrics.meanMove < 1.0 || metrics.maxMove < 3)) {
    review('変形量が小さい');
  }
  if (metrics.meanMove > 14 || metrics.maxMove > 42) review('変形量が大きい');

  let maxDev = -Infinity;
  for (const s of recipe.mistakeStrokes) {
    maxDev = Math.max(maxDev, boundsOfPoints(pathPoints(s.d)));
  }
  metrics.maxDeviation = Math.round(maxDev * 100) / 100;
  if (maxDev > 8) exclude('枠外逸脱が大きい');
  else if (maxDev > 0) review('枠外へ少し出る');

  // 検出範囲が広く、候補の質のばらつきが大きいエンジン（Phase 1申し送り）
  if (recipe.engineId === 'E_STROKE_DETACH') review('接筆離れは検出が広い');
  if (recipe.engineId === 'E_HBAR_PIERCE_CLOSE' && (recipe.engineParams.pierceAmount || 0) > 0) {
    review('横画突き抜けは検出が広い');
  }
  if (recipe.engineId === 'E_VERTICAL_BALANCE') review('縦画バランスは検出が広い');
  if (recipe.engineId === 'E_CROSS_SHIFT') review('交差ずれは検出が広い');
  if (typeof ctx.score === 'number' && ctx.score < 58) review('検出スコアが低い');
  if (recipe.engineId === 'E_HBAR_LENGTH_SWAP' && (recipe.engineParams.lengthDelta ?? 99) < 6) {
    review('横画の長さ差が小さい');
  }

  const doctor = recipe.modeData?.doctor;
  if (doctor && doctor.type.startsWith('drag_')) {
    const d = Math.hypot(doctor.handleStart[0] - doctor.handleEnd[0],
      doctor.handleStart[1] - doctor.handleEnd[1]);
    metrics.doctorDragDistance = Math.round(d * 100) / 100;
    if (d < 4) review('お医者さん操作のドラッグ距離が短い');
    if (d > 60) review('お医者さん操作のドラッグ距離が長い');
  }
  if (ctx.sentenceFallback) review('例文が定型文フォールバック');

  return { level, reasons, metrics, score: ctx.score ?? null, label: ctx.label || null };
}
