# Phase 2 データセット運用手順

1,026字バッチ生成・メタデータ付与・品質検証のパイプラインと、検品の進め方。

## パイプライン

```sh
# 1. バッチ生成（学年別JSON＋除外ログ＋manifest）
node scripts/batch_generate_1026.mjs

# 2. 短文セットの検証とマージ（--write で学年別JSONへ書き戻し）
node scripts/merge_sentences.mjs --write

# 3. 品質検証（quality_report.json と docs/phase2-quality-report.md を生成）
node scripts/validate_dataset.mjs
```

- 動作テストだけなら `node scripts/batch_generate_1026.mjs --mock --out-dir /tmp/kanji-mock`
  （デモ字のみ。KanjiVG未配置環境では内蔵モックSVGで実行）。
- メタデータだけ再付与する場合は `node scripts/enrich_metadata.mjs`
  （学年別JSONへ上書き。短文マージ分は消えるため、再付与後は手順2を再実行する）。
- ブラウザで集計だけ見る場合は `tools/dataset_checker.html` にJSONをドロップする。

## 成果物

| ファイル | 内容 |
|---|---|
| `data/recipes/grade1.json`〜`grade6.json` | 学年別レシピ（スキーマv1準拠）＋品質フラグ（`quality` 配列、レシピと `id` で対応） |
| `data/recipes/manifest.json` | 件数・Tier/エンジン内訳・要検品内訳・ファイルハッシュ |
| `data/recipes/excluded_log.json` | EXEMPT・自動除外・候補なし字のログ（出題には含めない） |
| `data/recipes/quality_report.json` | 検証結果（機械可読） |
| `docs/phase2-quality-report.md` | 検証結果（人間可読、自動生成） |
| `data/sentences/wordbank_gradeN.json` | 対象漢字ごとの語・読み・例文（学年範囲内で読める文） |
| `data/sentences/gradeN_sentences.json` | 赤ペン先生用の短文セット（各学年2セット） |

レシピ本体はスキーマの `additionalProperties: false` のため品質フラグを持てない。
品質は学年別JSONの `quality` 配列と manifest／レポート側で管理する。

## 品質判定の考え方

- **自動除外**（データに入れない）: EXEMPT、同一要素の左右入替、変形量がほぼ無い、
  枠外逸脱8px超、同一誤字形状の重複。理由は除外ログに残る。
- **要検品**（データに含め、フラグ付き）: 接筆離れ・横画突き抜けなど検出範囲が広い
  エンジン、検出スコアが低い、変形量の過小・過大、枠外へ少し出る、
  お医者さん操作のドラッグ距離の偏り、例文が定型文フォールバック。
- **通常**（フラグなし）: 上記以外。ただし最終採用は検品で決める前提で、
  データセット自体は「未検品」である。

## 検品の進め方（スタジオv3）

1. スタジオの「1,026字バッチ検品」タブで、学年別JSON（gradeN.json）を
   「データセット／途中保存の読み込み」から読み込む。
2. メタデータ（ヒント・アドバイス・例文）と要検品理由が詳細欄に表示される。
   品質フィルタで「要検品のみ」に絞れる。
3. A（採用）／D（却下）／T（Tier切替）で検品し、途中保存JSONで状態を保存する。
4. 採用分は「全学年JSON／学年別JSON」で書き出す。Phase 2データ由来の採用レシピは
   メタデータ付きのまま書き出される。

## 短文・ワードバンクの追記

- ワードバンク: `data/sentences/wordbank_gradeN.json` の `entries` に
  `{ "word": 語, "reading": ひらがな読み, "sentence": 例文 }` を追加・修正する。
  例文の漢字はその学年までの配当漢字だけにする（検証で弾かれる）。
- 短文セット: `data/sentences/gradeN_sentences.json` の `sets` に追加する。
  誤字ターゲット1〜2字＋正しい漢字2字以上、文中の漢字は学年範囲内。
  追加後は `node scripts/merge_sentences.mjs --write` と検証を再実行する。

## ライセンス

KanjiVG（CC BY-SA 3.0）由来の筆画を誤字生成のため改変している。
レシピJSON・配布HTMLのデータ部分には ShareAlike が継承される（`LICENSE-DATA.md`）。
