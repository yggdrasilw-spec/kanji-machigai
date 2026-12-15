# エンジンID統一対応表（Phase 0）

方針MD（00/02）とスタジオv2モック（kanjivg_v2_0.html、14エンジン）で揺れていたIDを、正規ID（`data/engine_registry_v1.json`）へ統一した。原則は「MD側のIDを正規とし、v2モック側は別名として対応付ける」。MDに無くv2モックにだけあった2種は新規に正規化した。

## 生成エンジン（20種）

| 正規ID | 名称 | v2モックの旧ID | MDでの記載 |
|---|---|---|---|
| E_VBAR_PIERCE_CLOSE | 縦画の突き抜け／閉じ | E_VERTICAL_PIERCE | あり |
| E_HBAR_PIERCE_CLOSE | 横画の突き抜け／閉じ | （同一） | あり |
| E_DOT_ADD_REMOVE | 点の抜け／余分な点追加 | （E_DOT_COUNTに統合されていた） | あり |
| E_DOT_COUNT | 点の個数変更 | （同一） | あり |
| E_TSUKURI_ONE_POINT | つくり縦画の左端1点集中 | E_TSUKURI_CONVERGE | あり |
| E_LONG_HARAI_CROSS_SHIFT | 長左払いの1つ上の交点通過 | E_UPPER_CROSS_SHIFT | あり |
| E_KIHEN_LONG_HARAI | 木偏4画目の長くはらう化 | （なし） | あり |
| E_HEN_HARAIAGE_FLAT | 払い上げ偏の真横化 | （同一） | あり |
| E_SHORT_HARAI_TO_HBAR | 短い左払い→横画化 | （同一） | あり |
| E_RIGHT_HARAI_ORIGIN | 右払いの開始交点ずれ | （同一） | あり |
| E_RADICAL_ONE_STROKE_DIFF | 1画違いの部首混同 | （なし。盲点モック4_1で検証） | あり |
| E_HEN_TSUKURI_SWAP | 偏とつくりの左右入れ替え | E_LEFT_RIGHT_SWAP | あり |
| E_HBAR_LENGTH_SWAP | 横画の長短逆転・均一化 | E_HBAR_LENGTH | あり |
| E_HANE_TOME | はね↔とめ変更 | （同一） | あり |
| E_STROKE_DETACH | 接筆離れ | （なし） | あり |
| E_CROSS_SHIFT | 交差ずれ | （同一） | あり |
| E_VERTICAL_SPLIT | 貫通縦画の分断 | （同一） | なし→Phase 0で正規化 |
| E_VERTICAL_BALANCE | 縦画の左右バランスずれ | （同一） | なし→Phase 0で正規化 |
| E_HBAR_COUNT | 横画の本数増減 | E3_hbar_count（v1.0） | なし→2026-12-16追加（v1.0モックにあったがv2で落ちていた） |
| E_VBAR_COUNT | 縦画の本数増減 | E4_vbar_count（v1.0） | なし→2026-12-16追加（同上。冊は配当外のため川・艹・皿等で生成） |

注: E_LONG_HARAI_CROSS_SHIFT（左払いの通る交点位置）と E_CROSS_SHIFT（交差位置の微差）は、2026-12-16の篠崎判断で「微妙すぎて間違いとは言えない」ためEXEMPT化し、出題レシピには含めない。右払いの始点位置（E_RIGHT_HARAI_ORIGIN、Tier2隔離）は別物として残す。

## ガード専用タグ・下位モード（生成エンジンではない）

例外ガード辞書v1の `targetEngines` に現れるが、誤字生成はしない字形差タグ。レシピの `engineId` には使わない（スキーマenum外）。

| ID | 意味 | 備考 |
|---|---|---|
| E_DOT_ANGLE | 点の角度差 | 許容字形の判定用 |
| E_STROKE_CURVE_WAVE | 曲がり・うねりの差 | 同上 |
| E_HARAI_TO_TOME | 払い→とめ終筆差 | E_HANE_TOMEと分離（終筆差のみ） |
| E_HBAR_SPLIT | 横画の分離・連続差 | くさかんむり等 |
| E_HBAR_EQUALIZE | 横画長さ均一化 | E_HBAR_LENGTH_SWAP の params.mode=equalize に対応 |
| E_RADICAL_VARIANT_SHIMESU | しめすへん構造差 | ネ↔示の許容差。ネ↔衤混同とは別 |

## Phase 1への申し送り

- スタジオv3は旧ID（E_VERTICAL_PIERCE等）を読み込んだら正規IDへ変換すること。書き出しは正規IDのみ。
- E_KIHEN_LONG_HARAI / E_RADICAL_ONE_STROKE_DIFF / E_STROKE_DETACH / E_DOT_ADD_REMOVE はv2モック未実装。v3で新規実装する（幾何仕様は00_master_context.md §3）。
