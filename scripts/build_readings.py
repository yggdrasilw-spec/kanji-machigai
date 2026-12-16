#!/usr/bin/env python3
"""配当漢字1,026字の読み（訓読み・音読み）データを生成する。

出典: KANJIDIC2（Electronic Dictionary Research and Development Group）
      https://www.edrdg.org/wiki/index.php/KANJIDIC_Project
ライセンス: CC BY-SA 4.0（帰属は LICENSE-DATA.md と配布HTMLフッターに表示）

使い方:
  python3 scripts/build_readings.py /path/to/kanjidic2.xml.gz

出力:
  data/kanji_readings.json（字 -> [訓読み, 音読み]、無い方は空文字）
  src/core/kanji_mistake_core.js 内の READINGS_DATA 文字列を差し替え

代表読みの選び方（児童が「何の漢字か」を音で特定できることを優先）:
  - 訓読み: 接頭辞形（-から始まる）を除く最初の訓読みを、送り仮名まで含めた
    語の形で採用する（例: 見=みる、大=おおきい、山=やま）。
    接尾辞形（ひと-）は同じ語幹の送り仮名付き形（ひと.つ）があればそちらを使う。
  - 音読み: 接頭辞形を除く最初の音読み。
  - 小学校で習う読みと大きくずれるものだけ OVERRIDES で上書きする。
"""
import gzip
import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# 小学校の指導読みと大きくずれる代表読みの上書き（字: (訓, 音)、Noneは自動）
OVERRIDES = {
    "天": ("あめ", None),      # 自動だと古風な「あまつ」
    "百": ("", None),          # 訓「もも」は小1では扱わないため音のみ
    "絵": (None, "エ"),        # 自動だと「カイ」
    "兄": (None, "キョウ"),    # 自動だと「ケイ」
    "楽": (None, "ラク"),      # 自動だと「ガク」
    "三": ("みっつ", None), "五": ("いつつ", None), "九": ("ここのつ", None),
    "四": ("よっつ", None), "六": ("むっつ", None), "八": ("やっつ", None),
    "二": ("ふたつ", None),
    "魚": ("さかな", None),      # 自動だと「うお」
    "粉": ("こな", None),        # 自動だと「デシメートル」
    "承": ("うける", None),      # 自動だと「うけたまわる」
    "応": ("こたえる", None),    # 自動だと「あたる」
    "眼": ("め", None),          # 自動だと「まなこ」
    "温": ("あたたかい", None), "畑": ("はたけ", None),
    # 訓読みが古風で小学校では扱わない字は音読みのみにする
    "階": ("", None), "局": ("", None), "案": ("", None), "英": ("", None),
    "貨": ("", None), "械": ("", None), "機": ("", None), "以": ("", None),
    "論": ("", None), "存": ("", None), "権": ("", None), "園": ("", None),
}


def pick_kun(kuns):
    cands = [k for k in kuns if not k.startswith("-")]
    if not cands:
        return ""
    first = cands[0]
    if first.endswith("-"):
        stem = first[:-1]
        for k in cands[1:]:
            if k.startswith(stem + "."):
                return k.replace(".", "")
        return stem
    return first.replace(".", "")


def pick_on(ons):
    for o in ons:
        if not o.startswith("-"):
            return o
    return ""


def main():
    if len(sys.argv) < 2:
        raise SystemExit("usage: build_readings.py /path/to/kanjidic2.xml.gz")
    grades = json.loads((ROOT / "data/grade_kanji_1026.json").read_text(encoding="utf-8"))["grades"]
    chars = [c for g in "123456" for c in grades[g]]
    assert len(chars) == 1026, len(chars)

    with gzip.open(sys.argv[1], "rb") as f:
        root = ET.parse(f).getroot()
    entries = {}
    for ch in root.iter("character"):
        lit = ch.findtext("literal")
        if lit not in chars:
            continue
        ons = [r.text for r in ch.iter("reading") if r.get("r_type") == "ja_on"]
        kuns = [r.text for r in ch.iter("reading") if r.get("r_type") == "ja_kun"]
        entries[lit] = (pick_kun(kuns), pick_on(ons))

    readings = {}
    for c in chars:
        kun, on = entries.get(c, ("", ""))
        if c in OVERRIDES:
            okun, oon = OVERRIDES[c]
            if okun is not None:
                kun = okun
            if oon is not None:
                on = oon
        readings[c] = [kun, on]

    missing = [c for c, (kun, on) in readings.items() if not kun and not on]
    if missing:
        raise SystemExit(f"読みが無い字: {missing}")

    out = {
        "meta": {
            "source": "KANJIDIC2 (EDRDG), CC BY-SA 4.0",
            "sourceUrl": "https://www.edrdg.org/wiki/index.php/KANJIDIC_Project",
            "format": "字 -> [訓読み, 音読み]（無い方は空文字）",
            "count": len(readings),
        },
        "readings": readings,
    }
    (ROOT / "data/kanji_readings.json").write_text(
        json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")

    compact = ";".join(f"{c}:{kun}|{on}" for c, (kun, on) in readings.items())
    core_path = ROOT / "src/core/kanji_mistake_core.js"
    core = core_path.read_text(encoding="utf-8")
    new_core, n = re.subn(
        r"(var READINGS_DATA = ')[^']*(';)",
        lambda m: m.group(1) + compact + m.group(2),
        core, count=1)
    if n != 1:
        raise SystemExit("core 内の READINGS_DATA が見つからない")
    core_path.write_text(new_core, encoding="utf-8")

    no_kun = [c for c, (kun, on) in readings.items() if not kun]
    no_on = [c for c, (kun, on) in readings.items() if not on]
    print(f"readings: {len(readings)}字, 訓なし{len(no_kun)}字 {''.join(no_kun)}")
    print(f"音なし{len(no_on)}字 {''.join(no_on)}")
    print(f"compact: {len(compact.encode('utf-8'))} bytes")


if __name__ == "__main__":
    main()
