#!/usr/bin/env python3
"""Phase 3 工程3「赤ペン先生になりきり添削」ビルドスクリプト。

data/sentences/grade1〜6_sentences.json の短文セット（各学年2セット）と、
data/recipes/grade1〜6.json（Phase 2）から品質 ok のレシピを内蔵し、
src/core/kanji_mistake_core.js と src/mode3/（template.html + app.js）から
完全オフライン単一HTMLを生成する。

内蔵方針:
  - 要検品（quality=review）は児童向けに出題しないため内蔵しない。
  - セットの対象漢字ごとに、Tier1 / Tier2 それぞれ品質スコア上位3件までを
    バリエーションとして内蔵する（同じセットの再出題で誤字パターンが変わる）。
    対象漢字に該当Tierの候補がない場合は、その字は正しい字として表示される
    （例: 山は候補なし、像はTier1候補なし）。セットは誤字1字以上で成立する。
  - 内蔵レシピは赤ペンに必要なフィールドだけに絞る
    （modeData.redPen と、ヒント用の modeData.strokeTap を保持）。
  - ノート本文の漢字は全てインラインSVGで描くため、本文に現れる漢字の
    正字筆画（baseStrokes、なければKanjiVG実データ）を内蔵する。
  - ふりがなは対象漢字・正字指定漢字に、文脈に合わせた読みを付ける。

出力（同一内容）:
  dist/mode3_redpen_teacher.html
  mode3/index.html（GitHub Pages公開用: /kanji-machigai/mode3/）

外部依存なし（標準ライブラリのみ）。
"""
import json
import re
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

KEEP = ["id", "char", "grade", "tier", "strokeCount", "viewBox", "baseStrokes",
        "engineId", "targetStrokeIndices", "mistakeStrokes", "virtualStrokes",
        "shortExplanation"]
VARIANTS_PER_TIER = 3

# 文脈に合わせた読み（対象漢字・正字指定漢字のみにふりがなを付ける）
RUBY = {
    "校": "こう", "花": "はな", "学": "がく", "先": "せん", "生": "せい", "水": "みず",
    "空": "そら", "山": "やま", "青": "あお", "上": "うえ", "木": "き",
    "春": "はる", "歌": "うた", "野": "の", "原": "はら", "見": "み", "友": "とも",
    "読": "よ", "紙": "かみ", "図": "ず", "書": "しょ", "室": "しつ", "本": "ほん",
    "新": "あたら", "字": "じ",
    "植": "しょく", "葉": "は", "理": "り", "科": "か", "物": "ぶつ", "調": "しら",
    "色": "いろ",
    "駅": "えき", "買": "か", "前": "まえ", "店": "みせ", "電": "でん", "車": "しゃ",
    "時": "じ", "間": "かん",
    "観": "かん", "録": "ろく", "川": "かわ", "流": "なが", "察": "さつ", "温": "おん",
    "度": "ど", "記": "き",
    "健": "けん", "菜": "さい", "康": "こう", "早": "はや", "食": "た", "体": "からだ",
    "強": "つよ",
    "境": "きょう", "減": "へ", "土": "つち", "地": "ち", "界": "かい", "自": "し",
    "守": "まも",
    "歴": "れき", "像": "ぞう", "史": "し", "資": "し", "料": "りょう", "昔": "むかし",
    "人": "ひと", "活": "かつ", "想": "そう",
    "憲": "けん", "権": "けん", "法": "ほう", "国": "くに", "基": "き", "本2": "ほん",
    "定": "さだ", "民": "みん", "利": "り",
    "将": "しょう", "救": "すく", "来": "らい", "医": "い", "師": "し", "命": "いのち",
    "仕": "し", "事": "ごと",
    # 2026-12-15 追加セット（各学年4セット化）
    "犬": "いぬ", "森": "もり", "下": "した", "休": "やす", "雨": "あめ", "虫": "むし",
    "日": "ひ", "石": "いし", "魚": "さかな", "貝": "かい", "海": "うみ", "雪": "ゆき",
    "雲": "くも", "白": "しろ", "橋": "はし", "島": "しま", "行": "い", "波": "なみ",
    "高": "たか", "薬": "くすり", "病": "びょう", "院": "いん", "元": "げん", "気": "き",
    "機": "き", "械": "かい", "部": "ぶ", "品": "ひん", "組": "く", "立": "た",
    "戦": "せん", "争": "そう", "話": "はなし", "聞": "き", "平": "へい", "和": "わ",
    "大": "たい", "切": "せつ", "貿": "ぼう", "易": "えき", "運": "はこ", "港": "みなと",
    "船": "ふね", "着": "つ", "災": "さい", "害": "がい", "備": "そな", "訓": "くん",
    "練": "れん", "安": "あん", "全": "ぜん", "場": "ば", "所": "しょ", "確": "たし",
    "宇": "う", "宙": "ちゅう", "星": "ほし", "望": "ぼう", "遠": "えん", "鏡": "きょう",
    "月": "つき", "卒": "そつ", "業": "ぎょう", "近": "ちか", "感": "かん", "謝": "しゃ",
    "伝": "つた",
}
RUBY["本"] = "ほん"
del RUBY["本2"]


