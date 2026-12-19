"""證交所買賣日報（分點）探測：驗證碼辨識後查幾檔，記錄成功、被擋、驗證碼錯的次數。"""
import re, sys, time, json
import requests, ddddocr

BASE = "https://bsr.twse.com.tw/bshtm/"
H = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"}
OCRS = []
for beta in (False, True):
    o = ddddocr.DdddOcr(show_ad=False, beta=beta)
    o.set_ranges("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ")
    OCRS.append(o)


SAVED = []


def solve(img: bytes) -> str:
    """兩個模型都試，回傳第一個剛好 5 碼的（大寫）；都不是就回空字串"""
    if len(SAVED) < 12:                      # 前幾張存起來，runner 上看得到長什麼樣子
        import os
        os.makedirs("caps", exist_ok=True)
        guess = [o.classification(img) for o in OCRS]
        name = f"caps/{len(SAVED):02d}_{'_'.join(guess)}.png"
        open(name, "wb").write(img)
        SAVED.append(name)
    for o in OCRS:
        c = o.classification(img).upper()
        if len(c) == 5:
            return c
    return ""
codes = sys.argv[1:] or ["2330", "2317", "2454", "2603", "2881"]
stat = {"ok": 0, "captcha_wrong": 0, "http_err": {}, "bytes": 0, "sample": ""}


def hidden(html, name):
    m = re.search(rf'id="{name}" value="([^"]*)"', html)
    return m.group(1) if m else ""


def one(s, code):
    for attempt in range(8):
        r = s.get(BASE + "bsMenu.aspx", headers=H, timeout=30)
        if r.status_code != 200:
            stat["http_err"][r.status_code] = stat["http_err"].get(r.status_code, 0) + 1
            time.sleep(5); continue
        html = r.text
        img = re.search(r"src=['\"](CaptchaImage\.aspx\?guid=[^'\"]+)", html).group(1)
        cap = solve(s.get(BASE + img, headers=H, timeout=30).content)
        if len(cap) != 5:
            stat["bad_len"] = stat.get("bad_len", 0) + 1
            time.sleep(1.5); continue
        data = {"__EVENTTARGET": "", "__EVENTARGUMENT": "", "__LASTFOCUS": "",
                "__VIEWSTATE": hidden(html, "__VIEWSTATE"),
                "__VIEWSTATEGENERATOR": hidden(html, "__VIEWSTATEGENERATOR"),
                "__EVENTVALIDATION": hidden(html, "__EVENTVALIDATION"),
                "RadioButton_Normal": "RadioButton_Normal", "TextBox_Stkno": code,
                "CaptchaControl1": cap, "btnOK": "查詢"}
        r = s.post(BASE + "bsMenu.aspx", data=data, headers=H, timeout=30)
        if r.status_code != 200:
            stat["http_err"][r.status_code] = stat["http_err"].get(r.status_code, 0) + 1
            time.sleep(5); continue
        if "bsContent.aspx" not in r.text:
            stat["captcha_wrong"] += 1
            time.sleep(1.5); continue
        c = s.get(BASE + "bsContent.aspx", headers=H, timeout=30)
        stat["ok"] += 1
        stat["bytes"] += len(c.content)
        if not stat["sample"]:
            t = c.content.decode("utf-8-sig", "replace")
            stat["sample"] = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", t))[:200]
        return True
    return False


if __name__ == "__main__":
  s = requests.Session()
  t0 = time.time()
  for code in codes:
      one(s, code)
      time.sleep(1.5)
  stat["secs"] = round(time.time() - t0, 1)
  stat["n"] = len(codes)
  print(json.dumps(stat, ensure_ascii=False))
