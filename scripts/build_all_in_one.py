#!/usr/bin/env python3
"""Phase 4 工程6「漢字まちがいマスター（全部のせ完全版）」ビルドスクリプト。

工程1〜5の各ビルドが選定する内蔵レシピ（品質okのみ）の和集合を取り、
- 同一レシピは1件に重複排除（modeData は strokeTap/doctor/redPen を補完）
- baseStrokes は漢字ごとに1回だけ保持
- mistakeStrokes は変わった画だけ（mistakeDiff）保持
という圧縮形式の問題プールにして、ランチャー（src/allinone/）＋
共通コア＋5モードの template/app ソースと一緒に単一HTMLへ埋め込む。

出力（同一内容）:
  dist/kanji_master_all_in_one.html（配布物）
  index.html（GitHub Pages公開用ルート）
あわせてスタジオv3を studio/index.html へ配置する
（ルートは統合版になり、教材147のリンク先は /studio/ へ移る）。

外部依存なし（標準ライブラリのみ）。各モード単体ビルドの選定ロジックを
そのまま再利用するため、内蔵セットは工程1〜5と一致する。
"""
import importlib.util
import json
import shutil
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def load_module(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / f"scripts/{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def full_mode_data_by_id():
    """学年別JSONから全レシピの modeData（3種すべて）を引けるようにする。"""
    by_id = {}
    for g in range(1, 7):
        d = json.loads((ROOT / f"data/recipes/grade{g}.json").read_text(encoding="utf-8"))
        for r in d["recipes"]:
            by_id[r["id"]] = r["modeData"]
    return by_id


def collect_union():
    """工程1〜5の内蔵選定の和集合。mode3の短文セット・本文筆画も返す。"""
    union = {}
    per_mode = {}
    sets = strokes = None
    for i in range(1, 6):
        mod = load_module(f"build_mode{i}")
        if i == 3:
            recipes = mod.load_recipes()
            sets = mod.load_sets()
            embedded = mod.select(recipes, sets)
            strokes = mod.kanji_strokes(recipes, sets)
        else:
            embedded = mod.select(mod.load_all())
        per_mode[f"mode{i}"] = len(embedded)
        for r in embedded:
            assert r["tier"] != "EXEMPT", f"EXEMPT混入: {r['id']}"
            assert r.get("_qualityLevel") in ("ok", "curated"), f"要検品混入: {r['id']}"
            if r["id"] in union:
                u = union[r["id"]]
                for k, v in r.items():
                    if k == "modeData":
                        u.setdefault("modeData", {}).update(v)
                    elif k not in u:
                        u[k] = v
            else:
                union[r["id"]] = json.loads(json.dumps(r))
    # modeData を3種すべてに補完（どのモードでも出題できるように）
    full = full_mode_data_by_id()
    for r in union.values():
        if r["id"] in full:
            merged = dict(full[r["id"]])
            merged.update(r.get("modeData", {}))
            r["modeData"] = merged
    recipes = sorted(union.values(), key=lambda r: (r["grade"], r["tier"], r["char"]))
    return recipes, sets, strokes, per_mode


def compact_pool(recipes, sets, strokes):
    base_strokes = {}
    compact = []
    for r in recipes:
        if r["char"] not in base_strokes:
            base_strokes[r["char"]] = [s["d"] for s in r["baseStrokes"]]
        base = base_strokes[r["char"]]
        diff = {}
        for i, s in enumerate(r["mistakeStrokes"]):
            if i >= len(base) or s["d"] != base[i]:
                diff[str(i)] = s["d"]
        compact.append({
            "id": r["id"], "char": r["char"], "grade": r["grade"], "tier": r["tier"],
            "strokeCount": r["strokeCount"], "viewBox": r.get("viewBox", "0 0 109 109"),
            "engineId": r["engineId"], "targetStrokeIndices": r["targetStrokeIndices"],
            "mistakeDiff": diff, "mistakeLen": len(r["mistakeStrokes"]),
            "modeData": r["modeData"], "shortExplanation": r["shortExplanation"],
            "_qualityLevel": r.get("_qualityLevel", "ok"),
        })
    return {
        "recipes": compact,
        "baseStrokes": base_strokes,
        "sets": sets,
        "strokes": strokes,
        "meta": {"source": "embedded", "exported": False,
                 "recipeCount": len(compact), "setCount": len(sets)},
    }


def json_for_script(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")


def main():
    recipes, sets, strokes, per_mode = collect_union()
    pool = compact_pool(recipes, sets, strokes)

    core = (ROOT / "src/core/kanji_mistake_core.js").read_text(encoding="utf-8")
    mode_sources = {"__core": core}
    for i in range(1, 6):
        mode_sources[f"mode{i}"] = {
            "template": (ROOT / f"src/mode{i}/template.html").read_text(encoding="utf-8"),
            "app": (ROOT / f"src/mode{i}/app.js").read_text(encoding="utf-8"),
        }
    template = (ROOT / "src/allinone/template.html").read_text(encoding="utf-8")
    app = (ROOT / "src/allinone/app.js").read_text(encoding="utf-8")
    for name, text in (("core", core), ("launcher app", app)):
        assert "</script" not in text.lower(), f"{name} に </script が含まれる"

    # 置換順序が重要: modeSources JSON内には各モードtemplateの
    # /*__CORE_JS__*/ 等のプレースホルダ文字列が含まれるため、
    # ランチャー側の置換を先に済ませ、JSONは最後に差し込む。
    html = (template
            .replace("/*__CORE_JS__*/", core)
            .replace("/*__APP_JS__*/", app)
            .replace("__POOL_JSON__", json_for_script(pool))
            .replace("__MODE_SOURCES_JSON__", json_for_script(mode_sources)))
    assert "__POOL_JSON__" not in html and "__MODE_SOURCES_JSON__" not in html

    for rel in ["dist/kanji_master_all_in_one.html", "index.html"]:
        out = ROOT / rel
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(html, encoding="utf-8")
        print(f"{rel}: {len(html.encode('utf-8'))/1024:.0f} KB")

    # スタジオv3は /studio/ へ（ルートは統合版。教材147のリンク先を移す）
    studio_src = ROOT / "studio/kanji_studio_v3.html"
    studio_dst = ROOT / "studio/index.html"
    shutil.copyfile(studio_src, studio_dst)
    print(f"studio/index.html: {studio_dst.stat().st_size/1024:.0f} KB (studio v3)")

    tier_counts = Counter(r["tier"] for r in recipes)
    grade_counts = Counter(r["grade"] for r in recipes)
    print("per-mode embedded:", per_mode)
    print("union recipes:", len(recipes), dict(tier_counts), "grades:", dict(sorted(grade_counts.items())))
    print("chars:", len({r['char'] for r in recipes}),
          "engines:", len({r['engineId'] for r in recipes}),
          "sets:", len(sets), "stroke chars:", len(strokes))
    print("pool JSON KB:", len(json_for_script(pool).encode("utf-8")) // 1024)


if __name__ == "__main__":
    main()
