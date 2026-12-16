/* =========================================================================
 * 漢字まちがい生成＆検品スタジオ v3.0 — UI（core.js の KanjiCore を利用）
 * 完全オフライン単一HTML。外部CDN・フォント・API不使用。
 * ========================================================================= */
'use strict';
const Core = KanjiCore;
const GUARD = EMBEDDED.guard;
const REGISTRY = EMBEDDED.registry;
const ENGINE_NAME = {};
for (const e of REGISTRY.engines) ENGINE_NAME[e.id] = e.name;
const DEMO_STD = [...'黒女末里博才寸作著好考和目川王質'.replace('著', '者')];
const DEMO_GUARD = [...'天糸春道神令北反口母'];
const DEMO_ALL = [...DEMO_STD, ...DEMO_GUARD];
const TIER_LABEL = { TIER_1_TYPO: 'Tier 1 明確な誤字', TIER_2_CALLIGRAPHY: 'Tier 2 書写差異', EXEMPT: 'EXEMPT 許容字形' };
const TIER_CLASS = { TIER_1_TYPO: 't1', TIER_2_CALLIGRAPHY: 't2', EXEMPT: 'ex' };

const charRecs = new Map();
for (const rec of EMBEDDED.chars) charRecs.set(rec[0], rec);
const kanjiCache = new Map();
const candCache = new Map();
function getKanji(ch) {
  if (!kanjiCache.has(ch)) {
    const rec = charRecs.get(ch);
    if (!rec) return null;
    kanjiCache.set(ch, Core.makeKanji(rec));
  }
  return kanjiCache.get(ch);
}
function getCandidates(ch) {
  if (!candCache.has(ch)) {
    const K = getKanji(ch);
    const cands = K ? Core.detectCandidates(K, GUARD, 8) : [];
    // 候補なし字への手作りレシピ（data/manual_recipes.json）も候補へ含める。
    // 学年別JSONのレシピとキーで紐付くよう、バッチ生成と同じ生成経路を使う。
    if (K) {
      for (const def of (EMBEDDED.manual || []).filter((d) => d.char === ch)) {
        const cand = Core.buildManualCandidate(K, GUARD, def.engineId, def.targetIdx, def.opts || {});
        if (!cand) continue;
        cand.label = def.label;
        cand.score = 90;
        if (def.tierOverride) {
          cand.defaultTier = def.tierOverride;
          cand.tier = def.tierOverride;
        }
        if (!cands.some((c) => c.key() === cand.key())) cands.push(cand);
      }
    }
    candCache.set(ch, cands);
  }
  return candCache.get(ch);
}

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let toastTimer = null;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.style.display = 'block';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.style.display = 'none'; }, 4200);
}
function download(filename, text) {
  const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 400);
}
function tierBadge(tier) {
  return `<span class="badge ${TIER_CLASS[tier]}">${TIER_LABEL[tier]}</span>`;
}

/* ---------- SVG描画（正字→誤字モーフ補間） ---------- */
function renderKanji(svg, K, opts) {
  opts = opts || {};
  const morph = opts.morph == null ? 1 : opts.morph;
  const cand = opts.cand || null;
  const amount = opts.amount == null ? 1 : opts.amount;
  const applied = cand ? cand.apply(amount) : { strokes: {}, extra: [] };
  const targets = new Set(cand ? cand.targetIndices : []);
  let h = '';
  if (opts.guide) {
    h += '<g stroke="#8fa3d9" stroke-width="0.5" stroke-dasharray="3 3" fill="none">';
    h += '<line x1="54.5" y1="0" x2="54.5" y2="109"/><line x1="0" y1="54.5" x2="109" y2="54.5"/>';
    h += '<line x1="36.3" y1="0" x2="36.3" y2="109"/><line x1="72.7" y1="0" x2="72.7" y2="109"/>';
    h += '<line x1="0" y1="36.3" x2="109" y2="36.3"/><line x1="0" y1="72.7" x2="109" y2="72.7"/>';
    h += '<rect x="4" y="4" width="101" height="101"/></g>';
    for (const g of K.groups) {
      if (g.depth !== 1) continue;
      const b = g.bbox;
      h += `<rect x="${b.x0.toFixed(1)}" y="${b.y0.toFixed(1)}" width="${b.w.toFixed(1)}" height="${b.h.toFixed(1)}" fill="none" stroke="#d98a16" stroke-width="0.7" stroke-dasharray="2 2"/>`;
      if (g.element) h += `<text x="${(b.x0 + 1).toFixed(1)}" y="${(b.y0 + 8).toFixed(1)}" font-size="7.5" fill="#b06f0e" font-weight="bold">${esc(g.element)}${g.position ? '・' + esc(g.position) : ''}</text>`;
    }
  }
  if (opts.ghost && cand && morph > 0) {
    h += '<g fill="none" stroke="#d5cdb4" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round">';
    for (const s of K.strokes) h += `<path d="${esc(s.d)}"/>`;
    h += '</g>';
  }
  h += '<g fill="none" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round">';
  for (const s of K.strokes) {
    const color = targets.has(s.index) && opts.highlight !== false ? '#c73e2e' : '#23262e';
    const m = applied.strokes[s.index];
    if (!m || morph === 0) {
      const op = m && morph === 0 ? 1 : 1;
      h += `<path d="${esc(s.d)}" stroke="${color}" opacity="${op}"/>`;
    } else {
      const pts = s.ptsN.map((p, k) => [p[0] + (m.pts[k][0] - p[0]) * morph, p[1] + (m.pts[k][1] - p[1]) * morph]);
      const op = 1 + (m.opacity - 1) * morph;
      h += `<path d="${Core.smoothPathD(pts)}" stroke="${color}" opacity="${op.toFixed(3)}"/>`;
    }
  }
  for (const e of applied.extra) {
    const c = Core.centroid(e.pts);
    const pts = e.pts.map((p) => [c[0] + (p[0] - c[0]) * morph, c[1] + (p[1] - c[1]) * morph]);
    h += `<path d="${Core.smoothPathD(pts)}" stroke="#c73e2e" opacity="${(e.opacity * morph).toFixed(3)}"/>`;
  }
  h += '</g>';
  if (opts.numbers) {
    h += '<g font-size="7" fill="#8a8271" font-weight="bold">';
    for (const s of K.strokes) {
      h += `<text x="${(s.start[0] - 6).toFixed(1)}" y="${(s.start[1] - 2).toFixed(1)}">${s.index + 1}</text>`;
    }
    h += '</g>';
  }
  svg.innerHTML = h;
  if (opts.viewBox) svg.setAttribute('viewBox', opts.viewBox);
  else svg.setAttribute('viewBox', '0 0 109 109');
}

