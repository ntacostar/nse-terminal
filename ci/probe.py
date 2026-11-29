import urllib.request, urllib.error, json, time
UA={"User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"}
def t(u):
    s=time.time()
    try:
        r=urllib.request.urlopen(urllib.request.Request(u,headers=UA),timeout=25); b=r.read(); print(r.status,len(b),round(time.time()-s,2),u[:90],b[:300])
    except urllib.error.HTTPError as e: print('HTTP',e.code,round(time.time()-s,2),u[:90],e.read()[:150])
    except Exception as e: print('ERR',e,u[:90])
syms=",".join(x+".NS" for x in ["JWL","THOMASCOOK","IRCON","KFINTECH","GRSE","CAMS","BEML","PRAJIND","GOKEX","SUPRIYA","WAAREERTL","M%26MFIN","J%26KBANK","HFCL","STLTECH","ARIS","KOPRAN","HUBTOWN","MCLOUD","CANHLIFE"])
t("https://query1.finance.yahoo.com/v8/finance/spark?symbols="+syms+"&range=1d&interval=1d")
t("https://query2.finance.yahoo.com/v7/finance/spark?symbols="+syms+"&range=1d&interval=1d")
for s in ["JWL","THOMASCOOK","IRCON","KFINTECH","GRSE"]: t("https://query1.finance.yahoo.com/v8/finance/chart/%s.NS?range=1d&interval=1d"%s)
t("https://www.nseindia.com/api/corporate-announcements?index=equities")
