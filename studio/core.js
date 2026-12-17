/* =========================================================================
 * 漢字まちがい生成スタジオ v3 — コア（DOM非依存）
 * KanjiVG筆画（viewBox 0 0 109 109）に対する誤字生成エンジン20種、
 * 例外ガード判定、レシピJSON（kanji_recipe_schema_v1）生成。
 * ブラウザ単一HTMLに埋め込むほか、Node検証からも require できる。
 * 筆画データの出典: KanjiVG (CC BY-SA 3.0) https://kanjivg.tagaini.net
 * ========================================================================= */
'use strict';

/* ---------- エンジンID正規化（docs/engine-id-mapping.md） ---------- */
const OLD_ENGINE_ID_MAP = {
  E_VERTICAL_PIERCE: 'E_VBAR_PIERCE_CLOSE',
  E_TSUKURI_CONVERGE: 'E_TSUKURI_ONE_POINT',
  E_UPPER_CROSS_SHIFT: 'E_LONG_HARAI_CROSS_SHIFT',
  E_LEFT_RIGHT_SWAP: 'E_HEN_TSUKURI_SWAP',
  E_HBAR_LENGTH: 'E_HBAR_LENGTH_SWAP',
};
function normalizeEngineId(id) {
  return OLD_ENGINE_ID_MAP[id] || id;
}

/* ---------- 基本ユーティリティ ---------- */
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const r2 = (v) => Math.round(v * 100) / 100;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const smoothstep = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

/* ---------- SVGパス解析（M/L/H/V/C/S/Q/T/Z/A、相対コマンド対応） ----------
 * 戻り値: 3次ベジェ区間の配列 [{p0,c1,c2,p1}]（直線は制御点1/3分割で表現） */
function parsePath(d) {
  const tokens = String(d).match(/[MmLlHhVvCcSsQqTtZzAa]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
  const segs = [];
  let i = 0, cmd = null, cur = [0, 0], startPt = [0, 0], prevCtrl = null, prevCmd = '';
  const isCmd = (t) => /^[A-Za-z]$/.test(t);
  const num = () => parseFloat(tokens[i++]);
  const lineTo = (p) => {
    segs.push({ p0: cur.slice(), c1: [cur[0] + (p[0] - cur[0]) / 3, cur[1] + (p[1] - cur[1]) / 3],
                c2: [cur[0] + 2 * (p[0] - cur[0]) / 3, cur[1] + 2 * (p[1] - cur[1]) / 3], p1: p.slice() });
    cur = p.slice(); prevCtrl = null;
  };
  while (i < tokens.length) {
    if (isCmd(tokens[i])) { cmd = tokens[i++]; }
    if (!cmd) break;
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    if (C === 'Z') { if (dist(cur, startPt) > 0.01) lineTo(startPt); cmd = null; prevCmd = 'Z'; continue; }
    if (i >= tokens.length || isCmd(tokens[i])) { cmd = null; continue; }
    if (C === 'M') {
      let x = num(), y = num();
      if (rel) { x += cur[0]; y += cur[1]; }
      cur = [x, y]; startPt = [x, y]; prevCtrl = null;
      cmd = rel ? 'l' : 'L'; // Mの後続座標は暗黙のL
    } else if (C === 'L') {
      let x = num(), y = num();
      if (rel) { x += cur[0]; y += cur[1]; }
      lineTo([x, y]);
    } else if (C === 'H') {
      let x = num(); if (rel) x += cur[0];
      lineTo([x, cur[1]]);
    } else if (C === 'V') {
      let y = num(); if (rel) y += cur[1];
      lineTo([cur[0], y]);
    } else if (C === 'C') {
      let x1 = num(), y1 = num(), x2 = num(), y2 = num(), x = num(), y = num();
      if (rel) { x1 += cur[0]; y1 += cur[1]; x2 += cur[0]; y2 += cur[1]; x += cur[0]; y += cur[1]; }
      segs.push({ p0: cur.slice(), c1: [x1, y1], c2: [x2, y2], p1: [x, y] });
      prevCtrl = [x2, y2]; cur = [x, y];
    } else if (C === 'S') {
      let x2 = num(), y2 = num(), x = num(), y = num();
      if (rel) { x2 += cur[0]; y2 += cur[1]; x += cur[0]; y += cur[1]; }
      const c1 = (prevCmd === 'C' || prevCmd === 'S') && prevCtrl
        ? [2 * cur[0] - prevCtrl[0], 2 * cur[1] - prevCtrl[1]] : cur.slice();
      segs.push({ p0: cur.slice(), c1, c2: [x2, y2], p1: [x, y] });
      prevCtrl = [x2, y2]; cur = [x, y];
    } else if (C === 'Q') {
      let qx = num(), qy = num(), x = num(), y = num();
      if (rel) { qx += cur[0]; qy += cur[1]; x += cur[0]; y += cur[1]; }
      const c1 = [cur[0] + 2 / 3 * (qx - cur[0]), cur[1] + 2 / 3 * (qy - cur[1])];
      const c2 = [x + 2 / 3 * (qx - x), y + 2 / 3 * (qy - y)];
      segs.push({ p0: cur.slice(), c1, c2, p1: [x, y] });
      prevCtrl = [qx, qy]; cur = [x, y];
    } else if (C === 'T') {
      let x = num(), y = num();
      if (rel) { x += cur[0]; y += cur[1]; }
      const q = (prevCmd === 'Q' || prevCmd === 'T') && prevCtrl
        ? [2 * cur[0] - prevCtrl[0], 2 * cur[1] - prevCtrl[1]] : cur.slice();
      const c1 = [cur[0] + 2 / 3 * (q[0] - cur[0]), cur[1] + 2 / 3 * (q[1] - cur[1])];
      const c2 = [x + 2 / 3 * (q[0] - x), y + 2 / 3 * (q[1] - y)];
      segs.push({ p0: cur.slice(), c1, c2, p1: [x, y] });
      prevCtrl = q; cur = [x, y];
    } else if (C === 'A') {
      num(); num(); num(); num(); num();
      let x = num(), y = num();
      if (rel) { x += cur[0]; y += cur[1]; }
      lineTo([x, y]); // 円弧は終点への直線で近似（KanjiVGには現れない）
    } else {
      break;
    }
    prevCmd = C;
  }
  return segs;
}

function cubicAt(s, t) {
  const u = 1 - t;
  return [
    u * u * u * s.p0[0] + 3 * u * u * t * s.c1[0] + 3 * u * t * t * s.c2[0] + t * t * t * s.p1[0],
    u * u * u * s.p0[1] + 3 * u * u * t * s.c1[1] + 3 * u * t * t * s.c2[1] + t * t * t * s.p1[1],
  ];
}

/* ベジェ区間列を点列にサンプリング（step目安の間隔） */
function sampleSegments(segs, step) {
  step = step || 2.0;
  const pts = [];
  for (const s of segs) {
    const approx = dist(s.p0, s.c1) + dist(s.c1, s.c2) + dist(s.c2, s.p1);
    const n = Math.max(2, Math.ceil(approx / step));
    for (let k = 0; k < n; k++) {
      const p = cubicAt(s, k / n);
      if (!pts.length || dist(pts[pts.length - 1], p) > 0.01) pts.push(p);
    }
  }
  if (segs.length) pts.push(segs[segs.length - 1].p1.slice());
  if (pts.length === 1) pts.push(pts[0].slice());
  return pts;
}

function polyLen(pts) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += dist(pts[i - 1], pts[i]);
  return L;
}

/* 弧長均一にN点へリサンプル（モーフ補間の対応付け用） */
function resample(pts, N) {
  if (!pts.length) return Array.from({ length: N }, () => [0, 0]);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
  const total = cum[cum.length - 1] || 1;
  const out = [];
  let j = 0;
  for (let k = 0; k < N; k++) {
    const target = total * k / (N - 1);
    while (j < cum.length - 2 && cum[j + 1] < target) j++;
    const segLen = (cum[j + 1] - cum[j]) || 1;
    const t = clamp((target - cum[j]) / segLen, 0, 1);
    out.push([
      pts[j][0] + (pts[j + 1][0] - pts[j][0]) * t,
      pts[j][1] + (pts[j + 1][1] - pts[j][1]) * t,
    ]);
  }
  return out;
}

function ptsBBox(pts) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const p of pts) {
    if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0];
    if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1];
  }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}
function centroid(pts) {
  let x = 0, y = 0;
  for (const p of pts) { x += p[0]; y += p[1]; }
  return [x / pts.length, y / pts.length];
}

/* 点列→滑らかなSVGパス（Catmull-Rom→3次ベジェ） */
function smoothPathD(pts) {
  if (!pts.length) return 'M0,0';
  const f = (v) => String(r2(v));
  if (pts.length < 3) return `M${f(pts[0][0])},${f(pts[0][1])}L${f(pts[pts.length - 1][0])},${f(pts[pts.length - 1][1])}`;
  let d = `M${f(pts[0][0])},${f(pts[0][1])}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${f(c1[0])},${f(c1[1])} ${f(c2[0])},${f(c2[1])} ${f(p2[0])},${f(p2[1])}`;
  }
  return d;
}

/* 線分交差。戻り値 [x,y,ta,tb] または null */
function segIntersect(a, b, c, e) {
  const r = [b[0] - a[0], b[1] - a[1]], s = [e[0] - c[0], e[1] - c[1]];
  const den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den;
  const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
  if (t < -0.001 || t > 1.001 || u < -0.001 || u > 1.001) return null;
  return [a[0] + r[0] * t, a[1] + r[1] * t, clamp(t, 0, 1), clamp(u, 0, 1)];
}

/* 2本の点列の交点一覧 [{x,y,ta,tb,steepB}] ta/tbは全体に対する割合 */
function polylineCrossings(A, B) {
  const out = [];
  for (let i = 0; i < A.length - 1; i++) {
    for (let j = 0; j < B.length - 1; j++) {
      const hit = segIntersect(A[i], A[i + 1], B[j], B[j + 1]);
      if (!hit) continue;
      const p = [hit[0], hit[1]];
      if (out.some((o) => dist([o.x, o.y], p) < 3)) continue;
      const db = [B[j + 1][0] - B[j][0], B[j + 1][1] - B[j][1]];
      out.push({
        x: hit[0], y: hit[1],
        ta: (i + hit[2]) / (A.length - 1),
        tb: (j + hit[3]) / (B.length - 1),
        steepB: Math.abs(db[1]) >= Math.abs(db[0]),
        steepRatio: Math.abs(db[1]) / Math.max(0.01, Math.abs(db[0])),
      });
    }
  }
  return out;
}

function distToPolyline(pt, pts) {
  let best = 1e9, bestT = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const ab = [b[0] - a[0], b[1] - a[1]];
    const len2 = ab[0] * ab[0] + ab[1] * ab[1] || 1;
    const t = clamp(((pt[0] - a[0]) * ab[0] + (pt[1] - a[1]) * ab[1]) / len2, 0, 1);
    const p = [a[0] + ab[0] * t, a[1] + ab[1] * t];
    const d = dist(pt, p);
    if (d < best) { best = d; bestT = (i + t) / (pts.length - 1); }
  }
  return { d: best, t: bestT };
}

/* ---------- 漢字データ構築 ----------
 * rec: [char, grade, [[d,type,element,position],...], [[element,position,depth,[indices],original],...]]
 * （build_studio.py の埋め込み形式。外部SVG読み込み時も同形式に変換する） */
const MORPH_N = 28;
function makeKanji(rec) {
  const [char, grade, strokeRecs, groupRecs] = rec;
  const strokes = strokeRecs.map((sr, idx) => {
    const pts = sampleSegments(parsePath(sr[0]), 2.0);
    const bb = ptsBBox(pts);
    return {
      index: idx, d: sr[0], type: sr[1] || null, element: sr[2] || null, position: sr[3] || null,
      pts, ptsN: resample(pts, MORPH_N), bbox: bb,
      start: pts[0], end: pts[pts.length - 1], len: polyLen(pts), centroid: centroid(pts),
    };
  });
  const groups = (groupRecs || []).map((gr) => {
    const allPts = [];
    for (const i of gr[3]) if (strokes[i]) allPts.push(...strokes[i].pts);
    return {
      element: gr[0] || null, position: gr[1] || null, depth: gr[2] || 1,
      indices: gr[3].slice(), original: gr[4] || null,
      bbox: allPts.length ? ptsBBox(allPts) : { x0: 0, y0: 0, x1: 0, y1: 0, w: 0, h: 0, cx: 0, cy: 0 },
    };
  });
  const allPts = [];
  for (const s of strokes) allPts.push(...s.pts);
  const K = {
    char, grade, strokes, groups,
    bbox: allPts.length ? ptsBBox(allPts) : { x0: 0, y0: 0, x1: 109, y1: 109, w: 109, h: 109, cx: 54.5, cy: 54.5 },
    elementsOfStroke(i) {
      const set = new Set();
      if (strokes[i] && strokes[i].element) set.add(strokes[i].element);
      for (const g of groups) {
        if (g.indices.includes(i)) {
          if (g.element) set.add(g.element);
          if (g.original) set.add(g.original);
        }
      }
      return [...set];
    },
    allElements() {
      const set = new Set([char]);
      for (const g of groups) { if (g.element) set.add(g.element); if (g.original) set.add(g.original); }
      return [...set];
    },
  };
  return K;
}

/* ---------- 筆画分類（kvg:type＋幾何） ---------- */
const typeBase = (s) => (s.type ? s.type[0] : '');
const isHBar = (s) => typeBase(s) === '㇐' ||
  (s.bbox.w >= 18 && s.bbox.h <= 11 && s.end[0] - s.start[0] >= 12);
const isVBar = (s) => typeBase(s) === '㇑' ||
  (s.bbox.h >= 22 && s.bbox.w <= 13 && Math.abs(s.end[0] - s.start[0]) <= 8 && s.end[1] - s.start[1] >= 15);
const isDot = (s) => typeBase(s) === '㇔' && s.len <= 24;
const isLeftHarai = (s) => typeBase(s) === '㇒';
const isRightHarai = (s) => typeBase(s) === '㇏';
const isHookStroke = (s) => ['㇚', '㇟', '㇆'].includes(typeBase(s));

/* ---------- 点列変形ヘルパー ---------- */
const mapPts = (pts, fn) => pts.map((p, i) => fn(p, i / (pts.length - 1), i));
const translatePts = (pts, dx, dy) => mapPts(pts, (p) => [p[0] + dx, p[1] + dy]);

/* 端点ストレッチ（3区間: 不動→なだらかに伸縮→端点が全量移動。始筆・終筆の形を保つ） */
function endpointStretch(pts, which, delta, span) {
  span = span || 0.4;
  return mapPts(pts, (p, t) => {
    const u = which === 'end' ? (t - (1 - span)) / span : (span - t) / span;
    const w = smoothstep(u);
    return [p[0] + delta[0] * w, p[1] + delta[1] * w];
  });
}
function rotatePts(pts, pivot, ang) {
  const c = Math.cos(ang), s = Math.sin(ang);
  return mapPts(pts, (p) => {
    const dx = p[0] - pivot[0], dy = p[1] - pivot[1];
    return [pivot[0] + dx * c - dy * s, pivot[1] + dx * s + dy * c];
  });
}
/* 画の主部（始筆・終筆を除く中央部）の角度[deg]。右上がりが負。
 * 横画は全体に右上がり（中央値約-6度）で書かれているため、
 * 払い上げを「真横（0度）」にすると周囲から浮く。 */
function mainAngleDeg(pts) {
  const q = pts.slice(Math.floor(pts.length * 0.15), Math.ceil(pts.length * 0.85));
  const mx = q.reduce((a, b) => a + b[0], 0) / q.length;
  const my = q.reduce((a, b) => a + b[1], 0) / q.length;
  let sxy = 0, sxx = 0;
  for (const [x, y] of q) { sxy += (x - mx) * (y - my); sxx += (x - mx) * (x - mx); }
  return Math.atan2(sxy, Math.max(sxx, 1e-6)) * 180 / Math.PI;
}
/* 払い上げを寝かせる目標角度: 同じ字の通常横画の中央値より3.5度寝かせ、
 * -4.5〜-1度に収める。通常横画よりは寝ているので「払い上げに
 * なっていない」ことは分かるが、字全体の右上がり基調は保たれる。 */
function haraiageTargetDeg(K, targetIndex) {
  const angs = K.strokes
    .filter((o) => o.index !== targetIndex && typeBase(o) === '㇐' && o.bbox.w >= 18)
    .map((o) => mainAngleDeg(o.ptsN)).sort((a, b) => a - b);
  const med = angs.length ? angs[Math.floor(angs.length / 2)] : -6.5;
  return clamp(med + 3.5, -4.5, -1);
}
/* 横画の左右伸縮。縮めるときはy方向の偏差（右上がりの傾き・始筆と
 * 終筆の上下差）も同じ比率で縮め、傾きを保った自然な1本の横棒にする。
 * xだけ縮めると傾きが急になり、始筆・終筆が二重に見える。 */
function scaleHBarPts(s, targetW, sc) {
  const ratio = 1 + (targetW / s.bbox.w - 1) * sc;
  const yRatio = ratio < 1 ? ratio : 1;
  return mapPts(s.ptsN, (p) => [
    s.bbox.cx + (p[0] - s.bbox.cx) * ratio,
    s.bbox.cy + (p[1] - s.bbox.cy) * yRatio,
  ]);
}
/* 消える画: 中心へ縮小＋透明化（fade_scale） */
function fadeOutStroke(s) {
  const c = s.centroid;
  return { pts: mapPts(s.ptsN, (p) => [c[0] + (p[0] - c[0]) * 0.3, c[1] + (p[1] - c[1]) * 0.3]), opacity: 0 };
}
/* 追加する点・短い画の点列（始点→終点の緩い曲線） */
function makeDotPts(from, to, bow) {
  bow = bow == null ? 1.5 : bow;
  const ctrl = [(from[0] + to[0]) / 2 + bow, (from[1] + to[1]) / 2 - bow * 0.4];
  const pts = [];
  for (let k = 0; k < MORPH_N; k++) {
    const t = k / (MORPH_N - 1), u = 1 - t;
    pts.push([u * u * from[0] + 2 * u * t * ctrl[0] + t * t * to[0],
              u * u * from[1] + 2 * u * t * ctrl[1] + t * t * to[1]]);
  }
  return pts;
}
const clampPts = (pts) => mapPts(pts, (p) => [clamp(p[0], -6, 115), clamp(p[1], -6, 115)]);

/* ---------- 例外ガード判定 ----------
 * exception_guard_v2 meta.matchingSemantics どおり:
 * (chars一致) または (kvgElement交差 かつ kvgPosition指定があれば一致) し、
 * engineIdがtargetEnginesに含まれ、paramsConditionを満たし、excludeCharsでないとき一致。
 * 複数一致時は EXEMPT > TIER_2_CALLIGRAPHY > TIER_1_TYPO。
 * paramsCondition は {キー:{equals|min|max}} 形式。旧形式 {キーMax:値} は上限。 */
const TIER_RANK = { TIER_1_TYPO: 1, TIER_2_CALLIGRAPHY: 2, EXEMPT: 3 };
function paramsConditionOk(cond, params) {
  if (!cond) return true;
  for (const key of Object.keys(cond)) {
    let name = key, spec = cond[key];
    if (key.endsWith('Max')) { name = key.slice(0, -3); spec = { max: spec }; }
    else if (key.endsWith('Min')) { name = key.slice(0, -3); spec = { min: spec }; }
    if (!(name in params)) return false;
    const v = params[name];
    if (spec.equals !== undefined && v !== spec.equals) return false;
    if (spec.max !== undefined && v > spec.max) return false;
    if (spec.min !== undefined && v < spec.min) return false;
  }
  return true;
}
function guardCheck(guard, q) {
  const engineId = normalizeEngineId(q.engineId);
  const params = q.params || {};
  const elements = q.elements || [];
  const effective = [engineId];
  if (engineId === 'E_HBAR_LENGTH_SWAP' && params.mode === 'equalize') effective.push('E_HBAR_EQUALIZE');
  const matched = [];
  let tier = 'TIER_1_TYPO';
  const rules = (guard.radicalRules || []).concat(guard.characterRules || []);
  for (const rule of rules) {
    const m = rule.match || {};
    if ((m.excludeChars || []).includes(q.char)) continue;
    if (!rule.targetEngines.some((e) => effective.includes(e))) continue;
    const charHit = (m.chars || []).includes(q.char);
    const elemHit = (m.kvgElement || []).some((e) => elements.includes(e));
    if (!charHit && !elemHit) continue;
    if (elemHit && !charHit && m.kvgPosition && !m.kvgPosition.includes(q.position)) continue;
    if (!paramsConditionOk(rule.paramsCondition, params)) continue;
    matched.push(rule);
    if (TIER_RANK[rule.tierOverride] > TIER_RANK[tier]) tier = rule.tierOverride;
  }
  return { tier, matched };
}

