"""券商分點買賣日報：每檔股票、每個分點當天買進賣出多少（股數與金額）。

證交所（上市）與櫃買中心（上櫃）都只給「最近一個交易日」，錯過那天就沒了，所以每天盤後抓一次累積。
GitHub 的 runner 抓不到上市（驗證碼從海外送出一律判錯，2026-12-19 實測），所以這支在自己的電腦上
跑：由 self-hosted runner（標籤 broker）執行 .github/workflows/broker.yml，見 scripts/setup_broker_runner.ps1。

資料不進 repo、不上傳：兩個網站都寫明資料不得逕自散布，原始明細只存在這台電腦的 BROKER_DIR
（預設 C:/Workspace/StockTracker-archive/broker）。之後網站要用，只放自己算出來的訊號。

    python scripts/fetch_broker.py                 # 上市、上櫃都抓（最新收盤日）
    python scripts/fetch_broker.py --market twse --codes 2330 2317
    python scripts/fetch_broker.py --limit 50      # 只抓成交量最大的 50 檔（測試用）

輸出 BROKER_DIR/<日期>/<market>.csv：code,broker,buy_sh,sell_sh,buy_amt,sell_amt（金額為元，取整）。
邊抓邊寫，中斷後重跑會跳過已經抓到的代號；整個市場抓完會寫 <market>.done。
分點代號 → 名稱存在 BROKER_DIR/brokers.json。
"""
import argparse
import csv
import io
import json
import os
import re
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CLOSE_DIR = ROOT / "docs" / "data" / "close"
BROKER_DIR = Path(os.environ.get("BROKER_DIR", "C:/Workspace/StockTracker-archive/broker"))

TWSE_BASE = "https://bsr.twse.com.tw/bshtm/"
TPEX_URL = "https://www.tpex.org.tw/zh-tw/mainboard/trading/info/brokerBS.html"
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"}
GAP = 1.5            # 兩檔之間的秒數（證交所限流：太快會 403，約 30 秒解封）
BLOCK_WAIT = 35
MAX_FAIL_IN_ROW = 15  # 連續這麼多檔失敗就停：多半是網站改版或被擋，不要一直打

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


# --------------------------------------------------------------------------- #
# 共用：要抓哪些代號、檔案怎麼寫
# --------------------------------------------------------------------------- #
def latest_close(market: str):
    """最新收盤日與當天有成交的代號（成交量大的先抓：中途被擋時，重要的已經在手上）"""
    files = sorted((CLOSE_DIR / market).glob("*.json"))
    d = json.loads(files[-1].read_text(encoding="utf-8"))
    vol = d.get("v") or {}
    codes = [c for c in d["c"] if (vol.get(c) or 0) > 0]
    codes.sort(key=lambda c: -(vol.get(c) or 0))
    return d["date"], codes, vol


def volume_matches(rows, lots) -> bool:
    """明細的買進股數加總 ≈ 收盤檔的成交量（張，四捨五入）——證交所的明細不寫日期，靠這個確認是同一天"""
    total = sum(r[3] for r in rows) / 1000
    return abs(total - lots) <= max(1.0, lots * 0.02)


def aggregate(rows):
    """[(broker_id, broker_name, price, buy_sh, sell_sh)] → {broker: [buy_sh, sell_sh, buy_amt, sell_amt]}"""
    out, names = {}, {}
    for bid, name, price, b, s in rows:
        a = out.setdefault(bid, [0, 0, 0.0, 0.0])
        a[0] += b
        a[1] += s
        a[2] += b * price
        a[3] += s * price
        names[bid] = name
    return out, names


def split_broker(raw: str):
    """'1020合 庫' 或 '1020 合庫' → ('1020', '合庫')"""
    raw = raw.strip()
    return raw[:4], re.sub(r"\s+", "", raw[4:])


def to_num(x) -> float:
    x = str(x).replace(",", "").strip()
    return float(x) if x not in ("", "-", "--") else 0.0


