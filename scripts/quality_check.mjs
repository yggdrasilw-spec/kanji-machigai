/* Phase 2 品質判定＋自動検品（バッチ生成と検証ツールで共有）。
 *
 * level:
 *  - exclude: 客観的に出題へ回せない（EXEMPT・同一要素の左右入替・変形がほぼ無い・
 *             枠外逸脱が大きい・重複・心の点位置ずれ等の許容字形）。
 *             学年別JSONへ入れず除外ログへ残す。
 *  - review : 下の自動検品基準を満たさないもの。データには含め、児童向けには
 *             出題せず、スタジオで要検品として絞り込めるようにする。
 *  - ok     : 自動検品基準を満たしたもの（児童向け出題可）。
 *
 * 自動検品（2026-12-15 追加、篠崎指示「自動で判断できるところまで全部」）:
 * 従来は「検出範囲が広いエンジン」「検出スコアが低い」「変形量が大きい/小さい」
 * という一律の理由で要検品にしていたが、エンジンごとに幾何学的に検証できる
 * 条件へ置き換えた。基準は誤昇格を避ける保守側に置き、満たさないものは
 * 要検品のまま残す。共通条件:
 *  - 変化した画が対象画と一致する（対象画の特定が一意）
 *  - 誤字が枠（0〜109）からはみ出さない
 *  - 変形が視認可能（エンジン別の最小移動量・角度・間隔）
 * エンジン別条件は autoReview() のコメント参照。詳細と実測件数は
 * docs/auto-review-report.md。
 *
 * 敵対的レビュー判断の反映（2026-12-15 篠崎決定・推奨どおり）:
 *  - 縦画バランス（E_VERTICAL_BALANCE）は位置・バランス系でTier2寄りのため、
 *    Tier2候補として全件を要検品へ寄せる（品質okだった81件を含む）。
 *  - 変形が極端な数件だけ要検品へ: 横画が元の0.4倍未満に縮む長短逆転、
 *    左右入替で部品幅比が3倍を超えるもの。
 *  - 追加・伸長部分の可視長（篠崎指摘 2026-12-15）: 点追加（部首1画違い等）と
 *    画伸長（突き抜け等）で、加えた・伸ばした部分が既存画に重なってほぼ
 *    見えないものは要検品へ。線幅4.4単位に対し、既存画の中心線から2.0単位
 *    以上離れた新規部分の長さが3.0単位未満のもの（視・機の追加点、歌の
 *    縦画伸長など27件が該当し、目視でもほぼ見えないことを確認）。
 *  - 対象画そのものの可視長（篠崎指摘 2026-12-16）: 平行移動した縦画が別の
 *    画に重なって完全に見えなくなるもの（輪・推など、つくり縦画が左の縦画に
 *    一致）では、画タップでどこを押すか分からず、重なった線を押しても
 *    最近傍判定で別画に吸われる。全エンジンの対象画について、誤字側の他の
 *    全画の中心線から2.0単位以上離れた部分（＝他の画のインクの外に出ている
 *    部分）の長さを測り、(a)可視長3.0単位未満、または (b)可視率35%未満かつ
 *    連続した可視部分が3.0単位未満、の対象画があるレシピは要検品へ。
 *    ただし偏・つくり入替のように対象画が全画の半数以上を占めるものは、
 *    見える対象画が残っていればタップ対象は判別できるため、全対象画が
 *    隠れた場合のみ要検品にする（明の入替で日1画目が月1画目に一致する等）。
 *    除去型（opacity<0.5の対象画）は点忘れヒット円があるため対象外。
 */
import { Core, deformationMetrics, pathPoints, boundsOfPoints } from './lib_dataset.mjs';

/* ---------- 幾何ヘルパー ---------- */
function distPtSeg(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const L = dx * dx + dy * dy;
  let t = L ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}
function distToPoly(p, q) {
  let m = Infinity;
  for (let j = 0; j < q.length - 1; j++) m = Math.min(m, distPtSeg(p, q[j], q[j + 1]));
  return m;
}
function segInt(a, b, c, d) {
  const r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]];
  const den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-9) return false;
  const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den;
  const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
  return t > 0.02 && t < 0.98 && u > 0.02 && u < 0.98;
}
function crossings(p, q) {
  let n = 0;
  for (let i = 0; i < p.length - 1; i++)
    for (let j = 0; j < q.length - 1; j++)
      if (segInt(p[i], p[i + 1], q[j], q[j + 1])) n++;
  return n;
}
function bboxOf(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y);
    x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}
