#!/usr/bin/env python3
"""KanjiVG 公式リリースから配当漢字1,026字分のSVGを取得する。

公式配布のZIPを1回だけダウンロードし（サイト負荷配慮）、
data/grade_kanji_1026.json の字種だけを data/kanjivg/ へ展開する。
KanjiVG は CC BY-SA 3.0。帰属表示は README / LICENSE-DATA.md を参照。
"""
import hashlib
import json
import sys
import urllib.request
import zipfile
from io import BytesIO
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RELEASE = "r20260714"
URL = f"https://github.com/KanjiVG/kanjivg/releases/download/{RELEASE}/kanjivg-20260714-main.zip"


def main() -> int:
    grades = json.loads((ROOT / "data/grade_kanji_1026.json").read_text(encoding="utf-8"))
    print(f"downloading {URL}")
    with urllib.request.urlopen(URL) as res:
        blob = res.read()
    z = zipfile.ZipFile(BytesIO(blob))
    names = set(z.namelist())
    out = ROOT / "data" / "kanjivg"
    out.mkdir(parents=True, exist_ok=True)
    manifest, missing = [], []
    for grade, chars in grades["grades"].items():
        for ch in chars:
            name = f"kanji/{ord(ch):05x}.svg"
            if name not in names:
                missing.append({"char": ch, "grade": int(grade), "file": name})
                continue
            data = z.read(name)
            (out / f"{ord(ch):05x}.svg").write_bytes(data)
            manifest.append({"char": ch, "grade": int(grade),
                             "unicodeHex": f"{ord(ch):04x}", "file": f"{ord(ch):05x}.svg",
                             "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()})
    doc = {"source": "KanjiVG", "release": RELEASE, "archive": "kanjivg-20260714-main.zip",
           "downloadUrl": URL, "license": "CC BY-SA 3.0",
           "count": len(manifest), "missing": missing, "files": manifest}
    (ROOT / "data/kanjivg_manifest.json").write_text(
        json.dumps(doc, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"extracted={len(manifest)} missing={missing}")
    return 1 if missing else 0


if __name__ == "__main__":
    sys.exit(main())