class Sink:
    """一個市場一天的輸出檔：已經抓過的代號、沒有資料的代號、分點名稱"""

    def __init__(self, date_iso: str, market: str):
        self.dir = BROKER_DIR / date_iso
        self.dir.mkdir(parents=True, exist_ok=True)
        self.path = self.dir / f"{market}.csv"
        self.empty_path = self.dir / f"{market}.empty"
        self.done_path = self.dir / f"{market}.done"
        self.have = set()
        if self.path.exists():
            with self.path.open(encoding="utf-8") as f:
                self.have = {r[0] for r in csv.reader(f) if r and r[0] != "code"}
        if self.empty_path.exists():
            self.have |= set(self.empty_path.read_text(encoding="utf-8").split())
        self.names_path = BROKER_DIR / "brokers.json"
        self.names = json.loads(self.names_path.read_text(encoding="utf-8")) if self.names_path.exists() else {}

    def write(self, code: str, agg: dict, names: dict):
        new = not self.path.exists()
        with self.path.open("a", encoding="utf-8", newline="") as f:
            w = csv.writer(f)
            if new:
                w.writerow(["code", "broker", "buy_sh", "sell_sh", "buy_amt", "sell_amt"])
            for bid, (b, s, ba, sa) in sorted(agg.items()):
                w.writerow([code, bid, int(b), int(s), round(ba), round(sa)])
        self.names.update(names)
        self.have.add(code)

    def write_empty(self, code: str):
        with self.empty_path.open("a", encoding="utf-8") as f:
            f.write(code + "\n")
        self.have.add(code)

    def finish(self, complete: bool):
        self.names_path.write_text(json.dumps(self.names, ensure_ascii=False, sort_keys=True, indent=0),
                                   encoding="utf-8")
        if complete:
            self.done_path.write_text(time.strftime("%Y-%m-%d %H:%M:%S"), encoding="utf-8")


# --------------------------------------------------------------------------- #
# 上市：bsr.twse.com.tw（ASP.NET 表單 + 5 碼驗證碼）
# --------------------------------------------------------------------------- #
class TwseClient:
    def __init__(self):
        import ddddocr
        import requests
        self.requests = requests
        self.s = requests.Session()
        self.ocrs = []
        for beta in (False, True):
            o = ddddocr.DdddOcr(show_ad=False, beta=beta)
            o.set_ranges("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ")
            self.ocrs.append(o)
        self.stat = {"captcha_tries": 0, "captcha_wrong": 0, "blocked": 0}
        self.block_run = 0

    def solve(self, img: bytes) -> str:
        """兩個模型都試，回傳第一個剛好 5 碼的；都不是就換一張，不送錯的出去（錯一次也算一次請求）"""
        for o in self.ocrs:
            c = o.classification(img).upper()
            if len(c) == 5:
                return c
        return ""

    def get(self, url, **kw):
        r = self.s.request(kw.pop("method", "GET"), url, headers=UA, timeout=30, **kw)
        if r.status_code == 403:
            # 連續被擋就越等越久（35、70、105…最多 5 分鐘）：解封前一直打只會被擋更久
            self.stat["blocked"] += 1
            self.block_run += 1
            wait = min(BLOCK_WAIT * self.block_run, 300)
            log(f"  被限流（403），等 {wait} 秒")
            time.sleep(wait)
            return None
        r.raise_for_status()
        self.block_run = 0
        return r

    def fetch(self, code: str):
        """回傳 (日期 ISO 或 None, rows)；查無資料回 (None, [])；一直失敗回 None"""
        for _ in range(10):
            r = self.get(TWSE_BASE + "bsMenu.aspx")
            if r is None:
                continue
            html = r.text
            m = re.search(r"src=['\"](CaptchaImage\.aspx\?guid=[^'\"]+)", html)
            if not m:
                time.sleep(GAP)
                continue
            img = self.get(TWSE_BASE + m.group(1))
            if img is None:
                continue
            cap = self.solve(img.content)
            if not cap:
                time.sleep(0.5)
                continue
            hid = lambda n: (re.search(rf'id="{n}" value="([^"]*)"', html) or [None, ""])[1]
            data = {"__EVENTTARGET": "", "__EVENTARGUMENT": "", "__LASTFOCUS": "",
                    "__VIEWSTATE": hid("__VIEWSTATE"), "__VIEWSTATEGENERATOR": hid("__VIEWSTATEGENERATOR"),
                    "__VIEWSTATEENCRYPTED": "", "__EVENTVALIDATION": hid("__EVENTVALIDATION"),
                    "RadioButton_Normal": "RadioButton_Normal", "TextBox_Stkno": code,
                    "CaptchaControl1": cap, "btnOK": "查詢"}
            self.stat["captcha_tries"] += 1
            r = self.get(TWSE_BASE + "bsMenu.aspx", method="POST", data=data)
            if r is None:
                continue
            if "bsContent.aspx" not in r.text:
                if "查無資料" in r.text:
                    return None, []
                self.stat["captcha_wrong"] += 1
                time.sleep(GAP)
                continue
            c = self.get(TWSE_BASE + "bsContent.aspx")
            if c is None:
                continue
            return parse_twse(c.content.decode("utf-8-sig", "replace"))
        return None


