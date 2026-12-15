#!/usr/bin/env python3
"""Phase 4 工程6「漢字まちがいマスター（全部のせ完全版）」ビルドスクリプト。

品質okレシピ全件（要検品・EXEMPTは除外）を pool_compact の圧縮形式
（字ごとの正字筆画＋変わった画だけの簡略化パス）で問題プールにし、
ランチャー（src/allinone/）＋共通コア＋5モードの template/app ソースと
一緒に単一HTMLへ埋め込む。

出力（同一内容）:
  dist/kanji_master_all_in_one.html（配布物）
  index.html（GitHub Pages公開用ルート）
あわせてスタジオv3を studio/index.html へ配置する
（ルートは統合版になり、教材147のリンク先は /studio/ へ移る）。

外部依存なし（標準ライブラリのみ）。内蔵セットは単体モード1・2・4・5と
同じ品質ok全件で、mode3は短文セット対象字の全バリエーションを含む。
"""
import importlib.util
import json
import shutil
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from pool_compact import compact_pool


def load_module(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / f"scripts/{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def collect_union():
    """品質ok全件＋mode3の短文セット・本文筆画を返す。"""
    mod3 = load_module("build_mode3")
    recipes_all = mod3.load_recipes()
    sets = mod3.load_sets()
    strokes = mod3.kanji_strokes(recipes_all, sets)
    recipes = [r for r in recipes_all if r["_quality"]["level"] == "ok"]
    for r in recipes:
        assert r["tier"] != "EXEMPT", f"EXEMPT混入: {r['id']}"
    recipes.sort(key=lambda r: (r["grade"], r["tier"], r["char"], r["id"]))
    per_mode = {f"mode{i}": len(recipes) for i in (1, 2, 4, 5)}
    per_mode["mode3"] = len(mod3.select(recipes_all, sets))
    return recipes, sets, strokes, per_mode


def build_pool(recipes, sets, strokes):
    pool = compact_pool(recipes, ["strokeTap", "doctor", "redPen"])
    pool["sets"] = sets
    pool["strokes"] = strokes
    pool["meta"] = {"source": "embedded", "exported": False,
                    "recipeCount": len(pool["recipes"]), "setCount": len(sets)}
    return pool


def json_for_script(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")


def main():
    recipes, sets, strokes, per_mode = collect_union()
    pool = build_pool(recipes, sets, strokes)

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