function centroidOf(pts) {
  let x = 0, y = 0;
  for (const p of pts) { x += p[0]; y += p[1]; }
  return [x / pts.length, y / pts.length];
}
function angleDeg(pts) {
  const a = pts[0], b = pts[pts.length - 1];
  return Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI;
}

/* レシピの幾何特徴を測る。対象画が無い（追加画のみ）場合は最小限を返す。 */
export function recipeGeometry(recipe) {
  const base = new Map(recipe.baseStrokes.map((s) => [s.index, pathPoints(s.d)]));
  const mis = new Map(recipe.mistakeStrokes.map((s) => [s.index, {
    pts: pathPoints(s.d), opacity: s.opacity ?? 1,
  }]));
  const changed = [];
  for (const [i, bp] of base) {
    const m = mis.get(i);
    if (!m) { changed.push(i); continue; }
    if (m.opacity < 0.5) { changed.push(i); continue; }
    const a = Core.resample(bp, Core.MORPH_N);
    const b = Core.resample(m.pts, Core.MORPH_N);
    let mx = 0;
    for (let k = 0; k < a.length; k++) {
      mx = Math.max(mx, Math.hypot(a[k][0] - b[k][0], a[k][1] - b[k][1]));
    }
    if (mx > 0.3) changed.push(i);
  }
  for (const i of mis.keys()) if (!base.has(i)) changed.push(i);
  const targets = [...new Set(recipe.targetStrokeIndices)];
  // リレイアウト系（横画本数・均一化・れっか等）は対象画のうち
  // 移動量がほぼ0の画があり得るため、完全一致でなく
  // 「変化画が対象画の部分集合で、少なくとも1画変化」を条件にする。
  const changedEqTargets = changed.length > 0 &&
    changed.every((i) => targets.includes(i));

  const allBasePts = [...base.values()].flat();
  const kanjiBox = bboxOf(allBasePts);
  const g = { changed, targets, changedEqTargets, kanjiBox };
  // 追加・伸長部分の可視長。新規部分（追加画、または対象画から離れた伸長部）の
  // うち、他の既存画の中心線から2.0単位以上離れている長さを測る。
  {
    const params = recipe.engineParams || {};
    let kind = null;
    if (recipe.engineId === 'E_RADICAL_ONE_STROKE_DIFF' ||
        (recipe.engineId === 'E_DOT_ADD_REMOVE' && params.addedDots > 0) ||
        (recipe.engineId === 'E_DOT_COUNT' && params.dotCount > params.baseDotCount) ||
        ((recipe.engineId === 'E_HBAR_COUNT' || recipe.engineId === 'E_VBAR_COUNT') && params.barCount > params.baseBarCount)) kind = 'add';
    else if (((recipe.engineId === 'E_HBAR_PIERCE_CLOSE' ||
               recipe.engineId === 'E_VBAR_PIERCE_CLOSE') && params.pierceAmount > 0) ||
             recipe.engineId === 'E_KIHEN_LONG_HARAI') kind = 'extend';
    if (kind) {
      let vis = 0, newLen = 0;
      for (const ti of targets) {
        const m = mis.get(ti);
        if (!m || m.opacity < 0.5) continue; // 除去型は対象外（点が消える変化）
        const pts = [];
        for (let i = 1; i < m.pts.length; i++) {
          const a = m.pts[i - 1], b = m.pts[i];
          const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
          const n = Math.max(1, Math.ceil(d / 0.25));
          for (let k = (i === 1 ? 0 : 1); k <= n; k++) {
            pts.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
          }
        }
        for (let i = 1; i < pts.length; i++) {
          const seg = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
          const dOwn = base.has(ti) ? distToPoly(pts[i], base.get(ti)) : Infinity;
          const isNew = kind === 'add' ? (!base.has(ti) || dOwn > 1.0) : dOwn > 0.75;
          if (!isNew) continue;
          newLen += seg;
          const dOther = Math.min(...[...base.entries()].filter(([j]) => j !== ti)
            .map(([, q]) => distToPoly(pts[i], q)), Infinity);
          if (dOther > 2.0) vis += seg;
        }
      }
      g.visibleNew = { kind, vis: Math.round(vis * 10) / 10, newLen: Math.round(newLen * 10) / 10 };
    }
  }
  // 対象画そのものの可視長（2026-12-16）。誤字側で、対象画のうち他の全画の
  // 中心線から2.0単位以上離れている部分の長さ・割合・最長連続部分を測る。
  {
    const misList = [...mis.entries()]
      .filter(([, m]) => m.opacity >= 0.5)
      .map(([index, m]) => ({ index, pts: m.pts, box: bboxOf(m.pts) }));
    const densify = (pts) => {
      const out = [];
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const n = Math.max(1, Math.ceil(d / 0.5));
        for (let k = (i === 1 ? 0 : 1); k <= n; k++) {
          out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
        }
      }
      return out.length ? out : pts;
    };
    g.targetVisibility = [];
    for (const ti2 of targets) {
      const m = mis.get(ti2);
      if (!m || m.opacity < 0.5) continue; // 除去型は点忘れヒット円で拾える
      const others = misList.filter((o) => o.index !== ti2);
      const pts = densify(m.pts);
      let len = 0, vis = 0, run = 0, maxRun = 0;
      for (let i = 1; i < pts.length; i++) {
        const seg = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
        len += seg;
        let dMin = Infinity;
        for (const o of others) {
          const b = o.box;
          if (pts[i][0] < b.x0 - 2 || pts[i][0] > b.x1 + 2 ||
              pts[i][1] < b.y0 - 2 || pts[i][1] > b.y1 + 2) continue;
          dMin = Math.min(dMin, distToPoly(pts[i], o.pts));
          if (dMin <= 2.0) break;
        }
        if (dMin > 2.0) { vis += seg; run += seg; maxRun = Math.max(maxRun, run); }
        else run = 0;
      }
      const ratio = len > 0 ? vis / len : 1;
      // 判定は表示用に丸めた値で行う（漁の可視長2.96≒3.0のような境界で
      // 目視判別できるものを落とさない。visibleNewの判定とも揃える）。
      const visR = Math.round(vis * 10) / 10;
      const ratioR = Math.round(ratio * 1000) / 1000;
      const maxRunR = Math.round(maxRun * 10) / 10;
      g.targetVisibility.push({
        index: ti2,
        len: Math.round(len * 10) / 10,
        vis: visR,
        ratio: ratioR,
        maxRun: maxRunR,
        hidden: visR < 3.0 || (ratioR < 0.35 && maxRunR < 3.0),
      });
    }
    g.hiddenTargets = g.targetVisibility.filter((t) => t.hidden);
  }
  const ti = targets.find((i) => base.has(i));
  if (ti === undefined) return g;
  const bp = base.get(ti), mp = mis.get(ti).pts;
  const others = [...base.entries()].filter(([i]) => i !== ti);
  g.ti = ti;
  g.crossBase = others.reduce((n, [, p]) => n + crossings(bp, p), 0);
  g.crossMis = others.reduce((n, [, p]) => n + crossings(mp, p), 0);
  g.crossDelta = g.crossMis - g.crossBase;
  g.angleDelta = Math.abs(angleDeg(mp) - angleDeg(bp));
  g.startMove = Math.hypot(bp[0][0] - mp[0][0], bp[0][1] - mp[0][1]);
  g.endMove = Math.hypot(bp[bp.length - 1][0] - mp[mp.length - 1][0],
    bp[bp.length - 1][1] - mp[mp.length - 1][1]);
  const endInfo = (basePt, misPt) => {
    let best = null;
    for (const [i, p] of others) {
      const d = distToPoly(basePt, p);
      if (!best || d < best.baseDist) best = { index: i, baseDist: d, poly: p };
    }
    if (!best) return { baseDist: Infinity, misDistSame: Infinity, misDistAny: Infinity };
    return {
      index: best.index,
      baseDist: best.baseDist,
      misDistSame: distToPoly(misPt, best.poly),
      misDistAny: Math.min(...others.map(([, p]) => distToPoly(misPt, p))),
    };
  };
  g.startEnd = endInfo(bp[0], mp[0]);
  g.endEnd = endInfo(bp[bp.length - 1], mp[mp.length - 1]);
  g.baseCentroid = centroidOf(bp);
  g.misCentroid = centroidOf(mp);
  g.baseBox = bboxOf(bp);
  g.misBox = bboxOf(mp);
  // 対象画すべての幅比の最小値（横画長短逆転は対象が2画で、片方だけ縮む）
  g.minTargetWidthRatio = Math.min(...targets.filter((i) => base.has(i) && mis.has(i))
    .map((i) => bboxOf(mis.get(i).pts).w / Math.max(1, bboxOf(base.get(i)).w)));
  if (recipe.engineId === 'E_HEN_TSUKURI_SWAP') {
    // 部品の所属は移動方向で判定する（右へ動いた画＝偏、左へ動いた画＝つくり）。
    // 重心位置で分けると、幅の広いつくりの左寄りの画を偏と誤認する。
    const dxOf = (i) => centroidOf(mis.get(i).pts)[0] - centroidOf(base.get(i))[0];
    const leftIdx = targets.filter((i) => base.has(i) && mis.has(i) && dxOf(i) > 0);
    const rightIdx = targets.filter((i) => base.has(i) && mis.has(i) && dxOf(i) < 0);
    const partBox = (idxs, src) => idxs.length
      ? bboxOf(idxs.flatMap((i) => (src === 'base' ? base.get(i) : mis.get(i).pts))) : null;
    g.swap = {
      leftBase: partBox(leftIdx, 'base'), rightBase: partBox(rightIdx, 'base'),
      leftMis: partBox(leftIdx, 'mis'), rightMis: partBox(rightIdx, 'mis'),
      leftCount: leftIdx.length, rightCount: rightIdx.length,
    };
    if (g.swap.leftMis && g.swap.rightMis) {
      g.swap.overlapW = Math.max(0,
        Math.min(g.swap.leftMis.x1, g.swap.rightMis.x1) -
        Math.max(g.swap.leftMis.x0, g.swap.rightMis.x0));
      g.swap.inverted = g.swap.leftMis.cx > g.swap.rightMis.cx;
    }
  }
  return g;
}