def load_recipes():
    recipes = []
    for g in range(1, 7):
        d = json.loads((ROOT / f"data/recipes/grade{g}.json").read_text(encoding="utf-8"))
        quality = {q["id"]: q for q in d["quality"]}
        for r in d["recipes"]:
            r["_quality"] = quality[r["id"]]
            recipes.append(r)
    return recipes


def load_sets():
    sets = []
    for g in range(1, 7):
        d = json.loads((ROOT / f"data/sentences/grade{g}_sentences.json").read_text(encoding="utf-8"))
        for s in d["sets"]:
            targets = [t["char"] for t in s["targets"]]
            ruby = {c: RUBY[c] for c in targets + s["correctChars"] if c in RUBY}
            sets.append({
                "id": s["id"], "title": s["title"], "grade": s["grade"],
                "lines": s["lines"], "targets": targets,
                "correctChars": s["correctChars"], "ruby": ruby,
            })
    return sets


def compact(r):
    out = {k: r[k] for k in KEEP if k in r}
    out["modeData"] = {
        "strokeTap": r["modeData"]["strokeTap"],
        "redPen": r["modeData"]["redPen"],
    }
    out["_qualityLevel"] = "ok"
    return out


def select(recipes, sets):
    chosen, chosen_ids = [], set()
    target_chars = []
    for s in sets:
        for c in s["targets"]:
            if c not in target_chars:
                target_chars.append(c)
    for char in target_chars:
        for tier in ("TIER_1_TYPO", "TIER_2_CALLIGRAPHY"):
            cands = [r for r in recipes
                     if r["char"] == char and r["tier"] == tier
                     and r["_quality"]["level"] == "ok"
                     and r["modeData"].get("redPen")]
            cands.sort(key=lambda x: -x["_quality"]["score"])
            for r in cands[:VARIANTS_PER_TIER]:
                if r["id"] in chosen_ids:
                    continue
                chosen.append(compact(r))
                chosen_ids.add(r["id"])
    return chosen


def kanji_strokes(recipes, sets):
    """本文に現れる漢字の正字筆画。レシピのbaseStrokesを優先し、
    なければKanjiVG実データ（data/kanjivg/<hex>.svg）から画順に抽出する。"""
    chars = set()
    for s in sets:
        for line in s["lines"]:
            chars |= set(re.findall(r"[一-鿿]", line))
    strokes = {}
    for r in recipes:
        if r["char"] in chars and r["char"] not in strokes and r.get("baseStrokes"):
            strokes[r["char"]] = [s["d"] for s in sorted(
                r["baseStrokes"], key=lambda s: s.get("index", 0))]
    for char in sorted(chars):
        if char in strokes:
            continue
        svg_path = ROOT / "data/kanjivg" / f"{ord(char):05x}.svg"
        if not svg_path.exists():
            raise SystemExit(f"KanjiVGデータが見つからない: {char} {svg_path}")
        text = svg_path.read_text(encoding="utf-8")
        # StrokePathsグループ内のpathだけを画順に取る（番号テキスト等を除く）
        m = re.search(r'StrokePaths.*?</g>\s*(?:<g[^>]*StrokeNumbers|</svg>)', text, re.S)
        body = m.group(0) if m else text
        ds = re.findall(r'<path[^>]*\sd="([^"]+)"', body)
        if not ds:
            raise SystemExit(f"筆画を抽出できない: {char}")
        strokes[char] = ds
    return strokes


def main():
    recipes = load_recipes()
    sets = load_sets()
    embedded = select(recipes, sets)
    embedded.sort(key=lambda r: (r["grade"], r["tier"], r["char"]))
    strokes = kanji_strokes(recipes, sets)

    # セット成立確認: 各Tierで誤字1字以上になるセット数
    for tier in ("TIER_1_TYPO", "TIER_2_CALLIGRAPHY"):
        playable = [s["id"] for s in sets
                    if any(r["char"] in s["targets"] and r["tier"] == tier
                           for r in embedded)]
        print(tier, "playable sets:", len(playable), playable)

    template = (ROOT / "src/mode3/template.html").read_text(encoding="utf-8")
    core = (ROOT / "src/core/kanji_mistake_core.js").read_text(encoding="utf-8")
    app = (ROOT / "src/mode3/app.js").read_text(encoding="utf-8")
    data_js = (
        "window.__EMBEDDED_SETS__ = " + json.dumps(sets, ensure_ascii=False, separators=(",", ":")) + ";\n"
        "window.__EMBEDDED_RECIPES__ = " + json.dumps(embedded, ensure_ascii=False, separators=(",", ":")) + ";\n"
        "window.__KANJI_STROKES__ = " + json.dumps(strokes, ensure_ascii=False, separators=(",", ":")) + ";"
    )
    html = (template
            .replace("/*__EMBEDDED_DATA__*/", data_js)
            .replace("/*__CORE_JS__*/", core)
            .replace("/*__APP_JS__*/", app))
    for rel in ["dist/mode3_redpen_teacher.html", "mode3/index.html"]:
        out = ROOT / rel
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(html, encoding="utf-8")
        print(f"{rel}: {len(html.encode('utf-8'))/1024:.0f} KB")
    print("sets:", len(sets), "embedded recipes:", len(embedded),
          Counter(r["tier"] for r in embedded))
    print("target chars:", len({r['char'] for r in embedded}),
          "engines:", Counter(r["engineId"] for r in embedded))
    print("kanji strokes:", len(strokes))


if __name__ == "__main__":
    main()
