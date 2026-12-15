/* Phase 2 データセット共通ライブラリ（Node専用・外部依存なし）
 * KanjiVG SVG読み込み、JSON Schema最小検証、品質メトリクス、学年判定。
 * 生成エンジン本体は studio/core.js（KanjiCore）をそのまま流用する。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
export const Core = require(path.join(ROOT, 'studio', 'core.js'));

export function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}
export function writeJson(p, data, pretty = false) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const text = pretty ? JSON.stringify(data, null, 2) + '\n' : JSON.stringify(data) + '\n';
  fs.writeFileSync(p, text, 'utf8');
  return Buffer.byteLength(text);
}
export function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}
export function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map((k) => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}
export function recipeKey(char, engineId, targetIndices, params) {
  return [char, engineId, (targetIndices || []).join('.'), canonical(params || {})].join('|');
}
export function candidateKey(cand) {
  return recipeKey(cand.char, cand.engineId, cand.targetIndices, cand.params);
}

export function loadGrades() {
  const data = readJson(path.join(ROOT, 'data', 'grade_kanji_1026.json'));
  const gradeOf = new Map();
  for (const [g, chars] of Object.entries(data.grades)) {
    for (const ch of chars) gradeOf.set(ch, Number(g));
  }
  const allowedByGrade = {};
  let acc = new Set();
  for (let g = 1; g <= 6; g++) {
    acc = new Set([...acc, ...data.grades[String(g)]]);
    allowedByGrade[g] = new Set(acc);
  }
  return { grades: data.grades, gradeOf, allowedByGrade };
}

function parseAttrs(text) {
  const attrs = {};
  const re = /([A-Za-z_:][\w:.-]*)\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = re.exec(text))) attrs[m[1]] = m[2];
  return attrs;
}

/* KanjiVG SVGから筆画とグループ構造を抽出（scripts/build_studio.py と同一仕様）。
 * 戻り値 rec は Core.makeKanji が受ける [char, grade, strokes, groups] 形式。 */
export function parseKanjiVgSvg(svgText, grade = null) {
  const tagRe = /<(\/?)(g|path)\b([^>]*?)(\/?)>/g;
  const stack = []; // {element, position, original, depth, rec, startStroke}
  const strokes = [];
  const groups = [];
  let char = null;
  let inStrokePaths = false;
  let charDepth = -1;
  let m;
  while ((m = tagRe.exec(svgText))) {
    const [, closing, tag, attrText, selfClose] = m;
    const attrs = parseAttrs(attrText);
    if (tag === 'g' && !closing) {
      const id = attrs.id || '';
      if (!inStrokePaths && id.includes('StrokePaths')) {
        inStrokePaths = true;
        stack.push({ sentinel: 'paths' });
        continue;
      }
      if (!inStrokePaths) continue;
      const parent = stack[stack.length - 1];
      if (char === null && parent && parent.sentinel === 'paths') {
        char = attrs['kvg:element'] || null;
        charDepth = stack.length;
        stack.push({ element: char, position: null, original: null, depth: 0, rec: null });
        continue;
      }
      const depth = stack.length - charDepth;
      const rec = [attrs['kvg:element'] || null, attrs['kvg:position'] || null, depth, [], attrs['kvg:original'] || null];
      groups.push(rec);
      stack.push({
        element: rec[0], position: rec[1], original: rec[4], depth, rec,
        startStroke: strokes.length,
      });
      if (selfClose) {
        stack.pop();
        rec[3] = [];
      }
    } else if (tag === 'g' && closing) {
      if (!inStrokePaths) continue;
      const top = stack.pop();
      if (!top) continue;
      if (top.sentinel === 'paths') { inStrokePaths = false; continue; }
      if (top.rec) top.rec[3] = range(top.startStroke, strokes.length);
    } else if (tag === 'path' && !closing && inStrokePaths && char !== null) {
      let smallest = null;
      let nearestPos = null;
      for (let i = stack.length - 1; i >= 0; i--) {
        const s = stack[i];
        if (s.sentinel) continue;
        if (smallest === null && s.element) smallest = s.element;
        if (nearestPos === null && s.position) nearestPos = s.position;
      }
      strokes.push([attrs.d, attrs['kvg:type'] || null, smallest, nearestPos]);
    }
  }
  if (!char || !strokes.length) throw new Error('KanjiVG SVGとして解析できません');
  return [char, grade, strokes, groups.filter((g) => g[3].length)];
}
function range(a, b) {
  const out = [];
  for (let i = a; i < b; i++) out.push(i);
  return out;
}

export function loadKanjiRecords({ kanjivgDir, grades, gradeOf }) {
  const records = [];
  const missing = [];
  for (let g = 1; g <= 6; g++) {
    for (const ch of grades[String(g)]) {
      const file = path.join(kanjivgDir, `${ch.codePointAt(0).toString(16).padStart(5, '0')}.svg`);
      if (!fs.existsSync(file)) { missing.push(ch); continue; }
      const rec = parseKanjiVgSvg(fs.readFileSync(file, 'utf8'), g);
      if (rec[0] !== ch) throw new Error(`文字不一致 ${ch} != ${rec[0]} (${file})`);
      records.push(rec);
    }
  }
  return { records, missing };
}

