"""櫃買中心分點（brokerBS）探測：瀏覽器打開查詢頁、等 Turnstile 給 token、查幾檔，記錄每檔拿不拿得到資料。

    python probe_tpex.py [--headless] [--channel msedge] 代號...
"""
import json, sys, time
from playwright.sync_api import sync_playwright

args = [a for a in sys.argv[1:] if not a.startswith("--")]
headless = "--headless" in sys.argv
channel = sys.argv[sys.argv.index("--channel") + 1] if "--channel" in sys.argv else None
if channel:
    args = [a for a in args if a != channel]
codes = args or ["6488", "8299", "3105"]
URL = "https://www.tpex.org.tw/zh-tw/mainboard/trading/info/brokerBS.html"
stat = {"headless": headless, "ok": 0, "no_token": 0, "no_data": 0, "per": [], "page_status": None}

with sync_playwright() as p:
    b = p.chromium.launch(headless=headless, channel=channel,
                          args=["--disable-blink-features=AutomationControlled"])
    pg = b.new_page()
    got = {}
    pg.on("response", lambda r: got.__setitem__("r", r) if "brokerBS" in r.url and r.request.method == "POST" else None)
    resp = pg.goto(URL, wait_until="domcontentloaded", timeout=60000)
    stat["page_status"] = resp.status if resp else None
    for code in codes:
        t0 = time.time()
        got.clear()
        tok = ""
        for _ in range(80):                      # 最多等 40 秒拿 token
            tok = pg.evaluate("(document.querySelector('[name=\"cf-turnstile-response\"]')||{}).value||''")
            if tok:
                break
            pg.wait_for_timeout(500)
        if not tok:
            stat["no_token"] += 1
            stat["per"].append([code, "no_token", round(time.time() - t0, 1)])
            pg.reload(wait_until="domcontentloaded")
            continue
        pg.fill("input[name=code]", code)
        pg.locator("form button[type=submit]:has-text('查詢')").first.click()
        for _ in range(30):
            if "r" in got:
                break
            pg.wait_for_timeout(500)
        r = got.get("r")
        body = ""
        try:
            body = r.text() if r else ""
        except Exception:
            pass
        ok = bool(r) and r.status == 200 and len(body) > 500
        stat["ok" if ok else "no_data"] += 1
        stat["per"].append([code, r.status if r else None, len(body), round(time.time() - t0, 1)])
        if ok and "sample" not in stat:
            stat["sample"] = body[:200]
        pg.wait_for_timeout(1500)
    b.close()
print(json.dumps(stat, ensure_ascii=False))
