#!/usr/bin/env node
/* Phase 3 工程3「赤ペン先生になりきり添削」ブラウザ検証
 * （headless Chromium / CDP直叩き、外部依存なし）
 * 1366x768で縦書きノート表示・誤字発見（赤丸）・正字タップ花丸・
 * アドバイスカード診断・同時モーフィング修復・全問添削スタンプ・
 * Tier2隔離・学年フィルタ・外部JSON読込・進捗保存・コンソールエラーなし・
 * スクロールなしを確認し、verify/ にスクリーンショットを保存する。
 * 使い方: node verify/mode3_check.mjs [chrome実行ファイルのパス]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERIFY = path.join(ROOT, 'verify');
const HTML = path.join(ROOT, 'dist', 'mode3_redpen_teacher.html');
const CHROME = process.argv[2] ||
  `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell`;
const PORT = 9234;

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
  `--remote-debugging-port=${PORT}`, '--user-data-dir=/tmp/kanji-mode3-chrome',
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
  const tapChar = async (char) => {
    await evaluate(`(() => {
      const el = [...document.querySelectorAll('#notebookInner .kchar')]
        .find(e => e.dataset.char === '${char}');
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 7, isPrimary: true }));
    })()`);
    await sleep(250);
  };

  /* --- 初期表示・内蔵データ --- */
  check(await evaluate(`document.title.includes('赤ペン先生')`), 'タイトル表示');
  const layout = await evaluate(`[innerWidth, innerHeight, document.documentElement.scrollWidth, document.documentElement.scrollHeight]`);
  check(layout[0] === 1366 && layout[1] === 768 && layout[2] <= 1366 && layout[3] <= 768,
    '1366x768・ページスクロールなし', JSON.stringify(layout));
  const embedded = await evaluate(`(() => {
    const m = window.__mode3;
    return { sets: m.sets.length, recipes: m.store.recipes.length,
      review: m.store.recipes.filter(r => r._qualityLevel === 'review').length,
      tier1: m.store.recipes.filter(r => r.tier === 'TIER_1_TYPO').length,
      tier2: m.store.recipes.filter(r => r.tier === 'TIER_2_CALLIGRAPHY').length,
      redPen: m.store.recipes.filter(r => r.modeData && r.modeData.redPen).length };
  })()`);
  check(embedded.sets === 24 && embedded.recipes >= 50 && embedded.redPen === embedded.recipes,
    '内蔵セット24・レシピにredPenメタデータ', JSON.stringify(embedded));
  check(embedded.review === 0, '要検品（review）は内蔵されていない');
  check(await evaluate(`getComputedStyle(document.getElementById('notebookInner')).writingMode === 'vertical-rl'`),
    'ノートは縦書き（vertical-rl）');
  check(await evaluate(`document.querySelectorAll('#notebookInner .kchar svg').length >= 4 &&
    document.querySelectorAll('#notebookInner ruby rt').length >= 2`),
    '本文漢字はインラインSVG＋ふりがな');
  await screenshot('31_mode3_initial.png');

  /* --- 決定的な出題: 春の遠足（Tier1、春・歌が誤字） --- */
  await evaluate(`(() => {
    const m = window.__mode3;
    m.state.mode = 'tier1'; m.state.grade = 0;
    m.state.queue = [m.sets.find(s => s.id === 'g2_spring')];
    m.state.qIndex = 0; m.state.results = []; m.state.combo = 0; m.state.firstTryCount = 0;
    m.startPage();
  })()`);
  await sleep(300);
  check(await evaluate(`window.__mode3.state.targets.length === 2 &&
    document.getElementById('setTitle').textContent.includes('春の遠足')`),
    'セット表示・誤字2字');

  /* 正しい漢字タップ → 花丸＋「上手に書けているよ」 */
  await tapChar('野');
  check(await evaluate(`document.getElementById('reactionText').textContent.includes('上手に書けている') &&
    document.querySelectorAll('#notebookInner .hanamaru').length >= 1`),
    '正字タップ：花丸＋ほめ演出');

  /* 発見ヒント（行が光る） */
  await evaluate(`document.getElementById('hintBtn').click()`);
  await sleep(150);
  check(await evaluate(`document.getElementById('hintText').textContent.includes('ヒント')`),
    '発見ヒント表示');

  /* 誤字タップ → 赤丸＋拡大表示＋アドバイスカード3枚 */
  await tapChar('春');
  check(await evaluate(`window.__mode3.state.active &&
    window.__mode3.state.active.char === '春' &&
    document.querySelectorAll('#notebookInner .ring').length === 1`),
    '誤字発見：赤ペンの丸');
  check(await evaluate(`document.querySelectorAll('#bigBox svg path').length > 3 &&
    document.querySelectorAll('.adviceCard').length === 3`),
    '拡大表示＋アドバイスカード3枚');
  await screenshot('32_mode3_found.png');

  /* 誤ったアドバイス → カードが薄くなりヒント */
  await evaluate(`(() => {
    const m = window.__mode3;
    const wrong = m.state.active.cards.findIndex(c => !c.correct);
    document.querySelectorAll('.adviceCard')[wrong].click();
  })()`);
  await sleep(200);
  check(await evaluate(`window.__mode3.state.active.wrongAdvice === 1 &&
    document.querySelectorAll('.adviceCard.wrong').length === 1 &&
    !window.__mode3.state.active.solved`),
    '誤アドバイス：責めずにヒント');

  /* 正しいアドバイス → 同時モーフィング修復 */
  await evaluate(`(() => {
    const m = window.__mode3;
    const right = m.state.active.cards.findIndex(c => c.correct);
    document.querySelectorAll('.adviceCard')[right].click();
  })()`);
  await sleep(900);
  check(await evaluate(`window.__mode3.state.active.solved &&
    document.getElementById('reactionText').textContent.includes('ありがとう先生')`),
    '正アドバイス：修復＋喜びリアクション');
  check(await evaluate(`!!localStorage.getItem('kanji_machigai_progress_v1')`),
    '進捗がlocalStorageに保存');

  /* 2字目も添削 → 全問添削スタンプ */
  await tapChar('歌');
  await evaluate(`(() => {
    const m = window.__mode3;
    const right = m.state.active.cards.findIndex(c => c.correct);
    document.querySelectorAll('.adviceCard')[right].click();
  })()`);
  await sleep(900);
  check(await evaluate(`window.__mode3.state.pageDone &&
    document.getElementById('bigStamp').className === 'show' &&
    !document.getElementById('nextBtn').disabled`),
    '全問添削：たいへんよくできましたスタンプ');
  await screenshot('33_mode3_stamped.png');

  /* --- Tier2隔離・学年フィルタ --- */
  await evaluate(`document.querySelector('#modeRow button[data-mode="tier2"]').click()`);
  await sleep(300);
  check(await evaluate(`(() => {
    const m = window.__mode3;
    return m.state.targets.every(t => t.recipe.tier === 'TIER_2_CALLIGRAPHY') &&
      m.playableSets().length === 20;
  })()`), 'Tier2隔離・成立セット20冊');
  await evaluate(`document.querySelector('#modeRow button[data-mode="tier1"]').click()`);
  await sleep(200);
  check(await evaluate(`window.__mode3.state.targets.every(t => t.recipe.tier === 'TIER_1_TYPO') &&
    window.__mode3.playableSets().length === 24`),
    'Tier1にTier2が混ざらない・成立セット24冊');
  await evaluate(`document.querySelector('#gradeRow button[data-grade="1"]').click()`);
  await sleep(200);
  check(await evaluate(`window.__mode3.playableSets().every(s => s.grade === 1) &&
    window.__mode3.state.set.grade === 1`),
    '学年フィルタ（1年）');

  /* --- ギブアップ（2段階） --- */
  await evaluate(`document.getElementById('giveupBtn').click()`);
  await sleep(200);
  check(await evaluate(`document.querySelectorAll('.adviceCard.reveal').length === 1`),
    'ギブアップ1回目：正しいカードが光る');
  await evaluate(`document.getElementById('giveupBtn').click()`);
  await sleep(900);
  check(await evaluate(`window.__mode3.state.pageDone &&
    window.__mode3.state.results[window.__mode3.state.results.length - 1] === false`),
    'ギブアップ2回目：自動添削・結果は未達');

  /* --- 外部JSON読込（reviewは出題除外） --- */
  const grade2 = fs.readFileSync(path.join(ROOT, 'data/recipes/grade2.json'), 'utf8');
  const before = await evaluate(`window.__mode3.store.recipes.length`);
  await evaluate(`window.__mode3.store.loadJSON(${grade2})`);
  const after = await evaluate(`(() => {
    const m = window.__mode3;
    m.state.mode = 'tier1'; m.state.grade = 2;
    const cands = m.sets.flatMap(s => s.targets).flatMap(c => m.candidatesFor(c));
    return { total: m.store.recipes.length,
             candReview: cands.filter(r => r._qualityLevel === 'review').length,
             sets: m.playableSets().length };
  })()`);
  check(after.total > before && after.candReview === 0 && after.sets === 4,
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
