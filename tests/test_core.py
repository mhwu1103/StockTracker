"""守住「算錯了，畫面上也看不出來」的那幾個地方。

不讀 docs/data（每天都在變、兩年前的會被修剪），全部用寫死的小序列；
期望值用另一種寫法獨立算一次，或是手算得出來的固定答案。

    python -m pytest tests -q
"""

from __future__ import annotations

import json
import sys
from collections import deque
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import build_history as bh          # noqa: E402
import build_rule                   # noqa: E402
import fetch_broker as fb           # noqa: E402
import notify_telegram as nt        # noqa: E402
import structure                    # noqa: E402
import twse                         # noqa: E402


def closes_series(n=120):
    """有漲有跌、不會剛好平盤的固定序列。"""
    out, p = [], 100.0
    for i in range(n):
        p *= 1 + (0.013 if i % 3 else -0.021) + (0.004 if i % 7 == 0 else 0)
        out.append(round(p, 2))
    return out


# --------------------------------------------------------------------------- #
# 技術指標：build_history.MaTracker 對獨立寫的公式
# --------------------------------------------------------------------------- #
def ref_macd(cs):
    """直接照定義遞推：EMA 起點是第一天的收盤，DEA 從 0 起。"""
    a12, a26, a9 = 2 / 13, 2 / 27, 2 / 10
    f = s = cs[0]
    dea = 0.0
    for c in cs[1:]:
        f += a12 * (c - f)
        s += a26 * (c - s)
        dea += a9 * ((f - s) - dea)
    return f, s, dea


def ref_rsi_avgs(cs):
    """Wilder：前 14 天簡單平均起頭，之後 13/14 平滑。漲跌用百分比。"""
    ups = [max((b / a - 1) * 100, 0) for a, b in zip(cs, cs[1:])]
    dns = [max(-(b / a - 1) * 100, 0) for a, b in zip(cs, cs[1:])]
    u = d = 0.0
    for k, (x, y) in enumerate(zip(ups, dns), start=1):
        if k <= 14:
            u, d = u + x / 14, d + y / 14
        else:
            u, d = (u * 13 + x) / 14, (d * 13 + y) / 14
    return u, d


def run_tracker(cs, factors=None):
    t = bh.MaTracker()
    out = None
    for i, c in enumerate(cs):
        out = t.feed({"X": c}, {"X": factors[i]} if factors and i in factors else None)["X"]
    return out


def test_macd_matches_definition():
    cs = closes_series()
    got = run_tracker(cs)["macd"]
    f, s, dea = ref_macd(cs)
    assert got[:3] == [round(f, 3), round(s, 3), round(dea, 3)]
    assert got[3] == (1 if (f - s) > dea else -1) * abs(got[3])


def test_rsi_matches_wilder():
    cs = closes_series()
    got = run_tracker(cs)["rsi"]
    u, d = ref_rsi_avgs(cs)
    assert got[0] == pytest.approx(round(u, 4))
    assert got[1] == pytest.approx(round(d, 4))


def test_macd_needs_warmup():
    assert "macd" not in run_tracker(closes_series(bh.MACD_WARMUP - 1))
    assert "macd" in run_tracker(closes_series(bh.MACD_WARMUP))


def test_rsi_ignores_ex_dividend_gap():
    """除息那天的跳空不能算成一根大跌：還原後漲跌是 0，平均跌幅不變。"""
    cs = closes_series(80)
    base = run_tracker(cs + [cs[-1]])["rsi"]
    ex = run_tracker(cs + [cs[-1] * 0.95], {80: 0.95})["rsi"]
    assert ex[:2] == base[:2]


def test_moving_averages():
    cs = [float(x) for x in range(1, 61)]
    got = run_tracker(cs)
    assert got["mav"] == [58.0, 55.5, 50.5, 30.5]        # 5／10／20／60 日的平均
    assert all(v > 0 for v in got["ma"][:3])            # 一路上漲，站在線上


# --------------------------------------------------------------------------- #
# 連續進榜：從定案的檔接續，跟整段重算的答案一樣
# --------------------------------------------------------------------------- #
def day(codes):
    return {"stocks": [{"code": c, "rank": i + 1} for i, c in enumerate(codes)]}