/* ================= タブ切替 ================= */
let activeTab = 'studio';
function switchTab(name) {
  activeTab = name;
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.tabpage').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + name));
}
document.querySelectorAll('.tab-btn').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));

/* ================= タブ1: 単漢字スタジオ ================= */
const studio = {
  char: '作', K: null, cand: null, manual: false,
  morph: 1, amount: 1, loupeCenter: [54.5, 54.5],
};
function studioRecipe() {
  if (!studio.K || !studio.cand) return null;
  const seq = getCandidates(studio.char).indexOf(studio.cand) + 1 || 1;
  return Core.buildRecipe(studio.K, studio.cand, {
    scale: studio.amount, seq,
    grade: parseInt($('recipeGrade').value, 10),
    guardVersion: GUARD.meta.version,
  });
}
function renderStudio() {
  const K = studio.K, cand = studio.cand;
  if (!K) return;
  const opts = {
    cand, morph: studio.morph, amount: studio.amount,
    ghost: $('chkGhost').checked, guide: $('chkGuide').checked, numbers: $('chkNumbers').checked,
  };
  renderKanji($('studioSvg'), K, opts);
  const size = 109 / 2.2;
  const cx = Core.clamp(studio.loupeCenter[0], size / 2, 109 - size / 2);
  const cy = Core.clamp(studio.loupeCenter[1], size / 2, 109 - size / 2);
  renderKanji($('loupeSvg'), K, Object.assign({}, opts, {
    viewBox: `${(cx - size / 2).toFixed(1)} ${(cy - size / 2).toFixed(1)} ${size.toFixed(1)} ${size.toFixed(1)}`,
  }));
  $('morphVal').textContent = Math.round(studio.morph * 100) + '%';
  $('amountVal').textContent = Math.round(studio.amount * 100) + '%';
  // ガード判定バナー
  const banner = $('guardBanner');
  if (cand) {
    const tier = cand.tierAt(studio.amount);
    const g = cand.guardAt(studio.amount);
    banner.className = TIER_CLASS[tier];
    const rules = g.matched.length ? '／' + g.matched.map((r) => r.id).join(', ') : '／ガード一致なし';
    banner.innerHTML = `${tierBadge(tier)} <span>${esc(K.char)}「${esc(ENGINE_NAME[cand.engineId] || cand.engineId)}」${esc(cand.label)}${esc(rules)}</span>`;
    banner.title = g.matched.map((r) => `${r.id}: ${r.reason}`).join('\n');
  }
  $('studioCharInfo').innerHTML =
    `${esc(K.char)}（${K.grade ? K.grade + '年' : '学年未設定'}・${K.strokes.length}画・U+${K.char.codePointAt(0).toString(16).toUpperCase()}）<br>` +
    (cand ? `対象画: ${cand.targetIndices.map((i) => i >= K.strokes.length ? '追加画' : (i + 1) + '画目').join('、')}${studio.manual ? '（手動上書き）' : ''}` : '');
  // レシピプレビュー
  const res = studioRecipe();
  if (res && res.recipe) {
    $('recipePreview').textContent = JSON.stringify(res.recipe, null, 1);
    $('studioMsg').textContent = '';
    $('btnCopyRecipe').disabled = false;
    $('btnDownloadRecipe').disabled = false;
  } else {
    $('recipePreview').textContent = res ? JSON.stringify({
      char: K.char, engineId: cand.engineId, tier: 'EXEMPT',
      matchedRules: res.guard.matched.map((r) => ({ id: r.id, name: r.name, reason: r.reason })),
      note: res.error,
    }, null, 1) : '';
    $('studioMsg').textContent = res ? res.error : '';
    $('btnCopyRecipe').disabled = true;
    $('btnDownloadRecipe').disabled = true;
  }
  // 候補リストの選択状態
  document.querySelectorAll('#candList .cand-item').forEach((el, i) => {
    el.classList.toggle('sel', getCandidates(studio.char)[i] === cand);
  });
  document.querySelectorAll('#demoStdGrid button, #demoGuardGrid button, #charGrid button').forEach((el) => {
    el.classList.toggle('sel', el.dataset.char === studio.char);
  });
}
function selectCandidate(cand, manual) {
  studio.cand = cand;
  studio.manual = !!manual;
  if (cand) {
    $('engineSelect').value = cand.engineId;
    if (cand.engineId === 'E_VBAR_PIERCE_CLOSE' && cand.params.topExtend !== undefined) {
      $('topExtendSlider').value = Math.round(cand.params.topExtend);
      $('botExtendSlider').value = Math.round(cand.params.botExtend);
      $('topExtendVal').textContent = Math.round(cand.params.topExtend);
      $('botExtendVal').textContent = Math.round(cand.params.botExtend);
    }
    if (cand.engineId === 'E_HBAR_PIERCE_CLOSE' && cand.params.leftExtend !== undefined) {
      $('leftExtendSlider').value = Math.round(cand.params.leftExtend);
      $('rightExtendSlider').value = Math.round(cand.params.rightExtend);
      $('leftExtendVal').textContent = Math.round(cand.params.leftExtend);
      $('rightExtendVal').textContent = Math.round(cand.params.rightExtend);
    }
    const ti = cand.targetIndices.find((i) => i < studio.K.strokes.length);
    $('targetSelect').value = ti === undefined ? 'add' : String(ti);
    const c = ti === undefined ? [54.5, 54.5] : studio.K.strokes[ti].centroid;
    studio.loupeCenter = c;
  }
  renderStudio();
}
function selectChar(ch) {
  const K = getKanji(ch);
  if (!K) { toast(`「${ch}」は配当漢字1,026字に含まれていません`); return; }
  studio.char = ch;
  studio.K = K;
  studio.amount = 1;
  $('amountSlider').value = 100;
  if (K.grade) $('recipeGrade').value = String(K.grade);
  // 対象画セレクト
  const ts = $('targetSelect');
  ts.innerHTML = K.strokes.map((s) =>
    `<option value="${s.index}">${s.index + 1}画目（${esc(s.type || '種別なし')}・${esc(s.element || '—')}）</option>`).join('') +
    '<option value="add">追加画（点・画の追加）</option>';
  // 候補リスト
  const cands = getCandidates(ch);
  const detectedEngines = new Set(cands.map((c) => c.engineId));
  $('engineSelect').innerHTML = Core.ENGINE_IDS.map((id) =>
    `<option value="${id}">${detectedEngines.has(id) ? '● ' : ''}${esc(ENGINE_NAME[id])}（${id}）</option>`).join('');
  $('candList').innerHTML = cands.length ? cands.map((c, i) =>
    `<button class="cand-item" data-i="${i}">${tierBadge(c.tier)}<span>${esc(c.label)}<br><span class="eng">${esc(ENGINE_NAME[c.engineId])} ${esc(c.engineId)}</span></span></button>`).join('')
    : '<div style="font-size:12.5px;color:#6b6450;font-weight:700;padding:6px">自動検出候補がありません。エンジンと対象画を手動指定してください。</div>';
  document.querySelectorAll('#candList .cand-item').forEach((el) => {
    el.addEventListener('click', () => selectCandidate(cands[parseInt(el.dataset.i, 10)], false));
  });
  const first = cands.find((c) => c.tier !== 'EXEMPT') || cands[0] || null;
  if (first) selectCandidate(first, false);
  else {
    studio.cand = Core.buildManualCandidate(K, GUARD, 'E_STROKE_DETACH', 0);
    studio.manual = true;
    renderStudio();
  }
}
function manualOverride() {
  const engineId = $('engineSelect').value;
  const tv = $('targetSelect').value;
  const targetIdx = tv === 'add' ? null : parseInt(tv, 10);
  // 縦画突き抜けは上突き抜け量・下突き抜け量を両方設定できる（モック仕様）
  const opts = tv === 'add' ? { variant: 'add' }
    : engineId === 'E_VBAR_PIERCE_CLOSE'
      ? { topExtend: parseInt($('topExtendSlider').value, 10),
          botExtend: parseInt($('botExtendSlider').value, 10) }
      : engineId === 'E_HBAR_PIERCE_CLOSE'
      ? { leftExtend: parseInt($('leftExtendSlider').value, 10),
          rightExtend: parseInt($('rightExtendSlider').value, 10) }
      : {};
  const cand = Core.buildManualCandidate(studio.K, GUARD, engineId, targetIdx, opts);
  if (!cand) {
    $('studioMsg').textContent = `「${ENGINE_NAME[engineId]}」はこの字形には適用できません（左右構成が必要など）`;
    return;
  }
  selectCandidate(cand, true);
}
function buildCharGrid() {
  const filter = $('charGradeFilter').value;
  const q = $('charSearch').value.trim();
  let chars;
  if (q) {
    chars = [...charRecs.keys()].filter((ch) =>
      ch === q || ch.codePointAt(0).toString(16) === q.toLowerCase().replace(/^0x/, ''));
    if (!chars.length && q.length === 1) chars = [q];
  } else if (filter === 'demo') chars = DEMO_ALL;
  else if (filter === 'all') chars = [...charRecs.keys()];
  else chars = [...EMBEDDED.grades[filter]];
  $('charGrid').innerHTML = chars.map((ch) =>
    `<button data-char="${esc(ch)}" title="${esc(ch)}">${esc(ch)}</button>`).join('');
  document.querySelectorAll('#charGrid button').forEach((el) => {
    el.addEventListener('click', () => selectChar(el.dataset.char));
  });
  document.querySelectorAll('#charGrid button').forEach((el) => {
    el.classList.toggle('sel', el.dataset.char === studio.char);
  });
}
function initStudio() {
  $('demoStdGrid').innerHTML = DEMO_STD.map((ch) => `<button data-char="${ch}">${ch}</button>`).join('');
  $('demoGuardGrid').innerHTML = DEMO_GUARD.map((ch) => `<button data-char="${ch}">${ch}</button>`).join('');
  document.querySelectorAll('#demoStdGrid button, #demoGuardGrid button').forEach((el) => {
    el.addEventListener('click', () => selectChar(el.dataset.char));
  });
  $('charGradeFilter').addEventListener('change', buildCharGrid);
  $('charSearch').addEventListener('input', buildCharGrid);
  $('morphSlider').addEventListener('input', (e) => { studio.morph = e.target.value / 100; renderStudio(); });
  $('amountSlider').addEventListener('input', (e) => { studio.amount = e.target.value / 100; renderStudio(); });
  for (const id of ['topExtendSlider', 'botExtendSlider', 'leftExtendSlider', 'rightExtendSlider']) {
    $(id).addEventListener('input', (e) => {
      $(id.replace('Slider', 'Val')).textContent = e.target.value;
      if (['E_VBAR_PIERCE_CLOSE', 'E_HBAR_PIERCE_CLOSE'].includes($('engineSelect').value)) manualOverride();
    });
  }
  $('engineSelect').addEventListener('change', manualOverride);
  $('targetSelect').addEventListener('change', manualOverride);
  $('recipeGrade').addEventListener('change', renderStudio);
  for (const id of ['chkGhost', 'chkGuide', 'chkNumbers']) $(id).addEventListener('change', renderStudio);
  $('studioSvg').addEventListener('mousemove', (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    studio.loupeCenter = [(e.clientX - r.left) / r.width * 109, (e.clientY - r.top) / r.height * 109];
    renderStudio();
  });
  $('btnCopyRecipe').addEventListener('click', async () => {
    const res = studioRecipe();
    if (!res || !res.recipe) return;
    const text = JSON.stringify(res.recipe, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      toast('レシピJSONをコピーしました');
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      toast('レシピJSONをコピーしました');
    }
  });
  $('btnDownloadRecipe').addEventListener('click', () => {
    const res = studioRecipe();
    if (!res || !res.recipe) return;
    download(`kanji_recipe_${res.recipe.char}_${res.recipe.engineId}.json`,
      JSON.stringify(res.recipe, null, 2));
    toast('レシピJSONをダウンロードしました');
  });
  buildCharGrid();
  selectChar('作');
}