def parse_twse(text: str):
    """證交所的 CSV：每一列左右各一筆（序號,券商,價格,買進股數,賣出股數），中間空一欄"""
    date_iso = None
    m = re.search(r"(\d{3,4})[/年](\d{1,2})[/月](\d{1,2})", text[:400])
    if m:
        y = int(m.group(1))
        date_iso = f"{y + 1911 if y < 1911 else y:04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
    rows = []
    for rec in csv.reader(io.StringIO(text)):
        for i in (0, 6):
            part = rec[i:i + 5]
            if len(part) == 5 and part[0].strip().isdigit():
                bid, name = split_broker(part[1])
                rows.append((bid, name, to_num(part[2]), to_num(part[3]), to_num(part[4])))
    return date_iso, rows


# --------------------------------------------------------------------------- #
# 上櫃：tpex.org.tw（Cloudflare Turnstile：要有視窗的瀏覽器，無視窗拿不到 token）
# --------------------------------------------------------------------------- #
class TpexClient:
    def __init__(self):
        from playwright.sync_api import sync_playwright
        self.pw = sync_playwright().start()
        self.b = self.pw.chromium.launch(headless=False, channel=os.environ.get("BROKER_BROWSER", "msedge"),
                                         args=["--disable-blink-features=AutomationControlled",
                                               "--window-position=-2400,0"])
        self.pg = self.b.new_page()
        self.got = {}
        self.pg.on("response", self._on)
        self.pg.goto(TPEX_URL, wait_until="domcontentloaded", timeout=60000)
        self.stat = {"no_token": 0, "empty_reply": 0}

    def _on(self, r):
        if "brokerBS" in r.url and r.request.method == "POST":
            self.got["r"] = r

    def token(self) -> bool:
        for _ in range(80):
            if self.pg.evaluate("(document.querySelector('[name=\"cf-turnstile-response\"]')||{}).value||''"):
                return True
            self.pg.wait_for_timeout(500)
        return False

    def fetch(self, code: str):
        for attempt in range(4):
            if not self.token():
                self.stat["no_token"] += 1
                self.pg.reload(wait_until="domcontentloaded")
                continue
            self.got.clear()
            self.pg.fill("input[name=code]", code)
            self.pg.locator("form button[type=submit]:has-text('查詢')").first.click()
            for _ in range(40):
                if "r" in self.got:
                    break
                self.pg.wait_for_timeout(500)
            r = self.got.get("r")
            # 每次開頁後的第一個查詢常回 204（本機與 runner 都一樣），重送一次就好
            if r is None or r.status != 200:
                self.stat["empty_reply"] += 1
                self.pg.wait_for_timeout(1500)
                continue
            try:
                d = json.loads(r.text())
            except Exception:
                continue
            return parse_tpex(d)
        return None

    def close(self):
        self.b.close()
        self.pw.stop()