/* エンジン別自動検品。verified=true のとき、一律の要検品理由
 * （検出範囲・低スコア・変形量の偏り）を付けない。 */
function autoReview(recipe, metrics, geo) {
  const eng = recipe.engineId;
  const params = recipe.engineParams || {};
  if (!geo.changedEqTargets) return { verified: false, fail: '対象画と変化画が一致しない' };
  if (metrics.maxDeviation > 0) return { verified: false, fail: '枠外へ少し出る' };

  switch (eng) {
    case 'E_HBAR_PIERCE_CLOSE':
    case 'E_VBAR_PIERCE_CLOSE': {
      if ((params.pierceAmount || 0) > 0) {
        const moved = geo.startMove > geo.endMove
          ? { move: geo.startMove, info: geo.startEnd }
          : { move: geo.endMove, info: geo.endEnd };
        if (moved.move >= 8 && moved.info.baseDist <= 4 && moved.info.misDistSame >= 5) {
          return { verified: true, rule: '端点が接していた画を5px以上越えて突き抜け' };
        }
        return { verified: false, fail: '突き抜け先が幾何で確認できない' };
      }
      // 閉じる方向: 端点が8px以上内側へ引かれていること
      // （枠を越えていた画が枠内に収まる変化が視認できる）。
      if (Math.max(geo.startMove, geo.endMove) >= 8) {
        return { verified: true, rule: '端点が8px以上内側へ引かれて枠内に閉じる' };
      }
      return { verified: false, fail: '閉じ込みが幾何で確認できない' };
    }
    case 'E_STROKE_DETACH': {
      for (const info of [geo.startEnd, geo.endEnd]) {
        if (info.baseDist <= 2.6 && info.misDistSame >= 4.2 && info.misDistAny >= 3) {
          return { verified: true, rule: '接筆端点に4.2px以上の間隔' };
        }
      }
      return { verified: false, fail: '接筆の間隔が小さい／別画に近い' };
    }
    case 'E_VERTICAL_BALANCE': {
      // 2026-12-15判断: 位置・バランス系はTier2寄りのため、幾何基準を
      // 満たしても自動では品質okにせず、Tier2候補として要検品へ寄せる。
      return { verified: false, fail: '縦画バランスはTier2候補として要検品' };
    }
    case 'E_HBAR_LENGTH_SWAP': {
      // 極端な変形だけ要検品へ（横画が元の0.4倍未満に縮むと字が崩れすぎる）。
      if (geo.minTargetWidthRatio < 0.4) {
        return { verified: false, fail: '横画が元の0.4倍未満に縮む極端な変形' };
      }
      return { verified: true, rule: '従来基準' };
    }
    case 'E_HEN_TSUKURI_SWAP': {
      const s = geo.swap;
      // slotGapが大きく負（弱-34等）は偏・つくりの実bboxが深く重なり、
      // 入替で形状が崩壊するため要検品にする（敵対的レビュー指摘）。
      if ((params.slotGap ?? 0) < -12) {
        return { verified: false, fail: '入替前の部品の重なりが大きい（slotGap）' };
      }
      // 部品の幅を保ったまま位置だけ交換する方式のため、部品幅比が
      // 大きくても字は崩れない（旧方式の幅比3倍超の要検品は廃止）。
      if (s && s.leftCount && s.rightCount && s.inverted && s.overlapW <= 18) {
        return { verified: true, rule: '左右重心が反転し部品の重なり18px以下' };
      }
      return { verified: false, fail: '入替後の部品の重なりが大きい' };
    }
    case 'E_SHORT_HARAI_TO_HBAR': {
      if (geo.angleDelta >= 25 || metrics.maxMove >= 18) {
        return { verified: true, rule: '画の向きが25度以上変化／最大移動18px以上' };
      }
      return { verified: false, fail: '向きの変化が小さい' };
    }
    case 'E_TSUKURI_ONE_POINT': {
      if (Math.abs(params.dx || 0) >= 7 && metrics.maxMove <= 22) {
        return { verified: true, rule: 'つくり縦画の7px以上平行移動' };
      }
      return { verified: false, fail: '平行移動量が範囲外' };
    }
    case 'E_RIGHT_HARAI_ORIGIN': {
      if (geo.startMove >= 11 && geo.endMove <= 1 && geo.crossDelta <= 3) {
        return { verified: true, rule: '右払い始点が11px以上移動し終点不動' };
      }
      return { verified: false, fail: '右払い曲線の交差増加が大きい' };
    }
    case 'E_HEN_HARAIAGE_FLAT': {
      const drag = metrics.doctorDragDistance ?? 99;
      if ((geo.angleDelta >= 8 && metrics.maxMove >= 2.2 && drag >= 3) ||
          (geo.angleDelta >= 5.5 && drag >= 4)) {
        return { verified: true, rule: '払い上げ角度が8度以上寝ている' };
      }
      return { verified: false, fail: '寝かせる角度変化が小さい' };
    }
    case 'E_CROSS_SHIFT': {
      if (geo.crossBase >= 1 && metrics.maxMove >= 6) {
        return { verified: true, rule: '交差していた画が6px以上ずれ' };
      }
      return { verified: false, fail: '交差ずれが幾何で確認できない' };
    }
    case 'E_LONG_HARAI_CROSS_SHIFT': {
      // 交点ずれ量7.5px以上のみ明らかな誤字（TIER_1）。未満はEXEMPTで
      // 生成側で除外されるため、ここに来るのは閾値以上のものだけ。
      if ((params.shiftPx ?? 0) >= 7.5) {
        return { verified: true, rule: '長左払いの交点ずれ7.5px以上' };
      }
      return { verified: false, fail: '長左払いの交点ずれが7.5px未満' };
    }
    default:
      return { verified: true, rule: '従来基準' };
  }
}