/* ---------- エンジンメタ（既定Tier・児童向け文言・モード既定値） ---------- */
const ENGINE_META = {
  E_VBAR_PIERCE_CLOSE: { defaultTier: 'TIER_1_TYPO', doctor: 'drag_stretch', category: '線の長さ・突き抜け',
    explanation: 'たて画が よこ画を つきぬけている／とどいていないよ。',
    advice: 'たて画は、よこ画の所で 止まる長さにしよう。', distractors: ['たて画は 下まで つきぬけさせよう。', 'よこ画を へらそう。'] },
  E_HBAR_PIERCE_CLOSE: { defaultTier: 'TIER_1_TYPO', doctor: 'drag_stretch', category: '線の長さ・突き抜け',
    explanation: 'よこ画が わくを つきぬけている／中にとじこもっているよ。',
    advice: 'よこ画の はしが、わくの外か中か たしかめよう。', distractors: ['よこ画は いつも わくの中に おさめよう。', 'たて画を ふやそう。'] },
  E_DOT_ADD_REMOVE: { defaultTier: 'TIER_1_TYPO', doctor: 'tap_add_dot', category: '点の有無',
    explanation: '点が たりない／よけいな点が あるよ。',
    advice: '点が いる字か、いらない字か たしかめよう。', distractors: ['点は いつも 2つ 打とう。', '点を 大きくしよう。'] },
  E_DOT_COUNT: { defaultTier: 'TIER_1_TYPO', doctor: 'tap_add_dot', category: '点の数',
    explanation: '点の数が ちがうよ。',
    advice: '点の数を 数えて たしかめよう。', distractors: ['点は 多いほど よいよ。', '点を 線に しよう。'] },
  E_TSUKURI_ONE_POINT: { defaultTier: 'TIER_1_TYPO', doctor: 'drag_slide', category: '線の位置・くっつき方',
    explanation: 'つくりの たて画が 左はしに よりすぎているよ。',
    advice: 'つくりの たて画は、上の よこ画の まん中あたりから 下ろそう。', distractors: ['つくりの たて画は、左はしに くっつけよう。', 'よこ画を もっと 長くしよう。'] },
  // 左払いの通る交点位置は、微差なら間違いと言えないが、交点が明らかに
  // 上へ大きくずれる場合は明らかな誤字（2026-12-16篠崎判断）。
  // ずれ量（shiftPx）7.5px以上をTIER_1、未満をEXEMPTとして候補ごとに判定する。
  E_LONG_HARAI_CROSS_SHIFT: { defaultTier: 'TIER_1_TYPO', doctor: 'drag_slide', category: '線の通る場所',
    explanation: '長い 左はらいが 通る 交わる所が ちがうよ。',
    advice: '長い 左はらいは、下の よこ画と 交わる所を 通ろう。', distractors: ['左はらいは 一番上を 通ろう。', '左はらいを 短くしよう。'] },
  E_KIHEN_LONG_HARAI: { defaultTier: 'TIER_1_TYPO', doctor: 'drag_stretch', category: '線の長さ・はらい方',
    explanation: 'きへんの 4画目が 長く はらいすぎているよ。',
    advice: 'きへんの 4画目は 短く とめよう。', distractors: ['きへんの 4画目は 長く はらおう。', 'きへんの たて画を へらそう。'] },
  E_HEN_HARAIAGE_FLAT: { defaultTier: 'TIER_2_CALLIGRAPHY', doctor: 'drag_angle', category: '線の向き（書写）',
    explanation: 'へんの 最後の画が ねてしまって、はらい上げに なっていないよ。きれいな字チェックだよ。',
    advice: 'へんの 最後の画は、右上がりに はらい上げよう。', distractors: ['へんの 最後の画は ねかせて 書こう。', 'へんを 大きくしよう。'] },
  // 短い左払いの横画化は多くがTIER_1（2026-12-16篠崎決定・表どおり）。
  // 反系（反・坂・板・飯・返・仮）はガードCHR_HAN_SHORT_HARAIでTIER_2隔離、
  // 化・花・貨はCHR_KA_HI_STROKE、たけかんむりはRAD_TAKE_KANMURIでEXEMPT。
  E_SHORT_HARAI_TO_HBAR: { defaultTier: 'TIER_1_TYPO', doctor: 'drag_angle', category: '線の向き',
    explanation: '短い 左はらいが よこ画に なっているよ。',
    advice: '短い 左はらいは、右上から 左下へ はらおう。', distractors: ['短い 左はらいは 左から右へ 引こう。', '左はらいを なくそう。'] },
  E_RIGHT_HARAI_ORIGIN: { defaultTier: 'TIER_2_CALLIGRAPHY', doctor: 'drag_slide', category: '線の始まる場所（書写）',
    explanation: '右はらいの 始まる場所が ちがうよ。きれいな字チェックだよ。',
    advice: '右はらいは、決まった よこ画の 交わる所から 出そう。', distractors: ['右はらいは 一番下の よこ画から 出そう。', '右はらいを 短くしよう。'] },
  E_RADICAL_ONE_STROKE_DIFF: { defaultTier: 'TIER_1_TYPO', doctor: 'tap_add_dot', category: '部首の形',
    explanation: 'にている 部首と まちがえているよ。',
    advice: '部首の 画数を 数えて たしかめよう。', distractors: ['にている部首は どちらでも よいよ。', '部首を なくそう。'] },
  E_HEN_TSUKURI_SWAP: { defaultTier: 'TIER_1_TYPO', doctor: 'swap_parts', category: '部分の位置',
    explanation: 'へんと つくりが 左右 ぎゃくに なっているよ。',
    advice: 'へんは 左、つくりは 右に 置こう。', distractors: ['へんは 右に 置こう。', 'つくりを なくそう。'] },
  E_HBAR_LENGTH_SWAP: { defaultTier: 'TIER_1_TYPO', doctor: 'drag_stretch', category: '線の長さ',
    explanation: 'よこ画の 長い・短いが ぎゃくに なっているよ。',
    advice: '上の よこ画と 下の よこ画、どちらが 長いか たしかめよう。', distractors: ['よこ画は 全部 同じ長さに しよう。', 'よこ画を ふやそう。'] },
  E_HANE_TOME: { defaultTier: 'TIER_2_CALLIGRAPHY', doctor: 'drag_angle', category: 'はね・とめ（書写）',
    explanation: 'はねる所・とめる所が ちがうよ。きれいな字チェックだよ。',
    advice: '教科書の字の はね・とめを よく見よう。', distractors: ['はねは いつも つけよう。', 'はねは いつも なくそう。'] },
  E_STROKE_DETACH: { defaultTier: 'TIER_2_CALLIGRAPHY', doctor: 'drag_slide', category: '線のくっつき方（書写）',
    explanation: 'くっつくはずの 線が はなれているよ。きれいな字チェックだよ。',
    advice: '線と線が くっつく所を たしかめよう。', distractors: ['線は はなして 書こう。', '線を ふやそう。'] },
  // 交差位置の微差も同種のためEXEMPT（2026-12-16篠崎判断の横断適用）。
  E_CROSS_SHIFT: { defaultTier: 'EXEMPT', doctor: 'drag_slide', category: '線の交わる場所',
    explanation: '線と線の 交わる場所が ずれているよ。',
    advice: '線が 交わる場所を 教科書の字で たしかめよう。', distractors: ['交わる場所は どこでも よいよ。', '線を 短くしよう。'] },
  E_VERTICAL_SPLIT: { defaultTier: 'TIER_1_TYPO', doctor: 'drag_slide', category: '線のつながり',
    explanation: 'まん中の たて画が とちゅうで 切れて 分かれているよ。',
    advice: 'まん中の たて画は まっすぐ 一本で 下ろそう。', distractors: ['たて画は とちゅうで ずらそう。', 'たて画を 2本に しよう。'] },
  E_VERTICAL_BALANCE: { defaultTier: 'TIER_1_TYPO', doctor: 'drag_slide', category: '線の位置・バランス',
    explanation: 'たて画の 位置の バランスが くずれているよ。',
    advice: 'たて画は 決まった位置に 下ろそう。', distractors: ['たて画は どこに 置いても よいよ。', 'たて画を なくそう。'] },
  E_HBAR_COUNT: { defaultTier: 'TIER_1_TYPO', doctor: 'tap_remove_dot', category: 'よこ画の本数',
    explanation: 'よこ画の 本数が ちがうよ。',
    advice: 'よこ画の 本数を 数えて たしかめよう。', distractors: ['よこ画は 多いほど よいよ。', 'よこ画を 点に しよう。'] },
  E_VBAR_COUNT: { defaultTier: 'TIER_1_TYPO', doctor: 'tap_remove_dot', category: 'たて画の本数',
    explanation: 'たて画の 本数が ちがうよ。',
    advice: 'たて画の 本数を 数えて たしかめよう。', distractors: ['たて画は 多いほど よいよ。', 'たて画を 点に しよう。'] },
  // モック43・v1 E7/E8: 折れ↔曲がり、曲がりはね／折れはね／反りはね。
  // モックでは誤字として提示されていたが、字体としては許容範囲の書写差
  // なのでTIER_2（きれいな字チェック）に隔離して復元する。
  E_STROKE_BEND_HANE: { defaultTier: 'TIER_2_CALLIGRAPHY', doctor: 'drag_angle', category: '折れ・曲がり・はね方（書写）',
    explanation: '線の 折れ方・曲がり方・はね方が ちがうよ。きれいな字チェックだよ。',
    advice: '教科書の字は、折れる所か 曲がる所か よく見よう。', distractors: ['線は いつも 丸く 曲げよう。', '線は いつも カクッと 折ろう。'] },
  // v1 E6: とめ↔はらい、ハ↔八。
  E_TOME_HARAI: { defaultTier: 'TIER_2_CALLIGRAPHY', doctor: 'drag_angle', category: 'とめ・はらい（書写）',
    explanation: 'とめる所・はらう所が ちがうよ。きれいな字チェックだよ。',
    advice: '教科書の字の とめ・はらいを よく見よう。', distractors: ['はらいは いつも とめよう。', '点は 長く はらおう。'] },
};
const ENGINE_IDS = Object.keys(ENGINE_META);

/* 候補オブジェクト生成。apply(scale) は誤字側の画を返す:
 * { strokes: {index:{pts,opacity}}, extra:[{pts,opacity,role}], virtual:[{index,pts,role}] }
 * strokesに無い画は正字のまま。extraは正字に無い追加画（index=画数以降）。 */
function directionExplanation(engineId, params, meta) {
  if (engineId === 'E_VBAR_PIERCE_CLOSE')
    return params.pierceAmount < 0 ? 'たて画が よこ画まで とどいていないよ。' : 'たて画が よこ画を つきぬけているよ。';
  if (engineId === 'E_HBAR_PIERCE_CLOSE')
    return params.pierceAmount < 0 ? 'よこ画が わくの中に とじこもっているよ。' : 'よこ画が わくを つきぬけているよ。';
  if (engineId === 'E_DOT_ADD_REMOVE')
    return params.addedDots > 0 ? 'よけいな点が あるよ。' : '点が たりないよ。';
  if (engineId === 'E_HBAR_COUNT')
    return params.barCount > params.baseBarCount
      ? 'よこ画が 1本 多いよ。' : 'よこ画が 1本 たりないよ。';
  if (engineId === 'E_VBAR_COUNT')
    return params.barCount > params.baseBarCount
      ? 'たて画が 1本 多いよ。' : 'たて画が 1本 たりないよ。';
  return meta.explanation;
}
function makeCandidate(K, guard, spec) {
  const meta = ENGINE_META[spec.engineId];
  const elements = spec.guardElements || [...new Set(spec.targetIndices.flatMap((i) => K.elementsOfStroke(i)))];
  const position = spec.guardPosition !== undefined ? spec.guardPosition
    : (spec.targetIndices.length && K.strokes[spec.targetIndices[0]] ? K.strokes[spec.targetIndices[0]].position : null);
  const cand = {
    engineId: spec.engineId,
    char: K.char,
    grade: K.grade,
    targetIndices: spec.targetIndices.slice(),
    params: spec.params || {},
    score: spec.score || 0,
    label: spec.label || '',
    defaultTier: spec.defaultTier || meta.defaultTier,
    guardElements: elements,
    guardPosition: position,
    explanation: spec.explanation || directionExplanation(spec.engineId, spec.params || {}, meta),
    missingDot: spec.missingDot || null,
    scaleKeys: spec.scaleKeys || [],
    _apply: spec.apply,
    _K: K,
    scaledParams(scale) {
      const p = Object.assign({}, this.params);
      for (const k of this.scaleKeys) if (typeof p[k] === 'number') p[k] = r2(p[k] * scale);
      return p;
    },
    guardAt(scale) {
      return guardCheck(guard, {
        char: this.char, engineId: this.engineId,
        params: this.scaledParams(scale == null ? 1 : scale),
        elements: this.guardElements, position: this.guardPosition,
      });
    },
    tierAt(scale) {
      const g = this.guardAt(scale);
      return TIER_RANK[g.tier] >= TIER_RANK[this.defaultTier] ? g.tier : this.defaultTier;
    },
    apply(scale) {
      const r = this._apply(scale == null ? 1 : scale);
      r.strokes = r.strokes || {};
      r.extra = r.extra || [];
      r.virtual = r.virtual || [];
      for (const k of Object.keys(r.strokes)) {
        r.strokes[k].pts = clampPts(resample(r.strokes[k].pts, MORPH_N));
        if (r.strokes[k].opacity == null) r.strokes[k].opacity = 1;
      }
      for (const e of r.extra) {
        e.pts = clampPts(resample(e.pts, MORPH_N));
        if (e.opacity == null) e.opacity = 1;
      }
      return r;
    },
    key() {
      return [this.char, this.engineId, this.targetIndices.join('.'),
              JSON.stringify(this.params)].join('|');
    },
  };
  const g = cand.guardAt(1);
  cand.guardTier = g.tier;
  cand.matchedRules = g.matched;
  cand.tier = cand.tierAt(1);
  return cand;
}

/* ================= 誤字生成エンジン（検出＋変形） =================
 * 各 detectX(K, guard) は候補配列を返す。変形は実KanjiVG筆画の点列に対する
 * 汎用幾何変形で、morph 0.0〜1.0 は正字点列→誤字点列の線形補間で描画する。 */

/* 横画の、x位置におけるy（点列から補間） */
function hbarYatX(s, x) {
  const pts = s.pts;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    if ((a[0] - x) * (b[0] - x) <= 0 && Math.abs(b[0] - a[0]) > 0.01) {
      const t = (x - a[0]) / (b[0] - a[0]);
      return a[1] + (b[1] - a[1]) * t;
    }
  }
  return s.centroid[1];
}

/* 画の水平部分がx位置で取るyの一覧（折れ画の上辺・下辺も含む）。
 * 田・日・里の枠上辺は横画でなく折れ画（㇕a）の一部なので、
 * 中央縦画の始点が枠上辺で止まっている判定にはこちらが必要。
 * これが無いと田の縦画を上へ突き抜けさせる誤字が生成できない。 */
function horizontalYsAtX(o, x) {
  const ys = [];
  const pts = o.pts;
  for (let i = 0; i < pts.length - 3; i++) {
    const a = pts[i], b = pts[i + 3];
    if (Math.abs(b[0] - a[0]) < 3) continue;
    if (Math.abs(b[1] - a[1]) > Math.abs(b[0] - a[0]) * 0.55) continue;
    if ((a[0] - x) * (b[0] - x) > 0) continue;
    const t = (x - a[0]) / (b[0] - a[0]);
    ys.push(a[1] + (b[1] - a[1]) * t);
  }
  return ys;
}
/* 中央縦画かどうか。モック（v1 E1・gemini①）は中央縦画の突き抜けを
 * 特に優先していた（黒・天・牛・田・里・車・東の真ん中の1本）。
 * 判定: 縦画で、字の中心付近を通り、横画を1本以上貫くもの。 */
function isCentralVBar(K, s) {
  if (!isVBar(s) || s.bbox.h < 20) return false;
  if (Math.abs(s.centroid[0] - K.bbox.cx) > 13) return false;
  return K.strokes.some((o) => o.index !== s.index && isHBar(o) &&
    s.centroid[0] >= o.bbox.x0 && s.centroid[0] <= o.bbox.x1 &&
    o.centroid[1] > s.start[1] + 6 && o.centroid[1] < s.end[1] - 4);
}
/* 上下両端の伸縮を合成する（モックの上突き抜け量・下突き抜け量の両設定）。
 * topExtend>0 で上へ突き抜け、<0 で上端を引っ込める（牛→午）。
 * botExtend>0 で下へ突き抜け、<0 で下端を引っ込める。 */
function vbarPiercePts(s, topExtend, botExtend, sc) {
  let pts = s.ptsN;
  if (topExtend) pts = endpointStretch(pts, 'start', [0, -topExtend * sc]);
  if (botExtend) pts = endpointStretch(pts, 'end', [0, botExtend * sc]);
  return pts;
}
function vbarPierceCandidate(K, guard, s, topExtend, botExtend, score, label) {
  const direction = topExtend && botExtend ? 'both' : topExtend ? 'up' : 'down';
  const pierceAmount = r2(Math.abs(topExtend) >= Math.abs(botExtend) ? topExtend : botExtend);
  return makeCandidate(K, guard, {
    engineId: 'E_VBAR_PIERCE_CLOSE', targetIndices: [s.index],
    params: { direction, pierceAmount, topExtend: r2(topExtend), botExtend: r2(botExtend) },
    scaleKeys: ['pierceAmount', 'topExtend', 'botExtend'],
    score, label,
    apply: (sc) => ({ strokes: { [s.index]: { pts: vbarPiercePts(s, topExtend, botExtend, sc) } } }),
  });
}

