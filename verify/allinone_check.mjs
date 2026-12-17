#!/usr/bin/env node
/* Phase 4 工程6「漢字まちがいマスター（全部のせ完全版）」ブラウザ検証
 * （headless Chromium / CDP直叩き、外部依存なし）
 * 1366×768でホーム（学年・コース切替、5モードカード）→各モード起動と
 * 主要フロー→図鑑→先生用設定（JSONインポートの安全ガード・保持）→
 * セルフビルド書き出しHTMLの単体動作→1024×768（iPad横）レイアウト、
 * コンソールエラーなし・スクロールなしを確認し、verify/ に
 * スクリーンショットを保存する。
 * 使い方: node verify/allinone_check.mjs [chrome実行ファイルのパス]
 */
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERIFY = path.join(ROOT, 'verify');
const HTML = path.join(ROOT, 'dist', 'kanji_master_all_in_one.html');
const EXPORT_HTML = '/tmp/kanji_export_test.html';
const CHROME = process.argv[2] ||
  `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell`;
const PORT = 9237;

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

/* インポート検証用サンプル: 品質ok 2件＋要検品1件＋EXEMPT偽造1件 */
const grade2 = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/recipes/grade2.json'), 'utf8'));
const quality = Object.fromEntries(grade2.quality.map((q) => [q.id, q]));
const okRecipes = grade2.recipes.filter((r) => quality[r.id].level === 'ok').slice(0, 2);
const reviewRecipe = grade2.recipes.find((r) => quality[r.id].level === 'review');
const exemptFake = JSON.parse(JSON.stringify(okRecipes[0]));
exemptFake.id = 'K_EXEMPT_FAKE_01';
exemptFake.tier = 'EXEMPT';
const importSample = {
  meta: { dataset: 'verify-sample' },
  recipes: [...okRecipes, reviewRecipe, exemptFake],
  quality: [...okRecipes, reviewRecipe].map((r) => quality[r.id]),
};