export function assessRecipe(recipe, ctx = {}) {
  const reasons = [];
  let level = 'ok';
  const review = (code) => { reasons.push(code); if (level === 'ok') level = 'review'; };
  const exclude = (code) => { reasons.push(code); level = 'exclude'; };

  if (recipe.tier === 'EXEMPT') exclude('EXEMPT');

  if (recipe.engineId === 'E_HEN_TSUKURI_SWAP' && ctx.label) {
    const m = ctx.label.match(/偏（(.+?)）とつくり（(.+?)）/);
    if (m && m[1] === m[2]) exclude('同一要素の左右入替');
  }

  if (recipe.engineId === 'E_CROSS_SHIFT') {
    const ti = recipe.targetStrokeIndices.find((i) => i < recipe.strokeCount);
    const elem = ti !== undefined ? recipe.baseStrokes[ti].kvgElement : null;
    if (elem === '心' || elem === '忄' || (ctx.label || '').includes('心の点')) {
      exclude('心の点の位置ずれは許容字形');
    }
  }

  const metrics = deformationMetrics(recipe);
  let maxDev = -Infinity;
  for (const s of recipe.mistakeStrokes) {
    maxDev = Math.max(maxDev, boundsOfPoints(pathPoints(s.d)));
  }
  metrics.maxDeviation = Math.round(maxDev * 100) / 100;
  if (maxDev > 8) exclude('枠外逸脱が大きい');

  const doctor = recipe.modeData?.doctor;
  if (doctor && doctor.type.startsWith('drag_')) {
    const d = Math.hypot(doctor.handleStart[0] - doctor.handleEnd[0],
      doctor.handleStart[1] - doctor.handleEnd[1]);
    metrics.doctorDragDistance = Math.round(d * 100) / 100;
  }

  const geo = recipeGeometry(recipe);
  // 手作りレシピ（data/manual_recipes.json、個別判断済み）は、
  // 対象画一致と視認可能な変形があれば品質okとする。
  const manualOk = ctx.manual && geo.changedEqTargets &&
    (metrics.structural >= 1 || metrics.maxMove >= 4);
  const auto = level === 'exclude'
    ? { verified: false, fail: '除外' }
    : manualOk
      ? { verified: true, rule: '手作りレシピ（個別判断・対象画一致・視認可能）' }
      : autoReview(recipe, metrics, geo);
  metrics.autoReview = auto.verified ? auto.rule : `要検品: ${auto.fail}`;

  if (metrics.structural === 0 && metrics.meanMove < 0.35 && metrics.maxMove < 1.2) {
    exclude('変形量がほぼ無い');
  } else if (level !== 'exclude' && !auto.verified) {
    review(auto.fail);
    if (metrics.structural === 0 && (metrics.meanMove < 1.0 || metrics.maxMove < 3)) {
      review('変形量が小さい');
    }
    if (metrics.meanMove > 14 || metrics.maxMove > 42) review('変形量が大きい');
    if (maxDev > 0) review('枠外へ少し出る');
    if (typeof ctx.score === 'number' && ctx.score < 58) review('検出スコアが低い');
    if (metrics.doctorDragDistance != null && metrics.doctorDragDistance < 4) {
      review('お医者さん操作のドラッグ距離が短い');
    }
    if (metrics.doctorDragDistance != null && metrics.doctorDragDistance > 60) {
      review('お医者さん操作のドラッグ距離が長い');
    }
  } else {
    if (metrics.doctorDragDistance != null && metrics.doctorDragDistance > 60) {
      review('お医者さん操作のドラッグ距離が長い');
    }
    if (recipe.engineId === 'E_HBAR_LENGTH_SWAP' &&
        (recipe.engineParams.lengthDelta ?? 99) < 6) {
      review('横画の長さ差が小さい');
    }
  }
  if (geo.visibleNew && geo.visibleNew.newLen > 2 && geo.visibleNew.vis < 3.0) {
    review('追加・伸長部分が他の画に重なってほぼ見えない');
  }
  if (geo.hiddenTargets && geo.hiddenTargets.length) {
    metrics.hiddenTargetStrokes = geo.hiddenTargets.map((t) => ({
      index: t.index, vis: t.vis, len: t.len, ratio: t.ratio, maxRun: t.maxRun,
    }));
    // 対象画が全画の半数以上（偏・つくり入替等）は、見える対象画が
    // 残っていればタップ対象は判別できるため、全対象画が隠れたときだけ。
    const targets = [...new Set(recipe.targetStrokeIndices)];
    const coversMost = targets.length * 2 >= (recipe.strokeCount || targets.length);
    const allHidden = geo.targetVisibility.length > 0 &&
      geo.hiddenTargets.length >= geo.targetVisibility.length;
    if (!coversMost || allHidden) {
      review('対象画が他の画に重なってほぼ見えない');
    }
  }
  if (ctx.sentenceFallback) review('例文が定型文フォールバック');

  return { level, reasons, metrics, score: ctx.score ?? null, label: ctx.label || null };
}
