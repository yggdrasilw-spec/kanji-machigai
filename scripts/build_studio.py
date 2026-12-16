#!/usr/bin/env python3
"""Phase 1 スタジオv3 ビルドスクリプト。

data/ の KanjiVG 1,026字（筆画パス＋kvg:element/position/type・グループ構造）、
学年表、例外ガード辞書v2、エンジン台帳をJSONとして埋め込み、
studio/template.html（＋ studio/core.js / studio/app.js）から
完全オフライン単一HTMLを生成する。

出力（同一内容）:
  dist/kanji_studio_v3.html
  studio/kanji_studio_v3.html
  studio/index.html（GitHub Pages公開用: /studio/。ルートはPhase 4統合版）

外部依存なし（標準ライブラリのみ）。
"""
import json
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
KVG_NS = "{http://kanjivg.tagaini.net}"
SVG_NS = "{http://www.w3.org/2000/svg}"


def parse_kanjivg(path):
    """KanjiVG SVGから筆画とグループ構造を抽出する。

    戻り値: (char, strokes, groups)
      strokes: [[d, kvgType, smallestElement, nearestPosition], ...]（画順）
      groups:  [[element, position, depth, [strokeIndices], original], ...]
               depth=1 が漢字直下の構成要素（偏・つくり・かんむり等）。
               element/position/original は無い場合 None。
    """
    tree = ET.parse(path)
    root = tree.getroot()
    paths_root = None
    for g in root.iter(SVG_NS + "g"):
        if "StrokePaths" in (g.get("id") or ""):
            paths_root = g
            break
    if paths_root is None:
        raise ValueError(f"StrokePaths が見つからない: {path}")
    char_group = None
    for child in paths_root:
        if child.tag == SVG_NS + "g":
            char_group = child
            break
    if char_group is None:
        raise ValueError(f"漢字グループが見つからない: {path}")
    char = char_group.get(KVG_NS + "element")

    strokes = []
    groups = []

    # グループ配下の画番号を正確に集めるため、走査前後の画数で範囲を記録する
    def walk2(g, depth, chain):
        element = g.get(KVG_NS + "element")
        position = g.get(KVG_NS + "position")
        original = g.get(KVG_NS + "original")
        my_chain = chain + [(element, position)]
        start = len(strokes)
        rec = None
        if depth >= 1:
            rec = [element, position, depth, [], original]
            groups.append(rec)
        for child in g:
            tag = child.tag.split("}")[-1]
            if tag == "g":
                walk2(child, depth + 1, my_chain)
            elif tag == "path":
                smallest = None
                nearest_pos = None
                for el, pos in reversed(my_chain):
                    if smallest is None and el:
                        smallest = el
                    if nearest_pos is None and pos:
                        nearest_pos = pos
                strokes.append([
                    child.get("d"),
                    child.get(KVG_NS + "type"),
                    smallest,
                    nearest_pos,
                ])
        if rec is not None:
            rec[3] = list(range(start, len(strokes)))

    walk2(char_group, 0, [])
    # 画を1つも含まないグループ（空）は落とす
    groups = [g for g in groups if g[3]]
    return char, strokes, groups


def without_online_feedback(html):
    # 配布用HTMLはネットワークに接続しない。
    return "\n".join(line for line in html.split("\n") if
                     "<span data-edu-feedback=" not in line and "data-edu-feedback-loader src=" not in line)


def main():
    grades = json.loads((ROOT / "data/grade_kanji_1026.json").read_text(encoding="utf-8"))
    guard = json.loads((ROOT / "data/exception_guard_v2.json").read_text(encoding="utf-8"))
    registry = json.loads((ROOT / "data/engine_registry_v1.json").read_text(encoding="utf-8"))
    manual = json.loads((ROOT / "data/manual_recipes.json").read_text(encoding="utf-8"))["recipes"]
    manifest = json.loads((ROOT / "data/kanjivg_manifest.json").read_text(encoding="utf-8"))

    grade_of = {}
    for g, chars in grades["grades"].items():
        for ch in chars:
            grade_of[ch] = int(g)
    assert len(grade_of) == 1026, len(grade_of)

    chars = []
    total_strokes = 0
    for grade in range(1, 7):
        for ch in grades["grades"][str(grade)]:
            hexcode = f"{ord(ch):04x}"
            svg_path = ROOT / "data/kanjivg" / f"{ord(ch):05x}.svg"
            if not svg_path.exists():
                print(f"ERROR: SVGが無い {ch} {svg_path}", file=sys.stderr)
                return 1
            parsed_char, strokes, groups = parse_kanjivg(svg_path)
            if parsed_char != ch:
                print(f"ERROR: 文字不一致 {ch} != {parsed_char} ({svg_path})", file=sys.stderr)
                return 1
            if not strokes:
                print(f"ERROR: 筆画が無い {ch}", file=sys.stderr)
                return 1
            total_strokes += len(strokes)
            chars.append([ch, grade, strokes, groups])

    embedded = {
        "meta": {
            "studioVersion": "3.0.0",
            "kanjivgRelease": manifest.get("release"),
            "charCount": len(chars),
            "strokeCount": total_strokes,
        },
        "grades": grades["grades"],
        "guard": guard,
        "registry": registry,
        "manual": manual,
        "chars": chars,
    }
    embedded_json = json.dumps(embedded, ensure_ascii=False, separators=(",", ":"))

    template = (ROOT / "studio/template.html").read_text(encoding="utf-8")
    core_js = (ROOT / "studio/core.js").read_text(encoding="utf-8")
    app_js = (ROOT / "studio/app.js").read_text(encoding="utf-8")
    for marker in ("/*__EMBEDDED_JSON__*/", "/*__CORE_JS__*/", "/*__APP_JS__*/"):
        if marker not in template:
            print(f"ERROR: template.html に {marker} が無い", file=sys.stderr)
            return 1
    # </script> が文字列中に現れるとHTMLが壊れるため念のため確認
    for name, text in (("core.js", core_js), ("app.js", app_js), ("embedded", embedded_json)):
        if "</script" in text.lower():
            print(f"ERROR: {name} に </script が含まれる", file=sys.stderr)
            return 1

    html = (template
            .replace("/*__EMBEDDED_JSON__*/", embedded_json)
            .replace("/*__CORE_JS__*/", core_js)
            .replace("/*__APP_JS__*/", app_js))

    outputs = [
        ROOT / "dist/kanji_studio_v3.html",
        ROOT / "studio/kanji_studio_v3.html",
        ROOT / "studio/index.html",
    ]
    for out in outputs:
        out.parent.mkdir(parents=True, exist_ok=True)
        output = html if out.name == "index.html" else without_online_feedback(html)
        out.write_text(output, encoding="utf-8")
        print(f"wrote {out.relative_to(ROOT)}  {len(html.encode('utf-8')):,} bytes")
    print(f"chars={len(chars)} strokes={total_strokes} embedded_json={len(embedded_json.encode('utf-8')):,} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