const chrome = spawn(CHROME, [
  '--headless', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
  `--remote-debugging-port=${PORT}`, '--user-data-dir=/tmp/kanji-allinone-chrome',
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

  async function openPage(url) {
    const { targetId } = await send('Target.createTarget', { url });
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
    await sleep(900);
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
    return { S, evaluate, screenshot, targetId };
  }

  const page = await openPage('file://' + HTML);
  const { evaluate, screenshot } = page;

  /* ホーム・内蔵プール */
  check(await evaluate(`!!window.__allInOne && document.querySelectorAll('.modeCard').length === 5`),
    'ホームに5モードカード');
  check(await evaluate(`(() => {
      const rs = window.__allInOne.expandRecipes();
      return rs.length === 6609 &&
        rs.filter(r => r.tier === 'TIER_1_TYPO').length === 4510 &&
        rs.filter(r => r.tier === 'TIER_2_CALLIGRAPHY').length === 2099 &&
        rs.every(r => r.tier !== 'EXEMPT' && r._qualityLevel !== 'review') &&
        rs.every(r => r.baseStrokes.length && r.mistakeStrokes.length &&
          r.modeData.strokeTap && r.modeData.doctor && r.modeData.redPen);
    })()`), '内蔵プール6,609問（Tier1 4,510／Tier2 2,099、EXEMPT・要検品なし、全モード用メタデータ完備）');
  check(await evaluate(`(() => {
      const recipes = window.__allInOne.expandRecipes();
      return [
        ['日', 'E_HBAR_COUNT', 'added_stroke', 'tap_remove_dot'],
        ['皿', 'E_VBAR_COUNT', 'added_stroke', 'tap_remove_dot'],
        ['皿', 'E_VBAR_COUNT', 'missing_dot', 'tap_add_dot'],
        ['川', 'E_VBAR_COUNT', 'added_stroke', 'tap_remove_dot']
      ].every(([char, engine, role, action]) => recipes.some((r) =>
        r.char === char && r.engineId === engine &&
        r.virtualStrokes?.some((v) => v.role === role) && r.modeData.doctor.type === action &&
        r.mistakeStrokes.some((stroke, index) =>
          r.baseStrokes[index] && !r.virtualStrokes.some((v) => v.index === index) &&
          stroke.d !== r.baseStrokes[index].d)));
    })()`), '横画・縦画の再配置が統合版の出題と治療アクションに含まれる');
  check(await evaluate(`window.__allInOne.getActivePool().sets.length === 24`),
    '赤ペン先生の短文セット24冊内蔵');
  check(await evaluate(`document.documentElement.scrollHeight <= 768 &&
    document.documentElement.scrollWidth <= 1366`), '1366×768でスクロールなし');
  await screenshot('61_allinone_home.png');

  /* 学年・コース切替が起動先へ反映される */
  await evaluate(`document.querySelector('#gradeRow button[data-grade="2"]').click();
    document.querySelector('#tierRow button[data-tier="tier2"]').click();`);
  check(await evaluate(`document.getElementById('poolInfo').textContent.includes('2年') &&
    document.getElementById('poolInfo').textContent.includes('教科書体チェック')`),
    '学年・コース切替でプール表示が変わる');

  async function launchAndWait(modeKey) {
    await evaluate(`document.querySelector('.modeCard[data-mode="${modeKey}"]').click()`);
    const ok = await waitFor(async () => evaluate(
      `!!(document.getElementById('modeFrame').contentWindow || {}).__${modeKey}`));
    await sleep(350);
    return ok;
  }
  async function backHome() {
    await evaluate(`document.getElementById('homeBtn').click()`);
    await sleep(250);
  }
  const inFrame = (expr) => evaluate(
    `(() => { const w = document.getElementById('modeFrame').contentWindow; return (${expr}); })()`);

  /* mode1 画タップ */
  check(await launchAndWait('mode1'), 'mode1起動');
  check(await inFrame(`w.__mode1.state.grade === 2 && w.__mode1.state.mode === 'tier2' &&
    w.__mode1.pool().length > 0 && w.__mode1.pool().every(r => r.tier === 'TIER_2_CALLIGRAPHY' && r.grade === 2)`),
    'mode1へ学年2年・Tier2隔離が反映');
  await inFrame(`w.__mode1.onTap(w.__mode1.state.recipe.targetStrokeIndices[0])`);
  await sleep(700);
  check(await inFrame(`w.__mode1.state.solved === true`), 'mode1正解画タップで修復');
  await screenshot('62_allinone_mode1.png');
  await backHome();

  /* mode2 かんじお医者さん */
  check(await launchAndWait('mode2'), 'mode2起動');
  check(await inFrame(`w.__mode2.state.grade === 2 && w.__mode2.state.mode === 'tier2' &&
    !!w.__mode2.state.recipe.modeData.doctor`), 'mode2へ学年・コース反映＋doctorメタデータ');
  await inFrame(`w.__mode2.heal(true)`);
  await sleep(400);
  check(await inFrame(`w.__mode2.state.solved === true`), 'mode2治療完了（かんち）');
  await backHome();

  /* mode3 赤ペン先生 */
  check(await launchAndWait('mode3'), 'mode3起動');
  check(await inFrame(`w.__mode3.state.grade === 2 && w.__mode3.state.mode === 'tier2' &&
    w.__mode3.playableSets().length > 0 &&
    w.document.querySelectorAll('#notebookInner svg').length > 0`),
    'mode3縦書きノート表示＋成立セットあり');
  await backHome();

  /* mode4 16マス */
  check(await launchAndWait('mode4'), 'mode4起動');
  check(await inFrame(`w.__mode4.state.grade === 2 && w.__mode4.state.mode === 'tier2' &&
    w.document.querySelectorAll('#grid > *').length === 16`), 'mode4グリッド16マス表示');
  await inFrame(`w.__mode4.tapCell(w.__mode4.state.fakeIndices[0])`);
  await sleep(400);
  check(await inFrame(`w.__mode4.state.phase === 'compare'`), 'mode4ニセモノ発見→比較・解説表示');
  await backHome();

  /* mode5 じわじわアハ */
  check(await launchAndWait('mode5'), 'mode5起動');
  check(await inFrame(`w.__mode5.state.grade === 2 && w.__mode5.state.mode === 'tier2' &&
    w.__mode5.state.phase === 'morph'`), 'mode5変形フェーズ開始');
  await sleep(600);
  await inFrame(`w.__mode5.stopMorph(false)`);
  check(await inFrame(`w.__mode5.state.phase === 'locate'`), 'mode5 STOP→場所の特定フェーズ');
  await backHome();

  /* 全学年・Tier1へ戻す */
  await evaluate(`document.querySelector('#gradeRow button[data-grade="0"]').click();
    document.querySelector('#tierRow button[data-tier="tier1"]').click();`);

  /* 図鑑（進捗を仕込んで確認） */
  await evaluate(`(() => {
      const rs = window.__allInOne.expandRecipes();
      const prog = {};
      prog[rs[0].id] = { correct: 1, miss: 0, attempts: 1, firstTryCorrect: 1, weak: false };
      prog[rs[1].id] = { correct: 0, miss: 1, attempts: 1, firstTryCorrect: 0, weak: true };
      localStorage.setItem('kanji_machigai_progress_v1', JSON.stringify(prog));
      document.getElementById('zukanBtn').click();
    })()`);
  await sleep(300);
  check(await evaluate(`!document.getElementById('zukanModal').classList.contains('hidden') &&
    document.querySelectorAll('#zukanBody .chip').length >= 2 &&
    !!document.getElementById('weakRevengeBtn') &&
    document.querySelectorAll('#zukanBody .recordTable tr').length === 6`),
    '図鑑：クリア済みスタンプ・苦手マーク・にがてリベンジ起動・モード別記録表');
  await screenshot('63_allinone_zukan.png');
  await evaluate(`document.querySelector('[data-close="zukanModal"]').click()`);

  /* 先生用設定：インポート安全ガード */
  await evaluate(`document.getElementById('teacherBtn').click()`);
  await sleep(250);
  const importResult = await evaluate(`window.__allInOne.importFiles([
      new File([${JSON.stringify(JSON.stringify(importSample))}], 'sample.json',
        { type: 'application/json' })])`);
  check(importResult.added === 2 && importResult.review === 1 && importResult.exempt === 1,
    'インポート安全ガード（ok2件採用・要検品1件・EXEMPT1件を除外）',
    JSON.stringify(importResult));
  check(await evaluate(`window.__allInOne.expandRecipes().every(r => r.tier !== 'EXEMPT' &&
      r._qualityLevel !== 'review') &&
    document.getElementById('teacherStatus').textContent.includes('安全ガード')`),
    'インポート後もEXEMPT・要検品は出題プールに入らない');
  await screenshot('64_allinone_teacher.png');

  /* セルフビルド書き出し→単体動作 */
  const exportHtml = await evaluate(`window.__allInOne.buildExportHTML()`);
  fs.writeFileSync(EXPORT_HTML, exportHtml);
  check(exportHtml.includes('"exported":true') && exportHtml.length > 1000000,
    '書き出しHTML生成（プール埋め込み）', Math.round(exportHtml.length / 1024) + 'KB');
  const poolCount = await evaluate(`window.__allInOne.expandRecipes().length`);
  const exported = await openPage('file://' + EXPORT_HTML);
  check(await exported.evaluate(`!!window.__allInOne &&
      window.__allInOne.expandRecipes().length === ${poolCount} &&
      document.querySelectorAll('.modeCard').length === 5`),
    '書き出しHTML単体でホーム表示・プール一致');
  await exported.evaluate(`document.querySelector('.modeCard[data-mode="mode4"]').click()`);
  const exportModeOk = await waitFor(async () => exported.evaluate(
    `!!(document.getElementById('modeFrame').contentWindow || {}).__mode4`));
  check(exportModeOk, '書き出しHTML単体でモード起動');

  /* インポート保持（再読み込み） */
  await page.S('Page.reload', { ignoreCache: true });
  await sleep(1200);
  check(await evaluate(`!!window.__allInOne.getImportedPool() &&
      window.__allInOne.getImportedPool().recipes.length === 2`),
    'インポート分が端末に保持され再読み込みで復元');

  /* 学年別JSON全6ファイル（Phase 2実データ）のフルインポート */
  const server = http.createServer((req, res) => {
    const file = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'application/json',
                           'Access-Control-Allow-Origin': '*' });
      res.end(data);
    });
  });
  await new Promise((r) => server.listen(8899, '127.0.0.1', r));
  try {
    const fullResult = await evaluate(`(async () => {
        const files = [];
        for (let g = 1; g <= 6; g++) {
          const text = await (await fetch('http://127.0.0.1:8899/data/recipes/grade' + g + '.json')).text();
          files.push(new File([text], 'grade' + g + '.json', { type: 'application/json' }));
        }
        return window.__allInOne.importFiles(files);
      })()`);
    check(fullResult.files === 6 && fullResult.added + fullResult.replaced === 6609 && fullResult.review === 364 &&
      fullResult.exempt === 0,
      '学年別JSON全6ファイル（6,973件）インポート：品質ok6,609件採用・要検品364件除外',
      JSON.stringify(fullResult));
    check(await evaluate(`window.__allInOne.expandRecipes().length >= 6609 &&
        window.__allInOne.expandRecipes().every(r => r.tier !== 'EXEMPT' && r._qualityLevel !== 'review')`),
      'フルインポート後のプール（EXEMPT・要検品なし）');
    await evaluate(`document.querySelector('[data-close="teacherModal"]').click()`);
    check(await launchAndWait('mode2'), 'フルインポート後にmode2起動');
    check(await inFrame(`w.__mode2.pool().length > 1000`),
      'フルインポートが全モードへ反映（mode2プール1,000問超）');
    await backHome();
    const fullExport = await evaluate(`window.__allInOne.buildExportHTML()`);
    fs.writeFileSync('/tmp/kanji_export_full_test.html', fullExport);
    check(fullExport.includes('"exported":true'),
      'フルプール書き出しHTML生成', Math.round(fullExport.length / 1024) + 'KB');
    const exportedFull = await openPage('file:///tmp/kanji_export_full_test.html');
    check(await exportedFull.evaluate(`!!window.__allInOne &&
        window.__allInOne.expandRecipes().length >= 6609`),
      'フルプール書き出しHTML単体で起動・プール保持');
    await evaluate(`document.getElementById('teacherBtn').click();
      document.getElementById('clearImportBtn').click();`);
    await sleep(600);
    check(await evaluate(`window.__allInOne.expandRecipes().length === 6609 &&
        !window.__allInOne.getImportedPool()`),
      'インポート消去で内蔵6,609問へ復帰');
    await evaluate(`document.querySelector('[data-close="teacherModal"]').click()`);
  } finally {
    server.close();
  }

  /* 書き出し用タブからホームへ戻してリサイズ通知を受け取る。 */
  await page.S('Page.bringToFront');
  await page.S('Emulation.setDeviceMetricsOverride',
    { width: 1024, height: 768, deviceScaleFactor: 1, mobile: false });
  await sleep(500);
  check(await evaluate(`document.documentElement.scrollHeight <= 768 &&
    document.documentElement.scrollWidth <= 1024 &&
    document.querySelectorAll('.modeCard').length === 5`),
    '1024×768でもスクロールなし・カード表示');
  await screenshot('65_allinone_ipad.png');

  check(consoleErrors.length === 0, 'コンソールエラーなし', consoleErrors.slice(0, 3).join(' | '));
} finally {
  chrome.kill();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} PASS`);
if (failed.length) process.exit(1);
