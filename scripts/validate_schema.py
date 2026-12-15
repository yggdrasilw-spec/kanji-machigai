#!/usr/bin/env python3
"""Phase 0 検証スクリプト。

- サンプルレシピが schemas/kanji_recipe_schema_v1.json に準拠するか
- 例外ガード辞書v2の構造と、誤爆テスト（ブロックすべき／してはいけない）
- 配当漢字1,026字表の字数・重複と KanjiVG データの充足
- エンジンIDが台帳・スキーマenum・ガード辞書で整合しているか

外部依存なしで動くよう、JSON Schema検証は必要最小限のサブセットを自前実装する
（type/required/additionalProperties/enum/const/pattern/min-max/items/$defs参照）。
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FAILURES = []


def check(cond, label):
    print(("PASS " if cond else "FAIL ") + label)
    if not cond:
        FAILURES.append(label)


# ---------- 最小JSON Schemaバリデータ ----------
def validate(inst, schema, defs, path="$"):
    errors = []
    if "$ref" in schema:
        return validate(inst, defs[schema["$ref"].split("/")[-1]], defs, path)
    if "const" in schema and inst != schema["const"]:
        errors.append(f"{path}: const {schema['const']!r} != {inst!r}")
    if "enum" in schema and inst not in schema["enum"]:
        errors.append(f"{path}: {inst!r} not in enum")
    t = schema.get("type")
    types = t if isinstance(t, list) else ([t] if t else [])
    def type_ok(tt):
        return {"object": isinstance(inst, dict), "array": isinstance(inst, list),
                "string": isinstance(inst, str),
                "integer": isinstance(inst, int) and not isinstance(inst, bool),
                "number": isinstance(inst, (int, float)) and not isinstance(inst, bool),
                "boolean": isinstance(inst, bool), "null": inst is None}.get(tt, True)
    if types and not any(type_ok(tt) for tt in types):
        return [f"{path}: type {types} != {type(inst).__name__}"]
    if isinstance(inst, dict):
        for req in schema.get("required", []):
            if req not in inst:
                errors.append(f"{path}: missing required {req}")
        props = schema.get("properties", {})
        if schema.get("additionalProperties") is False:
            for k in inst:
                if k not in props:
                    errors.append(f"{path}: additional property {k}")
        for k, v in inst.items():
            if k in props:
                errors += validate(v, props[k], defs, f"{path}.{k}")
    if isinstance(inst, list):
        if "minItems" in schema and len(inst) < schema["minItems"]:
            errors.append(f"{path}: minItems {schema['minItems']}")
        if "maxItems" in schema and len(inst) > schema["maxItems"]:
            errors.append(f"{path}: maxItems {schema['maxItems']}")
        if schema.get("uniqueItems") and len({json.dumps(x) for x in inst}) != len(inst):
            errors.append(f"{path}: not unique")
        if "items" in schema:
            for i, v in enumerate(inst):
                errors += validate(v, schema["items"], defs, f"{path}[{i}]")
    if isinstance(inst, str):
        if "minLength" in schema and len(inst) < schema["minLength"]:
            errors.append(f"{path}: minLength")
        if "maxLength" in schema and len(inst) > schema["maxLength"]:
            errors.append(f"{path}: maxLength")
        if "pattern" in schema and not re.search(schema["pattern"], inst):
            errors.append(f"{path}: pattern {schema['pattern']} != {inst!r}")
    if isinstance(inst, (int, float)) and not isinstance(inst, bool):
        if "minimum" in schema and inst < schema["minimum"]:
            errors.append(f"{path}: minimum")
        if "maximum" in schema and inst > schema["maximum"]:
            errors.append(f"{path}: maximum")
        if "exclusiveMinimum" in schema and inst <= schema["exclusiveMinimum"]:
            errors.append(f"{path}: exclusiveMinimum")
    return errors


# ---------- ガード判定 ----------
def params_ok(cond, params):
    if not cond:
        return True
    for key, spec in cond.items():
        if key.endswith("Max"):
            name, spec = key[:-3], {"max": spec}
        elif key.endswith("Min"):
            name, spec = key[:-3], {"min": spec}
        else:
            name = key
        if name not in params:
            return False
        v = params[name]
        if "equals" in spec and v != spec["equals"]:
            return False
        if "max" in spec and v > spec["max"]:
            return False
        if "min" in spec and v < spec["min"]:
            return False
    return True


def guard_tier(guard, char, engine, params=None, elements=None, position=None):
    """一致ルールから判定ティアを返す。一致なしは TIER_1_TYPO（出題可）。"""
    params, elements = params or {}, elements or []
    rank = {"EXEMPT": 3, "TIER_2_CALLIGRAPHY": 2, "TIER_1_TYPO": 1}
    best, matched = "TIER_1_TYPO", []
    for rule in guard["radicalRules"] + guard["characterRules"]:
        m = rule["match"]
        if char in m.get("excludeChars", []):
            continue
        if engine not in rule["targetEngines"]:
            continue
        char_hit = char in m.get("chars", [])
        elem_hit = bool(set(m.get("kvgElement", [])) & set(elements))
        if not (char_hit or elem_hit):
            continue
        if elem_hit and not char_hit and m.get("kvgPosition") and position not in m["kvgPosition"]:
            continue
        if not params_ok(rule.get("paramsCondition"), params):
            continue
        matched.append(rule["id"])
        if rank[rule["tierOverride"]] > rank[best]:
            best = rule["tierOverride"]
    return best, matched


def main():
    schema = json.loads((ROOT / "schemas/kanji_recipe_schema_v1.json").read_text())
    samples = json.loads((ROOT / "data/sample_recipes_v1.json").read_text())
    guard = json.loads((ROOT / "data/exception_guard_v2.json").read_text())
    guard_v1 = json.loads((ROOT / "data/reference_exception_guard_dict_v1.json").read_text())
    registry = json.loads((ROOT / "data/engine_registry_v1.json").read_text())
    grades = json.loads((ROOT / "data/grade_kanji_1026.json").read_text())
    manifest = json.loads((ROOT / "data/kanjivg_manifest.json").read_text())

    # サンプルレシピのスキーマ準拠＋整合
    check(len(samples["recipes"]) == 3, "サンプル3字")
    for r in samples["recipes"]:
        errs = validate(r, schema, schema["$defs"])
        check(not errs, f"スキーマ準拠 {r['char']} {errs}")
        check(r["strokeCount"] == len(r["baseStrokes"]) == len(r["mistakeStrokes"]),
              f"画数整合 {r['char']}")
        check(r["unicodeHex"] == f"{ord(r['char']):04x}", f"unicodeHex {r['char']}")
        check(all(0 <= i < r["strokeCount"] for i in r["targetStrokeIndices"]),
              f"targetStrokeIndices範囲 {r['char']}")
        check(not any("NaN" in s["d"] or "Infinity" in s["d"]
                      for s in r["baseStrokes"] + r["mistakeStrokes"]),
              f"パスにNaNなし {r['char']}")
        tier, matched = guard_tier(guard, r["char"], r["engineId"], r["engineParams"])
        check(tier == r["tier"], f"ガード判定とレシピtier一致 {r['char']} ({tier})")

    # ガード辞書の構造：v1全ルール引き継ぎ・ID重複なし・必須フィールド
    v1_ids = {r["id"] for r in guard_v1["radicalRules"] + guard_v1["characterRules"]}
    v2_rules = guard["radicalRules"] + guard["characterRules"]
    v2_ids = [r["id"] for r in v2_rules]
    check(v1_ids <= set(v2_ids), f"v1全{len(v1_ids)}ルール引き継ぎ")
    check(len(v2_ids) == len(set(v2_ids)), "ルールID重複なし")
    check(all(all(k in r for k in ("id", "name", "match", "targetEngines", "tierOverride", "reason"))
              for r in v2_rules), "ルール必須フィールド")
    print(f"INFO ガードv2 ルール数={len(v2_rules)} "
          f"(部首{len(guard['radicalRules'])}+個別{len(guard['characterRules'])})")

    # エンジンID整合
    reg_ids = {e["id"] for e in registry["engines"]}
    gen_ids = {e["id"] for e in registry["engines"] if e["kind"] == "generation"}
    schema_enum = set(schema["$defs"]["engineId"]["enum"])
    check(schema_enum == gen_ids, "スキーマenum = 台帳の生成エンジン")
    guard_engines = {e for r in v2_rules for e in r["targetEngines"]}
    check(guard_engines <= reg_ids, f"ガードのtargetEnginesが台帳内 {guard_engines - reg_ids}")

    # 誤爆テスト（Phase 0完了条件＋ブロックしてはいけない明確な誤字）
    tests = [
        # (漢字, エンジン, params, elements, position, 期待ティア, 説明)
        ("天", "E_HBAR_LENGTH_SWAP", {}, [], None, "EXEMPT", "天はEXEMPT"),
        ("末", "E_HBAR_LENGTH_SWAP", {}, [], None, "TIER_1_TYPO", "末↔未はTIER_1通過"),
        ("土", "E_HBAR_LENGTH_SWAP", {}, [], None, "TIER_1_TYPO", "土↔士はTIER_1通過"),
        ("建", "E_DOT_ADD_REMOVE", {"addedDots": 1}, ["廴"], None, "TIER_1_TYPO", "建の点追加はTIER_1"),
        ("延", "E_DOT_ADD_REMOVE", {"addedDots": 1}, ["廴"], None, "TIER_1_TYPO", "延の点追加はTIER_1"),
        ("道", "E_DOT_COUNT", {"dotCount": 2}, ["辶"], None, "TIER_2_CALLIGRAPHY", "道の2点はTIER_2隔離"),
        ("道", "E_DOT_COUNT", {"dotCount": 0}, ["辶"], None, "TIER_1_TYPO", "道の0点化はTIER_1"),
        ("糸", "E_HANE_TOME", {}, ["糸"], None, "EXEMPT", "糸の下部はEXEMPT"),
        ("神", "E_RADICAL_ONE_STROKE_DIFF", {}, ["礻"], "left", "TIER_1_TYPO", "ネ↔衤はTIER_1通過"),
        ("校", "E_RADICAL_ONE_STROKE_DIFF", {}, ["木"], "left", "TIER_1_TYPO", "禾↔木はTIER_1通過"),
        ("広", "E_RADICAL_ONE_STROKE_DIFF", {}, ["广"], None, "TIER_1_TYPO", "広↔原はTIER_1通過"),
        ("春", "E_RIGHT_HARAI_ORIGIN", {"originBarIndex": 3}, [], None, "TIER_2_CALLIGRAPHY", "春はTIER_2"),
        ("口", "E_HBAR_PIERCE_CLOSE", {"pierceAmount": 3}, [], None, "EXEMPT", "口の微小突き出しはEXEMPT"),
        ("口", "E_HBAR_PIERCE_CLOSE", {"pierceAmount": 10}, [], None, "TIER_1_TYPO", "口の大きな突き抜けはTIER_1"),
        ("作", "E_TSUKURI_ONE_POINT", {"dx": -11.49}, ["乍"], "right", "TIER_1_TYPO", "作の1点集中はTIER_1"),
        ("黒", "E_VBAR_PIERCE_CLOSE", {"pierceAmount": 12.25}, [], None, "TIER_1_TYPO", "黒の突き抜けはTIER_1"),
        ("反", "E_SHORT_HARAI_TO_HBAR", {}, [], None, "TIER_2_CALLIGRAPHY", "反はTIER_2隔離"),
        ("祭", "E_DOT_COUNT", {"dotCount": 1}, [], None, "EXEMPT", "祭の点数はEXEMPT"),
        ("北", "E_HANE_TOME", {}, [], None, "EXEMPT", "北のはねはEXEMPT"),
        ("令", "E_HANE_TOME", {}, [], None, "EXEMPT", "令の下部はEXEMPT"),
    ]
    for char, engine, params, elems, pos, expect, label in tests:
        tier, matched = guard_tier(guard, char, engine, params, elems, pos)
        check(tier == expect, f"誤爆テスト {label} (got {tier}, rules={matched})")

    # 配当表とKanjiVG充足
    counts = {g: len(s) for g, s in grades["grades"].items()}
    check(counts == {"1": 80, "2": 160, "3": 200, "4": 202, "5": 193, "6": 191},
          f"学年別字数 {counts}")
    all_chars = "".join(grades["grades"].values())
    check(len(all_chars) == 1026 and len(set(all_chars)) == 1026, "合計1026字・重複なし")
    check(manifest["count"] == 1026 and not manifest["missing"], "KanjiVG 1026字充足・欠けなし")
    files = list((ROOT / "data/kanjivg").glob("*.svg"))
    check(len(files) == 1026, f"data/kanjivg に1026ファイル ({len(files)})")

    print(f"\n{'ALL PASS' if not FAILURES else f'{len(FAILURES)} FAILURES'}")
    return 1 if FAILURES else 0


if __name__ == "__main__":
    sys.exit(main())
