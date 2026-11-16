"""用 VIX 當大盤進場的依據：恐慌的時候買，到底有沒有比較好？

    python scripts/backtest_vix.py <快取資料夾>

第一次跑會把資料抓進快取資料夾（之後重跑直接讀）：
  - 加權指數 ^TWII、0050、00631L（Yahoo 日線，1997-07 起／2009 起／2014-10 起）
  - VIX 收盤（FRED 的 VIXCLS，1990 起）
  - 發行量加權股價報酬指數（證交所 MFI94U，2003 起，一個月一頁，約 15 分鐘）
只印表，不寫檔；結論在 BACKTEST.md「VIX 當大盤進場依據」。

時間對齊：美股收盤是台灣清晨，所以台股第 i 天開盤前看得到的是「前一個美股交易日」的 VIX 收盤，
訊號就用這個值、當天開盤進場，沒有偷看。

指數用含息的：2003 起拿報酬指數 ÷ 價格指數的比值乘回 Yahoo 的開收盤；2003 以前沒有報酬指數，當作不含息。
發現期 ≤ 2012、驗證期 2013 起（跟「大盤日曆效應」同一刀）。空手的現金報酬算 0。

四段：
  1. VIX 高低 → 之後 20／60／120／250 日的報酬（每一天、分級距），加上「台股自己已經跌多少」的對照
  2. 每一次恐慌（VIX 站上 30／40）逐次列出來：進場後賺多少、還要再跌多少
  3. 進場時點的幾種寫法：一站上就買、待在高檔每天買、等回落才買、相對自己的高
  4. 三種用法做成帳：空手等恐慌才進場／每月有錢進來要不要等／本來就滿倉、恐慌時換正 2
"""

from __future__ import annotations

import json
import os
import sys
import time
from datetime import datetime, timezone

import numpy as np

sys.stdout.reconfigure(encoding="utf-8")
SPLIT = "2013-01-01"
HS = (20, 60, 120, 250)
UA = {"User-Agent": "Mozilla/5.0"}


# --------------------------------------------------------------------------- #
# 資料
# --------------------------------------------------------------------------- #
def _yahoo(sym):
    import requests
    j = requests.get(f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}",
                     params={"period1": 631152000, "period2": int(time.time()), "interval": "1d", "events": "div,split"},
                     headers=UA, timeout=60).json()["chart"]["result"][0]
    q = j["indicators"]["quote"][0]
    adj = j["indicators"].get("adjclose", [{}])[0].get("adjclose")
    off = j["meta"].get("gmtoffset", 0)
    return {"rows": [[datetime.fromtimestamp(t + off, timezone.utc).date().isoformat(), q["open"][k], q["high"][k],
                      q["low"][k], q["close"][k], adj[k] if adj else None]
                     for k, t in enumerate(j["timestamp"]) if q["open"][k] and q["close"][k]]}


def _fred():
    import requests
    txt = requests.get("https://fred.stlouisfed.org/graph/fredgraph.csv?id=VIXCLS", timeout=60).text
    return [[a, float(b)] for a, _, b in (ln.partition(",") for ln in txt.splitlines()[1:]) if b and b != "."]


def _taiex_tr(path):
    import requests
    got = json.load(open(path)) if os.path.exists(path) else {}
    now = datetime.now()
    for y in range(2003, now.year + 1):
        for m in range(1, 13):
            if (y, m) > (now.year, now.month) or any(k.startswith(f"{y}-{m:02d}") for k in got) and (y, m) < (now.year, now.month):
                continue
            j = requests.get("https://www.twse.com.tw/rwd/zh/TAIEX/MFI94U", params={"date": f"{y}{m:02d}01", "response": "json"},
                             headers=UA, timeout=30).json()
            for d, v in j.get("data") or []:
                yy, mm, dd = d.strip().split("/")
                got[f"{int(yy) + 1911}-{mm}-{dd}"] = float(v.replace(",", ""))
            json.dump(got, open(path, "w"))
            time.sleep(2.5)
    return got


