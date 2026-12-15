#!/usr/bin/env python3
"""例外ガード辞書 v2.0 を v1 から生成する。

v1 の全26ルールを引き継ぎ、Phase 0 の点検で追加したルールを足す。
追加ルールは Phase 1/2 の検品で再確認する前提の保守的な範囲に留める
（許容字形を誤字として出題する誤爆を防ぐ側に倒す）。
"""
import copy
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "data" / "reference_exception_guard_dict_v1.json"
DST = ROOT / "data" / "exception_guard_v2.json"

# v1 ルールへの修正（IDは不変）
PATCHES = {
    # しんにょう2点化だけをTIER_2に隔離し、0点化（点の完全削除）はTIER_1のままにする
    "RAD_SHINNYOU_DOT": {"paramsCondition": {"dotCount": {"equals": 2}}},
    # 右払い開始交点ずれは 夫・失・美 も同じ書写差異として隔離する
    "CHR_HARU_HARAI": {"match": {"chars": ["春", "奏", "奉", "棒", "夫", "失", "美"]}},
}

ADDITIONS_RADICAL = [
    {
        "id": "RAD_GYONINBEN_DOT",
        "name": "ぎょうにんべん2画目の角度・接筆",
        "match": {"kvgElement": ["彳"], "kvgPosition": ["left"]},
        "targetEngines": ["E_DOT_ANGLE", "E_STROKE_DETACH"],
        "tierOverride": "EXEMPT",
        "reason": "ぎょうにんべんの2画目の傾きや3画目との接し方は許容字形。",
        "safeguardNote": "画数の増減や別部首化はブロックしない。",
    },
    {
        "id": "RAD_KOROMO_HEN_DOT",
        "name": "ころもへん1画目の角度",
        "match": {"kvgElement": ["衤", "衣"], "kvgPosition": ["left"]},
        "targetEngines": ["E_DOT_ANGLE"],
        "tierOverride": "EXEMPT",
        "reason": "ころもへん1画目の点の向きは許容字形。",
        "safeguardNote": "ころもへん（5画）をしめすへん（4画）にする画数減はブロックしない（E_RADICAL_ONE_STROKE_DIFFは対象外）。",
    },
    {
        "id": "RAD_NINBEN_HARAI",
        "name": "にんべん2画目の縦画終筆・接筆",
        "match": {"kvgElement": ["亻", "人"], "kvgPosition": ["left"]},
        "targetEngines": ["E_HANE_TOME", "E_STROKE_DETACH"],
        "tierOverride": "EXEMPT",
        "reason": "にんべんの縦画終筆の止め・はねと左払いとの接し方は許容字形。",
    },
    {
        "id": "RAD_TE_HEN_DOT",
        "name": "てへん1・2画目の角度と払い上げ",
        "match": {"kvgElement": ["扌", "手"], "kvgPosition": ["left"]},
        "targetEngines": ["E_DOT_ANGLE"],
        "tierOverride": "EXEMPT",
        "reason": "てへんの横画の傾きや払い上げ角度の微差は許容字形。払い上げの完全な真横化（E_HEN_HARAIAGE_FLAT）は対象外。",
    },
    {
        "id": "RAD_KANE_HEN_DOTS",
        "name": "かねへん内部の点・横画の接筆",
        "match": {"kvgElement": ["金", "釒"], "kvgPosition": ["left"]},
        "targetEngines": ["E_STROKE_DETACH", "E_DOT_ANGLE"],
        "tierOverride": "EXEMPT",
        "reason": "かねへん内部の点の向きや横画の接し方は明朝体と教科書体で異なる許容字形。",
    },
    {
        "id": "RAD_MON_KAMAE",
        "name": "もんがまえ内部横画の接筆",
        "match": {"kvgElement": ["門"], "kvgPosition": ["top", "left"]},
        "targetEngines": ["E_STROKE_DETACH"],
        "tierOverride": "EXEMPT",
        "reason": "もんがまえの左右の縦画と内部要素の接し方は許容字形。",
    },
]

