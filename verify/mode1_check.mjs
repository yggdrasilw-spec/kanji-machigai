#!/usr/bin/env node
/* Phase 3 工程1「画タップ」ブラウザ検証（headless Chromium / CDP直叩き、外部依存なし）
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
const HTML = path.join(ROOT, 'dist', 'mode1_stroke_tap.html');
const CHROME = process.argv[2] ||
  `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell`;
const PORT = 9232;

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
  `--remote-debugging-port=${PORT}`, '--user-data-dir=/tmp/kanji-mode1-chrome',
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
  const tapStroke = async (index) => {
    await evaluate(`(() => {
      const hits = [...document.querySelectorAll('#kanjiBox svg [data-index]')]
        .filter(e => e.getAttribute('stroke') === 'transparent' || e.tagName === 'circle');
      const t = hits.find(e => Number(e.dataset.index) === ${index});
      t.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    })()`);
    await sleep(150);
  };

  /* --- 初期表示・内蔵データ --- */
  check(await evaluate(`document.title.includes('画タップ')`), 'タイトル表示');
  const layout = await evaluate(`[innerWidth, innerHeight, document.documentElement.scrollWidth, document.documentElement.scrollHeight]`);
  check(layout[0] === 1366 && layout[1] === 768 && layout[2] <= 1366 && layout[3] <= 768,
    '1366x768・ページスクロールなし', JSON.stringify(layout));
  const embedded = await evaluate(`(() => {
    const rs = window.__mode1.store.recipes;
    return { n: rs.length,
      engines: [...new Set(rs.map(r => r.engineId))].length,
      review: rs.filter(r => r._qualityLevel === 'review').length,
      tier2: rs.filter(r => r.tier === 'TIER_2_CALLIGRAPHY').length,
      chars: [...new Set(rs.map(r => r.char))].length };
  })()`);
  check(embedded.n >= 15 && embedded.engines >= 10, '内蔵サンプル15字以上・主要パターン網羅', JSON.stringify(embedded));
  check(embedded.review === 0, '要検品（review）は内蔵されていない');
  await screenshot('11_mode1_initial.png');

  /* --- 決定的な出題で3段階ヒント→修復（作・1点集中） --- */
  await evaluate(`(() => {
    const m = window.__mode1;
    const saku = m.store.recipes.find(r => r.char === '作' && r.engineId === 'E_TSUKURI_ONE_POINT');
    const inu = m.store.recipes.find(r => r.char === '犬' && r.engineId === 'E_DOT_ADD_REMOVE');
    m.state.queue = [saku, inu]; m.state.qIndex = 0;
    m.state.results = []; m.state.combo = 0; m.state.firstTryCount = 0;
    m.nextQuestion();
  })()`);
  await sleep(200);
  const target = await evaluate(`window.__mode1.state.recipe.targetStrokeIndices[0]`);
  const wrong = await evaluate(`(() => {
    const t = window.__mode1.state.recipe.targetStrokeIndices;
    return [...Array(window.__mode1.state.recipe.mistakeStrokes.length).keys()]
      .find(i => !t.includes(i));
  })()`);
  await tapStroke(wrong);
  check(await evaluate(`document.getElementById('hintText').textContent.includes('そこは 合っているよ')`),
    '誤タップ1回目：部分ヒント');
  await tapStroke(wrong);
  check(await evaluate(`document.getElementById('hintText').textContent.includes('注目')`),
    '誤タップ2回目：カテゴリーヒント');
  await tapStroke(wrong);
  check(await evaluate(`window.__mode1.state.revealed === true`), '誤タップ3回目：正解画を提示');
  await screenshot('12_mode1_reveal.png');
  await tapStroke(target);
  await sleep(800);
  check(await evaluate(`window.__mode1.state.solved && window.__mode1.state.morph === 0 &&
    !document.getElementById('nextBtn').disabled`), '正解タップ→morph修復完了・つぎへ有効');
  check(await evaluate(`document.getElementById('message').textContent.length > 5`), '1行解説表示');
  await screenshot('13_mode1_correct.png');
  check(await evaluate(`!!localStorage.getItem('kanji_machigai_progress_v1')`), '進捗がlocalStorageに保存');

  /* --- 点忘れタップ（犬） --- */
  await evaluate(`document.getElementById('nextBtn').click()`);
  await sleep(300);
  check(await evaluate(`window.__mode1.state.recipe.char === '犬' &&
    !!document.querySelector('#kanjiBox svg circle')`), '点忘れ：透明円ヒットエリアあり');
  const inuTarget = await evaluate(`window.__mode1.state.recipe.targetStrokeIndices[0]`);
  await tapStroke(inuTarget);
  await sleep(800);
  check(await evaluate(`window.__mode1.state.solved === true`), '点忘れ位置タップで正解・修復');

  /* --- Tier2隔離・学年フィルタ --- */
  await evaluate(`document.querySelector('#modeRow button[data-mode="tier2"]').click()`);
  await sleep(300);
  check(await evaluate(`window.__mode1.pool().every(r => r.tier === 'TIER_2_CALLIGRAPHY') &&
    window.__mode1.pool().length > 0`), 'Tier2は上級モードに隔離');
  await evaluate(`document.querySelector('#modeRow button[data-mode="tier1"]').click()`);
  await sleep(200);
  check(await evaluate(`window.__mode1.pool().every(r => r.tier === 'TIER_1_TYPO')`),
    'Tier1モードにTier2が混ざらない');
  await evaluate(`document.querySelector('#gradeRow button[data-grade="1"]').click()`);
  await sleep(200);
  check(await evaluate(`window.__mode1.pool().every(r => r.grade === 1) &&
    window.__mode1.pool().length >= 10`), '学年フィルタ（1年）');

  /* --- にがてリベンジ（作は誤タップ済みで苦手フラグ） --- */
  await evaluate(`document.querySelector('#gradeRow button[data-grade="0"]').click()`);
  await evaluate(`document.querySelector('#modeRow button[data-mode="weak"]').click()`);
  await sleep(300);
  check(await evaluate(`window.__mode1.pool().length >= 1 &&
    window.__mode1.pool().every(r => window.__mode1.store.isWeak(r.id))`), 'にがてリベンジ出題');

  /* --- 外部JSON読込（Phase 2形式・reviewは出題除外） --- */
  const grade2 = fs.readFileSync(path.join(ROOT, 'data/recipes/grade2.json'), 'utf8');
  const before = await evaluate(`window.__mode1.store.recipes.length`);
  await evaluate(`window.__mode1.store.loadJSON(${grade2})`);
  const after = await evaluate(`(() => {
    const m = window.__mode1;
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
