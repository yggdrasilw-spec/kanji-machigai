# 小学生向け「漢字まちがい学習エコシステム」Codex開発プロンプト一式

小学校学習指導要領（1〜6年・全1,026字）を対象に、KanjiVG由来のSVG筆画データから誤字（Tier 1）および教科書体との書写差異（Tier 2）を幾何学的に生成し、5つの学習モードで遊べる完全オフライン単一HTMLアプリ群を構築するための工程別プロンプト集です。

---

## ファイル構成と実行順

| 順番 | ファイル名 | フェーズ / 工程 | 主な成果物 |
| :--- | :--- | :--- | :--- |
| 0 | `00_master_context.md` | 共通マスター仕様 | リポジトリの `AGENTS.md` または毎回の前提コンテキストとして使用 |
| 1 | `01_phase0_schema_and_exception_guard.md` | **Phase 0** | `kanji_recipe_schema_v1.json`, `exception_guard_v2.json`, サンプル3字JSON |
| 2 | `02_phase1_studio_v3.md` | **Phase 1** | `kanji_studio_v3.html`（全誤字エンジン統合＆1,026字KanjiVGバッチ検品スタジオ） |
| 3 | `03_phase2_1026_batch_metadata.md` | **Phase 2** | 1,026字学年別レシピJSON・自動メタデータ付与・品質チェッカーHTML |
| 4 | `04_phase3_step1_core_and_stroke_tap.md` | **Phase 3 / 工程1** | 共通コア `KanjiMistakeCore` ＋「どこが変？ピンポイント画タップ」 |
| 5 | `05_phase3_step2_kanji_doctor.md` | **Phase 3 / 工程2** | 「かんじお医者さん（直接タッチ＆ドラッグ手術）」 |
| 6 | `06_phase3_step3_redpen_teacher.md` | **Phase 3 / 工程3** | 「赤ペン先生になりきり添削（縦書きノート＋理由カード診断）」 |
| 7 | `07_phase3_step4_16grid_spot_diff.md` | **Phase 3 / 工程4** | 「16マス・ニセモノ探し（ゲシュタルト違和感タイムアタック）」 |
| 8 | `08_phase3_step5_aha_morphing.md` | **Phase 3 / 工程5** | 「じわじわアハ体験（モーフィング早押し＆電子黒板対応）」 |
| 9 | `09_phase4_step6_all_in_one_integration.md` | **Phase 4 / 工程6** | `kanji_master_all_in_one.html`（5モード全部のせ統合＆1,026字結合・最終レビュー） |
| 参考 | `reference_exception_guard_dict_v1.json` | 既存辞書ベースライン | 例外ガード辞書 v1.0（全26ルール：部首14＋個別漢字12） |

---

## Codex での推奨運用手順

1. リポジトリのルートに `prompts/` フォルダを作成して本ZIPを展開し、`00_master_context.md` の内容をルート直下の `AGENTS.md` として配置すると、全タスクで共通仕様が自動適用されます。
2. `01_phase0_schema_and_exception_guard.md` から順番に、**1タスク＝1ファイル（1工程）** でCodexに実行させます。
3. **Phase 1 → Phase 2** でローカルのKanjiVGデータ（`.svg` フォルダ）をブラウザまたはNode/Pythonスクリプトでバッチ処理し、学年別JSONを生成・検証します。
4. **Phase 3（工程1〜5）** は、工程1で `KanjiMistakeCore` を確定させた後であれば、工程2〜5を順番に（あるいは別ブランチで並行して）実装・ブラッシュアップできます。
5. 最後に **Phase 4（工程6）** で5モードと1,026字JSONローダー・配布ビルド機能を1つの単一HTMLアプリへ統合し、最終品質レビューを実施します。