/* ---------- JSON Schema 最小バリデータ（validate_schema.py と同等サブセット） ---------- */
export function validateSchema(inst, schema, defs, p = '$') {
  const errors = [];
  if (schema.$ref) return validateSchema(inst, defs[schema.$ref.split('/').pop()], defs, p);
  if ('const' in schema && inst !== schema.const) errors.push(`${p}: const ${schema.const} != ${inst}`);
  if (schema.enum && !schema.enum.includes(inst)) errors.push(`${p}: ${JSON.stringify(inst)} not in enum`);
  const types = schema.type ? (Array.isArray(schema.type) ? schema.type : [schema.type]) : [];
  const typeOk = (t) => ({
    object: inst !== null && typeof inst === 'object' && !Array.isArray(inst),
    array: Array.isArray(inst),
    string: typeof inst === 'string',
    integer: Number.isInteger(inst),
    number: typeof inst === 'number' && Number.isFinite(inst),
    boolean: typeof inst === 'boolean',
    null: inst === null,
  }[t] ?? true);
  if (types.length && !types.some(typeOk)) return [`${p}: type ${types} != ${typeof inst}`];
  if (inst && typeof inst === 'object' && !Array.isArray(inst)) {
    for (const req of schema.required || []) if (!(req in inst)) errors.push(`${p}: missing ${req}`);
    const props = schema.properties || {};
    if (schema.additionalProperties === false) {
      for (const k of Object.keys(inst)) if (!(k in props)) errors.push(`${p}: additional property ${k}`);
    }
    for (const [k, v] of Object.entries(inst)) {
      if (props[k]) errors.push(...validateSchema(v, props[k], defs, `${p}.${k}`));
    }
  }
  if (Array.isArray(inst)) {
    if (schema.minItems != null && inst.length < schema.minItems) errors.push(`${p}: minItems`);
    if (schema.maxItems != null && inst.length > schema.maxItems) errors.push(`${p}: maxItems`);
    if (schema.uniqueItems && new Set(inst.map(canonical)).size !== inst.length) errors.push(`${p}: not unique`);
    if (schema.items) inst.forEach((v, i) => errors.push(...validateSchema(v, schema.items, defs, `${p}[${i}]`)));
  }
  if (typeof inst === 'string') {
    if (schema.minLength != null && inst.length < schema.minLength) errors.push(`${p}: minLength`);
    if (schema.maxLength != null && inst.length > schema.maxLength) errors.push(`${p}: maxLength`);
    if (schema.pattern && !new RegExp(schema.pattern).test(inst)) errors.push(`${p}: pattern`);
  }
  if (typeof inst === 'number') {
    if (schema.minimum != null && inst < schema.minimum) errors.push(`${p}: minimum`);
    if (schema.maximum != null && inst > schema.maximum) errors.push(`${p}: maximum`);
    if (schema.exclusiveMinimum != null && inst <= schema.exclusiveMinimum) errors.push(`${p}: exclusiveMinimum`);
  }
  return errors;
}

/* ---------- 品質メトリクス ---------- */
export function pathPoints(d) {
  return Core.sampleSegments(Core.parsePath(d), 2.0);
}
export function boundsOfPoints(pts) {
  let dev = -Infinity;
  for (const [x, y] of pts) dev = Math.max(dev, -x, x - 109, -y, y - 109);
  return dev;
}

/* 正字→誤字の変形量。対象画の点列平均/最大移動、追加・消去画は大きな変形として扱う。 */
export function deformationMetrics(recipe) {
  let meanSum = 0;
  let meanN = 0;
  let maxMove = 0;
  let structural = 0;
  const mistakeByIndex = new Map(recipe.mistakeStrokes.map((s) => [s.index, s]));
  for (const base of recipe.baseStrokes) {
    const mis = mistakeByIndex.get(base.index);
    if (!mis) continue;
    if (mis.opacity != null && mis.opacity < 0.5) structural++;
    if (base.d === mis.d) continue;
    const a = Core.resample(pathPoints(base.d), Core.MORPH_N);
    const b = Core.resample(pathPoints(mis.d), Core.MORPH_N);
    let sum = 0;
    for (let i = 0; i < a.length; i++) {
      const d = Math.hypot(a[i][0] - b[i][0], a[i][1] - b[i][1]);
      sum += d;
      if (d > maxMove) maxMove = d;
    }
    meanSum += sum / a.length;
    meanN++;
  }
  const extra = recipe.mistakeStrokes.filter((s) => s.index >= recipe.strokeCount).length;
  structural += extra;
  return {
    meanMove: meanN ? Math.round((meanSum / meanN) * 100) / 100 : 0,
    maxMove: Math.round(maxMove * 100) / 100,
    structural,
  };
}

export function isKanjiChar(ch) {
  const cp = ch.codePointAt(0);
  return (cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3400 && cp <= 0x4dbf) || cp === 0x3005;
}
export function sentenceKanji(text) {
  return [...text].filter(isKanjiChar);
}
export function gradeSafeSentence(text, grade, allowedByGrade) {
  const allowed = allowedByGrade[grade];
  return sentenceKanji(text).every((ch) => allowed.has(ch));
}

export const DATASET_META = {
  dataset: 'kanji-machigai-phase2',
  datasetVersion: '1.0.0',
  schema: 'kanji_recipe_schema_v1',
  schemaVersion: '1.0.0',
  license: 'CC BY-SA 3.0',
  attribution: 'KanjiVG (https://kanjivg.tagaini.net) 由来の筆画を誤字生成のため改変。データ部分は CC BY-SA 3.0。',
};
