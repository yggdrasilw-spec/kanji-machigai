#!/usr/bin/env python3
"""Phase 3 工程5「じわじわアハ体験」ビルドスクリプト。

data/recipes/grade1〜6.json（Phase 2）から、品質 ok のレシピだけを
学年・Tier・エンジンが偏らないよう決定的に選んで内蔵し、
src/core/kanji_mistake_core.js と src/mode5/（template.html + app.js）から
完全オフライン単一HTMLを生成する。

内蔵方針（2026-12-15 拡大）:
  - 品質okの全件を内蔵する。要検品（quality=review）とEXEMPTは内蔵しない。
    Tier2は「きれいな字チェック」系コースへ隔離して出題する。
  - 容量は pool_compact の圧縮形式（字ごとの正字筆画＋変わった画だけの
    簡略化パス）で抑える。curated の定番パターンが品質okで含まれるか検証する。

出力（同一内容）:
  dist/mode5_aha_morphing.html
  mode5/index.html（GitHub Pages公開用: /kanji-machigai/mode5/）

外部依存なし（標準ライブラリのみ）。
"""
import json
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from pool_compact import embedded_data_js

# 変化が視覚的に面白い定番を必ず含める（字, エンジン, Tier）。全件 quality=ok を検証する
CURATED = [
    ("犬", "E_DOT_ADD_REMOVE", "TIER_1_TYPO"),        # 点忘れ（1年）
    ("校", "E_KIHEN_LONG_HARAI", "TIER_1_TYPO"),      # 木偏長はらい（1年）
    ("林", "E_KIHEN_LONG_HARAI", "TIER_1_TYPO"),      # 木偏4画目伸長（1年）
    ("作", "E_TSUKURI_ONE_POINT", "TIER_1_TYPO"),     # 1点集中・横棒連動（2年）
    ("黒", "E_VBAR_PIERCE_CLOSE", "TIER_1_TYPO"),     # 縦画突き抜け（2年）
    ("考", "E_LONG_HARAI_CROSS_SHIFT", "TIER_1_TYPO"),  # 長左払い交点ずれ（2年）
    ("春", "E_RIGHT_HARAI_ORIGIN", "TIER_2_CALLIGRAPHY"),  # 春の右払い滑り落ち（2年）
    ("顔", "E_SHORT_HARAI_TO_HBAR", "TIER_2_CALLIGRAPHY"),  # 短い左払い横画化（2年。新は要検品のため代替）
    ("道", "E_DOT_COUNT", "TIER_2_CALLIGRAPHY"),      # しんにょう2点（2年）
    ("神", "E_RADICAL_ONE_STROKE_DIFF", "TIER_1_TYPO"),  # 部首1画違い（3年）
    ("紙", "E_SHORT_HARAI_TO_HBAR", "TIER_2_CALLIGRAPHY"),  # 短い左払い横画化（2年。反は自動検品で要検品へ降格のため差し替え）
    ("建", "E_DOT_ADD_REMOVE", "TIER_1_TYPO"),        # 余分な点（4年）
    ("好", "E_HEN_HARAIAGE_FLAT", "TIER_2_CALLIGRAPHY"),  # 払い上げ水平化（4年）
    ("博", "E_DOT_ADD_REMOVE", "TIER_1_TYPO"),        # 点消失（4年）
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
    template = (ROOT / "src/mode5/template.html").read_text(encoding="utf-8")
    core = (ROOT / "src/core/kanji_mistake_core.js").read_text(encoding="utf-8")
    app = (ROOT / "src/mode5/app.js").read_text(encoding="utf-8")
    data_js, _pool = embedded_data_js(embedded, ["strokeTap"])
    html = (template
            .replace("/*__EMBEDDED_DATA__*/", data_js)
            .replace("/*__CORE_JS__*/", core)
            .replace("/*__APP_JS__*/", app))
    for rel in ["dist/mode5_aha_morphing.html", "mode5/index.html"]:
        out = ROOT / rel
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(html, encoding="utf-8")
        print(f"{rel}: {len(html.encode('utf-8'))/1024:.0f} KB")
    print("embedded:", len(embedded),
          dict(sorted(Counter((r["grade"], r["tier"]) for r in embedded).items())))
    print("engines:", dict(sorted(Counter(r["engineId"] for r in embedded).items())))


if __name__ == "__main__":
    main()
