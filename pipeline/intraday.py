"""Intraday snapshot: live prices for every Nifty Smallcap 250 and Microcap 250 stock, key index levels,
and today's NSE company filings for those stocks. Writes out/live.json, which the Worker serves at
/data/live.json and the page overlays on the end-of-day data. Takes ~10 seconds."""
import json, os, sys, time, datetime as dt, urllib.parse, urllib.request, http.cookiejar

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
    for ix, name in INDICES.items():
        try:
            j = get_json("https://www.nseindia.com/api/equity-stockIndices?index=" + urllib.parse.quote(name)) or {}
        except Exception as e:  # noqa
            errors.append("%s: %s" % (name, e)); continue
        stamp = stamp or j.get("timestamp")
        for x in j.get("data", []):
            sym = x.get("symbol")
            if not sym or sym == name or x.get("priority") == 1:
                continue
            stocks[sym] = {"i": ix, "px": f(x.get("lastPrice")), "pc": f(x.get("previousClose")), "ch": f(x.get("pChange")),
                           "hi": f(x.get("dayHigh")), "lo": f(x.get("dayLow")), "v": f(x.get("totalTradedVolume")),
                           "val": f(x.get("totalTradedValue"))}
    idx = {}
    try:
        for x in (get_json("https://www.nseindia.com/api/allIndices") or {}).get("data", []):
            if x.get("index") in WATCH:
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
