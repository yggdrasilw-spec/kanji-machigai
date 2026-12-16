/* 赤ペン先生になりきり添削（Phase 3 工程3）
 * KanjiMistakeCore を使い、縦書きノートの中の誤字を見つけて赤ペンで丸をつけ、
 * アドバイスカード（modeData.redPen.adviceCorrect / adviceDistractors）で
 * 「直し方の言語化」をしてから morph 1.0→0.0 で自動修復する。
 * Tier1=まちがいさがし編 / Tier2=きれいな字チェック編（隔離）。
 * 要検品（quality=review）レシピは児童向けには出題しない。
 * シェイク・滑るフィードバックは使わず、その場で光る・膨らむ演出のみ。
 */
(function () {
  'use strict';
  var Core = window.KanjiMistakeCore;
  var store = new Core.RecipeStore(window.__EMBEDDED_RECIPES__ || []);
  var SETS = window.__EMBEDDED_SETS__ || [];
  var STROKES = window.__KANJI_STROKES__ || {};
  var SVG_NS = 'http://www.w3.org/2000/svg';

  var SESSION_LEN = 6; /* 最大冊数。プールが少ないときは重複出題せず短くする */
  var sessionLen = sessionLen;
  var state = {
    grade: 0, mode: 'tier1', queue: [], qIndex: 0, set: null,
    targets: [],        // [{char, recipe, found, solved, wrongAdvice, el, handle}]
    active: null,       // 添削中の target
    pageDone: false, gaveUp: false, hintLevel: 0,
    combo: 0, bestCombo: 0, firstTryCount: 0, results: [],
    bigHandle: null, anim: null, autoTimer: null, occurrence: {}
  };

  var $ = function (id) { return document.getElementById(id); };
  Core.speech.bindToggle($('speechBtn'));
  var dotsEl = $('dots'), comboEl = $('combo'), badgeEl = $('tierBadge'),
      innerEl = $('notebookInner'), bigBoxEl = $('bigBox'),
      reactionEl = $('reactionText'), foundEl = $('foundInfo'),
      adviceEl = $('adviceArea'), hintEl = $('hintText'),
      nextBtn = $('nextBtn'), giveupBtn = $('giveupBtn'), hintBtn = $('hintBtn'),
      stampEl = $('bigStamp'), poolInfoEl = $('poolInfo'),
      progressInfoEl = $('progressInfo');

  function tierName() {
    return state.mode === 'tier2' ? 'TIER_2_CALLIGRAPHY' : 'TIER_1_TYPO';
  }
  function shuffle(a) {
    a = a.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  /* ---------- 出題プール ---------- */
  function candidatesFor(char) {
    return store.recipes.filter(function (r) {
      return r.char === char && r.tier === tierName() &&
        r._qualityLevel !== 'review' &&
        r.modeData && r.modeData.redPen && r.modeData.redPen.adviceCorrect;
    });
  }
  function playableSets() {
    return SETS.filter(function (s) {
      if (state.grade && s.grade !== state.grade) return false;
      return s.targets.some(function (c) { return candidatesFor(c).length > 0; });
    });
  }
  function buildQueue() {
    var p = playableSets();
    sessionLen = Math.min(SESSION_LEN, p.length);
    return shuffle(p).slice(0, sessionLen);
  }

  /* ---------- 表示ヘルパー ---------- */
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
    var t2 = state.mode === 'tier2';
    badgeEl.textContent = (state.set ? state.set.grade + '年生・' : '') +
      (t2 ? 'きれいな字チェック編' : 'まちがいさがし編');
    badgeEl.className = t2 ? 'tier2' : '';
    badgeEl.id = 'tierBadge';
    poolInfoEl.textContent = '添削できるノート：' + playableSets().length + '冊' +
      '（レシピ ' + store.recipes.length + '件）';
    var n = Object.keys(store.progress).length;
    progressInfoEl.textContent = n ? 'これまでに 添削した問題：' + n + '問' : '';
  }
  function setReaction(text) { reactionEl.textContent = text; }
  function setHint(html) { hintEl.innerHTML = html; }
  function remaining() {
    return state.targets.filter(function (t) { return !t.solved; }).length;
  }
  function renderFound() {
    var total = state.targets.length;
    var solved = total - remaining();
    if (!total) { foundEl.textContent = ''; return; }
    foundEl.innerHTML = 'まちがい漢字は <b>' + total + '字</b><br>添削できたのは <b>' +
      solved + '字</b> だよ。';
  }

  function svgEl(name, attrs) {
    var e = document.createElementNS(SVG_NS, name);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }
  /* 正字の静止SVG（ノート本文用） */
  function staticKanjiSVG(char) {
    var svg = svgEl('svg', { viewBox: '0 0 109 109', 'class': 'kmc-svg' });
    (STROKES[char] || []).forEach(function (d) {
      svg.appendChild(svgEl('path', { d: d, fill: 'none', stroke: '#263238',
        'stroke-width': 5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    });
    return svg;
  }
  function isKanji(ch) { return /[一-鿿]/.test(ch); }

  /* ---------- ノート描画 ---------- */
  function renderNotebook() {
    innerEl.innerHTML = '';
    var set = state.set;
    $('setTitle').textContent = '「' + set.title + '」';
    $('setSub').textContent = set.grade + '年生のノート';
    var title = document.createElement('div');
    title.className = 'nbTitle';
    title.textContent = set.title;
    innerEl.appendChild(title);

    var seenTarget = {};
    set.lines.forEach(function (line, lineIdx) {
      var col = document.createElement('div');
      col.className = 'nbLine';
      col.dataset.line = lineIdx;
      Array.from(line).forEach(function (ch) {
        if (ch === ' ') {
          var sp = document.createElement('span');
          sp.className = 'nbSpace';
          col.appendChild(sp);
          return;
        }
        if (!isKanji(ch)) {
          col.appendChild(document.createTextNode(ch));
          return;
        }
        var span = document.createElement('span');
        span.className = 'kchar';
        span.dataset.char = ch;
        var target = null;
        if (!seenTarget[ch]) {
          target = state.targets.filter(function (t) { return t.char === ch; })[0] || null;
          if (target) seenTarget[ch] = true;
        }
        var reading = set.ruby && set.ruby[ch];
        var holder = span;
        if (reading) {
          var ruby = document.createElement('ruby');
          var rt = document.createElement('rt');
          rt.textContent = reading;
          span.appendChild(ruby);
          ruby.appendChild(rt);
          holder = ruby;
          // SVGはrtの前に置く
          holder.insertBefore(document.createElement('span'), rt);
          holder = holder.firstChild;
          holder.style.display = 'block';
        }
        if (target) {
          target.el = span;
          target.holder = holder;
          target.handle = Core.renderKanjiSVG(holder, target.recipe,
            target.solved ? 0 : 1,
            { size: 44, showGrid: false, strokeWidth: 5 });
          span.classList.add('isTarget');
        } else {
          holder.appendChild(staticKanjiSVG(ch));
        }
        span.addEventListener('pointerdown', function (ev) {
          ev.preventDefault();
          onCharTap(ch, span, target);
        });
        col.appendChild(span);
      });
      innerEl.appendChild(col);
    });
  }

  function addRing(target) {
    if (!target.el || target.el.querySelector('.ring')) return;
    var ring = svgEl('svg', { 'class': 'ring draw', viewBox: '0 0 60 62' });
    ring.appendChild(svgEl('ellipse', { cx: 30, cy: 31, rx: 26, ry: 28 }));
    target.el.appendChild(ring);
  }
  function addHanamaru(span) {
    if (span.querySelector('.hanamaru')) return;
    var h = document.createElement('span');
    h.className = 'hanamaru';
    h.textContent = '💮';
    span.appendChild(h);
  }
  function sparkle(container) {
    for (var i = 0; i < 6; i++) {
      var p = document.createElement('span');
      p.className = 'particle';
      p.textContent = '✨';
      p.style.left = (30 + Math.random() * 55) + '%';
      p.style.top = (15 + Math.random() * 55) + '%';
      container.appendChild(p);
      (function (el) { setTimeout(function () { el.remove(); }, 750); })(p);
    }
  }

  /* ---------- デスク（拡大＋アドバイスカード） ---------- */
  function renderDesk() {
    var t = state.active;
    if (state.bigHandle) { state.bigHandle.destroy(); state.bigHandle = null; }
    bigBoxEl.innerHTML = '';
    if (!t) {
      var ph = document.createElement('div');
      ph.id = 'bigPlaceholder';
      ph.textContent = '✏️';
      bigBoxEl.appendChild(ph);
    } else {
      var hl = state.hintLevel >= 3 && !t.solved
        ? (t.recipe.targetStrokeIndices || []) : [];
      if (t.solved) hl = t.recipe.targetStrokeIndices || [];
      state.bigHandle = Core.renderKanjiSVG(bigBoxEl, t.recipe, t.solved ? 0 : 1, {
        size: 176, showGrid: true, strokeWidth: 4.4,
        highlightIndices: hl,
        highlightColor: t.solved ? '#43a047' : '#e53935'
      });
    }
    renderAdvice();
    renderFound();
  }
  function renderAdvice() {
    var t = state.active;
    adviceEl.innerHTML = '<h2>アドバイスカード（直し方を えらぼう）</h2>';
    if (!t) {
      var ph = document.createElement('div');
      ph.id = 'advicePlaceholder';
      ph.innerHTML = 'まちがい漢字を 見つけると、<br>ここに アドバイスカードが 出るよ。';
      adviceEl.appendChild(ph);
      return;
    }
    var rp = t.recipe.modeData.redPen;
    if (!t.cards) {
      t.cards = shuffle([{ text: rp.adviceCorrect, correct: true }].concat(
        (rp.adviceDistractors || []).slice(0, 3).map(function (d) {
          return { text: d, correct: false };
        })));
    }
    t.cards.forEach(function (card) {
      var b = document.createElement('button');
      b.className = 'adviceCard' +
        (card.wrong ? ' wrong' : '') +
        (t.solved && card.correct ? ' correct' : '') +
        (state.gaveUp && !t.solved && card.correct ? ' reveal' : '');
      b.textContent = '「' + card.text + '」';
      b.disabled = t.solved || card.wrong || state.pageDone;
      b.addEventListener('click', function () { onAdvice(card); });
      adviceEl.appendChild(b);
    });
  }

  /* ---------- 操作 ---------- */
  function onCharTap(ch, span, target) {
    if (state.pageDone) return;
    /* 表示時に対象漢字を読み上げると答えが漏れるため、タップした漢字だけ読む */
    Core.speech.speakKanji(ch);
    if (target && !target.solved) {
      if (state.active === target) return;
      target.found = true;
      state.active = target;
      state.hintLevel = 0;
      addRing(target);
      setReaction('あっ、そこかあ…。どう直せば いいのかな？');
      setHint('「' + ch + '」の 直し方を、アドバイスカードで 教えてあげてね。');
      renderDesk();
      renderHeader();
      return;
    }
    // 正しい漢字（添削済み含む）
    addHanamaru(span);
    span.classList.add('glowOk');
    setTimeout(function () { span.classList.remove('glowOk'); }, 900);
    if (target && target.solved) {
      setReaction('直してくれた字だよ。ありがとう！');
    } else {
      setReaction('「' + ch + '」は 上手に書けているよ！');
      setHint('ここは上手に書けているよ！ ほかの漢字も 見てみよう。');
    }
  }

  function onAdvice(card) {
    var t = state.active;
    if (!t || t.solved || state.pageDone) return;
    if (!card.correct) {
      card.wrong = true;
      t.wrongAdvice++;
      setReaction('うーん、それだと 直らないみたい…。');
      if (t.wrongAdvice === 1) {
        setHint('ヒント：' + escapeHtml(
          (t.recipe.modeData.strokeTap || {}).partPositionHint || 'よく見てみよう') + ' を見てね。');
      } else {
        setHint('ヒント：' + escapeHtml(
          (t.recipe.modeData.strokeTap || {}).categoryHint || '形をくらべてみよう') + ' だよ。');
      }
      renderAdvice();
      return;
    }
    solveTarget(t, true);
  }

  function solveTarget(t, byAdvice) {
    t.solved = true;
    var firstTry = byAdvice && t.wrongAdvice === 0 && !state.gaveUp;
    if (firstTry) { state.combo++; state.firstTryCount++; }
    else if (byAdvice) { state.combo = 0; }
    state.bestCombo = Math.max(state.bestCombo, state.combo);
    store.recordResult(t.recipe.id, { correct: byAdvice, firstTry: firstTry });

    // 拡大漢字とノート本文を同時に morph 1.0 → 0.0
    renderDesk();
    if (state.anim) state.anim.cancel();
    state.anim = Core.animateMorph(1, 0, 650, function (ratio) {
      if (state.bigHandle) state.bigHandle.update(ratio);
      if (t.handle) t.handle.update(ratio);
    }, function () {
      if (state.bigHandle) state.bigHandle.update(0);
      if (t.handle) t.handle.update(0);
    });
    if (t.el) addHanamaru(t.el);
    sparkle(bigBoxEl);
    setReaction('なるほど！ ありがとう先生！');
    setHint(escapeHtml(t.recipe.shortExplanation || '正しく直せたよ！'));
    renderFound();
    renderHeader();

    if (remaining() === 0) finishPage();
  }

  function finishPage() {
    state.pageDone = true;
    var ok = !state.gaveUp;
    state.results.push(ok);
    stampEl.className = 'show';
    sparkle($('notebook'));
    setReaction(ok ? '全部 直ったよ！ 先生、すごい！' : '教えてくれて ありがとう！');
    nextBtn.disabled = false;
    giveupBtn.disabled = true;
    hintBtn.disabled = true;
    renderDots();
    renderAdvice();
    if ($('autoNext').checked) {
      state.autoTimer = Core.speech.afterSpeech(2000, advance);
    }
  }

  /* ---------- ページ進行 ---------- */
  function startPage() {
    var set = state.queue[state.qIndex];
    state.set = set;
    state.active = null;
    state.pageDone = false;
    state.gaveUp = false;
    state.hintLevel = 0;
    stampEl.className = '';
    nextBtn.disabled = true;
    giveupBtn.disabled = false;
    giveupBtn.textContent = 'ギブアップ';
    hintBtn.disabled = false;
    if (state.anim) state.anim.cancel();
    if (state.autoTimer) (state.autoTimer && state.autoTimer.cancel ? state.autoTimer.cancel() : clearTimeout(state.autoTimer));

    var occ = (state.occurrence[set.id] = (state.occurrence[set.id] || 0) + 1);
    state.targets = [];
    set.targets.forEach(function (char) {
      var cands = candidatesFor(char);
      if (!cands.length) return;
      var recipe = cands[(occ - 1) % cands.length];
      state.targets.push({
        char: char, recipe: recipe, found: false, solved: false,
        wrongAdvice: 0, cards: null, el: null, handle: null
      });
    });

    renderNotebook();
    renderDesk();
    renderDots();
    renderHeader();
    setReaction('ぼくの ノート、見てくれる？ まちがってたら 教えてね！');
    setHint('おかしいと思う 漢字を タップしてね。正しい漢字には 花丸が つくよ。');
  }

  function advance() {
    if (state.autoTimer) (state.autoTimer && state.autoTimer.cancel ? state.autoTimer.cancel() : clearTimeout(state.autoTimer));
    state.qIndex++;
    if (state.qIndex >= sessionLen || state.qIndex >= state.queue.length) {
      showResult();
      return;
    }
    startPage();
  }
  function showResult() {
    var done = state.results.filter(Boolean).length;
    Core.saveModeRecord('mode3', {
      rate: sessionLen ? done / sessionLen : 0,
      label: '添削できたノート ' + done + '/' + sessionLen + '冊',
      combo: state.bestCombo
    });
    $('resultText').innerHTML =
      sessionLen + '冊のノートのうち <b>' + done + '冊</b> を 添削できたよ。<br>' +
      '一発で直し方を当てた漢字：<b>' + state.firstTryCount + '字</b>／' +
      '最高コンボ：<b>' + state.bestCombo + '</b>';
    $('resultOverlay').className = 'show';
    renderHeader();
  }
  function startSession() {
    state.queue = buildQueue();
    state.qIndex = 0;
    state.results = [];
    state.combo = 0;
    state.bestCombo = 0;
    state.firstTryCount = 0;
    $('resultOverlay').className = '';
    if (!state.queue.length) {
      // 前のノート・操作状態を残さない（空状態でも添削できてしまう欠陥の修正）
      if (state.anim) state.anim.cancel();
      if (state.autoTimer) (state.autoTimer && state.autoTimer.cancel ? state.autoTimer.cancel() : clearTimeout(state.autoTimer));
      state.set = null; state.targets = []; state.active = null;
      state.pageDone = false; state.gaveUp = false;
      innerEl.innerHTML = ''; bigBoxEl.innerHTML = '';
      adviceEl.innerHTML = ''; foundEl.textContent = '';
      stampEl.className = '';
      nextBtn.disabled = true; giveupBtn.disabled = true; hintBtn.disabled = true;
      setReaction('ノートが ないよ。');
      setHint('この学年・モードで 添削できるノートが ないよ。学年やモードを かえてみてね。');
      renderDots(); renderHeader();
      return;
    }
    startPage();
  }

  /* ---------- ボタン類 ---------- */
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
        x.className = x.dataset.mode === state.mode ? 'on' : '';
      });
      startSession();
    });
  });

  hintBtn.addEventListener('click', function () {
    if (state.pageDone) return;
    state.hintLevel = Math.min(3, state.hintLevel + 1);
    var t = state.active;
    if (!t) {
      // 発見ヒント：未添削の誤字がある行を光らせる
      var rest = state.targets.filter(function (x) { return !x.solved; });
      if (rest.length && rest[0].el) {
        var col = rest[0].el.closest('.nbLine');
        if (col) {
          col.classList.add('hintGlow');
          setTimeout(function () { col.classList.remove('hintGlow'); }, 1600);
        }
      }
      setHint(state.hintLevel >= 2 && rest.length
        ? 'ヒント：まちがいは「' + escapeHtml(
            (rest[0].recipe.modeData.strokeTap || {}).categoryHint || '形') + '」の所だよ。光った行を 見てね。'
        : 'ヒント：光った行の中に まちがい漢字が あるよ。');
      return;
    }
    var st = t.recipe.modeData.strokeTap || {};
    if (state.hintLevel === 1) {
      setHint('ヒント：' + escapeHtml(st.partPositionHint || 'よく見てみよう') + ' を見てね。');
    } else if (state.hintLevel === 2) {
      setHint('ヒント：' + escapeHtml(st.categoryHint || '形をくらべてみよう') + ' だよ。');
    } else {
      setHint('ヒント：赤く光っている画が まちがっている所だよ。');
      renderDesk();
    }
  });

  giveupBtn.addEventListener('click', function () {
    if (state.pageDone) return;
    if (!state.gaveUp) {
      state.gaveUp = true;
      giveupBtn.textContent = 'なおしてあげる';
      var rest = state.targets.filter(function (x) { return !x.solved; });
      if (rest.length) {
        var t = rest[0];
        t.found = true;
        state.active = t;
        addRing(t);
        setReaction('教えてほしいな…。');
        setHint('正しいアドバイスカードが 光っているよ。もう一度押すと 直してあげるね。');
        renderDesk();
      }
      return;
    }
    // 自動添削
    var rest = state.targets.filter(function (x) { return !x.solved; });
    rest.forEach(function (t) {
      t.found = true;
      addRing(t);
      state.active = t;
      solveTarget(t, false);
    });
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
    renderHeader();
    setHint('きろくを リセットしたよ。');
  });

  /* ---------- 外部JSON読込 ---------- */
  function loadFiles(files) {
    var added = 0, chain = Promise.resolve();
    Array.prototype.forEach.call(files, function (f) {
      chain = chain.then(function () {
        return store.loadFile(f).then(function (n) { added += n; });
      }).catch(function () { /* 読めないファイルは無視 */ });
    });
    chain.then(function () {
      setHint('レシピJSONを 読み込んだよ（' + added + '件追加）。要検品の問題は 出題されないよ。');
      startSession();
    });
  }
  var fileInput = $('fileInput');
  $('loadBtn').addEventListener('click', function () { fileInput.click(); });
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
    if (e.dataTransfer && e.dataTransfer.files.length) loadFiles(e.dataTransfer.files);
  });

  window.__mode3 = {
    state: state, store: store, sets: SETS,
    playableSets: playableSets, candidatesFor: candidatesFor,
    startSession: startSession, startPage: startPage
  };

  startSession();
})();
