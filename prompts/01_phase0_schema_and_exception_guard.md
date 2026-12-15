# Phase 0：共通データスキーマと例外ガード辞書 v2.0 の確定

> 前提：`00_master_context.md`（共通仕様）および `reference_exception_guard_dict_v1.json` を読み込んだ上で実行してください。

## 依頼内容
「完全統合スタジオ（Phase 1：データ生成側）」と「5つの学習モード（Phase 3〜4：児童用アプリ側）」を完全に接続するための**統一レシピJSONスキーマ**と、小学校1,026字全体をカバーする**例外ガード辞書 v2.0**を確定してください。

## 成果物（ファイルとして作成）
1. `schemas/kanji_recipe_schema_v1.json`（JSON Schema 2020-12 形式）
2. `data/exception_guard_v2.json`（例外ガード辞書 v2.0）
3. `data/sample_recipes_v1.json`（スキーマ準拠サンプル漢字3字分）
4. `scripts/validate_schema.py`（または Node.js スクリプト：サンプルと辞書がスキーマに準拠しているか自動検証するテスト）

---

## 詳細要件

### 1. 統一レシピJSONスキーマ（`schemas/kanji_recipe_schema_v1.json`）
以下の5つの学習モードすべてが**1つの漢字レシピから自動駆動できる**よう、必須フィールド・型・制約を厳密に定義すること：
- **基本情報**：
  - `id`（例：`"K_SAKU_01"`, `"K_HARU_01"`）
  - `char`（1文字）, `unicodeHex`（例：`"04f5c"`）, `grade`（1〜6の整数）
  - `tier`（`"TIER_1_TYPO"` | `"TIER_2_CALLIGRAPHY"` ※`"EXEMPT"`は出題レシピに含めない）
  - `strokeCount`（正字の画数）
- **SVG・幾何変形情報**：
  - `viewBox`（原則 `"0 0 109 109"`）
  - `baseStrokes`（配列：各画の `index`, `d`（正字SVGパス）, `kvgType`, `kvgElement`, `kvgPosition`）
  - `engineId`（使用した誤字エンジンID）, `engineParams`（パラメータオブジェクト）
  - `targetStrokeIndices`（変形・タップ対象となる画番号配列。点忘れ時は追加仮想画の座標情報を含む）
  - `mistakeStrokes`（`morph=1.0` 時の確定SVGパス配列または差分オブジェクト。ランタイムでの60fps補間に使える正規化コマンド列／制御点を含む）
  - `morphFormula`（補間方式の識別子：`cubic_lerp` / `translate` / `pivot_rotate` / `fade_scale` / `swap_remap` 等）
- **5モード別メタデータ**：
  - **画タップ用**：`partPositionHint`（例：`"右がわ（つくり）"`）, `categoryHint`（例：`"線の位置・くっつき方"`）, `missingDotHitArea`（点忘れ問題用の `{cx, cy, r}`、任意）
  - **かんじお医者さん用**：`doctorAction`（`type`: `"drag_stretch"` | `"drag_slide"` | `"tap_add_dot"` | `"tap_remove_dot"` | `"drag_angle"` | `"swap_parts"`, `handleStart`: `[x,y]`, `handleEnd`: `[x,y]`, `snapThreshold`: 0.12 等）
  - **赤ペン先生用**：`adviceCorrect`（小学生向け1行の直し方）, `adviceDistractors`（誤答用アドバイス2〜3個）, `sampleSentences`（配列：`{ text, rubyHtml, targetCharIndex, gradeSafe }`）
  - **共通解説・監査**：`shortExplanation`（小学生向け1行解説）, `guardCheck`（`{ checkedVersion, matchedRules, status: "PASSED" }`）

### 2. 例外ガード辞書 v2.0（`data/exception_guard_v2.json`）
- `reference_exception_guard_dict_v1.json` の全26ルール（部首単位14＋個別漢字単位12）をすべて引き継ぎ、欠落させないこと。
- 小学校1〜6年配当漢字（全1,026字）全体を改めて点検し、誤爆リスクのある許容字形（例：食へん・示へん・糸へん・くさかんむり・たけかんむり・あめかんむり・しんにょう・えんにょう・天・令・北・衣・直・母・化・祭・半・平・羊・木へん・禾へん・口・日・目・田・月・反・春など、さらに見落としがあれば追加）を漏れなく拡充する。
- 各ルールに `id`, `name`, `match` (`kvgElement`, `kvgPosition`, `chars`, `excludeChars`), `targetEngines`, `paramsCondition`（任意）, `tierOverride` (`EXEMPT` | `TIER_2_CALLIGRAPHY`), `reason`, `safeguardNote` を持たせる。
- 「ブロックしてはいけない明確な誤字（例：`末↔未`、`土↔士`、`建・延`への点追加、`ネ↔衤`、`禾↔木`、`広↔原`）」を誤ってブロックしないことをユニットテストで検証すること。

### 3. サンプルデータ（`data/sample_recipes_v1.json`）
上記スキーマに完全準拠したサンプル漢字3字分を作成する：
1. **`作`（Tier 1）**：つくり縦画の左端1点集中（縦画平行移動＋従属横棒2本連動シフト）
2. **`博` または `黒`（Tier 1）**：点忘れ（`tap_add_dot`）または5画目縦画突き抜け（`drag_stretch`）
3. **`春`（Tier 2）**：右払い開始交点ずれ（正解＝2本目交点②、誤字＝3本目交点③、`drag_slide`）

## 完了条件
- バリデーションスクリプトがエラー0で通過すること。
- 誤爆テスト（`天`はEXEMPT、`末↔未`はTIER_1通過、`建`の点追加はTIER_1通過、`道`の2点はTIER_2隔離、`糸`の下部はEXEMPT等）が全件PASSすること。