ADDITIONS_CHARACTER = [
    {
        "id": "CHR_KOKORO_DOTS",
        "name": "「心・必・志・思」点の位置と角度",
        "match": {"chars": ["心", "必", "志", "思", "念", "急", "意", "想", "感", "愛"]},
        "targetEngines": ["E_DOT_ANGLE", "E_CROSS_SHIFT"],
        "tierOverride": "EXEMPT",
        "reason": "心・したごころの点の位置や傾きの微差は許容字形。点の欠落（E_DOT_ADD_REMOVE）は対象外。",
    },
    {
        "id": "CHR_TO_DOT",
        "name": "「戸・所・房・戻」1画目の角度と接筆",
        "match": {"chars": ["戸", "所", "房", "戻", "肩", "扇"]},
        "targetEngines": ["E_DOT_ANGLE", "E_STROKE_DETACH"],
        "tierOverride": "EXEMPT",
        "reason": "戸の1画目が縦点か斜め点か、横画と接するかは許容字形。",
    },
    {
        "id": "CHR_KAKUSHI_GAMAE",
        "name": "「区・医・匹・巨」かくしがまえの折れ形状",
        "match": {"chars": ["区", "医", "匹", "巨"]},
        "targetEngines": ["E_STROKE_CURVE_WAVE", "E_STROKE_DETACH"],
        "tierOverride": "EXEMPT",
        "reason": "かくしがまえの折れの曲がり具合や内部との接し方は許容字形。",
    },
    {
        "id": "CHR_SHIN_BODY",
        "name": "「身・射・謝」左縦画のはねと横画接筆",
        "match": {"chars": ["身", "射", "謝"]},
        "targetEngines": ["E_HANE_TOME", "E_STROKE_DETACH"],
        "tierOverride": "EXEMPT",
        "reason": "身の左縦画終筆のはね有無や横画の接し方は許容字形。",
    },
    {
        "id": "CHR_HONE_TOP",
        "name": "「骨・滑」上部パーツの形状",
        "match": {"chars": ["骨", "滑"]},
        "targetEngines": ["E_STROKE_CURVE_WAVE", "E_DOT_ANGLE"],
        "tierOverride": "EXEMPT",
        "reason": "骨の上部の折れ・曲がりの形状差は明朝体と教科書体で異なる許容字形。",
    },
    {
        "id": "CHR_KANE_YELLOW",
        "name": "「黄・横・広」共・黄パーツの横画接筆",
        "match": {"chars": ["黄", "横"]},
        "targetEngines": ["E_STROKE_DETACH"],
        "tierOverride": "EXEMPT",
        "reason": "黄の下部横画と縦画の接し方は許容字形。",
        "safeguardNote": "広（まだれ）と原（がんだれ）の混同はブロックしない。",
    },
    {
        "id": "CHR_TSUJI_0DOT_NOTE",
        "name": "「建・延・庭・廷」えんにょうへの点追加は誤字（明示）",
        "match": {"chars": ["建", "延", "庭", "廷"]},
        "targetEngines": ["E_DOT_ADD_REMOVE"],
        "tierOverride": "TIER_1_TYPO",
        "reason": "えんにょうに点を打つのは明確な誤字。しんにょうの2点化（TIER_2）と混同しないための明示ルール。",
        "safeguardNote": "このルールは格下げではなくTIER_1の確認用。判定優先順位では他のEXEMPT/TIER_2ルールより弱い。",
    },
]


def main() -> None:
    guard = json.loads(SRC.read_text(encoding="utf-8"))
    guard = copy.deepcopy(guard)
    guard["meta"]["version"] = "2.0.0"
    guard["meta"]["description"] += " Phase 0でv1の全26ルールを引き継ぎ、点検追加分を拡充したv2。"
    guard["meta"]["matchingSemantics"] = (
        "ルールは (charsに一致) または (kvgElementが交差し、kvgPosition指定があれば一致) し、"
        "engineIdがtargetEnginesに含まれ、paramsConditionを満たし、excludeCharsに含まれないときに一致する。"
        "複数一致時は EXEMPT > TIER_2_CALLIGRAPHY > TIER_1_TYPO の順に強い判定を採用する。"
        "paramsConditionは {キー:{equals|min|max:値}} 形式。旧形式 {キーMax:値} は上限として解釈する。"
    )
    for section in ("radicalRules", "characterRules"):
        for rule in guard[section]:
            patch = PATCHES.get(rule["id"])
            if patch:
                for key, value in patch.items():
                    if key == "match":
                        rule["match"].update(value)
                    else:
                        rule[key] = value
    guard["radicalRules"].extend(ADDITIONS_RADICAL)
    guard["characterRules"].extend(ADDITIONS_CHARACTER)
    total = len(guard["radicalRules"]) + len(guard["characterRules"])
    guard["meta"]["ruleCount"] = total
    DST.write_text(json.dumps(guard, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {DST} rules={total} "
          f"(radical={len(guard['radicalRules'])} character={len(guard['characterRules'])})")


if __name__ == "__main__":
    main()
