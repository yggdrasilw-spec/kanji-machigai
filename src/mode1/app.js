/* どこが変？ピンポイント画タップ（Phase 3 工程1）
 * KanjiMistakeCore を使い、誤字の間違っている画をタップして当てる。
 * Tier1=まちがい漢字 / Tier2=きれいな字チェック（上級・隔離）/
 * にがてリベンジ=localStorage の苦手フラグから出題。
 * 要検品（quality=review）レシピは児童向けには出題しない。
 */
(function () {
  'use strict';
  var Core = window.KanjiMistakeCore;
  var store = new Core.RecipeStore(window.__EMBEDDED_RECIPES__ || []);

  var SESSION_LEN = 10; /* 最大問数。プールが少ないときは重複出題せず短くする */
  var sessionLen = sessionLen;
  var state = {
    grade: 0,            /* 0=ぜんぶ */
    mode: 'tier1',       /* tier1 | tier2 | weak */
    queue: [],
    qIndex: 0,
    recipe: null,
    misses: 0,
    revealed: false,
    solved: false,
    combo: 0,
    bestCombo: 0,
    firstTryCount: 0,
    results: [],
    handle: null,
    morph: 1,
    autoTimer: null
  };

  var $ = function (id) { return document.getElementById(id); };
  Core.speech.bindToggle($('speechBtn'));
  var dotsEl = $('dots'), comboEl = $('combo'), badgeEl = $('tierBadge'),
      cardEl = $('card'), boxEl = $('kanjiBox'), msgEl = $('message'),
      hintEl = $('hintText'), nextBtn = $('nextBtn'), giveupBtn = $('giveupBtn'),
      poolInfoEl = $('poolInfo'), progressInfoEl = $('progressInfo');

  /* ---------- 出題プール ---------- */
  function pool() {
    return store.recipes.filter(function (r) {
      if (r._qualityLevel === 'review') return false;
      // 左右入替は全画が対象になり「どの画を押しても正解」になるため画タップ系では出さない
      if (r.engineId === 'E_HEN_TSUKURI_SWAP') return false;   /* 要検品は出さない */
      if (state.grade && r.grade !== state.grade) return false;
      if (state.mode === 'tier1') return r.tier === 'TIER_1_TYPO';
      if (state.mode === 'tier2') return r.tier === 'TIER_2_CALLIGRAPHY';
      return store.isWeak(r.id);                        /* にがてリベンジ */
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
      badgeEl.textContent = (r.grade ? r.grade + '年生・' : '') + (t2 ? 'きれいな字チェック' : 'まちがい漢字');
      badgeEl.className = t2 ? 'tier2' : '';
      badgeEl.id = 'tierBadge';
    }
    var p = pool();
    poolInfoEl.textContent = '出題できる問題：' + p.length + '問' +
      (state.mode === 'weak' && !p.length ? '（にがてな漢字は まだ ないよ）' : '');
    var prog = store.progress, n = Object.keys(prog).length;
    progressInfoEl.textContent = n ? 'これまでに 挑戦した問題：' + n + '問' : '';
  }
  function draw(highlight, highlightColor, dim) {
    if (!state.recipe) return;
    var opts = {
      size: 480, showGrid: true, interactiveStrokes: true, missingDotHitArea: true,
      highlightIndices: highlight || [], highlightColor: highlightColor,
      dimIndices: dim || [],
      onStrokeClick: onTap
    };
    if (!state.handle) state.handle = Core.renderKanjiSVG(boxEl, state.recipe, state.morph, opts);
    else {
      /* ハンドラとハイライトを更新するため描き直す（DOMは小さい） */
      state.handle = Core.renderKanjiSVG(boxEl, state.recipe, state.morph, opts);
    }
    boxEl.className = state.revealed && !state.solved ? 'pulse' : '';
  }

  /* ---------- 出題 ---------- */
  function startSession() {
    (state.autoTimer && state.autoTimer.cancel ? state.autoTimer.cancel() : clearTimeout(state.autoTimer));
    if (state.anim) { state.anim.cancel(); state.anim = null; }
    state.queue = buildQueue();
    state.qIndex = 0; state.combo = 0; state.bestCombo = 0;
    state.firstTryCount = 0; state.results = [];
    $('resultOverlay').className = '';
    if (!state.queue.length) {
      state.recipe = null; state.handle = null;
      boxEl.innerHTML = '';
      msgEl.textContent = state.mode === 'weak'
        ? 'にがてな漢字は まだ ないよ。「まちがい漢字」で あそんでみよう！'
        : 'この条件の問題が ないよ。学年やモードを かえてみてね。';
      hintEl.textContent = '';
      nextBtn.disabled = true; giveupBtn.disabled = true;
      renderDots(); renderHeader();
      return;
    }
    nextQuestion();
  }
  function nextQuestion() {
    (state.autoTimer && state.autoTimer.cancel ? state.autoTimer.cancel() : clearTimeout(state.autoTimer));
    if (state.anim) { state.anim.cancel(); state.anim = null; }
    state.recipe = state.queue[state.qIndex];
    state.misses = 0; state.revealed = false; state.solved = false; state.morph = 1;
    state.handle = null;
    cardEl.className = '';
    msgEl.textContent = '';
    hintEl.textContent = 'まちがいだと 思う画を タップしてね。';
    nextBtn.disabled = true; giveupBtn.disabled = false;
    draw();
    renderDots(); renderHeader();
    Core.speech.speakKanji(state.recipe.char);
  }

  function targets() { return state.recipe.targetStrokeIndices || []; }

  function onTap(index) {
    if (!state.recipe || state.solved) return;
    if (targets().indexOf(index) >= 0) { onCorrect(); return; }
    if (state.revealed) return;
    state.misses++;
    var st = (state.recipe.modeData && state.recipe.modeData.strokeTap) || {};
    draw([], null, [index]);
    setTimeout(function () { if (!state.solved && !state.revealed) draw(); }, 650);
    if (state.misses === 1) {
      hintEl.innerHTML = 'そこは 合っているよ！<b>「' + escapeHtml(st.partPositionHint || '部分') +
        '」</b>を よく見てみよう。';
    } else if (state.misses === 2) {
      hintEl.innerHTML = '<b>「' + escapeHtml(st.categoryHint || '画の形') + '」</b>に 注目してみて！';
    } else {
      reveal();
    }
  }

  function reveal() {
    state.revealed = true;
    giveupBtn.disabled = true;
    draw(targets(), '#e53935');
    hintEl.innerHTML = '赤く 光っている画だよ。<b>タップして</b> たしかめよう。';
  }

  function onCorrect() {
    state.solved = true;
    giveupBtn.disabled = true;
    var firstTry = state.misses === 0 && !state.revealed;
    if (firstTry) { state.combo++; state.firstTryCount++; }
    else state.combo = 0;
    state.bestCombo = Math.max(state.bestCombo, state.combo);
    state.results.push(firstTry);
    store.recordResult(state.recipe.id, { correct: !state.revealed, firstTry: firstTry });
    cardEl.className = 'correct';
    draw(targets(), '#43a047');
    msgEl.textContent = (firstTry ? 'せいかい！ ' : 'そう、そこだね！ ') +
      (state.recipe.shortExplanation || '');
    hintEl.textContent = '「' + state.recipe.char + '」の 正しい形に なおったよ。';
    state.anim = Core.animateMorph(1, 0, 500, function (ratio) {
      state.morph = ratio;
      draw(targets(), '#43a047');
    }, function () {
      state.morph = 0;
      draw([], null);
      nextBtn.disabled = false;
      nextBtn.focus();
      if ($('autoNext').checked) {
        state.autoTimer = Core.speech.afterSpeech(1500, advance);
      }
    });
    renderDots(); renderHeader();
  }

  function advance() {
    (state.autoTimer && state.autoTimer.cancel ? state.autoTimer.cancel() : clearTimeout(state.autoTimer));
    state.qIndex++;
    if (state.qIndex >= state.queue.length) { showResult(); return; }
    nextQuestion();
  }
  function showResult() {
    Core.saveModeRecord('mode1', {
      rate: sessionLen ? state.firstTryCount / sessionLen : 0,
      label: '一発正解 ' + state.firstTryCount + '/' + sessionLen + '問',
      combo: state.bestCombo
    });
    renderDots(); renderHeader();
    $('resultText').innerHTML =
      sessionLen + '問中 <b>' + state.firstTryCount + '問</b> 一発正解！<br>' +
      (state.bestCombo >= 2 ? '最高 ' + state.bestCombo + 'コンボ！<br>' : '') +
      (state.firstTryCount === sessionLen ? 'パーフェクト！すごい！'
        : state.mode === 'weak' ? 'リベンジ できたね！'
        : 'まちがえた漢字は「にがてリベンジ」で 復習できるよ。');
    $('resultOverlay').className = 'show';
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------- 操作UI ---------- */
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
  giveupBtn.addEventListener('click', function () {
    if (!state.recipe || state.solved || state.revealed) return;
    state.misses = Math.max(state.misses, 3);
    reveal();
  });
  nextBtn.addEventListener('click', advance);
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
  window.__mode1 = { store: store, state: state, startSession: startSession, pool: pool,
                     nextQuestion: nextQuestion, onTap: onTap };

  startSession();
})();
