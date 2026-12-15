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
    shuffleList: shuffleList,
    strokeOpacity: strokeOpacity,
    morphD: morphD,
    parsePath: parsePath,
    VERSION: '1.1.0'
  };
})(typeof window !== 'undefined' ? window : globalThis);