def test_streak_seed_equals_full_run():
    days = [day(["A", "B"]), day(["A", "C"]), day(["A", "B"]), day(["A", "B"])]
    dates = ["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08"]
    full = {}
    for i, (p, d) in enumerate(zip(days, dates)):
        bh.update_streaks(p, i, d, full)

    # 前兩天當成定案（檔案裡已經存著 streak），後兩天接著算
    fresh = [day(["A", "B"]), day(["A", "C"]), day(["A", "B"]), day(["A", "B"])]
    tmp = {}
    for i in range(2):
        bh.update_streaks(fresh[i], i, dates[i], tmp)
    seeded = {}
    for i in range(2):
        assert bh.is_stamped(fresh[i])
        bh.seed_streaks(fresh[i], i, seeded)
    for i in range(2, 4):
        bh.update_streaks(fresh[i], i, dates[i], seeded)
    assert [(s["code"], s["streak"], s["since"]) for s in fresh[3]["stocks"]] == \
           [(s["code"], s["streak"], s["since"]) for s in days[3]["stocks"]]
    assert fresh[3]["stocks"][0]["streak"] == 4          # A 四天都在
    assert fresh[3]["stocks"][1]["since"] == "2026-01-07"  # B 中間斷過一天


def test_unstamped_day_is_not_frozen():
    assert not bh.is_stamped(day(["A", "B"]))


# --------------------------------------------------------------------------- #
# 還原除權息：出場線與結構不能被除息的跳空誤觸發
# --------------------------------------------------------------------------- #
def rising_days(n=30, ex_at=None, factor=0.9):
    """一路小漲的序列；ex_at 那天除息，股價照因子往下跳再小漲一點。"""
    out, p = [], 100.0
    for i in range(n):
        p *= 1.01
        if i == ex_at:
            p *= factor
        out.append((f"2026-01-{i + 1:02d}", {"X": round(p, 2)}))
    return out


def test_rule_ma_is_adjusted_for_ex_dividend():
    days = rising_days(30, ex_at=29)
    ex_date = days[29][0]
    raw = build_rule.track(days, set())["X"]
    adj = build_rule.track(days, set(), {ex_date: {"X": 0.9}})["X"]
    close, _, ma_raw, _ = raw
    _, prev_adj, ma_adj, _ = adj
    assert close < ma_raw[20]                 # 不還原：除息當天看起來跌破月線
    assert close > ma_adj[20]                 # 還原後：其實還站在上面
    assert close / prev_adj - 1 == pytest.approx(0.01, abs=1e-3)   # 漲跌對參考價


def test_rule_handles_unlisted_split():
    """分割不在除權息表裡：單日 −75% 當成事件整段換算，不是暴跌。"""
    days = rising_days(30)
    d, c = days[-1]
    days[-1] = (d, {"X": round(c["X"] / 4, 2)})
    close, prev, ma, _ = build_rule.track(days, set())["X"]
    assert close > ma[20]
    assert abs(close / prev - 1) < 0.02


def test_structure_rescale_scales_every_price():
    t = structure.StructureTracker()
    state = t._new_state()
    state["prev"] = 100.0
    state["bars"].extend([(102, 98, 100), (104, 99, 103)])
    ks = state["k"][structure.PIVOT_KS[0]]
    ks["highs"].append((1, 104.0))
    ks["lows"].append((0, 98.0))
    ks["ref"], ks["ext"] = 104.0, 106.0
    t._rescale(state, 0.5)
    assert state["prev"] == 50.0
    assert list(state["bars"]) == [(51, 49, 50), (52, 49.5, 51.5)]
    assert list(ks["highs"]) == [(1, 52.0)] and list(ks["lows"]) == [(0, 49.0)]
    assert (ks["ref"], ks["ext"]) == (52.0, 53.0)
    assert isinstance(state["bars"], deque) and state["bars"].maxlen == structure.WINDOW


# --------------------------------------------------------------------------- #
# 寫檔前的內容檢查
# --------------------------------------------------------------------------- #
@pytest.fixture
def close_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(twse, "CLOSE_DIR", tmp_path / "close")
    monkeypatch.setattr(twse, "DATA_DIR", tmp_path)
    (tmp_path / "close" / "twse").mkdir(parents=True)

    def write(date_iso, closes):
        (tmp_path / "close" / "twse" / f"{date_iso}.json").write_text(
            json.dumps({"date": date_iso, "c": closes}), encoding="utf-8")
    return write