/* ================= タブ2: バッチ検品 ================= */
const STATUS_KEY = 'kanjiStudioV3.status.v1';
let statusMap = {};
try {
  const parsed = JSON.parse(localStorage.getItem(STATUS_KEY) || '{}');
  statusMap = (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
} catch (e) { statusMap = {}; }
let statusSaveWarned = false;
function saveStatus() {
  try { localStorage.setItem(STATUS_KEY, JSON.stringify(statusMap)); }
  catch (e) {
    if (!statusSaveWarned) {
      statusSaveWarned = true;
      toast('検品状態を端末に保存できませんでした。途中保存JSONで書き出してください');
    }
  }
}
function sanitizeStatus(val) {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return null;
  const out = {};
  if (val.status === 'ok' || val.status === 'ng') out.status = val.status;
  if (val.tierOverride === 'TIER_1_TYPO' || val.tierOverride === 'TIER_2_CALLIGRAPHY') {
    out.tierOverride = val.tierOverride;
  }
  return Object.keys(out).length ? out : null;
}
const batch = {
  items: [],        // [{char, grade, cand}]
  filtered: [],
  index: 0,
  morph: 1,
  scopeLabel: '',
  generating: false,
};
function itemStatus(item) { return statusMap[item.cand.key()] || {}; }
/* Phase 2データセット読み込み時のメタデータ・品質フラグ（候補キー→{recipe, quality}） */
const importedMeta = new Map();
function canonicalJson(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}
function importedKey(char, engineId, targetIndices, params) {
  return [char, engineId, (targetIndices || []).join('.'), canonicalJson(params || {})].join('|');
}
function itemImported(item) {
  return importedMeta.get(importedKey(item.char, item.cand.engineId, item.cand.targetIndices, item.cand.params)) || null;
}
function itemTier(item) { return itemStatus(item).tierOverride || item.cand.tier; }
function currentItem() { return batch.filtered[batch.index] || null; }

async function generateBatch(chars, scopeLabel) {
  if (batch.generating) return;
  batch.generating = true;
  batch.scopeLabel = scopeLabel;
  const prog = $('batchProgress');
  prog.style.display = '';
  prog.value = 0;
  const items = [];
  const chunk = 48;
  for (let i = 0; i < chars.length; i += chunk) {
    for (const ch of chars.slice(i, i + chunk)) {
      const K = getKanji(ch);
      if (!K) continue;
      for (const cand of getCandidates(ch)) items.push({ char: ch, grade: K.grade, cand });
    }
    prog.value = Math.round(Math.min(chars.length, i + chunk) / chars.length * 100);
    $('batchStats').textContent = `解析中… ${Math.min(chars.length, i + chunk)}/${chars.length}字`;
    await new Promise((r) => setTimeout(r, 0));
  }
  prog.style.display = 'none';
  batch.items = items;
  batch.index = 0;
  batch.generating = false;
  const counts = { TIER_1_TYPO: 0, TIER_2_CALLIGRAPHY: 0, EXEMPT: 0 };
  const charsWith = new Set();
  for (const it of items) { counts[it.cand.tier]++; charsWith.add(it.char); }
  $('batchStats').textContent =
    `${scopeLabel}: ${chars.length}字中${charsWith.size}字に候補${items.length}件` +
    `（Tier1 ${counts.TIER_1_TYPO}／Tier2 ${counts.TIER_2_CALLIGRAPHY}／EXEMPT除外 ${counts.EXEMPT}）`;
  applyBatchFilters();
  toast(`${scopeLabel}の解析が完了しました（候補${items.length}件、EXEMPT ${counts.EXEMPT}件を自動除外）`);
}
function applyBatchFilters() {
  const fg = $('filterGrade').value;
  const ft = $('filterTier').value;
  const fs = $('filterStatus').value;
  const fq = $('filterQuality') ? $('filterQuality').value : 'all';
  batch.filtered = batch.items.filter((it) => {
    if (fg === 'demo' && !DEMO_ALL.includes(it.char)) return false;
    if (fg !== 'all' && fg !== 'demo' && it.grade !== parseInt(fg, 10)) return false;
    const tier = itemTier(it);
    if (ft === 'all' && tier === 'EXEMPT') return false;
    if (ft !== 'all' && tier !== ft) return false;
    const st = itemStatus(it).status || 'none';
    if (fs !== 'all' && st !== fs) return false;
    if (fq !== 'all') {
      const imp = itemImported(it);
      const level = imp && imp.quality ? imp.quality.level : null;
      if (fq === 'review' && level !== 'review') return false;
      if (fq === 'ok' && level === 'review') return false;
    }
    return true;
  });
  batch.index = Core.clamp(batch.index, 0, Math.max(0, batch.filtered.length - 1));
  const ok = batch.items.filter((it) => itemStatus(it).status === 'ok').length;
  const ng = batch.items.filter((it) => itemStatus(it).status === 'ng').length;
  $('batchCount').textContent = batch.items.length
    ? `表示 ${batch.filtered.length}件／採用OK ${ok}・却下NG ${ng}・未検品 ${batch.items.length - ok - ng}` : '';
  renderBatchList();
  renderBatchDetail();
}
function renderBatchList() {
  const list = $('batchList');
  const total = batch.filtered.length;
  if (!total) {
    list.innerHTML = '<div style="font-size:12.5px;color:#6b6450;font-weight:700;padding:6px">表示できる候補がありません。解析実行かフィルタ変更をしてください。</div>';
    return;
  }
  // 現在位置を中心に最大240件だけ描画（全件でも軽く保つ）
  const win = 240;
  let start = Core.clamp(batch.index - 80, 0, Math.max(0, total - win));
  const slice = batch.filtered.slice(start, start + win);
  list.innerHTML = slice.map((it, k) => {
    const idx = start + k;
    const st = itemStatus(it).status;
    const stBadge = st === 'ok' ? '<span class="badge ok">採用</span>'
      : st === 'ng' ? '<span class="badge ng">却下</span>' : '<span class="badge none">未</span>';
    const imp = itemImported(it);
    const qBadge = imp && imp.quality && imp.quality.level === 'review'
      ? '<span class="badge review">要検品</span>' : '';
    return `<button class="batch-item ${idx === batch.index ? 'sel' : ''}" data-i="${idx}">
      <span class="ch">${esc(it.char)}</span>${tierBadge(itemTier(it))}${stBadge}${qBadge}
      <span class="sub">${esc(it.cand.label)}<br>${esc(ENGINE_NAME[it.cand.engineId])}</span></button>`;
  }).join('') + (total > win ? `<div style="font-size:11.5px;color:#6b6450;font-weight:700;padding:4px">全${total}件中 ${start + 1}〜${start + slice.length}件を表示（←→で移動）</div>` : '');
  list.querySelectorAll('.batch-item').forEach((el) => {
    el.addEventListener('click', () => { batch.index = parseInt(el.dataset.i, 10); renderBatchList(); renderBatchDetail(); });
  });
  const sel = list.querySelector('.batch-item.sel');
  if (sel) sel.scrollIntoView({ block: 'nearest' });
}
function renderBatchDetail() {
  const it = currentItem();
  const detail = $('batchDetail');
  if (!it) {
    detail.innerHTML = '候補が選択されていません。';
    $('compareTitle').textContent = '正解と誤字候補の比較';
    return;
  }
  const K = getKanji(it.char);
  renderKanji($('baseSvg'), K, { morph: 0, highlight: false });
  renderKanji($('mistakeSvg'), K, { cand: it.cand, morph: batch.morph, ghost: true });
  $('batchMorphVal').textContent = Math.round(batch.morph * 100) + '%';
  $('compareTitle').textContent = `「${it.char}」（${it.grade}年）${ENGINE_NAME[it.cand.engineId]} — ${batch.index + 1}/${batch.filtered.length}件目`;
  $('mistakeCap').textContent = itemTier(it) === 'EXEMPT' ? 'EXEMPT候補（出題除外）' : '誤字候補';
  const st = itemStatus(it);
  const g = it.cand.guardAt(1);
  detail.innerHTML =
    `<div class="row">${tierBadge(itemTier(it))}` +
    (st.tierOverride ? '<span class="badge none">Tier手動変更</span>' : '') +
    (st.status === 'ok' ? '<span class="badge ok">採用OK</span>' : st.status === 'ng' ? '<span class="badge ng">却下NG</span>' : '<span class="badge none">未検品</span>') +
    `</div>` +
    `<div style="margin-top:6px"><b>${esc(it.char)}</b>（${it.grade}年・${K.strokes.length}画） ${esc(it.cand.label)}</div>` +
    `<div class="mono">${esc(it.cand.engineId)}<br>params: ${esc(JSON.stringify(it.cand.params))}<br>対象画: ${it.cand.targetIndices.map((i) => i >= K.strokes.length ? '追加画' : (i + 1) + '画目').join('、')}</div>` +
    `<div style="margin-top:6px">${esc(it.cand.explanation)}</div>` +
    importedDetailHtml(it) +
    (g.matched.length
      ? g.matched.map((r) => `<div class="rule"><b>${esc(r.id)}</b> ${esc(r.name)} ${tierBadge(r.tierOverride)}<br>${esc(r.reason)}${r.safeguardNote ? `<br><span style="color:#7c2115">${esc(r.safeguardNote)}</span>` : ''}</div>`).join('')
      : '<div class="rule">例外ガード一致なし（既定Tierで判定）</div>');
}
function importedDetailHtml(item) {
  const imp = itemImported(item);
  if (!imp) return '';
  const r = imp.recipe;
  const q = imp.quality;
  const sentence = r.modeData && r.modeData.redPen && r.modeData.redPen.sampleSentences &&
    r.modeData.redPen.sampleSentences[0];
  let h = '<div class="rule"><b>Phase 2データ</b> ' + esc(r.id);
  if (q && q.level === 'review') h += ' <span class="badge review">要検品</span>';
  if (q && q.reasons && q.reasons.length) h += `<br>要検品理由: ${esc(q.reasons.join('／'))}`;
  if (r.modeData) {
    h += `<br>ヒント: ${esc(r.modeData.strokeTap.partPositionHint)}／${esc(r.modeData.strokeTap.categoryHint)}`;
    h += `<br>アドバイス: ${esc(r.modeData.redPen.adviceCorrect)}`;
    if (sentence) h += `<br>例文: ${esc(sentence.text)}`;
  }
  return h + '</div>';
}
function setItemStatus(status) {
  const it = currentItem();
  if (!it) return;
  if (status === 'ok' && itemTier(it) === 'EXEMPT') {
    $('batchMsg').textContent = 'EXEMPT（許容字形）は採用できません。自動ブロック対象です。';
    return;
  }
  const key = it.cand.key();
  statusMap[key] = Object.assign({}, statusMap[key], { status });
  saveStatus();
  $('batchMsg').textContent = '';
  applyBatchFilters();
  // フィルタで現在項目が消えた場合は同じindexが次の未検品を指す。
  // 残っている場合だけ次へ進める（1件飛ばし防止）。
  const cur = currentItem();
  if (cur && cur.cand.key() === key && batch.index < batch.filtered.length - 1) {
    batch.index++;
    renderBatchList(); renderBatchDetail();
  }
}
function toggleItemTier() {
  const it = currentItem();
  if (!it) return;
  if (it.cand.tier === 'EXEMPT') {
    $('batchMsg').textContent = 'EXEMPTはガードによる自動除外のためTier変更できません。';
    return;
  }
  const key = it.cand.key();
  const cur = itemTier(it);
  const next = cur === 'TIER_1_TYPO' ? 'TIER_2_CALLIGRAPHY' : 'TIER_1_TYPO';
  statusMap[key] = Object.assign({}, statusMap[key], { tierOverride: next === it.cand.tier ? undefined : next });
  if (!statusMap[key].tierOverride) delete statusMap[key].tierOverride;
  saveStatus();
  applyBatchFilters();
}
function moveBatch(delta) {
  if (!batch.filtered.length) return;
  batch.index = Core.clamp(batch.index + delta, 0, batch.filtered.length - 1);
  renderBatchList();
  renderBatchDetail();
}
function adoptedRecipes() {
  const recipes = [];
  const seqByChar = {};
  for (const it of batch.items) {
    if (itemStatus(it).status !== 'ok') continue;
    const K = getKanji(it.char);
    seqByChar[it.char] = (seqByChar[it.char] || 0) + 1;
    const imp = itemImported(it);
    if (imp && imp.recipe) {
      const recipe = JSON.parse(JSON.stringify(imp.recipe));
      const tierOverride = itemStatus(it).tierOverride;
      if (tierOverride && tierOverride !== recipe.tier &&
          (tierOverride === 'TIER_1_TYPO' || tierOverride === 'TIER_2_CALLIGRAPHY')) {
        recipe.tier = tierOverride;
        if (recipe.guardCheck) {
          recipe.guardCheck.status = tierOverride === 'TIER_2_CALLIGRAPHY' ? 'TIER_2_ISOLATED' : 'PASSED';
        }
      }
      // 最終防衛: EXEMPT・不正tierは書き出さない
      if (recipe.tier !== 'TIER_1_TYPO' && recipe.tier !== 'TIER_2_CALLIGRAPHY') continue;
      if (!recipe.id) recipe.id = Core.recipeId(it.char, seqByChar[it.char]);
      recipes.push(recipe);
      continue;
    }
    const res = Core.buildRecipe(K, it.cand, {
      seq: seqByChar[it.char], tierOverride: itemStatus(it).tierOverride,
      guardVersion: GUARD.meta.version,
    });
    if (res.recipe) recipes.push(res.recipe);
  }
  // 現在の解析スコープ外で採用済みの分も書き出す（学年を切り替えて検品を
  // 続けると前学年分が黙って消える欠陥の修正）。候補はキーで再生成する。
  const inScope = new Set(batch.items.map((it) => it.cand.key()));
  for (const [key, val] of Object.entries(statusMap)) {
    if (inScope.has(key) || !val || val.status !== 'ok') continue;
    const char = key.split('|')[0];
    const cand = getCandidates(char).find((c) => c.key() === key);
    if (!cand || cand.tier === 'EXEMPT') continue;
    seqByChar[char] = (seqByChar[char] || 0) + 1;
    const res = Core.buildRecipe(getKanji(char), cand, {
      seq: seqByChar[char], tierOverride: val.tierOverride,
      guardVersion: GUARD.meta.version,
    });
    if (res.recipe) recipes.push(res.recipe);
  }
  return recipes;
}
function exportMeta() {
  return {
    schema: 'kanji_recipe_schema_v1', version: '1.0.0',
    exportedAt: new Date().toISOString(), scope: batch.scopeLabel,
    note: 'KanjiVG (CC BY-SA 3.0) 由来の筆画を誤字生成のため改変。出典: https://kanjivg.tagaini.net',
  };
}
function initBatch() {
  const runDemo = () => { switchTab('batch'); generateBatch(DEMO_ALL, '内蔵デモ26字'); };
  $('btnDemoBatch').addEventListener('click', runDemo);
  $('btnDemoBatchHead').addEventListener('click', runDemo);
  $('btnGradeBatch').addEventListener('click', () => {
    const g = $('batchGradeScope').value;
    generateBatch([...EMBEDDED.grades[g]], `${g}年`);
  });
  $('btnAllBatch').addEventListener('click', () => generateBatch([...charRecs.keys()], '全1,026字'));
  for (const id of ['filterGrade', 'filterTier', 'filterStatus', 'filterQuality']) {
    $(id).addEventListener('change', () => { batch.index = 0; applyBatchFilters(); });
  }
  $('batchMorph').addEventListener('input', (e) => { batch.morph = e.target.value / 100; renderBatchDetail(); });
  $('btnAdopt').addEventListener('click', () => setItemStatus('ok'));
  $('btnReject').addEventListener('click', () => setItemStatus('ng'));
  $('btnTierToggle').addEventListener('click', toggleItemTier);
  $('btnToStudio').addEventListener('click', toStudioFromBatch);
  $('btnBatchPrev').addEventListener('click', () => moveBatch(-1));
  $('btnBatchNext').addEventListener('click', () => moveBatch(1));
  $('btnExportAll').addEventListener('click', () => {
    const recipes = adoptedRecipes();
    if (!recipes.length) { toast('採用OKの候補がありません（Aキーで採用してください）'); return; }
    download('kanji_recipes_all.json', JSON.stringify({ meta: exportMeta(), recipes }, null, 2));
    toast(`採用OK ${recipes.length}件を全学年JSONで書き出しました`);
  });
  $('btnExportGrades').addEventListener('click', async () => {
    const recipes = adoptedRecipes();
    if (!recipes.length) { toast('採用OKの候補がありません（Aキーで採用してください）'); return; }
    let files = 0;
    for (let g = 1; g <= 6; g++) {
      const rs = recipes.filter((r) => r.grade === g);
      if (!rs.length) continue;
      download(`kanji_grade${g}.json`, JSON.stringify({ meta: exportMeta(), recipes: rs }, null, 2));
      files++;
      await new Promise((r) => setTimeout(r, 350));
    }
    toast(`採用OK ${recipes.length}件を学年別${files}ファイルで書き出しました`);
  });
  $('btnSaveProgress').addEventListener('click', () => {
    download('kanji_studio_v3_progress.json', JSON.stringify({
      type: 'kanji-studio-v3-progress', version: 1,
      savedAt: new Date().toISOString(), scope: batch.scopeLabel, status: statusMap,
    }, null, 2));
    toast('途中保存JSONを書き出しました');
  });
  $('resumeFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      resumeFromData(data);
    } catch (err) {
      $('batchMsg').textContent = '再読み込みに失敗しました: ' + err.message;
    }
    e.target.value = '';
  });
  $('svgFiles').addEventListener('change', (e) => importSvgFiles([...e.target.files]));
  $('svgDir').addEventListener('change', (e) => importSvgFiles([...e.target.files]));
  const batchSection = $('tab-batch');
  batchSection.addEventListener('dragover', (e) => { e.preventDefault(); batchSection.classList.add('dragover'); });
  batchSection.addEventListener('dragleave', () => batchSection.classList.remove('dragover'));
  batchSection.addEventListener('drop', async (e) => {
    e.preventDefault();
    batchSection.classList.remove('dragover');
    const files = [];
    const entries = [...(e.dataTransfer.items || [])].map((it) => it.webkitGetAsEntry && it.webkitGetAsEntry()).filter(Boolean);
    if (entries.length) {
      const walk = async (entry) => {
        if (entry.isFile) {
          await new Promise((res) => entry.file((f) => { files.push(f); res(); }, res));
        } else if (entry.isDirectory) {
          const reader = entry.createReader();
          // readEntriesは分割返却されるため空になるまで繰り返す
          for (;;) {
            const list = await new Promise((res) => reader.readEntries(res, () => res([])));
            if (!list.length) break;
            for (const en of list) await walk(en);
          }
        }
      };
      for (const en of entries) await walk(en);
    } else {
      files.push(...e.dataTransfer.files);
    }
    importSvgFiles(files);
  });
  document.addEventListener('keydown', (e) => {
    if (activeTab !== 'batch' || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
    const k = e.key.toLowerCase();
    if (k === 'a') setItemStatus('ok');
    else if (k === 'd') setItemStatus('ng');
    else if (k === 't') toggleItemTier();
    else if (k === 'e') toStudioFromBatch();
    else if (e.key === 'ArrowRight') { e.preventDefault(); moveBatch(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); moveBatch(-1); }
  });
}
function toStudioFromBatch() {
  const it = currentItem();
  if (!it) return;
  switchTab('studio');
  selectChar(it.char);
  const cand = getCandidates(it.char).find((c) => c.key() === it.cand.key()) || it.cand;
  selectCandidate(cand, false);
  toast(`「${it.char}」をスタジオで微調整できます`);
}
async function resumeFromData(data) {
  const { converted } = Core.normalizeImportedData(data);
  let applied = 0;
  if (data && data.type === 'kanji-studio-v3-progress' && data.status) {
    for (const [key, val] of Object.entries(data.status)) {
      const clean = sanitizeStatus(val);
      if (!clean) continue;
      const parts = key.split('|');
      if (parts.length >= 2) parts[1] = Core.normalizeEngineId(parts[1]);
      statusMap[parts.join('|')] = clean;
      applied++;
    }
    saveStatus();
    applyBatchFilters();
    $('batchMsg').textContent = '';
    toast(`再読み込み完了: ${applied}件の検品状態を復元` +
      (converted.length ? `（旧エンジンID変換: ${[...new Set(converted)].join(', ')}）` : ''));
    return;
  }
  const recipes = Array.isArray(data) ? data : (data.recipes || []);
  const isDataset = !!(data && data.meta && data.meta.dataset === 'kanji-machigai-phase2');
  if (isDataset) {
    // Phase 2データセット: 対象字を解析し、メタデータ・品質フラグを候補へ紐付ける。
    // 未検品データなので採用状態にはしない。
    const qualityById = new Map((data.quality || []).map((q) => [q.id, q]));
    const chars = [...new Set(recipes.map((r) => r.char).filter(Boolean))];
    await generateBatch(chars, `Phase 2データセット${data.meta.grade ? ' ' + data.meta.grade + '年' : ''}`);
    importedMeta.clear();
    let matched = 0;
    let review = 0;
    for (const r of recipes) {
      const quality = qualityById.get(r.id) || null;
      importedMeta.set(
        importedKey(r.char, r.engineId, r.targetStrokeIndices, r.engineParams),
        { recipe: r, quality });
      if (quality && quality.level === 'review') review++;
    }
    for (const it of batch.items) if (itemImported(it)) matched++;
    applyBatchFilters();
    $('batchMsg').textContent = '';
    toast(`Phase 2データセット読み込み完了: レシピ${recipes.length}件中${matched}件を候補へ紐付け（要検品${review}件）`);
    return;
  }
  for (const r of recipes) {
    if (!r.char || !r.engineId) continue;
    // 現在の候補と照合して採用状態を復元
    if (r.tier !== 'TIER_1_TYPO' && r.tier !== 'TIER_2_CALLIGRAPHY') continue;
    const cand = getCandidates(r.char).find((c) =>
      c.engineId === r.engineId && c.tier !== 'EXEMPT' &&
      JSON.stringify(c.targetIndices) === JSON.stringify(r.targetStrokeIndices || []) &&
      (!r.engineParams || canonicalJson(c.params) === canonicalJson(r.engineParams)));
    if (cand) {
      statusMap[cand.key()] = Object.assign({}, statusMap[cand.key()],
        { status: 'ok', tierOverride: r.tier !== cand.tier ? r.tier : undefined });
      if (!statusMap[cand.key()].tierOverride) delete statusMap[cand.key()].tierOverride;
      applied++;
    }
  }
  saveStatus();
  applyBatchFilters();
  $('batchMsg').textContent = '';
  toast(`再読み込み完了: ${applied}件の検品状態を復元` +
    (converted.length ? `（旧エンジンID変換: ${[...new Set(converted)].join(', ')}）` : ''));
}

