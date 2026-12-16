#!/usr/bin/env node
/* スタジオv3 ブラウザ検証（headless Chromium / CDP直叩き、外部依存なし）
 * 1366x768で3タブ操作・デモ26字一括解析・レシピ書き出し・バッチ検品キー遷移・
 * ガード辞書表示・コンソールエラーなし・1画面収まりを確認し、
 * verify/ にスクリーンショットと書き出しレシピJSONを保存する。
 * 使い方: node verify/browser_check.mjs [chrome実行ファイルのパス]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERIFY = path.join(ROOT, 'verify');
const HTML = path.join(ROOT, 'dist', 'kanji_studio_v3.html');
const CHROME = process.argv[2] ||
  `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell`;
const PORT = 9231;

const results = [];
function check(cond, label, extra = '') {
  results.push({ ok: !!cond, label, extra });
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
  `--remote-debugging-port=${PORT}`, '--user-data-dir=/tmp/kanji-studio-chrome',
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
  const screenshot = async (name) => {
    const r = await S('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(VERIFY, name), Buffer.from(r.data, 'base64'));
    console.log('screenshot:', name);
  };
  const key = async (k, code) => {
    await S('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: code || k });
    await S('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: code || k });
    await sleep(120);
  };

  /* --- 初期表示（作・1点集中） --- */
  check(await evaluate(`document.title.includes('v3.0')`), 'タイトル表示');
  const banner0 = await evaluate(`document.getElementById('guardBanner').textContent`);
  check(banner0.includes('Tier 1') && banner0.includes('作'), '初期表示 作・Tier1バナー', banner0.trim());
  const pathCount = await evaluate(`document.querySelectorAll('#studioSvg path').length`);
  check(pathCount >= 7, 'スタジオSVG筆画描画', `paths=${pathCount}`);
  const layout = await evaluate(`[innerWidth, innerHeight, document.documentElement.scrollWidth, document.documentElement.scrollHeight]`);
  check(layout[0] === 1366 && layout[1] === 768 && layout[2] <= 1366 && layout[3] <= 768,
    '1366x768・ページスクロールなし', JSON.stringify(layout));
  await screenshot('01_studio_saku.png');

  /* --- レシピ書き出し（作） --- */
  const recipeSaku = await evaluate(`document.getElementById('recipePreview').textContent`);
  fs.writeFileSync(path.join(VERIFY, 'recipe_saku.json'), recipeSaku);
  const parsedSaku = JSON.parse(recipeSaku);
  check(parsedSaku.engineId === 'E_TSUKURI_ONE_POINT' && parsedSaku.tier === 'TIER_1_TYPO',
    '作レシピ生成', `${parsedSaku.id} dx=${parsedSaku.engineParams.dx} subBars=${JSON.stringify(parsedSaku.engineParams.subBarIndices)}`);

  /* --- 春（右払い・Tier2）＋モーフ --- */
  await evaluate(`[...document.querySelectorAll('#demoGuardGrid button')].find(b=>b.dataset.char==='春').click()`);
  await sleep(300);
  const bannerHaru = await evaluate(`document.getElementById('guardBanner').textContent`);
  check(bannerHaru.includes('Tier 2') && bannerHaru.includes('CHR_HARU_HARAI'),
    '春・Tier2隔離＋ガード理由表示', bannerHaru.trim());
  await evaluate(`{const s=document.getElementById('morphSlider'); s.value=50; s.dispatchEvent(new Event('input'));}`);
  await sleep(200);
  check(await evaluate(`document.getElementById('morphVal').textContent`) === '50%', 'モーフスライダー50%');
  await evaluate(`{const s=document.getElementById('morphSlider'); s.value=100; s.dispatchEvent(new Event('input'));}`);
  const recipeHaru = await evaluate(`document.getElementById('recipePreview').textContent`);
  fs.writeFileSync(path.join(VERIFY, 'recipe_haru.json'), recipeHaru);
  const parsedHaru = JSON.parse(recipeHaru);
  check(parsedHaru.engineId === 'E_RIGHT_HARAI_ORIGIN' &&
        parsedHaru.engineParams.correctBarIndex === 2 && parsedHaru.engineParams.originBarIndex === 3,
    '春レシピ ②→③交点', JSON.stringify(parsedHaru.engineParams));
  await screenshot('02_studio_haru.png');

  /* --- 手動上書き（林・木偏長払い） --- */
  await evaluate(`selectChar('林')`);
  await sleep(250);
  const candText = await evaluate(`document.getElementById('candList').textContent`);
  check(candText.includes('木偏4画目'), '林・木偏候補の自動検出');
  await evaluate(`{const e=document.getElementById('engineSelect'); e.value='E_HEN_TSUKURI_SWAP'; e.dispatchEvent(new Event('change'));}`);
  await sleep(250);
  const bannerHayashi = await evaluate(`document.getElementById('guardBanner').textContent`);
  check(bannerHayashi.includes('左右入れ替え'), '手動上書きで左右入替に切替', bannerHayashi.trim());

  /* --- デモ26字一括解析 --- */
  await evaluate(`document.getElementById('btnDemoBatchHead').click()`);
  const stats = await waitFor(async () => {
    const t = await evaluate(`document.getElementById('batchStats').textContent`);
    return t.includes('候補') && t.includes('EXEMPT') ? t : null;
  });
  check(!!stats, 'デモ26字一括解析完了', stats || '');
  const demoCounts = await evaluate(`(() => {
    const items = batch.items;
    const by = {};
    for (const it of items) by[it.cand.tier] = (by[it.cand.tier]||0)+1;
    return { total: items.length, by,
      exemptChars: [...new Set(items.filter(i=>i.cand.tier==='EXEMPT').map(i=>i.char))].join(''),
      chars: [...new Set(items.map(i=>i.char))].length };
  })()`);
  check(demoCounts.chars === 26 && demoCounts.by.EXEMPT >= 3,
    'デモ26字全字に候補・EXEMPT除外あり', JSON.stringify(demoCounts));
  await screenshot('03_batch_demo.png');

  /* --- キーボード検品遷移 A/D/T/→ --- */
  await evaluate(`document.body.focus()`);
  const before = await evaluate(`document.getElementById('batchCount').textContent`);
  await key('a', 'KeyA');
  await key('d', 'KeyD');
  await key('t', 'KeyT');
  await key('ArrowRight', 'ArrowRight');
  await key('ArrowLeft', 'ArrowLeft');
  const after = await evaluate(`document.getElementById('batchCount').textContent`);
  check(after.includes('採用OK 1') && after.includes('却下NG 1'),
    'キーボード A採用/D却下/T Tier切替/←→移動', `before=[${before}] after=[${after}]`);

  /* --- EXEMPT除外ログ --- */
  await evaluate(`{const s=document.getElementById('filterTier'); s.value='EXEMPT'; s.dispatchEvent(new Event('change'));}`);
  await sleep(300);
  const exemptList = await evaluate(`document.getElementById('batchList').textContent`);
  check(/天|糸|口|令|北/.test(exemptList), 'EXEMPT除外ログ表示', exemptList.slice(0, 80).replace(/\s+/g, ' '));
  await screenshot('04_batch_exempt_log.png');
  await evaluate(`{const s=document.getElementById('filterTier'); s.value='all'; s.dispatchEvent(new Event('change'));}`);

  /* --- 旧エンジンID変換つきレジューム --- */
  await evaluate(`resumeFromData({recipes:[{char:'作',engineId:'E_TSUKURI_CONVERGE',targetStrokeIndices:[4,5,6],tier:'TIER_1_TYPO'}]})`);
  await sleep(200);
  const toastText = await evaluate(`document.getElementById('toast').textContent`);
  check(toastText.includes('E_TSUKURI_CONVERGE→E_TSUKURI_ONE_POINT'),
    '旧エンジンID変換してレジューム', toastText);

  /* --- 外部SVG取り込み --- */
  const importResult = await evaluate(`(async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:kvg="https://kanjivg.tagaini.net/" viewBox="0 0 109 109">' +
      '<g id="kvg:StrokePaths_04f5c"><g kvg:element="作">' +
      '<g kvg:element="亻" kvg:position="left" kvg:original="人">' +
      '<path kvg:type="㇒" d="M35.5,14c0.23,2.23-0.06,4.15-0.8,6.06C30,32.24,24.03,43.68,13.25,58.5"/>' +
      '<path kvg:type="㇑" d="M27.66,40.75c1.09,1.12,1.78,3.48,1.78,4.73c0,12.54-0.16,30.2-0.31,42.02"/></g>' +
      '<g kvg:element="乍" kvg:position="right">' +
      '<path kvg:type="㇒" d="M60.75,12c0.37,1.5,0.19,3.75-0.37,5.27C57.25,25.75,52.29,38.23,44.31,47"/>' +
      '<path kvg:type="㇐" d="M56.86,32.42c2.21,0.08,4.42,0.04,5.97-0.13c8.04-0.91,15.67-2.29,25.6-4.09"/>' +
      '<path kvg:type="㇑" d="M68.35,34.21c1.1,1.1,1.62,2.73,1.62,4.09c0,6.33-0.17,37.69-0.22,53.95"/>' +
      '<path kvg:type="㇐b" d="M72.75,52.78c5.12-0.59,10.5-1.4,15.75-2.29"/>' +
      '<path kvg:type="㇐b" d="M73.04,72.51c6.55-0.75,11.75-1.42,18.9-2.27"/></g></g></g></svg>';
    const parsed = parseKanjiVgSvg(svg, '04f5c.svg');
    await importSvgFiles([new File([svg], '04f5c.svg', {type:'image/svg+xml'})]);
    return { char: parsed.char, strokes: parsed.strokes.length, groups: parsed.groups.length };
  })()`);
  check(importResult.char === '作' && importResult.strokes === 7,
    '外部KanjiVG SVG解析・取り込み', JSON.stringify(importResult));
  await waitFor(async () => {
    const t = await evaluate(`document.getElementById('batchStats').textContent`);
    return t.includes('取り込みSVG') ? t : null;
  });

  /* --- 全1,026字解析（ブラウザ内） --- */
  await evaluate(`document.getElementById('btnAllBatch').click()`);
  const allStats = await waitFor(async () => {
    const t = await evaluate(`document.getElementById('batchStats').textContent`);
    return t.startsWith('全1,026字:') ? t : null;
  }, 60000);
  check(!!allStats, '全1,026字バッチ解析（ブラウザ内）', allStats || '');
  await screenshot('05_batch_all1026.png');

  /* --- ガード辞書タブ --- */
  await evaluate(`document.querySelector('[data-tab="guard"]').click()`);
  await sleep(300);
  const ruleCount = await evaluate(`document.getElementById('ruleCount').textContent`);
  check(ruleCount.startsWith('39/39'), 'ガード辞書39ルール表示', ruleCount);
  const sim0 = await evaluate(`document.getElementById('simResult').textContent`);
  check(sim0.includes('CHR_HARU_HARAI') && sim0.includes('Tier 2'), 'シミュレータ 春・右払い→Tier2');
  await evaluate(`{
    document.getElementById('simChar').value='天';
    document.getElementById('simEngine').value='E_HBAR_LENGTH_SWAP';
    document.getElementById('btnSimulate').click();
  }`);
  await sleep(200);
  const sim1 = await evaluate(`document.getElementById('simResult').textContent`);
  check(sim1.includes('CHR_TEN_HBAR') && sim1.includes('EXEMPT'), 'シミュレータ 天・横画長短→EXEMPT');
  await evaluate(`{
    document.getElementById('simChar').value='口';
    document.getElementById('simEngine').value='E_HBAR_PIERCE_CLOSE';
    document.getElementById('simPierce').value='3';
    document.getElementById('btnSimulate').click();
  }`);
  await sleep(200);
  const sim2 = await evaluate(`document.getElementById('simResult').textContent`);
  check(sim2.includes('CHR_KAKOI_CORNER') && sim2.includes('EXEMPT'), 'シミュレータ 口・微小突き出し3px→EXEMPT');
  await screenshot('06_guard_dict.png');

  /* --- コンソールエラー --- */
  check(consoleErrors.length === 0, 'コンソールエラーなし', consoleErrors.join(' | ').slice(0, 300));

  ws.close();
} finally {
  chrome.kill('SIGKILL');
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} PASS`);
process.exit(failed.length ? 1 : 0);
