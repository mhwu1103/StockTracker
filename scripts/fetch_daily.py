"""抓取當日上市與上櫃收盤行情，計算成交值排行並寫入 docs/data/daily/。

同時把全市場的四價（開高低收）寫進 docs/data/close/，均線分頁與個股 K 線要靠它。

「全部」的排行不在這裡產生，而是由 build_history.py 合併兩個市場算出來，
因為合併後的名次與連續進榜天數都得回頭看歷史才算得準。

## 上櫃為什麼不用那支 openapi

`tpex_mainboard_quotes` 一次請求就給當日全部上櫃，看起來正是為這件事準備的，
但它**只有整股**：成交股數永遠是 1,000 的倍數，盤中零股完全不在裡面，
全市場合計少 5%（實測 2026-09-02 少 123 億）。排行本身就是比成交值，
少 5% 不是可以忽略的誤差，所以這裡走跟歷史回補同一支 `dailyQuotes`。

代價是那支要指定日期、回應大得多（一萬多列、約 1.4 MB），而且收盤後要等久一點
才出得來。真的還沒出來就是抓不到，隔天排程的 `backfill.py --days 14` 會補上。

用法：
    python scripts/fetch_daily.py
"""

from __future__ import annotations

import sys

import twse

def fetch_tpex_today():
    """上櫃當日行情。走 dailyQuotes 而不是 openapi，理由見模組說明。"""
    got = twse.fetch_tpex_daily(twse.taipei_today())
    return got if got else (twse.taipei_today().isoformat(), [])


SOURCES = [
    ("twse", "STOCK_DAY_ALL", twse.fetch_stock_day_all),
    ("tpex", "TPEX_DAILY", fetch_tpex_today),
]


def main() -> int:
    ok = 0
    blocked = []
    for scope, source, fetch in SOURCES:
        label = twse.SCOPE_NAMES[scope]
        try:
            date_iso, records = fetch()
        except RuntimeError as err:
            print(f"{label}：抓取失敗 —— {err}")
            continue

        if not records:
            print(f"{label}：沒有取得任何有成交的個股，可能今天不是交易日或資料尚未更新。")
            continue

        hard, soft = twse.sanity_check(
            date_iso, scope, {r["code"]: r["close"] for r in records if r["close"] is not None})
        for note in soft:
            print(f"{label} {date_iso}：提醒 —— {note}")
        if hard:
            for note in hard:
                print(f"{label} {date_iso}：不寫檔 —— {note}")
            blocked.append(label)
            continue

        payload = twse.build_payload(date_iso, source, records)
        path = twse.write_daily(payload, scope)
        # 均線與 K 線要全市場的四價，daily 只留前 300 名，所以另外存一份
        twse.write_closes(date_iso, scope, records)
        ok += 1

        print(f"{label} {date_iso}：{payload['marketCount']} 檔有成交，"
              f"總成交值 {payload['marketValue'] / 1e8:,.0f} 億元")
        for stock in payload["stocks"][:3]:
            print(f"  {stock['rank']:>3}. {stock['code']} {stock['name']}"
                  f"  {stock['value'] / 1e8:,.1f} 億")
        print(f"  已寫入 {path.relative_to(twse.ROOT)}")

    # 內容檢查沒過的要讓這一步變紅（它沒設 continue-on-error），健康檢查才會推播；
    # 檔案沒寫，晚一點的排程或隔天的 backfill.py 會重抓
    if blocked:
        print(f"\n{'、'.join(blocked)}的資料沒通過內容檢查，沒有寫檔")
        return 1
    if not ok:
        return 1
    print("\n接著執行：python scripts/build_history.py")
    return 0


if __name__ == "__main__":
    sys.exit(main())
