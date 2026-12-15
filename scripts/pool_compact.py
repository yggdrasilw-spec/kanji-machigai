#!/usr/bin/env python3
"""内蔵問題プールの圧縮形式（統合版・単体モード共通）。

品質okレシピ全件（4,940件）を単一HTMLへ内蔵するための圧縮:
  - baseStrokes は漢字ごとに1回だけ保持し、座標を小数1桁へ丸める
    （109座標系で誤差0.05以下＝480px表示で約0.2px）。
  - mistakeStrokes は変わった画だけ（mistakeDiff）保持し、その画は
    曲線を密にサンプルして Ramer-Douglas-Peucker（ε=0.25）で
    折れ線化する。生成側の誤字パスは密なサンプル点列を3次ベジェで
    つないだもので平均約960字あるが、形状誤差0.25以下（480px表示で
    約1px、線幅4.4）で平均約50字まで縮む。
  - modeData はモードに必要なキーだけに絞り、redPen.sampleSentences
    （表示に使わない）や viewBox（既定値）等の冗長フィールドを落とす。
  - virtualStrokes（点忘れ・除去画のマーカー）は保持する。落とすと
    正字／誤字に縮退ドットが残る（社の衤化で実証済み）。

展開は EXPANDER_JS（データ直後に置く自己完結スニペット）が行い、
window.__EMBEDDED_RECIPES__ に通常レシピ形式で入れる。
統合版ランチャー（src/allinone/app.js）側にも同じ展開ロジックがある。
"""
import json
import math
import re

_TOKEN_RE = re.compile(r"[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)")


def _fmt(v):
    s = f"{round(v, 1):.1f}".rstrip("0").rstrip(".")
    return s if s not in ("-0", "") else "0"


def round_path(d):
    """パス座標を小数1桁へ丸める。トークン単位で再構成し、数値は
    カンマ区切りにする（'2-0.03' のような符号区切りが丸めで消えて
    '20' と連結する事故を防ぐ）。"""
    out = []
    for tok in _TOKEN_RE.findall(d):
        if tok.isalpha():
            out.append(tok)
        else:
            if out and not out[-1].isalpha():
                out.append(",")
            out.append(_fmt(float(tok)))
    return "".join(out)


def _parse_cubic_chain(d):
    """'M x,y C ...' 形式（生成側の誤字パス）をセグメント列へ。
    それ以外の形式は None を返す。"""
    if not re.fullmatch(r"[MC0-9.,\s-]+", d) or "C" not in d:
        return None
    nums = [float(x) for x in re.findall(r"-?\d+\.?\d*", d)]
    if len(nums) < 8 or (len(nums) - 2) % 6 != 0:
        return None
    segs, cur = [], (nums[0], nums[1])
    rest = nums[2:]
    for i in range(0, len(rest), 6):
        seg = (cur, (rest[i], rest[i + 1]), (rest[i + 2], rest[i + 3]),
               (rest[i + 4], rest[i + 5]))
        segs.append(seg)
        cur = seg[3]
    return segs


