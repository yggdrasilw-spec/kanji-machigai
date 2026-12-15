#!/usr/bin/env node
/* 追加画・除去画の縮退ドット残留チェック
 * 社（礻→衤化）のように誤字側にだけある画が、正字（morph=0）で
 * 小さなドットとして残らないこと、点忘れの画が誤字（morph=1）で
 * ドットとして残らないことを、全学年レシピで確認する。
 * 使い方: node verify/degenerate_dot_check.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sandbox = { console };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/core/kanji_mistake_core.js'), 'utf8'), sandbox);
const Core = sandbox.KanjiMistakeCore;

let added = 0, removed = 0, failures = 0;
for (let g = 1; g <= 6; g++) {
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, `data/recipes/grade${g}.json`), 'utf8'));
  for (const recipe of data.recipes) {
    for (const s of Core.normalizedStrokes(recipe)) {
      if (s.kind === 'added') {
        added++;
        if (Core.strokeOpacity(s, 0) !== 0 || Core.strokeOpacity(s, 1) !== 1) {
          failures++; console.log(`FAIL added ${recipe.char} ${recipe.id} index=${s.index}`);
        }
      } else if (s.kind === 'removed') {
        removed++;
        if (Core.strokeOpacity(s, 1) !== 0 || Core.strokeOpacity(s, 0) !== 1) {
          failures++; console.log(`FAIL removed ${recipe.char} ${recipe.id} index=${s.index}`);
        }
      }
    }
  }
}
/* 社の衤化レシピが added として検出されること */
const grade2 = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/recipes/grade2.json'), 'utf8'));
const sha = grade2.recipes.find((r) => r.id === 'K_HJDO_01');
const shaAdded = Core.normalizedStrokes(sha).filter((s) => s.kind === 'added');
if (shaAdded.length !== 1 || shaAdded[0].index !== 7) {
  failures++; console.log('FAIL 社 K_HJDO_01 の追加画が検出できない');
}
console.log(`added=${added} removed=${removed} failures=${failures}`);
console.log(failures === 0 && added > 0 && removed > 0 ? 'PASS degenerate_dot_check' : 'FAIL degenerate_dot_check');
process.exit(failures === 0 && added > 0 && removed > 0 ? 0 : 1);
