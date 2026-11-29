"""Intraday snapshot: live prices for every Nifty Smallcap 250 and Microcap 250 stock, key index levels,
and today's NSE company filings for those stocks. Writes out/live.json, which the Worker serves at
/data/live.json and the page overlays on the end-of-day data. Takes ~10 seconds."""
import json, os, sys, time, urllib.error, datetime as dt, urllib.parse, urllib.request, http.cookiejar

sys.path.insert(0, os.path.dirname(__file__))
from update import save_json, UA  # noqa: E402
import news  # noqa: E402

IST = dt.timezone(dt.timedelta(hours=5, minutes=30))
OUT = os.environ.get("LIVE_OUT", "out")
INDICES = {"S": "NIFTY SMALLCAP 250", "M": "NIFTY MICROCAP 250"}
WATCH = ["NIFTY 50", "NIFTY MIDCAP 150", "NIFTY SMALLCAP 250", "NIFTY MICROCAP 250", "INDIA VIX"]


# NSE's live endpoints want the cookies its website sets, so visit a page first, then call the API.
JAR = http.cookiejar.CookieJar()
OPENER = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(JAR))
HDR = dict(UA, **{"Accept": "application/json, text/plain, */*", "Accept-Language": "en-US,en;q=0.9",
                  "Referer": "https://www.nseindia.com/market-data/live-equity-market"})


def warm():
    for u in ("https://www.nseindia.com/", "https://www.nseindia.com/market-data/live-equity-market"):
        try:
            OPENER.open(urllib.request.Request(u, headers=dict(UA, Accept="text/html")), timeout=25).read()
        except Exception as e:  # noqa
            print("warm-up", u, e.__class__.__name__)


def get_json(url, tries=4):
    last = None
    for i in range(tries):
        try:
            with OPENER.open(urllib.request.Request(url, headers=HDR), timeout=30) as r:
                raw = r.read().decode("utf-8", "replace")
            j = json.loads(raw)
            if j:
                return j
            last = "empty"
        except Exception as e:  # noqa
            last = e.__class__.__name__ + " " + str(e)[:80]
        warm(); time.sleep(1.5 * (i + 1))
    raise RuntimeError(last)


def f(x):
    try:
        return round(float(str(x).replace(",", "")), 2)
    except (TypeError, ValueError):
        return None


def main():
    os.makedirs(OUT, exist_ok=True)
    warm()
    stocks, stamp, errors = {}, None, []
    # NSE blocks its live stock endpoint for cloud servers, so stock prices come from Yahoo Finance's NSE feed
    # (same exchange prices, ~1 minute delayed); index levels and filings still come from NSE directly.
    import csv
    from concurrent.futures import ThreadPoolExecutor
    rows = list(csv.reader(open(os.path.join(os.path.dirname(__file__), "..", "state", "export", "stocks.csv"), encoding="utf-8")))[2:]
    uni = {r[0]: ("S" if r[2].startswith("Small") else "M") for r in rows}

    # Yahoo wants a session cookie + "crumb"; with them one call returns up to ~150 quotes.
    yj = http.cookiejar.CookieJar(); yo = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(yj))
    YH = dict(UA, Accept="*/*", **{"Accept-Language": "en-US,en;q=0.9"})
    crumb = None
    for i in range(3):
        try:
            try:
                yo.open(urllib.request.Request("https://fc.yahoo.com/", headers=YH), timeout=20).read()
            except urllib.error.HTTPError:
                pass                                   # 404 is normal here; it still sets the cookie
            crumb = yo.open(urllib.request.Request("https://query2.finance.yahoo.com/v1/test/getcrumb", headers=YH), timeout=20).read().decode().strip()
            if crumb and "<" not in crumb:
                break
        except Exception as e:  # noqa
            print("crumb try", i, e.__class__.__name__, str(e)[:100]); time.sleep(3 + 3 * i)
    syms = list(uni)
    for k in range(0, len(syms), 120):
        part = syms[k:k + 120]
        q = ",".join(urllib.parse.quote(x) + ".NS" for x in part)
        for i in range(4):
            try:
                u = "https://query%d.finance.yahoo.com/v7/finance/quote?symbols=%s&crumb=%s" % (1 + i % 2, q, urllib.parse.quote(crumb or ""))
                with yo.open(urllib.request.Request(u, headers=YH), timeout=30) as r:
                    res = json.loads(r.read())["quoteResponse"]["result"]
                for m in res:
                    sym = m.get("symbol", "")[:-3]; px, pc = m.get("regularMarketPrice"), m.get("regularMarketPreviousClose")
                    if sym in uni and px:
                        stocks[sym] = {"i": uni[sym], "px": f(px), "pc": f(pc), "ch": f(m.get("regularMarketChangePercent")),
                                       "hi": f(m.get("regularMarketDayHigh")), "lo": f(m.get("regularMarketDayLow")),
                                       "v": f(m.get("regularMarketVolume")), "ts": m.get("regularMarketTime")}
                break
            except Exception as e:  # noqa
                print("quote", k, "try", i, e.__class__.__name__, str(e)[:100]); time.sleep(3 + 3 * i)
        time.sleep(1)
    miss = [s for s in uni if s not in stocks]
    if miss:
        errors.append("no live price for %d: %s" % (len(miss), ", ".join(miss[:15])))
    ts = max((v["ts"] or 0) for v in stocks.values()) if stocks else 0
    stamp = dt.datetime.fromtimestamp(ts, IST).strftime("%d-%b-%Y %H:%M:%S") if ts else None
    idx = {}
    try:
        for x in (get_json("https://www.nseindia.com/api/allIndices") or {}).get("data", []):
            if x.get("index") in WATCH or x.get("indexSymbol") in WATCH:
                idx[x["index"]] = {"last": f(x.get("last")), "ch": f(x.get("percentChange"))}
    except Exception as e:  # noqa
        errors.append("indices: %s" % e)
    filings, ferr = news.nse_announcements({s: v["i"] for s, v in stocks.items()})
    if ferr:
        errors.append("filings: " + ferr)
    # NSE's stamp looks like "28-Nov-2026 15:30:00"
    try:
        t = dt.datetime.strptime(stamp, "%d-%b-%Y %H:%M:%S").replace(tzinfo=IST)
    except Exception:
        t = dt.datetime.now(IST)
    out = {"t": t.isoformat(), "date": t.date().isoformat(), "fetched": dt.datetime.now(IST).isoformat(timespec="seconds"),
           "n": len(stocks), "idx": idx, "s": stocks, "filings": filings[:150], "errors": errors}
    save_json(os.path.join(OUT, "live.json"), out)
    print("live: %d stocks as of %s, %d filings, errors=%s" % (len(stocks), out["t"], len(filings), errors))
    if len(stocks) < 100:
        sys.exit("too few stocks returned; not publishing")


if __name__ == "__main__":
    main()
