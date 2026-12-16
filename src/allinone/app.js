/* 漢字まちがいマスター（全部のせ完全版）ランチャー（Phase 4 工程6）
 * 5モード（画タップ／かんじお医者さん／赤ペン先生／16マス・ニセモノ探し／
 * じわじわアハ）を1つのホームから起動する統合アプリ。
 *  - 問題プールは品質ok全件を内蔵（要検品・EXEMPT除外・Tier2隔離）。
 *    先生用設定から学年別JSONをインポートすると全モードへ即時反映し
 *    IndexedDBに保持する。EXEMPT（許容字形）はランタイム最終防衛で弾く。
 *  - 配布用単一HTMLセルフビルド書き出し（現在のプールを埋め込んで生成）。
 *  - 漢字まちがい図鑑（クリア済みスタンプ・苦手マーク・モード別記録）。
 * 各モード本体は工程1〜5の実装をそのまま内蔵し、起動時に学年・コースを
 * 各モードの切替ボタン経由で反映する（モード側の機能は一切削らない）。
 * シェイク・登場フェード＋順次遅延は使わない。パネルは固定高さ。
 */
(function () {
  'use strict';
  var Core = window.KanjiMistakeCore;
  var $ = function (id) { return document.getElementById(id); };
  Core.speech.bindToggle($('speechBtn'));

  var MODES = [
    { key: 'mode1', icon: '🎯', title: 'どこが変？画タップ',
      desc: 'まちがっている画をピンポイントでタップ！' },
    { key: 'mode2', icon: '🩺', title: 'かんじお医者さん',
      desc: 'ドラッグとタップで漢字を治療しよう！' },
    { key: 'mode3', icon: '🖍️', title: '赤ペン先生添削',
      desc: '縦書きノートの誤字に赤丸とアドバイス！' },
    { key: 'mode4', icon: '🔍', title: '16マス・ニセモノ探し',
      desc: '同じ漢字の中からニセモノをスピード発見！' },
    { key: 'mode5', icon: '✨', title: 'じわじわアハ体験',
      desc: 'じわじわ変わる漢字に気づけるかな？' }
  ];

  function parseJSONScript(id) {
    try { return JSON.parse($(id).textContent); } catch (e) { return null; }
  }
  var embeddedPool = parseJSONScript('embeddedPool') || { recipes: [], baseStrokes: {}, sets: [], strokes: {}, meta: {} };
  var modeSources = parseJSONScript('modeSources') || {};

  /* ---------- 問題プール（圧縮形式） ----------
   * recipes: baseStrokesを持たず mistakeDiff（変わった画だけ）を持つ。
   * baseStrokes: {漢字: [d,...]} を字ごとに1回だけ保持（重複排除）。
   * 起動時に expandRecipes() で通常レシピ形式へ展開してモードへ渡す。 */
  var activePool = embeddedPool;
  var importedPool = null;   /* インポート分のみ（内蔵と合成して使う） */
  var expandedCache = null;

  function mergePools(base, extra) {
    if (!extra || !extra.recipes || !extra.recipes.length) return base;
    var byId = {};
    var recipes = [];
    base.recipes.forEach(function (r) { byId[r.id] = r; recipes.push(r); });
    extra.recipes.forEach(function (r) {
      if (byId[r.id]) recipes[recipes.indexOf(byId[r.id])] = r;
      else recipes.push(r);
      byId[r.id] = r;
    });
    var baseStrokes = Object.assign({}, extra.baseStrokes || {}, base.baseStrokes);
    var strokes = Object.assign({}, base.strokes);
    Object.keys(baseStrokes).forEach(function (c) {
      if (!strokes[c]) strokes[c] = baseStrokes[c];
    });
    return {
      recipes: recipes, baseStrokes: baseStrokes,
      sets: base.sets, strokes: strokes,
      meta: { source: 'imported', embeddedCount: base.recipes.length,
              importedCount: extra.recipes.length }
    };
  }

  function refreshActivePool() {
    activePool = mergePools(embeddedPool, importedPool);
    expandedCache = null;
    renderPoolInfo();
    renderCards();
  }

  function expandRecipes() {
    if (expandedCache) return expandedCache;
    expandedCache = activePool.recipes.map(function (r) {
      var base = (r.ownBase || activePool.baseStrokes[r.char] || []).map(function (d) { return { d: d }; });
      var mist = [];
      var len = r.mistakeLen || base.length;
      for (var i = 0; i < len; i++) {
        var diff = r.mistakeDiff && r.mistakeDiff[String(i)];
        if (diff) mist.push({ d: diff });
        else if (base[i]) mist.push({ d: base[i].d });
      }
      var out = {
        id: r.id, char: r.char, grade: r.grade, tier: r.tier,
        strokeCount: r.strokeCount, viewBox: r.viewBox || '0 0 109 109',
        baseStrokes: base, engineId: r.engineId,
        targetStrokeIndices: r.targetStrokeIndices,
        mistakeStrokes: mist, modeData: r.modeData || {},
        shortExplanation: r.shortExplanation,
        _qualityLevel: r._qualityLevel || 'ok'
      };
      if (r.virtualStrokes) out.virtualStrokes = r.virtualStrokes;
      return out;
    }).filter(function (r) { return (r.tier === 'TIER_1_TYPO' || r.tier === 'TIER_2_CALLIGRAPHY') && r._qualityLevel !== 'review' && r.baseStrokes.length && r.mistakeStrokes.length; });
    return expandedCache;
  }

  /* 通常レシピ → 圧縮形式（インポート時） */
  var importSeq = 0;
  function compactRecipe(r, baseStrokes) {
    var own = (r.baseStrokes || []).map(function (s) { return s.d; });
    if (!baseStrokes[r.char]) baseStrokes[r.char] = own;
    var base = baseStrokes[r.char];
    var ownBase = JSON.stringify(base) !== JSON.stringify(own) ? own : null;
    if (ownBase) base = own;
    var diff = {};
    var mist = r.mistakeStrokes || [];
    for (var i = 0; i < mist.length; i++) {
      if (!base[i] || mist[i].d !== base[i]) diff[String(i)] = mist[i].d;
    }
    var out = {
      id: r.id, char: r.char, grade: r.grade, tier: r.tier,
      strokeCount: r.strokeCount, viewBox: r.viewBox || '0 0 109 109',
      engineId: r.engineId, targetStrokeIndices: r.targetStrokeIndices,
      mistakeDiff: diff, mistakeLen: mist.length,
      modeData: r.modeData || {}, shortExplanation: r.shortExplanation || '',
      _qualityLevel: r._qualityLevel || 'ok'
    };
    if (ownBase) out.ownBase = ownBase;
    if (!out.id) out.id = 'IMPORTED_' + (++importSeq) + '_' + r.char.codePointAt(0).toString(16);
    if (r.virtualStrokes) out.virtualStrokes = r.virtualStrokes;
    return out;
  }

  /* ---------- IndexedDB保持（フォールバック: localStorage→メモリのみ） ---------- */
  var IDB_NAME = 'kanji_machigai_allinone', IDB_STORE = 'kv', IDB_KEY = 'importedPool';
  function idbOpen() {
    return new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error('no idb')); return; }
      var req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = function () { req.result.createObjectStore(IDB_STORE); };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }
  function idbGet() {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(IDB_STORE, 'readonly');
        var req = tx.objectStore(IDB_STORE).get(IDB_KEY);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { reject(req.error); };
      });
    });
  }
  function idbSet(value) {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(IDB_STORE, 'readwrite');
        if (value === null) tx.objectStore(IDB_STORE).delete(IDB_KEY);
        else tx.objectStore(IDB_STORE).put(value, IDB_KEY);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }
  function persistImported() {
    // localStorage側の古いコピーが残ると、消したはずのインポートが復活する
    try {
      if (importedPool) localStorage.setItem('kanji_machigai_imported_pool_v1', JSON.stringify(importedPool));
      else localStorage.removeItem('kanji_machigai_imported_pool_v1');
    } catch (e) {}
    return idbSet(importedPool).catch(function () {
      try {
        if (importedPool) localStorage.setItem('kanji_machigai_imported_pool_v1', JSON.stringify(importedPool));
        else localStorage.removeItem('kanji_machigai_imported_pool_v1');
        return true;
      } catch (e) { return false; }
    });
  }
  function loadImported() {
    /* 書き出し配布版は埋め込みプールが正（端末の保持分で上書きしない） */
    if (embeddedPool.meta && embeddedPool.meta.exported) return Promise.resolve(null);
    var validPool = function (v) {
      if (!v || !Array.isArray(v.recipes)) return null;
      v.recipes = v.recipes.filter(function (r) {
        return r && r.id && r.char &&
          (r.tier === 'TIER_1_TYPO' || r.tier === 'TIER_2_CALLIGRAPHY') &&
          r._qualityLevel !== 'review' && Array.isArray(r.targetStrokeIndices) &&
          r.targetStrokeIndices.length;
      });
      return v.recipes.length ? v : null;
    };
    return idbGet().catch(function () { return null; }).then(function (v) {
      v = validPool(v);
      if (v) return v;
      try {
        var raw = localStorage.getItem('kanji_machigai_imported_pool_v1');
        return raw ? validPool(JSON.parse(raw)) : null;
      } catch (e) { return null; }
    });
  }

  /* ---------- 学年・コース選択 ---------- */
  var LAUNCHER_KEY = 'kanji_machigai_launcher_v1';
  var state = { grade: 0, tier: 'tier1', currentMode: null };
  try {
    var saved = JSON.parse(localStorage.getItem(LAUNCHER_KEY) || '{}');
    if (typeof saved.grade === 'number') state.grade = saved.grade;
    if (saved.tier === 'tier1' || saved.tier === 'tier2') state.tier = saved.tier;
  } catch (e) {}
  function saveLauncherState() {
    try { localStorage.setItem(LAUNCHER_KEY, JSON.stringify({ grade: state.grade, tier: state.tier })); } catch (e) {}
  }

  var gradeRow = $('gradeRow');
  gradeRow.innerHTML = '';
  [0, 1, 2, 3, 4, 5, 6].forEach(function (g) {
    var b = document.createElement('button');
    b.textContent = g === 0 ? '全学年' : g + '年';
    b.dataset.grade = g;
    if (g === state.grade) b.className = 'on';
    b.addEventListener('click', function () {
      state.grade = g;
      gradeRow.querySelectorAll('button').forEach(function (x) {
        x.className = Number(x.dataset.grade) === g ? 'on' : '';
      });
      saveLauncherState();
      renderPoolInfo();
    });
    gradeRow.appendChild(b);
  });
  $('tierRow').querySelectorAll('button').forEach(function (b) {
    if (b.dataset.tier === state.tier) b.classList.add('on');
    else b.classList.remove('on');
    b.addEventListener('click', function () {
      state.tier = b.dataset.tier;
      $('tierRow').querySelectorAll('button').forEach(function (x) {
        x.classList.toggle('on', x === b);
      });
      saveLauncherState();
      renderPoolInfo();
    });
  });

  function poolCounts() {
    var tierName = state.tier === 'tier2' ? 'TIER_2_CALLIGRAPHY' : 'TIER_1_TYPO';
    var all = expandRecipes();
    var filtered = all.filter(function (r) {
      return r.tier === tierName && (!state.grade || r.grade === state.grade);
    });
    return { total: all.length, filtered: filtered.length };
  }
  function renderPoolInfo() {
    var c = poolCounts();
    $('poolInfo').textContent =
      (state.grade ? state.grade + '年' : '全学年') + '・' +
      (state.tier === 'tier2' ? '教科書体チェック' : 'まちがい漢字') +
      '：' + c.filtered + '問';
    var meta = activePool.meta || {};
    $('dataInfo').textContent = meta.source === 'imported'
      ? '問題プール ' + c.total + '問（内蔵' + meta.embeddedCount + '＋インポート' + meta.importedCount + '）'
      : '問題プール ' + c.total + '問（自動検品済みの全問を内蔵）';
    $('teacherPoolInfo').textContent =
      '現在の問題プール：' + c.total + '問' +
      (meta.source === 'imported'
        ? '（内蔵' + meta.embeddedCount + '問＋インポート' + meta.importedCount + '問を合成）'
        : '（自動検品済みの全問を内蔵。幾何基準の自動判定を含む）') +
      '／赤ペン先生の短文セット' + (activePool.sets || []).length + '冊';
  }

  /* ---------- モードカード ---------- */
  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function renderCards() {
    var records = Core.loadModeRecords();
    var area = $('cardArea');
    area.innerHTML = '';
    var rows = [MODES.slice(0, 3), MODES.slice(3, 5)];
    rows.forEach(function (rowModes) {
      var row = document.createElement('div');
      row.className = 'cardRow';
      rowModes.forEach(function (m, i) {
        var rec = records[m.key];
        var recordText = rec && rec.plays
          ? '🏆 ベスト：' + rec.bestLabel + '（' + rec.plays + '回プレイ）'
          : 'まだ記録がないよ。挑戦してみよう！';
        var card = document.createElement('button');
        card.className = 'modeCard c' + (MODES.indexOf(m) + 1);
        card.dataset.mode = m.key;
        card.innerHTML =
          '<span class="icon">' + m.icon + '</span>' +
          '<span class="title">' + escapeHtml(m.title) + '</span>' +
          '<span class="desc">' + escapeHtml(m.desc) + '</span>' +
          '<span class="record">' + escapeHtml(recordText) + '</span>';
        card.addEventListener('click', function () { launchMode(m.key); });
        row.appendChild(card);
      });
      area.appendChild(row);
    });
  }

  /* ---------- モード起動（内蔵ソースから単体HTMLを生成して表示） ---------- */
  function replaceAll(text, marker, value) {
    return text.split(marker).join(value);
  }
  function jsonForScript(value) {
    return JSON.stringify(value).replace(/</g, '\\u003c');
  }
  function buildModeHTML(modeKey) {
    var src = modeSources[modeKey];
    if (!src) return '';
    /* プールは親画面の展開済みキャッシュを参照渡しする（4,912件を
     * srcdocへ直列化して再解析させると起動が約0.7秒かかるため）。
     * モード側はレシピオブジェクトを書き換えない（RecipeStoreは自前の
     * 配列に参照を入れるだけ）ので共有して安全。 */
    var dataJs = 'window.__EMBEDDED_RECIPES__ = ' +
      '(window.parent && window.parent.__allInOne)' +
      ' ? window.parent.__allInOne.expandRecipes() : [];';
    if (modeKey === 'mode3') {
      dataJs += '\nwindow.__EMBEDDED_SETS__ = ' +
        '(window.parent && window.parent.__allInOne)' +
        ' ? window.parent.__allInOne.getActivePool().sets : [];';
      dataJs += '\nwindow.__KANJI_STROKES__ = ' +
        '(window.parent && window.parent.__allInOne)' +
        ' ? window.parent.__allInOne.getActivePool().strokes : {};';
    }
    var html = src.template;
    html = replaceAll(html, '/*__EMBEDDED_DATA__*/', dataJs);
    html = replaceAll(html, '/*__CORE_JS__*/', modeSources.__core || '');
    html = replaceAll(html, '/*__APP_JS__*/', src.app);
    return html;
  }

  var frame = $('modeFrame');
  function applyLaunchFilter(modeKey, overrideMode) {
    var doc = frame.contentDocument;
    if (!doc) return;
    var modeBtn = doc.querySelector(
      '#modeRow button[data-mode="' + (overrideMode || state.tier) + '"],' +
      '#courseRow button[data-mode="' + (overrideMode || state.tier) + '"]');
    if (modeBtn && !modeBtn.classList.contains('on')) modeBtn.click();
    var gradeBtn = doc.querySelector('#gradeRow button[data-grade="' + state.grade + '"]');
    if (gradeBtn && !gradeBtn.classList.contains('on')) gradeBtn.click();
    try { frame.contentWindow.focus(); } catch (e) {}
  }
  function launchMode(modeKey, overrideMode) {
    /* モードiframe内の読み上げ自動再生制限対策: 操作済みフラグを渡す */
    try { sessionStorage.setItem('kanji_machigai_user_gesture', '1'); } catch (e) {}
    var m = MODES.filter(function (x) { return x.key === modeKey; })[0];
    if (!m) return;
    state.currentMode = modeKey;
    $('modeTitle').textContent = m.icon + ' ' + m.title;
    $('modeFilterInfo').textContent =
      (state.grade ? state.grade + '年' : '全学年') + '・' +
      (overrideMode === 'weak' ? 'にがてリベンジ'
        : state.tier === 'tier2' ? '教科書体チェック' : 'まちがい漢字');
    $('homeView').classList.add('hidden');
    $('modeView').classList.remove('hidden');
    fitStage();
    frame.onload = function () { applyLaunchFilter(modeKey, overrideMode); };
    frame.srcdoc = buildModeHTML(modeKey);
  }
  $('homeBtn').addEventListener('click', function () {
    frame.onload = null;
    frame.removeAttribute('srcdoc');
    state.currentMode = null;
    $('modeView').classList.add('hidden');
    $('homeView').classList.remove('hidden');
    renderCards();
    renderPoolInfo();
  });

  /* ---------- 図鑑 ---------- */
  function loadProgress() {
    try { return JSON.parse(localStorage.getItem('kanji_machigai_progress_v1') || '{}'); }
    catch (e) { return {}; }
  }
  var resetArmed = false;
  function renderZukan() {
    var progress = loadProgress();
    var records = Core.loadModeRecords();
    var byId = {};
    expandRecipes().forEach(function (r) { byId[r.id] = r; });
    var cleared = {}, weak = {};
    Object.keys(progress).forEach(function (id) {
      var r = byId[id], p = progress[id];
      if (!r) return;
      if (p.correct > 0) cleared[r.char] = r.grade;
      if (p.weak) weak[r.char] = r.grade;
    });
    var clearedChars = Object.keys(cleared).sort(function (a, b) { return cleared[a] - cleared[b]; });
    var weakChars = Object.keys(weak).sort(function (a, b) { return weak[a] - weak[b]; });
    var attempted = Object.keys(progress).length;

    var html = '<p class="summaryLine">挑戦した問題：' + attempted + '問 ／ ' +
      'クリア済みの漢字：' + clearedChars.length + '字 ／ にがてな漢字：' + weakChars.length + '字</p>';
    html += '<div><h3>モード別の記録</h3><table class="recordTable">' +
      '<tr><th>モード</th><th>プレイ回数</th><th>ベスト記録</th><th>最高コンボ</th></tr>';
    MODES.forEach(function (m) {
      var rec = records[m.key];
      html += '<tr><td>' + m.icon + ' ' + escapeHtml(m.title) + '</td>' +
        '<td>' + (rec ? rec.plays + '回' : '—') + '</td>' +
        '<td>' + (rec && rec.bestLabel ? escapeHtml(rec.bestLabel) : 'まだ記録なし') + '</td>' +
        '<td>' + (rec && rec.bestCombo ? rec.bestCombo : '—') + '</td></tr>';
    });
    html += '</table></div>';
    html += '<div><h3>クリア済みスタンプ</h3>' +
      (clearedChars.length
        ? '<div class="chipRow">' + clearedChars.map(function (c) {
            return '<span class="chip">' + escapeHtml(c) + '<span class="stamp">💮</span></span>';
          }).join('') + '</div>'
        : '<p class="emptyNote">まだクリアした漢字がないよ。モードで遊んでスタンプを集めよう！</p>') +
      '</div>';
    html += '<div><h3>にがて漢字マーク</h3>' +
      (weakChars.length
        ? '<div class="chipRow">' + weakChars.map(function (c) {
            return '<span class="chip weak">' + escapeHtml(c) + '<span class="stamp">⚠</span></span>';
          }).join('') + '</div>' +
          '<div class="btnLine" style="margin-top:12px">' +
          '<button class="bigBtn" id="weakRevengeBtn">⚔ にがてリベンジを始める（画タップ）</button></div>'
        : '<p class="emptyNote">にがてな漢字はないよ。その調子！</p>') +
      '</div>';
    html += '<div class="btnLine"><button class="bigBtn danger" id="resetAllBtn">' +
      (resetArmed ? '本当に全部リセットする？もう一度押してね' : '記録を全部リセットする') +
      '</button></div>';
    $('zukanBody').innerHTML = html;

    var revenge = $('weakRevengeBtn');
    if (revenge) revenge.addEventListener('click', function () {
      $('zukanModal').classList.add('hidden');
      launchMode('mode1', 'weak');
    });
    $('resetAllBtn').addEventListener('click', function () {
      if (!resetArmed) { resetArmed = true; renderZukan(); return; }
      resetArmed = false;
      try {
        localStorage.removeItem('kanji_machigai_progress_v1');
        localStorage.removeItem('kanji_machigai_mode4_best_v1');
        localStorage.removeItem('kanji_machigai_mode5_best_v1');
      } catch (e) {}
      Core.resetModeRecords();
      renderZukan();
      renderCards();
    });
  }
  $('zukanBtn').addEventListener('click', function () {
    resetArmed = false;
    renderZukan();
    $('zukanModal').classList.remove('hidden');
  });

  /* ---------- 先生用設定：インポート ---------- */
  $('teacherBtn').addEventListener('click', function () {
    renderPoolInfo();
    $('teacherModal').classList.remove('hidden');
  });
  document.querySelectorAll('[data-close]').forEach(function (b) {
    b.addEventListener('click', function () { $(b.dataset.close).classList.add('hidden'); });
  });

  function countRawTiers(json, counts) {
    var list = Array.isArray(json) ? json : (json && json.recipes) || [];
    list.forEach(function (r) { if (r && r.tier === 'EXEMPT') counts.exempt++; });
  }
  function importFiles(files) {
    var counts = { files: 0, added: 0, replaced: 0, review: 0, exempt: 0, failed: 0 };
    var baseStrokes = Object.assign({}, importedPool ? importedPool.baseStrokes : {});
    var byId = {};
    var recipes = importedPool ? importedPool.recipes.slice() : [];
    recipes.forEach(function (r) { byId[r.id] = r; });
    var chain = Promise.resolve();
    Array.prototype.forEach.call(files, function (f) {
      chain = chain.then(function () {
        return f.text().then(function (text) {
          var json = JSON.parse(text);
          counts.files++;
          countRawTiers(json, counts);
          Core.extractRecipes(json).forEach(function (r) {
            if (r._qualityLevel === 'review') { counts.review++; return; }
            var compact = compactRecipe(r, baseStrokes);
            if (byId[compact.id]) {
              recipes[recipes.indexOf(byId[compact.id])] = compact;
              counts.replaced++;
            } else { recipes.push(compact); counts.added++; }
            byId[compact.id] = compact;
          });
        }).catch(function () { counts.failed++; });
      });
    });
    return chain.then(function () {
      importedPool = { recipes: recipes, baseStrokes: baseStrokes };
      refreshActivePool();
      return persistImported().then(function (persisted) {
        $('teacherStatus').textContent =
          counts.files + 'ファイルから ' + counts.added + '問をインポートしました' +
          (counts.replaced ? '（同じIDの' + counts.replaced + '問は置き換え）' : '') +
          '（要検品' + counts.review + '問・EXEMPT' + counts.exempt + '問は安全ガードで除外' +
          (counts.failed ? '／読めなかったファイル' + counts.failed + '件' : '') + '）。' +
          '現在のプールは' + expandRecipes().length + '問です。' +
          ((embeddedPool.meta && embeddedPool.meta.exported)
            ? '書き出し配布版では保持されないため、今回の起動中のみ有効です。'
            : persisted ? 'この端末に保持しました。' : '端末への保持に失敗したため、今回の起動中のみ有効です。');
        return counts;
      });
    });
  }
  $('importBtn').addEventListener('click', function () { $('importInput').click(); });
  $('importInput').addEventListener('change', function (e) {
    if (e.target.files.length) importFiles(e.target.files);
    e.target.value = '';
  });
  var dropZone = $('dropZone');
  ['dragenter', 'dragover'].forEach(function (ev) {
    dropZone.addEventListener(ev, function (e) { e.preventDefault(); dropZone.classList.add('over'); });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    dropZone.addEventListener(ev, function (e) { e.preventDefault(); dropZone.classList.remove('over'); });
  });
  dropZone.addEventListener('drop', function (e) {
    if (e.dataTransfer && e.dataTransfer.files.length) importFiles(e.dataTransfer.files);
  });
  $('clearImportBtn').addEventListener('click', function () {
    importedPool = null;
    refreshActivePool();
    persistImported().then(function () {
      $('teacherStatus').textContent = 'インポートを消しました。内蔵プール（' +
        expandRecipes().length + '問）に戻りました。';
    });
  });

  /* ---------- セルフビルド書き出し ---------- */
  function buildExportHTML() {
    var pool = JSON.parse(JSON.stringify(activePool));
    pool.meta = Object.assign({}, pool.meta, { exported: true, exportedAt: new Date().toISOString() });
    var doc = new DOMParser().parseFromString(
      '<!DOCTYPE html>\n' + document.documentElement.outerHTML, 'text/html');
    doc.querySelectorAll('[data-edu-feedback], [data-edu-feedback-loader]').forEach(function (el) { el.remove(); });
    var poolEl = doc.getElementById('embeddedPool');
    poolEl.textContent = JSON.stringify(pool).replace(/</g, '\\u003c');
    var frameEl = doc.getElementById('modeFrame');
    if (frameEl) frameEl.removeAttribute('srcdoc');
    doc.getElementById('modeView').classList.add('hidden');
    doc.getElementById('homeView').classList.remove('hidden');
    doc.getElementById('zukanModal').classList.add('hidden');
    doc.getElementById('teacherModal').classList.add('hidden');
    var stageEl = doc.getElementById('stage');
    stageEl.removeAttribute('style');
    ['gradeRow', 'zukanBody', 'cardArea'].forEach(function (id) {
      var elx = doc.getElementById(id);
      if (elx) elx.innerHTML = '';
    });
    var statusEl = doc.getElementById('teacherStatus');
    if (statusEl) statusEl.textContent = '';
    var exportEl = doc.getElementById('exportStatus');
    if (exportEl) exportEl.textContent = '';
    return '<!DOCTYPE html>\n' + doc.documentElement.outerHTML;
  }
  $('exportBtn').addEventListener('click', function () {
    var html = buildExportHTML();
    var blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'kanji_master_all_in_one.html';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    $('exportStatus').textContent = '配布用HTMLを書き出しました（' +
      Math.round(html.length / 1024) + 'KB／問題プール' + expandRecipes().length +
      '問を埋め込み）。単体で開いて全5モードが動きます。';
  });

  /* ---------- 画面フィット（1366×768基準、iPad横1024×768等へ均一縮小） ----------
     innerWidth/innerHeight はレイアウトビューポートで、スマホのアドレスバー等の
     ブラウザUIがあると実際に見えている範囲（visualViewport）とずれてはみ出す。
     visualViewport 基準で縮小率と配置（px）を計算する。ピンチズーム中は追従しない。 */
  function fitStage() {
    var vv = window.visualViewport;
    if (vv && vv.scale > 1.01) return;
    var w = vv ? vv.width : window.innerWidth;
    var h = vv ? vv.height : window.innerHeight;
    var x = vv ? vv.pageLeft : 0;
    var y = vv ? vv.pageTop : 0;
    var scale = Math.min(w / 1366, h / 768);
    var stage = $('stage');
    stage.style.transform = 'translate(' + (x + (w - 1366 * scale) / 2) + 'px,' +
      (y + (h - 768 * scale) / 2) + 'px) scale(' + scale + ')';
    /* モードiframeは上部バー分だけ縮小して1画面に収める */
    var wrap = $('frameWrap');
    var availH = 768 - 48 - 24;
    var fScale = availH / 768;
    frame.style.transform = 'scale(' + fScale + ')';
    frame.style.left = ((1366 - 48 - 1366 * fScale) / 2) + 'px';
    wrap.style.height = availH + 'px';
  }
  window.addEventListener('resize', fitStage);
  window.addEventListener('orientationchange', function () {
    fitStage(); setTimeout(fitStage, 300);
  });
  if (window.visualViewport) {
    visualViewport.addEventListener('resize', fitStage);
    visualViewport.addEventListener('scroll', fitStage);
  }
  window.addEventListener('pageshow', fitStage);
  window.addEventListener('load', fitStage);
  requestAnimationFrame(fitStage);
  setTimeout(fitStage, 300);

  /* ---------- 初期化 ---------- */
  renderCards();
  renderPoolInfo();
  fitStage();
  loadImported().then(function (pool) {
    if (pool && pool.recipes && pool.recipes.length) {
      importedPool = pool;
      refreshActivePool();
    }
  });

  /* 検証用フック（headless Chromium 操作検証で使う） */
  window.__allInOne = {
    state: state, launchMode: launchMode, expandRecipes: expandRecipes,
    importFiles: importFiles, buildExportHTML: buildExportHTML,
    buildModeHTML: buildModeHTML,
    getActivePool: function () { return activePool; },
    getImportedPool: function () { return importedPool; }
  };
})();
