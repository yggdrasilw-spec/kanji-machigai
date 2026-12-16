# データのライセンスと帰属表示

## KanjiVG（筆画SVGデータ）

- 著作権：Copyright (C) Ulrich Apel and KanjiVG contributors
- プロジェクト：https://kanjivg.tagaini.net
- ライセンス：Creative Commons Attribution-Share Alike 3.0（CC BY-SA 3.0）
  http://creativecommons.org/licenses/by-sa/3.0/
- 取得元：公式GitHubリポジトリ KanjiVG/kanjivg のリリース r20260714
  （`kanjivg-20260714-main.zip`）から、小学校配当漢字1,026字分を抽出して
  `data/kanjivg/` に配置した。各ファイルのハッシュは `data/kanjivg_manifest.json`。

## KANJIDIC2（漢字の読みデータ）

- 著作権：Electronic Dictionary Research and Development Group (EDRDG)
- プロジェクト：https://www.edrdg.org/wiki/index.php/KANJIDIC_Project
- ライセンス：Creative Commons Attribution-Share Alike 4.0（CC BY-SA 4.0）
  https://creativecommons.org/licenses/by-sa/4.0/
- 取得元：KANJIDIC2（`kanjidic2.xml.gz`）から配当漢字1,026字分の代表読み
  （訓読み・音読み各1つ）を抽出して `data/kanji_readings.json` に配置した。
  抽出・代表読みの選び方は `scripts/build_readings.py` に記録。
- 配布HTMLのフッターに帰属表示を入れる。読みデータ部分は CC BY-SA 4.0 で、
  筆画データ（CC BY-SA 3.0）・コード（MIT）と切り分けて扱う。

## 継承の扱い

- `data/kanjivg/*.svg` は KanjiVG の配布物そのもので、CC BY-SA 3.0 で再配布する。
- 誤字生成で変形した筆画パスを含むレシピJSON（`data/sample_recipes_v1.json`、
  Phase 2以降の学年別レシピ等）と、それを内蔵した配布HTMLのデータ部分は
  KanjiVG の改変物（派生物）であり、CC BY-SA 3.0 の条件が継承される：
  1. 帰属表示（KanjiVGの使用とリンク）を入れる
  2. 改変した旨を明示する
  3. 同一または互換ライセンスで配布する
- 配布HTML（スタジオ・児童向けアプリ）には、上記の帰属表示を画面内または
  クレジット欄に必ず入れること。
- プログラムコードと文書は MIT License（`LICENSE` 参照、Copyright (c) 2026 篠崎 (Shota)）。
  データ部分のShareAlike義務とは切り分けて扱う。単一HTML配布物ではコード（MIT）と
  データ（CC BY-SA 3.0）が混在するため、配布HTML内にも両方の注記を入れる。

## 学年別漢字配当表

`data/grade_kanji_1026.json` の字種・学年割り当ては、文部科学省
「小学校学習指導要領（平成29年告示）」別表「学年別漢字配当表」に基づく
事実データ（1年80字・2年160字・3年200字・4年202字・5年193字・6年191字）。

## 自作データのライセンス境界（2026-12-15 明記）

篠崎 (Shota) が自作したデータも、KanjiVG由来データと一体で配布されるため、
データ部分は一律に CC BY-SA 3.0 とする（コードは MIT のまま分離）。

対象:
- 短文セット（`data/sentences/` の赤ペン先生用短文）
- 例文・ワードバンク（`data/sentences/wordbank_*.json`）と解説文・アドバイス文
- 例外ガード辞書（`data/exception_guard_v2.json`）
- 手作りレシピ定義（`data/manual_recipes.json`）とエンジン台帳
  （`data/engine_registry_v1.json`）

境界の考え方:
- 筆画パスを含むもの（レシピJSON・配布HTMLのデータ部分）は KanjiVG の
  改変物として CC BY-SA 3.0 が継承される（上記「継承の扱い」）。
- 筆画を含まない自作テキスト・辞書データも、再利用条件を一本化するため
  同じ CC BY-SA 3.0 で提供する。帰属表示は「漢字まちがい学習
  エコシステム（篠崎 (Shota)）」とする。
- プログラムコード（`src/`・`studio/`・`scripts/` のJS/Python等）と
  ドキュメントは MIT License（`LICENSE`）であり、上記データの
  ShareAlike義務はコードには及ばない。