def _dense_sample(segs, step=1.0):
    pts = []
    for p0, c1, c2, p1 in segs:
        approx = math.dist(p0, c1) + math.dist(c1, c2) + math.dist(c2, p1)
        k = max(2, math.ceil(approx / step))
        for j in range(k):
            t = j / k
            u = 1 - t
            pts.append((
                u**3 * p0[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t**3 * p1[0],
                u**3 * p0[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t**3 * p1[1],
            ))
    pts.append(segs[-1][3])
    return pts


def _rdp(pts, eps=0.25):
    if len(pts) <= 2:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        ax, ay = pts[a]
        bx, by = pts[b]
        dx, dy = bx - ax, by - ay
        length = math.hypot(dx, dy) or 1e-9
        best, best_dist = -1, eps
        for i in range(a + 1, b):
            dist = abs(dy * pts[i][0] - dx * pts[i][1] + bx * ay - by * ax) / length
            if dist > best_dist:
                best, best_dist = i, dist
        if best > 0:
            keep[best] = True
            stack.append((a, best))
            stack.append((best, b))
    return [p for p, k in zip(pts, keep) if k]


def simplify_path(d):
    """誤字画パスを形状誤差0.25以下の折れ線へ。対象外形式は丸めのみ。"""
    segs = _parse_cubic_chain(d)
    if segs is None:
        return round_path(d)
    pts = _rdp(_dense_sample(segs))
    return "M" + "L".join(f"{_fmt(x)},{_fmt(y)}" for x, y in pts)


def trim_mode_data(mode_data, keys):
    out = {}
    for key in keys:
        if key not in (mode_data or {}):
            continue
        value = mode_data[key]
        if key == "doctor":
            value = dict(value)
            for k in ("handleStart", "handleEnd"):
                if k in value:
                    value[k] = [round(v, 1) for v in value[k]]
        elif key == "redPen":
            value = {
                "adviceCorrect": value.get("adviceCorrect"),
                "adviceDistractors": value.get("adviceDistractors"),
            }
        out[key] = value
    return out


def compact_pool(recipes, mode_keys):
    """通常レシピ列 → {recipes: [...], baseStrokes: {字: [d,...]}}"""
    base_strokes = {}
    compact = []
    for r in recipes:
        if r["char"] not in base_strokes:
            base_strokes[r["char"]] = [round_path(s["d"]) for s in r["baseStrokes"]]
        base = [s["d"] for s in r["baseStrokes"]]
        diff = {}
        for i, s in enumerate(r["mistakeStrokes"]):
            if i >= len(base) or s["d"] != base[i]:
                diff[str(i)] = simplify_path(s["d"])
        entry = {
            "id": r["id"], "char": r["char"], "grade": r["grade"], "tier": r["tier"],
            "strokeCount": r["strokeCount"], "engineId": r["engineId"],
            "targetStrokeIndices": r["targetStrokeIndices"],
            "mistakeDiff": diff, "mistakeLen": len(r["mistakeStrokes"]),
            "modeData": trim_mode_data(r["modeData"], mode_keys),
            "shortExplanation": r["shortExplanation"],
            "_qualityLevel": "ok",
        }
        if r.get("virtualStrokes"):
            entry["virtualStrokes"] = r["virtualStrokes"]
        compact.append(entry)
    return {"recipes": compact, "baseStrokes": base_strokes}


# 圧縮プール → 通常レシピ列への展開（単体モードのデータ直後に置く）
EXPANDER_JS = """window.__EMBEDDED_RECIPES__ = (function (pool) {
  return pool.recipes.map(function (r) {
    var base = (pool.baseStrokes[r.char] || []).map(function (d) { return { d: d }; });
    var mist = [], len = r.mistakeLen || base.length;
    for (var i = 0; i < len; i++) {
      var diff = r.mistakeDiff && r.mistakeDiff[String(i)];
      if (diff) mist.push({ d: diff });
      else if (base[i]) mist.push({ d: base[i].d });
    }
    var out = {
      id: r.id, char: r.char, grade: r.grade, tier: r.tier,
      strokeCount: r.strokeCount, viewBox: '0 0 109 109',
      baseStrokes: base, engineId: r.engineId,
      targetStrokeIndices: r.targetStrokeIndices,
      mistakeStrokes: mist, modeData: r.modeData || {},
      shortExplanation: r.shortExplanation,
      _qualityLevel: r._qualityLevel || 'ok'
    };
    if (r.virtualStrokes) out.virtualStrokes = r.virtualStrokes;
    return out;
  });
})(__POOL_JSON__);"""


def embedded_data_js(recipes, mode_keys):
    pool = compact_pool(recipes, mode_keys)
    pool_json = json.dumps(pool, ensure_ascii=False, separators=(",", ":"))
    return EXPANDER_JS.replace("__POOL_JSON__", pool_json), pool
