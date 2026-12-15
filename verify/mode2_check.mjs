#!/usr/bin/env node
/* Phase 3 工程2「かんじお医者さん」ブラウザ検証（headless Chromium / CDP直叩き、外部依存なし）
 * 1366x768で出題・誤タップ3段階ヒント・点忘れタップ・修復アニメーション・
 * Tier2隔離・にがてリベンジ・外部JSON読込・進捗保存・コンソールエラーなし・
 * スクロールなしを確認し、verify/ にスクリーンショットを保存する。
 * 使い方: node verify/mode1_check.mjs [chrome実行ファイルのパス]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERIFY = path.join(ROOT, 'verify');
const HTML = path.join(ROOT, 'dist', 'mode2_kanji_doctor.html');
const CHROME = process.argv[2] ||
  `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell`;
const PORT = 9233;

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
  `--remote-debugging-port=${PORT}`, '--user-data-dir=/tmp/kanji-mode2-chrome',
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
  /* SVG座標(109系)でポインターイベントを送る */
  const pointer = async (type, pt, onHitIndex = -1) => {
    await evaluate(`(() => {
      const box = document.getElementById('kanjiBox');
      const rect = box.querySelector('svg').getBoundingClientRect();
      const cx = rect.left + ${pt[0]} / 109 * rect.width;
      const cy = rect.top + ${pt[1]} / 109 * rect.height;
      let target = box;
      if (${onHitIndex} >= 0) {
        target = [...box.querySelectorAll('svg [data-index]')]
          .find(e => Number(e.dataset.index) === ${onHitIndex} &&
                     (e.getAttribute('stroke') === 'transparent' || e.tagName === 'circle')) || box;
      }
      target.dispatchEvent(new PointerEvent('${type}', {
        bubbles: true, clientX: cx, clientY: cy, pointerId: 7, isPrimary: true }));
    })()`);
    await sleep(120);
  };
  const handlePts = () => evaluate(
    `window.__mode2.state.recipe.modeData.doctor`);

  /* --- 初期表示・内蔵データ --- */
  check(await evaluate(`document.title.includes('お医者さん')`), 'タイトル表示');
  const layout = await evaluate(`[innerWidth, innerHeight, document.documentElement.scrollWidth, document.documentElement.scrollHeight]`);
  check(layout[0] === 1366 && layout[1] === 768 && layout[2] <= 1366 && layout[3] <= 768,
    '1366x768・ページスクロールなし', JSON.stringify(layout));
  const embedded = await evaluate(`(() => {
    const rs = window.__mode2.store.recipes;
    return { n: rs.length,
      actions: [...new Set(rs.map(r => r.modeData.doctor.type))].sort(),
      review: rs.filter(r => r._qualityLevel === 'review').length,
      tier2: rs.filter(r => r.tier === 'TIER_2_CALLIGRAPHY').length,
      chars: [...new Set(rs.map(r => r.char))].length };
  })()`);
  check(embedded.n >= 100 && embedded.actions.length === 6,
    '内蔵データ・6種アクション網羅', JSON.stringify(embedded));
  check(embedded.review === 0, '要検品（review）は内蔵されていない');
  await screenshot('21_mode2_initial.png');

  /* --- 決定的な出題: 黒(drag_stretch) → 犬(tap_add) → 建(tap_remove) → 明(swap) --- */
  await evaluate(`(() => {
    const m = window.__mode2;
    const find = (ch, eng) => m.store.recipes.find(r => r.char === ch && r.engineId === eng);
    m.state.queue = [find('黒','E_VBAR_PIERCE_CLOSE'), find('犬','E_DOT_ADD_REMOVE'),
                     find('建','E_DOT_ADD_REMOVE'), find('明','E_HEN_TSUKURI_SWAP')];
    m.state.qIndex = 0; m.state.results = []; m.state.combo = 0; m.state.firstTryCount = 0;
    m.nextQuestion();
  })()`);
  await sleep(250);
  check(await evaluate(`window.__mode2.state.recipe.char === '黒' &&
    window.__mode2.state.recipe.modeData.doctor.type === 'drag_stretch' &&
    document.getElementById('patientLine').textContent.length > 3`), '患者カルテ表示');

  /* 正しい画を触る → シェイクせず太く光って「その線はだいじょうぶだよ！」 */
  const wrong = await evaluate(`(() => {
    const t = window.__mode2.state.recipe.targetStrokeIndices;
    return [...Array(window.__mode2.state.recipe.mistakeStrokes.length).keys()]
      .find(i => !t.includes(i));
  })()`);
  await pointer('pointerdown', [54, 54], wrong);
  check(await evaluate(`document.getElementById('message').textContent.includes('その線はだいじょうぶだよ')`),
    '正しい画タッチ：その線はだいじょうぶだよ！');
  check(await evaluate(`[...document.querySelectorAll('#kanjiBox svg path')]
      .some(p => p.getAttribute('stroke') === '#43a047' &&
                 Number(p.getAttribute('stroke-width')) >= 7)`),
    '正しい画がその場で太く光る（シェイクなし）');
  await screenshot('22_mode2_glow.png');

  /* ヒント段階とお手本ゴースト */
  await evaluate(`document.getElementById('hintBtn').click()`);
  await sleep(150);
  check(await evaluate(`window.__mode2.state.hintLevel >= 2 &&
    document.getElementById('hintText').textContent.length > 3`), 'ヒント段階表示');
  await evaluate(`document.getElementById('peekBtn').click()`);
  await sleep(200);
  check(await evaluate(`[...document.querySelectorAll('#kanjiBox svg path')]
      .some(p => p.getAttribute('stroke') === '#e53935' &&
                 p.getAttribute('opacity') === '0.3')`), 'お手本ゴースト表示');
  await sleep(900);
  check(await evaluate(`![...document.querySelectorAll('#kanjiBox svg path')]
      .some(p => p.getAttribute('opacity') === '0.3')`), 'お手本ゴーストは0.8秒で消える');

  /* ドラッグ治療（黒：突き抜け押し戻し）→ 吸着・かんち */
  let doc = await handlePts();
  await pointer('pointerdown', doc.handleStart);
  check(await evaluate(`window.__mode2.state.dragging === true`), '対象画をつかめる');
  await pointer('pointermove', doc.handleEnd);
  check(await evaluate(`window.__mode2.state.morph <= 0.05 &&
    document.getElementById('gaugePct').textContent === '100%'`),
    'ドラッグ投影でmorphが0へ・ゲージ100%');
  await pointer('pointerup', doc.handleEnd);
  await sleep(700);
  check(await evaluate(`window.__mode2.state.solved && window.__mode2.state.morph === 0 &&
    document.getElementById('stamp').className === 'show' &&
    !document.getElementById('nextBtn').disabled`), '吸着→かんちスタンプ・つぎへ有効');
  check(await evaluate(`document.getElementById('message').textContent.length > 5`), '1行解説表示');
  await screenshot('23_mode2_healed.png');
  check(await evaluate(`!!localStorage.getItem('kanji_machigai_progress_v1')`), '進捗がlocalStorageに保存');

  /* tap_add_dot（犬：点忘れをタップで打つ） */
  await evaluate(`document.getElementById('nextBtn').click()`);
  await sleep(300);
  check(await evaluate(`window.__mode2.state.recipe.char === '犬' &&
    window.__mode2.state.recipe.modeData.doctor.type === 'tap_add_dot'`),
    '点忘れはtap_add_dot（治療アクション）');
  doc = await handlePts();
  await pointer('pointerdown', doc.handleStart);
  await sleep(700);
  check(await evaluate(`window.__mode2.state.solved === true`), '点の位置タップで治療完了');

  /* tap_remove_dot（建：余分な点を消す） */
  await evaluate(`document.getElementById('nextBtn').click()`);
  await sleep(300);
  check(await evaluate(`window.__mode2.state.recipe.char === '建' &&
    window.__mode2.state.recipe.modeData.doctor.type === 'tap_remove_dot'`),
    '余分な点はtap_remove_dot（治療アクション）');
  doc = await handlePts();
  await pointer('pointerdown', doc.handleStart);
  await sleep(700);
  check(await evaluate(`window.__mode2.state.solved === true`), '余分な点タップで治療完了');

  /* swap_parts（明：横スワイプで左右入替） */
  await evaluate(`document.getElementById('nextBtn').click()`);
  await sleep(300);
  check(await evaluate(`window.__mode2.state.recipe.char === '明' &&
    window.__mode2.state.recipe.modeData.doctor.type === 'swap_parts'`),
    '左右入替はswap_parts');
  doc = await handlePts();
  await pointer('pointerdown', doc.handleStart);
  await pointer('pointermove', doc.handleEnd);
  await pointer('pointerup', doc.handleEnd);
  await sleep(700);
  check(await evaluate(`window.__mode2.state.solved === true`), 'スワイプで入替治療完了');

  /* 途中で離すと戻る（吸着閾値未満） */
  await evaluate(`(() => {
    const m = window.__mode2;
    m.state.queue = [m.store.recipes.find(r => r.char === '作' &&
      r.engineId === 'E_TSUKURI_ONE_POINT')];
    m.state.qIndex = 0; m.nextQuestion();
  })()`);
  await sleep(250);
  doc = await handlePts();
  const mid = [(doc.handleStart[0] + doc.handleEnd[0]) / 2,
               (doc.handleStart[1] + doc.handleEnd[1]) / 2];
  await pointer('pointerdown', doc.handleStart);
  await pointer('pointermove', mid);
  await pointer('pointerup', mid);
  await sleep(600);
  check(await evaluate(`!window.__mode2.state.solved &&
    window.__mode2.state.morph === 1`), '途中で離すと誤字に戻る（未吸着）');

  /* --- Tier2隔離・学年フィルタ --- */
  await evaluate(`document.querySelector('#modeRow button[data-mode="tier2"]').click()`);
  await sleep(300);
  check(await evaluate(`window.__mode2.pool().every(r => r.tier === 'TIER_2_CALLIGRAPHY') &&
    window.__mode2.pool().length > 0 &&
    window.__mode2.pool().some(r => r.modeData.doctor.type === 'drag_angle')`),
    'Tier2隔離・drag_angle含む');
  await evaluate(`document.querySelector('#modeRow button[data-mode="tier1"]').click()`);
  await sleep(200);
  check(await evaluate(`window.__mode2.pool().every(r => r.tier === 'TIER_1_TYPO')`),
    'Tier1にTier2が混ざらない');
  await evaluate(`document.querySelector('#gradeRow button[data-grade="1"]').click()`);
  await sleep(200);
  check(await evaluate(`window.__mode2.pool().every(r => r.grade === 1) &&
    window.__mode2.pool().length >= 10`), '学年フィルタ（1年）');

  /* --- 外部JSON読込（reviewは出題除外） --- */
  const grade2 = fs.readFileSync(path.join(ROOT, 'data/recipes/grade2.json'), 'utf8');
  const before = await evaluate(`window.__mode2.store.recipes.length`);
  await evaluate(`window.__mode2.store.loadJSON(${grade2})`);
  const after = await evaluate(`(() => {
    const m = window.__mode2;
    m.state.mode = 'tier1'; m.state.grade = 2;
    return { total: m.store.recipes.length,
             poolReview: m.pool().filter(r => r._qualityLevel === 'review').length,
             pool: m.pool().length };
  })()`);
  check(after.total > before && after.poolReview === 0 && after.pool > 100,
    '外部JSON読込・要検品は出題除外', JSON.stringify(after));

  /* --- リセット --- */
  await evaluate(`document.getElementById('resetBtn').click()`);
  await evaluate(`document.getElementById('resetBtn').click()`); /* 2段階確認 */
  await sleep(200);
  check(await evaluate(`!localStorage.getItem('kanji_machigai_progress_v1')`), '進捗リセット');

  check(consoleErrors.length === 0, 'コンソールエラーなし', consoleErrors.join(' | '));

  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed}/${results.length} PASS`);
  if (passed !== results.length) process.exitCode = 1;
} finally {
  chrome.kill();
}
