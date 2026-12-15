#!/usr/bin/env node
/* Phase 2 データセット読み込み検証（headless Chromium / CDP直叩き、外部依存なし）
 * スタジオv3へ data/recipes/grade1.json を読み込み、候補への紐付け・要検品
 * フィルタ・詳細欄のメタデータ表示・採用書き出しのメタデータ保持を確認する。
 * 使い方: node verify/dataset_import_check.mjs [chrome実行ファイルのパス]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTML = path.join(ROOT, 'dist', 'kanji_studio_v3.html');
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
  `--remote-debugging-port=${PORT}`, '--user-data-dir=/tmp/kanji-dataset-chrome',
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
  await sleep(1200);
  const evaluate = async (expr) => {
    const r = await S('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) {
      throw new Error('evaluate失敗: ' + expr.slice(0, 120) + ' / ' +
        (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    }
    return r.result.value;
  };

  const grade1 = fs.readFileSync(path.join(ROOT, 'data', 'recipes', 'grade1.json'), 'utf8');
  const expected = JSON.parse(grade1);
  const expectedReview = expected.quality.filter((q) => q.level === 'review').length;
  await evaluate(`switchTab('batch')`);
  await evaluate(`resumeFromData(JSON.parse(${JSON.stringify(grade1)}))`);
  const state = await waitFor(async () => {
    const v = await evaluate(`({ items: batch.items.length, filtered: batch.filtered.length,
      imported: importedMeta.size, stats: document.getElementById('batchStats').textContent,
      toast: document.getElementById('toast').textContent })`);
    return v.imported > 0 ? v : null;
  });
  check(!!state, 'grade1.json読み込み完了', state ? state.toast : '');
  check(state && state.imported === expected.recipes.length, '全レシピを候補キーへ登録',
    state ? `${state.imported}/${expected.recipes.length}` : '');
  const matched = await evaluate(`batch.items.filter((it) => itemImported(it)).length`);
  check(matched === expected.recipes.length, '全レシピが候補へ紐付け', `${matched}/${expected.recipes.length}`);
  const adoptedBefore = await evaluate(`batch.items.filter((it) => itemStatus(it).status === 'ok').length`);
  check(adoptedBefore === 0, '未検品データは採用状態にしない', `採用${adoptedBefore}件`);

  await evaluate(`{const s=document.getElementById('filterQuality'); s.value='review'; s.dispatchEvent(new Event('change'));}`);
  await sleep(300);
  const reviewFiltered = await evaluate(`batch.filtered.length`);
  check(reviewFiltered === expectedReview, '要検品フィルタ', `${reviewFiltered}/${expectedReview}件`);
  const detail = await evaluate(`document.getElementById('batchDetail').textContent`);
  check(detail.includes('Phase 2データ') && detail.includes('要検品理由') && detail.includes('例文'),
    '詳細欄にメタデータと要検品理由を表示', detail.slice(0, 100).replace(/\s+/g, ' '));
  const shot = await S('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(ROOT, 'verify', '07_dataset_import.png'), Buffer.from(shot.data, 'base64'));
  console.log('screenshot: 07_dataset_import.png');

  // 採用書き出しでメタデータが保持されること
  await evaluate(`{const s=document.getElementById('filterQuality'); s.value='all'; s.dispatchEvent(new Event('change'));}`);
  await sleep(200);
  const exported = await evaluate(`(() => {
    const it = batch.filtered.find((x) => itemImported(x));
    statusMap[it.cand.key()] = { status: 'ok' };
    const recipes = adoptedRecipes();
    const r = recipes[recipes.length - 1];
    return { count: recipes.length, char: r.char,
      sentence: r.modeData.redPen.sampleSentences[0].text,
      advice: r.modeData.redPen.adviceCorrect };
  })()`);
  check(exported.count >= 1 && !!exported.sentence && !!exported.advice,
    '採用書き出しでメタデータ保持', JSON.stringify(exported));
  const layout = await evaluate(`[innerWidth, innerHeight, document.documentElement.scrollWidth, document.documentElement.scrollHeight]`);
  check(layout[0] === 1366 && layout[1] === 768 && layout[2] <= 1366 && layout[3] <= 768,
    '1366x768・ページスクロールなし', JSON.stringify(layout));
  check(consoleErrors.length === 0, 'コンソールエラーなし', consoleErrors.join(' / '));
  ws.close();
} finally {
  chrome.kill();
}
const failed = results.filter((r) => !r.ok);
console.log(`${results.length - failed.length}/${results.length} PASS`);
process.exit(failed.length ? 1 : 0);
