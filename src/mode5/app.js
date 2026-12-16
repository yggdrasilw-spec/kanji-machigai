/* じわじわアハ体験（Phase 3 工程5）
 * KanjiMistakeCore の morph 連続描画で、正しい漢字が 5〜12秒かけて
 * じわじわ間違い漢字へ変形していく瞬間を見破る観察ゲーム。
 * ひとりで挑戦：STOP（ボタン／Space）→ 変わった画をタップ → 称号判定＋
 *   アハ体験リプレイ（シークバー＋ビフォー・アフター往復再生）。
 * みんなで電子黒板：特大キャンバス＋高コントラスト＋先生用コントローラー
 *   （スタート／一時停止 Space、やり直し、答えハイライト、往復再生、
 *    解説切替、前／次の問題 ←→）。
 * シェイク等の位置がズレる演出は使わず、その場で光らせて伝える（篠崎決定）。
 * 登場フェード＋順次遅延も使わない。
 * Tier1=まちがい漢字 / Tier2=教科書体チェック（隔離）。
 * 要検品（quality=review）レシピは児童向けには出題しない。
 */
(function () {
  'use strict';
  var Core = window.KanjiMistakeCore;
  var store = new Core.RecipeStore(window.__EMBEDDED_RECIPES__ || []);
  var BEST_KEY = 'kanji_machigai_mode5_best_v1';
  var SESSION_QUESTIONS = 10; /* 最大問数。プールが少ないときは重複出題せず短くする */
  var sessionLen = SESSION_QUESTIONS;
  var PINGPONG_MS = 2600; /* 片道 */

  var state = {
    play: 'solo', grade: 0, mode: 'tier1', speedMs: 8000, showRatio: false,
    phase: 'idle', /* morph | locate | replay | result | bb | empty */
    queue: [], qIndex: 0, recipe: null, handle: null,
    ratio: 0, stopRatio: null, rafId: null, morphStartTs: null, morphBaseRatio: 0,
    qMisses: 0, qHintStage: 0, revealed: false,
    history: [], pingpong: false, pingpongRaf: null,
    bbPlaying: false, bbAnswer: false, bbExplain: false, bbIndex: 0, bbQueue: [],
    lastRecipeId: null, newRecord: false
  };

  var $ = function (id) { return document.getElementById(id); };
  Core.speech.bindToggle($('speechBtn'));
  var kanjiBox = $('kanjiBox'), msgEl = $('message'), ratioEl = $('ratio'),
      titleEl = $('titleBox'), badgeEl = $('tierBadge'),
      qTextEl = $('qText'), qProgressEl = $('qProgress'),
      hintBtn = $('hintBtn'), hintEl = $('hintText'),
      statsEl = $('statsLine'), poolInfoEl = $('poolInfo'),
      bestInfoEl = $('bestInfo'), progressInfoEl = $('progressInfo'),
      stopBtn = $('stopBtn'), replayBar = $('replayBar'), seekEl = $('seek'),
      pingpongBtn = $('pingpongBtn');

  function escapeHtml(s) {
    return String(s).replace(/[&<>\"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pct(r) { return Math.round(r * 100) + '%'; }
  function titleFor(ratio) {
    if (ratio < 0.30) return '👁 神の目！';
    if (ratio < 0.60) return '🔍 名探偵！';
    if (ratio < 0.85) return '✨ するどい観察眼！';
    return '👀 よく見ていたね！';
  }

  /* ---------- 出題プール ---------- */
  function pool() {
    return store.recipes.filter(function (r) {
      if (r._qualityLevel === 'review') return false;
      // 左右入替は全画が対象になり「どの画を押しても正解」になるため画タップ系では出さない
      if (r.engineId === 'E_HEN_TSUKURI_SWAP') return false;
      if (state.grade && r.grade !== state.grade) return false;
      if (state.mode === 'tier1') return r.tier === 'TIER_1_TYPO';
      return r.tier === 'TIER_2_CALLIGRAPHY';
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

  /* ---------- ベスト記録（平均STOP変形率の低さ） ---------- */
  function loadBest() {
    try {
      var parsed = JSON.parse(localStorage.getItem(BEST_KEY) || '{}');
      return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
    } catch (e) { return {}; }
  }
  function bestKey() {
    return [state.speedMs, state.mode, state.grade].join('|');
  }
  function saveBest(avgRatio) {
    var all = loadBest(), key = bestKey(), prev = all[key], isNew = false;
    if (prev === undefined || avgRatio < prev) { all[key] = avgRatio; isNew = true; }
    if (isNew) {
      try { localStorage.setItem(BEST_KEY, JSON.stringify(all)); } catch (e) {}
    }
    return isNew;
  }
  function renderBest() {
    var b = loadBest()[bestKey()];
    var label = (state.speedMs / 1000) + '秒・' +
      (state.mode === 'tier2' ? '教科書体' : 'まちがい') +
      (state.grade ? '・' + state.grade + '年' : '・全部');
    bestInfoEl.textContent = b !== undefined
      ? 'ベスト（' + label + '）：平均 ' + pct(b) + ' で気づいた！'
      : 'ベスト（' + label + '）：まだ ないよ';
  }

  /* ---------- 表示 ---------- */
  function renderHeader() {
    var t2 = state.mode === 'tier2';
    badgeEl.textContent = t2 ? '教科書体チェック' : 'まちがい漢字';
    badgeEl.className = t2 ? 'tier2' : '';
    badgeEl.id = 'tierBadge';
    ratioEl.textContent = state.showRatio || state.phase === 'replay' || state.phase === 'result'
      ? pct(state.ratio) : '--%';
    var p = pool();
    poolInfoEl.textContent = '出題プール：' + p.length + '問（要検品は出題しません）';
    var attempted = Object.keys(store.progress).length;
    progressInfoEl.textContent = attempted ? 'きろく：' + attempted + '問に挑戦ずみ' : '';
    renderBest();
  }
  function renderStats() {
    if (state.play === 'bb') {
      statsEl.textContent = '電子黒板モード：Spaceで スタート／一時停止、←→で 問題移動。';
      return;
    }
    var done = state.history.length;
    var avg = done
      ? state.history.reduce(function (s, h) { return s + h.stopRatio; }, 0) / done
      : null;
    statsEl.textContent = done
      ? '気づいた平均：' + pct(avg) + '（' + done + '問）'
      : '早く気づくほど すごい称号が もらえるよ。';
  }
  function setMessage(html) { msgEl.innerHTML = html; }
  function setHint(html) { hintEl.innerHTML = html; }

  function renderKanji(options) {
    if (!state.recipe) { kanjiBox.innerHTML = ''; state.handle = null; return; }
    var opts = { showGrid: true };
    for (var k in (options || {})) opts[k] = options[k];
    state.handle = Core.renderKanjiSVG(kanjiBox, state.recipe, state.ratio, opts);
  }
  function updateKanji(options) {
    if (state.handle) state.handle.update(state.ratio, options || {});
    renderHeader();
  }

  /* ---------- モーフィング駆動（線形・60fps rAF） ---------- */
  function cancelMorph() {
    if (state.rafId) cancelAnimationFrame(state.rafId);
    state.rafId = null; state.morphStartTs = null;
  }
  function startMorph() {
    cancelMorph();
    state.morphBaseRatio = state.ratio;
    state.morphStartTs = null;
    var step = function (ts) {
      if (state.morphStartTs === null) state.morphStartTs = ts;
      var elapsed = ts - state.morphStartTs;
      var remain = state.speedMs * (1 - state.morphBaseRatio);
      state.ratio = remain <= 0 ? 1
        : Math.min(1, state.morphBaseRatio + elapsed / state.speedMs);
      updateKanji(currentHighlightOpts());
      if (state.ratio < 1) {
        state.rafId = requestAnimationFrame(step);
      } else {
        state.rafId = null;
        onMorphComplete();
      }
    };
    state.rafId = requestAnimationFrame(step);
  }
  function currentHighlightOpts() {
    if (state.play === 'bb' && state.bbAnswer) {
      return { highlightIndices: state.recipe.targetStrokeIndices, highlightColor: '#e53935' };
    }
    if (state.phase === 'replay') {
      return { highlightIndices: state.recipe.targetStrokeIndices, highlightColor: '#e53935' };
    }
    if (state.revealed) {
      return { highlightIndices: state.recipe.targetStrokeIndices, highlightColor: '#e53935' };
    }
    return {};
  }
  function onMorphComplete() {
    if (state.play === 'bb') {
      state.bbPlaying = false;
      renderBbButtons();
      setMessage('まちがい漢字に なっちゃった！ 答えハイライトで 確かめてみよう。');
      return;
    }
    if (state.phase === 'morph') stopMorph(true);
  }

  /* ---------- ひとりで挑戦 ---------- */
  function startSession() {
    stopPingpong();
    cancelMorph();
    state.history = [];
    state.newRecord = false;
    $('resultOverlay').className = '';
    var p = pool();
    if (!p.length) { showEmpty(); return; }
    sessionLen = Math.min(SESSION_QUESTIONS, p.length);
    state.queue = Core.balancedOrder(p).slice(0, sessionLen);
    if (state.queue.length > 1 && state.queue[0].id === state.lastRecipeId) {
      var t = state.queue[0]; state.queue[0] = state.queue[1]; state.queue[1] = t;
    }
    state.qIndex = 0;
    nextQuestion();
  }
  function showEmpty() {
    state.phase = 'empty';
    state.recipe = null;
    renderKanji();
    qTextEl.textContent = '問題が ないよ';
    qProgressEl.textContent = '';
    setMessage('この条件の問題が ありません。学年やコースを 変えてみてね。');
    stopBtn.disabled = true;
    replayBar.className = '';
    renderHeader(); renderStats();
  }
  function nextQuestion() {
    stopPingpong();
    cancelMorph();
    state.recipe = state.queue[state.qIndex];
    state.lastRecipeId = state.recipe.id;
    state.phase = 'morph';
    state.ratio = 0; state.stopRatio = null;
    state.qMisses = 0; state.qHintStage = 0; state.revealed = false;
    titleEl.textContent = '';
    qTextEl.textContent = 'どこが かわるか よく見てね！';
    qProgressEl.textContent = (state.qIndex + 1) + ' / ' + sessionLen + '問';
    setMessage('漢字が じわじわ 変わっていくよ。気づいたら STOP！');
    setHint('変わったと 思ったら STOP！ そのあと 変わった画を タップしてね。');
    hintBtn.disabled = false;
    stopBtn.disabled = false;
    stopBtn.style.display = '';
    replayBar.className = '';
    renderKanji();
    renderHeader(); renderStats();
    Core.speech.speakKanji(state.recipe.char);
    startMorph();
  }
  function stopMorph(auto) {
    if (state.phase !== 'morph') return;
    cancelMorph();
    state.stopRatio = state.ratio;
    state.phase = 'locate';
    stopBtn.disabled = true;
    qTextEl.textContent = '変わっていた画を タップしてね！';
    setMessage(auto
      ? '最後まで 変わっちゃった！ どこが 変わったか タップしてね。'
      : 'STOP！ ' + (state.showRatio ? pct(state.stopRatio) + ' で止めたよ。' : '') +
        ' 変わっていた画は どれかな？');
    renderKanji({ interactiveStrokes: true, onStrokeClick: onLocateTap });
    renderHeader();
  }
  function onLocateTap(index) {
    if (state.phase !== 'locate' || !state.recipe) return;
    var targets = state.recipe.targetStrokeIndices;
    if (targets.indexOf(index) >= 0) {
      enterReplay();
      return;
    }
    state.qMisses++;
    /* シェイクせず、その場で太く光らせる */
    updateKanji({ highlightIndices: [index], highlightColor: '#66bb6a' });
    setTimeout(function () { if (state.phase === 'locate') updateKanji(currentHighlightOpts()); }, 650);
    if (state.qMisses === 1) {
      setMessage('その線は だいじょうぶだよ！ ほかの画を よく見てみよう。');
      showHintStage(1);
    } else if (state.qMisses === 2) {
      setMessage('おしい！ ヒントを もう1つ 出すね。');
      showHintStage(2);
    } else {
      state.revealed = true;
      setMessage('赤い画が 変わっていた所だよ。タップして 確かめてね。');
      showHintStage(3);
      updateKanji(currentHighlightOpts());
    }
  }
  function showHintStage(stage) {
    if (stage <= state.qHintStage && stage < 3) return;
    state.qHintStage = Math.max(state.qHintStage, stage);
    var tap = state.recipe.modeData.strokeTap;
    if (stage === 1) setHint('ヒント：<b>' + escapeHtml(tap.partPositionHint) + '</b> を よく見てね。');
    else if (stage === 2) setHint('ヒント：<b>' + escapeHtml(tap.categoryHint) + '</b>');
    else setHint('赤い画が 答えだよ。タップしてね。');
  }
  function enterReplay() {
    state.phase = 'replay';
    var title = titleFor(state.stopRatio);
    titleEl.textContent = title;
    qTextEl.textContent = title + ' ' + pct(state.stopRatio) + 'で気づいた！';
    setMessage(escapeHtml(state.recipe.shortExplanation));
    setHint('シークバーを 動かしたり、往復再生で 何度でも 確かめられるよ。');
    hintBtn.disabled = true;
    stopBtn.style.display = 'none';
    replayBar.className = 'show';
    seekEl.value = String(Math.round(state.ratio * 100));
    kanjiBox.className = 'pop';
    setTimeout(function () { kanjiBox.className = ''; }, 500);
    renderKanji();
    updateKanji(currentHighlightOpts());
    var firstTry = state.qMisses === 0 && state.stopRatio < 1;
    store.recordResult(state.recipe.id, { correct: true, firstTry: firstTry });
    state.history.push({
      char: state.recipe.char, stopRatio: state.stopRatio, title: title,
      misses: state.qMisses
    });
    renderHeader(); renderStats();
  }
  function finishSession() {
    if (state.phase === 'result') return;
    stopPingpong();
    cancelMorph();
    state.phase = 'result';
    var done = state.history.length;
    var avg = done
      ? state.history.reduce(function (s, h) { return s + h.stopRatio; }, 0) / done
      : 1;
    if (done) {
      Core.saveModeRecord('mode5', {
        rate: 1 - avg,
        label: '平均 ' + pct(avg) + 'で気づいた'
      });
    }
    state.newRecord = done === SESSION_QUESTIONS ? saveBest(avg) : false;
    $('resultStats').innerHTML =
      '<span class="rank">' + titleFor(avg) + '</span><br>' +
      '平均 ' + pct(avg) + ' で気づいた！（' + done + '問）' +
      (state.newRecord ? '<br>🎉 新記録！' : '');
    $('resultList').innerHTML = state.history.map(function (h, i) {
      return '<div class="resultRow"><span>' + (i + 1) + '.</span>' +
        '<span class="rChar">' + escapeHtml(h.char) + '</span>' +
        '<span class="rRatio">' + pct(h.stopRatio) + 'で気づいた</span>' +
        '<span class="rTitle">' + escapeHtml(h.title) + '</span></div>';
    }).join('');
    $('resultOverlay').className = 'show';
    renderHeader(); renderStats();
  }

  /* ---------- 往復再生（リプレイ／電子黒板共通） ---------- */
  function stopPingpong() {
    state.pingpong = false;
    if (state.pingpongRaf) cancelAnimationFrame(state.pingpongRaf);
    state.pingpongRaf = null;
    pingpongBtn.className = '';
    var bb = $('bbPingpongBtn');
    if (bb) bb.className = '';
  }
  function startPingpong() {
    stopPingpong();
    cancelMorph();
    if (state.play === 'bb') { state.bbPlaying = false; renderBbButtons(); }
    state.pingpong = true;
    pingpongBtn.className = 'on';
    var bb = $('bbPingpongBtn');
    if (bb) bb.className = 'on';
    var t0 = null;
    var step = function (ts) {
      if (!state.pingpong) return;
      if (t0 === null) t0 = ts - state.ratio * PINGPONG_MS;
      var cycle = ((ts - t0) % (PINGPONG_MS * 2)) / PINGPONG_MS; /* 0..2 */
      state.ratio = cycle <= 1 ? cycle : 2 - cycle;
      seekEl.value = String(Math.round(state.ratio * 100));
      updateKanji(currentHighlightOpts());
      state.pingpongRaf = requestAnimationFrame(step);
    };
    state.pingpongRaf = requestAnimationFrame(step);
  }

  /* ---------- 電子黒板モード ---------- */
  function startBlackboard() {
    stopPingpong();
    cancelMorph();
    state.bbQueue = Core.balancedOrder(pool());
    state.bbIndex = 0;
    if (!state.bbQueue.length) { showEmpty(); return; }
    showBbQuestion();
  }
  function showBbQuestion() {
    stopPingpong();
    cancelMorph();
    state.recipe = state.bbQueue[state.bbIndex];
    state.lastRecipeId = state.recipe.id;
    state.phase = 'bb';
    state.ratio = 0;
    state.bbPlaying = false; state.bbAnswer = false; state.bbExplain = false;
    titleEl.textContent = '';
    qTextEl.textContent = 'どこが かわるか よく見てね！';
    qProgressEl.textContent = (state.bbIndex + 1) + ' / ' + state.bbQueue.length + '問';
    setMessage('先生が スタートしたら、変化に気づいた人は 手をあげてね！');
    renderKanji();
    renderBbButtons();
    renderHeader(); renderStats();
    Core.speech.speakKanji(state.recipe.char);
  }
  function renderBbButtons() {
    $('bbPlayBtn').textContent = state.bbPlaying ? '⏸ 一時停止' : '▶ スタート';
    $('bbAnswerBtn').className = state.bbAnswer ? 'on' : '';
    $('bbExplainBtn').className = state.bbExplain ? 'on' : '';
  }
  function bbTogglePlay() {
    if (state.phase !== 'bb') return;
    stopPingpong();
    if (state.bbPlaying) {
      cancelMorph();
      state.bbPlaying = false;
      setMessage('一時停止中。どこが 変わったか 話し合ってみよう。');
    } else {
      if (state.ratio >= 1) state.ratio = 0;
      state.bbPlaying = true;
      setMessage('じわじわ 変わっていくよ…よく見てね！');
      renderKanji();
      updateKanji(currentHighlightOpts());
      startMorph();
    }
    renderBbButtons();
    renderHeader();
  }
  function bbMove(delta) {
    if (!state.bbQueue.length) return;
    state.bbIndex = (state.bbIndex + delta + state.bbQueue.length) % state.bbQueue.length;
    showBbQuestion();
  }

  /* ---------- モード・設定切替 ---------- */
  function restart() {
    if (state.play === 'bb') startBlackboard();
    else startSession();
  }
  function setPlay(play) {
    state.play = play;
    document.body.className = play === 'bb' ? 'bb' : '';
    document.querySelectorAll('#playRow button').forEach(function (b) {
      b.className = b.dataset.play === play ? 'on' : '';
    });
    $('resultOverlay').className = '';
    restart();
  }

  /* ---------- イベント ---------- */
  document.querySelectorAll('#playRow button').forEach(function (b) {
    b.addEventListener('click', function () { setPlay(b.dataset.play); });
  });
  document.querySelectorAll('#speedRow button').forEach(function (b) {
    b.addEventListener('click', function () {
      state.speedMs = Number(b.dataset.speed);
      document.querySelectorAll('#speedRow button').forEach(function (x) {
        x.className = x === b ? 'on' : '';
      });
      renderHeader();
      if (state.phase === 'morph' || (state.phase === 'bb' && state.bbPlaying)) startMorph();
    });
  });
  document.querySelectorAll('#courseRow button').forEach(function (b) {
    b.addEventListener('click', function () {
      state.mode = b.dataset.mode;
      document.querySelectorAll('#courseRow button').forEach(function (x) {
        x.className = x === b ? 'on' : '';
      });
      restart();
    });
  });
  document.querySelectorAll('#ratioRow button').forEach(function (b) {
    b.addEventListener('click', function () {
      state.showRatio = b.dataset.ratio === 'show';
      document.querySelectorAll('#ratioRow button').forEach(function (x) {
        x.className = x === b ? 'on' : '';
      });
      renderHeader();
    });
  });
  (function buildGradeRow() {
    var row = $('gradeRow');
    var labels = ['全部', '1年', '2年', '3年', '4年', '5年', '6年'];
    labels.forEach(function (label, g) {
      var b = document.createElement('button');
      b.textContent = label;
      b.dataset.grade = String(g);
      if (g === 0) b.className = 'on';
      b.addEventListener('click', function () {
        state.grade = g;
        row.querySelectorAll('button').forEach(function (x) {
          x.className = x === b ? 'on' : '';
        });
        restart();
      });
      row.appendChild(b);
    });
  })();

  stopBtn.addEventListener('click', function () { stopMorph(false); });
  hintBtn.addEventListener('click', function () {
    if (!state.recipe) return;
    if (state.phase === 'morph' || state.phase === 'locate') {
      var next = Math.min(3, state.qHintStage + 1);
      if (next === 3 && state.phase === 'morph') next = 2; /* 変形中は答え画を出さない */
      showHintStage(next);
      if (next === 3) {
        state.revealed = true;
        updateKanji(currentHighlightOpts());
      }
    }
  });
  seekEl.addEventListener('input', function () {
    stopPingpong();
    state.ratio = Number(seekEl.value) / 100;
    updateKanji(currentHighlightOpts());
  });
  pingpongBtn.addEventListener('click', function () {
    if (state.pingpong) stopPingpong(); else startPingpong();
  });
  $('nextBtn').addEventListener('click', function () {
    stopPingpong();
    if (state.qIndex + 1 >= sessionLen) finishSession();
    else { state.qIndex++; nextQuestion(); }
  });
  $('againBtn').addEventListener('click', startSession);
  $('finishBtn').addEventListener('click', function () {
    if (state.play === 'solo' && state.history.length) finishSession();
    else restart();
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
    renderHeader();
    setMessage('きろくを リセットしたよ。');
  });

  $('bbPlayBtn').addEventListener('click', bbTogglePlay);
  $('bbRestartBtn').addEventListener('click', function () {
    stopPingpong(); cancelMorph();
    state.ratio = 0; state.bbPlaying = false;
    renderKanji(); updateKanji(currentHighlightOpts());
    renderBbButtons(); renderHeader();
    setMessage('はじめの 正しい漢字だよ。');
  });
  $('bbAnswerBtn').addEventListener('click', function () {
    state.bbAnswer = !state.bbAnswer;
    renderBbButtons();
    updateKanji(currentHighlightOpts());
  });
  $('bbPingpongBtn').addEventListener('click', function () {
    if (state.pingpong) stopPingpong(); else startPingpong();
  });
  $('bbExplainBtn').addEventListener('click', function () {
    if (!state.recipe) return;
    state.bbExplain = !state.bbExplain;
    renderBbButtons();
    setMessage(state.bbExplain
      ? escapeHtml(state.recipe.shortExplanation)
      : 'どこが かわるか よく見てね！');
  });
  $('bbPrevBtn').addEventListener('click', function () { bbMove(-1); });
  $('bbNextBtn').addEventListener('click', function () { bbMove(1); });

  document.addEventListener('keydown', function (e) {
    if (e.code === 'Space') {
      if (e.target && e.target.tagName === 'BUTTON' && state.phase !== 'morph' && state.play !== 'bb') return;
      e.preventDefault();
      if (state.play === 'bb') bbTogglePlay();
      else if (state.phase === 'morph') stopMorph(false);
    } else if (state.play === 'bb' && e.code === 'ArrowRight') {
      e.preventDefault(); bbMove(1);
    } else if (state.play === 'bb' && e.code === 'ArrowLeft') {
      e.preventDefault(); bbMove(-1);
    }
  });

  /* ---------- 外部JSON読み込み ---------- */
  function loadFiles(files) {
    var added = 0;
    var chain = Promise.resolve();
    Array.prototype.forEach.call(files, function (f) {
      chain = chain.then(function () {
        return store.loadFile(f).then(function (n) { added += n; });
      });
    });
    return chain.then(function () {
      setMessage('レシピを ' + added + '件 読み込んだよ（要検品は出題しません）。');
      restart();
    }).catch(function () {
      setMessage('JSONの読み込みに 失敗しました。ファイルを確認してね。');
    });
  }
  $('loadBtn').addEventListener('click', function () { $('fileInput').click(); });
  $('fileInput').addEventListener('change', function (e) {
    if (e.target.files.length) loadFiles(e.target.files);
    e.target.value = '';
  });
  window.addEventListener('dragenter', function (e) {
    e.preventDefault(); $('dropHint').className = 'show';
  });
  window.addEventListener('dragleave', function (e) {
    if (!e.relatedTarget) $('dropHint').className = '';
  });
  window.addEventListener('dragover', function (e) { e.preventDefault(); });
  window.addEventListener('drop', function (e) {
    e.preventDefault();
    $('dropHint').className = '';
    if (e.dataTransfer.files.length) loadFiles(e.dataTransfer.files);
  });

  window.__mode5 = {
    store: store, state: state, startSession: startSession,
    stopMorph: stopMorph, setPlay: setPlay, pool: pool
  };

  startSession();
})();
