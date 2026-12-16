/* KanjiMistakeCore — 児童向け5モード共通コア（Phase 3 工程1）
 *
 * 責務:
 *  - renderKanjiSVG: レシピ（kanji_recipe_schema_v1）を morphRatio 0.0(正字)〜1.0(誤字)
 *    で描画・更新する。ヒットエリア（透明な太い画＋点忘れ用透明円）を自動生成。
 *  - animateMorph: requestAnimationFrame ベースのイージング付きモーフィング。
 *  - RecipeStore: 内蔵サンプル／外部レシピJSON（Phase 2 学年別形式・配列形式）の
 *    読み込みと、localStorage への匿名進捗保存（リセット付き）。
 *
 * 外部依存なし。筆画データは KanjiVG 由来（CC BY-SA 3.0、帰属は配布HTML側に表示）。
 */
(function (global) {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';
  var clamp = function (v, lo, hi) { return Math.min(hi, Math.max(lo, v)); };
  var r2 = function (v) { return Math.round(v * 100) / 100; };

  /* ---------- パス解析（M/L/H/V/C/S/Q/T/Z を3次ベジェ列へ） ---------- */
  function parsePath(d) {
    var tokens = String(d).match(/[MmLlHhVvCcSsQqTtZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
    var segs = [], i = 0, cur = [0, 0], start = [0, 0], cmd = null, prevCtrl = null, prevCmd = null;
    var isCmd = function (t) { return /^[A-Za-z]$/.test(t); };
    var num = function () { return parseFloat(tokens[i++]); };
    function lineTo(p) {
      segs.push({ p0: cur.slice(), c1: [cur[0] + (p[0] - cur[0]) / 3, cur[1] + (p[1] - cur[1]) / 3],
                  c2: [cur[0] + 2 * (p[0] - cur[0]) / 3, cur[1] + 2 * (p[1] - cur[1]) / 3], p1: p.slice() });
      cur = p.slice();
    }
    while (i < tokens.length) {
      if (isCmd(tokens[i])) { cmd = tokens[i++]; }
      if (!cmd) break;
      var rel = cmd === cmd.toLowerCase();
      var C = cmd.toUpperCase();
      var base = rel ? cur.slice() : [0, 0];
      if (C === 'M') {
        cur = [base[0] + num(), base[1] + num()]; start = cur.slice();
        cmd = rel ? 'l' : 'L'; prevCtrl = null;
      } else if (C === 'L') {
        lineTo([base[0] + num(), base[1] + num()]); prevCtrl = null;
      } else if (C === 'H') {
        lineTo([base[0] + num(), cur[1]]); prevCtrl = null;
      } else if (C === 'V') {
        lineTo([cur[0], base[1] + num()]); prevCtrl = null;
      } else if (C === 'C') {
        var c1 = [base[0] + num(), base[1] + num()], c2 = [base[0] + num(), base[1] + num()], p1 = [base[0] + num(), base[1] + num()];
        segs.push({ p0: cur.slice(), c1: c1, c2: c2, p1: p1 }); prevCtrl = c2; cur = p1;
      } else if (C === 'S') {
        var sc1 = (prevCmd === 'C' || prevCmd === 'S') && prevCtrl
          ? [2 * cur[0] - prevCtrl[0], 2 * cur[1] - prevCtrl[1]] : cur.slice();
        var sc2 = [base[0] + num(), base[1] + num()], sp1 = [base[0] + num(), base[1] + num()];
        segs.push({ p0: cur.slice(), c1: sc1, c2: sc2, p1: sp1 }); prevCtrl = sc2; cur = sp1;
      } else if (C === 'Q' || C === 'T') {
        var q;
        if (C === 'Q') { q = [base[0] + num(), base[1] + num()]; }
        else { q = (prevCmd === 'Q' || prevCmd === 'T') && prevCtrl
          ? [2 * cur[0] - prevCtrl[0], 2 * cur[1] - prevCtrl[1]] : cur.slice(); }
        var qp = [base[0] + num(), base[1] + num()];
        segs.push({ p0: cur.slice(),
          c1: [cur[0] + 2 / 3 * (q[0] - cur[0]), cur[1] + 2 / 3 * (q[1] - cur[1])],
          c2: [qp[0] + 2 / 3 * (q[0] - qp[0]), qp[1] + 2 / 3 * (q[1] - qp[1])], p1: qp });
        prevCtrl = q; cur = qp;
      } else if (C === 'Z') {
        if (cur[0] !== start[0] || cur[1] !== start[1]) lineTo(start.slice());
        prevCtrl = null; cmd = null;
      } else { break; }
      prevCmd = C;
    }
    return segs;
  }

  function cubicAt(s, t) {
    var u = 1 - t;
    return [
      u*u*u*s.p0[0] + 3*u*u*t*s.c1[0] + 3*u*t*t*s.c2[0] + t*t*t*s.p1[0],
      u*u*u*s.p0[1] + 3*u*u*t*s.c1[1] + 3*u*t*t*s.c2[1] + t*t*t*s.p1[1]
    ];
  }

  /* パスを等間隔 N 点にリサンプル（モーフィング補間用） */
  function samplePath(d, n) {
    var segs = parsePath(d);
    if (!segs.length) return null;
    var pts = [];
    segs.forEach(function (s) {
      var approx = Math.hypot(s.c1[0]-s.p0[0], s.c1[1]-s.p0[1]) +
                   Math.hypot(s.c2[0]-s.c1[0], s.c2[1]-s.c1[1]) +
                   Math.hypot(s.p1[0]-s.c2[0], s.p1[1]-s.c2[1]);
      var k = Math.max(2, Math.ceil(approx / 2));
      for (var j = 0; j < k; j++) pts.push(cubicAt(s, j / k));
    });
    pts.push(segs[segs.length - 1].p1.slice());
    var cum = [0];
    for (var a = 1; a < pts.length; a++) cum.push(cum[a-1] + Math.hypot(pts[a][0]-pts[a-1][0], pts[a][1]-pts[a-1][1]));
    var total = cum[cum.length - 1] || 1, out = [], idx = 1;
    for (var m = 0; m < n; m++) {
      var target = total * m / (n - 1);
      while (idx < cum.length - 1 && cum[idx] < target) idx++;
      var segLen = (cum[idx] - cum[idx-1]) || 1;
      var t = clamp((target - cum[idx-1]) / segLen, 0, 1);
      out.push([pts[idx-1][0] + (pts[idx][0]-pts[idx-1][0]) * t,
                pts[idx-1][1] + (pts[idx][1]-pts[idx-1][1]) * t]);
    }
    return out;
  }

  function pointsToPath(pts) {
    if (!pts || !pts.length) return '';
    var d = 'M' + r2(pts[0][0]) + ',' + r2(pts[0][1]);
    for (var i = 1; i < pts.length - 1; i++) {
      var p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
      var c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
      var c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
      d += 'C' + r2(c1[0]) + ',' + r2(c1[1]) + ' ' + r2(c2[0]) + ',' + r2(c2[1]) + ' ' + r2(p2[0]) + ',' + r2(p2[1]);
    }
    return d;
  }

  function centroidOf(d) {
    var pts = samplePath(d, 16);
    if (!pts) return [54.5, 54.5];
    var x = 0, y = 0;
    pts.forEach(function (p) { x += p[0]; y += p[1]; });
    return [x / pts.length, y / pts.length];
  }

  /* レシピの画対応を正規化する。
   * 返り値: [{index, baseD, mistakeD, changed, kind}]（index は mistake 側の画番号）
   *  - kind='added'（余分な点・部首1画違いの追加画等）: base 側は重心の点に縮退。
   *    正字（ratio=0）では存在しない画なので、描画側で不透明度を ratio に比例させる。
   *    これをしないと縮退点が丸い線端で小さなドットとして正字に残る（社の衤化等）。
   *  - kind='removed'（点忘れ・画の除去）: mistake 側が縮退パス（本来の画の約3割）。
   *    誤字（ratio=1）では存在しない画なので、不透明度を 1-ratio に比例させる。
   *    これをしないと点忘れのはずの誤字に小さなドットが残る。 */
  function normalizedStrokes(recipe) {
    var base = recipe.baseStrokes || [], mist = recipe.mistakeStrokes || [];
    var targets = {};
    (recipe.targetStrokeIndices || []).forEach(function (i) { targets[i] = true; });
    var virtualRole = {};
    (recipe.virtualStrokes || []).forEach(function (v) { virtualRole[v.index] = v.role; });
    var out = [], n = Math.max(base.length, mist.length);
    for (var i = 0; i < n; i++) {
      var b = base[i] ? base[i].d : null;
      var m = mist[i] ? mist[i].d : null;
      var kind = null;
      if (b && !m) m = b;
      if (m && !b) {
        var c = centroidOf(m);
        b = 'M' + r2(c[0]) + ',' + r2(c[1]) + 'L' + r2(c[0] + 0.01) + ',' + r2(c[1]);
        kind = 'added';
      } else if (virtualRole[i] === 'missing_dot' || virtualRole[i] === 'removed_stroke_marker') {
        kind = 'removed';
      }
      /* 幾何的な縮退判定はしない: 突き抜けを閉じる・左右入替などで
       * 正当に短くなる画まで「除去」と誤判定して消してしまうため。
       * 追加／除去は画数差と virtualStrokes の role だけで決める。 */
      out.push({ index: i, baseD: b, mistakeD: m, changed: b !== m, target: !!targets[i], kind: kind });
    }
    return out;
  }

  /* 追加画・除去画の不透明度。存在しない側の端点では0（完全に見えない） */
  function strokeOpacity(stroke, ratio) {
    if (stroke.kind === 'added') return clamp(ratio, 0, 1);
    if (stroke.kind === 'removed') return clamp(1 - ratio, 0, 1);
    return 1;
  }

  var morphCache = new WeakMap();
  function morphD(recipe, stroke, ratio) {
    if (ratio <= 0) return stroke.baseD;
    if (ratio >= 1 || !stroke.changed) return stroke.mistakeD;
    var perRecipe = morphCache.get(recipe);
    if (!perRecipe) { perRecipe = {}; morphCache.set(recipe, perRecipe); }
    var pair = perRecipe[stroke.index];
    if (!pair) {
      pair = { base: samplePath(stroke.baseD, 48), mist: samplePath(stroke.mistakeD, 48) };
      perRecipe[stroke.index] = pair;
    }
    if (!pair.base || !pair.mist) return stroke.mistakeD;
    var pts = pair.base.map(function (p, i) {
      return [p[0] + (pair.mist[i][0] - p[0]) * ratio, p[1] + (pair.mist[i][1] - p[1]) * ratio];
    });
    return pointsToPath(pts);
  }

  /* ---------- SVG描画 ---------- */
  function el(name, attrs) {
    var e = document.createElementNS(SVG_NS, name);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }

  /* options: size, showGrid, interactiveStrokes, missingDotHitArea(bool),
   * highlightIndices[], highlightColor, dimIndices[], strokeColor, strokeWidth,
   * hitWidth, onStrokeClick(index, event), onStrokePointerDown(index, event)
   * 返り値ハンドル: { update(ratio, options), svg, destroy() } */
  function renderKanjiSVG(container, recipe, morphRatio, options) {
    options = options || {};
    var strokes = normalizedStrokes(recipe);
    var svg = el('svg', { viewBox: recipe.viewBox || '0 0 109 109', 'class': 'kmc-svg', role: 'img' });
    if (options.size) { svg.setAttribute('width', options.size); svg.setAttribute('height', options.size); }
    svg.style.display = 'block';

    if (options.showGrid !== false) {
      var grid = el('g', { 'class': 'kmc-grid', 'pointer-events': 'none' });
      [[54.5, 4, 54.5, 105], [4, 54.5, 105, 54.5]].forEach(function (L) {
        grid.appendChild(el('line', { x1: L[0], y1: L[1], x2: L[2], y2: L[3],
          stroke: '#f3b8c6', 'stroke-width': 0.7, 'stroke-dasharray': '3 3' }));
      });
      grid.appendChild(el('rect', { x: 4, y: 4, width: 101, height: 101, fill: 'none',
        stroke: '#f3b8c6', 'stroke-width': 0.7 }));
      svg.appendChild(grid);
    }

    var visible = strokes.map(function (s) {
      var p = el('path', { fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        'pointer-events': 'none', 'data-index': s.index });
      svg.appendChild(p);
      return p;
    });

    var hits = [];
    if (options.interactiveStrokes) {
      strokes.forEach(function (s) {
        var p = el('path', { fill: 'none', stroke: 'transparent',
          'stroke-width': options.hitWidth || 15, 'stroke-linecap': 'round',
          'stroke-linejoin': 'round', 'data-index': s.index, style: 'cursor:pointer' });
        svg.appendChild(p);
        hits.push(p);
      });
      var hitArea = recipe.modeData && recipe.modeData.strokeTap && recipe.modeData.strokeTap.missingDotHitArea;
      if (options.missingDotHitArea !== false && hitArea) {
        var target = (recipe.targetStrokeIndices || [])[0];
        var c = el('circle', { cx: hitArea.cx, cy: hitArea.cy, r: Math.max(hitArea.r || 9, 9),
          fill: 'transparent', 'data-index': target, style: 'cursor:pointer' });
        svg.appendChild(c);
        hits.push(c);
      }
      // 当たり判定は「最前面の画」ではなく最近傍の画で決める。
      // 透明ヒットパスを重ねると、交点付近で対象画を正確に押しても
      // 後から描かれた別画に吸われて誤判定になる（敵対的レビュー実測29%）。
      hits.forEach(function (h) { h.setAttribute('pointer-events', 'none'); });
      svg.style.cursor = 'pointer';
      svg.addEventListener('pointerdown', function (ev) {
        // 座標なしの合成イベント（検証・支援技術）は対象画のdata-indexを使う
        if (!ev.clientX && !ev.clientY && ev.target && ev.target.getAttribute &&
            ev.target.getAttribute('data-index') != null) {
          var synthIdx = parseInt(ev.target.getAttribute('data-index'), 10);
          ev.preventDefault();
          if (options.onStrokePointerDown) options.onStrokePointerDown(synthIdx, ev);
          if (options.onStrokeClick) options.onStrokeClick(synthIdx, ev);
          return;
        }
        var rect = svg.getBoundingClientRect();
        if (!rect.width) return;
        var px = (ev.clientX - rect.left) / rect.width * 109;
        var py = (ev.clientY - rect.top) / rect.height * 109;
        var bestIdx = null, bestD = Infinity;
        strokes.forEach(function (st) {
          if (strokeOpacity(st, currentRatio) < 0.5 && st.kind) {
            // 存在しない側の追加/除去画は、点忘れ円でのみ拾う
            if (!(hitArea && (recipe.targetStrokeIndices || []).indexOf(st.index) >= 0)) return;
          }
          var pts = samplePath(morphD(recipe, st, currentRatio), 40);
          if (!pts) return;
          for (var i = 0; i < pts.length - 1; i++) {
            var ax = pts[i][0], ay = pts[i][1], bx = pts[i + 1][0], by = pts[i + 1][1];
            var dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
            var t = L ? clamp(((px - ax) * dx + (py - ay) * dy) / L, 0, 1) : 0;
            var d = Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
            if (d < bestD) { bestD = d; bestIdx = st.index; }
          }
        });
        if (hitArea && options.missingDotHitArea !== false) {
          var dc = Math.hypot(px - hitArea.cx, py - hitArea.cy);
          if (dc <= Math.max(hitArea.r || 9, 9) && dc < bestD) {
            bestD = dc; bestIdx = (recipe.targetStrokeIndices || [])[0];
          }
        }
        if (bestIdx == null || bestD > 11) return;
        ev.preventDefault();
        if (options.onStrokePointerDown) options.onStrokePointerDown(bestIdx, ev);
        if (options.onStrokeClick) options.onStrokeClick(bestIdx, ev);
      });
    }

    var currentRatio = morphRatio;
    function update(ratio, opts) {
      currentRatio = ratio;
      opts = opts || options;
      var hl = {};
      (opts.highlightIndices || []).forEach(function (i) { hl[i] = true; });
      var dim = {};
      (opts.dimIndices || []).forEach(function (i) { dim[i] = true; });
      strokes.forEach(function (s, i) {
        var d = morphD(recipe, s, ratio);
        visible[i].setAttribute('d', d);
        visible[i].setAttribute('stroke', hl[s.index] ? (opts.highlightColor || '#e53935')
          : dim[s.index] ? '#bdbdbd' : (opts.strokeColor || '#263238'));
        visible[i].setAttribute('stroke-width', hl[s.index] ? 5.2 : (opts.strokeWidth || 4.4));
        visible[i].setAttribute('opacity',
          (dim[s.index] ? 0.55 : 1) * strokeOpacity(s, ratio));
        if (hits[i]) hits[i].setAttribute('d', d);
      });
    }
    update(morphRatio, options);
    container.innerHTML = '';
    container.appendChild(svg);
    return {
      svg: svg,
      update: update,
      destroy: function () { if (svg.parentNode) svg.parentNode.removeChild(svg); }
    };
  }

  /* ---------- モーフィングアニメーション ---------- */
  function animateMorph(fromRatio, toRatio, durationMs, onUpdate, onComplete) {
    var start = null, cancelled = false;
    function frame(ts) {
      if (cancelled) return;
      if (start === null) start = ts;
      var t = durationMs <= 0 ? 1 : clamp((ts - start) / durationMs, 0, 1);
      var eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      if (onUpdate) onUpdate(fromRatio + (toRatio - fromRatio) * eased);
      if (t < 1) requestAnimationFrame(frame);
      else if (onComplete) onComplete();
    }
    requestAnimationFrame(frame);
    return { cancel: function () { cancelled = true; } };
  }

  /* ---------- RecipeStore ---------- */
  var PROGRESS_KEY = 'kanji_machigai_progress_v1';

  function isRecipe(r) {
    if (!r || typeof r.char !== 'string' || !r.char ||
        !Array.isArray(r.baseStrokes) || !r.baseStrokes.length ||
        !Array.isArray(r.mistakeStrokes) || !r.mistakeStrokes.length ||
        !Array.isArray(r.targetStrokeIndices) || !r.targetStrokeIndices.length) return false;
    var strokeOk = function (s) { return s && typeof s.d === 'string' && /^M/.test(s.d); };
    if (!r.baseStrokes.every(strokeOk) || !r.mistakeStrokes.every(strokeOk)) return false;
    if (!r.targetStrokeIndices.every(function (i) { return Number.isInteger(i) && i >= 0; })) return false;
    if (r.grade != null && !(r.grade >= 1 && r.grade <= 6)) return false;
    return true;
  }

  /* 安全ガード（ランタイム最終防衛）: EXEMPT（許容字形）は
   * 外部JSONに紛れ込んでいても絶対に出題プールへ入れない。 */
  function isPlayableTier(r) { return r && (r.tier === 'TIER_1_TYPO' || r.tier === 'TIER_2_CALLIGRAPHY'); }

  /* Phase 2 学年別形式 {meta, recipes, quality} / 配列 / 単体レシピ を受け付ける。
   * quality がある場合は各レシピに _qualityLevel を付ける（要検品の出し分け用）。 */
  function extractRecipes(json) {
    var list = [], quality = {};
    if (Array.isArray(json)) list = json;
    else if (json && Array.isArray(json.recipes)) {
      list = json.recipes;
      (json.quality || []).forEach(function (q) { if (q && q.id) quality[q.id] = q.level; });
    } else if (isRecipe(json)) list = [json];
    return list.filter(isRecipe).filter(isPlayableTier).map(function (r) {
      if (quality[r.id]) {
        r = Object.assign({}, r, { _qualityLevel: quality[r.id] });
      }
      return r;
    });
  }

  function RecipeStore(embeddedRecipes) {
    this.recipes = [];
    this.byId = {};
    this.progress = this._loadProgress();
    if (embeddedRecipes) this.addRecipes(embeddedRecipes);
  }
  RecipeStore.prototype.addRecipes = function (list) {
    var added = 0, self = this;
    (list || []).forEach(function (r) {
      if (!isRecipe(r) || !isPlayableTier(r)) return;
      if (r.id && self.byId[r.id]) {
        var i = self.recipes.indexOf(self.byId[r.id]);
        if (i >= 0) self.recipes[i] = r;
      } else { self.recipes.push(r); added++; }
      if (r.id) self.byId[r.id] = r;
    });
    return added;
  };
  RecipeStore.prototype.loadJSON = function (json) {
    return this.addRecipes(extractRecipes(json));
  };
  RecipeStore.prototype.loadFile = function (file) {
    var self = this;
    return file.text().then(function (text) { return self.loadJSON(JSON.parse(text)); });
  };
  RecipeStore.prototype._loadProgress = function () {
    try {
      var raw = global.localStorage && global.localStorage.getItem(PROGRESS_KEY);
      var parsed = raw ? JSON.parse(raw) : {};
      return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
    } catch (e) { return {}; }
  };
  RecipeStore.prototype._saveProgress = function () {
    try { global.localStorage.setItem(PROGRESS_KEY, JSON.stringify(this.progress)); } catch (e) {}
  };
  /* result: {correct:boolean, firstTry:boolean} */
  RecipeStore.prototype.recordResult = function (recipeId, result) {
    if (!recipeId) return;
    var p = this.progress[recipeId];
    if (!p || typeof p !== 'object') p = { correct: 0, miss: 0, attempts: 0, firstTryCorrect: 0, weak: false };
    ['correct', 'miss', 'attempts', 'firstTryCorrect'].forEach(function (k) {
      if (typeof p[k] !== 'number' || !isFinite(p[k])) p[k] = 0;
    });
    p.attempts++;
    if (result.correct) p.correct++; else p.miss++;
    if (result.firstTry) p.firstTryCorrect++;
    p.weak = p.miss > 0 && p.correct === 0 ? true : (result.firstTry ? false : p.weak);
    if (result.correct && !result.firstTry) p.weak = true;
    this.progress[recipeId] = p;
    this._saveProgress();
  };
  RecipeStore.prototype.isWeak = function (recipeId) {
    var p = this.progress[recipeId];
    return !!(p && p.weak);
  };
  RecipeStore.prototype.resetProgress = function () {
    this.progress = {};
    try { global.localStorage.removeItem(PROGRESS_KEY); } catch (e) {}
  };

  /* ---------- モード別セッション記録（統合ホーム／図鑑用） ----------
   * 匿名の集計のみ。record: {rate:0〜1, label:表示文字列, combo, score} */
  var MODE_RECORDS_KEY = 'kanji_machigai_mode_records_v1';
  function loadModeRecords() {
    try {
      var raw = global.localStorage && global.localStorage.getItem(MODE_RECORDS_KEY);
      var parsed = raw ? JSON.parse(raw) : {};
      return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
    } catch (e) { return {}; }
  }
  function saveModeRecord(modeKey, record) {
    if (!modeKey || !record) return;
    var all = loadModeRecords();
    var prev = all[modeKey] || { plays: 0, bestRate: -1, bestLabel: '', bestCombo: 0, bestScore: 0 };
    prev.plays++;
    prev.lastRate = record.rate;
    prev.lastLabel = record.label || '';
    if (typeof record.rate === 'number' && record.rate > prev.bestRate) {
      prev.bestRate = record.rate;
      prev.bestLabel = record.label || '';
    }
    if (record.combo) prev.bestCombo = Math.max(prev.bestCombo || 0, record.combo);
    if (record.score) prev.bestScore = Math.max(prev.bestScore || 0, record.score);
    all[modeKey] = prev;
    try { global.localStorage.setItem(MODE_RECORDS_KEY, JSON.stringify(all)); } catch (e) {}
  }
  function resetModeRecords() {
    try { global.localStorage.removeItem(MODE_RECORDS_KEY); } catch (e) {}
  }


  /* ---------- 漢字の読み上げ（日本語TTS） ----------
   * 問題表示の瞬間に「何の漢字か」を音で分かるようにする。
   * 読みは訓読みを基本に音読みを添える（例: 山=「やま、サン」）。
   * 読みデータ出典: KANJIDIC2（EDRDG）CC BY-SA 4.0。
   * 生成は scripts/build_readings.py（下の READINGS_DATA を差し替える）。
   * ブラウザ内蔵音声のみ（外部APIなし）。音声が無い環境では静かに無効。
   * 既定ON。トグル設定は localStorage に保存し全モード・統合ホームで共有。 */
  var READINGS_DATA = '一:ひとつ|イチ;右:みぎ|ウ;雨:あめ|ウ;円:まるい|エン;王:|オウ;音:おと|オン;下:した|カ;火:ひ|カ;花:はな|カ;貝:かい|バイ;学:まなぶ|ガク;気:いき|キ;九:ここのつ|キュウ;休:やすむ|キュウ;玉:たま|ギョク;金:かね|キン;空:そら|クウ;月:つき|ゲツ;犬:いぬ|ケン;見:みる|ケン;五:いつつ|ゴ;口:くち|コウ;校:|コウ;左:ひだり|サ;三:みっつ|サン;山:やま|サン;子:こ|シ;四:よっつ|シ;糸:いと|シ;字:あざ|ジ;耳:みみ|ジ;七:なな|シチ;車:くるま|シャ;手:て|シュ;十:とお|ジュウ;出:でる|シュツ;女:おんな|ジョ;小:ちいさい|ショウ;上:うえ|ジョウ;森:もり|シン;人:ひと|ジン;水:みず|スイ;正:ただしい|セイ;生:いきる|セイ;青:あお|セイ;夕:ゆう|セキ;石:いし|セキ;赤:あか|セキ;千:ち|セン;川:かわ|セン;先:さき|セン;早:はやい|ソウ;草:くさ|ソウ;足:あし|ソク;村:むら|ソン;大:おおきい|ダイ;男:おとこ|ダン;竹:たけ|チク;中:なか|チュウ;虫:むし|チュウ;町:まち|チョウ;天:あめ|テン;田:た|デン;土:つち|ド;二:ふたつ|ニ;日:ひ|ニチ;入:いる|ニュウ;年:とし|ネン;白:しろ|ハク;八:やっつ|ハチ;百:|ヒャク;文:ふみ|ブン;木:き|ボク;本:もと|ホン;名:な|メイ;目:め|モク;立:たつ|リツ;力:ちから|リョク;林:はやし|リン;六:むっつ|ロク;引:ひく|イン;羽:は|ウ;雲:くも|ウン;園:|エン;遠:とおい|エン;何:なに|カ;科:|カ;夏:なつ|カ;家:いえ|カ;歌:うた|カ;画:えがく|ガ;回:まわる|カイ;会:あう|カイ;海:うみ|カイ;絵:|エ;外:そと|ガイ;角:かど|カク;楽:たのしい|ラク;活:いきる|カツ;間:あいだ|カン;丸:まる|ガン;岩:いわ|ガン;顔:かお|ガン;汽:|キ;記:しるす|キ;帰:かえる|キ;弓:ゆみ|キュウ;牛:うし|ギュウ;魚:さかな|ギョ;京:みやこ|キョウ;強:つよい|キョウ;教:おしえる|キョウ;近:ちかい|キン;兄:あに|キョウ;形:かた|ケイ;計:はかる|ケイ;元:もと|ゲン;言:いう|ゲン;原:はら|ゲン;戸:と|コ;古:ふるい|コ;午:うま|ゴ;後:のち|ゴ;語:かたる|ゴ;工:|コウ;公:おおやけ|コウ;広:ひろい|コウ;交:まじわる|コウ;光:ひかる|コウ;考:かんがえる|コウ;行:いく|コウ;高:たかい|コウ;黄:き|コウ;合:あう|ゴウ;谷:たに|コク;国:くに|コク;黒:くろ|コク;今:いま|コン;才:|サイ;細:ほそい|サイ;作:つくる|サク;算:そろ|サン;止:とまる|シ;市:いち|シ;矢:や|シ;姉:あね|シ;思:おもう|シ;紙:かみ|シ;寺:てら|ジ;自:みずから|ジ;時:とき|ジ;室:むろ|シツ;社:やしろ|シャ;弱:よわい|ジャク;首:くび|シュ;秋:あき|シュウ;週:|シュウ;春:はる|シュン;書:かく|ショ;少:すくない|ショウ;場:ば|ジョウ;色:いろ|ショク;食:くう|ショク;心:こころ|シン;新:あたらしい|シン;親:おや|シン;図:え|ズ;数:かず|スウ;西:にし|セイ;声:こえ|セイ;星:ほし|セイ;晴:はれる|セイ;切:きる|セツ;雪:ゆき|セツ;船:ふね|セン;線:すじ|セン;前:まえ|ゼン;組:くむ|ソ;走:はしる|ソウ;多:おおい|タ;太:ふとい|タイ;体:からだ|タイ;台:うてな|ダイ;地:|チ;池:いけ|チ;知:しる|チ;茶:|チャ;昼:ひる|チュウ;長:ながい|チョウ;鳥:とり|チョウ;朝:あさ|チョウ;直:ただちに|チョク;通:とおる|ツウ;弟:おとうと|テイ;店:みせ|テン;点:つける|テン;電:|デン;刀:かたな|トウ;冬:ふゆ|トウ;当:あたる|トウ;東:ひがし|トウ;答:こたえる|トウ;頭:あたま|トウ;同:おなじ|ドウ;道:みち|ドウ;読:よむ|ドク;内:うち|ナイ;南:みなみ|ナン;肉:しし|ニク;馬:うま|バ;売:うる|バイ;買:かう|バイ;麦:むぎ|バク;半:なかば|ハン;番:つがい|バン;父:ちち|フ;風:かぜ|フウ;分:わける|ブン;聞:きく|ブン;米:こめ|ベイ;歩:あるく|ホ;母:はは|ボ;方:かた|ホウ;北:きた|ホク;毎:ごと|マイ;妹:いもうと|マイ;万:よろず|マン;明:あかり|メイ;鳴:なく|メイ;毛:け|モウ;門:かど|モン;夜:よ|ヤ;野:の|ヤ;友:とも|ユウ;用:もちいる|ヨウ;曜:|ヨウ;来:くる|ライ;里:さと|リ;理:ことわり|リ;話:はなす|ワ;悪:わるい|アク;安:やすい|アン;暗:くらい|アン;医:いやす|イ;委:ゆだねる|イ;意:|イ;育:そだつ|イク;員:|イン;院:|イン;飲:のむ|イン;運:はこぶ|ウン;泳:およぐ|エイ;駅:|エキ;央:|オウ;横:よこ|オウ;屋:や|オク;温:あたたかい|オン;化:ばける|カ;荷:に|カ;界:|カイ;開:ひらく|カイ;階:|カイ;寒:さむい|カン;感:|カン;漢:|カン;館:やかた|カン;岸:きし|ガン;起:おきる|キ;期:|キ;客:|キャク;究:きわめる|キュウ;急:いそぐ|キュウ;級:|キュウ;宮:みや|キュウ;球:たま|キュウ;去:さる|キョ;橋:はし|キョウ;業:わざ|ギョウ;曲:まがる|キョク;局:|キョク;銀:しろがね|ギン;区:|ク;苦:くるしい|ク;具:そなえる|グ;君:きみ|クン;係:かかる|ケイ;軽:かるい|ケイ;血:ち|ケツ;決:きめる|ケツ;研:とぐ|ケン;県:かける|ケン;庫:くら|コ;湖:みずうみ|コ;向:むく|コウ;幸:さいわい|コウ;港:みなと|コウ;号:さけぶ|ゴウ;根:ね|コン;祭:まつる|サイ;皿:さら|ベイ;仕:つかえる|シ;死:しぬ|シ;使:つかう|シ;始:はじめる|シ;指:ゆび|シ;歯:よわい|シ;詩:うた|シ;次:つぐ|ジ;事:こと|ジ;持:もつ|ジ;式:|シキ;実:み|ジツ;写:うつす|シャ;者:もの|シャ;主:ぬし|シュ;守:まもる|シュ;取:とる|シュ;酒:さけ|シュ;受:うける|ジュ;州:す|シュウ;拾:ひろう|シュウ;終:おわる|シュウ;習:ならう|シュウ;集:あつまる|シュウ;住:すむ|ジュウ;重:え|ジュウ;宿:やど|シュク;所:ところ|ショ;暑:あつい|ショ;助:たすける|ジョ;昭:|ショウ;消:きえる|ショウ;商:あきなう|ショウ;章:|ショウ;勝:かつ|ショウ;乗:のる|ジョウ;植:うえる|ショク;申:もうす|シン;身:み|シン;神:かみ|シン;真:ま|シン;深:ふかい|シン;進:すすむ|シン;世:よ|セイ;整:ととのえる|セイ;昔:むかし|セキ;全:まったく|ゼン;相:あい|ソウ;送:おくる|ソウ;想:おもう|ソウ;息:いき|ソク;速:はやい|ソク;族:|ゾク;他:ほか|タ;打:うつ|ダ;対:あいて|タイ;待:まつ|タイ;代:かわる|ダイ;第:|ダイ;題:|ダイ;炭:すみ|タン;短:みじかい|タン;談:|ダン;着:きる|チャク;注:そそぐ|チュウ;柱:はしら|チュウ;丁:ひのと|チョウ;帳:とばり|チョウ;調:しらべる|チョウ;追:おう|ツイ;定:さだめる|テイ;庭:にわ|テイ;笛:ふえ|テキ;鉄:くろがね|テツ;転:ころがる|テン;都:みやこ|ト;度:たび|ド;投:なげる|トウ;豆:まめ|トウ;島:しま|トウ;湯:ゆ|トウ;登:のぼる|トウ;等:ひとしい|トウ;動:うごく|ドウ;童:わらべ|ドウ;農:|ノウ;波:なみ|ハ;配:くばる|ハイ;倍:|バイ;箱:はこ|ソウ;畑:はたけ|;発:たつ|ハツ;反:そる|ハン;坂:さか|ハン;板:いた|ハン;皮:かわ|ヒ;悲:かなしい|ヒ;美:うつくしい|ビ;鼻:はな|ビ;筆:ふで|ヒツ;氷:こおり|ヒョウ;表:おもて|ヒョウ;秒:|ビョウ;病:やむ|ビョウ;品:しな|ヒン;負:まける|フ;部:|ブ;服:|フク;福:|フク;物:もの|ブツ;平:たいら|ヘイ;返:かえす|ヘン;勉:つとめる|ベン;放:はなす|ホウ;味:あじ|ミ;命:いのち|メイ;面:おも|メン;問:とう|モン;役:|ヤク;薬:くすり|ヤク;由:よし|ユ;油:あぶら|ユ;有:ある|ユウ;遊:あそぶ|ユウ;予:あらかじめ|ヨ;羊:ひつじ|ヨウ;洋:|ヨウ;葉:は|ヨウ;陽:ひ|ヨウ;様:さま|ヨウ;落:おちる|ラク;流:ながれる|リュウ;旅:たび|リョ;両:てる|リョウ;緑:みどり|リョク;礼:|レイ;列:|レツ;練:ねる|レン;路:みち|ロ;和:やわらぐ|ワ;愛:いとしい|アイ;案:|アン;以:|イ;衣:ころも|イ;位:くらい|イ;茨:いばら|シ;印:しるし|イン;英:|エイ;栄:さかえる|エイ;媛:ひめ|エン;塩:しお|エン;岡:おか|コウ;億:|オク;加:くわえる|カ;果:はたす|カ;貨:|カ;課:|カ;芽:め|ガ;賀:|ガ;改:あらためる|カイ;械:|カイ;害:|ガイ;街:まち|ガイ;各:おのおの|カク;覚:おぼえる|カク;潟:かた|セキ;完:|カン;官:|カン;管:くだ|カン;関:せき|カン;観:みる|カン;願:ねがう|ガン;岐:|キ;希:まれ|キ;季:|キ;旗:はた|キ;器:うつわ|キ;機:|キ;議:|ギ;求:もとめる|キュウ;泣:なく|キュウ;給:たまう|キュウ;挙:あげる|キョ;漁:あさる|ギョ;共:とも|キョウ;協:|キョウ;鏡:かがみ|キョウ;競:きそう|キョウ;極:きわめる|キョク;熊:くま|ユウ;訓:おしえる|クン;軍:いくさ|グン;郡:こおり|グン;群:むれる|グン;径:みち|ケイ;景:|ケイ;芸:うえる|ゲイ;欠:かける|ケツ;結:むすぶ|ケツ;建:たてる|ケン;健:すこやか|ケン;験:あかし|ケン;固:かためる|コ;功:いさお|コウ;好:このむ|コウ;香:か|コウ;候:そうろう|コウ;康:|コウ;佐:|サ;差:さす|サ;菜:な|サイ;最:もっとも|サイ;埼:さき|キ;材:|ザイ;崎:さき|キ;昨:|サク;札:ふだ|サツ;刷:する|サツ;察:|サツ;参:まいる|サン;産:うむ|サン;散:ちる|サン;残:のこる|ザン;氏:うじ|シ;司:つかさどる|シ;試:こころみる|シ;児:こ|ジ;治:おさめる|ジ;滋:|ジ;辞:やめる|ジ;鹿:しか|ロク;失:うしなう|シツ;借:かりる|シャク;種:たね|シュ;周:まわり|シュウ;祝:いわう|シュク;順:|ジュン;初:はじめ|ショ;松:まつ|ショウ;笑:わらう|ショウ;唱:となえる|ショウ;焼:やく|ショウ;照:てる|ショウ;城:しろ|ジョウ;縄:なわ|ジョウ;臣:|シン;信:|シン;井:い|セイ;成:なる|セイ;省:かえりみる|セイ;清:きよい|セイ;静:しずか|セイ;席:むしろ|セキ;積:つむ|セキ;折:おる|セツ;節:ふし|セツ;説:とく|セツ;浅:あさい|セン;戦:いくさ|セン;選:えらぶ|セン;然:しか|ゼン;争:あらそう|ソウ;倉:くら|ソウ;巣:す|ソウ;束:たば|ソク;側:かわ|ソク;続:つづく|ゾク;卒:そっする|ソツ;孫:まご|ソン;帯:おびる|タイ;隊:|タイ;達:|タツ;単:ひとえ|タン;置:おく|チ;仲:なか|チュウ;沖:おき|チュウ;兆:きざす|チョウ;低:ひくい|テイ;底:そこ|テイ;的:まと|テキ;典:ふみ|テン;伝:つたわる|デン;徒:いたずら|ト;努:つとめる|ド;灯:ひ|トウ;働:はたらく|ドウ;特:|トク;徳:|トク;栃:とち|;奈:いかん|ナ;梨:なし|リ;熱:あつい|ネツ;念:|ネン;敗:やぶれる|ハイ;梅:うめ|バイ;博:|ハク;阪:さか|ハン;飯:めし|ハン;飛:とぶ|ヒ;必:かならず|ヒツ;票:|ヒョウ;標:しるべ|ヒョウ;不:|フ;夫:おっと|フ;付:つける|フ;府:|フ;阜:|フ;富:とむ|フ;副:|フク;兵:つわもの|ヘイ;別:わかれる|ベツ;辺:あたり|ヘン;変:かわる|ヘン;便:たより|ベン;包:つつむ|ホウ;法:のり|ホウ;望:のぞむ|ボウ;牧:まき|ボク;末:すえ|マツ;満:みちる|マン;未:いまだ|ミ;民:たみ|ミン;無:ない|ム;約:つづまる|ヤク;勇:いさむ|ユウ;要:いる|ヨウ;養:やしなう|ヨウ;浴:あびる|ヨク;利:きく|リ;陸:おか|リク;良:よい|リョウ;料:|リョウ;量:はかる|リョウ;輪:わ|リン;類:たぐい|ルイ;令:|レイ;冷:つめたい|レイ;例:たとえる|レイ;連:つらなる|レン;老:おいる|ロウ;労:ろうする|ロウ;録:しるす|ロク;圧:おす|アツ;囲:かこむ|イ;移:うつる|イ;因:よる|イン;永:ながい|エイ;営:いとなむ|エイ;衛:|エイ;易:やさしい|エキ;益:ます|エキ;液:|エキ;演:|エン;応:こたえる|オウ;往:いく|オウ;桜:さくら|オウ;可:|カ;仮:かり|カ;価:あたい|カ;河:かわ|カ;過:すぎる|カ;快:こころよい|カイ;解:とく|カイ;格:|カク;確:たしか|カク;額:ひたい|ガク;刊:|カン;幹:みき|カン;慣:なれる|カン;眼:め|ガン;紀:|キ;基:もと|キ;寄:よる|キ;規:|キ;喜:よろこぶ|キ;技:わざ|ギ;義:|ギ;逆:さか|ギャク;久:ひさしい|キュウ;旧:ふるい|キュウ;救:すくう|キュウ;居:いる|キョ;許:ゆるす|キョ;境:さかい|キョウ;均:ならす|キン;禁:|キン;句:|ク;型:かた|ケイ;経:へる|ケイ;潔:いさぎよい|ケツ;件:くだん|ケン;険:けわしい|ケン;検:しらべる|ケン;限:かぎる|ゲン;現:あらわれる|ゲン;減:へる|ゲン;故:ゆえ|コ;個:|コ;護:まもる|ゴ;効:きく|コウ;厚:あつい|コウ;耕:たがやす|コウ;航:|コウ;鉱:あらがね|コウ;構:かまえる|コウ;興:おこる|コウ;講:|コウ;告:つげる|コク;混:まじる|コン;査:|サ;再:ふたたび|サイ;災:わざわい|サイ;妻:つま|サイ;採:とる|サイ;際:きわ|サイ;在:ある|ザイ;財:たから|ザイ;罪:つみ|ザイ;殺:ころす|サツ;雑:まじえる|ザツ;酸:すい|サン;賛:たすける|サン;士:さむらい|シ;支:ささえる|シ;史:|シ;志:シリング|シ;枝:えだ|シ;師:いくさ|シ;資:|シ;飼:かう|シ;示:しめす|ジ;似:にる|ジ;識:しる|シキ;質:たち|シツ;舎:やどる|シャ;謝:あやまる|シャ;授:さずける|ジュ;修:おさめる|シュウ;述:のべる|ジュツ;術:すべ|ジュツ;準:じゅんじる|ジュン;序:ついで|ジョ;招:まねく|ショウ;証:あかし|ショウ;象:かたどる|ショウ;賞:ほめる|ショウ;条:えだ|ジョウ;状:|ジョウ;常:つね|ジョウ;情:なさけ|ジョウ;織:おる|ショク;職:|ショク;制:|セイ;性:さが|セイ;政:まつりごと|セイ;勢:いきおい|セイ;精:しらげる|セイ;製:|セイ;税:|ゼイ;責:せめる|セキ;績:|セキ;接:つぐ|セツ;設:もうける|セツ;絶:たえる|ゼツ;祖:|ソ;素:もと|ソ;総:すべて|ソウ;造:つくる|ゾウ;像:|ゾウ;増:ます|ゾウ;則:のっとる|ソク;測:はかる|ソク;属:さかん|ゾク;率:ひきいる|ソツ;損:そこなう|ソン;貸:かす|タイ;態:わざと|タイ;団:かたまり|ダン;断:たつ|ダン;築:きずく|チク;貯:ためる|チョ;張:はる|チョウ;停:とめる|テイ;提:さげる|テイ;程:ほど|テイ;適:かなう|テキ;統:すべる|トウ;堂:|ドウ;銅:あかがね|ドウ;導:みちびく|ドウ;得:える|トク;毒:|ドク;独:ひとり|ドク;任:まかせる|ニン;燃:もえる|ネン;能:よく|ノウ;破:やぶる|ハ;犯:おかす|ハン;判:わかる|ハン;版:|ハン;比:くらべる|ヒ;肥:こえる|ヒ;非:あらず|ヒ;費:ついやす|ヒ;備:そなえる|ビ;評:|ヒョウ;貧:まずしい|ヒン;布:ぬの|フ;婦:よめ|フ;武:たけ|ブ;復:また|フク;複:|フク;仏:ほとけ|ブツ;粉:こな|フン;編:あむ|ヘン;弁:かんむり|ベン;保:たもつ|ホ;墓:はか|ボ;報:むくいる|ホウ;豊:ゆたか|ホウ;防:ふせぐ|ボウ;貿:|ボウ;暴:あばく|ボウ;脈:すじ|ミャク;務:つとめる|ム;夢:ゆめ|ム;迷:まよう|メイ;綿:わた|メン;輸:|ユ;余:あまる|ヨ;容:いれる|ヨウ;略:ほぼ|リャク;留:とめる|リュウ;領:えり|リョウ;歴:|レキ;胃:|イ;異:こと|イ;遺:のこす|イ;域:|イキ;宇:|ウ;映:うつる|エイ;延:のびる|エン;沿:そう|エン;恩:|オン;我:われ|ガ;灰:はい|カイ;拡:ひろがる|カク;革:かわ|カク;閣:|カク;割:わる|カツ;株:かぶ|シュ;干:ほす|カン;巻:まく|カン;看:みる|カン;簡:えらぶ|カン;危:あぶない|キ;机:つくえ|キ;揮:ふるう|キ;貴:たっとい|キ;疑:うたがう|ギ;吸:すう|キュウ;供:そなえる|キョウ;胸:むね|キョウ;郷:さと|キョウ;勤:つとめる|キン;筋:すじ|キン;系:|ケイ;敬:うやまう|ケイ;警:いましめる|ケイ;劇:|ゲキ;激:はげしい|ゲキ;穴:あな|ケツ;券:|ケン;絹:きぬ|ケン;権:|ケン;憲:|ケン;源:みなもと|ゲン;厳:おごそか|ゲン;己:おのれ|コ;呼:よぶ|コ;誤:あやまる|ゴ;后:きさき|コウ;孝:|コウ;皇:|コウ;紅:べに|コウ;降:おりる|コウ;鋼:はがね|コウ;刻:きざむ|コク;穀:|コク;骨:ほね|コツ;困:こまる|コン;砂:すな|サ;座:すわる|ザ;済:すむ|サイ;裁:たつ|サイ;策:|サク;冊:ふみ|サツ;蚕:かいこ|サン;至:いたる|シ;私:わたくし|シ;姿:すがた|シ;視:みる|シ;詞:ことば|シ;誌:|シ;磁:|ジ;射:いる|シャ;捨:すてる|シャ;尺:さし|シャク;若:わかい|ジャク;樹:き|ジュ;収:おさめる|シュウ;宗:むね|シュウ;就:つく|シュウ;衆:おおい|シュウ;従:したがう|ジュウ;縦:たて|ジュウ;縮:ちぢむ|シュク;熟:うれる|ジュク;純:|ジュン;処:ところ|ショ;署:|ショ;諸:もろ|ショ;除:のぞく|ジョ;承:うける|ショウ;将:まさに|ショウ;傷:きず|ショウ;障:さわる|ショウ;蒸:むす|ジョウ;針:はり|シン;仁:|ジン;垂:たれる|スイ;推:おす|スイ;寸:|スン;盛:もる|セイ;聖:ひじり|セイ;誠:まこと|セイ;舌:した|ゼツ;宣:のたまう|セン;専:もっぱら|セン;泉:いずみ|セン;洗:あらう|セン;染:そめる|セン;銭:ぜに|セン;善:よい|ゼン;奏:かなでる|ソウ;窓:まど|ソウ;創:つくる|ソウ;装:よそおう|ソウ;層:|ソウ;操:みさお|ソウ;蔵:くら|ゾウ;臓:はらわた|ゾウ;存:|ソン;尊:たっとい|ソン;退:しりぞく|タイ;宅:|タク;担:かつぐ|タン;探:さぐる|タン;誕:|タン;段:|ダン;暖:あたたか|ダン;値:ね|チ;宙:|チュウ;忠:|チュウ;著:あらわす|チョ;庁:やくしょ|チョウ;頂:いただく|チョウ;腸:はらわた|チョウ;潮:しお|チョウ;賃:|チン;痛:いたい|ツウ;敵:かたき|テキ;展:|テン;討:うつ|トウ;党:なかま|トウ;糖:|トウ;届:とどける|カイ;難:かたい|ナン;乳:ちち|ニュウ;認:みとめる|ニン;納:おさめる|ノウ;脳:のうずる|ノウ;派:|ハ;拝:おがむ|ハイ;背:せ|ハイ;肺:|ハイ;俳:|ハイ;班:|ハン;晩:|バン;否:いな|ヒ;批:|ヒ;秘:ひめる|ヒ;俵:たわら|ヒョウ;腹:はら|フク;奮:ふるう|フン;並:なみ|ヘイ;陛:|ヘイ;閉:とじる|ヘイ;片:かた|ヘン;補:おぎなう|ホ;暮:くれる|ボ;宝:たから|ホウ;訪:おとずれる|ホウ;亡:ない|ボウ;忘:わすれる|ボウ;棒:|ボウ;枚:|マイ;幕:とばり|マク;密:ひそか|ミツ;盟:|メイ;模:|モ;訳:わけ|ヤク;郵:|ユウ;優:やさしい|ユウ;預:あずける|ヨ;幼:おさない|ヨウ;欲:ほっする|ヨク;翌:|ヨク;乱:みだれる|ラン;卵:たまご|ラン;覧:みる|ラン;裏:うら|リ;律:|リツ;臨:のぞむ|リン;朗:ほがらか|ロウ;論:|ロン';
  var readingsMap = null;
  function kanjiReading(char) {
    if (!readingsMap) {
      readingsMap = {};
      READINGS_DATA.split(';').forEach(function (entry) {
        var i = entry.indexOf(':');
        if (i < 0) return;
        var parts = entry.slice(i + 1).split('|');
        readingsMap[entry.slice(0, i)] = { kun: parts[0] || '', on: parts[1] || '' };
      });
    }
    return readingsMap[char] || null;
  }
  function readingText(char) {
    var r = kanjiReading(char);
    if (!r) return '';
    if (r.kun && r.on) return r.kun + '、' + r.on;
    return r.kun || r.on;
  }

  var SPEECH_KEY = 'kanji_machigai_speech_v1';
  var speechEnabled = true;
  try {
    var savedSpeech = global.localStorage && global.localStorage.getItem(SPEECH_KEY);
    if (savedSpeech === '0') speechEnabled = false;
  } catch (e) {}
  var speechHasGesture = false;
  var speechPendingChar = null;
  var speechVoice = null;
  function pickJapaneseVoice() {
    try {
      var voices = global.speechSynthesis.getVoices() || [];
      speechVoice = voices.filter(function (v) {
        return v.lang && v.lang.toLowerCase().indexOf('ja') === 0;
      })[0] || null;
    } catch (e) { speechVoice = null; }
  }
  if (global.speechSynthesis) {
    pickJapaneseVoice();
    if (global.speechSynthesis.addEventListener) {
      global.speechSynthesis.addEventListener('voiceschanged', pickJapaneseVoice);
    }
  }
  /* 読み上げ完了の追跡：自動進行は発話の onend ＋余韻350ms を待ってから次へ進む。
   * 読み上げOFF・音声なしでは従来の間隔で進み、異常に長引く場合は上限20秒で進む。 */
  var speechSeq = 0, speechDonePromise = null, speechResolve = null;
  function finishSpeech(seq) {
    if (seq === speechSeq && speechResolve) {
      var r = speechResolve; speechResolve = null; speechDonePromise = null; r();
    }
  }
  function cancelSpeechTracking() {
    speechSeq++;
    if (speechResolve) { var r = speechResolve; speechResolve = null; speechDonePromise = null; r(); }
  }
  /* baseMs は従来の自動進行間隔。発話中なら終了＋350ms との遅い方で fn を実行し、
   * 取り消し用ハンドル（clearTimeout 互換の cancel メソッド付き）を返す。 */
  function afterSpeech(baseMs, fn) {
    var started = Date.now();
    var pending = speechDonePromise;
    var cancelled = false, timer = null;
    var wait = pending
      ? Promise.race([pending, new Promise(function (r) { setTimeout(r, 20000); })])
      : Promise.resolve();
    wait.then(function () {
      if (cancelled) return;
      var delay = Math.max(baseMs - (Date.now() - started), pending ? 350 : 0, 0);
      timer = setTimeout(function () { if (!cancelled) fn(); }, delay);
    });
    return { cancel: function () { cancelled = true; if (timer) clearTimeout(timer); } };
  }
  function speakNow(char) {
    var text = readingText(char);
    if (!text || !global.speechSynthesis || !global.SpeechSynthesisUtterance) return false;
    try {
      var seq = ++speechSeq;
      global.speechSynthesis.cancel();
      var u = new global.SpeechSynthesisUtterance(text);
      u.lang = 'ja-JP';
      u.rate = 0.85;
      if (speechVoice) u.voice = speechVoice;
      speechDonePromise = new Promise(function (r) { speechResolve = r; });
      u.onend = function () { finishSpeech(seq); };
      u.onerror = function () { finishSpeech(seq); };
      global.speechSynthesis.speak(u);
      return true;
    } catch (e) { return false; }
  }
  /* ブラウザの自動再生制限対策: 最初のユーザー操作までは保留し、
   * 操作の瞬間に保留分を読み上げる（2問目以降は表示と同時に発話）。 */
  function noteSpeechGesture() {
    if (speechHasGesture) return;
    speechHasGesture = true;
    /* 統合版のモードiframeへ「操作済み」を伝える（同一オリジン） */
    try { global.sessionStorage.setItem('kanji_machigai_user_gesture', '1'); } catch (e) {}
    if (speechPendingChar && speechEnabled) {
      var c = speechPendingChar;
      speechPendingChar = null;
      speakNow(c);
    }
  }
  if (global.addEventListener) {
    global.addEventListener('pointerdown', noteSpeechGesture, true);
    global.addEventListener('keydown', noteSpeechGesture, true);
  }
  function speakKanji(char) {
    if (!speechEnabled || !char) return false;
    /* 統合版ではモード起動クリックのユーザー操作がiframe側にも伝わる場合がある */
    if (!speechHasGesture && global.navigator && global.navigator.userActivation &&
        global.navigator.userActivation.hasBeenActive) speechHasGesture = true;
    if (!speechHasGesture) {
      try {
        if (global.sessionStorage.getItem('kanji_machigai_user_gesture') === '1') {
          speechHasGesture = true;
        }
      } catch (e) {}
    }
    if (!speechHasGesture) { speechPendingChar = char; return false; }
    return speakNow(char);
  }
  function setSpeechEnabled(on) {
    speechEnabled = !!on;
    try { global.localStorage.setItem(SPEECH_KEY, speechEnabled ? '1' : '0'); } catch (e) {}
    if (!speechEnabled) {
      speechPendingChar = null;
      cancelSpeechTracking();
      try { if (global.speechSynthesis) global.speechSynthesis.cancel(); } catch (e) {}
    }
    return speechEnabled;
  }
  /* 🔊トグルボタンに結び付ける。ON=色付き、OFF=グレー（本人の既定）。
   * 統合版ではモードがiframe内でも同じlocalStorageキーを読むため設定が共有される。 */
  function bindSpeechToggle(btn) {
    if (!btn) return;
    function refresh() {
      btn.classList.toggle('speechOff', !speechEnabled);
      btn.setAttribute('aria-pressed', speechEnabled ? 'true' : 'false');
      btn.title = speechEnabled ? '読み上げ ON（押すとOFF）' : '読み上げ OFF（押すとON）';
    }
    btn.addEventListener('click', function () {
      noteSpeechGesture();
      setSpeechEnabled(!speechEnabled);
      refresh();
    });
    refresh();
  }
  var speech = {
    isEnabled: function () { return speechEnabled; },
    setEnabled: setSpeechEnabled,
    speakKanji: speakKanji,
    readingText: readingText,
    bindToggle: bindSpeechToggle,
    afterSpeech: afterSpeech
  };

  /* ---------- 出題順（エンジン別ラウンドロビン） ----------
   * プール全体の単純シャッフルだと、件数の多いタイプ（横画突き抜け等）が
   * セッションの大半を占め、少ないタイプはほとんど出てこない。
   * エンジンごとにシャッフルし、エンジンの順番もシャッフルして
   * 1問ずつ順繰りに取ることで、間違いの種類をまんべんなく出題する。 */
  function shuffleList(a) {
    a = a.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function balancedOrder(pool) {
    var byEngine = {};
    (pool || []).forEach(function (r) {
      var k = r.engineId || '_';
      if (!byEngine[k]) byEngine[k] = [];
      byEngine[k].push(r);
    });
    var queues = shuffleList(Object.keys(byEngine)).map(function (k) {
      return shuffleList(byEngine[k]);
    });
    var out = [];
    var remaining = (pool || []).length;
    while (remaining > 0) {
      for (var i = 0; i < queues.length; i++) {
        if (queues[i].length) { out.push(queues[i].shift()); remaining--; }
      }
    }
    return out;
  }

  global.KanjiMistakeCore = {
    renderKanjiSVG: renderKanjiSVG,
    animateMorph: animateMorph,
    RecipeStore: RecipeStore,
    extractRecipes: extractRecipes,
    isPlayableTier: isPlayableTier,
    loadModeRecords: loadModeRecords,
    saveModeRecord: saveModeRecord,
    resetModeRecords: resetModeRecords,
    normalizedStrokes: normalizedStrokes,
    balancedOrder: balancedOrder,
    speech: speech,
    shuffleList: shuffleList,
    strokeOpacity: strokeOpacity,
    morphD: morphD,
    parsePath: parsePath,
    VERSION: '1.1.0'
  };
})(typeof window !== 'undefined' ? window : globalThis);