/* ---------- 外部KanjiVG SVG取り込み ---------- */
function parseKanjiVgSvg(text, filename) {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const allG = [...doc.querySelectorAll('g')];
  const pathsRoot = allG.find((g) => (g.getAttribute('id') || '').includes('StrokePaths')) || doc.documentElement;
  const charGroup = [...pathsRoot.children].find((el) => el.tagName === 'g') || pathsRoot;
  let char = charGroup.getAttribute('kvg:element');
  if (!char && filename) {
    const m = filename.match(/([0-9a-fA-F]{4,5})\.svg$/);
    if (m) char = String.fromCodePoint(parseInt(m[1], 16));
  }
  if (!char) return null;
  const pathEls = [...charGroup.querySelectorAll('path')];
  const indexOfPath = new Map(pathEls.map((p, i) => [p, i]));
  const strokes = pathEls.map((p) => {
    let smallest = null, nearestPos = null;
    let node = p.parentNode;
    while (node && node !== charGroup.parentNode) {
      if (node.tagName === 'g') {
        if (!smallest && node.getAttribute('kvg:element')) smallest = node.getAttribute('kvg:element');
        if (!nearestPos && node.getAttribute('kvg:position')) nearestPos = node.getAttribute('kvg:position');
      }
      if (node === charGroup) break;
      node = node.parentNode;
    }
    return [p.getAttribute('d'), p.getAttribute('kvg:type'), smallest, nearestPos];
  });
  const groups = [];
  const walk = (g, depth) => {
    for (const child of g.children) {
      if (child.tagName !== 'g') continue;
      const idx = [...child.querySelectorAll('path')].map((p) => indexOfPath.get(p)).filter((i) => i !== undefined);
      if (idx.length) {
        groups.push([child.getAttribute('kvg:element'), child.getAttribute('kvg:position'),
          depth, idx, child.getAttribute('kvg:original')]);
      }
      walk(child, depth + 1);
    }
  };
  walk(charGroup, 1);
  return { char, strokes, groups };
}
async function importSvgFiles(files) {
  const svgs = files.filter((f) => /\.svg$/i.test(f.name));
  if (!svgs.length) { $('batchMsg').textContent = 'SVGファイルが見つかりませんでした'; return; }
  let imported = 0, skipped = 0;
  const importedChars = [];
  for (const f of svgs) {
    try {
      const parsed = parseKanjiVgSvg(await f.text(), f.name);
      if (!parsed || !charRecs.has(parsed.char)) { skipped++; continue; }
      const grade = charRecs.get(parsed.char)[1];
      charRecs.set(parsed.char, [parsed.char, grade, parsed.strokes, parsed.groups]);
      kanjiCache.delete(parsed.char);
      candCache.delete(parsed.char);
      imported++;
      importedChars.push(parsed.char);
    } catch (e) {
      skipped++;
    }
  }
  $('batchMsg').textContent = '';
  toast(`KanjiVG SVG取り込み: 配当漢字${imported}字を反映、対象外${skipped}件をスキップ`);
  if (importedChars.length) generateBatch([...new Set(importedChars)], '取り込みSVG');
}