def load(cache):
    os.makedirs(cache, exist_ok=True)

    def cached(name, fn):
        p = os.path.join(cache, name)
        if not os.path.exists(p):
            json.dump(fn(), open(p, "w"))
        return json.load(open(p))

    tw = cached("twii.json", lambda: _yahoo("%5ETWII"))["rows"]
    e1 = cached("0050.json", lambda: _yahoo("0050.TW"))["rows"]
    e2 = cached("00631L.json", lambda: _yahoo("00631L.TW"))["rows"]
    vx = cached("vix_fred.json", _fred)
    p = os.path.join(cache, "taiex_tr.json")
    tr = json.load(open(p)) if os.path.exists(p) else _taiex_tr(p)
    return tw, e1, e2, vx, tr


# --------------------------------------------------------------------------- #
# 工具
# --------------------------------------------------------------------------- #
def nw_t(y, x, lag):
    """y 對（常數、x）回歸，x 的係數與 Newey-West t 值；持有期重疊所以 lag = 持有天數。"""
    ok = ~np.isnan(y)
    y, x = y[ok], x[ok].astype(float)
    if x.sum() < 5 or x.sum() > len(x) - 5:
        return np.nan, np.nan
    X = np.column_stack([np.ones(len(y)), x])
    xtx = np.linalg.inv(X.T @ X)
    b = xtx @ X.T @ y
    g = X * (y - X @ b)[:, None]
    s = g.T @ g
    for k in range(1, lag + 1):
        c = g[k:].T @ g[:-k]
        s += (1 - k / (lag + 1)) * (c + c.T)
    v = xtx @ s @ xtx
    return b[1], b[1] / np.sqrt(v[1, 1])


def stats(r, yrs):
    eq = np.cumprod(1 + r)
    peak = np.maximum.accumulate(np.concatenate([[1.0], eq]))[1:]
    sd = r.std()
    return eq[-1] - 1, eq[-1] ** (1 / yrs) - 1, (eq / peak - 1).min(), (r.mean() / sd * np.sqrt(252) if sd > 0 else 0.0)


