# 漢字まちがい学習エコシステム（kanji-machigai）

小学校学習指導要領の学年別漢字配当表（1〜6年・全1,026字）を対象に、KanjiVG由来のSVG筆画データから「明確な誤字（TIER_1_TYPO）」と「教科書体との書写差異（TIER_2_CALLIGRAPHY）」を幾何学的に生成し、児童向け5モードで学べる完全オフライン単一HTMLアプリ群を構築するプロジェクト。

## 進め方（Phase順）

| Phase | 内容 | 状態 |
|---|---|---|
| 0 | 統一レシピJSONスキーマ＋例外ガード辞書v2＋サンプル3字 | **完了** |
| 1 | 全エンジン統合スタジオv3（生成・1,026字バッチ検品） | **完了** |
| 2 | 1,026字バッチ生成＋メタデータ自動付与＋品質チェッカー | **完了** |
| 3 | 児童向け5モード（画タップ／かんじお医者さん／赤ペン先生／16マス・ニセモノ探し／じわじわアハ） | **完了**（工程1〜5） |
| 4 | 5モード全部のせ統合＋配布用単一HTML書き出し | **完了**（最終レビューは `REVIEW.md`） |

方針の詳細は `prompts/`（00_master_context.md が共通仕様、01〜09が工程別仕様）。画面前提は Chromebook 1366×768 横長・スクロールなし。配布物は完全オフライン単一HTML（外部CDN・フォント・API禁止）、児童の個人情報は保存しない（localStorageの匿名進捗のみ）。

## 構成

- `prompts/` 工程別仕様MD
- `schemas/kanji_recipe_schema_v1.json` 統一レシピJSON Schema（2020-12）
- `data/grade_kanji_1026.json` 学年別漢字配当表（字数検算済み）
- `data/kanjivg/` KanjiVG SVG 1,026字分（下記ライセンス参照）
- `data/kanjivg_manifest.json` 取得元・バージョン・各ファイルのハッシュ
- `data/engine_registry_v1.json` 正規エンジンID台帳（生成22種＋ガード専用タグ）
- `data/exception_guard_v2.json` 例外ガード辞書v2（39ルール）
- `data/sample_recipes_v1.json` Phase 0サンプル3字（作・黒・春）
- `data/recipes/` Phase 2学年別レシピJSON（grade1〜6）＋manifest・除外ログ・品質レポート
- `data/sentences/` ワードバンク（対象漢字ごとの語・読み・例文）＋赤ペン先生用短文セット
- `tools/dataset_checker.html` データセット集計チェッカー（ブラウザ用、外部送信なし）
- `docs/phase2-dataset.md` Phase 2パイプラインと検品の運用手順
- `docs/phase2-quality-report.md` 品質レポート（自動生成）
- `scripts/` 取得・生成・検証スクリプト（外部依存なし）
- `docs/engine-id-mapping.md` 旧エンジンIDとの対応表
- `studio/template.html`＋`studio/core.js`（エンジン核）＋`studio/app.js`（UI） スタジオv3のソース
- `scripts/build_studio.py` KanjiVG 1,026字・学年表・ガード辞書・エンジン台帳を埋め込み、完全オフライン単一HTMLを生成
- `dist/kanji_studio_v3.html`／`studio/kanji_studio_v3.html`／`studio/index.html` スタジオv3生成物（同一内容、Pages公開は `/studio/`。ルートはPhase 4統合版）
- `verify/` 検証スクリプト（Node数値検証・headless Chromium操作検証）とスクリーンショット・書き出しサンプル
- `src/core/kanji_mistake_core.js` 児童向け5モード共通コア（SVG描画・morph・ヒットエリア・RecipeStore）
- `src/mode1/` 工程1「どこが変？ピンポイント画タップ」ソース（template.html＋app.js）
- `scripts/build_mode1.py` 品質okレシピ全4,797問を圧縮形式（`scripts/pool_compact.py`）で内蔵し単一HTMLを生成
- `dist/mode1_stroke_tap.html`／`mode1/index.html` 工程1生成物（同一内容、Pages公開は `/mode1/`）
- `src/mode2/` 工程2「かんじお医者さん」ソース、`scripts/build_mode2.py` ビルド、生成物は `dist/mode2_kanji_doctor.html`／`mode2/index.html`（Pages公開は `/mode2/`）
- `src/mode3/` 工程3「赤ペン先生になりきり添削」ソース、`scripts/build_mode3.py` ビルド、生成物は `dist/mode3_redpen_teacher.html`／`mode3/index.html`（Pages公開は `/mode3/`）
- `src/mode4/` 工程4「16マス・ニセモノ探し」ソース、`scripts/build_mode4.py` ビルド、生成物は `dist/mode4_16grid_spot_diff.html`／`mode4/index.html`（Pages公開は `/mode4/`）。3×3/4×4/5×5/スペシャル4×4（ニセモノ3つ）、60秒タイムアタック（お手つき-2秒・コンボ）/10問クリアRTA、正解時の左右比較＋解説（すぐ次へ1.2秒自動／じっくり手動）、10秒で解放されるエリアヒント→部分ヒント、リザルト「今回のニセモノ図鑑」。タイマーは探している間だけ進み、解説表示中は止まる（発見時間を公平に測るため）。内蔵は品質ok全4,797件（Tier1 3,668／Tier2 1,129、要検品は内蔵・出題とも除外）
- `src/mode5/` 工程5「じわじわアハ体験」ソース、`scripts/build_mode5.py` ビルド、生成物は `dist/mode5_aha_morphing.html`／`mode5/index.html`（Pages公開は `/mode5/`）
- `src/allinone/` Phase 4統合ランチャー（ホーム・図鑑・先生用設定）ソース、`scripts/build_all_in_one.py` ビルド。品質ok全4,797問（Tier1 3,668／Tier2 1,129、1,007字、圧縮形式で約6.1MB／gzip約1.2MB）＋短文セット24冊＋5モード本体を埋め込み、`dist/kanji_master_all_in_one.html`／ルート`index.html`（Pages公開はルート）を生成。学年別JSONインポート（IndexedDB保持、EXEMPT・要検品は安全ガードで除外）と配布用単一HTMLセルフビルド書き出し付き
- `REVIEW.md` Phase 4最終品質・教材レビュー（実動作確認／コードレビュー確認を明記）

