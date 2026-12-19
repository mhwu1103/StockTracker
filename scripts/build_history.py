"""由 docs/data/daily/{twse,tpex}/*.json 重建三種範圍的索引與歷史序列。

範圍（scope）：
    twse  上市      抓取端直接產生
    tpex  上櫃      抓取端直接產生
    all   全部      在這裡由上市＋上櫃合併算出來

合併後的名次一定算得準：某檔若排得進合併後的前 300 名，它在自己市場裡的名次
必然也在前 300 名內，所以只用兩邊各自的前 300 名就足以還原正確的合併排行。

產出（全部是純衍生檔，隨時可重算）：
    docs/data/daily/all/YYYY-MM-DD.json    合併後的排行
    daily/{scope}/*.json 裡的 streak／vh／ma／mav／macd／rsi 欄位（就地補寫）
    docs/data/index.json                   交易日清單 + 三種範圍的每日成交值
    docs/data/history/{scope}/YYYY.json     該範圍「個股 -> 每日 (名次, 成交值)」轉置表
    docs/data/kline/{market}/{code}/YYYY-MM.json
                                            個股日 K 線（開高低收），由 close/ 轉置。
                                            全市場（close/ 裡有的代號都出），沒進過前 300 名的
                                            個股頁也要畫得出 K 線

舊日子不重寫（2026-12 起）：
    網站只留兩年，prune_data.py 每天刪掉最舊的一天。以前這支每次都從現存的第一天重算，
    連續進榜天數、首次進榜日、MACD／RSI 都跟著「新的第一天」變，每天把兩年內一千多個
    daily 檔全部改寫一遍（git 一天上百 MB），而且從視窗開始前就在榜上的股票，天數被截在
    視窗起點、是錯的。現在：
      - 最近 FREEZE_RECENT 個交易日照常重算（容納補抓與修正）；
      - 更早、而且已經蓋過章（有 streak 欄位）的日子視為定案：不寫檔，連續進榜天數從
        檔案裡存的值接著往下算，所以天數不再被截在視窗起點；
      - index.json 的 streakFrom 記著「連續天數從哪一天開始算得到」。起算日不晚於它的，
        實際天數可能更長，前端標成「+」。
    要整段重算（改了欄位格式、回補了很舊的日子）就加 --rebuild-all。

用法：
    python scripts/build_history.py
    python scripts/build_history.py --rebuild-all
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import defaultdict, deque
from datetime import datetime

import twse

# 合併排行時要保留的欄位；名次、連續進榜天數與成交量新高天數都會重算，
# 不能沿用來源市場的
RECORD_FIELDS = ("code", "name", "value", "volume", "close", "changePct")

# 成交量新高：今天的量是往前幾個交易日裡的最大值（含今天）。
# 超過這個天數就不再往前算——對「爆量」而言已經沒有分辨力，也省下檔案體積。
VOL_HIGH_MAX = 250

# 均線：要算哪幾條，順序即 daily 檔裡 ma／mav 陣列的順序，須與前端的 MA_WINDOWS 一致
MA_WINDOWS = (5, 10, 20, 60)

# 連續站上／跌破的天數最多算到這裡，超過就顯示成 60+
MA_STREAK_MAX = 60

# MACD：標準參數（快線 12、慢線 26、訊號線 9）
MACD_FAST, MACD_SLOW, MACD_SIGNAL = 12, 26, 9

# EMA 沒有真正的起點，是從第一天的收盤價一路遞推出來的，跑不夠久就還帶著起點的味道。
# 連續收盤價少於這麼多天就不出 MACD——26 日 EMA 的起點誤差到這裡只剩約 1%。
MACD_WARMUP = 60

# RSI：Wilder 14 日。漲跌用還原除權息的百分比（scripts/gooaye.py 的 rsi()，回測用的就是那個），
# 不然除息當天的跳空會被當成一根大跌，高殖利率股每年都會假性跌破 30 一次。
# 平滑係數是 1/14，比 MACD 的 EMA 慢，同樣跑滿 60 天才出數字（起點的影響剩 3% 左右）。
RSI_N = 14
RSI_WARMUP = 60
RSI_LEVELS = (70, 50, 30)       # 前端看這三條線的穿越，順序與 rsi 欄位一致

# 收盤價往回只湊得到這麼多天就斷了（新上市、長期停牌、資料起點）時，
# 天數小於這個數字的一律當成資料不足。
# 「站上 3 天」與「有資料的那 3 天都站上」是兩件事，後者可能昨天就站上了，
# 報成「剛站上」是假訊號。前端最多回看 10 日，斷在 10 天以外不影響判讀。
MA_TRUST_DAYS = 11

# 最近幾個交易日的 daily 檔每次都重算重寫；更早的、已經蓋過章的視為定案不再動
FREEZE_RECENT = 5


def load_day(date_iso: str, scope: str):
    path = twse.daily_path(date_iso, scope)
    if not path.exists():
        return None
    return json.loads(path.read_text(encoding="utf-8"))


def merge_day(date_iso: str, twse_day: dict, tpex_day: dict) -> dict:
    records = []
    for day, market in ((twse_day, "twse"), (tpex_day, "tpex")):
        for stock in day["stocks"]:
            rec = {k: stock[k] for k in RECORD_FIELDS}
            # 開盤價是後來才加的欄位，加欄位之前抓的日子沒有；沒有就不寫，
            # 前端看 open 在不在來決定要不要顯示「收紅」條件。
            if stock.get("open") is not None:
                rec["open"] = stock["open"]
            rec["m"] = market          # 前端在「全部」範圍要標出上市／上櫃
            records.append(rec)

    payload = twse.build_payload(date_iso, "MERGED", records)
    # build_payload 只看得到兩邊的前 300 名，全市場的檔數與成交值要用原始數字相加
    payload["marketCount"] = twse_day["marketCount"] + tpex_day["marketCount"]
    payload["marketValue"] = twse_day["marketValue"] + tpex_day["marketValue"]
    return payload


def is_stamped(payload) -> bool:
    """這一天已經被這支蓋過章：前 200 名都有 streak。抓取端剛寫的檔沒有這個欄位。"""
    top = [s for s in payload["stocks"] if s["rank"] <= twse.STREAK_RANK]
    return bool(top) and all("streak" in s for s in top)


def seed_streaks(payload, day_index, streaks) -> None:
    """定案的日子：不重算，照檔案裡存的 streak／since 接續下去。"""
    for stock in payload["stocks"]:
        if stock["rank"] <= twse.STREAK_RANK and stock.get("streak"):
            streaks[stock["code"]] = (stock["streak"], stock["since"], day_index)


def update_streaks(payload, day_index, date_iso, streaks) -> bool:
    """替當日前 200 名補上 streak／since 欄位，回傳檔案內容是否有變動。"""
    changed = False
    for stock in payload["stocks"]:
        if stock["rank"] <= twse.STREAK_RANK:
            prev = streaks.get(stock["code"])
            if prev and prev[2] == day_index - 1:      # 前一個交易日也在榜上
                count, since = prev[0] + 1, prev[1]
            else:
                count, since = 1, date_iso
            streaks[stock["code"]] = (count, since, day_index)
            fresh = {"streak": count, "since": since}
        else:
            fresh = {}

        if stock.get("streak") != fresh.get("streak") or stock.get("since") != fresh.get("since"):
            changed = True
            stock.pop("streak", None)
            stock.pop("since", None)
            stock.update(fresh)
    return changed


def stamp_vol_high(payload, stacks, seq) -> bool:
    """替當日每一檔補上 `vh`：今天的成交量是往前幾個交易日裡的最大值（含今天）。

    用單調遞減堆疊攤提成 O(1)：把量比今天小的日子都彈掉，剩下的堆頂就是上一次
    「量不小於今天」的那天，兩者的距離就是這次新高的天數。平手不算新高，
    所以只彈掉嚴格比今天小的。

    只有當天成交值前 300 名的股票有資料，沒進榜的日子一律當成量比今天小。
    對突然爆量的股票這個假設是對的（它先前連成交值前 300 都排不上），
    但低價高量股會因此被高估——前端的爆量分頁有註明這一點。

    `vh` 為 1（連昨天都沒超過）的佔了一半以上，省略不寫，前端讀不到就當 1。
    """
    changed = False
    for stock in payload["stocks"]:
        stack = stacks.setdefault(stock["code"], [])
        volume = stock["volume"]
        while stack and stack[-1][1] < volume:
            stack.pop()
        window = seq - stack[-1][0] if stack else seq + 1
        stack.append((seq, volume))

        fresh = min(window, VOL_HIGH_MAX)
        fresh = fresh if fresh >= 2 else None
        if stock.get("vh") != fresh:
            changed = True
            stock.pop("vh", None)
            if fresh:
                stock["vh"] = fresh
    return changed


def run_days(run, side, emitted):
    """更新「連續在同一側幾天」：回傳新的 (側, 天數, 是否被資料截斷)。

    run 為 None 代表昨天算不出來——那今天是「有資料以來的第一天」，不是剛穿越，
    所以標成截斷；真的換邊才從 1 重新起算。
    """
    if run is None or not emitted:
        return (side, 1, True)
    if run[0] == side:
        return (side, min(run[1] + 1, MA_STREAK_MAX), run[2])
    return (side, 1, False)


def run_value(run):
    """截斷又還沒走滿 MA_TRUST_DAYS 天的一律當資料不足，不然報成「剛穿越」是假訊號。"""
    if run is None:
        return None
    return None if run[2] and run[1] < MA_TRUST_DAYS else run[0] * run[1]


class MaTracker:
    """單一市場的技術面狀態機：一天餵一次全市場收盤價，吐出當日的均線與 MACD。

    均線與 EMA 都只有在收盤價「連續」時才算得準，所以每一檔都盯著自己上一次出現在
    第幾個交易日；中間斷過（停牌、剛上市、資料起點）就整個重來，寧可算不出來也不硬算。
    """

    def __init__(self):
        self.seq = 0            # 這個市場已經走過幾個交易日
        self.codes = {}         # code -> {"seq", "closes", "runs"}

    def reset(self):
        """這一天沒有收盤價檔（回補還沒補到）：連續性就斷在這裡。"""
        self.codes.clear()

    def feed(self, closes: dict, factors: dict | None = None) -> dict:
        """factors：今天除權息的股票 -> 參考價 ÷ 前收盤（exright/），只有 RSI 用得到。"""
        self.seq += 1
        factors = factors or {}
        out = {}
        for code, close in closes.items():
            state = self.codes.get(code)
            if state is None or state["seq"] != self.seq - 1:
                state = {"seq": 0,
                         "closes": deque(maxlen=max(MA_WINDOWS)),
                         "runs": [None] * len(MA_WINDOWS),
                         "days": 0,          # 連續有收盤價的天數，EMA 夠不夠熟看它
                         "ema": None,        # (快線 EMA, 慢線 EMA, 訊號線 DEA)
                         "cross": None,      # MACD 柱在同一側連續幾天
                         "prev": None,       # 前一天收盤，RSI 算漲跌用
                         "rsi": None,        # (平均漲幅, 平均跌幅, 已經走了幾天)
                         "rsiRuns": [None] * len(RSI_LEVELS)}
                self.codes[code] = state
            state["seq"] = self.seq
            state["closes"].append(close)
            out[code] = self._step(state, close, factors.get(code, 1.0))
        return out

    def _step(self, state, close, factor) -> dict:
        return {**self._moving_averages(state, close), **self._macd(state, close),
                **self._rsi(state, close, factor)}

    def _rsi(self, state, close, factor) -> dict:
        """存的是 [平均漲幅%, 平均跌幅%, 70 線、50 線、30 線各自在同一側幾天]。

        存平均漲跌幅而不是 RSI 本身：前端有了這兩個數才解得出「明天收在多少會穿過 70」。
        穿越天數與 ma 同一套約定：正＝在線上第幾天（1 是今天剛上穿），負＝在線下，null＝資料不足。
        RSI 剛好等於門檻算在線下那一側。
        """
        prev, state["prev"] = state["prev"], close
        if prev is None:
            return {}
        ratio = close / (prev * factor)
        # 漲跌停是 ±10%，超過 ±20% 的是分割、減資這類 exright/ 沒寫到的事件，跟 gooaye.Prices 一樣當成沒漲跌
        ch = (ratio - 1) * 100 if 0.8 < ratio < 1.25 else 0.0
        up, dn = max(ch, 0.0), max(-ch, 0.0)
        u, d, k = state["rsi"] or (0.0, 0.0, 0)
        k += 1
        if k <= RSI_N:                    # 前 14 天用簡單平均起頭
            u, d = u + up / RSI_N, d + dn / RSI_N
        else:
            u, d = (u * (RSI_N - 1) + up) / RSI_N, (d * (RSI_N - 1) + dn) / RSI_N
        state["rsi"] = (u, d, k)
        if k < RSI_WARMUP:
            state["rsiRuns"] = [None] * len(RSI_LEVELS)
            return {}
        value = 100.0 if d == 0 else 100 - 100 / (1 + u / d)
        runs = []
        for i, level in enumerate(RSI_LEVELS):
            run = state["rsiRuns"][i]
            run = run_days(run, 1 if value > level else -1, run is not None)
            state["rsiRuns"][i] = run
            runs.append(run_value(run))
        return {"rsi": [round(u, 4), round(d, 4), *runs]}

    def _macd(self, state, close) -> dict:
        """DIF＝快線 EMA − 慢線 EMA，DEA＝DIF 的 EMA，柱＝DIF − DEA。

        存的是三條 EMA 而不是 DIF／DEA／柱：前端有了 EMA 才推得出「明天收在多少
        就會交叉」——那是解出來的價位，不是預測。
        """
        state["days"] += 1
        fast, slow, sig = (2 / (n + 1) for n in (MACD_FAST, MACD_SLOW, MACD_SIGNAL))
        if state["ema"] is None:
            ema_fast = ema_slow = close      # 起點就是第一天的收盤價，靠時間把它稀釋掉
            dea = 0.0
        else:
            ema_fast, ema_slow, dea = state["ema"]
            ema_fast += fast * (close - ema_fast)
            ema_slow += slow * (close - ema_slow)
            dea += sig * ((ema_fast - ema_slow) - dea)
        state["ema"] = (ema_fast, ema_slow, dea)

        emitted = state["days"] >= MACD_WARMUP
        if not emitted:
            state["cross"] = None
            return {}
        side = 1 if (ema_fast - ema_slow) > dea else -1
        state["cross"] = run_days(state["cross"], side, state["cross"] is not None)
        return {"macd": [round(ema_fast, 3), round(ema_slow, 3), round(dea, 3),
                         run_value(state["cross"])]}

    def _moving_averages(self, state, close) -> dict:
        # 由近而遠累加一次，四條線一起算出來
        averages = [None] * len(MA_WINDOWS)
        total = 0.0
        wanted = {w: i for i, w in enumerate(MA_WINDOWS)}
        for days, price in enumerate(reversed(state["closes"]), start=1):
            total += price
            if days in wanted:
                averages[wanted[days]] = total / days

        status = []
        for i, average in enumerate(averages):
            run = state["runs"][i]
            if average is None:
                state["runs"][i] = None
                status.append(None)
                continue
            run = run_days(run, 1 if close > average else -1, run is not None)
            state["runs"][i] = run
            status.append(run_value(run))

        return {
            "ma": status,
            "mav": [None if a is None else round(a, 2) for a in averages],
        }


def load_exright() -> dict:
    """日期 -> {代號: 參考價 ÷ 前收盤}，exright/ 每年一個檔。"""
    out = defaultdict(dict)
    for path in sorted((twse.DATA_DIR / "exright").glob("*.json")):
        for code, events in json.loads(path.read_text(encoding="utf-8")).items():
            for date_iso, factor in events:
                out[date_iso][code] = factor
    return out


def load_prices(date_iso: str, market: str):
    """讀當日全市場四價與量，回傳 code -> [開, 高, 低, 收, 量(張)]；沒有這個檔就回 None。

    收盤價一定有（沒成交的個股在抓取端就被濾掉了），開高低則可能是 None——
    close/ 檔是加 K 線之前就存在的，那時候只存了收盤價一張表。
    """
    path = twse.close_path(date_iso, market)
    if not path.exists():
        return None
    raw = json.loads(path.read_text(encoding="utf-8"))
    opens, highs, lows, vols = (raw.get(k) or {} for k in ("o", "h", "l", "v"))
    return {code: [opens.get(code), highs.get(code), lows.get(code), close, vols.get(code)]
            for code, close in raw["c"].items()}


def write_klines(market: str, series: dict, codes: set) -> tuple:
    """把逐日的全市場四價轉置成「一檔一個月一個檔」的 K 線，回傳 (寫出檔數, 重寫檔數)。

    只出 `codes` 裡的個股。以前只出「曾進過前 300 名」的（個股頁原本只走得到那些），
    2026-12 起個股頁全市場都能開，改成全市場；多出約四百檔、二十 MB 左右。

    檔案格式 {"code","month","d":[日],"q":[[開,高,低,收,量]]}：日期只存「幾號」，
    量是張，close/ 檔還沒有量的日子是 null（2026-12 才加，讀的人照位置取，第五格可有可無）。
    月份已經在檔名與 month 欄位裡，不必每天再重複一次年月。
    """
    folder = twse.KLINE_DIR / market
    written = rewritten = 0
    wanted = {}                                  # code -> 該檔應該存在的月份檔名
    for code in sorted(codes):
        months = series.get(code)
        if not months:
            continue
        wanted[code] = {f"{month}.json" for month in months}
        for month, rows in sorted(months.items()):
            payload = {
                "code": code,
                "month": month,
                "d": [int(date_iso[8:]) for date_iso, _ in rows],
                "q": [[twse.trim(v) for v in price] for _, price in rows],
            }
            written += 1
            if twse.write_if_changed(twse.kline_path(code, month, market), payload):
                rewritten += 1

    # 個股改代號、月份被回補洗掉時留下的舊檔要清掉，不然前端會讀到對不上的資料
    if folder.exists():
        for code_dir in folder.iterdir():
            if not code_dir.is_dir():
                continue
            keep = wanted.get(code_dir.name)
            for stale in code_dir.glob("*.json"):
                if keep is None or stale.name not in keep:
                    stale.unlink()
            if keep is None:
                code_dir.rmdir()
    return written, rewritten


# 這三個欄位由 stamp_ma 就地補進 daily 檔，算不出來就整個拿掉，不留半截舊值
TECH_FIELDS = ("ma", "mav", "macd", "rsi")


def stamp_ma(payload, tech_today) -> bool:
    """替當日前 200 名補上均線與 MACD。

    `ma` 是四個帶正負號的整數，依序對應 5／10／20／60 日線：
    正數＝已站上幾個交易日（1 就是今天剛站上），負數＝已跌破幾天，null＝資料不足。
    收盤價等於均線時算跌破那一側。天數最多算到 60，前端顯示成 60+。
    `mav` 是同樣順序的四條均線價。

    `macd` 是 [快線 EMA, 慢線 EMA, DEA, 交叉天數]：前三個給前端推「明天收在多少
    就會交叉」，第四個與 `ma` 同一套約定（正＝黃金交叉後第幾天、負＝死亡交叉）。

    `rsi` 是 [平均漲幅%, 平均跌幅%, 70／50／30 三條線的穿越天數]，見 MaTracker._rsi。
    """
    changed = False
    for stock in payload["stocks"]:
        entry = tech_today.get(stock["code"]) if stock["rank"] <= twse.STREAK_RANK else None
        fresh = dict(entry) if entry else {}
        # 四條線全都算不出來就別留空陣列，省下每天 200 筆的 [null,null,null,null]
        if "ma" in fresh and all(v is None for v in fresh["ma"]):
            fresh.pop("ma")
            fresh.pop("mav", None)
        for key in TECH_FIELDS:
            if stock.get(key) != fresh.get(key):
                changed = True
            stock.pop(key, None)
        stock.update(fresh)
    return changed


def parse_args():
    ap = argparse.ArgumentParser(description="重建索引、歷史序列與 daily 檔的衍生欄位")
    ap.add_argument("--rebuild-all", action="store_true",
                    help="整段重算並重寫所有 daily 檔（連續天數改從現存的第一天算起）")
    return ap.parse_args()


def previous_streak_from():
    """上一次 index.json 記的 streakFrom；沒有就回 None。"""
    try:
        return json.loads(twse.INDEX_PATH.read_text(encoding="utf-8")).get("streakFrom")
    except (OSError, ValueError):
        return None


def main() -> int:
    args = parse_args()
    dates = sorted(set(twse.existing_dates("twse")) | set(twse.existing_dates("tpex")))
    if not dates:
        print("docs/data/daily/ 沒有任何資料，請先執行 fetch_daily.py 或 backfill.py")
        return 1

    # 以下每個 dict 的鍵都是 scope
    streaks = {s: {} for s in twse.SCOPES}
    ma_trackers = {m: MaTracker() for m in ("twse", "tpex")}   # 技術面與範圍無關，價就是價
    vol_stacks = {s: {} for s in twse.SCOPES}     # scope -> code -> 單調遞減的 (日序, 量)
    vol_seq = {s: 0 for s in twse.SCOPES}         # scope -> 這個範圍已經走過幾個交易日
    by_year = {s: defaultdict(lambda: {"dates": [], "stocks": {}}) for s in twse.SCOPES}
    series = {s: {"marketValues": [], "top200Values": [], "top10Values": []} for s in twse.SCOPES}
    missing = defaultdict(list)
    rewritten = defaultdict(int)
    # K 線：market -> code -> "YYYY-MM" -> [(日期, [開,高,低,收])]。全市場先照收，
    # 最後只寫出曾經進過榜的那些（前端唯一走得到個股頁的代號）。
    klines = {m: defaultdict(lambda: defaultdict(list)) for m in ("twse", "tpex")}
    kline_days = {m: [] for m in ("twse", "tpex")}   # 這個市場有四價的交易日
    board_codes = {m: set() for m in ("twse", "tpex")}
    # K 線全市場都出（個股頁沒進過榜的也開得了）。先記下每個市場出現過哪些代號，
    # 寫 K 線時才知道某一檔該歸到哪一邊。
    market_codes = {m: set() for m in ("twse", "tpex")}

    # 這一天之前（不含）的日子，蓋過章的就是定案
    cutoff = None if args.rebuild_all or len(dates) <= FREEZE_RECENT else dates[-FREEZE_RECENT]
    frozen_days = defaultdict(int)
    first_frozen = False          # 第一天是不是定案的：是的話連續天數接得到更早，streakFrom 沿用舊值

    exright = load_exright()
    for day_index, date_iso in enumerate(dates):
        # 均線、MACD 與 K 線吃的都是全市場四價（docs/data/close/），跟排行的前 300 名無關
        tech_today = {}
        for market, tracker in ma_trackers.items():
            prices = load_prices(date_iso, market)
            if prices is None:
                tracker.reset()
                continue
            tech_today.update(tracker.feed({c: p[3] for c, p in prices.items()}, exright.get(date_iso)))
            kline_days[market].append(date_iso)
            month = date_iso[:7]
            for code, price in prices.items():
                klines[market][code][month].append((date_iso, price))
            market_codes[market].update(prices)

        days = {scope: load_day(date_iso, scope) for scope in ("twse", "tpex")}
        both = days["twse"] and days["tpex"]
        old = cutoff is not None and date_iso < cutoff
        stored = load_day(date_iso, "all") if old and both else None
        if stored is not None and is_stamped(stored):
            days["all"] = stored          # 定案的合併檔直接用，不重合併（重合併會洗掉已存的天數）
        else:
            days["all"] = merge_day(date_iso, days["twse"], days["tpex"]) if both else None

        for scope in twse.SCOPES:
            payload = days[scope]
            if payload is None:
                # 這一天缺資料：三條序列都補 null，連續進榜天數也會自然中斷
                missing[scope].append(date_iso)
                for key in series[scope]:
                    series[scope][key].append(None)
                continue

            frozen = old and is_stamped(payload)
            if frozen:
                seed_streaks(payload, day_index, streaks[scope])
                frozen_days[scope] += 1
                if day_index == 0 and scope == "all":
                    first_frozen = True
                # 量的堆疊照樣要走，後面的日子才算得出新高天數；算出來的不寫回檔案
                stamp_vol_high(payload, vol_stacks[scope], vol_seq[scope])
                vol_seq[scope] += 1
            else:
                changed = update_streaks(payload, day_index, date_iso, streaks[scope])
                # 新高天數要以「這個範圍自己的交易日」計數，缺資料的日子不能算進去
                changed |= stamp_vol_high(payload, vol_stacks[scope], vol_seq[scope])
                vol_seq[scope] += 1
                changed |= stamp_ma(payload, tech_today)
                if scope == "all" or changed:
                    if twse.write_if_changed(twse.daily_path(date_iso, scope), payload):
                        rewritten[scope] += 1

            stocks = payload["stocks"]
            if scope in board_codes:
                board_codes[scope].update(stock["code"] for stock in stocks)
            series[scope]["marketValues"].append(round(payload["marketValue"] / 1e8, 2))
            series[scope]["top200Values"].append(
                round(sum(s["value"] for s in stocks if s["rank"] <= twse.STREAK_RANK) / 1e8, 2))
            series[scope]["top10Values"].append(
                round(sum(s["value"] for s in stocks if s["rank"] <= 10) / 1e8, 2))

            bucket = by_year[scope][date_iso[:4]]
            bucket["dates"].append(date_iso)
            year_index = len(bucket["dates"]) - 1
            for stock in stocks:
                entry = bucket["stocks"].get(stock["code"])
                if entry is None:
                    entry = {"name": stock["name"], "p": []}
                    bucket["stocks"][stock["code"]] = entry
                entry["name"] = stock["name"]      # 沿用最新名稱（公司可能改名）
                entry["p"].append([year_index, stock["rank"], round(stock["value"] / 1e8, 2)])

    for scope in twse.SCOPES:
        folder = twse.HISTORY_DIR / scope
        folder.mkdir(parents=True, exist_ok=True)
        for year, bucket in sorted(by_year[scope].items()):
            path = twse.history_path(year, scope)
            twse.write_if_changed(path, {"year": int(year), **bucket})
            print(f"  {scope}/{year}.json：{len(bucket['dates'])} 個交易日、"
                  f"{len(bucket['stocks'])} 檔曾進榜（{path.stat().st_size / 1024:,.0f} KB）")

        valid = {f"{year}.json" for year in by_year[scope]}
        for stale in folder.glob("*.json"):
            if stale.name not in valid:
                stale.unlink()
                print(f"  移除過期檔案 {scope}/{stale.name}")

    for market in ("twse", "tpex"):
        extra = market_codes[market] - board_codes[market]
        written, changed = write_klines(market, klines[market], market_codes[market])
        days = kline_days[market]
        span = f"{days[0]} ~ {days[-1]}" if days else "無"
        print(f"  kline/{market}/：{len(board_codes[market])} 檔曾進榜"
              f"＋{len(extra)} 檔沒進過榜、{written} 個月檔"
              f"（{span}，本次重寫 {changed} 個）")

    # 前端要知道 K 線涵蓋到哪，才不會為了畫不出來的日子去抓一堆不存在的月檔
    kline_range = {m: {"from": kline_days[m][0], "to": kline_days[m][-1]}
                   for m in ("twse", "tpex") if kline_days[m]}

    # 連續天數從哪一天算得到：第一天是定案的，就接得到上一次記的那天；否則是現存的第一天
    prev_from = previous_streak_from()
    streak_from = prev_from if first_frozen and prev_from and prev_from <= dates[0] else dates[0]

    twse.write_json(
        twse.INDEX_PATH,
        {
            "updated": datetime.now(twse.TAIPEI).isoformat(timespec="seconds"),
            "latest": dates[-1],
            "years": sorted({d[:4] for d in dates}, reverse=True),
            "dates": dates,
            "kline": kline_range,
            "streakFrom": streak_from,
            "scopes": {s: series[s] for s in twse.SCOPES},
        },
    )
    print(f"index.json：{len(dates)} 個交易日（{dates[0]} ~ {dates[-1]}）")

    if cutoff:
        print(f"{cutoff} 以前蓋過章的日子視為定案不重寫"
              f"（{'、'.join(f'{twse.SCOPE_NAMES[s]} {frozen_days[s]}' for s in twse.SCOPES)} 天）；"
              f"連續進榜天數從 {streak_from} 算起")
    for scope in twse.SCOPES:
        if rewritten[scope]:
            print(f"{twse.SCOPE_NAMES[scope]}：更新了 {rewritten[scope]} 個每日檔")
        gaps = missing[scope]
        if gaps:
            span = f"{gaps[0]} ~ {gaps[-1]}" if len(gaps) > 1 else gaps[0]
            print(f"! {twse.SCOPE_NAMES[scope]}：{len(gaps)} 個交易日沒有資料（{span}），"
                  f"這些天的連續進榜天數會從中斷處重新起算")
    return 0


if __name__ == "__main__":
    sys.exit(main())
