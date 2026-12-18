"""正常化本益比回測：表面本益比低的，是真便宜還是獲利在高峰？

    python scripts/backtest_value_normalized.py               # 只印表，不寫檔
    BT_WINDOW=60 python scripts/backtest_value_normalized.py  # 平均 EPS 改用 60 個月

## 問題

記憶體這類景氣循環股，獲利在高峰時本益比最低（南亞科 2026-12 是 5.7 倍，但近四季 EPS
是過去平均的 9 倍）。拿「股價 ÷ 過去一段期間的平均 EPS」（正常化本益比）當第二把尺，
兩把尺都說便宜的，之後有沒有比較好？

## 資料

- `value/pe/<市場>/YYYY-MM.json`：每月最後一個交易日的 [本益比, 殖利率, 股淨比, 收盤]，2019-01 起。
  近四季 EPS = 收盤 ÷ 本益比。**虧損的月份證交所不給本益比，倒推不出 EPS**，這裡當成 0——
  真實的 EPS 是負的，所以平均 EPS 仍然偏高、正常化本益比偏低（偏向「看起來便宜」）。
- `exright/`：除權息因子，用來還原含息報酬（股票股利、減資也在裡面）。

## 預先登記（跑之前定好，跑完不改）

t 月底，全市場普通股（四碼數字、不是 00 開頭），t 月底有收盤、而且過去 W 個月每個月都有紀錄：

- EPS_t = 收盤 ÷ 本益比（本益比 > 0 才有；否則當 0、記一個虧損月）
- 平均 EPS = 過去 W 個月（含 t）EPS 的平均；正常化本益比 = 收盤 ÷ 平均 EPS（平均 ≤ 0 的不評）
- 高峰倍數 = EPS_t ÷ 平均 EPS

| 組 | 條件 |
|---|---|
| surf  | 表面本益比（0 < PE ≤ 150）最低兩成 |
| norm  | 正常化本益比最低兩成（現在要有獲利） |
| both  | PE ≤ 12、正常化 ≤ 12、高峰倍數 0.7～1.5、W 個月內沒有虧損月 |
| peak  | surf 裡、高峰倍數 > 2（假設：會輸） |
| fall  | norm 裡、高峰倍數 < 0.5（獲利崩落，正常化本益比被過去墊低；假設：會輸） |

報酬 = t+h 月底收盤 ÷ t 月底收盤 ÷ (t+1 ～ t+h 月的除權息因子乘積) − 1，h = 1／3／6／12 個月，
裁在 −60% ～ +300%。比較基準是同一個 t、全體普通股（有報酬的）的平均與中位數。

- 主要看 h = 1 的**每月等權組合**：每個月底換一次，組合月報酬 − 全體平均，算 t 值與年化。
  這一條沒有重疊，t 值是真的。h = 3／6／12 的持有期重疊，只報中位數超額與贏的比例。
- 發現期：t ≤ 2024-06；驗證期：t ≥ 2024-07。結論只認驗證期方向一致的。

## 限制

- 沒有成交量，流動性差的小型股也在裡面；表面本益比極低的常是冷門股。
- 下市、合併的在 t+h 沒有價格會被排除（存活者偏誤，每一組都偏高一點）。
- 平均 EPS 是「每月底的近四季 EPS」平均，不是年度 EPS 平均；同一季的獲利會被算三次，
  效果等於加權平均，不影響排序。
"""

from __future__ import annotations

import math
import os
import statistics
import sys
from collections import defaultdict

import twse
import valuation

W = int(os.environ.get("BT_WINDOW", "36"))
HORIZONS = (1, 3, 6, 12)
PE_MAX = 150
SPLIT = "2024-06"            # ≤ 這個月是發現期
RET_LO, RET_HI = -60.0, 300.0
GROUPS = ("surf", "norm", "both", "peak", "fall")
LABEL = {
    "surf": "表面本益比最低兩成",
    "norm": "正常化本益比最低兩成",
    "both": "兩把尺都便宜",
    "peak": "表面低、但獲利在高峰（>2 倍）",
    "fall": "正常化低、但獲利崩落（<0.5 倍）",
}