ビルド：`python3 scripts/build_all.py`（studio→mode1〜5→統合版の依存順に全配布物を生成。スタジオの公開ページは build_studio.py、統合版の公開ページは build_all_in_one.py が生成）。個別ビルドは `build_studio.py`／`build_mode1.py`〜`build_mode5.py`／`build_all_in_one.py`
Phase 2パイプライン：`node scripts/batch_generate_1026.mjs` → `node scripts/merge_sentences.mjs --write` → `node scripts/validate_dataset.mjs`（詳細は `docs/phase2-dataset.md`）
検証：`python3 scripts/validate_schema.py`（スキーマ準拠・誤爆テスト・1,026字充足）、
`node verify/coverage_check.mjs`（全1,026字候補生成・NaN/枠外・カバレッジ）、
`node verify/browser_check.mjs`（1366×768で3タブ操作・コンソールエラー・1画面収まり）、
`node verify/mode1_check.mjs`（画タップ）、`node verify/mode2_check.mjs`（かんじお医者さん）、
`node verify/mode3_check.mjs`（赤ペン先生：縦書きノート・赤丸・アドバイス診断・同時修復・スタンプ）、
`node verify/mode4_check.mjs`（ニセモノ探し）、`node verify/mode5_check.mjs`（じわじわアハ）、`node verify/allinone_check.mjs`（統合版：ホーム・5モード起動・図鑑・学年別JSONフルインポート・セルフビルド書き出し単体動作・1024×768）、`node verify/mobile_check.mjs`（スマホ390×844／844×390で統合版・mode1〜5・スタジオのはみ出しなし＋タッチ操作）

## ライセンスと帰属

筆画データは **KanjiVG**（Copyright (C) Ulrich Apel and contributors, https://kanjivg.tagaini.net ）を CC BY-SA 3.0（http://creativecommons.org/licenses/by-sa/3.0/ ）で利用している。取得リリースは r20260714（公式GitHub配布 `kanjivg-20260714-main.zip` から配当漢字1,026字分を抽出）。

- `data/kanjivg/` のSVGと、それを改変して生成したレシピJSON内の筆画パス（`baseStrokes` / `mistakeStrokes`）は KanjiVG の派生物であり、**CC BY-SA 3.0 の条件（帰属表示・改変の明示・同一ライセンスでの配布）が継承される**。配布HTML内にも帰属表示を入れること。
- 漢字の読みデータ（`data/kanji_readings.json`、配当漢字1,026字の代表的な訓読み・音読み）は **KANJIDIC2**（Electronic Dictionary Research and Development Group, https://www.edrdg.org/wiki/index.php/KANJIDIC_Project ）を CC BY-SA 4.0（https://creativecommons.org/licenses/by-sa/4.0/ ）で利用している。読み上げ（日本語TTS）の発話テキストに使う。
- 上記データ部分を除くプログラムコードと文書は **MIT License**（`LICENSE`、Copyright (c) 2026 篠崎 (Shota)）。データ部分のShareAlike義務と切り分けて扱う。単一HTML配布物にはコードMIT・データCC BY-SA 3.0の注記を入れる。
- 学年別漢字配当表の字種・学年割り当ては文部科学省告示に基づく事実データ。

詳細は `LICENSE`（コード）と `LICENSE-DATA.md`（データ）を参照。
