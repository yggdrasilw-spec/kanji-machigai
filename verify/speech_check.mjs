#!/usr/bin/env node
/* 漢字読み上げ（日本語TTS）検証（headless Chromium / CDP直叩き、外部依存なし）
 * speechSynthesisをモックして発話テキストを検証する:
 *  - 読みデータ（訓→音、訓なしは音のみ、音なしは訓のみ）
 *  - 各モード表示時の読み上げ（mode3は答え漏れ防止のためタップ時のみ）
 *  - 🔊トグル既定ON・OFFで発話停止・localStorage保存・統合ホームとの共有
 * 使い方: node verify/speech_check.mjs [chrome実行ファイルのパス]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = process.argv[2] ||
  `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell`;
const PORT = 9241;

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

const MOCK = `
  window.__spoken = [];
  window.__speechCancelled = 0;
  window.SpeechSynthesisUtterance = class {
    constructor(text) { this.text = text; this.lang = ''; this.rate = 1; this.voice = null; }
  };
  Object.defineProperty(window, 'speechSynthesis', { value: {
    speak(u) { window.__spoken.push({ text: u.text, lang: u.lang, rate: u.rate }); },
    cancel() { window.__speechCancelled++; },
    getVoices() { return [{ lang: 'ja-JP', name: 'mock-ja' }]; },
    addEventListener() {}
  }, configurable: true });
`;

const chrome = spawn(CHROME, [
  '--headless', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
  `--remote-debugging-port=${PORT}`, '--user-data-dir=/tmp/kanji-speech-chrome',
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

  async function openPage(htmlRel) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const S = (method, params) => send(method, params, sessionId);
    eventHandlers.push((msg) => {
      if (msg.sessionId !== sessionId) return;
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        consoleErrors.push(htmlRel + ': ' + msg.params.args.map((a) => a.value || a.description || '').join(' '));
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        consoleErrors.push(htmlRel + ': exception: ' +
          (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text));
      }
    });
    await S('Page.enable');
    await S('Runtime.enable');
    await S('Emulation.setDeviceMetricsOverride',
      { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
    await S('Page.addScriptToEvaluateOnNewDocument', { source: MOCK });
    await S('Page.navigate', { url: 'file://' + path.join(ROOT, htmlRel) });
    await sleep(1200);
    const evaluate = async (expr) => {
      const r = await S('Runtime.evaluate',
        { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) {
        throw new Error('evaluate失敗: ' + expr.slice(0, 120) + ' / ' +
          (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
      }
      return r.result.value;
    };
    return { evaluate, targetId };
  }

  const distFiles = {
    mode1: 'dist/mode1_stroke_tap.html',
    mode2: 'dist/mode2_kanji_doctor.html',
    mode3: 'dist/mode3_redpen_teacher.html',
    mode4: 'dist/mode4_16grid_spot_diff.html',
    mode5: 'dist/mode5_aha_morphing.html',
  };
  /* distの実ファイル名を解決する */
  for (const k of Object.keys(distFiles)) {
    if (!fs.existsSync(path.join(ROOT, distFiles[k]))) {
      const found = fs.readdirSync(path.join(ROOT, 'dist'))
        .find((f) => f.startsWith(k + '_') && f.endsWith('.html'));
      if (found) distFiles[k] = 'dist/' + found;
    }
  }

  for (const [mode, rel] of Object.entries(distFiles)) {
    const { evaluate } = await openPage(rel);
    const btn = await evaluate(`(() => {
      const b = document.getElementById('speechBtn');
      return b ? { pressed: b.getAttribute('aria-pressed'), off: b.classList.contains('speechOff') } : null;
    })()`);
    check(btn && btn.pressed === 'true' && !btn.off, `${mode}: 🔊トグルあり・既定ON`, JSON.stringify(btn));

    if (mode === 'mode1') {
      const samples = await evaluate(`(() => {
        const s = window.KanjiMistakeCore.speech;
        return ['山', '王', '百', '畑', '一', '魚', '春'].map((c) => s.readingText(c));
      })()`);
      check(JSON.stringify(samples) === JSON.stringify(
        ['やま、サン', 'オウ', 'ヒャク', 'はたけ', 'ひとつ、イチ', 'さかな、ギョ', 'はる、シュン']),
        '読みテキスト（訓→音／訓なし音のみ／音なし訓のみ）', JSON.stringify(samples));
    }

    /* 最初のユーザー操作で保留中の1問目が読み上げられる（mode3は表示時には読まない） */
    await evaluate(`document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`);
    await sleep(300);
    const spoken1 = await evaluate(`window.__spoken`);
    if (mode === 'mode3') {
      check(spoken1.length === 0, 'mode3: ページ表示では読み上げない（答え漏れ防止）',
        JSON.stringify(spoken1));
      await evaluate(`(() => {
        const t = document.querySelector('.kchar');
        if (t) t.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      })()`);
      await sleep(300);
      const spokenTap = await evaluate(`window.__spoken`);
      check(spokenTap.length >= 1 && spokenTap[0].lang === 'ja-JP',
        'mode3: タップした漢字を読み上げる', JSON.stringify(spokenTap));
    } else {
      check(spoken1.length >= 1 && spoken1[0].lang === 'ja-JP' && spoken1[0].text.length >= 1,
        `${mode}: 表示した漢字を読み上げる`, JSON.stringify(spoken1));
    }

    /* トグルOFF→発話停止・保存、ON→発話再開 */
    const before = await evaluate(`window.__spoken.length`);
    await evaluate(`document.getElementById('speechBtn').click()`);
    await sleep(150);
    const offState = await evaluate(`(() => ({
      saved: localStorage.getItem('kanji_machigai_speech_v1'),
      off: document.getElementById('speechBtn').classList.contains('speechOff'),
      ret: window.KanjiMistakeCore.speech.speakKanji('山'),
      spoken: window.__spoken.length
    }))()`);
    check(offState.saved === '0' && offState.off && offState.ret === false &&
      offState.spoken === before, `${mode}: OFFで発話停止・設定保存`, JSON.stringify(offState));
    await evaluate(`document.getElementById('speechBtn').click()`);
    await sleep(150);
    const onState = await evaluate(`(() => {
      const ret = window.KanjiMistakeCore.speech.speakKanji('山');
      return { saved: localStorage.getItem('kanji_machigai_speech_v1'), ret,
               last: window.__spoken[window.__spoken.length - 1] };
    })()`);
    check(onState.saved === '1' && onState.ret === true && onState.last.text === 'やま、サン',
      `${mode}: ONで発話再開`, JSON.stringify(onState));

    const layout = await evaluate(
      `[document.documentElement.scrollWidth, document.documentElement.scrollHeight]`);
    check(layout[0] <= 1366 && layout[1] <= 768, `${mode}: 1366x768スクロールなし`,
      JSON.stringify(layout));
  }

  /* 統合版: ホームのトグルとモードiframe内の共有 */
  {
    const { evaluate } = await openPage('index.html');
    const btn = await evaluate(`(() => {
      const b = document.getElementById('speechBtn');
      return b ? b.getAttribute('aria-pressed') : null;
    })()`);
    check(btn === 'true', '統合ホーム: 🔊トグルあり・既定ON', String(btn));
    await evaluate(`document.querySelector('.modeCard[data-mode="mode1"]').click()`);
    await sleep(2500);
    const frame = await evaluate(`(() => {
      const f = document.querySelector('iframe');
      if (!f || !f.contentWindow) return null;
      const w = f.contentWindow;
      const b = w.document.getElementById('speechBtn');
      return { hasBtn: !!b, pressed: b && b.getAttribute('aria-pressed'),
               spoken: w.__spoken || null };
    })()`);
    check(frame && frame.hasBtn && frame.pressed === 'true',
      '統合版mode1 iframe: トグルあり・設定共有', JSON.stringify(frame));
    check(frame && Array.isArray(frame.spoken) && frame.spoken.length >= 1,
      '統合版mode1 iframe: 表示時に読み上げ', JSON.stringify(frame && frame.spoken));
  }

  check(consoleErrors.length === 0, 'コンソールエラーなし', consoleErrors.join(' | '));
} finally {
  chrome.kill();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} PASS`);
process.exit(failed.length ? 1 : 0);
