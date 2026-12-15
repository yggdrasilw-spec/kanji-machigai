#!/usr/bin/env python3
"""Phase 0 サンプル3字（作・黒・春）のレシピを KanjiVG 実データから生成する。

変形は00_master_context.md §3の幾何仕様に沿う最小実装。
Phase 1 スタジオv3 のエンジン実装で置き換える前提の基準サンプル。
"""
import json
import re
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
KVG = "{https://kanjivg.tagaini.net/}"
SVG = "{http://www.w3.org/2000/svg}"


def parse_strokes(char: str):
    path = ROOT / "data" / "kanjivg" / f"{ord(char):05x}.svg"
    tree = ET.parse(path)
    strokes = []

    def walk(elem, element, position):
        element = elem.get(f"{KVG}element", element)
        position = elem.get(f"{KVG}position", position)
        for child in elem:
            if child.tag == f"{SVG}path":
                strokes.append({
                    "index": len(strokes),
                    "d": child.get("d"),
                    "kvgType": child.get(f"{KVG}type"),
                    "kvgElement": element,
                    "kvgPosition": position,
                })
            elif child.tag == f"{SVG}g":
                walk(child, element, position)

    for g in tree.getroot().iter(f"{SVG}g"):
        if g.get("id", "").startswith("kvg:StrokePaths"):
            walk(g, None, None)
    return strokes


def translate_path(d: str, dx: float, dy: float = 0.0) -> str:
    """絶対座標M/Cのみのパスを平行移動する（相対コマンドは不変）。"""
    tokens = re.findall(r"[A-Za-z]|-?\d+\.?\d*", d)
    out, cmd, i = [], None, 0
    # M の直後2数値と、C の絶対座標は大文字コマンドのみ変換対象。
    # KanjiVGは M + 相対c が基本なので、M座標だけ動かせば全体が平行移動する。
    while i < len(tokens):
        t = tokens[i]
        if re.fullmatch(r"[A-Za-z]", t):
            cmd = t
            out.append(t)
            i += 1
            if cmd == "M":
                x, y = float(tokens[i]), float(tokens[i + 1])
                out.append(f"{x + dx:.2f},{y + dy:.2f}")
                i += 2
            continue
        out.append(t)
        i += 1
    # 数値の区切りを整える（コマンド直後はそのまま、数値同士は空白）
    s = ""
    for t in out:
        if re.fullmatch(r"[A-Za-z]", t):
            s += t
        elif "," in t:
            s += t
        else:
            s += (" " if s and not s[-1].isalpha() else "") + t
    return s


def recipe(char, grade, tier, engine, params, targets, mistake_ds, morph,
           tap, doctor, redpen, explanation, guard_status="PASSED", matched=None):
    base = parse_strokes(char)
    mistake = [{"index": s["index"], "d": mistake_ds.get(s["index"], s["d"])} for s in base]
    return {
        "schemaVersion": "1.0.0",
        "id": f"K_{ {'作':'SAKU','黒':'KURO','春':'HARU'}[char] }_01",
        "char": char,
        "unicodeHex": f"{ord(char):04x}",
        "grade": grade,
        "tier": tier,
        "strokeCount": len(base),
        "viewBox": "0 0 109 109",
        "baseStrokes": base,
        "engineId": engine,
        "engineParams": params,
        "targetStrokeIndices": targets,
        "mistakeStrokes": mistake,
        "morphFormula": morph,
        "modeData": {"strokeTap": tap, "doctor": doctor, "redPen": redpen},
        "shortExplanation": explanation,
        "guardCheck": {"checkedVersion": "2.0.0", "matchedRules": matched or [],
                       "status": guard_status},
        "provenance": {"source": f"KanjiVG r20260714 ({ord(char):05x}.svg)",
                       "license": "CC BY-SA 3.0", "modified": True},
    }


