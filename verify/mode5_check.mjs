#!/usr/bin/env node
/* Phase 3 工程5「じわじわアハ体験」ブラウザ検証
 * （headless Chromium / CDP直叩き、外部依存なし）
 * 1366x768で じわじわ変形・STOP（Space）・画タップ特定・段階ヒント・
 * 称号判定・リプレイ（シーク／往復再生）・10問セッション完走・
 * 電子黒板モード（特大表示・先生用コントローラー・キーボード）・
 * Tier2隔離・学年フィルタ・外部JSON読込（review除外）・
 * 進捗/ベスト保存とリセット・コンソールエラーなし・スクロールなしを確認し、
 * verify/ にスクリーンショットを保存する。
 * 使い方: node verify/mode5_check.mjs [chrome実行ファイルのパス]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERIFY = path.join(ROOT, 'verify');
const HTML = path.join(ROOT, 'dist', 'mode5_aha_morphing.html');
const CHROME = process.argv[2] ||
  `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell`;
const PORT = 9236;

const results = [];
function check(cond, label, extra = '') {
  results.push({ ok: !!cond, label });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + extra : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 20000, step = 150) {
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
  `--remote-debugging-port=${PORT}`, '--user-data-dir=/tmp/kanji-mode5-chrome',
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
  await sleep(800);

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
  const tapStroke = async (which) => evaluate(`(() => {
    const m = window.__mode5, targets = m.state.recipe.targetStrokeIndices;
    let idx;
    if ('${which}' === 'target') idx = targets[0];
    else idx = m.state.recipe.baseStrokes.findIndex((s, i) => targets.indexOf(i) < 0);
    const hits = document.querySelectorAll('#kanjiBox svg path[data-index="' + idx + '"]');
    for (const h of hits) {
      if (h.getAttribute('stroke') === 'transparent') {
        h.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        return idx;
      }
    }
    const c = document.querySelector('#kanjiBox svg circle[data-index="' + idx + '"]');
    if (c) { c.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); return idx; }
    return -1;
  })()`);

  /* 内蔵データ */
  check(await evaluate(`window.__mode5.store.recipes.length === 5286 &&
    window.__mode5.store.recipes.every(r => r._qualityLevel === 'ok')`),
    '内蔵5,286件（品質ok全件）・要検品なし');
  check(await evaluate(`(() => {
      const rs = window.__mode5.store.recipes;
      const curated = ['春','作','林','好','黒','考','博'];
      return curated.every(c => rs.some(r => r.char === c)) &&
        rs.filter(r => r.tier === 'TIER_1_TYPO').length === 4221 &&
        rs.filter(r => r.tier === 'TIER_2_CALLIGRAPHY').length === 1065;
    })()`), 'curated定番入り・Tier内訳4,221/1,065');

  /* じわじわ変形→SpaceでSTOP→画タップ */
  check(await evaluate(`window.__mode5.state.phase === 'morph'`), '開始直後は変形フェーズ');
  await evaluate(`document.querySelector('#speedRow button[data-speed="5000"]').click()`);
  const ratioGrew = await waitFor(async () =>
    (await evaluate(`window.__mode5.state.ratio`)) > 0.04);
  check(ratioGrew, 'morphがじわじわ進む（5秒設定）');
  await screenshot('51_mode5_morph.png');
  await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }))`);
  check(await evaluate(`window.__mode5.state.phase === 'locate' &&
    window.__mode5.state.stopRatio > 0 && window.__mode5.state.stopRatio < 1`),
    'SpaceでSTOP→場所の特定フェーズ');
  const wrongIdx = await tapStroke('wrong');
  check(wrongIdx >= 0 && await evaluate(`window.__mode5.state.qMisses === 1 &&
    window.__mode5.state.qHintStage === 1`), '誤タップで部分ヒント（シェイクなし）');
  await tapStroke('wrong');
  check(await evaluate(`window.__mode5.state.qHintStage === 2`), '2回目の誤タップでカテゴリーヒント');
  const targetIdx = await tapStroke('target');
  check(targetIdx >= 0 && await evaluate(`window.__mode5.state.phase === 'replay' &&
    window.__mode5.state.history.length === 1 &&
    document.getElementById('titleBox').textContent.length > 0`),
    '正解画タップ→称号判定＋リプレイ');
  await screenshot('52_mode5_replay.png');

  /* リプレイ：シークと往復再生 */
  await evaluate(`(() => { const s = document.getElementById('seek');
    s.value = '0'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  check(await evaluate(`window.__mode5.state.ratio === 0`), 'シークバーでビフォー（0%）へ');
  await evaluate(`(() => { const s = document.getElementById('seek');
    s.value = '100'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  check(await evaluate(`window.__mode5.state.ratio === 1 &&
    !!document.querySelector('#kanjiBox svg path[stroke="#e53935"]')`),
    'シークバーでアフター（100%）＋対象画赤強調');
  await evaluate(`document.getElementById('pingpongBtn').click()`);
  await sleep(700);
  const ppRatio = await evaluate(`window.__mode5.state.ratio`);
  check(await evaluate(`window.__mode5.state.pingpong === true`) && ppRatio < 1,
    '往復再生が動く', 'ratio=' + ppRatio.toFixed(2));
  await evaluate(`document.getElementById('pingpongBtn').click()`);
  check(await evaluate(`window.__mode5.state.pingpong === false`), '往復再生を止められる');

  /* 次の問題・変形中ヒント */
  await evaluate(`document.getElementById('nextBtn').click()`);
  check(await evaluate(`window.__mode5.state.phase === 'morph' &&
    window.__mode5.state.qIndex === 1`), 'つぎへで2問目の変形フェーズ');
  await evaluate(`document.getElementById('hintBtn').click()`);
  check(await evaluate(`window.__mode5.state.qHintStage === 1`), '変形中ヒント（部分）');

  /* 学年フィルタ・Tier2隔離 */
  await evaluate(`document.querySelector('#gradeRow button[data-grade="1"]').click()`);
  check(await evaluate(`window.__mode5.pool().every(r => r.grade === 1) &&
    window.__mode5.state.recipe.grade === 1`), '学年フィルタ（1年）');
  await evaluate(`document.querySelector('#courseRow button[data-mode="tier2"]').click()`);
  check(await evaluate(`window.__mode5.pool().every(r => r.tier === 'TIER_2_CALLIGRAPHY') &&
    window.__mode5.state.recipe.tier === 'TIER_2_CALLIGRAPHY'`),
    'Tier2は教科書体チェックに隔離');
  await evaluate(`document.querySelector('#gradeRow button[data-grade="0"]').click()`);
  await evaluate(`document.querySelector('#courseRow button[data-mode="tier1"]').click()`);

  /* 外部JSON読込（review除外） */
  check(await evaluate(`(() => {
      const m = window.__mode5;
      const base = m.store.recipes[0];
      const review = Object.assign({}, base, { id: 'TEST_REVIEW_1' });
      const ok = Object.assign({}, base, { id: 'TEST_OK_1' });
      m.store.loadJSON({ recipes: [review, ok],
        quality: [{ id: 'TEST_REVIEW_1', level: 'review' }, { id: 'TEST_OK_1', level: 'ok' }] });
      const p = m.pool();
      return !p.some(r => r.id === 'TEST_REVIEW_1') && p.some(r => r.id === 'TEST_OK_1');
    })()`), '外部JSON読込で要検品を出題除外');
  await evaluate(`window.__mode5.startSession()`);

  /* 10問セッション完走→リザルト→ベスト保存 */
  await evaluate(`(async () => {
    const m = window.__mode5;
    for (let q = 0; q < 10; q++) {
      m.stopMorph(false);
      const idx = m.state.recipe.targetStrokeIndices[0];
      const hits = document.querySelectorAll('#kanjiBox svg path[data-index="' + idx + '"]');
      let done = false;
      for (const h of hits) {
        if (h.getAttribute('stroke') === 'transparent') {
          h.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); done = true; break;
        }
      }
      if (!done) {
        const c = document.querySelector('#kanjiBox svg circle[data-index="' + idx + '"]');
        if (c) c.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      }
      document.getElementById('nextBtn').click();
      await new Promise(r => setTimeout(r, 60));
    }
  })()`);
  check(await evaluate(`window.__mode5.state.phase === 'result' &&
    window.__mode5.state.history.length === 10 &&
    document.getElementById('resultOverlay').className === 'show'`),
    '10問完走→リザルト表示');
  check(await evaluate(`!!localStorage.getItem('kanji_machigai_mode5_best_v1') &&
    Object.keys(window.__mode5.store.progress).length > 0`),
    'ベスト・進捗をlocalStorage保存');
  await evaluate(`document.getElementById('againBtn').click()`);
  check(await evaluate(`window.__mode5.state.phase === 'morph' &&
    window.__mode5.state.history.length === 0`), 'もういちどで再開');

  /* 電子黒板モード */
  await evaluate(`window.__mode5.setPlay('bb')`);
  check(await evaluate(`document.body.className === 'bb' &&
    window.__mode5.state.phase === 'bb' &&
    document.getElementById('kanjiBox').getBoundingClientRect().width >= 500`),
    '電子黒板モード（特大キャンバス）');
  await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }))`);
  const bbGrew = await waitFor(async () =>
    (await evaluate(`window.__mode5.state.ratio`)) > 0.03);
  check(bbGrew && await evaluate(`window.__mode5.state.bbPlaying === true`),
    '電子黒板：Spaceでスタートし変形が進む');
  await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }))`);
  const pausedRatio = await evaluate(`window.__mode5.state.ratio`);
  await sleep(500);
  check(await evaluate(`window.__mode5.state.bbPlaying === false`) &&
    Math.abs((await evaluate(`window.__mode5.state.ratio`)) - pausedRatio) < 0.001,
    '電子黒板：Spaceで一時停止');
  await evaluate(`document.getElementById('bbAnswerBtn').click()`);
  check(await evaluate(`window.__mode5.state.bbAnswer === true &&
    !!document.querySelector('#kanjiBox svg path[stroke="#e53935"]')`),
    '電子黒板：答え赤ハイライト');
  await evaluate(`document.getElementById('bbExplainBtn').click()`);
  check(await evaluate(`document.getElementById('message').textContent.length > 5 &&
    window.__mode5.state.bbExplain === true`), '電子黒板：1行解説表示');
  const bbIdx0 = await evaluate(`window.__mode5.state.bbIndex`);
  await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', bubbles: true }))`);
  check(await evaluate(`window.__mode5.state.bbIndex`) === bbIdx0 + 1,
    '電子黒板：→で次の問題');
  await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowLeft', bubbles: true }))`);
  check(await evaluate(`window.__mode5.state.bbIndex`) === bbIdx0,
    '電子黒板：←で前の問題');
  await evaluate(`document.getElementById('bbRestartBtn').click()`);
  check(await evaluate(`window.__mode5.state.ratio === 0`), '電子黒板：はじめからやり直す');
  await screenshot('53_mode5_blackboard.png');
  await evaluate(`window.__mode5.setPlay('solo')`);

  /* リセット・スクロール・エラー */
  await evaluate(`document.getElementById('resetBtn').click()`);
  await evaluate(`document.getElementById('resetBtn').click()`); /* 2段階確認 */
  check(await evaluate(`Object.keys(window.__mode5.store.progress).length === 0 &&
    !localStorage.getItem('kanji_machigai_mode5_best_v1')`), 'きろくリセット');
  check(await evaluate(`document.documentElement.scrollHeight <= 768 &&
    document.documentElement.scrollWidth <= 1366`), '1366×768でスクロールなし');
  check(consoleErrors.length === 0, 'コンソールエラーなし', consoleErrors.join(' / '));

  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed}/${results.length} PASS`);
  if (passed !== results.length) process.exitCode = 1;
} finally {
  chrome.kill();
}
