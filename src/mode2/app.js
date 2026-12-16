/* かんじお医者さん（Phase 3 工程2）
 * KanjiMistakeCore を使い、誤字の間違っている部分を直接タッチ・ドラッグして
 * 正しい形に治療する。治療アクションは modeData.doctor.type で駆動:
 * drag_stretch / drag_slide / drag_angle / swap_parts（ドラッグ投影で morph 1→0、
 * 吸着閾値以内で離すとカチッと吸着）/ tap_add_dot / tap_remove_dot（タップ治療）。
 * 正しい画を触ったときはシェイクせず、その場で太く光らせて
 * 「その線はだいじょうぶだよ！」と出す（篠崎決定・位置がズレる演出は使わない）。
 * Tier1=まちがい治療 / Tier2=きれいにお化粧（隔離）/ にがてリベンジ。
 * 要検品（quality=review）レシピは児童向けには出題しない。
 */
(function () {
  'use strict';
  var Core = window.KanjiMistakeCore;
  var store = new Core.RecipeStore(window.__EMBEDDED_RECIPES__ || []);
  var SVG_NS = 'http://www.w3.org/2000/svg';

  var SESSION_LEN = 10; /* 最大問数。プールが少ないときは重複出題せず短くする */
  var sessionLen = sessionLen;
  var state = {
    grade: 0, mode: 'tier1', queue: [], qIndex: 0, recipe: null,
    morph: 1, solved: false, revealed: false, hintLevel: 0,
    wrongTouches: 0, attempts: 0, combo: 0, bestCombo: 0,
    firstTryCount: 0, results: [], handle: null, overlay: null,
    dragging: false, grabPt: null, grabMorph: 1, dragProgress: 0,
    glowIndex: -1, peek: false, autoTimer: null, anim: null
  };

  var $ = function (id) { return document.getElementById(id); };
  Core.speech.bindToggle($('speechBtn'));
  var dotsEl = $('dots'), comboEl = $('combo'), badgeEl = $('tierBadge'),
      cardEl = $('card'), boxEl = $('kanjiBox'), msgEl = $('message'),
      hintEl = $('hintText'), patientEl = $('patientLine'),
      gaugeFill = $('gaugeFill'), gaugePct = $('gaugePct'),
      nextBtn = $('nextBtn'), giveupBtn = $('giveupBtn'), hintBtn = $('hintBtn'),
      peekBtn = $('peekBtn'), stampEl = $('stamp'),
      poolInfoEl = $('poolInfo'), progressInfoEl = $('progressInfo');
  stampEl.style.pointerEvents = 'none';

  function doctor() {
    return (state.recipe && state.recipe.modeData && state.recipe.modeData.doctor) || null;
  }
  function targets() { return (state.recipe && state.recipe.targetStrokeIndices) || []; }
  function isTapAction() {
    var d = doctor();
    return d && (d.type === 'tap_add_dot' || d.type === 'tap_remove_dot');
  }
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------- 出題プール ---------- */
  function pool() {
    return store.recipes.filter(function (r) {
      if (r._qualityLevel === 'review') return false;
      if (!r.modeData || !r.modeData.doctor) return false;
      if (state.grade && r.grade !== state.grade) return false;
      if (state.mode === 'tier1') return r.tier === 'TIER_1_TYPO';
      if (state.mode === 'tier2') return r.tier === 'TIER_2_CALLIGRAPHY';
      return store.isWeak(r.id);
    });
  }
  function shuffle(a) {
    a = a.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function buildQueue() {
    var p = pool();
    sessionLen = Math.min(SESSION_LEN, p.length);
    return Core.balancedOrder(p).slice(0, sessionLen);
  }

  /* ---------- 表示 ---------- */
  function renderDots() {
    dotsEl.innerHTML = '';
    for (var i = 0; i < sessionLen; i++) {
      var d = document.createElement('div');
      d.className = 'dot' + (i < state.results.length
        ? (state.results[i] ? ' done' : ' missed')
        : i === state.qIndex ? ' now' : '');
      dotsEl.appendChild(d);
    }
  }
  function renderHeader() {
    comboEl.textContent = state.combo >= 2 ? '🔥 ' + state.combo + 'コンボ！' : '';
    var r = state.recipe;
    if (r) {
      var t2 = r.tier === 'TIER_2_CALLIGRAPHY';
      badgeEl.textContent = (r.grade ? r.grade + '年生・' : '') + (t2 ? 'きれいにお化粧' : 'まちがい治療');
      badgeEl.className = t2 ? 'tier2' : '';
      badgeEl.id = 'tierBadge';
    }
    var p = pool();
    poolInfoEl.textContent = '診察できる患者：' + p.length + '人' +
      (state.mode === 'weak' && !p.length ? '（にがてな漢字は まだ ないよ）' : '');
    var n = Object.keys(store.progress).length;
    progressInfoEl.textContent = n ? 'これまでに 治療した問題：' + n + '問' : '';
  }
  function renderGauge() {
    var pct = Math.round((1 - state.morph) * 100);
    gaugeFill.style.width = pct + '%';
    gaugePct.textContent = pct + '%';
  }
  function patientLine() {
    var d = doctor();
    if (!d) return '';
    if (state.solved) return '「ありがとう！ すっきりしたよ！」';
    if (state.recipe.engineId === 'E_RADICAL_ONE_STROKE_DIFF') {
      return '「部首の形が へんだよ…」';
    }
    switch (d.type) {
      case 'tap_add_dot': return '「なにか 足りない気がするよ…」';
      case 'tap_remove_dot': return '「よけいなものが ついてる気がするよ…」';
      case 'swap_parts': return '「左右が ぎゃくに なっちゃったよ…」';
      case 'drag_angle': return '「もっと きれいに なりたいな…」';
      default: return '「なんだか、線の場所が へんで苦しいよ…」';
    }
  }

  function svgEl(name, attrs) {
    var e = document.createElementNS(SVG_NS, name);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }

  /* ガイド矢印・ターゲット枠・お手本ゴースト・正しい画の光を重ねる */
  function renderOverlay() {
    if (!state.overlay || !state.recipe) return;
    var ov = state.overlay;
    while (ov.firstChild) ov.removeChild(ov.firstChild);
    var d = doctor();

    if (state.peek) {
      (state.recipe.baseStrokes || []).forEach(function (s) {
        ov.appendChild(svgEl('path', { d: s.d, fill: 'none', stroke: '#e53935',
          'stroke-width': 4.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
          opacity: 0.3, 'pointer-events': 'none' }));
      });
    }
    if (state.glowIndex >= 0) {
      var strokes = Core.normalizedStrokes(state.recipe);
      var st = strokes.filter(function (s) { return s.index === state.glowIndex; })[0];
      if (st) {
        ov.appendChild(svgEl('path', {
          d: Core.morphD(state.recipe, st, state.morph), fill: 'none',
          stroke: '#43a047', 'stroke-width': 7.5, 'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          opacity: 0.85 * Core.strokeOpacity(st, state.morph), 'pointer-events': 'none',
          style: 'filter: drop-shadow(0 0 4px #66bb6a)'
        }));
      }
    }
    var showGuide = d && !state.solved &&
      (state.dragging || state.hintLevel >= 3 || state.revealed);
    if (showGuide) {
      var cur = [
        d.handleEnd[0] + (d.handleStart[0] - d.handleEnd[0]) * state.morph,
        d.handleEnd[1] + (d.handleStart[1] - d.handleEnd[1]) * state.morph
      ];
      ov.appendChild(svgEl('circle', { cx: d.handleEnd[0], cy: d.handleEnd[1], r: 9,
        fill: 'none', stroke: '#00897b', 'stroke-width': 1.6,
        'stroke-dasharray': '3 2.4', opacity: 0.75, 'pointer-events': 'none' }));
      var dist = Math.hypot(d.handleEnd[0] - cur[0], d.handleEnd[1] - cur[1]);
      if (!isTapAction() && dist > 3) {
        var ang = Math.atan2(d.handleEnd[1] - cur[1], d.handleEnd[0] - cur[0]);
        var tip = [d.handleEnd[0] - Math.cos(ang) * 10, d.handleEnd[1] - Math.sin(ang) * 10];
        ov.appendChild(svgEl('line', { x1: cur[0], y1: cur[1], x2: tip[0], y2: tip[1],
          stroke: '#00897b', 'stroke-width': 2.2, opacity: 0.65,
          'stroke-linecap': 'round', 'pointer-events': 'none' }));
        var a1 = ang + 2.65, a2 = ang - 2.65;
        ov.appendChild(svgEl('path', {
          d: 'M' + tip[0] + ',' + tip[1] +
             'L' + (tip[0] + Math.cos(a1) * 6) + ',' + (tip[1] + Math.sin(a1) * 6) +
             'L' + (tip[0] + Math.cos(a2) * 6) + ',' + (tip[1] + Math.sin(a2) * 6) + 'Z',
          fill: '#00897b', opacity: 0.65, 'pointer-events': 'none' }));
      }
      ov.appendChild(svgEl('circle', { cx: cur[0], cy: cur[1], r: 6,
        fill: '#ffffff', stroke: '#00897b', 'stroke-width': 2.4,
        opacity: 0.95, 'pointer-events': 'none' }));
    }
  }

  function drawOpts() {
    var hl = [];
    if (!state.solved && (state.hintLevel >= 2 || state.revealed)) hl = targets();
    if (state.solved) hl = targets();
    return {
      size: 480, showGrid: true, interactiveStrokes: true, missingDotHitArea: true,
      highlightIndices: hl,
      highlightColor: state.solved ? '#43a047' : '#e53935'
    };
  }
  function draw() {
    if (!state.recipe) return;
    if (!state.handle) {
      state.handle = Core.renderKanjiSVG(boxEl, state.recipe, state.morph, drawOpts());
      state.overlay = svgEl('g', { 'pointer-events': 'none' });
      state.handle.svg.appendChild(state.overlay);
    } else {
      state.handle.update(state.morph, drawOpts());
    }
    boxEl.className = (!state.solved && state.hintLevel >= 2) ? 'pulse' : '';
    renderOverlay();
    renderGauge();
  }

  /* ---------- 出題 ---------- */
  function startSession() {
    (state.autoTimer && state.autoTimer.cancel ? state.autoTimer.cancel() : clearTimeout(state.autoTimer));
    if (state.anim) state.anim.cancel();
    state.queue = buildQueue();
    state.qIndex = 0; state.combo = 0; state.bestCombo = 0;
    state.firstTryCount = 0; state.results = [];
    $('resultOverlay').className = '';
    if (!state.queue.length) {
      state.recipe = null; state.handle = null; state.overlay = null;
      boxEl.innerHTML = '';
      patientEl.textContent = '';
      msgEl.textContent = state.mode === 'weak'
        ? 'にがてな漢字は まだ ないよ。「まちがい治療」で あそんでみよう！'
        : 'この条件の患者が いないよ。学年やモードを かえてみてね。';
      hintEl.textContent = '';
      nextBtn.disabled = true; giveupBtn.disabled = true;
      hintBtn.disabled = true; peekBtn.disabled = true;
      renderDots(); renderHeader(); renderGauge();
      return;
    }
    nextQuestion();
  }
  function nextQuestion() {
    (state.autoTimer && state.autoTimer.cancel ? state.autoTimer.cancel() : clearTimeout(state.autoTimer));
    if (state.anim) state.anim.cancel();
    state.recipe = state.queue[state.qIndex];
    state.morph = 1; state.solved = false; state.revealed = false;
    state.hintLevel = 0; state.wrongTouches = 0; state.attempts = 0;
    state.dragging = false; state.glowIndex = -1; state.peek = false; state.peeked = false;
    state.handle = null; state.overlay = null;
    cardEl.className = '';
    stampEl.className = '';
    cardEl.querySelectorAll('.particle').forEach(function (p) { p.remove(); });
    msgEl.textContent = '';
    patientEl.textContent = patientLine();
    hintEl.textContent = 'へんな所を さわって、引っぱったり タップしたりしてね。';
    nextBtn.disabled = true; giveupBtn.disabled = false;
    giveupBtn.textContent = 'ギブアップ';
    hintBtn.disabled = false; peekBtn.disabled = false;
    draw();
    renderDots(); renderHeader();
    Core.speech.speakKanji(state.recipe.char);
  }

  /* ---------- ヒント（段階） ---------- */
  function showHint(level) {
    var st = (state.recipe.modeData && state.recipe.modeData.strokeTap) || {};
    if (level === 1) {
      hintEl.innerHTML = '<b>「' + escapeHtml(st.partPositionHint || '部分') +
        '」</b>を よく見てみよう。';
    } else if (level === 2) {
      hintEl.innerHTML = '<b>「' + escapeHtml(st.categoryHint || '画の形') +
        '」</b>に 注目！赤く 光っている所だよ。';
    } else {
      var d = doctor();
      var isBar = state.recipe.engineId === 'E_HBAR_COUNT' || state.recipe.engineId === 'E_VBAR_COUNT';
      var how = !d ? '' : d.type === 'tap_add_dot'
        ? (isBar ? '足りない所を タップして 画を 書き足そう。' : '足りない所を タップして 点を打とう。')
        : d.type === 'tap_remove_dot'
        ? (isBar ? 'よけいな画を タップして 消そう。' : 'よけいな点を タップして 消そう。')
        : d.type === 'swap_parts' ? 'へんとつくりを 横へ スワイプして 入れ替えよう。'
        : '丸いハンドルを 矢印の向きへ 引っぱろう。';
      hintEl.innerHTML = how;
    }
    draw();
  }
  hintBtn.addEventListener('click', function () {
    if (!state.recipe || state.solved) return;
    state.hintLevel = Math.min(3, state.hintLevel + 1);
    showHint(state.hintLevel);
  });
  peekBtn.addEventListener('click', function () {
    if (!state.recipe || state.solved || state.peek) return;
    state.peek = true; state.peeked = true;
    draw();
    setTimeout(function () { state.peek = false; draw(); }, 800);
  });

  /* ---------- 治療完了 ---------- */
  function heal(auto) {
    if (state.solved) return;
    state.solved = true;
    state.dragging = false;
    giveupBtn.disabled = true; hintBtn.disabled = true; peekBtn.disabled = true;
    var firstTry = !auto && state.hintLevel === 0 && state.wrongTouches === 0 &&
      state.attempts === 0 && !state.revealed && !state.peeked;
    if (firstTry) { state.combo++; state.firstTryCount++; }
    else state.combo = 0;
    state.bestCombo = Math.max(state.bestCombo, state.combo);
    state.results.push(firstTry);
    store.recordResult(state.recipe.id, { correct: !auto, firstTry: firstTry });
    cardEl.className = 'correct';
    patientEl.textContent = patientLine();
    msgEl.textContent = (firstTry ? 'かんち！ ' : 'なおったね！ ') +
      (state.recipe.shortExplanation || '');
    hintEl.textContent = '「' + state.recipe.char + '」の 正しい形に なおったよ。';
    var from = state.morph;
    state.anim = Core.animateMorph(from, 0, 420, function (ratio) {
      state.morph = ratio;
      draw();
    }, function () {
      state.morph = 0;
      draw();
      stampEl.className = 'show';
      spawnParticles();
      nextBtn.disabled = false;
      nextBtn.focus();
      if ($('autoNext').checked) state.autoTimer = Core.speech.afterSpeech(1600, advance);
    });
    renderDots(); renderHeader();
  }
  function spawnParticles() {
    for (var i = 0; i < 8; i++) {
      var p = document.createElement('div');
      p.className = 'particle';
      p.textContent = '✨';
      p.style.left = (60 + Math.random() * 380) + 'px';
      p.style.top = (50 + Math.random() * 380) + 'px';
      cardEl.appendChild(p);
      (function (el) { setTimeout(function () { el.remove(); }, 750); })(p);
    }
  }

  /* ---------- ポインター操作 ---------- */
  function toSvgPt(ev) {
    var rect = state.handle.svg.getBoundingClientRect();
    return [
      (ev.clientX - rect.left) / rect.width * 109,
      (ev.clientY - rect.top) / rect.height * 109
    ];
  }
  function touchedIndex(ev) {
    var t = ev.target;
    if (t && t.dataset && t.dataset.index !== undefined) return parseInt(t.dataset.index, 10);
    return -1;
  }
  function nearHandle(pt) {
    var d = doctor();
    if (!d) return false;
    var cur = [
      d.handleEnd[0] + (d.handleStart[0] - d.handleEnd[0]) * state.morph,
      d.handleEnd[1] + (d.handleStart[1] - d.handleEnd[1]) * state.morph
    ];
    return Math.hypot(pt[0] - cur[0], pt[1] - cur[1]) <= 16;
  }
  function onWrongTouch(index) {
    state.wrongTouches++;
    state.glowIndex = index;
    msgEl.textContent = 'その線はだいじょうぶだよ！';
    draw();
    setTimeout(function () {
      if (state.glowIndex === index) { state.glowIndex = -1; draw(); }
    }, 750);
    if (state.wrongTouches === 1 && state.hintLevel < 1) {
      state.hintLevel = 1; showHint(1);
    } else if (state.wrongTouches === 2 && state.hintLevel < 2) {
      state.hintLevel = 2; showHint(2);
    } else if (state.wrongTouches >= 3 && state.hintLevel < 3) {
      state.hintLevel = 3; showHint(3);
    }
  }

  boxEl.addEventListener('pointerdown', function (ev) {
    if (!state.recipe || state.solved || !state.handle) return;
    ev.preventDefault();
    var pt = toSvgPt(ev);
    var idx = touchedIndex(ev);
    var isTarget = idx >= 0 && targets().indexOf(idx) >= 0;
    if (isTapAction()) {
      if (isTarget || nearHandle(pt)) { heal(false); }
      else if (idx >= 0) onWrongTouch(idx);
      return;
    }
    if (isTarget || nearHandle(pt)) {
      state.dragging = true;
      state.grabPt = pt;
      state.grabMorph = state.morph;
      state.dragProgress = 0;
      try { boxEl.setPointerCapture(ev.pointerId); } catch (e) {}
      msgEl.textContent = doctor().type === 'swap_parts'
        ? 'そのまま 横へ スワイプ！' : 'そのまま 引っぱって！';
      draw();
    } else if (idx >= 0) {
      onWrongTouch(idx);
    }
  });
  boxEl.addEventListener('pointermove', function (ev) {
    if (!state.dragging || state.solved) return;
    ev.preventDefault();
    var d = doctor();
    var pt = toSvgPt(ev);
    var vx = d.handleEnd[0] - d.handleStart[0];
    var vy = d.handleEnd[1] - d.handleStart[1];
    var len2 = vx * vx + vy * vy || 1;
    var progress = ((pt[0] - state.grabPt[0]) * vx +
                    (pt[1] - state.grabPt[1]) * vy) / len2;
    state.dragProgress = progress;
    state.morph = clamp(state.grabMorph - progress, 0, 1);
    draw();
  });
  function endDrag(ev) {
    if (!state.dragging) return;
    state.dragging = false;
    var d = doctor();
    var snap = d.snapThreshold || 0.12;
    if (state.morph <= snap) { heal(false); return; }
    if (state.dragProgress >= 0.25) {
      state.attempts++;
      msgEl.textContent = 'おしい！もうちょっと 引っぱってみよう。';
    }
    var from = state.morph;
    state.anim = Core.animateMorph(from, 1, 300, function (ratio) {
      state.morph = ratio;
      draw();
    }, function () { state.morph = 1; draw(); });
  }
  boxEl.addEventListener('pointerup', endDrag);
  boxEl.addEventListener('pointercancel', endDrag);

  giveupBtn.addEventListener('click', function () {
    if (!state.recipe || state.solved) return;
    if (!state.revealed) {
      state.revealed = true;
      state.hintLevel = 3;
      showHint(3);
      giveupBtn.textContent = 'なおしてあげる';
      msgEl.textContent = 'ガイドを見ながら 治療してみよう。';
    } else {
      heal(true);
    }
  });
  nextBtn.addEventListener('click', advance);
  function advance() {
    (state.autoTimer && state.autoTimer.cancel ? state.autoTimer.cancel() : clearTimeout(state.autoTimer));
    state.qIndex++;
    if (state.qIndex >= state.queue.length) { showResult(); return; }
    nextQuestion();
  }
  function showResult() {
    Core.saveModeRecord('mode2', {
      rate: sessionLen ? state.firstTryCount / sessionLen : 0,
      label: '一発かんち ' + state.firstTryCount + '/' + sessionLen + '人',
      combo: state.bestCombo
    });
    renderDots(); renderHeader();
    $('resultText').innerHTML =
      sessionLen + '人中 <b>' + state.firstTryCount + '人</b> 一発で かんち！<br>' +
      (state.bestCombo >= 2 ? '最高 ' + state.bestCombo + 'コンボ！<br>' : '') +
      (state.firstTryCount === sessionLen ? 'パーフェクト！名医だね！'
        : state.mode === 'weak' ? 'リベンジ できたね！'
        : 'にがてな漢字は「にがてリベンジ」で 復習できるよ。');
    $('resultOverlay').className = 'show';
  }
  $('againBtn').addEventListener('click', startSession);
  var resetArmed = false, resetArmTimer = null;
  $('resetBtn').addEventListener('click', function () {
    /* 誤タップ対策: 1回目は確認表示、もう一度押して初めて消去する */
    if (!resetArmed) {
      resetArmed = true;
      $('resetBtn').textContent = 'ほんとうに消す？もう一度押してね';
      clearTimeout(resetArmTimer);
      resetArmTimer = setTimeout(function () {
        resetArmed = false;
        $('resetBtn').textContent = 'きろくリセット';
      }, 4000);
      return;
    }
    resetArmed = false;
    clearTimeout(resetArmTimer);
    $('resetBtn').textContent = 'きろくリセット';
    store.resetProgress();
    startSession();
  });

  /* ---------- 学年・モード切替 ---------- */
  var gradeRow = $('gradeRow');
  [0, 1, 2, 3, 4, 5, 6].forEach(function (g) {
    var b = document.createElement('button');
    b.textContent = g === 0 ? '全部' : g + '年';
    b.dataset.grade = g;
    if (g === 0) b.className = 'on';
    b.addEventListener('click', function () {
      state.grade = g;
      gradeRow.querySelectorAll('button').forEach(function (x) {
        x.className = Number(x.dataset.grade) === g ? 'on' : '';
      });
      startSession();
    });
    gradeRow.appendChild(b);
  });
  $('modeRow').querySelectorAll('button').forEach(function (b) {
    b.addEventListener('click', function () {
      state.mode = b.dataset.mode;
      $('modeRow').querySelectorAll('button').forEach(function (x) {
        x.className = x === b ? 'on' : '';
      });
      startSession();
    });
  });

  /* 外部レシピJSON読み込み（ファイル選択／ドラッグ＆ドロップ） */
  var fileInput = $('fileInput');
  $('loadBtn').addEventListener('click', function () { fileInput.click(); });
  function loadFiles(files) {
    var jobs = Array.prototype.map.call(files, function (f) {
      return store.loadFile(f).catch(function () { return 0; });
    });
    Promise.all(jobs).then(function (counts) {
      var added = counts.reduce(function (a, b) { return a + b; }, 0);
      msgEl.textContent = added
        ? 'レシピを ' + added + '問 読み込んだよ！'
        : '読み込めるレシピが なかったよ。';
      startSession();
    });
  }
  fileInput.addEventListener('change', function () {
    if (fileInput.files.length) loadFiles(fileInput.files);
    fileInput.value = '';
  });
  var dragDepth = 0;
  window.addEventListener('dragenter', function (e) {
    e.preventDefault(); dragDepth++; $('dropHint').className = 'show';
  });
  window.addEventListener('dragleave', function (e) {
    e.preventDefault(); if (--dragDepth <= 0) { dragDepth = 0; $('dropHint').className = ''; }
  });
  window.addEventListener('dragover', function (e) { e.preventDefault(); });
  window.addEventListener('drop', function (e) {
    e.preventDefault(); dragDepth = 0; $('dropHint').className = '';
    if (e.dataTransfer.files.length) loadFiles(e.dataTransfer.files);
  });

  /* 検証用フック（headless Chromium 操作検証で使う） */
  window.__mode2 = { store: store, state: state, startSession: startSession,
                     pool: pool, nextQuestion: nextQuestion, heal: heal };

  startSession();
})();
