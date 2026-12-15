#!/usr/bin/env python3
"""Phase 3 工程1「どこが変？ピンポイント画タップ」ビルドスクリプト。

data/recipes/grade1〜6.json（Phase 2）から、品質 ok のレシピを学年・Tier・
エンジンが偏らないよう決定的に選んで内蔵し、src/core/kanji_mistake_core.js と
src/mode1/（template.html + app.js）から完全オフライン単一HTMLを生成する。

内蔵方針:
  - 要検品（quality=review）は児童向けに出題しないため内蔵しない。
    例外: 左右入替（E_HEN_TSUKURI_SWAP）は全件 review のため、目視確認した
    明（2年）1件だけを curated として内蔵する（工程1仕様の主要パターン網羅）。
  - 学年ごとに Tier1 24件 + Tier2 6件（1字1件、エンジン回転、スコア順）。
  - 内蔵レシピは画タップに必要なフィールドだけに絞る（容量削減）。

出力（同一内容）:
  dist/mode1_stroke_tap.html
  mode1/index.html（GitHub Pages公開用: /kanji-machigai/mode1/）

外部依存なし（標準ライブラリのみ）。
"""
import json
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# 主要パターン網羅のため必ず含める（字, エンジン）
CURATED = [
    ("作", "E_TSUKURI_ONE_POINT"),      # 1点集中
    ("春", "E_RIGHT_HARAI_ORIGIN"),     # 春の右払い交点ずれ（Tier2）
    ("黒", "E_VBAR_PIERCE_CLOSE"),      # 縦画突き抜け
    ("犬", "E_DOT_ADD_REMOVE"),         # 点忘れ
    ("校", "E_KIHEN_LONG_HARAI"),       # 木偏長はらい
    ("神", "E_RADICAL_ONE_STROKE_DIFF"),  # 部首1画違い
    ("考", "E_LONG_HARAI_CROSS_SHIFT"),  # 長左払い交点ずれ
    ("反", "E_SHORT_HARAI_TO_HBAR"),    # 短い左払い横画化（Tier2）
    ("明", "E_HEN_TSUKURI_SWAP"),       # 左右入替（review例外・目視確認済み）
    ("道", "E_DOT_COUNT"),              # しんにょう点数（Tier2）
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
    out["modeData"] = {"strokeTap": r["modeData"]["strokeTap"]}
    out["_qualityLevel"] = level
    return out


def select(recipes):
    chosen, chosen_ids = [], set()
    by_key = {(r["char"], r["engineId"]): r for r in recipes}
    for char, engine in CURATED:
        r = by_key.get((char, engine))
        if r is None:
            raise SystemExit(f"curated が見つからない: {char} {engine}")
        level = "curated" if r["_quality"]["level"] == "review" else "ok"
        chosen.append(compact(r, level))
        chosen_ids.add(r["id"])

    for grade in range(1, 7):
        for tier, quota in PER_GRADE.items():
            cands = [r for r in recipes
                     if r["grade"] == grade and r["tier"] == tier
                     and r["_quality"]["level"] == "ok" and r["id"] not in chosen_ids]
            # エンジンごとにスコア降順で並べ、エンジン回転で拾う（1字1件）
            by_engine = defaultdict(list)
            for r in sorted(cands, key=lambda x: -x["_quality"]["score"]):
                by_engine[r["engineId"]].append(r)
            engines = sorted(by_engine, key=lambda e: -by_engine[e][0]["_quality"]["score"])
            used_chars = {c["char"] for c in chosen if c["grade"] == grade}
            picked, round_i = 0, 0
            while picked < quota:
                progressed = False
                for e in engines:
                    if picked >= quota:
                        break
                    lst = by_engine[e]
                    while round_i < len(lst) and lst[round_i]["char"] in used_chars:
                        round_i += 1
                    # エンジンごとに独立した位置が必要なため単純化: 先頭から未使用字を探す
                    cand = next((r for r in lst if r["char"] not in used_chars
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
    template = (ROOT / "src/mode1/template.html").read_text(encoding="utf-8")
    core = (ROOT / "src/core/kanji_mistake_core.js").read_text(encoding="utf-8")
    app = (ROOT / "src/mode1/app.js").read_text(encoding="utf-8")
    data_js = "window.__EMBEDDED_RECIPES__ = " + json.dumps(
        embedded, ensure_ascii=False, separators=(",", ":")) + ";"
    html = (template
            .replace("/*__EMBEDDED_DATA__*/", lambda_safe(data_js))
            .replace("/*__CORE_JS__*/", lambda_safe(core))
            .replace("/*__APP_JS__*/", lambda_safe(app)))
    for rel in ["dist/mode1_stroke_tap.html", "mode1/index.html"]:
        out = ROOT / rel
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(html, encoding="utf-8")
        print(f"{rel}: {len(html.encode('utf-8'))/1024:.0f} KB")
    from collections import Counter
    print("embedded:", len(embedded),
          Counter((r["grade"], r["tier"]) for r in embedded))
    print("engines:", Counter(r["engineId"] for r in embedded))


def lambda_safe(s):
    # str.replace の置換文字列としてそのまま使う（バックスラッシュ解釈回避は不要だが明示）
    return s


if __name__ == "__main__":
    main()