def load():
    this = twse.taipei_today().strftime("%Y-%m")
    table, months = defaultdict(dict), set()
    for mk in valuation.MARKETS:
        for p in sorted((valuation.PE_DIR / mk).glob("*.json")):
            if p.stem >= this:
                continue                       # 這個月還沒過完
            months.add(p.stem)
            for code, v in ((twse.read_json(p) or {}).get("c") or {}).items():
                if len(code) == 4 and code.isdigit() and not code.startswith("00") and len(v) > 3 and v[3]:
                    table[code][p.stem] = v
    factors = {}
    for p in sorted((twse.DATA_DIR / "exright").glob("*.json")):
        for code, events in (twse.read_json(p) or {}).items():
            for d, f in events:
                slot = factors.setdefault(code, {})
                slot[d[:7]] = slot.get(d[:7], 1.0) * f
    return table, sorted(months), factors


def quantile_cut(values: list, q: float) -> float:
    s = sorted(values)
    return s[max(0, int(len(s) * q) - 1)] if s else -math.inf


def label_month(table: dict, months: list, i: int) -> dict:
    """t = months[i] 的分組：{組: set(代號)}"""
    t = months[i]
    window = months[i - W + 1: i + 1]
    info = {}
    for code, by_m in table.items():
        if t not in by_m or any(m not in by_m for m in window):
            continue
        px = by_m[t][3]
        eps = []
        for m in window:
            pe, _, _, c = by_m[m][:4]
            eps.append(c / pe if pe and pe > 0 else 0.0)
        avg = statistics.mean(eps)
        pe = by_m[t][0]
        if not (pe and 0 < pe <= PE_MAX) or avg <= 0:
            continue
        info[code] = {"pe": pe, "npe": px / avg, "ratio": (px / pe) / avg, "loss": sum(1 for e in eps if e == 0)}
    if not info:
        return {}
    pe_cut = quantile_cut([x["pe"] for x in info.values()], 0.2)
    npe_cut = quantile_cut([x["npe"] for x in info.values()], 0.2)
    g = {k: set() for k in GROUPS}
    for code, x in info.items():
        if x["pe"] <= pe_cut:
            g["surf"].add(code)
            if x["ratio"] > 2:
                g["peak"].add(code)
        if x["npe"] <= npe_cut:
            g["norm"].add(code)
            if x["ratio"] < 0.5:
                g["fall"].add(code)
        if x["pe"] <= 12 and x["npe"] <= 12 and 0.7 <= x["ratio"] <= 1.5 and x["loss"] == 0:
            g["both"].add(code)
    g["_rated"] = set(info)
    return g


def ret(table, factors, code, t, end, between):
    a, b = table[code].get(t), table[code].get(end)
    if not a or not b:
        return None
    f = 1.0
    for m in between:
        f *= factors.get(code, {}).get(m, 1.0)
    r = (b[3] / a[3] / f - 1) * 100
    return min(max(r, RET_LO), RET_HI)


def tstat(xs):
    if len(xs) < 3:
        return float("nan")
    sd = statistics.stdev(xs)
    return statistics.mean(xs) / (sd / math.sqrt(len(xs))) if sd else float("nan")


