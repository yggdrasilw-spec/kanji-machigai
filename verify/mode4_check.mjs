#!/usr/bin/env node
/* Phase 3 工程4「16マス・ニセモノ探し」ブラウザ検証
 * （headless Chromium / CDP直叩き、外部依存なし）
 * 1366x768で 3x3/4x4/5x5/スペシャル3つ探し・正解比較オーバーレイ・
 * お手つき-2秒・エリアヒント解放（10秒）・段階ヒント・解説中タイマー停止・
 * すぐ次へ自動進行/じっくり手動進行・60秒タイムアタック終了・10問RTA完走・
 * ニセモノ図鑑・Tier2隔離・学年フィルタ・外部JSON読込（review除外）・
 * 進捗/ベスト保存とリセット・コンソールエラーなし・スクロールなしを確認し、
 * verify/ にスクリーンショットを保存する。
 * 使い方: node verify/mode4_check.mjs [chrome実行ファイルのパス]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERIFY = path.join(ROOT, 'verify');
const HTML = path.join(ROOT, 'dist', 'mode4_16grid_spot_diff.html');
const CHROME = process.argv[2] ||
  `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell`;
const PORT = 9235;

const results = [];
function check(cond, label, extra = '') {
  results.push({ ok: !!cond, label });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + extra : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 20000, step = 200) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const v = await fn();
    if (v) return v;
    await sleep(step);
  }
  return null;
}

const chrome = spawn(CHROME, [
  '--headless', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
  `--remote-debugging-port=${PORT}`, '--user-data-dir=/tmp/kanji-mode4-chrome',
  '--window-size=1366,768', 'about:blank',
], { stdio: ['ignore', 'pipe', 'pipe'] });
let chromeErr = '';
chrome.stderr.on('data', (d) => { chromeErr += d; });

try {
  const version = await waitFor(async () => {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      return r.ok ? await r.json() : null;
    } catch { return null; }
  }, 15000);
  if (!version) throw new Error('Chromiumが起動しませんでした: ' + chromeErr.slice(-500));

  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let nextId = 1;
  const pending = new Map();
  const consoleErrors = [];
  const eventHandlers = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    } else if (msg.method) {
      for (const h of eventHandlers) h(msg);
    }
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });

  const { targetId } = await send('Target.createTarget', { url: 'file://' + HTML });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const S = (method, params) => send(method, params, sessionId);
  eventHandlers.push((msg) => {
    if (msg.sessionId !== sessionId) return;
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      consoleErrors.push(msg.params.args.map((a) => a.value || a.description || '').join(' '));
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      consoleErrors.push('exception: ' + (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text));
    }
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      consoleErrors.push('log: ' + msg.params.entry.text);
    }
  });
  await S('Page.enable');
  await S('Runtime.enable');
  await S('Log.enable');
  await S('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
  await S('Page.reload', { ignoreCache: true });
  await sleep(1000);

  const evaluate = async (expr) => {
    const r = await S('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) {
      throw new Error('evaluate失敗: ' + expr.slice(0, 120) + ' / ' +
        (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    }
    return r.result.value;
  };
  const screenshot = async (name) => {
    const r = await S('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(VERIFY, name), Buffer.from(r.data, 'base64'));
    console.log('screenshot:', name);
  };
  const tapCellDom = async (expr) => {
    await evaluate(`(() => {
      const m = window.__mode4;
      const i = ${expr};
      document.querySelectorAll('#grid .cell')[i]
        .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 7, isPrimary: true }));
    })()`);
    await sleep(200);
  };

  /* --- 初期表示・内蔵データ --- */
  check(await evaluate(`document.title.includes('ニセモノ探し')`), 'タイトル表示');
  const layout = await evaluate(`[innerWidth, innerHeight, document.documentElement.scrollWidth, document.documentElement.scrollHeight]`);
  check(layout[0] === 1366 && layout[1] === 768 && layout[2] <= 1366 && layout[3] <= 768,
    '1366x768・ページスクロールなし', JSON.stringify(layout));
  const asideBottom = await evaluate(
    `document.querySelector('aside').lastElementChild.getBoundingClientRect().bottom`);
  check(asideBottom <= 740, '右パネルが画面内に収まる', 'bottom=' + asideBottom);
  const embedded = await evaluate(`(() => {
    const rs = window.__mode4.store.recipes;
    return { total: rs.length,
      review: rs.filter(r => r._qualityLevel === 'review').length,
      tier1: rs.filter(r => r.tier === 'TIER_1_TYPO').length,
      tier2: rs.filter(r => r.tier === 'TIER_2_CALLIGRAPHY').length,
      meta: rs.filter(r => r.shortExplanation && r.targetStrokeIndices.length &&
        r.modeData && r.modeData.strokeTap && r.modeData.strokeTap.partPositionHint).length,
      perGrade: [1,2,3,4,5,6].map(g => rs.filter(r => r.grade === g).length) };
  })()`);
  check(embedded.total === 5269 && embedded.tier1 === 4207 && embedded.tier2 === 1062 &&
    embedded.meta === 5269 &&
    JSON.stringify(embedded.perGrade) === JSON.stringify([243, 708, 1029, 1096, 1121, 1072]),
    '内蔵5,269件（品質ok全件・Tier1 4,207/Tier2 1,062）・メタデータ完備', JSON.stringify(embedded));
  check(embedded.review === 0, '要検品（review）は内蔵されていない');
  check(await evaluate(`window.__mode4.state.phase === 'playing' &&
    document.querySelectorAll('#grid .cell').length === 16 &&
    document.querySelectorAll('#grid .cell svg').length === 16 &&
    window.__mode4.state.fakeIndices.length === 1 &&
    window.__mode4.state.remainingMs > 55000`),
    '初期4×4・16マスSVG・ニセモノ1つ・60秒開始');
  await screenshot('41_mode4_initial.png');

  /* じっくり読む（手動進行）に切り替えてから判定系を検証 */
  await evaluate(`document.querySelector('#paceRow button[data-pace="manual"]').click()`);
  await sleep(150);

  /* --- お手つき: -2秒・コンボリセット・責めない文言 --- */
  const miss = await evaluate(`(() => {
    const m = window.__mode4;
    m.state.combo = 3;
    const before = m.state.remainingMs;
    const i = [...Array(16).keys()].find(x => !m.state.fakeIndices.includes(x));
    m.tapCell(i);
    return { diff: before - m.state.remainingMs, combo: m.state.combo,
             msg: document.getElementById('message').textContent,
             missed: document.querySelectorAll('#grid .cell.missed').length };
  })()`);
  check(miss.diff > 1950 && miss.diff < 2300 && miss.combo === 0 &&
    miss.msg.includes('お手つき') && miss.msg.includes('-2秒') && miss.missed === 1,
    'お手つき：-2秒・コンボリセット・表示', JSON.stringify(miss));

  /* --- 正解: 比較オーバーレイ・赤ハイライト・解説・タイマー停止 --- */
  await tapCellDom('m.state.fakeIndices[0]');
  check(await evaluate(`window.__mode4.state.phase === 'compare' &&
    document.getElementById('compareOverlay').className === 'show' &&
    document.querySelectorAll('#compareGood svg path').length > 3 &&
    document.querySelectorAll('#compareBad svg path').length > 3 &&
    document.querySelectorAll('#compareBad svg path[stroke="#e53935"]').length >= 1 &&
    document.getElementById('compareText').textContent.length > 5`),
    '正解比較オーバーレイ（左右SVG・赤ハイライト・解説）');
  const remain1 = await evaluate(`window.__mode4.state.remainingMs`);
  await sleep(600);
  const remain2 = await evaluate(`window.__mode4.state.remainingMs`);
  check(Math.abs(remain1 - remain2) < 50, '解説表示中はタイマーが止まる',
    `${remain1} -> ${remain2}`);
  await screenshot('42_mode4_compare.png');
  await evaluate(`document.getElementById('compareNextBtn').click()`);
  await sleep(200);
  check(await evaluate(`window.__mode4.state.phase === 'playing' &&
    document.getElementById('compareOverlay').className === '' &&
    window.__mode4.state.history.length === 1`),
    'じっくり読む：ボタンで次へ');

  /* --- すぐ次へ（1.2秒自動進行） --- */
  await evaluate(`document.querySelector('#paceRow button[data-pace="auto"]').click()`);
  await tapCellDom('m.state.fakeIndices[0]');
  check(await evaluate(`window.__mode4.state.phase === 'compare'`), '自動進行：比較表示');
  await sleep(1500);
  check(await evaluate(`window.__mode4.state.phase === 'playing' &&
    window.__mode4.state.history.length === 2`),
    'すぐ次へ：1.2秒で自動進行');
  await evaluate(`document.querySelector('#paceRow button[data-pace="manual"]').click()`);

  /* --- グリッド切替 3×3 / 5×5 / スペシャル3つ --- */
  await evaluate(`document.querySelector('#gridRow button[data-grid="3"]').click()`);
  await sleep(200);
  check(await evaluate(`document.querySelectorAll('#grid .cell').length === 9 &&
    window.__mode4.state.fakeIndices.length === 1`), '3×3（9マス・ニセモノ1つ）');
  await evaluate(`document.querySelector('#gridRow button[data-grid="5"]').click()`);
  await sleep(200);
  const cell5 = await evaluate(`(() => {
    const r = document.querySelector('#grid .cell').getBoundingClientRect();
    const g = document.getElementById('grid').getBoundingClientRect();
    return { cells: document.querySelectorAll('#grid .cell').length,
             cellW: r.width, gridBottom: g.bottom };
  })()`);
  check(cell5.cells === 25 && cell5.cellW >= 100 && cell5.gridBottom <= 768,
    '5×5（25マス・マス十分な大きさ・画面内）', JSON.stringify(cell5));
  await evaluate(`document.querySelector('#gridRow button[data-grid="special"]').click()`);
  await sleep(200);
  check(await evaluate(`document.querySelectorAll('#grid .cell').length === 16 &&
    window.__mode4.state.fakeIndices.length === 3`), 'スペシャル4×4（ニセモノ3つ）');
  await tapCellDom('m.state.fakeIndices[0]');
  check(await evaluate(`window.__mode4.state.phase === 'playing' &&
    document.querySelectorAll('#grid .cell.found').length === 1 &&
    document.getElementById('message').textContent.includes('あと2つ')`),
    'スペシャル途中：見つけたマスが光り継続');
  await evaluate(`(() => {
    const m = window.__mode4;
    m.tapCell(m.state.fakeIndices[1]);
    m.tapCell(m.state.fakeIndices[2]);
  })()`);
  await sleep(200);
  check(await evaluate(`window.__mode4.state.phase === 'compare' &&
    document.getElementById('compareTitle').textContent.includes('3つ全部')`),
    'スペシャル：3つ全部で比較表示');

  /* --- エリアヒント解放（10秒）→段階ヒント --- */
  await evaluate(`document.querySelector('#gridRow button[data-grid="4"]').click()`);
  await sleep(200);
  check(await evaluate(`document.getElementById('hintBtn').disabled`),
    'ヒントは開始直後ロック');
  await evaluate(`window.__mode4.state.questionMs = 10001`);
  await sleep(300);
  check(await evaluate(`!document.getElementById('hintBtn').disabled`),
    '10秒経過でエリアヒント解放');
  await evaluate(`document.getElementById('hintBtn').click()`);
  await sleep(150);
  check(await evaluate(`(() => {
    const m = window.__mode4;
    const fake = document.querySelectorAll('#grid .cell')[m.state.fakeIndices[0]];
    return document.querySelectorAll('#grid .cell.areaHint').length >= 4 &&
      fake.classList.contains('areaHint') && m.state.qHintStage === 1;
  })()`), 'エリアヒント：ニセモノの区画が光る');
  await evaluate(`document.getElementById('hintBtn').click()`);
  await sleep(150);
  check(await evaluate(`window.__mode4.state.qHintStage === 2 &&
    window.__mode4.state.hintUses === 2 &&
    document.getElementById('hintText').textContent.includes('注目')`),
    '段階ヒント：部分/カテゴリ表示・使用記録');

  /* --- Tier2隔離・学年フィルタ --- */
  await evaluate(`document.querySelector('#courseRow button[data-mode="tier2"]').click()`);
  await sleep(200);
  check(await evaluate(`window.__mode4.state.recipe.tier === 'TIER_2_CALLIGRAPHY' &&
    window.__mode4.pool().every(r => r.tier === 'TIER_2_CALLIGRAPHY') &&
    document.getElementById('tierBadge').textContent.includes('そっくり書写')`),
    'Tier2隔離（そっくり書写コース）');
  await evaluate(`document.querySelector('#courseRow button[data-mode="tier1"]').click()`);
  await sleep(200);
  check(await evaluate(`window.__mode4.pool().every(r => r.tier === 'TIER_1_TYPO')`),
    'Tier1にTier2が混ざらない');
  await evaluate(`document.querySelector('#gradeRow button[data-grade="1"]').click()`);
  await sleep(200);
  check(await evaluate(`window.__mode4.state.recipe.grade === 1 &&
    window.__mode4.pool().every(r => r.grade === 1)`), '学年フィルタ（1年）');
  await evaluate(`document.querySelector('#gradeRow button[data-grade="0"]').click()`);
  await sleep(200);

  /* --- 10問クリアRTA完走＋ニセモノ図鑑 --- */
  await evaluate(`document.querySelector('#formatRow button[data-format="rta"]').click()`);
  await sleep(200);
  await evaluate(`(() => {
    const m = window.__mode4;
    for (let q = 0; q < 10; q++) {
      m.tapCell(m.state.fakeIndices[0]);
      m.advance();
    }
  })()`);
  await sleep(300);
  check(await evaluate(`window.__mode4.state.phase === 'result' &&
    document.getElementById('resultOverlay').className === 'show' &&
    document.getElementById('resultStats').textContent.includes('10問クリア') &&
    document.getElementById('resultStats').textContent.includes('正確率 100%') &&
    document.querySelectorAll('.zukanCard').length === 10 &&
    document.querySelectorAll('.zukanCard svg').length === 20`),
    'RTA完走・リザルト＋ニセモノ図鑑10枚');
  check(await evaluate(`!!localStorage.getItem('kanji_machigai_progress_v1') &&
    !!localStorage.getItem('kanji_machigai_mode4_best_v1')`),
    '進捗・ベスト記録がlocalStorageに保存');
  await screenshot('43_mode4_result.png');

  /* --- 60秒タイムアタック終了（時間切れ） --- */
  await evaluate(`document.getElementById('againBtn').click()`);
  await sleep(150);
  await evaluate(`document.querySelector('#formatRow button[data-format="attack"]').click()`);
  await sleep(200);
  await evaluate(`window.__mode4.state.remainingMs = 250`);
  await sleep(700);
  check(await evaluate(`window.__mode4.state.phase === 'result' &&
    document.getElementById('resultStats').textContent.includes('60秒で') &&
    window.__mode4.state.history.some(h => !h.solved)`),
    'タイムアタック時間切れ・未発見も図鑑に記録');

  /* --- 外部JSON読込（reviewは出題除外） --- */
  const grade2 = fs.readFileSync(path.join(ROOT, 'data/recipes/grade2.json'), 'utf8');
  const before = await evaluate(`window.__mode4.store.recipes.length`);
  await evaluate(`window.__mode4.store.loadJSON(${grade2})`);
  const after = await evaluate(`(() => {
    const m = window.__mode4;
    m.state.mode = 'tier1'; m.state.grade = 2;
    const p = m.pool();
    return { total: m.store.recipes.length,
             poolReview: p.filter(r => r._qualityLevel === 'review').length,
             poolGrade: p.every(r => r.grade === 2) };
  })()`);
  check(after.total > before && after.poolReview === 0 && after.poolGrade,
    '外部JSON読込・要検品は出題除外', JSON.stringify(after));

  /* --- リセット --- */
  await evaluate(`document.getElementById('resetBtn').click()`);
  await evaluate(`document.getElementById('resetBtn').click()`); /* 2段階確認 */
  await sleep(200);
  check(await evaluate(`!localStorage.getItem('kanji_machigai_progress_v1') &&
    !localStorage.getItem('kanji_machigai_mode4_best_v1')`),
    '進捗・ベスト記録リセット');

  check(consoleErrors.length === 0, 'コンソールエラーなし', consoleErrors.join(' | '));

  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed}/${results.length} PASS`);
  if (passed !== results.length) process.exitCode = 1;
} finally {
  chrome.kill();
}
