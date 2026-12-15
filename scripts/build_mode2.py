#!/usr/bin/env python3
"""Phase 3 工程2「かんじお医者さん」ビルドスクリプト。

data/recipes/grade1〜6.json（Phase 2）から、品質 ok のレシピを学年・Tier・
治療アクション（doctor.type）が偏らないよう決定的に選んで内蔵し、
src/core/kanji_mistake_core.js と src/mode2/（template.html + app.js）から
完全オフライン単一HTMLを生成する。

内蔵方針（2026-12-15 拡大）:
  - 品質okの全件を内蔵する。要検品（quality=review）とEXEMPTは内蔵しない。
    Tier2は「きれいな字チェック」系コースへ隔離して出題する。
  - 容量は pool_compact の圧縮形式（字ごとの正字筆画＋変わった画だけの
    簡略化パス）で抑える。curated の定番パターンが品質okで含まれるか検証する。

出力（同一内容）:
  dist/mode2_kanji_doctor.html
  mode2/index.html（GitHub Pages公開用: /kanji-machigai/mode2/）

外部依存なし（標準ライブラリのみ）。
"""
import json
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from pool_compact import embedded_data_js

# 6種の治療アクション網羅のため必ず含める（字, エンジン）
CURATED = [
    ("黒", "E_VBAR_PIERCE_CLOSE"),       # drag_stretch 突き抜け押し戻し
    ("作", "E_TSUKURI_ONE_POINT"),       # drag_slide つくり縦画スライド
    ("犬", "E_DOT_ADD_REMOVE"),          # tap_add_dot 点忘れ
    ("建", "E_DOT_ADD_REMOVE"),          # tap_remove_dot 余分な点
    ("好", "E_HEN_HARAIAGE_FLAT"),       # drag_angle 払い上げ（Tier2）
    ("春", "E_RIGHT_HARAI_ORIGIN"),      # drag_slide 右払い交点（Tier2）
    ("明", "E_HEN_TSUKURI_SWAP"),        # swap_parts 左右入替（自動検品で品質ok）
    ("道", "E_DOT_COUNT"),               # tap_remove_dot しんにょう2点（Tier2）
]


def load_all():
    recipes = []
    for g in range(1, 7):
        d = json.loads((ROOT / f"data/recipes/grade{g}.json").read_text(encoding="utf-8"))
        quality = {q["id"]: q for q in d["quality"]}
        for r in d["recipes"]:
            r["_quality"] = quality[r["id"]]
            recipes.append(r)
    return recipes



def select(recipes):
    """品質okの全件を内蔵する（圧縮形式は pool_compact 参照）。
    curated の定番パターンが品質okで含まれることも検証する。"""
    for entry in CURATED:
        char, engine = entry[0], entry[1]
        tier = entry[2] if len(entry) > 2 else None
        ok = any(r["char"] == char and r["engineId"] == engine
                 and (tier is None or r["tier"] == tier)
                 and r["_quality"]["level"] == "ok" for r in recipes)
        if not ok:
            raise SystemExit(f"curated が品質okで見つからない: {entry}")
    chosen = [r for r in recipes if r["_quality"]["level"] == "ok"]
    assert all(r["tier"] != "EXEMPT" for r in chosen)
    return chosen


def main():
    recipes = load_all()
    embedded = select(recipes)
    embedded.sort(key=lambda r: (r["grade"], r["tier"], r["char"]))
    template = (ROOT / "src/mode2/template.html").read_text(encoding="utf-8")
    core = (ROOT / "src/core/kanji_mistake_core.js").read_text(encoding="utf-8")
    app = (ROOT / "src/mode2/app.js").read_text(encoding="utf-8")
    data_js, _pool = embedded_data_js(embedded, ["strokeTap", "doctor"])
    html = (template
            .replace("/*__EMBEDDED_DATA__*/", data_js)
            .replace("/*__CORE_JS__*/", core)
            .replace("/*__APP_JS__*/", app))
    for rel in ["dist/mode2_kanji_doctor.html", "mode2/index.html"]:
        out = ROOT / rel
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(html, encoding="utf-8")
        print(f"{rel}: {len(html.encode('utf-8'))/1024:.0f} KB")
    print("embedded:", len(embedded),
          Counter((r["grade"], r["tier"]) for r in embedded))
    print("actions:", Counter(r["modeData"]["doctor"]["type"] for r in embedded))
    print("engines:", Counter(r["engineId"] for r in embedded))


if __name__ == "__main__":
    main()