def market(n=400, shift=0.0):
    return {f"{1000 + i}": round(50 + i * 0.1 + shift * (1 if i % 2 else -1), 2) for i in range(n)}


def test_sanity_passes_normal_day(close_dir):
    close_dir("2026-01-05", market())
    hard, soft = twse.sanity_check("2026-01-06", "twse", market(shift=0.3))
    assert hard == [] and soft == []


def test_sanity_blocks_yesterday_relabelled(close_dir):
    close_dir("2026-01-05", market())
    hard, _ = twse.sanity_check("2026-01-06", "twse", market())
    assert any("一模一樣" in h for h in hard)


def test_sanity_blocks_partial_response(close_dir):
    close_dir("2026-01-05", market())
    hard, _ = twse.sanity_check("2026-01-06", "twse", market(n=200, shift=0.3))
    assert any("只回了一部分" in h for h in hard)


def test_sanity_lists_big_moves_without_blocking(close_dir):
    close_dir("2026-01-05", market())
    today = market(shift=0.3)
    today["1000"] = round(today["1000"] * 1.3, 2)
    hard, soft = twse.sanity_check("2026-01-06", "twse", today)
    assert hard == [] and "1000" in soft[0]


def test_sanity_skips_without_previous_day(close_dir):
    assert twse.sanity_check("2026-01-06", "twse", market()) == ([], [])


# --------------------------------------------------------------------------- #
# 推播的「下一個交易日」：跟 docs/today.js 的 nextTradeDay 同一套
# --------------------------------------------------------------------------- #
def test_next_trade_day_prefers_disposal_schedule():
    disposal = {"asof": "2026-12-18", "today": [{"from": "2026-12-21"}]}
    assert nt.next_trade_day("2026-12-18", disposal, {}) == ("2026-12-21", True)


def test_next_trade_day_skips_weekend_but_is_unsure():
    assert nt.next_trade_day("2026-12-18", None, {}) == ("2026-12-21", False)
    assert nt.next_trade_day("2026-12-16", None, {}) == ("2026-12-17", False)


# --------------------------------------------------------------------------- #
# 實盤帳本：只增不改，重算對不上時要講出來
# --------------------------------------------------------------------------- #
def test_strategy_ledger_appends_and_flags_drift(tmp_path, monkeypatch):
    import build_strategy as bs
    monkeypatch.setattr(bs, "LEDGER", str(tmp_path / "ledger.json"))
    t1 = {"c": "2330", "n": "台積電", "ind": "半導體業", "sd": "2026-11-02", "ed": "2026-11-03",
          "xd": "2026-12-01", "r": 5.0}
    live = {"from": "2026-11-02", "started": True, "trades": [t1],
            "curve": {"dates": ["2026-11-03", "2026-11-04"], "eq": [1.0, 1.01], "bench": [1.0, 1.0]}}
    assert bs.update_ledger({"a": live}) == []

    # 第二天：原始檔被修剪、少了第一天；新出場一筆；舊的那筆照樣算得出來
    t2 = {**t1, "c": "2454", "ed": "2026-11-04", "xd": "2026-12-02", "r": -2.0}
    live2 = {**live, "trades": [t2, t1],
             "curve": {"dates": ["2026-11-04", "2026-11-05"], "eq": [1.01, 1.02], "bench": [1.0, 1.01]}}
    assert bs.update_ledger({"a": live2}) == []
    acc = json.loads((tmp_path / "ledger.json").read_text(encoding="utf-8"))["accounts"]["a"]
    assert [t["c"] for t in acc["trades"]] == ["2330", "2454"]
    assert acc["d"] == ["2026-11-03", "2026-11-04", "2026-11-05"]      # 被修剪的第一天還在

    # 重算出來的舊交易不一樣：帳本不改，回報對不上
    live3 = {**live2, "trades": [t2, {**t1, "r": 4.0}]}
    drift = bs.update_ledger({"a": live3})
    assert len(drift) == 1 and "2330" in drift[0]
    acc = json.loads((tmp_path / "ledger.json").read_text(encoding="utf-8"))["accounts"]["a"]
    assert acc["trades"][0]["r"] == 5.0