/* 1. 縦画の突き抜け／閉じ（中央縦画を特に優先。上下両方設定可） */
function detectVBarPierce(K, guard) {
  const out = [];
  const hbars = K.strokes.filter(isHBar);
  for (const s of K.strokes) {
    if (!isVBar(s) || s.bbox.h < 20) continue;
    const central = isCentralVBar(K, s);
    const prio = central ? 18 : 0;
    // 下端の関係横画（最も下のもの）: 突き抜け／閉じ
    let botExtend = 0, botKind = null;
    const rels = [];
    for (const hb of hbars) {
      if (hb.index === s.index) continue;
      if (s.end[0] < hb.bbox.x0 + 2 || s.end[0] > hb.bbox.x1 - 2) continue;
      const hy = hbarYatX(hb, s.end[0]);
      if (hy < s.start[1] + 12 || hy > s.end[1] + 4.5) continue;
      rels.push({ hb, hy, over: s.end[1] - hy });
    }
    rels.sort((a, b) => b.hy - a.hy);
    if (rels.length) {
      const { over } = rels[0];
      if (over >= -4 && over <= 3.5) { botExtend = 11; botKind = 'pierce'; }
      else if (over >= 5 && over <= 22) { botExtend = -(over - 1); botKind = 'close'; }
    }
    // 上端の関係線（横画＋折れ画の上辺）: 突き抜け／引っ込め
    let topExtend = 0, topKind = null;
    const topYs = [];
    for (const o of K.strokes) {
      if (o.index === s.index) continue;
      for (const hy of horizontalYsAtX(o, s.start[0])) {
        if (hy > s.start[1] - 30 && hy < s.end[1] - 16) topYs.push(hy);
      }
    }
    topYs.sort((a, b) => a - b);
    for (const hy of topYs) {
      const over = hy - s.start[1]; // 正=始点が線より上（突き抜けている量は -over）
      if (over >= -3.5 && over <= 4 && s.start[1] > 13) {
        topExtend = 10; topKind = 'pierce'; break;
      }
      // 上へ突き抜けている始点を線の所まで引っ込める（牛→午）。
      // 線は始点より十分下で、画の下部が線を貫いていること。
      if (over >= 8 && over <= 27 && s.end[1] > hy + 18) {
        topExtend = -(over - 1); topKind = 'close'; break;
      }
    }
    const base = 58 + Math.min(10, s.bbox.h / 8) + prio;
    if (topKind === 'pierce' && botKind === 'pierce') {
      // 黒型: 上下とも止まっている中央縦画は上下同時突き抜けを最優先
      out.push(vbarPierceCandidate(K, guard, s, topExtend, botExtend, base + 8,
        `${s.index + 1}画目${central ? '中央' : ''}縦画を上下へ突き抜け`));
    }
    if (botKind) {
      out.push(vbarPierceCandidate(K, guard, s, 0, botExtend, base,
        botKind === 'pierce' ? `${s.index + 1}画目${central ? '中央' : ''}縦画を下へ突き抜け`
                              : `${s.index + 1}画目${central ? '中央' : ''}縦画の突き抜けを閉じる`));
    }
    if (topKind) {
      out.push(vbarPierceCandidate(K, guard, s, topExtend, 0, base - (botKind ? 4 : 0),
        topKind === 'pierce' ? `${s.index + 1}画目${central ? '中央' : ''}縦画を上へ突き抜け`
                             : `${s.index + 1}画目${central ? '中央' : ''}縦画の上突き抜けを引っ込める`));
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 3);
}

/* 2. 横画の突き抜け／閉じ
 * 閉じ: 横画の端が枠の左右の縦画を突き抜けているとき、その端だけを
 * 枠の内側へ引く（舟・再・母・女型）。中央縦画との交点を「枠」と
 * 誤認して両端を中央まで縮めると横画が短い棒状に潰れる（王・車・里で
 * 実測）ため、閉じる側の交点は画の中心から十分離れていることを要求する。 */
const KAKOI_CHARS = '口日目田白自百四西回国園図';
function detectHBarPierce(K, guard) {
  const out = [];
  for (const s of K.strokes) {
    if (!isHBar(s) || s.bbox.w < 16) continue;
    const frames = [];
    for (const o of K.strokes) {
      if (o.index === s.index) continue;
      for (const c of polylineCrossings(s.pts, o.pts)) {
        if (c.steepRatio >= 0.55) frames.push(c.x);
      }
    }
    frames.sort((a, b) => a - b);
    const uniqFrames = frames.filter((x, i) => i === 0 || x - frames[i - 1] > 4);
    if (uniqFrames.length) {
      const cx = s.bbox.cx;
      const leftCands = uniqFrames.filter((x) => x < cx - 8);
      const rightCands = uniqFrames.filter((x) => x > cx + 8);
      const leftFrame = leftCands.length ? leftCands[0] : null;
      const rightFrame = rightCands.length ? rightCands[rightCands.length - 1] : null;
      const overL = leftFrame == null ? -99 : leftFrame - s.start[0];
      const overR = rightFrame == null ? -99 : s.end[0] - rightFrame;
      let closeL = overL >= 4.5 && overL <= 34;
      let closeR = overR >= 4.5 && overR <= 34;
      // 両端を閉じると潰れる字（女）は、突き抜けの大きい側だけ閉じる
      if (closeL && closeR && s.bbox.w - (overL + 2.5) - (overR + 2.5) < s.bbox.w * 0.42) {
        if (overL >= overR) closeR = false; else closeL = false;
      }
      if (closeL || closeR) {
        const dL = closeL ? Math.min(overL + 2.5, 23) : 0, dR = closeR ? -Math.min(overR + 2.5, 23) : 0;
        const resultW = s.bbox.w - dL + dR;
        if (resultW >= s.bbox.w * 0.42) {
          out.push(makeCandidate(K, guard, {
            engineId: 'E_HBAR_PIERCE_CLOSE', targetIndices: [s.index],
            params: { direction: closeL && closeR ? 'both' : closeL ? 'left' : 'right',
                      pierceAmount: r2(-Math.min(closeL ? overL : 99, closeR ? overR : 99)),
                      leftExtend: r2(-dL), rightExtend: r2(dR) },
            scaleKeys: ['pierceAmount', 'leftExtend', 'rightExtend'],
            score: 62 + (closeL && closeR ? 12 : 0), label: `${s.index + 1}画目横画を枠内に閉じる`,
            apply: (sc) => {
              let pts = s.ptsN;
              if (dL) pts = endpointStretch(pts, 'start', [dL * sc, 0]);
              if (dR) pts = endpointStretch(pts, 'end', [dR * sc, 0]);
              return { strokes: { [s.index]: { pts } } };
            },
          }));
          continue;
        }
      }
    }
    // 枠内横画の突き抜け: 端点が他画に接している。目型は左右両端同時。
    const internal = (s.type && /[ab]/.test(s.type)) || '口日目田'.includes(s.element || '');
    if (!internal) continue;
    const touchEnd = {};
    for (const which of ['end', 'start']) {
      const pt = which === 'end' ? s.end : s.start;
      touchEnd[which] = K.strokes.some((o) => o.index !== s.index &&
        distToPolyline(pt, o.pts).d <= 3.6);
    }
    if (!touchEnd.end && !touchEnd.start) continue;
    // 同じ部品内に下の横画がある内側横画（目の中棒・田の中棒）は両端同時。
    // 最下段の横画（口・田の底）は右端のみ（底辺全体が伸びる形にしない）。
    const hasBarBelow = K.strokes.some((o) => o.index !== s.index && isHBar(o) &&
      o.element === s.element && o.centroid[1] > s.centroid[1] + 8);
    const both = touchEnd.end && touchEnd.start && hasBarBelow;
    const mk = (amount, score, label) => makeCandidate(K, guard, {
      engineId: 'E_HBAR_PIERCE_CLOSE', targetIndices: [s.index],
      params: { direction: both ? 'both' : touchEnd.end ? 'right' : 'left', pierceAmount: amount,
                leftExtend: both || !touchEnd.end ? amount : 0,
                rightExtend: both || touchEnd.end ? amount : 0 },
      scaleKeys: ['pierceAmount', 'leftExtend', 'rightExtend'], score, label,
      apply: (sc) => {
        let pts = s.ptsN;
        if (both || !touchEnd.end) pts = endpointStretch(pts, 'start', [-amount * sc, 0]);
        if (both || touchEnd.end) pts = endpointStretch(pts, 'end', [amount * sc, 0]);
        return { strokes: { [s.index]: { pts } } };
      },
    });
    out.push(mk(10, 56 + ('口日目田'.includes(K.char) ? 14 : 0),
      `${s.index + 1}画目横画を${both ? '左右へ' : ''}大きく突き抜け`));
    if (KAKOI_CHARS.includes(K.char)) {
      out.push(mk(3, 62, `${s.index + 1}画目横画の微小突き出し（ガード検証）`));
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 3);
}

/* 3. 点の抜け／余分な点追加 */
const DOT_EXCLUDE_ELEMENTS = ['氵', '冫', '灬', '糸', '糹', '雨', '⻗', '心', '忄', '竹', '⺮', '⻌', '辶', '礻', '衤'];
function detectDotAddRemove(K, guard) {
  const out = [];
  for (const s of K.strokes) {
    if (!isDot(s)) continue;
    const elems = K.elementsOfStroke(s.index);
    if (elems.some((e) => DOT_EXCLUDE_ELEMENTS.includes(e))) continue;
    let minD = 1e9;
    for (const o of K.strokes) if (o.index !== s.index) minD = Math.min(minD, distToPolyline(s.centroid, o.pts).d);
    const score = 70 + (s.element === '丶' ? 10 : 0) + (minD > 5 ? 6 : 0);
    out.push(makeCandidate(K, guard, {
      engineId: 'E_DOT_ADD_REMOVE', targetIndices: [s.index],
      params: { removedDots: 1 }, score, label: `${s.index + 1}画目の点を抜く`,
      missingDot: { cx: r2(clamp(s.centroid[0], 0, 109)), cy: r2(clamp(s.centroid[1], 0, 109)), r: 9 },
      apply: () => ({
        strokes: { [s.index]: fadeOutStroke(s) },
        virtual: [{ index: s.index, pts: s.ptsN, role: 'missing_dot' }],
      }),
    }));
  }
  out.sort((a, b) => b.score - a.score);
  const kept = out.slice(0, 2);
  // えんにょう（廴）への点追加 = TIER_1
  const ennyou = K.groups.find((g) => g.element === '廴');
  if (ennyou) {
    const bb = ennyou.bbox;
    const from = [clamp(bb.x0 + 4, 4, 100), clamp(bb.y0 - 13, 5, 100)];
    const to = [from[0] + 10, from[1] + 8.5];
    kept.push(makeCandidate(K, guard, {
      engineId: 'E_DOT_ADD_REMOVE', targetIndices: [K.strokes.length],
      params: { addedDots: 1 }, score: 86, label: 'えんにょうに余分な点を打つ',
      guardElements: ['廴'], guardPosition: ennyou.position,
      missingDot: { cx: r2((from[0] + to[0]) / 2), cy: r2((from[1] + to[1]) / 2), r: 9 },
      apply: () => ({
        extra: [{ pts: makeDotPts(from, to), opacity: 1, role: 'extra_dot' }],
        virtual: [{ index: K.strokes.length, pts: makeDotPts(from, to), role: 'extra_dot' }],
      }),
    }));
  }
  // 王→玉（点追加で別字化。v1.0モックの定番）
  if (K.char === '王') {
    const from = [72, 46], to = [82, 56];
    kept.push(makeCandidate(K, guard, {
      engineId: 'E_DOT_ADD_REMOVE', targetIndices: [K.strokes.length],
      params: { addedDots: 1 }, score: 84, label: '右に点を打つ（玉になる）',
      missingDot: { cx: 77, cy: 51, r: 9 },
      apply: () => ({
        extra: [{ pts: makeDotPts(from, to), opacity: 1, role: 'extra_dot' }],
        virtual: [{ index: K.strokes.length, pts: makeDotPts(from, to), role: 'extra_dot' }],
      }),
    }));
  }
  // 大→犬（点追加で別字化）
  if (K.char === '大') {
    const from = [67, 20], to = [78, 30.5];
    kept.push(makeCandidate(K, guard, {
      engineId: 'E_DOT_ADD_REMOVE', targetIndices: [K.strokes.length],
      params: { addedDots: 1 }, score: 84, label: '右上に点を打つ（犬になる）',
      missingDot: { cx: 72, cy: 25, r: 9 },
      apply: () => ({
        extra: [{ pts: makeDotPts(from, to), opacity: 1, role: 'extra_dot' }],
        virtual: [{ index: K.strokes.length, pts: makeDotPts(from, to), role: 'extra_dot' }],
      }),
    }));
  }
  return kept;
}

/* 4. 点の個数変更（れっか・しんにょう・祭の夕） */
function detectDotCount(K, guard) {
  const out = [];
  // れっか灬 4点→3点
  const rekka = K.groups.find((g) => g.element === '灬' && g.indices.length >= 4);
  if (rekka) {
    const idx = rekka.indices.slice(0, 4);
    const bb = rekka.bbox;
    const centers = idx.map((i) => K.strokes[i].centroid[0]);
    const targets = [bb.x0 + bb.w * 0.18, bb.cx, bb.x0 + bb.w * 0.82];
    const keep = [idx[0], idx[2], idx[3]];
    out.push(makeCandidate(K, guard, {
      engineId: 'E_DOT_COUNT', targetIndices: idx,
      params: { baseDotCount: 4, dotCount: 3 }, score: 78, label: 'れっかを3点にする',
      guardElements: ['灬'], guardPosition: rekka.position,
      apply: (sc) => {
        const strokes = {};
        strokes[idx[1]] = fadeOutStroke(K.strokes[idx[1]]);
        keep.forEach((si, k) => {
          const dx = (targets[k] - centers[[0, 2, 3][k]]) * sc;
          strokes[si] = { pts: translatePts(K.strokes[si].ptsN, dx, 0) };
        });
        return { strokes, virtual: [{ index: idx[1], pts: K.strokes[idx[1]].ptsN, role: 'missing_dot' }] };
      },
    }));
  }
  // れっか灬 4点→5点（v1.0モックの定番。真ん中へ1点足す）
  if (rekka) {
    const idx = rekka.indices.slice(0, 4);
    const a = K.strokes[idx[1]], b = K.strokes[idx[2]];
    const from = [(a.start[0] + b.start[0]) / 2, (a.start[1] + b.start[1]) / 2];
    const to = [(a.end[0] + b.end[0]) / 2, (a.end[1] + b.end[1]) / 2];
    // モックv1: 5点とも等間隔に再配置する（中央に足すだけにしない）。
    const centers5 = idx.map((i) => K.strokes[i].centroid[0]);
    const bb5 = rekka.bbox;
    const targets5 = [0.08, 0.29, 0.71, 0.92].map((f) => bb5.x0 + bb5.w * f);
    out.push(makeCandidate(K, guard, {
      engineId: 'E_DOT_COUNT', targetIndices: [...idx, K.strokes.length],
      params: { baseDotCount: 4, dotCount: 5 }, score: 76, label: 'れっかを5点にする',
      guardElements: ['灬'], guardPosition: rekka.position,
      missingDot: { cx: r2((from[0] + to[0]) / 2), cy: r2((from[1] + to[1]) / 2), r: 9 },
      apply: (sc) => {
        const strokes = {};
        idx.forEach((si, k) => {
          strokes[si] = { pts: translatePts(K.strokes[si].ptsN, (targets5[k] - centers5[k]) * sc, 0) };
        });
        return { strokes,
          extra: [{ pts: makeDotPts(from, to), opacity: 1, role: 'extra_dot' }],
          virtual: [{ index: K.strokes.length, pts: makeDotPts(from, to), role: 'extra_dot' }] };
      },
    }));
  }
  // しんにょう 1点→2点（TIER_2）/ 0点（TIER_1）
  const shinnyou = K.groups.find((g) => ['⻌', '辶', '⻍'].includes(g.element));
  if (shinnyou) {
    const dotIdx = shinnyou.indices.find((i) => isDot(K.strokes[i]));
    if (dotIdx !== undefined) {
      const ds = K.strokes[dotIdx];
      // モックv2: 既存点を上げて2点を上下に密着させる（間隔約9）。
      const from = [ds.start[0] - 0.5, ds.start[1] + 4.5];
      const to = [ds.end[0] - 0.5, ds.end[1] + 4.5];
      out.push(makeCandidate(K, guard, {
        engineId: 'E_DOT_COUNT', targetIndices: [dotIdx, K.strokes.length],
        params: { baseDotCount: 1, dotCount: 2 }, score: 82, label: 'しんにょうを2点にする',
        guardElements: ['⻌', '辶'], guardPosition: shinnyou.position,
        missingDot: { cx: r2((from[0] + to[0]) / 2), cy: r2((from[1] + to[1]) / 2), r: 9 },
        apply: (sc) => ({
          strokes: { [dotIdx]: { pts: translatePts(ds.ptsN, 0, -4.5 * sc) } },
          extra: [{ pts: makeDotPts(from, to), opacity: 1, role: 'extra_dot' }],
          virtual: [{ index: K.strokes.length, pts: makeDotPts(from, to), role: 'extra_dot' }],
        }),
      }));
      out.push(makeCandidate(K, guard, {
        engineId: 'E_DOT_COUNT', targetIndices: [dotIdx],
        params: { baseDotCount: 1, dotCount: 0 }, score: 80, label: 'しんにょうの点を抜く（0点）',
        guardElements: ['⻌', '辶'], guardPosition: shinnyou.position,
        missingDot: { cx: r2(ds.centroid[0]), cy: r2(ds.centroid[1]), r: 9 },
        apply: () => ({
          strokes: { [dotIdx]: fadeOutStroke(ds) },
          virtual: [{ index: dotIdx, pts: ds.ptsN, role: 'missing_dot' }],
        }),
      }));
    }
  }
  // 祭・察・際: 夕内部2点→1点（EXEMPT検証）
  if ('祭察際'.includes(K.char)) {
    const dots = K.strokes.filter((s) => isDot(s) && s.centroid[1] < 52);
    if (dots.length >= 2) {
      const s = dots[1];
      out.push(makeCandidate(K, guard, {
        engineId: 'E_DOT_COUNT', targetIndices: [s.index],
        params: { baseDotCount: 2, dotCount: 1 }, score: 60, label: '夕の中の点を1つにする（ガード検証）',
        missingDot: { cx: r2(s.centroid[0]), cy: r2(s.centroid[1]), r: 8 },
        apply: () => ({
          strokes: { [s.index]: fadeOutStroke(s) },
          virtual: [{ index: s.index, pts: s.ptsN, role: 'missing_dot' }],
        }),
      }));
    }
  }
  return out;
}

/* 5. つくり縦画の左端1点集中（平行移動＋従属横棒連動） */
function detectTsukuriOnePoint(K, guard) {
  const out = [];
  for (const g of K.groups) {
    if (!(g.position === 'right' || g.element === '斤')) continue;
    if (g.indices.length < 2) continue;
    for (const vi of g.indices) {
      const v = K.strokes[vi];
      if (!isVBar(v) || v.bbox.h < 26) continue;
      const vx = v.ptsN[Math.floor(MORPH_N / 2)][0]; // 縦画中央のxを基準にする
      // 上の横画（左端が縦画より十分左）
      const topBar = g.indices.map((i) => K.strokes[i]).find((s) =>
        isHBar(s) && s.centroid[1] < v.start[1] + 14 && s.start[0] < vx - 7 && s.end[0] > vx - 4);
      if (!topBar) continue;
      const dx = r2(topBar.start[0] + 0.5 - vx);
      if (dx > -7 || dx < -20) continue;
      const subBars = g.indices.map((i) => K.strokes[i]).filter((s) =>
        isHBar(s) && s.index !== topBar.index && s.start[0] >= vx - 4 && s.start[0] <= vx + 9 &&
        s.centroid[1] > v.start[1] + 8).map((s) => s.index);
      const targets = [vi, ...subBars];
      out.push(makeCandidate(K, guard, {
        engineId: 'E_TSUKURI_ONE_POINT', targetIndices: targets,
        params: { dx, subBarIndices: subBars }, scaleKeys: ['dx'],
        score: 88 + (subBars.length ? 6 : 0), label: `つくり縦画を左端へ1点集中（横棒${subBars.length}本連動）`,
        guardElements: K.elementsOfStroke(vi), guardPosition: g.position,
        apply: (sc) => {
          const strokes = {};
          for (const ti of targets) strokes[ti] = { pts: translatePts(K.strokes[ti].ptsN, dx * sc, 0) };
          return { strokes };
        },
      }));
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 2);
}

/* 6. 長左払いの1つ上の交点通過 */
function detectLongHaraiCrossShift(K, guard) {
  const out = [];
  const hbars = K.strokes.filter(isHBar);
  for (const s of K.strokes) {
    if (!isLeftHarai(s) || s.len < 42) continue;
    const dy = s.end[1] - s.start[1], dx = s.end[0] - s.start[0];
    if (dy < 28 || dx > -18 || dy / Math.abs(dx) < 0.5) continue;
    const crosses = [];
    for (const hb of hbars) {
      for (const c of polylineCrossings(s.pts, hb.pts)) crosses.push({ y: c.y, ta: c.ta, hb: hb.index });
    }
    crosses.sort((a, b) => a.y - b.y);
    let uniq = crosses.filter((c, i) => i === 0 || c.y - crosses[i - 1].y > 7);
    if (uniq.length < 2) {
      // 者・考型: 長左払いは下の横画とだけ交わり、上の交点は縦画×上の横画の交点
      for (const o of K.strokes) {
        if (!isVBar(o)) continue;
        const vc = polylineCrossings(s.pts, o.pts);
        if (!vc.length) continue;
        const lowerY = vc[0].y;
        const upperBars = hbars.filter((hb) => {
          const hy = hbarYatX(hb, o.centroid[0]);
          return o.centroid[0] >= hb.bbox.x0 && o.centroid[0] <= hb.bbox.x1 &&
            hy < lowerY - 9 && hy > s.start[1] - 4;
        }).map((hb) => hbarYatX(hb, o.centroid[0])).sort((a, b) => b - a);
        if (upperBars.length) {
          uniq = [{ y: upperBars[0], ta: vc[0].ta }, { y: lowerY, ta: vc[0].ta }];
          break;
        }
      }
    }
    if (uniq.length === 1) {
      // 者・考型: 下の横画とだけ交わる場合、同じ部品内の上の横画を上交点とみなす
      const lower = uniq[0];
      const upperBar = hbars.filter((hb) => hb.index !== lower.hb &&
        hb.centroid[1] < lower.y - 9 && hb.centroid[1] > s.start[1] - 4 &&
        hb.bbox.x1 > s.bbox.x0 && hb.bbox.x0 < s.bbox.x1 &&
        K.groups.some((g) => g.indices.includes(hb.index) && g.indices.includes(lower.hb)))
        .sort((a, b) => b.centroid[1] - a.centroid[1])[0];
      if (upperBar) uniq = [{ y: upperBar.centroid[1], ta: lower.ta }, lower];
    }
    if (uniq.length < 2) continue;
    const upper = uniq[uniq.length - 2], lower = uniq[uniq.length - 1];
    // 変形は左払い全体の平行移動（支点・終点とも同量移動、2026-12-16篠崎指摘）。
    // 交点付近だけを曲げると画が不自然に折れるため、形を保ったまま
    // 純粋な上下（垂直）方向にだけずらし、1つ上の横画と交わるルートにする
    // （2026-12-16篠崎訂正: ななめではなく上下。者なら土の上の交点を通る）。
    // 縦移動量は交点間距離の0.92倍（1つ上の交点付近まで上がる量）。
    // 上限14px: 交点間距離が大きい字で字形が崩れるほど上げない。
    const shiftMag = Math.min((lower.y - upper.y) * 0.92, 14);
    let shiftDy = -shiftMag;
    const shiftDx = 0;
    // 字枠からはみ出さないよう、始点が上端に当たる場合は移動量を抑える。
    if (s.bbox.y0 + shiftDy < 3) {
      const k = Math.max(0, (s.bbox.y0 - 3) / Math.abs(shiftDy));
      shiftDy *= k;
    }
    // 判定量は平行移動後の描画上の最大偏差（Hausdorff距離）。
    // 縦移動量そのものは斜め画では見た目のずれを過大評価する。
    const moved = translatePts(s.ptsN, shiftDx, shiftDy);
    const shiftPx = Math.max(...moved.map((p) => distToPolyline(p, s.ptsN).d));
    out.push(makeCandidate(K, guard, {
      engineId: 'E_LONG_HARAI_CROSS_SHIFT', targetIndices: [s.index],
      // ずれ量で判定: 最大偏差7.5px以上（交点が明らかに上へグッとずれる）は
      // TIER_1、未満（春等の微差）はEXEMPT。
      defaultTier: shiftPx >= 7.5 ? 'TIER_1_TYPO' : 'EXEMPT',
      params: { crossShift: 1, dx: r2(shiftDx), dy: r2(shiftDy), shiftPx: r2(shiftPx), crossGapPx: r2(lower.y - upper.y) },
      scaleKeys: ['dx', 'dy', 'shiftPx'],
      score: 76 + (K.elementsOfStroke(s.index).includes('耂') ? 10 : 0),
      label: `${s.index + 1}画目長左払い全体を上へ平行移動`,
      apply: (sc) => ({
        strokes: { [s.index]: { pts: translatePts(s.ptsN, shiftDx * sc, shiftDy * sc) } },
      }),
    }));
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 1);
}

/* 7. 木偏4画目の長くはらう化 */
function detectKihenLongHarai(K, guard) {
  const out = [];
  for (const g of K.groups) {
    if (g.element !== '木' || g.position !== 'left' || g.depth !== 1 || g.indices.length < 4) continue;
    const s = K.strokes[g.indices[3]];
    const haraiLength = 32;
    const from = s.start;
    const to = [from[0] + haraiLength, from[1] + haraiLength * 0.46];
    const ctrl = [from[0] + haraiLength * 0.45, from[1] + 1.5];
    out.push(makeCandidate(K, guard, {
      engineId: 'E_KIHEN_LONG_HARAI', targetIndices: [s.index],
      params: { haraiLength }, scaleKeys: ['haraiLength'], score: 84,
      label: '木偏4画目を長くはらう',
      guardElements: ['木'], guardPosition: 'left',
      apply: (sc) => {
        const end = [from[0] + (to[0] - from[0]) * sc, from[1] + (to[1] - from[1]) * sc];
        const c = [from[0] + (ctrl[0] - from[0]) * sc, from[1] + (ctrl[1] - from[1]) * sc];
        const pts = [];
        for (let k = 0; k < MORPH_N; k++) {
          const t = k / (MORPH_N - 1), u = 1 - t;
          pts.push([u * u * from[0] + 2 * u * t * c[0] + t * t * end[0],
                    u * u * from[1] + 2 * u * t * c[1] + t * t * end[1]]);
        }
        return { strokes: { [s.index]: { pts } } };
      },
    }));
  }
  return out.slice(0, 1);
}

/* 8. 払い上げ偏を寝かせる（交差支点ピボット回転。真横にはしない） */
const HEN_CHARS = '女金土王手子牛車馬足舟立';
function detectHenHaraiageFlat(K, guard) {
  const out = [];
  for (const s of K.strokes) {
    const rise = s.start[1] - s.end[1];
    const run = s.end[0] - s.start[0];
    if (run < 18 || rise < (HEN_CHARS.includes(K.char) || s.position === 'left' ? 3.6 : 4.2)) continue;
    if (!(typeBase(s) === '㇐' || typeBase(s) === '㇀')) continue;
    const inHen = s.position === 'left' || HEN_CHARS.includes(K.char) ||
      K.elementsOfStroke(s.index).some((e) => ['女', '金', '釒', '土', '王', '扌', '子', '牛', '車', '馬', '足', '舟', '立', '氵', '冫'].includes(e));
    if (!inHen) continue;
    // 交差支点: 急な画との交点のうち画の中央に最も近いもの
    let pivot = null, bestD = 1e9;
    for (const o of K.strokes) {
      if (o.index === s.index) continue;
      for (const c of polylineCrossings(s.pts, o.pts)) {
        if (!c.steepB) continue;
        const d = Math.abs(c.x - s.bbox.cx);
        if (d < bestD) { bestD = d; pivot = [c.x, c.y]; }
      }
    }
    if (!pivot) pivot = s.ptsN[Math.floor(MORPH_N * 0.4)];
    const ang = Math.atan2(s.end[1] - pivot[1], s.end[0] - pivot[0]);
    if (ang > -0.03) continue; // ほぼ水平なら対象外
    // 真横（0度）ではなく、周囲の横画より少し寝た角度まで回す
    const targetDeg = haraiageTargetDeg(K, s.index);
    const rotDeg = targetDeg - mainAngleDeg(s.ptsN);
    if (rotDeg < 2) continue; // 寝かせる余地が小さい
    out.push(makeCandidate(K, guard, {
      engineId: 'E_HEN_HARAIAGE_FLAT', targetIndices: [s.index],
      params: { angleDeg: r2(rotDeg), targetAngleDeg: r2(targetDeg), pivot: [r2(pivot[0]), r2(pivot[1])] },
      scaleKeys: ['angleDeg'], score: 74 + Math.min(8, rise), label: `${s.index + 1}画目払い上げを寝かせる`,
      apply: (sc) => ({ strokes: { [s.index]: { pts: rotatePts(s.ptsN, pivot, rotDeg * Math.PI / 180 * sc) } } }),
    }));
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 2);
}

/* 9. 短い左払い→横画（とめ）化（筆記方向逆転＋アンカー維持） */
function shortHaraiToHBarPts(K, s, scale) {
  const span = Math.abs(s.end[0] - s.start[0]);
  // 接続アンカー: 急な画との交点があればそこ、無ければ始点
  let anchor = null;
  for (const o of K.strokes) {
    if (o.index === s.index) continue;
    for (const c of polylineCrossings(s.pts, o.pts)) {
      if (c.steepB && c.ta > 0.08 && c.ta < 0.92) { anchor = [c.x, c.y]; break; }
    }
    if (anchor) break;
  }
  let from, to;
  // モック46: 傾きは3.5度固定。アンカーが払いの始点側（右上）にある字
  // （考・新・紙・質）は横画の左端が接続点に接し、中央接続の字
  // （千・毛・手）はアンカーが横画中央に来る。
  const tilt = Math.tan(3.5 * Math.PI / 180);
  if (anchor) {
    const len = span * 1.1 * scale;
    const leftAnchored = anchor[0] > s.start[0] - span * 0.35;
    const cxA = leftAnchored ? anchor[0] + len / 2 - 2 : anchor[0];
    from = [cxA - len / 2, anchor[1] + len / 2 * tilt];
    to = [cxA + len / 2, anchor[1] - len / 2 * tilt];
  } else {
    from = [s.start[0] - span * 0.95 * scale, s.start[1] + (s.end[1] - s.start[1]) * 0.35];
    to = [s.start[0] + span * 0.1 * scale, s.start[1] + (s.end[1] - s.start[1]) * 0.12];
  }
  if (from[0] < 3) { const sh = 3 - from[0]; from[0] += sh; to[0] += sh; }
  if (to[0] > 106) { const sh = to[0] - 106; from[0] -= sh; to[0] -= sh; }
  from[1] = clamp(from[1], 3, 106); to[1] = clamp(to[1], 3, 106);
  return makeDotPts(from, to, -0.8);
}
function detectShortHaraiToHBar(K, guard) {
  const out = [];
  if ('反坂板飯返仮'.includes(K.char)) {
    const tare = K.groups.find((g) => g.element === '厂');
    const s0 = tare ? K.strokes[tare.indices[0]] : K.strokes[0];
    if (s0 && isHBar(s0)) {
      out.push(makeCandidate(K, guard, {
        engineId: 'E_SHORT_HARAI_TO_HBAR', targetIndices: [s0.index],
        params: { lengthRatio: 1 }, scaleKeys: ['lengthRatio'], score: 84,
        label: '1画目の短左払いを横画化',
        guardElements: ['厂'], guardPosition: tare ? tare.position : null,
        apply: (sc) => ({ strokes: { [s0.index]: { pts: makeDotPts(
          [s0.start[0] - 2 * sc, s0.start[1] + 2.5 * sc],
          [s0.end[0] + 3 * sc, s0.start[1] + 2.5 * sc], -0.6) } } }),
      }));
    }
  }
  for (const s of K.strokes) {
    const tb = typeBase(s);
    if (!(tb === '㇒' || tb === '㇇')) continue;
    const dy = s.end[1] - s.start[1], dx = s.end[0] - s.start[0];
    if (tb === '㇒') {
      if (s.len < 14 || s.len > 52 || dy < 4 || dy > 25 || dx > -12) continue;
      const slopeLimit = K.elementsOfStroke(s.index).some((e) => ['斤', '氏', '又', '丂'].includes(e)) ? 1.0 : 0.8;
      if (dy / Math.abs(dx) > slopeLimit) continue;
    } else { // ㇇ 横折れ左払い（反の3画目など）
      if (s.bbox.w < 18 || s.bbox.h > 22) continue;
    }
    const elems = K.elementsOfStroke(s.index);
    if (elems.some((e) => ['亻', '彳', '禾'].includes(e))) continue;
    const bonus = elems.some((e) => ['斤', '氏', '又', '丂', '耂'].includes(e)) || '千毛手反考新紙質'.includes(K.char) ? 10 : 0;
    out.push(makeCandidate(K, guard, {
      engineId: 'E_SHORT_HARAI_TO_HBAR', targetIndices: [s.index],
      params: { lengthRatio: 1 }, scaleKeys: ['lengthRatio'], score: 72 + bonus,
      label: `${s.index + 1}画目短左払いを横画化`,
      apply: (sc) => ({ strokes: { [s.index]: { pts: shortHaraiToHBarPts(K, s, sc) } } }),
    }));
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 2);
}

/* 10. 右払いの開始交点ずれ（春: ②正解→③誤字） */
function detectRightHaraiOrigin(K, guard) {
  const out = [];
  const hbars = K.strokes.filter((s) => isHBar(s) && s.bbox.w >= 18);
  const leftHarais = K.strokes.filter(isLeftHarai);
  for (const s of K.strokes) {
    if (!isRightHarai(s) || s.len < 24) continue;
    const stack = hbars.filter((hb) =>
      hb.centroid[1] >= s.start[1] - 34 && hb.centroid[1] <= s.start[1] + 24 &&
      hb.bbox.x1 > s.start[0] - 28 && hb.bbox.x0 < s.start[0] + 12)
      .sort((a, b) => a.centroid[1] - b.centroid[1]);
    if (stack.length < 2) continue;
    let correctIdx = 0, bestD = 1e9;
    stack.forEach((hb, i) => {
      const d = Math.abs(hb.centroid[1] - s.start[1]);
      if (d < bestD) { bestD = d; correctIdx = i; }
    });
    if (bestD > 17) continue;
    const originList = [];
    if (correctIdx + 1 < stack.length) originList.push(correctIdx + 1);
    if (correctIdx - 1 >= 0) originList.push(correctIdx - 1);
    for (const originIdx of originList) {
    const originBar = stack[originIdx];
    // 目標交点: 左払いと origin横画の交点。無ければ横画上の推定点
    let target = null;
    for (const lh of leftHarais) {
      for (const c of polylineCrossings(lh.pts, originBar.pts)) { target = [c.x + 2, c.y + 1]; break; }
      if (target) break;
    }
    if (!target) target = [s.start[0] - 13, originBar.centroid[1] + 2];
    const delta = [target[0] - s.start[0], target[1] - s.start[1]];
    if (Math.hypot(delta[0], delta[1]) < 6) continue;
    out.push(makeCandidate(K, guard, {
      engineId: 'E_RIGHT_HARAI_ORIGIN', targetIndices: [s.index],
      params: { originBarIndex: originIdx + 1, correctBarIndex: correctIdx + 1 },
      score: 80 + (stack.length >= 3 ? 8 : 0) + ('春奏奉棒夫失美'.includes(K.char) ? 8 : 0)
        - (originIdx < correctIdx ? 6 : 0),
      label: `右払い開始を${correctIdx + 1}本目交点→${originIdx + 1}本目交点へ`,
      apply: (sc) => ({
        strokes: { [s.index]: { pts: mapPts(s.ptsN, (p, t) => {
          const w = Math.exp(-Math.pow(t / 0.42, 2));
          const bulge = 4 * Math.sin(Math.PI * t) * sc;
          return [p[0] + delta[0] * w * sc + bulge, p[1] + delta[1] * w * sc];
        }) } },
      }),
    }));
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 2);
}

/* 11. 1画違いの部首混同（ネ↔衤、禾↔木、广↔厂） */
function detectRadicalOneStrokeDiff(K, guard) {
  const out = [];
  const addStrokeCand = (g, from, to, fromRad, toRad, score, label) => makeCandidate(K, guard, {
    engineId: 'E_RADICAL_ONE_STROKE_DIFF', targetIndices: [K.strokes.length],
    params: { fromRadical: fromRad, toRadical: toRad }, score, label,
    guardElements: [g.element, g.original].filter(Boolean), guardPosition: g.position,
    missingDot: { cx: r2((from[0] + to[0]) / 2), cy: r2((from[1] + to[1]) / 2), r: 9 },
    apply: () => ({
      extra: [{ pts: makeDotPts(from, to), opacity: 1, role: 'added_stroke' }],
      virtual: [{ index: K.strokes.length, pts: makeDotPts(from, to), role: 'added_stroke' }],
    }),
  });
  const removeStrokeCand = (g, si, fromRad, toRad, score, label) => {
    const s = K.strokes[si];
    return makeCandidate(K, guard, {
      engineId: 'E_RADICAL_ONE_STROKE_DIFF', targetIndices: [si],
      params: { fromRadical: fromRad, toRadical: toRad }, score, label,
      guardElements: [g.element, g.original].filter(Boolean), guardPosition: g.position,
      missingDot: { cx: r2(s.centroid[0]), cy: r2(s.centroid[1]), r: 9 },
      apply: () => ({
        strokes: { [si]: fadeOutStroke(s) },
        virtual: [{ index: si, pts: s.ptsN, role: 'removed_stroke_marker' }],
      }),
    });
  };
  const nestedIn = (g, el) => K.groups.some((o) => o !== g && o.element === el &&
    g.indices.every((i) => o.indices.includes(i)) && o.indices.length > g.indices.length);
  for (const g of K.groups) {
    const bb = g.bbox;
    if (g.element === '礻' && g.position === 'left' && !nestedIn(g, '衤')) {
      out.push(addStrokeCand(g, [bb.x1 - 2, bb.y0 + bb.h * 0.3], [bb.x1 - 10, bb.y0 + bb.h * 0.42],
        '礻', '衤', 90, 'しめすへん（ネ）をころもへん（衤）にする'));
    } else if (g.element === '衤' && g.position === 'left' && g.indices.length >= 5) {
      out.push(removeStrokeCand(g, g.indices[3], '衤', '礻', 90, 'ころもへん（衤）をしめすへん（ネ）にする'));
    } else if (g.element === '禾' && g.position === 'left') {
      out.push(removeStrokeCand(g, g.indices[0], '禾', '木', 88, 'のぎへん（禾）をきへん（木）にする'));
    } else if (g.element === '木' && g.position === 'left' && g.depth === 1 && !nestedIn(g, '禾')) {
      const from = [bb.cx + bb.w * 0.28, Math.max(4, bb.y0 - 6)];
      const to = [bb.x0 + 3, bb.y0 + bb.h * 0.22];
      out.push(addStrokeCand(g, from, to, '木', '禾', 80, 'きへん（木）をのぎへん（禾）にする'));
    } else if (g.element === '广' && (g.position === 'tare' || !g.position)) {
      out.push(removeStrokeCand(g, g.indices[0], '广', '厂', 88, 'まだれ（广）をがんだれ（厂）にする'));
    } else if (g.element === '厂' && (g.position === 'tare' || !g.position) && !nestedIn(g, '广')) {
      const from = [bb.x0 + bb.w * 0.42, Math.max(4, bb.y0 - 11)];
      const to = [from[0] + 5, from[1] + 8];
      out.push(addStrokeCand(g, from, to, '厂', '广', 86, 'がんだれ（厂）をまだれ（广）にする'));
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 2);
}

/* 12. 偏とつくりの左右入れ替え（部品の幅を保ったまま位置だけ交換） */
function detectHenTsukuriSwap(K, guard) {
  const left = K.groups.find((g) => g.depth === 1 && g.position === 'left');
  const right = K.groups.find((g) => g.depth === 1 && g.position === 'right');
  if (!left || !right) return [];
  const lb = left.bbox, rb = right.bbox;
  if (lb.w < 8 || rb.w < 8) return [];
  // 部品を相手のスロット幅へ押し込むと、横画がぎゅっと縮んで始筆・終筆が
  // 重なり二重に見える。幅は保ったまま左右の順序だけ交換する
  // （合計幅と間隔は元のままなので字枠に収まる）。
  const gap = rb.x0 - lb.x1;
  const dxLeft = rb.w + gap;   // 偏は右へ
  const dxRight = -(lb.w + gap); // つくりは左へ
  const targets = [...left.indices, ...right.indices];
  const ratio = Math.max(lb.w, rb.w) / Math.min(lb.w, rb.w);
  return [makeCandidate(K, guard, {
    engineId: 'E_HEN_TSUKURI_SWAP', targetIndices: targets,
    params: { slotGap: r2(rb.x0 - lb.x1) },
    score: 64 + (left.indices.length >= 2 && right.indices.length >= 2 ? 8 : 0) + (ratio < 2.2 ? 6 : 0),
    label: `偏（${left.element || '左'}）とつくり（${right.element || '右'}）を左右入替`,
    guardElements: [left.element, right.element].filter(Boolean), guardPosition: null,
    apply: (sc) => {
      const strokes = {};
      for (const i of left.indices) {
        strokes[i] = { pts: translatePts(K.strokes[i].ptsN, dxLeft * sc, 0) };
      }
      for (const i of right.indices) {
        strokes[i] = { pts: translatePts(K.strokes[i].ptsN, dxRight * sc, 0) };
      }
      return { strokes };
    },
  })];
}

/* 13. 横画長短逆転（末↔未、土↔士。天はガードでEXEMPT） */
function detectHBarLengthSwap(K, guard) {
  const hbars = K.strokes.filter((s) => isHBar(s) && s.bbox.w >= 22)
    .sort((a, b) => a.centroid[1] - b.centroid[1]);
  let best = null;
  for (let i = 0; i + 1 < hbars.length; i++) {
    const a = hbars[i], b = hbars[i + 1];
    const dy = b.centroid[1] - a.centroid[1];
    if (dy < 7 || dy > 42) continue;
    const overlap = Math.min(a.bbox.x1, b.bbox.x1) - Math.max(a.bbox.x0, b.bbox.x0);
    if (overlap < Math.min(a.bbox.w, b.bbox.w) * 0.55) continue;
    const diff = Math.abs(a.bbox.w - b.bbox.w);
    const minDiff = K.char === '天' ? 4 : 12;
    if (diff < minDiff) continue;
    if (Math.max(a.bbox.w, b.bbox.w) / Math.min(a.bbox.w, b.bbox.w) > 1.9) continue;
    if (Math.abs(a.bbox.cx - b.bbox.cx) > 16) continue;
    if (!best || diff > best.diff) best = { a, b, diff };
  }
  const out = [];
  // 3本スタック（三・王・羊など）: 均一化と3本逆転（逆ピラミッド）
  for (let i = 0; i + 2 < hbars.length; i++) {
    const trio = [hbars[i], hbars[i + 1], hbars[i + 2]];
    const dys = [trio[1].centroid[1] - trio[0].centroid[1], trio[2].centroid[1] - trio[1].centroid[1]];
    if (dys.some((d) => d < 7 || d > 42)) continue;
    if (trio.some((t) => Math.abs(t.bbox.cx - trio[1].bbox.cx) > 16)) continue;
    const widths = trio.map((t) => t.bbox.w);
    const spread = Math.max(...widths) - Math.min(...widths);
    if (spread < 14) continue;
    const mean = widths.reduce((x, y) => x + y, 0) / 3;
    const bonus = '三王美羊様'.includes(K.char) ? 18 : 6;
    out.push(makeCandidate(K, guard, {
      engineId: 'E_HBAR_LENGTH_SWAP', targetIndices: trio.map((t) => t.index),
      params: { lengthDelta: r2(spread), mode: 'equalize' }, scaleKeys: ['lengthDelta'],
      score: 62 + bonus, label: '横画3本を全部同じ長さにする（均一化）',
      apply: (sc) => ({ strokes: Object.fromEntries(trio.map((t) =>
        [t.index, { pts: scaleHBarPts(t, mean, sc) }])) }),
    }));
    const rev = [...widths].reverse();
    out.push(makeCandidate(K, guard, {
      engineId: 'E_HBAR_LENGTH_SWAP', targetIndices: trio.map((t) => t.index),
      params: { lengthDelta: r2(spread), mode: 'reverse3' }, scaleKeys: ['lengthDelta'],
      score: 60 + bonus, label: '横画3本の長短を逆転',
      apply: (sc) => ({ strokes: Object.fromEntries(trio.map((t, k) =>
        [t.index, { pts: scaleHBarPts(t, rev[k], sc) }])) }),
    }));
    break;
  }
  if (!best) return out;
  const { a, b, diff } = best;
  const scaleX = scaleHBarPts;
  out.push(makeCandidate(K, guard, {
    engineId: 'E_HBAR_LENGTH_SWAP', targetIndices: [a.index, b.index],
    params: { lengthDelta: r2(diff), mode: 'swap' }, scaleKeys: ['lengthDelta'],
    score: 56 + Math.min(12, diff / 2) + ('末未土士天夫失美羊'.includes(K.char) ? 16 : 0),
    label: `${a.index + 1}画目と${b.index + 1}画目の横画長短を逆転`,
    apply: (sc) => ({ strokes: {
      [a.index]: { pts: scaleX(a, b.bbox.w, sc) },
      [b.index]: { pts: scaleX(b, a.bbox.w, sc) },
    } }),
  }));
  return out.sort((x, y) => y.score - x.score).slice(0, 3);
}

/* 14. はね↔とめ */
function haneTransform(s, direction, scale) {
  if (direction === 'remove_hane') {
    const cut = Math.floor(MORPH_N * 0.76);
    const pre = s.ptsN[cut];
    const endY = Math.max(s.end[1], pre[1] + 6);
    return mapPts(s.ptsN, (p, t, k) => {
      if (k <= cut) return p.slice();
      const u = (k - cut) / (MORPH_N - 1 - cut);
      const straight = [pre[0] + 0.5 * u, pre[1] + (endY + 2 - pre[1]) * u];
      return [p[0] + (straight[0] - p[0]) * scale, p[1] + (straight[1] - p[1]) * scale];
    });
  }
  // add_hane: 終筆を左上へはね上げる
  return mapPts(s.ptsN, (p, t) => {
    const u = smoothstep((t - 0.78) / 0.22);
    return [p[0] - 7 * u * scale, p[1] - 4.5 * u * u * scale];
  });
}
function detectHaneTome(K, guard) {
  const out = [];
  for (const s of K.strokes) {
    if (isHookStroke(s) && s.len >= 18) {
      out.push(makeCandidate(K, guard, {
        engineId: 'E_HANE_TOME', targetIndices: [s.index],
        params: { direction: 'remove_hane' }, score: 66, label: `${s.index + 1}画目のはねをとめにする`,
        apply: (sc) => ({ strokes: { [s.index]: { pts: haneTransform(s, 'remove_hane', sc) } } }),
      }));
    }
  }
  // 糸・いとへん下部の縦画（小 vs 三点）: ガードEXEMPT検証
  const ito = K.groups.find((g) => ['糸', '糹'].includes(g.element)) ||
    (K.char === '糸' ? { indices: K.strokes.map((x) => x.index), bbox: K.bbox, position: null } : null);
  if (ito) {
    const v = ito.indices.map((i) => K.strokes[i]).find((s) => isVBar(s) && s.centroid[1] > ito.bbox.cy);
    if (v && !out.some((c) => c.targetIndices.includes(v.index))) {
      out.push(makeCandidate(K, guard, {
        engineId: 'E_HANE_TOME', targetIndices: [v.index],
        params: { direction: 'add_hane' }, score: 62, label: '糸へん下部縦画のはね有無（ガード検証）',
        guardElements: ['糸', '糹'], guardPosition: ito.position,
        apply: (sc) => ({ strokes: { [v.index]: { pts: haneTransform(v, 'add_hane', sc) } } }),
      }));
    }
  }
  // 中央縦画へのはね追加（v1 E2: 木の縦画にはねを付ける）
  for (const s of K.strokes) {
    if (!isVBar(s) || s.bbox.h < 34) continue;
    if (out.some((c) => c.targetIndices.includes(s.index))) continue;
    if (!isCentralVBar(K, s)) continue;
    out.push(makeCandidate(K, guard, {
      engineId: 'E_HANE_TOME', targetIndices: [s.index],
      params: { direction: 'add_hane' }, score: 64 + ('木本'.includes(K.char) ? 10 : 0),
      label: `${s.index + 1}画目縦画にはねを付ける`,
      apply: (sc) => ({ strokes: { [s.index]: { pts: mapPts(s.ptsN, (pt, t) => {
        const u = smoothstep((t - 0.8) / 0.2);
        return [pt[0] - 10 * u * sc, pt[1] - 8 * u * u * sc];
      }) } } }),
    }));
    break;
  }
  // 令系の下部（マ vs 卩）: ガードEXEMPT検証
  if ('令冷鈴零領'.includes(K.char)) {
    const s = K.strokes[K.strokes.length - 1];
    if (!out.some((c) => c.targetIndices.includes(s.index))) {
      out.push(makeCandidate(K, guard, {
        engineId: 'E_HANE_TOME', targetIndices: [s.index],
        params: { direction: 'add_hane' }, score: 60, label: '下部のマ形／卩形の差（ガード検証）',
        apply: (sc) => ({ strokes: { [s.index]: { pts: haneTransform(s, 'add_hane', sc) } } }),
      }));
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 3);
}

/* 15. 接筆離れ */
function detectStrokeDetach(K, guard) {
  const out = [];
  for (const s of K.strokes) {
    if (s.len > 50 || s.len < 7) continue;
    // 枠内横画（㇐a/b）の接筆離れは月・直などの許容字形検証に必要なので対象に含める
    for (const which of ['start', 'end']) {
      const pt = which === 'start' ? s.start : s.end;
      let contact = null;
      for (const o of K.strokes) {
        if (o.index === s.index) continue;
        const r = distToPolyline(pt, o.pts);
        if (r.d <= 2.6 && r.t > 0.06 && r.t < 0.94) { contact = pt; break; }
      }
      if (!contact) continue;
      let dir = [s.centroid[0] - contact[0], s.centroid[1] - contact[1]];
      const dl = Math.hypot(dir[0], dir[1]);
      if (dl < 2) continue;
      dir = [dir[0] / dl, dir[1] / dl];
      const gap = 6;
      out.push(makeCandidate(K, guard, {
        engineId: 'E_STROKE_DETACH', targetIndices: [s.index],
        params: { gap }, scaleKeys: ['gap'], score: 44, label: `${s.index + 1}画目の接筆を離す`,
        apply: (sc) => ({ strokes: { [s.index]: { pts: translatePts(s.ptsN, dir[0] * gap * sc, dir[1] * gap * sc) } } }),
      }));
      break;
    }
  }
  return out.slice(0, 1);
}

/* 16. 交差ずれ */
function detectCrossShift(K, guard) {
  const out = [];
  // 心・したごころの点位置ずれ（ガードEXEMPT検証）
  const kokoro = K.groups.find((g) => ['心', '忄'].includes(g.element)) ||
    (K.char === '心' ? { indices: K.strokes.map((x) => x.index), position: null } : null);
  if (kokoro) {
    const dot = kokoro.indices.map((i) => K.strokes[i]).find((s) => isDot(s));
    if (dot) {
      out.push(makeCandidate(K, guard, {
        engineId: 'E_CROSS_SHIFT', targetIndices: [dot.index],
        params: { shift: 6 }, scaleKeys: ['shift'], score: 46, label: '心の点の位置ずれ（ガード検証）',
        guardElements: ['心', '忄'], guardPosition: kokoro.position,
        apply: (sc) => ({ strokes: { [dot.index]: { pts: translatePts(dot.ptsN, 6 * sc, 0) } } }),
      }));
    }
  }
  for (const s of K.strokes) {
    if (!(isLeftHarai(s) || isRightHarai(s)) || s.len < 20) continue;
    const elems = K.elementsOfStroke(s.index);
    if (elems.includes('亻')) continue;
    let crossesSteep = false;
    for (const o of K.strokes) {
      if (o.index === s.index || !isVBar(o)) continue;
      if (polylineCrossings(s.pts, o.pts).length) { crossesSteep = true; break; }
    }
    if (!crossesSteep) continue;
    const shift = 7.5;
    out.push(makeCandidate(K, guard, {
      engineId: 'E_CROSS_SHIFT', targetIndices: [s.index],
      params: { shift }, scaleKeys: ['shift'],
      score: 54 + ('才材寸'.includes(K.char) ? 12 : 0), label: `${s.index + 1}画目の交差位置をずらす`,
      // モック45/v1 E11: 始筆側を左へ強く動かし「縦画から生える」形。
      apply: (sc) => ({ strokes: { [s.index]: { pts: mapPts(s.ptsN, (pt, t) => {
        const w = 1 - 0.65 * Math.pow(t, 1.2);
        return [pt[0] - shift * w * sc, pt[1] + 2 * w * sc];
      }) } } }),
    }));
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 1);
}

/* 17. 貫通縦画の分断（モック44・v1 E10・v2）
 * 部品境界で実際に2画に切り、隙間gap（既定9）＋下側の横ズレshiftX
 * （既定1.8）を作る。以前は隙間なしで横へ7ずらすだけの「段差ズレ」
 * になっており、モックの分断の形と別物だった。 */
function splitStrokePts(s, splitY, gap, shiftX, sc) {
  const top = [], bot = [];
  const pts = s.pts;
  const cutTop = splitY - gap / 2 * sc, cutBot = splitY + gap / 2 * sc;
  for (let i = 0; i < pts.length; i++) {
    const pt = pts[i];
    if (pt[1] <= cutTop) top.push(pt.slice());
    if (pt[1] >= cutBot) bot.push([pt[0] + shiftX * sc, pt[1]]);
    if (i < pts.length - 1) {
      const a = pts[i], b = pts[i + 1];
      for (const cy of [cutTop, cutBot]) {
        if ((a[1] - cy) * (b[1] - cy) < 0) {
          const t = (cy - a[1]) / (b[1] - a[1]);
          const x = a[0] + (b[0] - a[0]) * t;
          if (cy === cutTop) top.push([x, cy]);
          else bot.unshift([x + shiftX * sc, cy]);
        }
      }
    }
  }
  return { top, bot };
}
function splitCandidate(K, guard, s, splitY, gap, shiftX, score) {
  return makeCandidate(K, guard, {
    engineId: 'E_VERTICAL_SPLIT', targetIndices: [s.index, K.strokes.length],
    params: { gap, shiftX, splitY: r2(splitY) }, scaleKeys: ['gap', 'shiftX'],
    score, label: `${s.index + 1}画目貫通縦画を分断`,
    apply: (sc) => {
      const { top, bot } = splitStrokePts(s, splitY, gap, shiftX, sc);
      return {
        strokes: { [s.index]: { pts: top } },
        extra: [{ pts: bot, opacity: 1, role: 'added_stroke' }],
        virtual: [{ index: K.strokes.length, pts: bot, role: 'added_stroke' }],
      };
    },
  });
}
function detectVerticalSplit(K, guard) {
  const out = [];
  const hbars = K.strokes.filter(isHBar);
  for (const s of K.strokes) {
    // 様10画目のように下端がはねる貫通縦画（㇚）も対象
    const isPierceStem = isVBar(s) || (typeBase(s) === '㇚' && s.bbox.w <= 22 &&
      Math.abs(s.end[0] - s.start[0]) <= 16);
    if (!isPierceStem || s.bbox.h < 42) continue;
    const crossYs = [];
    for (const hb of hbars) {
      if (s.centroid[0] < hb.bbox.x0 || s.centroid[0] > hb.bbox.x1) continue;
      const hy = hbarYatX(hb, s.centroid[0]);
      if (hy > s.start[1] + 10 && hy < s.end[1] - 14) crossYs.push(hy);
    }
    if (crossYs.length < 2 && !(crossYs.length === 1 && s.bbox.h >= 55)) continue;
    // 分断位置は部品境界（画の55%付近の横画交点）。里52.5・様51.5・
    // 車63.5・東63.0 というモック手指定に最も近づく選び方。
    const targetY = s.start[1] + (s.end[1] - s.start[1]) * 0.55;
    crossYs.sort((a, b) => Math.abs(a - targetY) - Math.abs(b - targetY));
    const splitY = crossYs[0];
    out.push(splitCandidate(K, guard, s, splitY, 9, 1.8,
      62 + Math.min(8, s.bbox.h / 10) + crossYs.length * 4 + (isCentralVBar(K, s) ? 8 : 0) - (s.centroid[0] < 36 ? 7 : 0)));
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 2);
}

/* 18. 縦画の左右バランスずれ（モック45③・v1 E11）
 * 寸・村・付・寺の下寸縦画を、基準横画のど真ん中へ寄せる。
 * 寸の点はdxの0.3倍連動する。 */
function detectVerticalBalance(K, guard) {
  const out = [];
  const cx = K.bbox.cx;
  for (const s of K.strokes) {
    if (!isVBar(s) && !isHookStroke(s)) continue;
    if (s.bbox.h < 28) continue;
    const x = s.centroid[0];
    if (Math.abs(x - cx) > 30) continue;
    const crossBars = K.strokes.filter((o) => o.index !== s.index && isHBar(o) &&
      x >= o.bbox.x0 && x <= o.bbox.x1 && o.centroid[1] > s.start[1] && o.centroid[1] < s.end[1]);
    if (!crossBars.length) continue;
    // 基準横画は縦画の上部で交わるもの（寸なら上の横画）
    crossBars.sort((a, b) => a.centroid[1] - b.centroid[1]);
    const ref = crossBars[0];
    let dx = ref.bbox.cx - x;
    if (Math.abs(dx) < 3) dx = x <= cx ? 8.5 : -8.5;
    dx = clamp(dx, -13, 13);
    const isSun = K.elementsOfStroke(s.index).includes('寸');
    const dot = isSun ? K.strokes.find((o) => isDot(o) &&
      K.elementsOfStroke(o.index).includes('寸')) : null;
    const targets = dot ? [s.index, dot.index] : [s.index];
    out.push(makeCandidate(K, guard, {
      engineId: 'E_VERTICAL_BALANCE', targetIndices: targets,
      params: { dx: r2(dx) }, scaleKeys: ['dx'],
      score: 48 + (isSun ? 16 : 0) + ('寸村付寺直真'.includes(K.char) ? 8 : 0),
      label: `${s.index + 1}画目縦画のバランスをずらす`,
      apply: (sc) => {
        const strokes = { [s.index]: { pts: translatePts(s.ptsN, dx * sc, 0) } };
        if (dot) strokes[dot.index] = { pts: translatePts(dot.ptsN, dx * 0.3 * sc, 0) };
        return { strokes };
      },
    }));
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 1);
}

/* 折れ画は上辺と右辺の両方を担う。枠の画を残し、内側だけを配り直す。 */
function framedBarCounts(K, guard, horizontal) {
  const elements = horizontal ? ['日', '目', '田', '曰'] : ['田', '皿'];
  const engineId = horizontal ? 'E_HBAR_COUNT' : 'E_VBAR_COUNT';
  const direction = horizontal ? 'よこ' : 'たて';
  const axis = horizontal ? 1 : 0;
  const frames = new Map();
  const groups = [...K.groups, { element: K.char, indices: K.strokes.map((s) => s.index) }];
  for (const g of groups) {
    if (!elements.includes(g.element)) continue;
    const strokes = g.indices.map((i) => K.strokes[i]);
    const [left, fold] = strokes;
    const bottom = strokes[strokes.length - 1];
    if (!left || !fold || typeBase(left) !== '㇑' ||
        typeBase(fold) !== '㇕' || typeBase(bottom) !== '㇐') continue;
    const inner = strokes.slice(2, -1).filter((s) =>
      typeBase(s) === (horizontal ? '㇐' : '㇑'));
    if (!inner.length) continue;
    const corner = turnPoint(fold);
    if (!corner || corner.ang < 0.8) continue;

    const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    // 下辺が左右に長い皿でも、枠の幅は左右の縦画で決まる。
    const bottomAt = (x) => [x, hbarYatX(bottom, clamp(x, bottom.start[0], bottom.end[0]))];
    const lowerLeft = bottomAt(left.end[0]), lowerRight = bottomAt(fold.end[0]);
    const edges = horizontal
      ? [[fold.start, lowerLeft], [corner.pt, lowerRight]]
      : [[fold.start, corner.pt], [lowerLeft, lowerRight]];
    const from = mix(edges[0][0], edges[1][0], 0.5)[axis];
    const to = mix(edges[0][1], edges[1][1], 0.5)[axis];
    if (to - from < 8 * (inner.length + 1)) continue;

    inner.sort((a, b) => a.centroid[axis] - b.centroid[axis]);
    const candidates = [];
    for (const delta of [1, -1]) {
      const count = inner.length + delta;
      const removed = delta < 0 ? inner[Math.floor(inner.length / 2)] : null;
      const slot = Math.floor(inner.length / 2);
      const assigned = inner.filter((s) => s !== removed);
      if (!removed) assigned.splice(slot, 0, null);
      const template = inner[slot];
      const target = assigned.map((s, i) => {
        const t = (i + 1) / (count + 1);
        const start = mix(...edges[0], t), end = mix(...edges[1], t);
        const src = s || template;
        return { s, pts: mapPts(src.ptsN, (p, u) => {
          const a = mix(src.start, src.end, u), b = mix(start, end, u);
          return [p[0] + b[0] - a[0], p[1] + b[1] - a[1]];
        }) };
      });
      const extra = target.find((item) => !item.s)?.pts;
      const [cx, cy] = removed ? removed.centroid : centroid(extra);
      const virtualIndex = removed ? removed.index : K.strokes.length;
      const score = 86 + (g.element === K.char ? 4 : 0);
      candidates.push(makeCandidate(K, guard, {
        engineId, targetIndices: removed ? inner.map((s) => s.index)
          : [...inner.map((s) => s.index), virtualIndex],
        // 折れ画の一部は間隔の基準に使うが、独立した画数には含めない。
        params: { baseBarCount: inner.length + 1, barCount: count + 1 },
        score, label: `「${g.element}」の${direction}画を1本${removed ? '少なく' : '多く'}する`,
        guardElements: [g.element], guardPosition: template.position,
        missingDot: { cx: r2(cx), cy: r2(cy), r: 12 },
        apply: (sc) => {
          const strokes = Object.fromEntries(target.filter((item) => item.s).map(({ s, pts }) =>
            [s.index, { pts: s.ptsN.map((p, i) => mix(p, pts[i], sc)) }]));
          if (removed) strokes[removed.index] = fadeOutStroke(removed);
          const role = removed ? 'missing_dot' : 'added_stroke';
          return { strokes, extra: extra ? [{ pts: extra, opacity: 1, role }] : [],
            virtual: [{ index: virtualIndex, pts: removed ? removed.ptsN : extra, role }] };
        },
      }));
    }
    frames.set(fold.index, { indices: g.indices, candidates });
  }
  return [...frames.values()];
}

/* 端の画を固定し、間に増減する画は表示順に対応する位置へ置く。 */
function parallelBarLayout(K, bars, axis, extraAt) {
  const start = bars[0].centroid[axis], end = bars[bars.length - 1].centroid[axis];
  const count = bars.length + 1;
  const shift = (s, i) => start + (end - start) * i / (count - 1) - s.centroid[axis];
  const move = (s, offset) => translatePts(s.ptsN, axis === 0 ? offset : 0, axis === 1 ? offset : 0);
  const length = axis === 0 ? 'h' : 'w';
  const before = bars[extraAt - 1], after = bars[extraAt];
  const source = before.bbox[length] <= after.bbox[length] ? before : after;
  const extraOffset = shift(source, extraAt);
  const extra = move(source, extraOffset);
  const shifts = bars.map((s, i) => shift(s, i < extraAt ? i : i + 1));
  const changed = new Map(bars.map((s, i) => [s.index, move(s, shifts[i])]));
  const near = extra.filter((p) => K.strokes.some((s) =>
    distToPolyline(p, changed.get(s.index) || s.pts).d < 2.5)).length;
  if (near / extra.length > 0.35) return null;
  return { source, extra, extraOffset, shifts };
}

/* 19. 横画の本数増減（横線が1本多い／1本たりない）
 * 同じ部品の中で上下に積み重なった横画（目・日・田・里・言・車など）の
 * 間へ1本足す／中間の1本を抜く。2026-12-16篠崎指摘で追加:
 * この定番タイプのエンジン自体が無く、プールに0件だった。
 * 追加画が他の画に長く重なる場合は不自然になるため除く。 */
const HBAR_COUNT_PRIORITY = { '目': 14, '日': 12, '田': 12, '里': 10, '言': 10, '車': 10,
  '王': 8, '一': 8, '耳': 8, '非': 8, '聿': 8, '⺕': 8, '具': 8, '辰': 6, '龷': 6 };
function detectHBarCount(K, guard) {
  const frames = framedBarCounts(K, guard, true);
  const framed = new Set(frames.flatMap((f) => f.indices));
  const bars = K.strokes.filter((s) =>
    !framed.has(s.index) && typeBase(s) === '㇐' && s.bbox.w >= 16 && s.bbox.h <= 12);
  const byElement = new Map();
  for (const b of bars) {
    const key = b.element || K.char;
    if (!byElement.has(key)) byElement.set(key, []);
    byElement.get(key).push(b);
  }
  const stacks = [];
  for (const [element, list] of byElement) {
    list.sort((a, b) => a.centroid[1] - b.centroid[1]);
    let cur = [list[0]];
    for (let i = 1; i < list.length; i++) {
      const prev = cur[cur.length - 1];
      const gap = list[i].centroid[1] - prev.centroid[1];
      const ov = Math.min(list[i].bbox.x1, prev.bbox.x1) -
        Math.max(list[i].bbox.x0, prev.bbox.x0);
      if (gap >= 7 && gap <= 34 && ov >= 0.65 * Math.min(list[i].bbox.w, prev.bbox.w)) {
        cur.push(list[i]);
      } else { stacks.push({ element, bars: cur }); cur = [list[i]]; }
    }
    stacks.push({ element, bars: cur });
  }
  const adds = frames.map(({ candidates: [cand] }) => ({ score: cand.score, cand }));
  const removes = frames.map(({ candidates: [, cand] }) => ({ score: cand.score, cand }));
  for (const { element, bars: st } of stacks) {
    if (st.length < 2) continue;
    const prio = HBAR_COUNT_PRIORITY[element] || 0;
    // 追加: 間隔16以上の隣接横画の真ん中へ、短い方の横画を複製して足す
    for (let i = 0; i < st.length - 1; i++) {
      const gap = st[i + 1].centroid[1] - st[i].centroid[1];
      if (gap < 16) continue;
      const layout = parallelBarLayout(K, st, 1, i + 1);
      if (!layout) continue;
      const { source: src, extra: extraPts, extraOffset: extraDy, shifts } = layout;
      adds.push({
        score: 72 + prio + Math.min(8, gap / 4),
        cand: makeCandidate(K, guard, {
          engineId: 'E_HBAR_COUNT',
          targetIndices: [...st.map((b) => b.index), K.strokes.length],
          params: { baseBarCount: st.length, barCount: st.length + 1 },
          score: 72 + prio + Math.min(8, gap / 4),
          label: `「${element}」のよこ画を1本多くする`,
          guardElements: [element], guardPosition: src.position,
          missingDot: { cx: r2(src.centroid[0]), cy: r2(src.centroid[1] + extraDy), r: 12 },
          apply: (sc) => ({
            strokes: Object.fromEntries(st.map((b, k) =>
              [b.index, { pts: translatePts(b.ptsN, 0, shifts[k] * sc) }])),
            extra: [{ pts: extraPts, opacity: 1, role: 'added_stroke' }],
            virtual: [{ index: K.strokes.length, pts: extraPts, role: 'added_stroke' }],
          }),
        }),
      });
    }
    // 除去: 3本以上の積み重なりの中間の1本を抜く
    if (st.length >= 3) {
      for (let i = 1; i < st.length - 1; i++) {
        const s = st[i];
        const rest = st.filter((b) => b.index !== s.index);
        const ry0 = st[0].centroid[1], ry1 = st[st.length - 1].centroid[1];
        const rShifts = rest.map((b, k) =>
          (ry0 + (ry1 - ry0) * k / Math.max(1, rest.length - 1)) - b.centroid[1]);
        removes.push({
          score: 74 + prio,
          cand: makeCandidate(K, guard, {
            engineId: 'E_HBAR_COUNT', targetIndices: st.map((b) => b.index),
            params: { baseBarCount: st.length, barCount: st.length - 1 },
            score: 74 + prio,
            label: `「${element}」のよこ画を1本少なくする`,
            guardElements: [element], guardPosition: s.position,
            missingDot: { cx: r2(s.centroid[0]), cy: r2(s.centroid[1]), r: 12 },
            apply: (sc) => {
              const strokes = { [s.index]: fadeOutStroke(s) };
              rest.forEach((b, k) => {
                strokes[b.index] = { pts: translatePts(b.ptsN, 0, rShifts[k] * sc) };
              });
              return { strokes,
                virtual: [{ index: s.index, pts: s.ptsN, role: 'missing_dot' }] };
            },
          }),
        });
      }
    }
  }
  // 部品をまたぐ積み重なり（書・農・章など）は、同部品で候補が無い場合だけ
  // 幾何クラスタで中間の1本除去を拾う。追加は重なり事故が多いため行わない。
  if (!adds.length && !removes.length) {
    const all = bars.slice().sort((a, b) => a.centroid[1] - b.centroid[1]);
    const clusters = [];
    for (const b of all) {
      let placed = false;
      for (const cl of clusters) {
        const prev = cl[cl.length - 1];
        const gap = b.centroid[1] - prev.centroid[1];
        const ov = Math.min(b.bbox.x1, prev.bbox.x1) - Math.max(b.bbox.x0, prev.bbox.x0);
        if (gap >= 7 && gap <= 20 && ov >= 0.65 * Math.min(b.bbox.w, prev.bbox.w)) {
          cl.push(b); placed = true; break;
        }
      }
      if (!placed) clusters.push([b]);
    }
    for (const cl of clusters) {
      if (cl.length < 4) continue;
      const mid = cl.slice(1, -1).sort((a, b) => a.bbox.w - b.bbox.w)[0];
      removes.push({
        score: 70,
        cand: makeCandidate(K, guard, {
          engineId: 'E_HBAR_COUNT', targetIndices: [mid.index],
          params: { baseBarCount: cl.length, barCount: cl.length - 1 },
          score: 70, label: 'よこ画を1本少なくする',
          guardElements: [mid.element || K.char], guardPosition: mid.position,
          missingDot: { cx: r2(mid.centroid[0]), cy: r2(mid.centroid[1]), r: 12 },
          apply: () => ({
            strokes: { [mid.index]: fadeOutStroke(mid) },
            virtual: [{ index: mid.index, pts: mid.ptsN, role: 'missing_dot' }],
          }),
        }),
      });
      break;
    }
  }
  // 1字あたり追加1件・除去1件まで（候補上限8件をこのタイプで埋めない）
  const out = [];
  if (adds.length) out.push(adds.sort((a, b) => b.score - a.score)[0].cand);
  if (removes.length) out.push(removes.sort((a, b) => b.score - a.score)[0].cand);
  return out;
}

/* 20. 縦画の本数増減（縦線が1本多い／1本たりない）
 * v1.0モックの E4_vbar_count（冊の縦棒増減、川を4本線に）。冊は配当外だが、
 * 川・くさかんむり（艹の3本化）・皿・無など配当字にも成立する。 */
const VBAR_COUNT_PRIORITY = { '川': 14, '艹': 12, '皿': 10, '無': 10, '面': 8, '田': 8, '臣': 6, '覀': 6 };
function detectVBarCount(K, guard) {
  const frames = framedBarCounts(K, guard, false);
  const framed = new Set(frames.flatMap((f) => f.indices));
  const bars = K.strokes.filter((s) => !framed.has(s.index) && (
    (typeBase(s) === '㇑' && s.bbox.h >= 16 && s.bbox.w <= 13) ||
    (s.element === '川' && typeBase(s) === '㇒' && s.bbox.h >= 40)));
  const byElement = new Map();
  for (const b of bars) {
    const key = b.element || K.char;
    if (!byElement.has(key)) byElement.set(key, []);
    byElement.get(key).push(b);
  }
  const adds = frames.map(({ candidates: [cand] }) => ({ score: cand.score, cand }));
  const removes = frames.map(({ candidates: [, cand] }) => ({ score: cand.score, cand }));
  for (const [element, list] of byElement) {
    list.sort((a, b) => a.centroid[0] - b.centroid[0]);
    let cur = [list[0]];
    const stacks = [];
    for (let i = 1; i < list.length; i++) {
      const prev = cur[cur.length - 1];
      const gap = list[i].centroid[0] - prev.centroid[0];
      const ov = Math.min(list[i].bbox.y1, prev.bbox.y1) -
        Math.max(list[i].bbox.y0, prev.bbox.y0);
      if (gap >= 8 && gap <= 36 && ov >= 0.55 * Math.min(list[i].bbox.h, prev.bbox.h)) {
        cur.push(list[i]);
      } else { stacks.push(cur); cur = [list[i]]; }
    }
    stacks.push(cur);
    const prio = VBAR_COUNT_PRIORITY[element] || 0;
    for (const st of stacks) {
      if (st.length < 2) continue;
      for (let i = 0; i < st.length - 1; i++) {
        const gap = st[i + 1].centroid[0] - st[i].centroid[0];
        if (gap < 18) continue;
        const layout = parallelBarLayout(K, st, 0, i + 1);
        if (!layout) continue;
        const { source: src, extra: extraPts, extraOffset: extraDx, shifts } = layout;
        adds.push({ score: 72 + prio + Math.min(8, gap / 4), cand: makeCandidate(K, guard, {
          engineId: 'E_VBAR_COUNT',
          targetIndices: [...st.map((b) => b.index), K.strokes.length],
          params: { baseBarCount: st.length, barCount: st.length + 1 },
          score: 72 + prio + Math.min(8, gap / 4),
          label: `「${element}」のたて画を1本多くする`,
          guardElements: [element], guardPosition: src.position,
          missingDot: { cx: r2(src.centroid[0] + extraDx), cy: r2(src.centroid[1]), r: 12 },
          apply: (sc) => ({
            strokes: Object.fromEntries(st.map((b, k) =>
              [b.index, { pts: translatePts(b.ptsN, shifts[k] * sc, 0) }])),
            extra: [{ pts: extraPts, opacity: 1, role: 'added_stroke' }],
            virtual: [{ index: K.strokes.length, pts: extraPts, role: 'added_stroke' }],
          }),
        }) });
      }
      if (st.length >= 3) {
        for (let i = 1; i < st.length - 1; i++) {
          const s = st[i];
          const rest = st.filter((b) => b.index !== s.index);
          const rx0 = st[0].centroid[0], rx1 = st[st.length - 1].centroid[0];
          const rShifts = rest.map((b, k) =>
            (rx0 + (rx1 - rx0) * k / Math.max(1, rest.length - 1)) - b.centroid[0]);
          removes.push({ score: 74 + prio, cand: makeCandidate(K, guard, {
            engineId: 'E_VBAR_COUNT', targetIndices: st.map((b) => b.index),
            params: { baseBarCount: st.length, barCount: st.length - 1 },
            score: 74 + prio,
            label: `「${element}」のたて画を1本少なくする`,
            guardElements: [element], guardPosition: s.position,
            missingDot: { cx: r2(s.centroid[0]), cy: r2(s.centroid[1]), r: 12 },
            apply: (sc) => {
              const strokes = { [s.index]: fadeOutStroke(s) };
              rest.forEach((b, k) => {
                strokes[b.index] = { pts: translatePts(b.ptsN, rShifts[k] * sc, 0) };
              });
              return { strokes,
                virtual: [{ index: s.index, pts: s.ptsN, role: 'missing_dot' }] };
            },
          }) });
        }
      }
    }
  }
  const out = [];
  if (adds.length) out.push(adds.sort((a, b) => b.score - a.score)[0].cand);
  if (removes.length) out.push(removes.sort((a, b) => b.score - a.score)[0].cand);
  return out;
}


/* 21. 折れ↔曲がり・曲がりはね／折れはね／反りはね（モック43・v1 E7/E8）
 * 山の折れを曲げる、四・西の曲がりを折る、元・見・毛の曲がりはねを
 * 折れはね／反りはねに、代・成・民の反りはねを曲がりはね／折れはねにする。
 * 以前は「書写差」として生成自体が無かった。TIER_2で復元する。 */
function turnPoint(s) {
  const pts = s.ptsN;
  let best = null;
  for (let i = 5; i < pts.length - 5; i++) {
    const a = pts[i - 5], b = pts[i], c = pts[i + 5];
    const v1 = [b[0] - a[0], b[1] - a[1]], v2 = [c[0] - b[0], c[1] - b[1]];
    const l1 = Math.hypot(...v1), l2 = Math.hypot(...v2);
    if (l1 < 6 || l2 < 4) continue;
    const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (l1 * l2);
    const ang = Math.acos(clamp(cos, -1, 1));
    if (!best || ang > best.ang) best = { i, ang, pt: b };
  }
  return best;
}
function filletPts(s, turn, R, sc) {
  // 角Pcを制御点とする2次ベジェで丸める（モック43のフィレット）
  const pts = s.ptsN, pc = turn.pt;
  const d1 = Math.hypot(pc[0] - pts[0][0], pc[1] - pts[0][1]);
  const d2 = Math.hypot(pts[pts.length - 1][0] - pc[0], pts[pts.length - 1][1] - pc[1]);
  const r = Math.min(R, d1 * 0.48, d2 * 0.48) * sc;
  if (r < 0.5) return pts.map((q) => q.slice());
  const atDistFrom = (from, to, dist) => {
    // from側の端から dist だけ角へ進んだ点（点列上）
    let acc = 0;
    const seq = from === 0 ? pts : [...pts].reverse();
    for (let i = 0; i < seq.length - 1; i++) {
      const seg = Math.hypot(seq[i + 1][0] - seq[i][0], seq[i + 1][1] - seq[i][1]);
      if (acc + seg >= dist) {
        const t = seg ? (dist - acc) / seg : 0;
        return [seq[i][0] + (seq[i + 1][0] - seq[i][0]) * t,
                seq[i][1] + (seq[i + 1][1] - seq[i][1]) * t];
      }
      acc += seg;
    }
    return seq[seq.length - 1].slice();
  };
  const totalLen = pts.reduce((acc, q, i) => i ? acc + Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]) : 0, 0);
  const t1 = atDistFrom(0, pc, Math.max(0, d1 - r));
  const t2 = atDistFrom(1, pc, Math.max(0, d2 - r));
  const out = [];
  let acc = 0;
  for (let i = 0; i < pts.length; i++) {
    if (i) acc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (acc <= d1 - r) out.push(pts[i].slice());
    else if (acc >= totalLen - (d2 - r)) out.push(pts[i].slice());
  }
  const mid = [];
  for (let k = 0; k <= 8; k++) {
    const t = k / 8;
    mid.push([(1 - t) * (1 - t) * t1[0] + 2 * (1 - t) * t * pc[0] + t * t * t2[0],
              (1 - t) * (1 - t) * t1[1] + 2 * (1 - t) * t * pc[1] + t * t * t2[1]]);
  }
  const head = out.filter((q) => Math.hypot(q[0] - pts[0][0], q[1] - pts[0][1]) <= d1);
  const tail = out.filter((q) => Math.hypot(q[0] - pts[0][0], q[1] - pts[0][1]) > d1);
  return [...head, ...mid, ...tail];
}
function sharpenPts(s, turn, sc) {
  // 曲がりを折れにする: 始点→角→終点の折れ線へ寄せる
  const pts = s.ptsN, pc = turn.pt;
  const corner = [pc[0], pc[1]];
  return mapPts(pts, (pt, t, k) => {
    const target = k <= turn.i
      ? [pts[0][0] + (corner[0] - pts[0][0]) * (turn.i ? k / turn.i : 0),
         pts[0][1] + (corner[1] - pts[0][1]) * (turn.i ? k / turn.i : 0)]
      : [corner[0] + (pts[pts.length - 1][0] - corner[0]) * ((k - turn.i) / Math.max(1, pts.length - 1 - turn.i)),
         corner[1] + (pts[pts.length - 1][1] - corner[1]) * ((k - turn.i) / Math.max(1, pts.length - 1 - turn.i))];
    return [pt[0] + (target[0] - pt[0]) * sc, pt[1] + (target[1] - pt[1]) * sc];
  });
}
function bowPts(s, turn, sc, amount) {
  // 反りはね: 角より前の主幹を弓なりに反らせる
  return mapPts(s.ptsN, (pt, t, k) => {
    if (k >= turn.i) return pt.slice();
    const u = k / Math.max(1, turn.i);
    return [pt[0] - Math.sin(Math.PI * u) * amount * sc, pt[1]];
  });
}
function detectStrokeBendHane(K, guard) {
  const out = [];
  for (const s of K.strokes) {
    const tb = typeBase(s);
    const isFold = ['㇄', '㇕', '㇗', '㇛'].includes(tb);
    const isHook = ['㇚', '㇟', '㇆', '㇂'].includes(tb);
    if (!isFold && !isHook) continue;
    if (s.len < 26) continue;
    const turn = turnPoint(s);
    if (!turn || turn.ang < 0.55) continue;
    const bonus = '山元見毛代成民四西区亡'.includes(K.char) ? 14 : 0;
    const mk = (variant, label, fn, score) => makeCandidate(K, guard, {
      engineId: 'E_STROKE_BEND_HANE', targetIndices: [s.index],
      params: { variant }, score, label,
      apply: (sc) => ({ strokes: { [s.index]: { pts: fn(sc) } } }),
    });
    if (isFold) {
      out.push(mk('magari', `${s.index + 1}画目の折れを曲がりにする`,
        (sc) => filletPts(s, turn, 15, sc), 66 + bonus));
    } else if (tb === '㇂') {
      // 反りはね（代・成・民）→ 曲がりはね／折れはね
      out.push(mk('magari_hane', `${s.index + 1}画目の反りはねを曲がりはねにする`,
        (sc) => sharpenPts(s, turn, sc * 0.55), 66 + bonus));
      out.push(mk('ore_hane', `${s.index + 1}画目の反りはねを折れはねにする`,
        (sc) => sharpenPts(s, turn, sc), 62 + bonus));
    } else {
      // 曲がりはね（元・見・毛・四・西）→ 折れはね／反りはね
      out.push(mk('ore_hane', `${s.index + 1}画目の曲がりはねを折れはねにする`,
        (sc) => sharpenPts(s, turn, sc), 66 + bonus));
      out.push(mk('sori_hane', `${s.index + 1}画目の曲がりはねを反りはねにする`,
        (sc) => bowPts(s, turn, sc, 7), 62 + bonus));
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 2);
}

/* 22. とめ↔はらい・ハ↔八（v1 E6）
 * 木の右払いをとめる、貝の点を長くはらう、八の2画目に屋根を付けてハにする。 */
function detectTomeHarai(K, guard) {
  const out = [];
  for (const s of K.strokes) {
    if (isRightHarai(s) && s.len >= 24 && s.bbox.w >= 18) {
      out.push(makeCandidate(K, guard, {
        engineId: 'E_TOME_HARAI', targetIndices: [s.index],
        params: { variant: 'harai_to_tome' }, score: 64 + ('木本大'.includes(K.char) ? 10 : 0),
        label: `${s.index + 1}画目の右はらいをとめる`,
        apply: (sc) => ({ strokes: { [s.index]: { pts: mapPts(s.ptsN, (pt, t) => {
          const u = smoothstep((t - 0.55) / 0.45);
          return [pt[0] - 13 * u * sc, pt[1] - 7 * u * sc];
        }) } } }),
      }));
    }
    if (typeBase(s) === '㇔' && s.len <= 32 && s.centroid[1] > 55 && s.centroid[0] > 45) {
      const elems = K.elementsOfStroke(s.index);
      if (elems.some((e) => ['貝', '八'].includes(e)) || '貝'.includes(K.char)) {
        out.push(makeCandidate(K, guard, {
          engineId: 'E_TOME_HARAI', targetIndices: [s.index],
          params: { variant: 'dot_to_harai' }, score: 74, defaultTier: 'TIER_1_TYPO',
          label: `${s.index + 1}画目の点を長くはらう`,
          apply: (sc) => ({ strokes: { [s.index]: { pts: mapPts(s.ptsN, (pt, t) => {
            const u = smoothstep((t - 0.3) / 0.7);
            return [pt[0] + 20 * u * sc, pt[1] + 10 * u * sc];
          }) } } }),
        }));
      }
    }
  }
  if (K.char === '八' && K.strokes.length >= 2) {
    const s = K.strokes[1];
    out.push(makeCandidate(K, guard, {
      engineId: 'E_TOME_HARAI', targetIndices: [s.index],
      params: { variant: 'hachi_to_ha' }, score: 78,
      label: '八の2画目に屋根を付けてハにする',
      apply: (sc) => ({ strokes: { [s.index]: { pts: mapPts(s.ptsN, (pt, t) => {
        if (t > 0.34) return pt.slice();
        const u = t / 0.34;
        const roof = [s.start[0] - 15 + 19 * u, s.start[1] - 3 + 5 * u];
        const w = Math.min(1, (1 - u) * 1.6) * sc;
        return [pt[0] + (roof[0] - pt[0]) * w, pt[1] + (roof[1] - pt[1]) * w];
      }) } } }),
    }));
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 2);
}

const DETECTORS = {
  E_VBAR_PIERCE_CLOSE: detectVBarPierce,
  E_HBAR_PIERCE_CLOSE: detectHBarPierce,
  E_DOT_ADD_REMOVE: detectDotAddRemove,
  E_DOT_COUNT: detectDotCount,
  E_TSUKURI_ONE_POINT: detectTsukuriOnePoint,
  E_LONG_HARAI_CROSS_SHIFT: detectLongHaraiCrossShift,
  E_KIHEN_LONG_HARAI: detectKihenLongHarai,
  E_HEN_HARAIAGE_FLAT: detectHenHaraiageFlat,
  E_SHORT_HARAI_TO_HBAR: detectShortHaraiToHBar,
  E_RIGHT_HARAI_ORIGIN: detectRightHaraiOrigin,
  E_RADICAL_ONE_STROKE_DIFF: detectRadicalOneStrokeDiff,
  E_HEN_TSUKURI_SWAP: detectHenTsukuriSwap,
  E_HBAR_LENGTH_SWAP: detectHBarLengthSwap,
  E_HANE_TOME: detectHaneTome,
  E_STROKE_DETACH: detectStrokeDetach,
  E_CROSS_SHIFT: detectCrossShift,
  E_VERTICAL_SPLIT: detectVerticalSplit,
  E_VERTICAL_BALANCE: detectVerticalBalance,
  E_HBAR_COUNT: detectHBarCount,
  E_VBAR_COUNT: detectVBarCount,
  E_STROKE_BEND_HANE: detectStrokeBendHane,
  E_TOME_HARAI: detectTomeHarai,
};

/* 候補自動検出。スコア順に最大cap件（既定8件）。EXEMPTも含む（除外ログ用）。 */
const EXAMPLE_CHARS = {
  E_VBAR_PIERCE_CLOSE: '黒田里牛車東舟母', E_HBAR_PIERCE_CLOSE: '目口女', E_DOT_ADD_REMOVE: '博犬建延',
  E_DOT_COUNT: '黒無道近', E_TSUKURI_ONE_POINT: '作新', E_LONG_HARAI_CROSS_SHIFT: '者考',
  E_KIHEN_LONG_HARAI: '林校村', E_HEN_HARAIAGE_FLAT: '女金土王', E_SHORT_HARAI_TO_HBAR: '考新紙反',
  E_RIGHT_HARAI_ORIGIN: '春奏奉棒', E_RADICAL_ONE_STROKE_DIFF: '神初秋校広原',
  E_HEN_TSUKURI_SWAP: '和動明休', E_HBAR_LENGTH_SWAP: '末未土士三王', E_HANE_TOME: '小水北月木',
  E_STROKE_DETACH: '月直八', E_CROSS_SHIFT: '才材月直', E_VERTICAL_SPLIT: '里様車東書画', E_VERTICAL_BALANCE: '寸村付寺直真', E_HBAR_COUNT: '日目直真具書', E_VBAR_COUNT: '川草田皿無', E_STROKE_BEND_HANE: '山元見毛代成四西', E_TOME_HARAI: '木貝八',
};
function detectCandidates(K, guard, cap) {
  cap = cap == null ? 8 : cap;
  let all = [];
  for (const id of ENGINE_IDS) {
    try {
      all = all.concat(DETECTORS[id](K, guard));
    } catch (e) {
      if (typeof console !== 'undefined') console.warn('detector failed', id, K.char, e);
    }
  }
  const seen = new Set();
  all = all.filter((c) => {
    const k = c.key();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  for (const c of all) {
    if ((EXAMPLE_CHARS[c.engineId] || '').includes(K.char)) c.score += 10;
  }
  all.sort((a, b) => b.score - a.score);
  const seenTarget = new Set();
  all = all.filter((c) => {
    const pa = c.params.pierceAmount;
    const cls = pa === undefined ? '' : (pa > 0 && pa <= 4 ? ':small' : pa < 0 ? ':close' : ':big');
    const k = c.engineId + '|' + c.targetIndices.join('.') + cls + '|' + (c.params.direction || c.params.mode || c.params.variant || '') + '|' + (c.params.originBarIndex || '');
    if (seenTarget.has(k)) return false;
    seenTarget.add(k);
    return true;
  });
  all.sort((a, b) => b.score - a.score);
  return all.slice(0, cap);
}

/* ---------- 手動上書き用候補（検出に無いエンジン×対象画でも生成） ---------- */
function buildManualCandidate(K, guard, engineId, targetIdx, opts) {
  opts = opts || {};
  engineId = normalizeEngineId(engineId);
  // 複合エンジン同時掛け合わせ（例: 黒=縦画突き抜け＋れっか3点化、
  // 質=斤2つの短左払い両方横画化）。各部品候補の変形を合成し、
  // ティアは最上位（EXEMPT>TIER_2>TIER_1）、ガード判定も全成分で行う。
  if (Array.isArray(opts.compound) && opts.compound.length) {
    const parts = opts.compound.map((p) =>
      buildManualCandidate(K, guard, p.engineId, p.targetIdx, p.opts || {}));
    if (parts.some((p) => !p)) return null;
    const targets = [...new Set(parts.flatMap((p) => p.targetIndices))];
    const cand = makeCandidate(K, guard, {
      engineId, targetIndices: targets, score: 90, label: '複合誤字',
      params: Object.assign({}, parts[0].params, {
        compound: parts.map((p) => ({ engineId: p.engineId, targetIndices: p.targetIndices, params: p.params })),
      }),
      missingDot: parts.find((p) => p.missingDot)?.missingDot || null,
      apply: (sc) => {
        const strokes = {}, extra = [], virtual = [];
        for (const p of parts) {
          const r = p.apply(sc);
          Object.assign(strokes, r.strokes);
          extra.push(...r.extra); virtual.push(...r.virtual);
        }
        return { strokes, extra, virtual };
      },
    });
    cand.guardAt = (scale) => {
      const matched = []; let tier = 'TIER_1_TYPO';
      for (const p of parts) {
        const g = p.guardAt(scale);
        matched.push(...g.matched);
        if (TIER_RANK[g.tier] > TIER_RANK[tier]) tier = g.tier;
      }
      return { tier, matched };
    };
    cand.tierAt = (scale) => {
      let tier = cand.guardAt(scale).tier;
      for (const p of parts) {
        const t = p.tierAt(scale);
        if (TIER_RANK[t] > TIER_RANK[tier]) tier = t;
      }
      return tier;
    };
    const g = cand.guardAt(1);
    cand.guardTier = g.tier; cand.matchedRules = g.matched; cand.tier = cand.tierAt(1);
    cand.defaultTier = cand.tier;
    return cand;
  }
  // 上下突き抜け量など手動パラメータ指定時は、自動検出候補で上書きせず
  // 指定どおり生成する（モックの上突き抜け量・下突き抜け量の両設定）。
  const hasManualParams = ['topExtend', 'botExtend', 'leftExtend', 'rightExtend',
    'gap', 'shiftX', 'splitY', 'variant', 'dots', 'pts', 'dx', 'dy', 'amount',
    'direction', 'startShift'].some((k) => opts[k] !== undefined);
  const detected = hasManualParams ? []
    : detectCandidates(K, guard, 99).filter((c) => c.engineId === engineId);
  if (targetIdx != null) {
    const hit = detected.find((c) => c.targetIndices.includes(targetIdx));
    if (hit) return hit;
  } else if (detected.length) {
    return detected[0];
  }
  const s = K.strokes[targetIdx == null ? 0 : targetIdx];
  if (!s) return null;
  const ti = s.index;
  const mk = (spec) => makeCandidate(K, guard, Object.assign({ engineId, score: 10, label: '手動指定' }, spec));
  switch (engineId) {
    case 'E_VBAR_PIERCE_CLOSE': {
      // 上突き抜け量topExtend・下突き抜け量botExtendを両方設定できる
      // （負値は引っ込め。牛→午はtopExtend負、天→夫は左払い始点を上へ）。
      const topExtend = opts.topExtend !== undefined ? opts.topExtend : 0;
      const botExtend = opts.botExtend !== undefined ? opts.botExtend
        : (opts.topExtend !== undefined ? 0 : (opts.amount || 11));
      const direction = topExtend && botExtend ? 'both' : topExtend ? 'up' : 'down';
      const pierceAmount = r2(Math.abs(topExtend) >= Math.abs(botExtend) ? topExtend : botExtend);
      return mk({ targetIndices: [ti],
        params: { direction, pierceAmount, topExtend: r2(topExtend), botExtend: r2(botExtend) },
        scaleKeys: ['pierceAmount', 'topExtend', 'botExtend'],
        label: '手動指定（上・下突き抜け量）',
        apply: (sc) => {
          let pts = s.ptsN;
          if (topExtend) pts = endpointStretch(pts, 'start',
            [isLeftHarai(s) ? -2 * sc : 0, -topExtend * sc]);
          if (botExtend) pts = endpointStretch(pts, 'end', [0, botExtend * sc]);
          return { strokes: { [ti]: { pts } } };
        } });
    }
    case 'E_HBAR_PIERCE_CLOSE': {
      const leftExtend = opts.leftExtend !== undefined ? opts.leftExtend : 0;
      const rightExtend = opts.rightExtend !== undefined ? opts.rightExtend
        : (opts.leftExtend !== undefined ? 0 : (opts.amount || 10));
      const direction = leftExtend && rightExtend ? 'both' : leftExtend ? 'left' : 'right';
      const pierceAmount = r2(Math.abs(leftExtend) >= Math.abs(rightExtend) ? leftExtend : rightExtend);
      return mk({ targetIndices: [ti],
        params: { direction, pierceAmount, leftExtend: r2(leftExtend), rightExtend: r2(rightExtend) },
        scaleKeys: ['pierceAmount', 'leftExtend', 'rightExtend'],
        label: '手動指定（左・右突き抜け量）',
        apply: (sc) => {
          let pts = s.ptsN;
          if (leftExtend) pts = endpointStretch(pts, 'start', [-leftExtend * sc, 0]);
          if (rightExtend) pts = endpointStretch(pts, 'end', [rightExtend * sc, 0]);
          return { strokes: { [ti]: { pts } } };
        } });
    }
    case 'E_DOT_ADD_REMOVE':
    case 'E_DOT_COUNT': {
      if (isDot(s) || opts.variant === 'remove') {
        return mk({ targetIndices: [ti],
          params: engineId === 'E_DOT_COUNT' ? { baseDotCount: 1, dotCount: 0 } : { removedDots: 1 },
          missingDot: { cx: r2(s.centroid[0]), cy: r2(s.centroid[1]), r: 9 },
          apply: () => ({ strokes: { [ti]: fadeOutStroke(s) },
            virtual: [{ index: ti, pts: s.ptsN, role: 'missing_dot' }] }) });
      }
      // opts.dots: [[x1,y1,x2,y2], ...] で点の位置・個数を手動指定できる
      // （九→丸化の点、欠→次化の2点など、固定配置では合わない字用）。
      const dotDefs = Array.isArray(opts.dots) && opts.dots.length ? opts.dots
        : (() => {
          const from = [clamp(s.centroid[0] + 8, 4, 98), clamp(s.centroid[1] - 14, 4, 98)];
          return [[from[0], from[1], from[0] + 10, from[1] + 8.5]];
        })();
      const dotPts = dotDefs.map(([x1, y1, x2, y2]) => makeDotPts([x1, y1], [x2, y2]));
      return mk({ targetIndices: dotPts.map((_, k) => K.strokes.length + k),
        params: engineId === 'E_DOT_COUNT'
          ? { baseDotCount: 1, dotCount: 1 + dotPts.length } : { addedDots: dotPts.length },
        missingDot: { cx: r2((dotDefs[0][0] + dotDefs[0][2]) / 2),
          cy: r2((dotDefs[0][1] + dotDefs[0][3]) / 2), r: 9 },
        apply: () => ({
          extra: dotPts.map((pts) => ({ pts, opacity: 1, role: 'extra_dot' })),
          virtual: dotPts.map((pts, k) => ({ index: K.strokes.length + k, pts, role: 'extra_dot' })),
        }) });
    }
    case 'E_TSUKURI_ONE_POINT': {
      const dx = opts.amount || -10;
      const subBars = K.strokes.filter((o) => isHBar(o) && o.start[0] >= s.centroid[0] - 4 &&
        o.start[0] <= s.centroid[0] + 9 && o.centroid[1] > s.start[1] + 8).map((o) => o.index);
      const targets = [ti, ...subBars];
      return mk({ targetIndices: targets, params: { dx, subBarIndices: subBars }, scaleKeys: ['dx'],
        apply: (sc) => { const strokes = {};
          for (const i of targets) strokes[i] = { pts: translatePts(K.strokes[i].ptsN, dx * sc, 0) };
          return { strokes }; } });
    }
    case 'E_LONG_HARAI_CROSS_SHIFT':
      // 手動適用も全体の平行移動（純粋な上下方向のみ、水平成分なし）
      return mk({ targetIndices: [ti], params: { crossShift: 1, dx: 0, dy: -13, shiftPx: 13 },
        scaleKeys: ['dx', 'dy', 'shiftPx'],
        apply: (sc) => ({ strokes: { [ti]: { pts: translatePts(s.ptsN, 0, -13 * sc) } } }) });
    case 'E_KIHEN_LONG_HARAI': {
      const haraiLength = 32, from = s.start;
      const to = [from[0] + haraiLength, from[1] + haraiLength * 0.46];
      return mk({ targetIndices: [ti], params: { haraiLength }, scaleKeys: ['haraiLength'],
        apply: (sc) => ({ strokes: { [ti]: { pts: makeDotPts(from,
          [from[0] + (to[0] - from[0]) * sc, from[1] + (to[1] - from[1]) * sc], 2) } } }) });
    }
    case 'E_HEN_HARAIAGE_FLAT': {
      const pivot = s.ptsN[Math.floor(MORPH_N * 0.4)];
      const targetDeg = haraiageTargetDeg(K, ti);
      const rotDeg = targetDeg - mainAngleDeg(s.ptsN);
      return mk({ targetIndices: [ti],
        params: { angleDeg: r2(rotDeg), targetAngleDeg: r2(targetDeg), pivot: [r2(pivot[0]), r2(pivot[1])] },
        scaleKeys: ['angleDeg'],
        apply: (sc) => ({ strokes: { [ti]: { pts: rotatePts(s.ptsN, pivot, rotDeg * Math.PI / 180 * sc) } } }) });
    }
    case 'E_SHORT_HARAI_TO_HBAR':
      return mk({ targetIndices: [ti], params: { lengthRatio: 1 }, scaleKeys: ['lengthRatio'],
        apply: (sc) => ({ strokes: { [ti]: { pts: shortHaraiToHBarPts(K, s, sc) } } }) });
    case 'E_RIGHT_HARAI_ORIGIN': {
      // opts.startShift: [dx,dy] で始点の移動先を手動指定できる
      // （人↔入の右払い始点位置の混同など、横画交点が無い字用）。
      if (Array.isArray(opts.startShift)) {
        const [sdx, sdy] = opts.startShift;
        return mk({ targetIndices: [ti],
          params: { originBarIndex: 0, correctBarIndex: 0, startShift: [sdx, sdy] },
          apply: (sc) => ({ strokes: { [ti]: { pts: mapPts(s.ptsN, (p, t) => {
            const w = Math.exp(-Math.pow(t / 0.42, 2));
            return [p[0] + sdx * w * sc, p[1] + sdy * w * sc];
          }) } } }) });
      }
      return mk({ targetIndices: [ti], params: { originBarIndex: 3, correctBarIndex: 2 },
        apply: (sc) => ({ strokes: { [ti]: { pts: mapPts(s.ptsN, (p, t) => {
          const w = Math.exp(-Math.pow(t / 0.42, 2));
          return [p[0] - 14 * w * sc + 4 * Math.sin(Math.PI * t) * sc, p[1] + 10 * w * sc];
        }) } } }) });
    }
    case 'E_RADICAL_ONE_STROKE_DIFF': {
      if (opts.variant === 'add') {
        const from = [clamp(s.centroid[0] + 6, 4, 98), clamp(s.centroid[1] - 12, 4, 98)];
        const to = [from[0] - 8, from[1] + 9];
        return mk({ targetIndices: [K.strokes.length], params: { fromRadical: '礻', toRadical: '衤' },
          missingDot: { cx: r2((from[0] + to[0]) / 2), cy: r2((from[1] + to[1]) / 2), r: 9 },
          apply: () => ({ extra: [{ pts: makeDotPts(from, to), opacity: 1, role: 'added_stroke' }],
            virtual: [{ index: K.strokes.length, pts: makeDotPts(from, to), role: 'added_stroke' }] }) });
      }
      return mk({ targetIndices: [ti], params: { fromRadical: '衤', toRadical: '礻' },
        missingDot: { cx: r2(s.centroid[0]), cy: r2(s.centroid[1]), r: 9 },
        apply: () => ({ strokes: { [ti]: fadeOutStroke(s) },
          virtual: [{ index: ti, pts: s.ptsN, role: 'removed_stroke_marker' }] }) });
    }
    case 'E_HEN_TSUKURI_SWAP':
      return null; // 左右構成でない字には適用不可
    case 'E_HBAR_LENGTH_SWAP': {
      const other = K.strokes.filter((o) => o.index !== ti && isHBar(o))
        .sort((a, b) => Math.abs(a.centroid[1] - s.centroid[1]) - Math.abs(b.centroid[1] - s.centroid[1]))[0];
      if (!other) return null;
      const scaleX = scaleHBarPts;
      return mk({ targetIndices: [ti, other.index],
        params: { lengthDelta: r2(Math.abs(s.bbox.w - other.bbox.w)), mode: 'swap' }, scaleKeys: ['lengthDelta'],
        apply: (sc) => ({ strokes: {
          [ti]: { pts: scaleX(s, other.bbox.w, sc) },
          [other.index]: { pts: scaleX(other, s.bbox.w, sc) },
        } }) });
    }
    case 'E_HANE_TOME': {
      const direction = opts.direction || (isHookStroke(s) ? 'remove_hane' : 'add_hane');
      return mk({ targetIndices: [ti], params: { direction },
        apply: (sc) => ({ strokes: { [ti]: { pts: haneTransform(s, direction, sc) } } }) });
    }
    case 'E_STROKE_DETACH': {
      // opts.startShift: [dx,dy] で始点だけを大きく動かす（人↔入の始点位置混同など）。
      // 終点は不動で、始点側へガウス重みで減衰させる。
      if (Array.isArray(opts.startShift)) {
        const [sdx, sdy] = opts.startShift;
        const gap = r2(Math.hypot(sdx, sdy));
        return mk({ targetIndices: [ti], params: { gap, startShift: [sdx, sdy] }, scaleKeys: ['gap'],
          apply: (sc) => ({ strokes: { [ti]: { pts: mapPts(s.ptsN, (p, t) => {
            const w = Math.exp(-Math.pow(t / 0.42, 2));
            return [p[0] + sdx * w * sc, p[1] + sdy * w * sc];
          }) } } }) });
      }
      const gap = opts.gap || 6;
      const dx = opts.dx == null ? gap : opts.dx;
      const dy = opts.dy == null ? -gap * 0.4 : opts.dy;
      return mk({ targetIndices: [ti], params: { gap }, scaleKeys: ['gap'],
        apply: (sc) => ({ strokes: { [ti]: { pts: translatePts(s.ptsN, dx * sc, dy * sc) } } }) });
    }
    case 'E_HBAR_COUNT':
    case 'E_VBAR_COUNT': {
      // 手動指定の横画・縦画本数増減（一→二化、気の横画1本抜け、人→大化など）。
      // variant:'remove' は対象画を消す。'add' は対象画を opts.dx/dy だけずらして
      // 複製する（opts.pts: [[x1,y1],[x2,y2]] で追加画そのものを指定も可）。
      const base = opts.baseBarCount || 1;
      if (opts.variant === 'remove') {
        return mk({ targetIndices: [ti],
          params: { baseBarCount: base, barCount: base - 1 },
          missingDot: { cx: r2(s.centroid[0]), cy: r2(s.centroid[1]), r: 12 },
          apply: () => ({ strokes: { [ti]: fadeOutStroke(s) },
            virtual: [{ index: ti, pts: s.ptsN, role: 'missing_dot' }] }) });
      }
      const pts = Array.isArray(opts.pts)
        ? makeDotPts(opts.pts[0], opts.pts[1], 0.8)
        : translatePts(s.ptsN, opts.dx || 0, opts.dy || 0);
      const c = centroid(pts);
      return mk({ targetIndices: [K.strokes.length],
        params: { baseBarCount: base, barCount: base + 1 },
        missingDot: { cx: r2(c[0]), cy: r2(c[1]), r: 12 },
        apply: () => ({ extra: [{ pts, opacity: 1, role: 'added_stroke' }],
          virtual: [{ index: K.strokes.length, pts, role: 'added_stroke' }] }) });
    }
    case 'E_CROSS_SHIFT': {
      const shift = 7.5;
      return mk({ targetIndices: [ti], params: { shift }, scaleKeys: ['shift'],
        apply: (sc) => ({ strokes: { [ti]: { pts: mapPts(s.ptsN, (pt, t) => {
          const w = 1 - 0.65 * Math.pow(t, 1.2);
          return [pt[0] - shift * w * sc, pt[1] + 2 * w * sc];
        }) } } }) });
    }
    case 'E_VERTICAL_SPLIT': {
      const gap = opts.gap !== undefined ? opts.gap : 9;
      const shiftX = opts.shiftX !== undefined ? opts.shiftX : 1.8;
      const splitY = opts.splitY !== undefined ? opts.splitY
        : s.start[1] + (s.end[1] - s.start[1]) * 0.55;
      const cand = splitCandidate(K, guard, s, splitY, gap, shiftX, 10);
      cand.label = '手動指定（貫通縦画の分断）';
      return cand;
    }
    case 'E_VERTICAL_BALANCE': {
      const dx = opts.dx !== undefined ? opts.dx
        : (s.centroid[0] <= K.bbox.cx ? 8.5 : -8.5);
      return mk({ targetIndices: [ti], params: { dx }, scaleKeys: ['dx'],
        apply: (sc) => ({ strokes: { [ti]: { pts: translatePts(s.ptsN, dx * sc, 0) } } }) });
    }
    case 'E_STROKE_BEND_HANE': {
      const turn = turnPoint(s);
      if (!turn) return null;
      const variant = opts.variant || 'ore_hane';
      const fn = variant === 'magari' ? (sc) => filletPts(s, turn, 15, sc)
        : variant === 'sori_hane' ? (sc) => bowPts(s, turn, sc, 7)
        : variant === 'magari_hane' ? (sc) => sharpenPts(s, turn, sc * 0.55)
        : (sc) => sharpenPts(s, turn, sc);
      return mk({ targetIndices: [ti], params: { variant },
        label: '手動指定（折れ・曲がり・はね方）',
        apply: (sc) => ({ strokes: { [ti]: { pts: fn(sc) } } }) });
    }
    case 'E_TOME_HARAI': {
      const variant = opts.variant || 'harai_to_tome';
      const fn = variant === 'dot_to_harai'
        ? (sc) => mapPts(s.ptsN, (pt, t) => {
            const u = smoothstep((t - 0.3) / 0.7);
            return [pt[0] + 20 * u * sc, pt[1] + 10 * u * sc];
          })
        : variant === 'hachi_to_ha'
        ? (sc) => mapPts(s.ptsN, (pt, t) => {
            if (t > 0.34) return pt.slice();
            const u = t / 0.34;
            const roof = [s.start[0] - 15 + 19 * u, s.start[1] - 3 + 5 * u];
            const w = Math.min(1, (1 - u) * 1.6) * sc;
            return [pt[0] + (roof[0] - pt[0]) * w, pt[1] + (roof[1] - pt[1]) * w];
          })
        : (sc) => mapPts(s.ptsN, (pt, t) => {
            const u = smoothstep((t - 0.55) / 0.45);
            return [pt[0] - 13 * u * sc, pt[1] - 7 * u * sc];
          });
      return mk({ targetIndices: [ti], params: { variant },
        label: '手動指定（とめ・はらい）',
        apply: (sc) => ({ strokes: { [ti]: { pts: fn(sc) } } }) });
    }
    default:
      return null;
  }
}

/* ---------- レシピJSON生成（kanji_recipe_schema_v1準拠） ---------- */
const MORPH_FORMULA = {
  E_VBAR_PIERCE_CLOSE: 'cubic_lerp', E_HBAR_PIERCE_CLOSE: 'cubic_lerp',
  E_DOT_ADD_REMOVE: 'fade_scale', E_DOT_COUNT: 'fade_scale',
  E_TSUKURI_ONE_POINT: 'translate', E_LONG_HARAI_CROSS_SHIFT: 'translate',
  E_KIHEN_LONG_HARAI: 'cubic_lerp', E_HEN_HARAIAGE_FLAT: 'pivot_rotate',
  E_SHORT_HARAI_TO_HBAR: 'cubic_lerp', E_RIGHT_HARAI_ORIGIN: 'cubic_lerp',
  E_RADICAL_ONE_STROKE_DIFF: 'fade_scale', E_HEN_TSUKURI_SWAP: 'swap_remap',
  E_HBAR_LENGTH_SWAP: 'cubic_lerp', E_HANE_TOME: 'cubic_lerp',
  E_STROKE_DETACH: 'translate', E_CROSS_SHIFT: 'cubic_lerp',
  E_VERTICAL_SPLIT: 'translate', E_VERTICAL_BALANCE: 'translate',
  E_HBAR_COUNT: 'fade_scale', E_VBAR_COUNT: 'fade_scale',
  E_STROKE_BEND_HANE: 'cubic_lerp', E_TOME_HARAI: 'cubic_lerp',
};
function recipeId(char, seq) {
  // idパターン ^K_[A-Z]+_[0-9]{2,}$ に合わせ、Unicode hexをA-Pの文字へ写像
  const hex = char.codePointAt(0).toString(16);
  const letters = [...hex].map((c) => String.fromCharCode(65 + parseInt(c, 16))).join('');
  return `K_${letters}_${String(seq || 1).padStart(2, '0')}`;
}
function partPositionHint(K, cand) {
  const ti = cand.targetIndices.find((i) => i < K.strokes.length);
  const pos = ti !== undefined ? K.strokes[ti].position : cand.guardPosition;
  const map = { left: '左がわ（へん）', right: '右がわ（つくり）', top: '上（かんむり）',
    bottom: '下（あし）', nyo: '左下（にょう）', nyoc: '右上', tare: '左上（たれ）',
    tarec: '右下', kamae: 'まわり（かまえ）', kamaec: '中', middle: 'まん中' };
  if (pos && map[pos]) return map[pos];
  if (ti !== undefined) {
    const c = K.strokes[ti].centroid;
    if (c[0] < 36) return '左がわ';
    if (c[0] > 73) return '右がわ';
    if (c[1] < 36) return '上';
    if (c[1] > 73) return '下';
  }
  return 'まん中';
}
function buildRecipe(K, cand, opts) {
  opts = opts || {};
  const scale = opts.scale == null ? 1 : opts.scale;
  const grade = opts.grade || K.grade;
  if (!grade || grade < 1 || grade > 6) return { error: '学年が未設定です（1〜6を指定してください）' };
  const guardRes = cand.guardAt(scale);
  const guardTier = TIER_RANK[guardRes.tier] >= TIER_RANK[cand.defaultTier] ? guardRes.tier : cand.defaultTier;
  // EXEMPT（許容字形）は手動上書きでも越えられない。tierOverrideは
  // TIER_1/TIER_2間の検品判断のみ許可する。
  const override = ['TIER_1_TYPO', 'TIER_2_CALLIGRAPHY'].includes(opts.tierOverride)
    ? opts.tierOverride : null;
  const tier = guardTier === 'EXEMPT' ? 'EXEMPT' : (override || guardTier);
  if (tier === 'EXEMPT') {
    return { error: 'EXEMPT（許容字形）のため出題レシピには書き出せません', guard: guardRes, tier };
  }
  const applied = cand.apply(scale);
  const baseStrokes = K.strokes.map((s) => ({
    index: s.index, d: /^M/.test(s.d) ? s.d : smoothPathD(s.ptsN),
    kvgType: s.type, kvgElement: s.element, kvgPosition: s.position,
  }));
  const baseD = (s) => (/^M/.test(s.d) ? s.d : smoothPathD(s.ptsN));
  const mistakeStrokes = K.strokes.map((s) => {
    const m = applied.strokes[s.index];
    if (!m) return { index: s.index, d: baseD(s) };
    const rec = { index: s.index, d: smoothPathD(m.pts) };
    if (m.opacity < 1) rec.opacity = r2(m.opacity);
    return rec;
  });
  applied.extra.forEach((e, k) => {
    const rec = { index: K.strokes.length + k, d: smoothPathD(e.pts) };
    if (e.opacity < 1) rec.opacity = r2(e.opacity);
    mistakeStrokes.push(rec);
  });
  const virtualStrokes = [];
  const seenVirtual = new Set();
  for (const v of applied.virtual) {
    const key = v.index + '|' + v.role;
    if (seenVirtual.has(key)) continue;
    seenVirtual.add(key);
    virtualStrokes.push({ index: v.index, d: smoothPathD(resample(v.pts, MORPH_N)), role: v.role });
  }
  // modeData既定値（エンジン種別から自動生成。Phase 2で精緻化する前提）
  const meta = ENGINE_META[cand.engineId];
  const params = cand.scaledParams(scale);
  let doctorType = meta.doctor;
  const isRemoval = params.removedDots > 0 || (params.dotCount !== undefined && params.baseDotCount !== undefined && params.dotCount < params.baseDotCount) ||
    (params.barCount !== undefined && params.baseBarCount !== undefined && params.barCount < params.baseBarCount) ||
    virtualStrokes.some((v) => v.role === 'removed_stroke_marker');
  const isAddition = params.addedDots > 0 || (params.dotCount !== undefined && params.baseDotCount !== undefined && params.dotCount > params.baseDotCount) ||
    (params.barCount !== undefined && params.baseBarCount !== undefined && params.barCount > params.baseBarCount) ||
    virtualStrokes.some((v) => v.role === 'added_stroke');
  if (isRemoval) doctorType = 'tap_add_dot';
  else if (isAddition) doctorType = 'tap_remove_dot';
  const ti = cand.targetIndices.find((i) => i < K.strokes.length);
  let handleStart, handleEnd;
  if (cand.missingDot) {
    handleStart = [cand.missingDot.cx, cand.missingDot.cy];
    handleEnd = [cand.missingDot.cx, cand.missingDot.cy];
  } else if (ti !== undefined) {
    const baseC = K.strokes[ti].centroid;
    const m = applied.strokes[ti];
    const misC = m ? centroid(m.pts) : baseC;
    handleStart = [r2(clamp(misC[0], -20, 129)), r2(clamp(misC[1], -20, 129))];
    handleEnd = [r2(clamp(baseC[0], -20, 129)), r2(clamp(baseC[1], -20, 129))];
    if (dist(handleStart, handleEnd) < 2) handleEnd = [r2(clamp(baseC[0] + 6, -20, 129)), handleEnd[1]];
  } else {
    handleStart = [54, 54]; handleEnd = [60, 54];
  }
  const strokeTap = { partPositionHint: partPositionHint(K, cand), categoryHint: meta.category };
  if (cand.missingDot) strokeTap.missingDotHitArea = cand.missingDot;
  const hex = K.char.codePointAt(0).toString(16).padStart(4, '0');
  const recipe = {
    schemaVersion: '1.0.0',
    id: recipeId(K.char, opts.seq || 1),
    char: K.char,
    unicodeHex: hex,
    grade,
    tier,
    strokeCount: K.strokes.length,
    viewBox: '0 0 109 109',
    baseStrokes,
    engineId: cand.engineId,
    engineParams: params,
    targetStrokeIndices: [...new Set(cand.targetIndices)],
    mistakeStrokes,
    morphFormula: MORPH_FORMULA[cand.engineId],
    modeData: {
      strokeTap,
      doctor: { type: doctorType, handleStart, handleEnd, snapThreshold: 0.12 },
      redPen: {
        adviceCorrect: meta.advice,
        adviceDistractors: meta.distractors.slice(),
        sampleSentences: [{
          text: `${K.char}を かく。`,
          rubyHtml: `${K.char}を かく。`,
          targetCharIndex: 0,
          gradeSafe: false,
        }],
      },
    },
    shortExplanation: cand.explanation.slice(0, 80),
    guardCheck: {
      checkedVersion: opts.guardVersion || '2.0.0',
      matchedRules: guardRes.matched.map((r) => r.id),
      status: tier === 'TIER_2_CALLIGRAPHY' ? 'TIER_2_ISOLATED' : 'PASSED',
    },
    provenance: {
      source: opts.source || `KanjiVG r20260714 (${hex.padStart(5, '0')}.svg)`,
      license: 'CC BY-SA 3.0',
      modified: true,
    },
  };
  if (virtualStrokes.length) recipe.virtualStrokes = virtualStrokes;
  return { recipe, guard: guardRes, tier };
}

/* ---------- 取り込みJSONの旧エンジンID変換 ---------- */
function normalizeImportedData(data) {
  const converted = [];
  const fixRecipe = (r) => {
    if (r && typeof r === 'object' && r.engineId) {
      const n = normalizeEngineId(r.engineId);
      if (n !== r.engineId) { converted.push(`${r.engineId}→${n}`); r.engineId = n; }
    }
  };
  if (Array.isArray(data)) data.forEach(fixRecipe);
  else if (data && Array.isArray(data.recipes)) data.recipes.forEach(fixRecipe);
  else if (data && data.engineId) fixRecipe(data);
  return { data, converted };
}

const KanjiCore = {
  OLD_ENGINE_ID_MAP, normalizeEngineId, parsePath, sampleSegments, resample,
  smoothPathD, makeKanji, guardCheck, ENGINE_META, ENGINE_IDS, DETECTORS,
  detectCandidates, buildManualCandidate, buildRecipe, recipeId,
  normalizeImportedData, MORPH_N, TIER_RANK, clamp, r2, centroid, dist,
};
if (typeof module !== 'undefined' && module.exports) module.exports = KanjiCore;
