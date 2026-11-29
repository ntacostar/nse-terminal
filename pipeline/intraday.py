"""Hourly NSE snapshot during market hours: key index levels and today's NSE company filings for the
Smallcap 250 / Microcap 250 stocks (official NSE sources only). Writes out/live.json, which the Worker serves at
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
    # Official NSE sources only: index levels and company filings. Stock prices stay NSE end-of-day.
    import csv
    rows = list(csv.reader(open(os.path.join(os.path.dirname(__file__), "..", "state", "export", "stocks.csv"), encoding="utf-8")))[2:]
    uni = {r[0]: ("S" if r[2].startswith("Small") else "M") for r in rows}
    stamp = None
    idx = {}
    try:
        for x in (get_json("https://www.nseindia.com/api/allIndices") or {}).get("data", []):
            if x.get("index") in WATCH or x.get("indexSymbol") in WATCH:
                idx[x["index"]] = {"last": f(x.get("last")), "ch": f(x.get("percentChange"))}
    except Exception as e:  # noqa
        errors.append("indices: %s" % e)
    filings, ferr = news.nse_announcements(uni)
    for x in filings:
        if hasattr(x.get("d"), "isoformat"):
            x["d"] = x["d"].isoformat()
    if ferr:
        errors.append("filings: " + ferr)
    # NSE's stamp looks like "28-Nov-2026 15:30:00"
    try:
        t = dt.datetime.strptime(stamp, "%d-%b-%Y %H:%M:%S").replace(tzinfo=IST)
    except Exception:
        t = dt.datetime.now(IST)
    out = {"t": t.isoformat(), "date": t.date().isoformat(), "fetched": dt.datetime.now(IST).isoformat(timespec="seconds"),
           "n": 0, "idx": idx, "s": {}, "filings": filings[:150], "errors": errors}
    save_json(os.path.join(OUT, "live.json"), out)
    print("live: %d stocks as of %s, %d filings, errors=%s" % (len(stocks), out["t"], len(filings), errors))
    if not idx and not filings:
        sys.exit("NSE returned nothing; not publishing")


if __name__ == "__main__":
    main()
