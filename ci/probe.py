import urllib.request, urllib.error, http.cookiejar, json
UA={"User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36","Accept-Language":"en-US,en;q=0.9","Accept-Encoding":"identity"}
jar=http.cookiejar.CookieJar(); op=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
def t(u,h=None):
    try:
        r=op.open(urllib.request.Request(u,headers=dict(UA,**(h or {}))),timeout=25); b=r.read(); print(r.status,len(b),u,b[:120])
    except urllib.error.HTTPError as e: print('HTTP',e.code,u,e.read()[:120])
    except Exception as e: print('ERR',e,u)
t("https://www.nseindia.com/",{"Accept":"text/html"})
print([c.name for c in jar])
t("https://www.nseindia.com/api/equity-stockIndices?index=NIFTY%20SMALLCAP%20250",{"Accept":"application/json","Referer":"https://www.nseindia.com/market-data/live-equity-market"})
t("https://www.nseindia.com/api/allIndices",{"Accept":"application/json"})
t("https://www.nseindia.com/api/marketStatus",{"Accept":"application/json"})
t("https://query1.finance.yahoo.com/v8/finance/chart/JWL.NS?range=1d&interval=1d")
t("https://query2.finance.yahoo.com/v8/finance/chart/%5ECNXSC?range=1d&interval=1d")
t("https://api.bseindia.com/BseIndiaAPI/api/getScripHeaderData/w?Debtflag=&scripcode=500325&seriesid=",{"Referer":"https://www.bseindia.com/"})
