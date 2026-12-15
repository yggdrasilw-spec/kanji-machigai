#!/usr/bin/env python3
"""Phase 3 工程4「16マス・ニセモノ探し」ビルドスクリプト。

data/recipes/grade1〜6.json（Phase 2）から、品質 ok のレシピだけを
学年・Tier・エンジンが偏らないよう決定的に選んで内蔵し、
src/core/kanji_mistake_core.js と src/mode4/（template.html + app.js）から
完全オフライン単一HTMLを生成する。

内蔵方針:
  - 要検品（quality=review）は児童向けに出題しないため内蔵しない
    （明の左右入替も自動検品で品質okになったものだけが選定対象）。
  - 学年ごとに Tier1 24件 + Tier2 6件（curated を含む、1字1件、
    エンジン回転、スコア順）＝合計180件。
  - 内蔵レシピは工程4に必要なフィールドだけに絞る
    （shortExplanation / targetStrokeIndices / ヒント用 modeData.strokeTap）。

出力（同一内容）:
  dist/mode4_16grid_spot_diff.html
  mode4/index.html（GitHub Pages公開用: /kanji-machigai/mode4/）

外部依存なし（標準ライブラリのみ）。
"""
import json
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# 主要パターン網羅のため必ず含める（字, エンジン, Tier）。全件 quality=ok を検証する
CURATED = [
    ("犬", "E_DOT_ADD_REMOVE", "TIER_1_TYPO"),        # 点忘れ（1年）
    ("校", "E_KIHEN_LONG_HARAI", "TIER_1_TYPO"),      # 木偏長はらい（1年）
    ("作", "E_TSUKURI_ONE_POINT", "TIER_1_TYPO"),     # 1点集中（2年）
    ("黒", "E_VBAR_PIERCE_CLOSE", "TIER_1_TYPO"),     # 縦画突き抜け（2年）
    ("考", "E_LONG_HARAI_CROSS_SHIFT", "TIER_1_TYPO"),  # 長左払い交点ずれ（2年）
    ("春", "E_RIGHT_HARAI_ORIGIN", "TIER_2_CALLIGRAPHY"),  # 春の右払い交点（2年）
    ("道", "E_DOT_COUNT", "TIER_2_CALLIGRAPHY"),      # しんにょう2点（2年）
    ("神", "E_RADICAL_ONE_STROKE_DIFF", "TIER_1_TYPO"),  # 部首1画違い（3年）
    ("紙", "E_SHORT_HARAI_TO_HBAR", "TIER_2_CALLIGRAPHY"),  # 短い左払い横画化（2年。反は自動検品で要検品へ降格のため差し替え）
    ("建", "E_DOT_ADD_REMOVE", "TIER_1_TYPO"),        # 余分な点（4年）
    ("好", "E_HEN_HARAIAGE_FLAT", "TIER_2_CALLIGRAPHY"),  # 払い上げ真横化（4年）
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


def compact(r):
    out = {k: r[k] for k in KEEP if k in r}
    out["modeData"] = {"strokeTap": r["modeData"]["strokeTap"]}
    out["_qualityLevel"] = "ok"
    # 工程4に必要なメタデータが欠けていたらビルドを止める
    assert out["shortExplanation"], f"shortExplanation なし: {r['id']}"
    assert out["targetStrokeIndices"], f"targetStrokeIndices なし: {r['id']}"
    assert out["modeData"]["strokeTap"].get("partPositionHint"), \
        f"strokeTap.partPositionHint なし: {r['id']}"
    assert out["modeData"]["strokeTap"].get("categoryHint"), \
        f"strokeTap.categoryHint なし: {r['id']}"
    return out


def select(recipes):
    chosen, chosen_ids = [], set()
    by_key = {}
    for r in recipes:
        by_key.setdefault((r["char"], r["engineId"], r["tier"]), []).append(r)
    for char, engine, tier in CURATED:
        cands = by_key.get((char, engine, tier), [])
        if not cands:
            raise SystemExit(f"curated が見つからない: {char} {engine} {tier}")
        r = max(cands, key=lambda x: x["_quality"]["score"])
        if r["_quality"]["level"] != "ok":
            raise SystemExit(f"curated が品質okでない: {char} {engine} "
                             f"level={r['_quality']['level']}")
        chosen.append(compact(r))
        chosen_ids.add(r["id"])

    for grade in range(1, 7):
        for tier, quota in PER_GRADE.items():
            already = sum(1 for c in chosen
                          if c["grade"] == grade and c["tier"] == tier)
            need = quota - already
            cands = [r for r in recipes
                     if r["grade"] == grade and r["tier"] == tier
                     and r["_quality"]["level"] == "ok" and r["id"] not in chosen_ids]
            # エンジンごとにスコア降順で並べ、エンジン回転で拾う（1字1件）
            by_engine = defaultdict(list)
            for r in sorted(cands, key=lambda x: -x["_quality"]["score"]):
                by_engine[r["engineId"]].append(r)
            engines = sorted(by_engine, key=lambda e: -by_engine[e][0]["_quality"]["score"])
            used_chars = {c["char"] for c in chosen if c["grade"] == grade}
            picked = 0
            while picked < need:
                progressed = False
                for e in engines:
                    if picked >= need:
                        break
                    cand = next((r for r in by_engine[e]
                                 if r["char"] not in used_chars
                                 and r["id"] not in chosen_ids), None)
                    if cand is None:
                        continue
                    chosen.append(compact(cand))
                    chosen_ids.add(cand["id"])
                    used_chars.add(cand["char"])
                    picked += 1
                    progressed = True
                if not progressed:
                    break
            if picked < need:
                raise SystemExit(f"内蔵数が不足: {grade}年 {tier} "
                                 f"{already + picked}/{quota}")
    return chosen


def main():
    recipes = load_all()
    embedded = select(recipes)
    embedded.sort(key=lambda r: (r["grade"], r["tier"], r["char"]))
    template = (ROOT / "src/mode4/template.html").read_text(encoding="utf-8")
    core = (ROOT / "src/core/kanji_mistake_core.js").read_text(encoding="utf-8")
    app = (ROOT / "src/mode4/app.js").read_text(encoding="utf-8")
    data_js = "window.__EMBEDDED_RECIPES__ = " + json.dumps(
        embedded, ensure_ascii=False, separators=(",", ":")) + ";"
    html = (template
            .replace("/*__EMBEDDED_DATA__*/", lambda_safe(data_js))
            .replace("/*__CORE_JS__*/", lambda_safe(core))
            .replace("/*__APP_JS__*/", lambda_safe(app)))
    for rel in ["dist/mode4_16grid_spot_diff.html", "mode4/index.html"]:
        out = ROOT / rel
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(html, encoding="utf-8")
        print(f"{rel}: {len(html.encode('utf-8'))/1024:.0f} KB")
    print("embedded:", len(embedded),
          dict(sorted(Counter((r["grade"], r["tier"]) for r in embedded).items())))
    print("engines:", dict(sorted(Counter(r["engineId"] for r in embedded).items())))


def lambda_safe(s):
    # str.replace の置換文字列としてそのまま使う（バックスラッシュ解釈回避は不要だが明示）
    return s


if __name__ == "__main__":
    main()