def parse_tpex(d: dict):
    tables = d.get("tables") or []
    if len(tables) < 2 or not tables[0].get("data"):
        return None, []
    m = re.match(r"(\d+)年(\d+)月(\d+)日", tables[0]["data"][0][0])
    date_iso = f"{int(m.group(1)) + 1911:04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}" if m else None
    rows = []
    for rec in tables[1]["data"]:
        bid, name = split_broker(rec[1])
        rows.append((bid, name, to_num(rec[2]), to_num(rec[3]), to_num(rec[4])))
    return date_iso, rows


# --------------------------------------------------------------------------- #
def run(market: str, codes_arg, limit) -> bool:
    date_iso, codes, vol = latest_close(market)
    if codes_arg:
        codes = codes_arg
    if limit:
        codes = codes[:limit]
    sink = Sink(date_iso, market)
    todo = [c for c in codes if c not in sink.have]
    log(f"{market} {date_iso}：{len(codes)} 檔，已有 {len(codes) - len(todo)}，這次抓 {len(todo)}")
    if not todo:
        if not codes_arg and not limit:
            sink.finish(True)
        return True
    client = TwseClient() if market == "twse" else TpexClient()
    fails = 0
    checked = mism = 0
    t0 = time.time()
    try:
        for i, code in enumerate(todo, 1):
            res = client.fetch(code)
            if res is None:
                fails += 1
                log(f"  {code} 失敗（連續 {fails}）")
                if fails >= MAX_FAIL_IN_ROW:
                    log(f"連續 {fails} 檔失敗，停下來；重跑會從這裡接著抓")
                    return False
                continue
            fails = 0
            got_date, rows = res
            if got_date and got_date != date_iso:
                # 網站已經換成別天（例如隔天才補跑、或收盤檔還沒更新）：這份不是我們要的那一天，整批停
                log(f"  {code} 網站上是 {got_date}，不是收盤檔的 {date_iso}；停止，不寫錯日期的資料")
                return False
            if rows and code in vol:
                checked += 1
                if not volume_matches(rows, vol[code]):
                    mism += 1
                    log(f"  {code} 明細加總 {sum(r[3] for r in rows) / 1000:.0f} 張，收盤檔 {vol[code]} 張，對不上")
                    if checked >= 5 and mism / checked > 0.6:
                        # 大多數對不上＝網站上已經是別天（隔天才補跑、或收盤檔還沒更新），整批停，不寫錯日期的資料
                        log(f"前 {checked} 檔有 {mism} 檔成交量對不上，網站上應該不是 {date_iso} 的資料；停止")
                        return False
            if rows:
                agg, names = aggregate(rows)
                sink.write(code, agg, names)
            else:
                sink.write_empty(code)
            if i % 50 == 0 or i == len(todo):
                rate = (time.time() - t0) / i
                log(f"  {i}/{len(todo)}，每檔 {rate:.1f} 秒，還要約 {rate * (len(todo) - i) / 60:.0f} 分；"
                    f"成交量對不上 {mism}/{checked}；{client.stat}")
            time.sleep(GAP)
    finally:
        complete = not codes_arg and not limit and all(c in sink.have for c in codes)
        sink.finish(complete)
        if market == "tpex":
            client.close()
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--market", choices=["twse", "tpex", "both"], default="both")
    ap.add_argument("--codes", nargs="*")
    ap.add_argument("--limit", type=int)
    a = ap.parse_args()
    markets = ["twse", "tpex"] if a.market == "both" else [a.market]
    ok = True
    for m in markets:
        ok = run(m, a.codes, a.limit) and ok
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