def main():
    tw, e1, e2, vx, tr = load(sys.argv[1])
    d = [r[0] for r in tw]
    n = len(d)
    o = np.array([r[1] for r in tw])
    c = np.array([r[4] for r in tw])
    # 含息：報酬指數 ÷ 價格指數（用證交所報酬指數那天的值；Yahoo 缺的日子往前補）
    ratio = np.full(n, np.nan)
    first = next(i for i, x in enumerate(d) if x in tr)
    for i in range(first, n):
        if d[i] in tr:
            ratio[i] = tr[d[i]] / c[i]
        else:
            ratio[i] = ratio[i - 1]
    ratio[:first] = ratio[first]
    # 比值一天跳超過 1.5% 的是 Yahoo 的收盤有錯（除息一天最多幾十個基點），那天沿用前一天
    bad = [i for i in range(first + 1, n) if abs(ratio[i] / ratio[i - 1] - 1) > 0.015]
    for i in range(first + 1, n):
        if abs(ratio[i] / ratio[i - 1] - 1) > 0.015:
            ratio[i] = ratio[i - 1]
    O, C = o * ratio, c * ratio
    # VIX：台股第 i 天開盤前看得到的值（美股日期嚴格早於台股日期）
    vd = [x[0] for x in vx]
    vv = np.array([x[1] for x in vx])
    k = np.searchsorted(vd, d, side="left") - 1
    v = vv[k]
    # 相對的寫法在美股日曆上算好再對過來
    m = len(vv)
    p95 = np.array([np.percentile(vv[max(0, j - 250):j], 95) if j >= 60 else np.inf for j in range(m)])[k]
    ma60 = np.array([vv[max(0, j - 60):j].mean() if j >= 60 else np.inf for j in range(m)])[k]
    mx20 = np.array([vv[max(0, j - 19):j + 1].max() for j in range(m)])[k]

    i_split = next(i for i, x in enumerate(d) if x >= SPLIT)
    i_tr = first
    PER = [("全期", 0, n), ("發現期 ≤2012", 0, i_split), ("驗證期 2013+", i_split, n)]
    print(f"加權指數 {d[0]} ~ {d[-1]}，{n} 天；報酬指數 {d[first]} 起（之前不含息）；Yahoo 收盤有疑問而略過比值的 {len(bad)} 天")
    print(f"含息年化：全期 {((C[-1] / C[0]) ** (252 / n) - 1) * 100:+.1f}%、"
          f"發現期 {((C[i_split - 1] / C[0]) ** (252 / i_split) - 1) * 100:+.1f}%、"
          f"驗證期 {((C[-1] / C[i_split - 1]) ** (252 / (n - i_split)) - 1) * 100:+.1f}%")
    print(f"VIX ≥30 的日子：發現期 {np.mean(v[:i_split] >= 30) * 100:.1f}%、驗證期 {np.mean(v[i_split:] >= 30) * 100:.1f}%；"
          f"≥40：{np.mean(v[:i_split] >= 40) * 100:.1f}%／{np.mean(v[i_split:] >= 40) * 100:.1f}%")

    fwd = {}
    for h in HS:
        f = np.full(n, np.nan)
        f[:n - h + 1] = C[h - 1:] / O[:n - h + 1] - 1
        fwd[h] = f
    idx = np.arange(n)

    def row(lab, mask, lo, hi, hs=HS, tstat=True):
        sel = mask & (idx >= lo) & (idx < hi)
        out = f"  {lab:<30} {int(sel.sum()):>5}"
        for h in hs:
            y = fwd[h][lo:hi]
            g = fwd[h][sel]
            g = g[~np.isnan(g)]
            if len(g) < 3:
                out += f" │ {'—':>29}"
                continue
            diff, t = nw_t(y, sel[lo:hi], h) if tstat else (np.nan, np.nan)
            out += f" │ {g.mean() * 100:>+6.2f}% 中{np.median(g) * 100:>+6.1f} 漲{np.mean(g > 0) * 100:>3.0f}%" + \
                   (f" t{t:>+5.1f}" if tstat and not np.isnan(t) else "       ")
        return out

    head = f"  {'':<30} {'天數':>4}" + "".join(f" │ {str(h) + ' 日 平均／中位／上漲／t':<24}" for h in HS)

    # ---------------------------------------------------------------- 1
    print("\n=== 1. VIX 級距 → 之後的含息報酬（當天開盤買；t 是「這一級 − 其他日子」，Newey-West） ===")
    BUCKETS = [("全部日子", v > 0), ("VIX < 15", v < 15), ("15～20", (v >= 15) & (v < 20)), ("20～25", (v >= 20) & (v < 25)),
               ("25～30", (v >= 25) & (v < 30)), ("30～40", (v >= 30) & (v < 40)), ("≥ 40", v >= 40), ("≥ 30（合計）", v >= 30)]
    for pn, lo, hi in PER:
        print(f"\n[{pn}]\n{head}")
        for lab, mk in BUCKETS:
            print(row(lab, mk, lo, hi, tstat=lab != "全部日子"))

    # 對照：台股自己已經跌多少（前一天收盤離 250 日高點）
    dd = np.zeros(n)
    for i in range(1, n):
        dd[i] = c[i - 1] / c[max(0, i - 250):i].max() - 1
    print("\n--- 對照：VIX 高，只是因為台股已經跌深嗎？（台股前一天收盤離 250 日高點的跌幅 × VIX） ---")
    for pn, lo, hi in PER:
        print(f"\n[{pn}]\n{head}")
        for dl, dm in (("離高點 <10%", dd > -0.10), ("跌 10～20%", (dd <= -0.10) & (dd > -0.20)), ("跌 ≥20%", dd <= -0.20)):
            for vl, vm in (("VIX <30", v < 30), ("VIX ≥30", v >= 30)):
                print(row(f"{dl}、{vl}", dm & vm, lo, hi, tstat=False))
    print("\n  同一個跌幅級距裡，VIX ≥30 減 VIX <30（控制跌幅之後 VIX 還剩多少；t 為 Newey-West）")
    for dl, dm in (("離高點 <10%", dd > -0.10), ("跌 10～20%", (dd <= -0.10) & (dd > -0.20)), ("跌 ≥20%", dd <= -0.20)):
        for pn, lo, hi in PER:
            out = f"  {dl:<10} {pn:<12}"
            for h in HS:
                sel = dm & (idx >= lo) & (idx < hi)
                y = np.where(sel, fwd[h], np.nan)
                df, t = nw_t(y, v >= 30, h)
                out += f" │ {h:>3} 日 {df * 100:>+6.2f}% t{t:>+5.1f}" if not np.isnan(df) else f" │ {h:>3} 日 {'—':>13}"
            print(out)
    # 反過來：只看台股跌幅，不看 VIX
    print("\n  不看 VIX、只看台股跌幅：")
    for pn, lo, hi in PER:
        print(f"[{pn}]")
        for dl, dm in (("離高點 <10%", dd > -0.10), ("跌 10～20%", (dd <= -0.10) & (dd > -0.20)), ("跌 ≥20%", dd <= -0.20)):
            print(row(dl, dm, lo, hi))

    # ---------------------------------------------------------------- 2
    def starts(mask, gap=60):
        return [i for i in range(gap, n) if mask[i] and not mask[i - gap:i].any()]

    print("\n=== 2. 每一次恐慌：VIX 站上門檻的第一天開盤買（之前 60 天都在門檻下） ===")
    for X in (30, 40):
        ep = starts(v >= X)
        print(f"\n[VIX ≥ {X}，{len(ep)} 次]")
        print(f"  {'進場日':<11}{'當天VIX':>7}{'120天內最高':>10}{'≥門檻天數':>8} │{'20日':>8}{'60日':>8}{'120日':>8}{'250日':>8} │"
              f"{'進場後最深':>9}{'第幾天見底':>9}{'台股已跌':>8}")
        agg = {h: [] for h in HS}
        deep = []
        for i in ep:
            j = min(n, i + 250)
            low = C[i:j].min() / O[i] - 1
            deep.append(low)
            cells = ""
            for h in HS:
                x = fwd[h][i]
                if not np.isnan(x):
                    agg[h].append((i, x))
                cells += f"{x * 100:>+8.1f}%" if not np.isnan(x) else f"{'—':>9}"
            print(f"  {d[i]:<11}{v[i]:>7.1f}{v[i:i + 120].max():>10.1f}{int((v[i:i + 120] >= X).sum()):>8} │{cells} │"
                  f"{low * 100:>+9.1f}%{int(C[i:j].argmin()) + 1:>9}{dd[i] * 100:>+8.1f}%")
        for pn, lo, hi in PER:
            out = f"  {pn:<12}"
            for h in HS:
                xs = np.array([x for i, x in agg[h] if lo <= i < hi])
                base = np.nanmean(fwd[h][lo:hi])
                out += f" {h}日 {xs.mean() * 100:+.1f}%（{int((xs > 0).sum())}/{len(xs)} 漲；平日 {base * 100:+.1f}%）" if len(xs) else ""
            dp = np.array([x for i, x in zip(ep, deep) if lo <= i < hi])
            print(out + (f"  進場後最深 中位 {np.median(dp) * 100:+.1f}%、最差 {dp.min() * 100:+.1f}%" if len(dp) else ""))

    # ---------------------------------------------------------------- 3
    print("\n=== 3. 進場時點的寫法（含息報酬；「次」是相隔 60 天以上的獨立次數） ===")
    back = (mx20 >= 30) & (v <= 0.75 * mx20)
    back1 = np.zeros(n, bool)
    back1[starts(back, 20)] = True
    below = np.zeros(n, bool)
    below[1:] = (v[1:] < 30) & (v[:-1] >= 30)
    e30 = np.zeros(n, bool)
    e30[starts(v >= 30)] = True
    e40 = np.zeros(n, bool)
    e40[starts(v >= 40)] = True
    both = (v >= 30) & (dd <= -0.20)
    RULES = [("VIX 第一次站上 30", e30), ("VIX 第一次站上 40", e40), ("VIX ≥30 的每一天", v >= 30), ("VIX ≥40 的每一天", v >= 40),
             ("從 30 以上跌回 30 以下那天", below), ("高點（≥30）回落 25% 那天", back1),
             ("高於自己近 250 日的 95 百分位", v >= p95), ("比 60 日均值高五成", v >= 1.5 * ma60),
             ("比 60 日均值高五成（VIX 仍 <30）", (v >= 1.5 * ma60) & (v < 30)),
             ("VIX ≥30 且台股已跌 ≥20%", both), ("VIX ≥30 但台股跌不到 20%", (v >= 30) & (dd > -0.20))]
    for pn, lo, hi in PER:
        print(f"\n[{pn}]\n  {'':<30} {'天數':>4}（次）" + "".join(f" │ {str(h) + ' 日 平均／中位／上漲／t':<24}" for h in HS))
        for lab, mk in RULES:
            ne = len([i for i in starts(mk) if lo <= i < hi])
            print(row(lab, mk, lo, hi).replace(" │", f"（{ne:>2}）│", 1))

    # ---------------------------------------------------------------- 4
    ov = np.zeros(n)
    ov[1:] = O[1:] / C[:-1] - 1
    idr = C / O - 1
    DRAG = 0.01 / 252                                   # 模擬正 2 的內扣
    OV = np.vstack([np.zeros(n), ov, 2 * ov])
    ID = np.vstack([np.zeros(n), idr, 2 * idr - DRAG])

    def sim(pos, lo, hi, OV=OV, ID=ID, cost=0.002):
        """pos[i]：第 i 天開盤起的部位（0 現金、1 指數、2 正 2）。隔夜吃舊部位、盤中吃新部位，換一次扣 cost。"""
        p = pos[lo:hi]
        prev = np.concatenate([[p[0]], p[:-1]])
        ii = idx[lo:hi]
        r = (1 + OV[prev, ii]) * (1 + ID[p, ii]) - 1
        r[0] = ID[p[0], lo]
        sw = p != prev
        r = r - sw * cost * np.where((p > 0) & (prev > 0), 2, 1)
        return r, int(sw.sum())

    def hold_after(mask, N):
        """mask 成立那天起抱 N 天（期間再成立就往後延）。"""
        cs = np.concatenate([[0], np.cumsum(mask)])
        lo_ = np.maximum(0, idx - N + 1)
        return (cs[idx + 1] - cs[lo_]) > 0

    SEG = [("發現期 97-07～2012", 0, i_split), ("驗證期 2013～", i_split, n), ("含息 2003～", i_tr, n)]

    def line(lab, pos, segs=SEG, **kw):
        out = f"  {lab:<28}"
        res = []
        for _, lo, hi in segs:
            r, sw = sim(pos, lo, hi, **kw)
            tot, cagr, mdd, sh = stats(r, (hi - lo) / 252)
            res.append((cagr, mdd, sh))
            out += f" │ {np.mean(pos[lo:hi] > (1 if pos.min() > 0 and pos.max() > 1 else 0)) * 100:>3.0f}% {cagr * 100:>+6.1f}% {mdd * 100:>5.0f}% {sh:>5.2f} {sw:>4}"
        print(out)
        return res

    hdr = f"  {'':<28}" + "".join(f" │ {nm + '：在場(4c 為正2)／年化／回落／夏普／換手':<26}" for nm, _, _ in SEG)

    print("\n=== 4a. 空手等恐慌才進場（平常抱現金；換一次扣 0.2%） ===")
    print(hdr)
    one = np.ones(n, int)
    line("一直抱著", one)
    best = {}
    for X in (25, 30, 35, 40):
        for N in (20, 60, 120, 250, 500):
            res = line(f"VIX ≥{X} 進場、抱 {N} 天", hold_after(v >= X, N).astype(int))
            best[(X, N)] = res
    print("  — 對照：反過來用 —")
    for X in (25, 30, 40):
        line(f"VIX ≥{X} 就空手（<{X} 才抱）", (v < X).astype(int))
    line("VIX <20 才抱", (v < 20).astype(int))
    for lab, mk in (("回落 25% 那天進場、抱 250 天", back1), ("高於 250 日 95 百分位、抱 250 天", v >= p95), ("台股跌 ≥20% 進場、抱 250 天", dd <= -0.20),
                    ("VIX ≥30 且台股跌 ≥20%、抱 250 天", both), ("VIX ≥30 且台股跌 ≥20%、抱 500 天", both)):
        line(lab, hold_after(mk, 500 if "500" in lab else 250).astype(int))
    bx = max(best, key=lambda q: best[q][0][2])
    bc = max(best, key=lambda q: best[q][0][0])
    print(f"  發現期夏普最高的是 VIX ≥{bx[0]} 抱 {bx[1]} 天（{best[bx][0][2]:.2f}），驗證期 年化 {best[bx][1][0] * 100:+.1f}%、夏普 {best[bx][1][2]:.2f}；"
          f"發現期年化最高的是 ≥{bc[0]} 抱 {bc[1]} 天（{best[bc][0][0] * 100:+.1f}%），驗證期 {best[bc][1][0] * 100:+.1f}%、夏普 {best[bc][1][2]:.2f}")

    # ------------------------------------------------ 4b 每月有錢進來
    print("\n=== 4b. 每個月有一筆錢進來：馬上買，還是存著等 VIX？（終值 ÷ 投入總額；沒買的現金照 1 算） ===")
    mfirst = np.zeros(n, bool)
    mfirst[0] = True
    for i in range(1, n):
        mfirst[i] = d[i][:7] != d[i - 1][:7]

    def dca(trigger, frac_now, lo, hi):
        """每月第一個交易日進來 1 元：frac_now 馬上買，其餘存著等 trigger 那天開盤全部買進。"""
        units = cash = paid = 0.0
        idle = []
        for i in range(lo, hi):
            if mfirst[i]:
                paid += 1
                units += frac_now / O[i]
                cash += 1 - frac_now
            if cash > 0 and trigger[i]:
                units += cash / O[i]
                cash = 0.0
            idle.append(cash / max(paid, 1))
        return (units * C[hi - 1] + cash) / paid, float(np.mean(idle)), cash / paid

    SEG_B = [("1997-07～2012", 0, i_split), ("2013～", i_split, n), ("2003～（含息）", i_tr, n), ("2000-01 起", next(i for i, x in enumerate(d) if x >= "2000"), n),
             ("2008-01 起", next(i for i, x in enumerate(d) if x >= "2008"), n), ("2020-01 起", next(i for i, x in enumerate(d) if x >= "2020"), n)]
    print(f"  {'':<26}" + "".join(f" │ {nm:<16}" for nm, _, _ in SEG_B) + " │ 平均閒置現金（2003～）")
    never = np.zeros(n, bool)
    for lab, trig, fr in [("每月馬上買（定期定額）", never, 1.0)] + \
            [(f"全部存著等 VIX ≥{X}", v >= X, 0.0) for X in (25, 30, 35, 40)] + \
            [(f"一半馬上買、一半等 ≥{X}", v >= X, 0.5) for X in (30, 40)] + \
            [("全部存著等台股跌 ≥20%", dd <= -0.20, 0.0), ("全部存著等 回落 25% 那天", back1, 0.0),
             ("全部存著等 VIX ≥30 且跌 ≥20%", both, 0.0), ("一半馬上買、一半等 兩者都成立", both, 0.5)]:
        out = f"  {lab:<26}"
        for nm, lo, hi in SEG_B:
            w, idle, left = dca(trig, fr, lo, hi)
            out += f" │ {w:>6.2f} 倍{'（剩 ' + format(left * 100, '.0f') + '% 沒買）' if left > 0.005 else '':<9}"
        print(out + f" │ {dca(trig, fr, i_tr, n)[1] * 100:>4.0f}%")

    # ------------------------------------------------ 4c 滿倉、恐慌時換正 2
    print("\n=== 4c. 本來就滿倉：恐慌時換成正 2，抱 N 天再換回來（模擬正 2 = 指數日報酬 ×2 − 年 1%；換一次扣 0.4%） ===")
    print(hdr)
    line("一直抱指數", one)
    line("一直抱正 2", one * 2)
    lev = {}
    for X in (25, 30, 35, 40):
        for N in (20, 60, 120, 250):
            pos = 1 + hold_after(v >= X, N).astype(int)
            lev[(X, N)] = (line(f"VIX ≥{X} 換正 2、抱 {N} 天", pos), pos)
    for lab, mk in (("回落 25% 那天換正 2、抱 250 天", back1), ("台股跌 ≥20% 換正 2、抱 250 天", dd <= -0.20),
                    ("VIX≥30 且跌≥20% 換正 2、抱 250 天", both), ("VIX <20 才用正 2", v < 20)):
        line(lab, 1 + hold_after(mk, 250 if "250" in lab else 1).astype(int))
    bx = max(lev, key=lambda q: lev[q][0][0][2])
    print(f"  發現期夏普最高：VIX ≥{bx[0]} 抱 {bx[1]} 天（{lev[bx][0][0][2]:.2f}，一直抱指數 {stats(sim(one, 0, i_split)[0], i_split / 252)[3]:.2f}）"
          f" → 驗證期 年化 {lev[bx][0][1][0] * 100:+.1f}%、回落 {lev[bx][0][1][1] * 100:.0f}%、夏普 {lev[bx][0][1][2]:.2f}")
    # 同樣的平均槓桿、但不擇時（每天固定比例）當對照：多賺的是擇時還是只是多了槓桿
    print("\n  對照：同樣的平均槓桿但不擇時（固定比例、每天再平衡，不扣換手）")
    for q in dict.fromkeys(((30, 120), (30, 250), (40, 250), bx)):
        pos = lev[q][1]
        out = f"  VIX ≥{q[0]} 抱 {q[1]} 天"
        for nm, lo, hi in SEG:
            L = pos[lo:hi].mean()
            r = np.concatenate([[0], C[lo + 1:hi] / C[lo:hi - 1] - 1])
            rc = L * r - (L - 1) * DRAG
            _, cg, md, sh = stats(rc, (hi - lo) / 252)
            rr, _ = sim(pos, lo, hi)
            _, cg2, md2, sh2 = stats(rr, (hi - lo) / 252)
            out += f" │ 均槓桿 {L:.2f}：固定 {cg * 100:+.1f}%／{md * 100:.0f}%／{sh:.2f} 對 擇時 {cg2 * 100:+.1f}%／{md2 * 100:.0f}%／{sh2:.2f}"
        print(out)

    # 真的 ETF：0050 ＋ 00631L（2014-10 起）
    d1 = {r[0]: r for r in e1}
    d2 = {r[0]: r for r in e2}
    common = [x for x in d if x in d1 and x in d2]
    ci = np.array([d.index(x) for x in common])
    nn = len(common)

    def segs(dm):
        a = np.array([dm[x][5] / dm[x][4] for x in common])
        oo = np.array([dm[x][1] for x in common]) * a
        cc = np.array([dm[x][5] for x in common])
        ovn = np.zeros(nn)
        ovn[1:] = oo[1:] / cc[:-1] - 1
        return ovn, cc / oo - 1
    ov1, id1 = segs(d1)
    ov2, id2 = segs(d2)
    fix = np.abs(ov2 - 2 * ov1) > 0.08                  # Yahoo 沒還原的分割：那一晚改用 0050 ×2
    ov2[fix] = 2 * ov1[fix]
    OVe, IDe = np.vstack([np.zeros(nn), ov1, ov2]), np.vstack([np.zeros(nn), id1, id2])
    ve = v[ci]
    print(f"\n  真的 ETF：0050 與 00631L（還原息），{common[0]} ~ {common[-1]}，{nn} 天；修掉 {int(fix.sum())} 個沒還原的分割日")
    print(f"  {'':<28} │ 在場／年化／回落／夏普／換手")
    idx_e = np.arange(nn)

    def sim_e(pos):
        prev = np.concatenate([[pos[0]], pos[:-1]])
        r = (1 + OVe[prev, idx_e]) * (1 + IDe[pos, idx_e]) - 1
        r[0] = IDe[pos[0], 0]
        sw = pos != prev
        r = r - sw * 0.002 * np.where((pos > 0) & (prev > 0), 2, 1)
        _, cg, md, sh = stats(r, nn / 252)
        return f"{np.mean(pos > 1) * 100:>3.0f}% 正2 {cg * 100:>+6.1f}% {md * 100:>5.0f}% {sh:>5.2f} {int(sw.sum()):>4}"

    def hold_e(mask, N):
        cs = np.concatenate([[0], np.cumsum(mask)])
        return (cs[idx_e + 1] - cs[np.maximum(0, idx_e - N + 1)]) > 0
    print(f"  {'一直抱 0050':<28} │ {sim_e(np.ones(nn, int))}")
    print(f"  {'一直抱 00631L':<28} │ {sim_e(np.ones(nn, int) * 2)}")
    for X in (25, 30, 35, 40):
        for N in (20, 60, 120, 250):
            print(f"  {f'VIX ≥{X} 換 00631L、抱 {N} 天':<28} │ {sim_e(1 + hold_e(ve >= X, N).astype(int))}")
    for X in (30, 40):
        for N in (120, 250):
            print(f"  {f'VIX ≥{X} 才買 0050、抱 {N} 天':<28} │ {sim_e(hold_e(ve >= X, N).astype(int))}")


if __name__ == "__main__":
    main()