# --------------------------------------------------------------------------- #
# 券商分點：兩個網站的明細格式與「成交量對得上才算同一天」
# --------------------------------------------------------------------------- #
def test_broker_parse_twse_兩欄並排():
    text = ('券商買賣股票成交價量資訊\r\n股票代碼,="2330"\r\n'
            '序號,券商,價格,買進股數,賣出股數,,序號,券商,價格,買進股數,賣出股數\r\n'
            '"1","1020合\u3000\u3000庫","100.00","2,000","0",,"2","1020合\u3000\u3000庫","101.00","1000","3000" \n'
            '"3","9A00永豐金","100.50","0","500",,,,,, \n')
    date_iso, rows = fb.parse_twse(text)
    assert date_iso is None                     # 證交所的明細不寫日期
    assert rows == [("1020", "合庫", 100.0, 2000.0, 0.0), ("1020", "合庫", 101.0, 1000.0, 3000.0),
                    ("9A00", "永豐金", 100.5, 0.0, 500.0)]
    agg, names = fb.aggregate(rows)
    assert agg["1020"] == [3000, 3000, 2000 * 100 + 1000 * 101, 3000 * 101]
    assert names == {"1020": "合庫", "9A00": "永豐金"}
    assert fb.volume_matches(rows, 3.5)          # 買進加總 3,500 股＝3.5 張
    assert not fb.volume_matches(rows, 40)


def test_broker_parse_tpex_民國日期():
    d = {"tables": [{"data": [["115年12月18日", "3105 穩懋", "1", "1", "1", "1", "1", "1", "1", "1"]]},
                    {"data": [[1, "1020 合庫", "574", "1,100", "0"], [2, "1021 合庫台中", "578", "0", "1100"]]}]}
    date_iso, rows = fb.parse_tpex(d)
    assert date_iso == "2026-12-18"
    assert rows == [("1020", "合庫", 574.0, 1100.0, 0.0), ("1021", "合庫台中", 578.0, 0.0, 1100.0)]
    assert fb.parse_tpex({"tables": []}) == (None, [])


# --------------------------------------------------------------------------- #
# 策略模擬器「接著算」：從中間某天的狀態接著跑，要跟整段跑一模一樣（實盤帳第二步的地基）
# --------------------------------------------------------------------------- #
class _FakeData:
    """simulate 用得到的那幾個欄位：T 天 × N 檔的還原開收盤、0050、20 日漲幅"""

    def __init__(self, T=120, N=12, seed=3):
        import numpy as np
        rng = np.random.default_rng(seed)
        self.T = T
        px = 100 * np.exp(np.cumsum(rng.normal(0, 0.02, (T, N)), 0))
        self.ACf = px
        self.AOf = px * np.exp(rng.normal(0, 0.005, (T, N)))
        self.AO = self.AOf.copy()
        self.LIMIT_OPEN = np.zeros((T, N), bool)
        self.ret20 = rng.normal(0, 0.1, (T, N))
        self.b_close = 50 * np.exp(np.cumsum(rng.normal(0, 0.01, T)))
        self.b_open = self.b_close * np.exp(rng.normal(0, 0.003, T))


def test_simulate_resume_matches_full_run():
    import numpy as np
    import strategy as S
    D = _FakeData()
    rng = np.random.default_rng(7)
    sig = rng.random((D.T, 12)) < 0.15
    regime = rng.random(D.T) < 0.8                       # 偶爾空頭：閒錢轉現金、不買新股
    opts = {"K": 4, "hold": 7, "regime": regime, "K_bear": 0, "bear_idle": "cash"}
    full = S.simulate(D, sig, 30, snap_at=70, **opts)
    assert full["snap"] and full["snap"]["pos"]           # 存狀態那天手上有股票，才測得到持股接續
    res = S.simulate(D, sig, 71, init=full["snap"], **opts)
    assert np.allclose(res["eq"][71:], full["eq"][71:], rtol=0, atol=1e-12)
    assert np.allclose(res["bench"][71:], full["bench"][71:], rtol=0, atol=1e-12)
    after = [t for t in full["trades"] if t["x"] > 70]
    assert [(t["k"], t["e"], t["x"], round(t["r"], 12)) for t in res["trades"]] == \
           [(t["k"], t["e"], t["x"], round(t["r"], 12)) for t in after]
    assert [(p["k"], p["e"], p["x"]) for p in res["open"]] == [(p["k"], p["e"], p["x"]) for p in full["open"]]