/* ================= タブ3: 例外ガード辞書 ================= */
function allRules() {
  return [...(GUARD.radicalRules || []), ...(GUARD.characterRules || [])];
}
function renderRules() {
  const q = $('ruleSearch').value.trim();
  const ft = $('ruleTierFilter').value;
  const fe = $('ruleEngineFilter').value;
  const rules = allRules().filter((r) => {
    if (ft !== 'all' && r.tierOverride !== ft) return false;
    if (fe !== 'all' && !r.targetEngines.includes(fe)) return false;
    if (q && !(r.id + r.name + r.reason).includes(q)) return false;
    return true;
  });
  $('ruleCount').textContent = `${rules.length}/${allRules().length}ルール`;
  $('ruleList').innerHTML = rules.map((r) => {
    const m = r.match || {};
    const matchText = [
      m.chars ? '対象字: ' + m.chars.join('') : '',
      m.kvgElement ? '要素: ' + m.kvgElement.join('・') : '',
      m.kvgPosition ? '位置: ' + m.kvgPosition.join(',') : '',
      m.excludeChars ? '除外字: ' + m.excludeChars.join('') : '',
      r.paramsCondition ? '条件: ' + JSON.stringify(r.paramsCondition) : '',
    ].filter(Boolean).join('　');
    return `<div class="rule-card">
      <div class="head"><span class="rid">${esc(r.id)}</span><span class="rname">${esc(r.name)}</span>${tierBadge(r.tierOverride)}</div>
      <div class="meta">${esc(matchText)}<br>対象エンジン: ${r.targetEngines.map(esc).join(', ')}</div>
      <div class="reason">${esc(r.reason)}</div>
      ${r.safeguardNote ? `<div class="safeguard">誤爆防止: ${esc(r.safeguardNote)}</div>` : ''}
    </div>`;
  }).join('') || '<div style="font-weight:700;color:#6b6450;padding:6px">条件に合うルールがありません。</div>';
}
function runSimulator() {
  const ch = [...$('simChar').value.trim()][0] || '春';
  const engineId = $('simEngine').value;
  const params = {};
  if ($('simDotCount').value !== '') params.dotCount = parseFloat($('simDotCount').value);
  if ($('simPierce').value !== '') params.pierceAmount = parseFloat($('simPierce').value);
  const K = getKanji(ch);
  const elements = K ? K.allElements() : [ch];
  const posSel = $('simPosition').value;
  let positions;
  if (posSel === 'auto') {
    positions = [...new Set([null, ...(K ? K.groups.map((g) => g.position).filter(Boolean) : [])])];
  } else {
    positions = [posSel || null];
  }
  const matchedById = new Map();
  let tier = 'TIER_1_TYPO';
  for (const pos of positions) {
    const res = Core.guardCheck(GUARD, { char: ch, engineId, params, elements, position: pos });
    for (const r of res.matched) matchedById.set(r.id, r);
    if (Core.TIER_RANK[res.tier] > Core.TIER_RANK[tier]) tier = res.tier;
  }
  const matched = [...matchedById.values()];
  $('simResult').innerHTML =
    `<div class="row" style="font-size:15px"><b>${esc(ch)}</b> × <span class="mono">${esc(engineId)}</span> ${tierBadge(tier)}</div>` +
    `<div style="color:#6b6450;font-size:12px">要素: ${elements.map(esc).join('・')}${K ? '' : '（配当外のため要素情報なし）'}／位置: ${posSel === 'auto' ? positions.map((p) => p || 'なし').join(', ') : (posSel || '指定なし')}</div>` +
    (matched.length
      ? matched.map((r) => `<div class="rule"><b>${esc(r.id)}</b> ${esc(r.name)} ${tierBadge(r.tierOverride)}<br>${esc(r.reason)}${r.safeguardNote ? `<br><span style="color:#7c2115">${esc(r.safeguardNote)}</span>` : ''}</div>`).join('')
      : '<div class="rule">一致ルールなし → 既定判定（エンジンの既定Tier）で出題可</div>');
}
function initGuard() {
  const engineOptions = REGISTRY.engines.map((e) =>
    `<option value="${e.id}">${esc(e.name)}（${e.id}${e.kind !== 'generation' ? '・ガード専用' : ''}）</option>`).join('');
  $('simEngine').innerHTML = engineOptions;
  $('simEngine').value = 'E_RIGHT_HARAI_ORIGIN';
  $('ruleEngineFilter').innerHTML = '<option value="all">全エンジン</option>' + engineOptions;
  for (const id of ['ruleSearch', 'ruleTierFilter', 'ruleEngineFilter']) {
    $(id).addEventListener('input', renderRules);
    $(id).addEventListener('change', renderRules);
  }
  $('btnSimulate').addEventListener('click', runSimulator);
  $('btnExportGuard').addEventListener('click', () => {
    download('exception_guard_v2.json', JSON.stringify(GUARD, null, 2));
    toast('例外ガード辞書JSONを書き出しました');
  });
  renderRules();
  runSimulator();
}

/* ================= 初期化 ================= */
$('btnResetStorage').addEventListener('click', () => {
  statusMap = {};
  saveStatus();
  applyBatchFilters();
  toast('検品状態（localStorage）をリセットしました');
});
initStudio();
initBatch();
initGuard();
