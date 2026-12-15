#!/usr/bin/env python3
"""Phase 3 工程2「かんじお医者さん」ビルドスクリプト。

data/recipes/grade1〜6.json（Phase 2）から、品質 ok のレシピを学年・Tier・
治療アクション（doctor.type）が偏らないよう決定的に選んで内蔵し、
src/core/kanji_mistake_core.js と src/mode2/（template.html + app.js）から
完全オフライン単一HTMLを生成する。

内蔵方針:
  - 要検品（quality=review）は児童向けに出題しないため内蔵しない。
    例外: swap_parts（左右入替）は全件 review のため、目視確認した
    明（2年）1件だけを curated として内蔵する（6種アクション網羅）。
  - 学年ごとに Tier1 24件 + Tier2 6件（1字1件、アクション回転、スコア順）。
  - 内蔵レシピはお医者さんに必要なフィールドだけに絞る
    （modeData.doctor と、ヒント用の modeData.strokeTap を保持）。

出力（同一内容）:
  dist/mode2_kanji_doctor.html
  mode2/index.html（GitHub Pages公開用: /kanji-machigai/mode2/）

外部依存なし（標準ライブラリのみ）。
"""
import json
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# 6種の治療アクション網羅のため必ず含める（字, エンジン）
CURATED = [
    ("黒", "E_VBAR_PIERCE_CLOSE"),       # drag_stretch 突き抜け押し戻し
    ("作", "E_TSUKURI_ONE_POINT"),       # drag_slide つくり縦画スライド
    ("犬", "E_DOT_ADD_REMOVE"),          # tap_add_dot 点忘れ
    ("建", "E_DOT_ADD_REMOVE"),          # tap_remove_dot 余分な点
    ("好", "E_HEN_HARAIAGE_FLAT"),       # drag_angle 払い上げ（Tier2）
    ("春", "E_RIGHT_HARAI_ORIGIN"),      # drag_slide 右払い交点（Tier2）
    ("明", "E_HEN_TSUKURI_SWAP"),        # swap_parts 左右入替（review例外）
    ("道", "E_DOT_COUNT"),               # tap_remove_dot しんにょう2点（Tier2）
]
PER_GRADE = {"TIER_1_TYPO": 24, "TIER_2_CALLIGRAPHY": 6}
KEEP = ["id", "char", "grade", "tier", "strokeCount", "viewBox", "baseStrokes",
        "engineId", "targetStrokeIndices", "mistakeStrokes", "virtualStrokes",
        "shortExplanation"]


def load_all():
    recipes = []
    for g in range(1, 7):
        d = json.loads((ROOT / f"data/recipes/grade{g}.json").read_text(encoding="utf-8"))
        quality = {q["id"]: q for q in d["quality"]}
        for r in d["recipes"]:
            r["_quality"] = quality[r["id"]]
            recipes.append(r)
    return recipes


def compact(r, level):
    out = {k: r[k] for k in KEEP if k in r}
    out["modeData"] = {
        "strokeTap": r["modeData"]["strokeTap"],
        "doctor": r["modeData"]["doctor"],
    }
    out["_qualityLevel"] = level
    return out


def select(recipes):
    chosen, chosen_ids = [], set()
    by_key = {}
    for r in recipes:
        by_key.setdefault((r["char"], r["engineId"]), []).append(r)
    for char, engine in CURATED:
        cands = by_key.get((char, engine), [])
        if char == "道":
            cands = [r for r in cands if r["tier"] == "TIER_2_CALLIGRAPHY"]
        if not cands:
            raise SystemExit(f"curated が見つからない: {char} {engine}")
        r = max(cands, key=lambda x: x["_quality"]["score"])
        level = "curated" if r["_quality"]["level"] == "review" else "ok"
        chosen.append(compact(r, level))
        chosen_ids.add(r["id"])

    for grade in range(1, 7):
        for tier, quota in PER_GRADE.items():
            cands = [r for r in recipes
                     if r["grade"] == grade and r["tier"] == tier
                     and r["_quality"]["level"] == "ok" and r["id"] not in chosen_ids]
            # アクションごとにスコア降順で並べ、アクション回転で拾う（1字1件）
            by_action = defaultdict(list)
            for r in sorted(cands, key=lambda x: -x["_quality"]["score"]):
                by_action[r["modeData"]["doctor"]["type"]].append(r)
            actions = sorted(by_action, key=lambda a: -by_action[a][0]["_quality"]["score"])
            used_chars = {c["char"] for c in chosen if c["grade"] == grade}
            picked = 0
            while picked < quota:
                progressed = False
                for a in actions:
                    if picked >= quota:
                        break
                    cand = next((r for r in by_action[a]
                                 if r["char"] not in used_chars
                                 and r["id"] not in chosen_ids), None)
                    if cand is None:
                        continue
                    chosen.append(compact(cand, "ok"))
                    chosen_ids.add(cand["id"])
                    used_chars.add(cand["char"])
                    picked += 1
                    progressed = True
                if not progressed:
                    break
    return chosen


def main():
    recipes = load_all()
    embedded = select(recipes)
    embedded.sort(key=lambda r: (r["grade"], r["tier"], r["char"]))
    template = (ROOT / "src/mode2/template.html").read_text(encoding="utf-8")
    core = (ROOT / "src/core/kanji_mistake_core.js").read_text(encoding="utf-8")
    app = (ROOT / "src/mode2/app.js").read_text(encoding="utf-8")
    data_js = "window.__EMBEDDED_RECIPES__ = " + json.dumps(
        embedded, ensure_ascii=False, separators=(",", ":")) + ";"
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