def main() -> int:
    table, months, factors = load()
    if len(months) <= W:
        print("! 本益比月份不夠")
        return 1
    print(f"本益比 {months[0]} ~ {months[-1]}，平均 EPS 用 {W} 個月，第一個起點 {months[W - 1]}；"
          f"發現期 ≤ {SPLIT}，驗證期之後\n")

    # monthly[組] = [(t, 組合月報酬 − 全體平均)]
    monthly = defaultdict(list)
    held = defaultdict(list)                 # 每月幾檔
    per_h = {h: defaultdict(list) for h in HORIZONS}   # h -> 組 -> [(t, 報酬 − 全體中位數)]
    for i in range(W - 1, len(months)):
        t = months[i]
        g = label_month(table, months, i)
        if not g:
            continue
        for h in HORIZONS:
            if i + h >= len(months):
                continue
            end = months[i + h]
            between = months[i + 1: i + h + 1]
            rets = {}
            for code in table:
                r = ret(table, factors, code, t, end, between)
                if r is not None:
                    rets[code] = r
            if not rets:
                continue
            pool_mean = statistics.mean(rets.values())
            pool_med = statistics.median(rets.values())
            for k in GROUPS:
                rs = [rets[c] for c in g[k] if c in rets]
                if h == 1:
                    held[k].append(len(g[k]))
                    if rs:
                        monthly[k].append((t, statistics.mean(rs) - pool_mean, statistics.mean(rs), pool_mean))
                for r in rs:
                    per_h[h][k].append((t, r - pool_med))
            if h == 1:
                monthly["_pool"].append((t, 0.0, pool_mean, pool_mean))

    def seg(rows, part):
        return [r for r in rows if (r[0] <= SPLIT) == (part == "disc")]

    print("■ 每月換一次的等權組合（h = 1 個月）：月超額 = 組合 − 全體平均")
    print(f"  {'組':<26}{'平均檔數':>6} | {'發現期 月超額':>10} {'t':>5} {'贏月':>5} | {'驗證期 月超額':>10} {'t':>5} {'贏月':>5} | 年化（組合／全體）")
    for k in GROUPS:
        rows = monthly[k]
        cells = []
        for part in ("disc", "val"):
            xs = [r[1] for r in seg(rows, part)]
            win = sum(1 for x in xs if x > 0) / len(xs) * 100 if xs else float("nan")
            cells.append(f"{statistics.mean(xs) if xs else float('nan'):+9.2f}% {tstat(xs):5.1f} {win:4.0f}%")
        comp = math.prod(1 + r[2] / 100 for r in rows) ** (12 / len(rows)) - 1 if rows else float("nan")
        pool = math.prod(1 + r[3] / 100 for r in rows) ** (12 / len(rows)) - 1 if rows else float("nan")
        n = statistics.mean(held[k]) if held[k] else 0
        print(f"  {LABEL[k]:<20}{n:8.0f} | {cells[0]} | {cells[1]} | {comp * 100:+5.1f}% / {pool * 100:+5.1f}%")

    print("\n■ 逐年月超額（h = 1，平均，%）")
    years = sorted({r[0][:4] for r in monthly["_pool"]})
    print("  " + f"{'組':<22}" + "".join(f"{y:>8}" for y in years))
    for k in GROUPS:
        by = defaultdict(list)
        for r in monthly[k]:
            by[r[0][:4]].append(r[1])
        print("  " + f"{LABEL[k]:<16}" + "".join(f"{statistics.mean(by[y]):+8.2f}" if by[y] else f"{'—':>8}" for y in years))
    by = defaultdict(list)
    for r in monthly["_pool"]:
        by[r[0][:4]].append(r[2])
    print("  " + f"{'（全體平均月報酬）':<14}" + "".join(f"{statistics.mean(by[y]):+8.2f}" for y in years))

    print("\n■ 持有 h 個月，每筆減全體中位數（重疊，只看方向）：中位數超額／贏的比例；發現期 → 驗證期")
    for k in GROUPS:
        cells = []
        for h in HORIZONS:
            parts = []
            for part in ("disc", "val"):
                xs = [r[1] for r in seg(per_h[h][k], part)]
                parts.append(f"{statistics.median(xs):+5.1f}/{sum(1 for x in xs if x > 0) / len(xs) * 100:3.0f}%" if xs else "  —   ")
            cells.append(f"{h:2}月 {parts[0]} → {parts[1]}")
        print(f"  {LABEL[k]:<20} " + "  ".join(cells))
    return 0


if __name__ == "__main__":
    sys.exit(main())