def main() -> None:
    samples = []

    # 作: つくり縦画（index4）を上の横画左端へ平行移動し、従属横棒（index5,6）も連動
    base = parse_strokes("作")
    dx = -11.49  # 縦画始点x68.35 → 横画始点x56.86
    ds = {i: translate_path(base[i]["d"], dx) for i in (4, 5, 6)}
    samples.append(recipe(
        "作", 2, "TIER_1_TYPO", "E_TSUKURI_ONE_POINT",
        {"dx": dx, "subBarIndices": [5, 6]}, [4, 5, 6], ds, "translate",
        {"partPositionHint": "右がわ（つくり）", "categoryHint": "線の位置・くっつき方"},
        {"type": "drag_slide", "handleStart": [57, 60], "handleEnd": [69, 60],
         "snapThreshold": 0.12},
        {"adviceCorrect": "つくりの たて画は、上の よこ画の まん中あたりから 下ろそう。",
         "adviceDistractors": ["つくりの たて画は、左はしに くっつけよう。",
                               "よこ画を もっと 長くしよう。"],
         "sampleSentences": [{"text": "工作を する。", "rubyHtml": "工作<rt>こうさく</rt>を する。",
                              "targetCharIndex": 1, "gradeSafe": True}]},
        "つくりの たて画が 左はしに よりすぎているよ。"))

    # 黒: 5画目縦画（index4）を下へ突き抜けさせる
    base = parse_strokes("黒")
    d = base[4]["d"]
    # 終点 y67.75 → y80（下の横画を突き抜ける）。最後のC終点だけ差し替える
    d2 = re.sub(r"55,67\.75$", "55,80", d)
    assert d2 != d, d
    samples.append(recipe(
        "黒", 2, "TIER_1_TYPO", "E_VBAR_PIERCE_CLOSE",
        {"pierceAmount": 12.25, "direction": "down"}, [4], {4: d2}, "cubic_lerp",
        {"partPositionHint": "まん中", "categoryHint": "線の長さ・突き抜け"},
        {"type": "drag_stretch", "handleStart": [55, 80], "handleEnd": [55, 68],
         "snapThreshold": 0.12},
        {"adviceCorrect": "まん中の たて画は、下の よこ画で 止めよう。",
         "adviceDistractors": ["たて画は 下まで つきぬけさせよう。",
                               "下の 点を へらそう。"],
         "sampleSentences": [{"text": "黒い 犬。", "rubyHtml": "黒<rt>くろ</rt>い 犬<rt>いぬ</rt>。",
                              "targetCharIndex": 0, "gradeSafe": True}]},
        "まん中の たて画が 下へ つきぬけているよ。"))

    # 春: 右払い（index4）の開始を2本目交点②から3本目交点③へずらす（Tier 2）
    base = parse_strokes("春")
    d = base[4]["d"]
    d2 = "M40,52c2,0,35,18,49.24,22.15c2.21,1.67,5.05,2.38,7.26,2.85"
    samples.append(recipe(
        "春", 2, "TIER_2_CALLIGRAPHY", "E_RIGHT_HARAI_ORIGIN",
        {"originBarIndex": 3, "correctBarIndex": 2}, [4], {4: d2}, "cubic_lerp",
        {"partPositionHint": "右がわの はらい", "categoryHint": "線の始まる場所"},
        {"type": "drag_slide", "handleStart": [40, 52], "handleEnd": [53, 41],
         "snapThreshold": 0.12},
        {"adviceCorrect": "右はらいは、上から2本目の よこ画の 交わる所から 出そう。",
         "adviceDistractors": ["右はらいは、一番下の 長い よこ画から 出そう。",
                               "右はらいは、一番上の よこ画から 出そう。"],
         "sampleSentences": [{"text": "春が 来た。", "rubyHtml": "春<rt>はる</rt>が 来<rt>き</rt>た。",
                              "targetCharIndex": 0, "gradeSafe": True}]},
        "右はらいの 始まる場所が 下すぎるよ。きれいな字チェックだよ。",
        guard_status="TIER_2_ISOLATED", matched=["CHR_HARU_HARAI"]))

    out = {"meta": {"schema": "kanji_recipe_schema_v1", "version": "1.0.0",
                    "note": "Phase 0サンプル3字。KanjiVG実データ由来、CC BY-SA 3.0、誤字生成のため改変あり。"},
           "recipes": samples}
    dst = ROOT / "data" / "sample_recipes_v1.json"
    dst.write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {dst} recipes={len(samples)}")


if __name__ == "__main__":
    main()
