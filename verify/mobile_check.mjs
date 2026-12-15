#!/usr/bin/env node
/* スマホ表示検証（敵対的レビュー＋篠崎追加指示）。
 * 統合版・単体mode1〜5・スタジオを 390×844（縦持ち）/ 844×390（横持ち）で開き、
 * 1366×768ステージの均一縮小（レターボックス）ではみ出し・スクロールが無いこと、
 * タッチ操作（画タップ・ドラッグ治療）が破綻しないことを確認する。
 * 使い方: node verify/mobile_check.mjs [chrome実行ファイルのパス]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERIFY = path.join(ROOT, 'verify');
const CHROME = process.argv[2] ||
  `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell`;
const PORT = 9241;
const PAGES = [
  ['統合版', 'index.html'], ['mode1', 'mode1/index.html'], ['mode2', 'mode2/index.html'],
  ['mode3', 'mode3/index.html'], ['mode4', 'mode4/index.html'], ['mode5', 'mode5/index.html'],
  ['スタジオ', 'studio/index.html'],
];
const VIEWPORTS = [[390, 844, '縦持ち'], [844, 390, '横持ち']];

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
  `--remote-debugging-port=${PORT}`, '--user-data-dir=/tmp/kanji-mobile-chrome',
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

  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const S = (method, params) => send(method, params, sessionId);
  eventHandlers.push((msg) => {
    if (msg.sessionId !== sessionId) return;
    if (msg.method === 'Runtime.exceptionThrown') {
      consoleErrors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
    }
  });
  await S('Page.enable');
  await S('Runtime.enable');
  await S('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });

  const evaluate = async (expr) => {
    const r = await S('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) {
      throw new Error('evaluate失敗: ' + expr.slice(0, 120) + ' / ' +
        (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    }
    return r.result.value;
  };
  const openPage = async (file, w, h) => {
    await S('Emulation.setDeviceMetricsOverride', {
      width: w, height: h, deviceScaleFactor: 1, mobile: false,
    });
    await S('Page.navigate', { url: 'file://' + path.join(ROOT, file) });
    await sleep(600);
    await S('Emulation.setDeviceMetricsOverride', {
      width: w, height: h, deviceScaleFactor: 1, mobile: false,
    });
    await sleep(700);
  };
  const touch = async (type, x, y) => {
    await S('Input.dispatchTouchEvent', {
      type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }],
    });
  };

  for (const [w, h, label] of VIEWPORTS) {
    for (const [name, file] of PAGES) {
      await openPage(file, w, h);
      const m = await evaluate(`(() => {
        const stage = document.getElementById('app') || document.getElementById('stage') || document.body;
        const r = stage.getBoundingClientRect();
        return { iw: innerWidth, ih: innerHeight,
          sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight,
          left: r.left, top: r.top, right: r.right, bottom: r.bottom,
          width: r.width, height: r.height };
      })()`);
      const fits = m.sw <= w + 1 && m.left >= -1 && m.top >= -1 &&
        m.right <= w + 1 && m.bottom <= h + 1 && m.width > w * 0.5;
      check(fits, `${name} ${label}${w}×${h} はみ出し・スクロールなし`,
        `stage ${Math.round(m.width)}×${Math.round(m.height)} @(${Math.round(m.left)},${Math.round(m.top)}) scroll ${m.sw}×${m.sh}`);
    }
  }

  /* スクリーンショット（縦持ち統合版・横持ちmode2） */
  await openPage('index.html', 390, 844);
  let shot = await S('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(VERIFY, '71_mobile_home_portrait.png'), Buffer.from(shot.data, 'base64'));
  await openPage('mode2/index.html', 844, 390);
  shot = await S('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(VERIFY, '72_mobile_mode2_landscape.png'), Buffer.from(shot.data, 'base64'));
  console.log('screenshot: 71_mobile_home_portrait.png / 72_mobile_mode2_landscape.png');

  /* タッチ操作: mode1 画タップ（対象画の中心を実タッチ） */
  await openPage('mode1/index.html', 390, 844);
  const tapPoint = await evaluate(`(() => {
    const m = window.__mode1;
    const saku = m.store.recipes.find(r => r.char === '作' && r.engineId === 'E_TSUKURI_ONE_POINT');
    m.state.queue = [saku]; m.state.qIndex = 0; m.nextQuestion();
    const svg = document.querySelector('#kanjiBox svg');
    const r = svg.getBoundingClientRect();
    // 作のつくり縦画（対象画）は右寄り。svg内の相対位置で対象画上を狙う
    const ti = saku.targetStrokeIndices[0];
    const hit = svg.querySelector('path[data-index="' + ti + '"][stroke="transparent"]');
    const len = hit.getTotalLength();
    const pt = hit.getPointAtLength(len / 2);
    return { x: r.left + pt.x / 109 * r.width, y: r.top + pt.y / 109 * r.height };
  })()`);
  await touch('touchStart', tapPoint.x, tapPoint.y);
  await touch('touchEnd', tapPoint.x, tapPoint.y);
  await sleep(900);
  check(await evaluate(`window.__mode1.state.solved === true`),
    'mode1 スマホ縦持ちで対象画タッチ→正解・修復');

  /* タッチ操作: mode2 ドラッグ治療（ハンドルを実タッチで引く） */
  await openPage('mode2/index.html', 844, 390);
  const drag = await evaluate(`(() => {
    const m = window.__mode2;
    const cand = m.store.recipes.find(r => r.char === '作' && r.engineId === 'E_TSUKURI_ONE_POINT');
    m.state.queue = [cand]; m.state.qIndex = 0; m.nextQuestion();
    const svg = document.querySelector('#kanjiBox svg') || document.querySelector('svg');
    const r = svg.getBoundingClientRect();
    const d = cand.modeData.doctor;
    const toPx = (p) => ({ x: r.left + p[0] / 109 * r.width, y: r.top + p[1] / 109 * r.height });
    return { from: toPx(d.handleStart), to: toPx(d.handleEnd), type: d.type };
  })()`);
  await touch('touchStart', drag.from.x, drag.from.y);
  for (let i = 1; i <= 8; i++) {
    await touch('touchMove',
      drag.from.x + (drag.to.x - drag.from.x) * i / 8,
      drag.from.y + (drag.to.y - drag.from.y) * i / 8);
    await sleep(40);
  }
  await touch('touchEnd', drag.to.x, drag.to.y);
  await sleep(900);
  const healed = await evaluate(`window.__mode2.state.solved === true || window.__mode2.state.morph < 0.5`);
  check(healed, 'mode2 スマホ横持ちでドラッグ治療が破綻しない', JSON.stringify(drag.type));

  check(consoleErrors.length === 0, 'コンソールエラーなし', consoleErrors.join(' / ').slice(0, 300));
  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed}/${results.length} PASS`);
  if (passed !== results.length) process.exitCode = 1;
} finally {
  chrome.kill();
}
