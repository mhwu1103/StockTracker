"""價值頁「便宜／相對便宜」拆成獲利在高峰與沒在高峰兩半，各自之後的表現（只印表，不寫檔）

    python scripts/backtest_value_cheap_peak.py

位階用 build_value 的 band()／level()，高峰倍數與報酬（還原含息）用 backtest_value_normalized 的同一套；
36 個月、發現期 ≤ 2024-06。每筆減全體普通股中位數。
"""
import statistics, sys
from collections import defaultdict
import build_value as bv
import backtest_value_normalized as nz

W, SPLIT, HS = 36, '2024-06', (1, 3, 6, 12)
table, months, factors = nz.load()
series = {c: [(m, (v[0] if v[0] and 0 < v[0] <= bv.PE_MAX else None)) for m, v in sorted(by.items())]
          for c, by in table.items()}
res = {h: defaultdict(list) for h in HS}
for i in range(W - 1, len(months)):
    t = months[i]; win = months[i - W + 1:i + 1]
    lab = {}
    for c, by in table.items():
        if t not in by:
            continue
        pe = by[t][0] if by[t][0] and 0 < by[t][0] <= bv.PE_MAX else None
        lv = bv.level(pe, bv.band([x for x in series[c] if x[0] <= t]))
        if lv not in ('cheap', 'below'):
            continue
        ratio = None
        if all(m in by for m in win):
            eps = [by[m][3] / by[m][0] if by[m][0] and by[m][0] > 0 else 0.0 for m in win]
            avg = statistics.mean(eps)
            if avg > 0:
                ratio = (by[t][3] / pe) / avg
        tag = 'na' if ratio is None else 'peak' if ratio > 2 else 'fall' if ratio < 0.5 else 'ok'
        lab[c] = (lv, tag)
    for h in HS:
        if i + h >= len(months):
            continue
        end, betw = months[i + h], months[i + 1:i + h + 1]
        rets = {c: r for c in table if (r := nz.ret(table, factors, c, t, end, betw)) is not None}
        if not rets:
            continue
        med = statistics.median(rets.values())
        for c, (lv, tag) in lab.items():
            if c not in rets:
                continue
            x = (t, rets[c] - med)
            res[h][lv].append(x)
            res[h][f'{lv}:{tag}'].append(x)
            if tag != 'peak':
                res[h][f'{lv}:nopeak'].append(x)
            if tag in ('ok', 'na'):
                res[h][f'{lv}:clean'].append(x)

def cell(xs):
    return f"{statistics.median(xs):+5.1f}/{sum(x > 0 for x in xs) / len(xs) * 100:3.0f}% n{len(xs)//1000 if len(xs)>=1000 else len(xs)}{'k' if len(xs)>=1000 else ''}" if xs else '—'
print(f"起點 {months[W-1]} ~，發現期 ≤ {SPLIT}；每筆減全體中位數：中位數超額/贏的比例（發現期 → 驗證期）")
names = {'cheap': '便宜（現行）', 'cheap:nopeak': '便宜，剔掉高峰', 'cheap:clean': '便宜，剔掉高峰與崩落', 'cheap:peak': '便宜裡的高峰股', 'cheap:fall': '便宜裡的崩落股', 'cheap:na': '便宜，未滿36月',
         'below': '相對便宜（現行）', 'below:nopeak': '相對便宜，剔掉高峰', 'below:clean': '相對便宜，剔掉高峰與崩落', 'below:peak': '相對便宜裡的高峰股', 'below:fall': '相對便宜裡的崩落股'}
for k, nm in names.items():
    row = []
    for h in HS:
        d = [x for t, x in res[h][k] if t <= SPLIT]; v = [x for t, x in res[h][k] if t > SPLIT]
        row.append(f"{h:2}月 {cell(d)} → {cell(v)}")
    print(f"  {nm:<14} " + " | ".join(row))
