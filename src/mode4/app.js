/* 16マス・ニセモノ探し（Phase 3 工程4）
 * KanjiMistakeCore を使い、同じ漢字が並んだグリッド（正字 morph=0）の中から
 * ニセモノ（誤字 morph=1）をタップして見つけるスピード観察ゲーム。
 * グリッド 3x3 / 4x4 / 5x5（ニセモノ1つ）/ スペシャル4x4（ニセモノ3つ）、
 * プレイ形式 60秒タイムアタック（お手つき-2秒・連続正解コンボ）/
 * 10問クリアRTA（タイム＋正確率）。
 *
 * タイマーの公平性: タイマーは「探している間（phase=playing）」だけ進む。
 * 正解後の比較・解説オーバーレイ表示中とリザルト表示中は止まるので、
 * 発見時間・残り時間・RTAタイムはすべて探索時間だけで測れる。
 * ミス時はシェイク等の位置がズレる演出を使わず、その場で光らせて
 * 「お手つき」を伝える（篠崎決定）。登場フェード＋順次遅延も使わない。
 * Tier1=まちがい漢字 / Tier2=そっくり書写コース（隔離）。
 * 要検品（quality=review）レシピは児童向けには出題しない。
 */
(function () {
  'use strict';
  var Core = window.KanjiMistakeCore;
  var store = new Core.RecipeStore(window.__EMBEDDED_RECIPES__ || []);
  var BEST_KEY = 'kanji_machigai_mode4_best_v1';
  var ATTACK_MS = 60000, RTA_QUESTIONS = 10, MISS_PENALTY_MS = 2000;
  var sessionQuestions = RTA_QUESTIONS; /* プールが少ないときは重複出題せず短くする */
  var HINT_UNLOCK_MS = 10000, AUTO_NEXT_MS = 1200;
  var GRID_BASE_POINTS = { '3': 60, '4': 100, '5': 140, 'special': 200 };
  var GRID_RANK_FACTOR = { '3': 0.8, '4': 1, '5': 1.25, 'special': 1.4 };

  var state = {
    grade: 0, mode: 'tier1', grid: '4', format: 'attack', pace: 'auto',
    phase: 'idle', queue: [], lastRecipeId: null, recipe: null,
    fakeIndices: [], found: {}, missedCells: {},
    questionMs: 0, sessionPlayMs: 0, remainingMs: ATTACK_MS,
    qMisses: 0, qHintStage: 0, qTaps: 0,
    combo: 0, bestCombo: 0, score: 0,
    correctTaps: 0, totalTaps: 0, hintUses: 0,
    history: [], autoTimer: null, lastTick: null, newRecord: false
  };

  var $ = function (id) { return document.getElementById(id); };
  Core.speech.bindToggle($('speechBtn'));
  var gridEl = $('grid'), msgEl = $('message'), timerEl = $('timer'),
      scoreEl = $('scoreBox'), badgeEl = $('tierBadge'),
      qTextEl = $('qText'), qProgressEl = $('qProgress'),
      hintBtn = $('hintBtn'), hintEl = $('hintText'),
      statsEl = $('statsLine'), poolInfoEl = $('poolInfo'),
      bestInfoEl = $('bestInfo'), progressInfoEl = $('progressInfo');

  function gridSize() { return state.grid === 'special' ? 4 : Number(state.grid); }
  function fakeCount() { return state.grid === 'special' ? 3 : 1; }
  function solvedCount() {
    return state.history.filter(function (h) { return h.solved; }).length;
  }
  function accuracy() {
    return state.totalTaps ? Math.round(state.correctTaps / state.totalTaps * 100) : 100;
  }
  function fmtSec(ms) { return (ms / 1000).toFixed(1) + '秒'; }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtClock(ms) {
    var s = ms / 1000, m = Math.floor(s / 60);
    return m + ':' + (s - m * 60).toFixed(1).padStart(4, '0');
  }

  /* ---------- 出題プール ---------- */
  var poolCache = { key: null, list: null };
  function pool() {
    var key = [state.grade, state.mode, store.recipes.length].join('|');
    if (poolCache.key === key) return poolCache.list;
    var list = store.recipes.filter(function (r) {
      if (r._qualityLevel === 'review') return false;
      if (state.grade && r.grade !== state.grade) return false;
      if (state.mode === 'tier1') return r.tier === 'TIER_1_TYPO';
      return r.tier === 'TIER_2_CALLIGRAPHY';
    });
    poolCache = { key: key, list: list };
    return list;
  }
  function shuffle(a) {
    a = a.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function refillQueue() {
    var p = Core.balancedOrder(pool());
    if (p.length > 1 && p[0].id === state.lastRecipeId) {
      var t = p[0]; p[0] = p[1]; p[1] = t;
    }
    state.queue = p;
  }

  /* ---------- ベスト記録（localStorage匿名保存） ---------- */
  function loadBest() {
    try {
      var parsed = JSON.parse(localStorage.getItem(BEST_KEY) || '{}');
      return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
    } catch (e) { return {}; }
  }
  function bestKey() {
    return [state.format, state.grid, state.mode, state.grade].join('|');
  }
  function saveBest(entry) {
    var all = loadBest(), key = bestKey(), prev = all[key], isNew = false;
    if (state.format === 'attack') {
      if (!prev || entry.questions > prev.questions ||
          (entry.questions === prev.questions && entry.score > prev.score)) {
        all[key] = entry; isNew = true;
      }
    } else if (entry.completed) {
      if (!prev || entry.timeMs < prev.timeMs) { all[key] = entry; isNew = true; }
    }
    if (isNew) {
      try { localStorage.setItem(BEST_KEY, JSON.stringify(all)); } catch (e) {}
    }
    return isNew;
  }
  function renderBest() {
    var b = loadBest()[bestKey()];
    var label = (state.format === 'attack' ? '60秒' : 'RTA') + '・' +
      (state.grid === 'special' ? '3つ探し' : state.grid + '×' + state.grid) + '・' +
      (state.mode === 'tier2' ? '書写' : 'まちがい') +
      (state.grade ? '・' + state.grade + '年' : '・全部');
    bestInfoEl.textContent = b
      ? 'ベスト（' + label + '）：' + (state.format === 'attack'
          ? b.questions + '問・' + b.score + '点'
          : fmtSec(b.timeMs) + '・正確率' + b.accuracy + '%')
      : 'ベスト（' + label + '）：まだ ないよ';
  }

  /* ---------- 表示 ---------- */
  function renderHeader() {
    var t2 = state.mode === 'tier2';
    badgeEl.textContent = t2 ? 'そっくり書写コース' : 'まちがい漢字';
    badgeEl.className = t2 ? 'tier2' : '';
    badgeEl.id = 'tierBadge';
    scoreEl.textContent = 'スコア ' + state.score +
      (state.combo >= 2 ? '　🔥' + state.combo + 'コンボ！' : '');
    if (state.phase === 'empty') {
      timerEl.textContent = '--.-';
      timerEl.className = '';
    } else if (state.format === 'attack') {
      timerEl.textContent = (Math.max(0, state.remainingMs) / 1000).toFixed(1);
      timerEl.className = state.remainingMs <= 10000 && state.phase === 'playing' ? 'low' : '';
    } else {
      timerEl.textContent = fmtClock(state.sessionPlayMs);
      timerEl.className = '';
    }
    var p = pool();
    poolInfoEl.textContent = '出題できる問題：' + p.length + '問' +
      (state.grade ? '（' + state.grade + '年生）' : '（全部の学年）');
    var n = Object.keys(store.progress).length;
    progressInfoEl.textContent = n ? 'これまでに 探した問題：' + n + '問' : '';
    renderBest();
  }
  function renderStats() {
    statsEl.innerHTML =
      solvedCount() + '問クリア　正確率 ' + accuracy() + '%<br>' +
      '最高 ' + state.bestCombo + 'コンボ　ヒント ' + state.hintUses + '回';
  }
  function renderQuestionLine() {
    if (!state.recipe) { qTextEl.textContent = 'ニセモノを さがそう！'; qProgressEl.textContent = ''; return; }
    qTextEl.textContent = fakeCount() > 1
      ? '「' + state.recipe.char + '」の ニセモノが3つ！全部さがそう！'
      : '「' + state.recipe.char + '」の ニセモノを さがそう！';
    var remain = fakeCount() - Object.keys(state.found).length;
    qProgressEl.textContent =
      (state.format === 'rta'
        ? Math.min(solvedCount() + 1, sessionQuestions) + '/' + sessionQuestions + '問目'
        : solvedCount() + '問クリア中') +
      (fakeCount() > 1 && state.phase === 'playing' ? '　あと' + remain + 'つ' : '');
  }
  function renderHintButton() {
    if (state.phase !== 'playing') {
      hintBtn.disabled = true;
      hintBtn.textContent = '💡 エリアヒント';
      return;
    }
    if (state.qHintStage >= 2) {
      hintBtn.disabled = true;
      hintBtn.textContent = '💡 ヒントは ここまで';
    } else if (state.qHintStage === 1) {
      hintBtn.disabled = false;
      hintBtn.textContent = '💡 もっとヒント（部分）';
    } else if (state.questionMs >= HINT_UNLOCK_MS) {
      hintBtn.disabled = false;
      hintBtn.textContent = '💡 エリアヒント！';
    } else {
      hintBtn.disabled = true;
      hintBtn.textContent = '💡 エリアヒント（あと' +
        Math.ceil((HINT_UNLOCK_MS - state.questionMs) / 1000) + '秒）';
    }
  }
  function renderAll() {
    renderHeader(); renderStats(); renderQuestionLine(); renderHintButton();
  }

  /* ---------- グリッド描画 ---------- */
  function renderGrid() {
    var n = gridSize(), total = n * n;
    gridEl.className = 'g' + n;
    gridEl.innerHTML = '';
    for (var i = 0; i < total; i++) {
      (function (index) {
        var cell = document.createElement('button');
        cell.className = 'cell';
        cell.dataset.index = index;
        cell.setAttribute('aria-label', (index + 1) + '番のマス');
        var inner = document.createElement('span');
        inner.className = 'inner';
        cell.appendChild(inner);
        var badge = document.createElement('span');
        badge.className = 'badge';
        cell.appendChild(badge);
        Core.renderKanjiSVG(inner, state.recipe,
          state.fakeIndices.indexOf(index) >= 0 ? 1 : 0,
          { showGrid: false, strokeWidth: 4.6 });
        cell.addEventListener('pointerdown', function (ev) {
          ev.preventDefault();
          tapCell(index);
        });
        gridEl.appendChild(cell);
      })(i);
    }
  }
  function cellEl(index) { return gridEl.children[index]; }

  /* ---------- セッション ---------- */
  function startSession() {
    (state.autoTimer && state.autoTimer.cancel ? state.autoTimer.cancel() : clearTimeout(state.autoTimer));
    state.queue = []; state.lastRecipeId = null; state.recipe = null;
    state.combo = 0; state.bestCombo = 0; state.score = 0;
    state.correctTaps = 0; state.totalTaps = 0; state.hintUses = 0;
    state.history = []; state.sessionPlayMs = 0;
    state.remainingMs = ATTACK_MS; state.newRecord = false;
    $('resultOverlay').className = '';
    $('compareOverlay').className = '';
    sessionQuestions = Math.min(RTA_QUESTIONS, pool().length);
    if (!pool().length) {
      state.phase = 'empty';
      gridEl.innerHTML = '';
      msgEl.textContent = 'この条件の漢字が いないよ。学年やコースを かえてみてね。';
      hintEl.textContent = '';
      renderAll();
      return;
    }
    nextQuestion();
  }
  function nextQuestion() {
    (state.autoTimer && state.autoTimer.cancel ? state.autoTimer.cancel() : clearTimeout(state.autoTimer));
    $('compareOverlay').className = '';
    if (!state.queue.length) refillQueue();
    state.recipe = state.queue.shift();
    state.lastRecipeId = state.recipe.id;
    var total = gridSize() * gridSize(), picks = {};
    while (Object.keys(picks).length < fakeCount()) {
      picks[Math.floor(Math.random() * total)] = true;
    }
    state.fakeIndices = Object.keys(picks).map(Number);
    state.found = {}; state.missedCells = {};
    state.questionMs = 0; state.qMisses = 0; state.qHintStage = 0; state.qTaps = 0;
    state.phase = 'playing';
    msgEl.textContent = '';
    hintEl.textContent = 'ニセモノだと 思うマスを タップしてね。';
    renderGrid();
    renderAll();
    Core.speech.speakKanji(state.recipe.char);
  }

  /* ---------- タップ判定 ---------- */
  var MISS_MESSAGES = [
    'お手つき！そのマスは 正しい字だよ。',
    'おしい！そのマスは 正しい字。ニセモノは まだ いるよ。',
    'そのマスは だいじょうぶ。よく見て もう一度！'
  ];
  function tapCell(index) {
    if (state.phase !== 'playing' || !state.recipe) return;
    if (state.found[index] || state.missedCells[index]) return;
    state.totalTaps++; state.qTaps++;
    var cell = cellEl(index);
    if (state.fakeIndices.indexOf(index) >= 0) {
      state.correctTaps++;
      state.found[index] = true;
      cell.className = 'cell found pop';
      cell.querySelector('.badge').textContent = '★';
      var remain = fakeCount() - Object.keys(state.found).length;
      if (remain > 0) {
        msgEl.textContent = 'みつけた！あと' + remain + 'つ かくれているよ！';
        renderAll();
      } else {
        solveQuestion();
      }
      return;
    }
    /* お手つき（正字マス）: その場で光らせる。シェイクはしない */
    state.qMisses++;
    state.combo = 0;
    state.missedCells[index] = true;
    cell.className = 'cell missed glowMiss';
    cell.querySelector('.badge').textContent = '○';
    msgEl.textContent = MISS_MESSAGES[Math.min(state.qMisses - 1, MISS_MESSAGES.length - 1)] +
      (state.format === 'attack' ? '（-2秒）' : '');
    if (state.format === 'attack') {
      state.remainingMs -= MISS_PENALTY_MS;
      if (state.remainingMs <= 0) {
        state.remainingMs = 0;
        renderAll();
        finishSession('timeout');
        return;
      }
    }
    renderAll();
  }

  function solveQuestion() {
    state.phase = 'compare';
    var findMs = state.questionMs;
    if (state.qMisses === 0) state.combo++;
    state.bestCombo = Math.max(state.bestCombo, state.combo);
    var points = Math.max(10,
      GRID_BASE_POINTS[state.grid] +
      Math.max(0, 30 - 3 * Math.floor(findMs / 1000)) +
      10 * Math.max(0, state.combo - 1) -
      20 * state.qHintStage - 10 * state.qMisses);
    state.score += points;
    state.history.push({
      recipe: state.recipe, solved: true, findMs: findMs,
      misses: state.qMisses, hintStage: state.qHintStage, points: points
    });
    store.recordResult(state.recipe.id, {
      correct: true,
      firstTry: state.qMisses === 0 && state.qHintStage === 0
    });
    msgEl.textContent = '';
    showCompare(findMs, points);
    renderAll();
    if (state.pace === 'auto') {
      state.autoTimer = Core.speech.afterSpeech(AUTO_NEXT_MS, advance);
    }
  }
  function showCompare(findMs, points) {
    var r = state.recipe;
    $('compareTitle').textContent = fakeCount() > 1 ? '3つ全部 みつけた！' : 'みつけた！';
    $('compareMeta').textContent = '発見 ' + fmtSec(findMs) + '　+' + points + '点' +
      (state.combo >= 2 ? '　🔥' + state.combo + 'コンボ！' : '');
    var opts = { showGrid: true, highlightIndices: r.targetStrokeIndices || [],
                 highlightColor: '#e53935' };
    Core.renderKanjiSVG($('compareGood'), r, 0, opts);
    Core.renderKanjiSVG($('compareBad'), r, 1, opts);
    $('compareText').textContent =
      (r.shortExplanation || '赤い画の形が ちがうよ。') +
      (fakeCount() > 1 ? '（3つとも 同じニセモノだったよ）' : '');
    $('compareNextBtn').textContent = state.pace === 'auto' ? 'つぎへ ▶（じどうで進むよ）' : 'つぎへ ▶';
    $('compareOverlay').className = 'show';
  }
  function advance() {
    (state.autoTimer && state.autoTimer.cancel ? state.autoTimer.cancel() : clearTimeout(state.autoTimer));
    if (state.phase !== 'compare') return;
    $('compareOverlay').className = '';
    if (state.format === 'rta' && solvedCount() >= sessionQuestions) {
      finishSession('clear');
    } else if (state.format === 'attack' && solvedCount() >= pool().length) {
      finishSession('clear'); /* プールを出し切ったら重複出題せず終了 */
    } else if (state.format === 'attack' && state.remainingMs <= 0) {
      finishSession('timeout');
    } else {
      nextQuestion();
    }
  }
  $('compareNextBtn').addEventListener('click', advance);

  /* ---------- ヒント（10秒でエリア解放→部分ヒント） ---------- */
  function quadrantOf(index) {
    var n = gridSize(), row = Math.floor(index / n), col = index % n;
    return (row * 2 < n ? 't' : 'b') + (col * 2 < n ? 'l' : 'r');
  }
  hintBtn.addEventListener('click', function () {
    if (state.phase !== 'playing' || !state.recipe) return;
    if (state.qHintStage === 0) {
      if (state.questionMs < HINT_UNLOCK_MS) return;
      state.qHintStage = 1; state.hintUses++;
      var areas = {};
      state.fakeIndices.forEach(function (i) {
        if (!state.found[i]) areas[quadrantOf(i)] = true;
      });
      var n = gridSize();
      for (var i = 0; i < n * n; i++) {
        if (areas[quadrantOf(i)] && !state.found[i] && !state.missedCells[i]) {
          cellEl(i).classList.add('areaHint');
        }
      }
      hintEl.innerHTML = '光っている<b>エリア</b>の どこかに ' +
        (fakeCount() > 1 ? '残りのニセモノが' : 'ニセモノが') + ' いるよ！';
    } else if (state.qHintStage === 1) {
      state.qHintStage = 2; state.hintUses++;
      var st = (state.recipe.modeData && state.recipe.modeData.strokeTap) || {};
      hintEl.innerHTML = '<b>「' + escapeHtml(st.partPositionHint || '部分') +
        '」</b>を よく見て。<b>「' + escapeHtml(st.categoryHint || '画の形') + '」</b>に 注目！';
    }
    renderAll();
  });

  /* ---------- タイマー（探している間だけ進む） ---------- */
  function tick(ts) {
    if (state.lastTick === null) state.lastTick = ts;
    var dt = Math.min(ts - state.lastTick, 250);
    state.lastTick = ts;
    if (state.phase === 'playing') {
      state.questionMs += dt;
      state.sessionPlayMs += dt;
      if (state.format === 'attack') {
        state.remainingMs -= dt;
        if (state.remainingMs <= 0) {
          state.remainingMs = 0;
          renderAll();
          finishSession('timeout');
        }
      }
      renderHeader();
      renderHintButton();
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  /* ---------- リザルト「今回のニセモノ図鑑」 ---------- */
  function rankOf() {
    var factor = GRID_RANK_FACTOR[state.grid];
    if (state.format === 'attack') {
      var eff = solvedCount() * factor;
      /* 2026-12-15 シミュレーションで調整: 旧S=16は発見中央値3.5秒級でないと
       * ほぼ到達不能だった（4×4で16問=平均3.75秒/問）。S=13（平均約4.6秒/問）
       * を上限に段階を詰めた。RTA側は平均7秒/問でSとなり妥当なため据え置き。 */
      return eff >= 13 ? 'S' : eff >= 10 ? 'A' : eff >= 8 ? 'B' : eff >= 5 ? 'C' : 'D';
    }
    if (solvedCount() < sessionQuestions) return '-';
    var sec = state.sessionPlayMs / 1000 / factor;
    return sec <= 70 ? 'S' : sec <= 100 ? 'A' : sec <= 140 ? 'B' : sec <= 200 ? 'C' : 'D';
  }
  function finishSession(reason) {
    if (state.phase === 'result' || state.phase === 'empty') return;
    (state.autoTimer && state.autoTimer.cancel ? state.autoTimer.cancel() : clearTimeout(state.autoTimer));
    $('compareOverlay').className = '';
    /* 未発見のまま終わった問題も図鑑に載せる（手動終了は未着手なら除く） */
    if (state.phase === 'playing' && state.recipe &&
        (reason === 'timeout' || state.qTaps > 0 || state.qHintStage > 0)) {
      state.history.push({
        recipe: state.recipe, solved: false, findMs: state.questionMs,
        misses: state.qMisses, hintStage: state.qHintStage, points: 0
      });
      store.recordResult(state.recipe.id, { correct: false, firstTry: false });
    }
    state.phase = 'result';
    var solved = state.history.filter(function (h) { return h.solved; });
    var avgMs = solved.length
      ? solved.reduce(function (a, h) { return a + h.findMs; }, 0) / solved.length : 0;
    Core.saveModeRecord('mode4', {
      rate: accuracy() / 100,
      label: 'スコア ' + state.score + '点・正確率 ' + accuracy() + '%',
      combo: state.bestCombo, score: state.score
    });
    state.newRecord = saveBest(state.format === 'attack'
      ? { questions: solved.length, score: state.score }
      : { completed: solved.length >= RTA_QUESTIONS, timeMs: Math.round(state.sessionPlayMs),
          accuracy: accuracy() });
    var head = state.format === 'attack'
      ? '60秒で <b>' + solved.length + '問</b> みつけた！'
      : solved.length >= sessionQuestions
        ? sessionQuestions + '問クリア！タイム <b>' + fmtClock(state.sessionPlayMs) + '</b>'
        : solved.length + '問クリアで おわり（タイム ' + fmtClock(state.sessionPlayMs) + '）';
    $('resultStats').innerHTML =
      head + '　ランク <span class="rank">' + rankOf() + '</span>' +
      (state.newRecord ? '　🎉新記録！' : '') + '<br>' +
      'スコア ' + state.score + '点　平均発見 ' + fmtSec(avgMs) +
      '　正確率 ' + accuracy() + '%　最高 ' + state.bestCombo + 'コンボ' +
      '　ヒント ' + state.hintUses + '回';
    renderZukan();
    $('resultOverlay').className = 'show';
    renderAll();
  }
  function renderZukan() {
    var box = $('zukan');
    box.innerHTML = '';
    if (!state.history.length) {
      box.innerHTML = '<p class="zukanText">まだ ニセモノは 登場していないよ。</p>';
      return;
    }
    state.history.forEach(function (h, idx) {
      var r = h.recipe;
      var card = document.createElement('div');
      card.className = 'zukanCard';
      var pair = document.createElement('div');
      pair.className = 'zukanPair';
      [['good', '正', 0], ['bad', 'ニセ', 1]].forEach(function (spec, i) {
        if (i === 1) {
          var arrow = document.createElement('span');
          arrow.className = 'zukanArrow';
          arrow.textContent = '→';
          pair.appendChild(arrow);
        }
        var b = document.createElement('div');
        b.className = 'zukanBox';
        var label = document.createElement('span');
        label.className = 'zLabel ' + spec[0];
        label.textContent = spec[1];
        b.appendChild(label);
        var inner = document.createElement('div');
        b.appendChild(inner);
        Core.renderKanjiSVG(inner, r, spec[2], {
          showGrid: false, highlightIndices: r.targetStrokeIndices || [],
          highlightColor: '#e53935'
        });
        pair.appendChild(b);
      });
      card.appendChild(pair);
      var info = document.createElement('div');
      info.className = 'zukanInfo';
      var head = document.createElement('div');
      head.className = 'zukanHead';
      head.textContent = (idx + 1) + '. 「' + r.char + '」' +
        (r.grade ? '（' + r.grade + '年生）' : '') + '　' +
        (h.solved
          ? '発見 ' + fmtSec(h.findMs) + '・+' + h.points + '点' +
            (h.misses === 0 && h.hintStage === 0 ? '・一発発見！' : '')
          : '未発見（時間切れ・終了）') +
        (h.misses ? '・お手つき' + h.misses + '回' : '') +
        (h.hintStage ? '・ヒント' + h.hintStage + '段階' : '');
      var text = document.createElement('p');
      text.className = 'zukanText';
      text.textContent = r.shortExplanation || '赤い画の形が ちがうよ。';
      info.appendChild(head);
      info.appendChild(text);
      card.appendChild(info);
      box.appendChild(card);
    });
  }
  $('againBtn').addEventListener('click', startSession);
  $('finishBtn').addEventListener('click', function () {
    if (state.phase === 'playing' || state.phase === 'compare') finishSession('manual');
  });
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
    try { localStorage.removeItem(BEST_KEY); } catch (e) {}
    startSession();
  });

  /* ---------- 設定切替 ---------- */
  function bindRow(rowId, attr, apply, restart) {
    $(rowId).querySelectorAll('button').forEach(function (b) {
      b.addEventListener('click', function () {
        $(rowId).querySelectorAll('button').forEach(function (x) {
          x.className = x === b ? 'on' : '';
        });
        apply(b.dataset[attr]);
        if (restart) startSession(); else renderAll();
      });
    });
  }
  bindRow('gridRow', 'grid', function (v) { state.grid = v; }, true);
  bindRow('formatRow', 'format', function (v) { state.format = v; }, true);
  bindRow('courseRow', 'mode', function (v) { state.mode = v; }, true);
  bindRow('paceRow', 'pace', function (v) {
    state.pace = v;
    /* 比較表示中に切り替えたら、その場で反映する */
    (state.autoTimer && state.autoTimer.cancel ? state.autoTimer.cancel() : clearTimeout(state.autoTimer));
    if (state.phase === 'compare') {
      $('compareNextBtn').textContent =
        v === 'auto' ? 'つぎへ ▶（じどうで進むよ）' : 'つぎへ ▶';
      if (v === 'auto') state.autoTimer = Core.speech.afterSpeech(AUTO_NEXT_MS, advance);
    }
  }, false);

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

  /* 外部レシピJSON読み込み（ファイル選択／ドラッグ＆ドロップ、reviewは出題除外） */
  var fileInput = $('fileInput');
  $('loadBtn').addEventListener('click', function () { fileInput.click(); });
  function loadFiles(files) {
    var jobs = Array.prototype.map.call(files, function (f) {
      return store.loadFile(f).catch(function () { return 0; });
    });
    Promise.all(jobs).then(function (counts) {
      var added = counts.reduce(function (a, b) { return a + b; }, 0);
      startSession();
      msgEl.textContent = added
        ? 'レシピを ' + added + '問 読み込んだよ！（要検品は出題しないよ）'
        : '読み込めるレシピが なかったよ。';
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
  window.__mode4 = { store: store, state: state, startSession: startSession,
                     pool: pool, nextQuestion: nextQuestion, tapCell: tapCell,
                     advance: advance, finishSession: finishSession };

  startSession();
})();
