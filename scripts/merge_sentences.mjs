#!/usr/bin/env node
/* Phase 2 短文セットの検証・マージ。
 *
 * data/sentences/gradeN_sentences.json（赤ペン先生用の日記・作文セット）を検証し、
 * 対象漢字のレシピへ短文を sampleSentences の先頭としてマージできる。
 * 既定はドライラン（検証と対応件数の表示のみ）。--write で学年別JSONへ書き戻す。
 *
 * 短文セットの形式:
 * { "grade": 2, "sets": [{ "id": "g2_spring", "title": "春の遠足", "grade": 2,
 *   "lines": ["春の 野原で 花を 見た。", ...],
 *   "targets": [{ "char": "春" }],          // 誤字ターゲット1〜2字
 *   "correctChars": ["野", "原", "花"] }] } // 正しい漢字2字以上
 * 文中の漢字はその学年までの配当漢字だけを使う（ふりがな無し前提）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, readJson, writeJson, sha256, loadGrades, sentenceKanji, gradeSafeSentence } from './lib_dataset.mjs';

export function loadSentenceSets() {
  const sets = [];
  for (let g = 1; g <= 6; g++) {
    const p = path.join(ROOT, 'data', 'sentences', `grade${g}_sentences.json`);
    if (!fs.existsSync(p)) continue;
    const data = readJson(p);
    for (const set of data.sets || []) sets.push(set);
  }
  return sets;
}

export function validateSentenceSets(sets, allowedByGrade) {
  const errors = [];
  const seenIds = new Set();
  for (const set of sets) {
    const label = set.id || '(id無し)';
    if (!set.id || seenIds.has(set.id)) errors.push(`${label}: idが無い／重複`);
    seenIds.add(set.id);
    if (!(set.grade >= 1 && set.grade <= 6)) errors.push(`${label}: grade不正`);
    if (!Array.isArray(set.lines) || !set.lines.length) errors.push(`${label}: linesが空`);
    const text = (set.lines || []).join('');
    if (!gradeSafeSentence(text, set.grade, allowedByGrade)) {
      const bad = sentenceKanji(text).filter((ch) => !allowedByGrade[set.grade].has(ch));
      errors.push(`${label}: 未習漢字 ${[...new Set(bad)].join('')}`);
    }
    const targets = (set.targets || []).map((t) => t.char);
    if (targets.length < 1 || targets.length > 2) errors.push(`${label}: 誤字ターゲットは1〜2字`);
    for (const ch of targets) {
      if (!text.includes(ch)) errors.push(`${label}: ターゲット「${ch}」が本文に無い`);
    }
    const correct = (set.correctChars || []).filter((ch) => text.includes(ch) && !targets.includes(ch));
    if (correct.length < 2) errors.push(`${label}: 正しい漢字が2字未満`);
  }
  return errors;
}

/* 短文セットをレシピへマージする。対象字のレシピの sampleSentences 先頭へ
 * セット本文（行を連結）を入れる。戻り値 {recipes, merged}。 */
export function mergeSentencesIntoRecipes(recipes, sets, allowedByGrade) {
  const byChar = new Map();
  for (const set of sets) {
    const text = set.lines.join('');
    for (const t of set.targets || []) {
      if (!byChar.has(t.char)) byChar.set(t.char, []);
      byChar.get(t.char).push({ set, text });
    }
  }
  let merged = 0;
  const out = recipes.map((recipe) => {
    const hits = (byChar.get(recipe.char) || []).filter((h) => h.set.grade === recipe.grade);
    if (!hits.length) return recipe;
    const { text } = hits[0];
    const sentence = {
      text,
      rubyHtml: text,
      targetCharIndex: text.indexOf(recipe.char),
      gradeSafe: gradeSafeSentence(text, recipe.grade, allowedByGrade),
    };
    const existing = recipe.modeData.redPen.sampleSentences || [];
    if (existing.some((s) => s.text === text)) return recipe;
    merged++;
    return {
      ...recipe,
      modeData: {
        ...recipe.modeData,
        redPen: { ...recipe.modeData.redPen, sampleSentences: [sentence, ...existing] },
      },
    };
  });
  return { recipes: out, merged };
}

function main() {
  const write = process.argv.includes('--write');
  const { allowedByGrade } = loadGrades();
  const sets = loadSentenceSets();
  const errors = validateSentenceSets(sets, allowedByGrade);
  const byGrade = {};
  for (const s of sets) byGrade[s.grade] = (byGrade[s.grade] || 0) + 1;
  console.log(`短文セット ${sets.length}件（学年別 ${JSON.stringify(byGrade)}）`);
  if (errors.length) {
    for (const e of errors) console.log('FAIL ' + e);
    process.exit(1);
  }
  console.log('短文セット検証 PASS');
  let totalMerged = 0;
  for (let g = 1; g <= 6; g++) {
    const file = path.join(ROOT, 'data', 'recipes', `grade${g}.json`);
    if (!fs.existsSync(file)) { console.log(`grade${g}.json 無し（バッチ生成前）`); continue; }
    const data = readJson(file);
    const { recipes, merged } = mergeSentencesIntoRecipes(data.recipes, sets, allowedByGrade);
    totalMerged += merged;
    console.log(`grade${g}: ${merged}件のレシピへ短文をマージ${write ? '' : '（ドライラン）'}`);
    if (write && merged) {
      const bytes = writeJson(file, { ...data, recipes });
      // manifestのファイルサイズ・ハッシュを追随させる
      const manifestPath = path.join(ROOT, 'data', 'recipes', 'manifest.json');
      if (fs.existsSync(manifestPath)) {
        const manifest = readJson(manifestPath);
        if (manifest.grades && manifest.grades[g]) {
          manifest.grades[g].bytes = bytes;
          manifest.grades[g].sha256 = sha256(fs.readFileSync(file, 'utf8'));
          writeJson(manifestPath, manifest, true);
        }
      }
    }
  }
  console.log(`合計 ${totalMerged}件${write ? 'を書き戻しました' : '（--write で書き戻し）'}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname) main();
