// Cloudflare Worker for the NSE terminal.
//  * Password gate: one shared password (secret SITE_PASSWORD); a signed cookie keeps you in for 30 days.
//  * Hosting: serves the site files (static assets) only after login.
//  * Schedule (cron every 5 min, decided in Indian time): news always; live prices hourly 9:15-15:35 on
//    weekdays; full end-of-day rebuild at 18:30 and 21:30 on weekdays, 07:45 daily.
//  * /api/update starts the GitHub data job, so the button works without a token in the browser.
//  * /news.json and /data/live.json come from KV storage.
// Secrets (set by the deploy workflow): SITE_PASSWORD, GH_TOKEN.  Vars: REPO.

const COOKIE = 'nt_auth';
const DAY = 86400;

// ---------------------------------------------------------------- auth
async function hmac(key, msg) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function token(env, exp) { return exp + '.' + await hmac(env.SITE_PASSWORD + '|nt', String(exp)); }
async function authed(req, env) {
  const c = (req.headers.get('Cookie') || '').split(/;\s*/).find(x => x.startsWith(COOKIE + '='));
  if (!c) return false;
  const [exp, sig] = c.slice(COOKIE.length + 1).split('.');
  if (!exp || !sig || +exp < Date.now() / 1000) return false;
  return sig === (await token(env, exp)).split('.')[1];
}
function safeEq(a, b) { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }

const LOGIN = (msg = '') => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>J.A.R.V.I.S. · Sign in</title><meta name="robots" content="noindex">
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:radial-gradient(800px 500px at 50% 20%,rgba(34,211,238,.15),transparent 60%),#02070d;color:#d8f3ff;font-family:system-ui,sans-serif}
form{width:min(360px,90vw);padding:28px;border:1px solid #22d3ee;border-radius:10px;background:#061521;box-shadow:0 0 30px rgba(34,211,238,.25);text-align:center}
.o{width:74px;height:74px;margin:0 auto 14px;border-radius:50%;background:radial-gradient(circle,#e6fdff 0 12%,#22d3ee 22%,rgba(34,211,238,.15) 50%,transparent 70%);box-shadow:0 0 26px rgba(34,211,238,.7)}
h1{font:800 18px system-ui;letter-spacing:.35em;color:#67e8f9;margin:0 0 4px}p{color:#6f9bb0;font-size:13px;margin:0 0 18px}
input{width:100%;box-sizing:border-box;padding:11px;border-radius:6px;border:1px solid #12384c;background:#02070d;color:#d8f3ff;font-size:15px;margin-bottom:10px}
button{width:100%;padding:11px;border:0;border-radius:6px;background:linear-gradient(135deg,#0ea5c6,#2563eb);color:#fff;font-weight:700;font-size:15px;cursor:pointer}
.e{color:#ff8fa3;font-size:13px;min-height:18px;margin-top:8px}</style></head>
<body><form method="post" action="/login"><div class="o"></div><h1>J.A.R.V.I.S.</h1><p>Smallcap &amp; Microcap Intelligence Terminal</p>
<input type="password" name="password" placeholder="Password" autofocus autocomplete="current-password" required>
<button>Enter</button><div class="e">${msg}</div></form></body></html>`;
const html = (s, status = 200, extra = {}) => new Response(s, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...extra } });
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

// ---------------------------------------------------------------- GitHub
async function gh(env, path, init = {}) {
  return fetch(`https://api.github.com/repos/${env.REPO}${path}`, {
    ...init, headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'nse-terminal-worker', 'X-GitHub-Api-Version': '2022-11-28', ...(init.headers || {}) }
  });
}
const dispatch = (env, wf) => gh(env, `/actions/workflows/${wf}/dispatches`, { method: 'POST', body: JSON.stringify({ ref: 'main' }) });

// ---------------------------------------------------------------- news (raw collection; tagging happens in the browser)
const FEEDS = [
  ['ET Markets', 'Markets', 'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms'],
  ['ET Markets', 'Stocks', 'https://economictimes.indiatimes.com/markets/stocks/rssfeeds/2146842.cms'],
  ['ET', 'Economy', 'https://economictimes.indiatimes.com/news/economy/rssfeeds/1373380680.cms'],
  ['Mint', 'Markets', 'https://www.livemint.com/rss/markets'],
  ['Mint', 'Companies', 'https://www.livemint.com/rss/companies'],
  ['Business Standard', 'Markets', 'https://www.business-standard.com/rss/markets-106.rss'],
  ['Business Standard', 'Companies', 'https://www.business-standard.com/rss/companies-101.rss'],
  ['BusinessLine', 'Markets', 'https://www.thehindubusinessline.com/markets/feeder/default.rss'],
  ['Financial Express', 'Markets', 'https://www.financialexpress.com/market/feed/'],
  ['Financial Express', 'Economy', 'https://www.financialexpress.com/economy/feed/'],
  ['NDTV Profit', 'Latest', 'https://feeds.feedburner.com/ndtvprofit-latest'],
  ['Moneycontrol', 'Markets', 'https://www.moneycontrol.com/rss/marketreports.xml'],
  ['RBI', 'Policy', 'https://www.rbi.org.in/pressreleases_rss.xml'],
  ['SEBI', 'Policy', 'https://www.sebi.gov.in/sebirss.xml'],
  ['PIB', 'Policy', 'https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3'],
];
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', hellip: '…' };
const clean = s => (s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/&(#?\w+);/g, (m, e) => ENT[e] ?? (e[0] === '#' ? String.fromCharCode(+e.slice(1).replace(/^x/, '0x')) : m)).replace(/\s+/g, ' ').trim();
const tagv = (blk, t) => { const i = blk.indexOf('<' + t); if (i < 0) return ''; const j = blk.indexOf('>', i); const k = blk.indexOf('</' + t + '>', j); return k < 0 ? '' : blk.slice(j + 1, k); };
async function readFeed([src, sec, url]) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; nse-terminal/1.0)', Accept: 'application/rss+xml, application/xml, text/xml' }, cf: { cacheTtl: 120 } });
    if (!r.ok) return { src, sec, n: 0, err: 'HTTP ' + r.status, items: [] };
    const x = await r.text(); const items = [];
    for (const blk of x.split(/<item[\s>]/).slice(1, 41)) {
      const t = clean(tagv(blk, 'title')); let u = clean(tagv(blk, 'link')) || clean(tagv(blk, 'guid'));
      if (!t || !u || /[ऀ-෿]/.test(t)) continue;
      const d = new Date(clean(tagv(blk, 'pubDate')) || clean(tagv(blk, 'dc:date')) || Date.now());
      items.push({ t, u, s: clean(tagv(blk, 'description')).slice(0, 300), d: isNaN(d) ? new Date().toISOString() : d.toISOString(), src, sec });
    }
    return { src, sec, n: items.length, err: null, items };
  } catch (e) { return { src, sec, n: 0, err: String(e.message || e).slice(0, 60), items: [] }; }
}
async function collectNews(env) {
  const res = await Promise.all(FEEDS.map(readFeed));
  const prev = (await env.STORE.get('news.json', 'json')) || { items: [] };
  const cutoff = Date.now() - 3 * DAY * 1000, seen = new Set(), items = [];
  const key = t => t.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 80);
  for (const it of [...res.flatMap(r => r.items), ...prev.items]) {
    const k = key(it.t); if (seen.has(k) || new Date(it.d) < cutoff) continue; seen.add(k); items.push(it);
  }
  items.sort((a, b) => b.d.localeCompare(a.d));
  const out = { generated: new Date().toISOString(), sources: res.map(({ src, sec, n, err }) => ({ src, sec, n, err })), items: items.slice(0, 700) };
  await env.STORE.put('news.json', JSON.stringify(out));
  return out;
}

// ---------------------------------------------------------------- live prices (market hours)
// Tries from Cloudflare first (Yahoo's NSE quotes, 20 per call; NSE for index levels and filings). If that
// fails, asks GitHub to run the intraday job instead.
const WATCH = ['NIFTY 50', 'NIFTY MIDCAP 150', 'NIFTY SMALLCAP 250', 'NIFTY MICROCAP 250', 'INDIA VIX'];
const r2 = x => x == null || isNaN(x) ? null : Math.round(x * 100) / 100;
async function collectLive(env) {
  const uniRes = await env.ASSETS.fetch(new Request('https://assets.local/data/syms.json'));
  if (!uniRes.ok) throw new Error('universe missing');
  const uni = Object.fromEntries(await uniRes.json());
  const syms = Object.keys(uni), batches = [];
  for (let i = 0; i < syms.length; i += 20) batches.push(syms.slice(i, i + 20));
  const H = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', Accept: 'application/json' };
  const s = {}; let ts = 0;
  await Promise.all(batches.map(async (b, k) => {
    const u = `https://query${1 + k % 2}.finance.yahoo.com/v7/finance/spark?range=1d&interval=1d&symbols=` + b.map(x => encodeURIComponent(x) + '.NS').join(',');
    try {
      const r = await fetch(u, { headers: H }); if (!r.ok) return;
      for (const x of ((await r.json()).spark || {}).result || []) {
        const m = ((x.response || [])[0] || {}).meta || {}, sym = (x.symbol || '').slice(0, -3), px = m.regularMarketPrice, pc = m.chartPreviousClose || m.previousClose;
        if (uni[sym] && px) { s[sym] = { i: uni[sym], px: r2(px), pc: r2(pc), ch: pc ? r2((px / pc - 1) * 100) : null, hi: r2(m.regularMarketDayHigh), lo: r2(m.regularMarketDayLow), v: m.regularMarketVolume ?? null }; ts = Math.max(ts, m.regularMarketTime || 0); }
      }
    } catch (e) { }
  }));
  const n = Object.keys(s).length;
  if (n < 100) throw new Error('only ' + n + ' live prices');
  const idx = {}; let filings = [];
  const NH = { ...H, Referer: 'https://www.nseindia.com/' };
  try { const j = await (await fetch('https://www.nseindia.com/api/allIndices', { headers: NH })).json(); for (const x of j.data || []) if (WATCH.includes(x.index)) idx[x.index] = { last: x.last, ch: x.percentChange }; } catch (e) { }
  try {
    const j = await (await fetch('https://www.nseindia.com/api/corporate-announcements?index=equities', { headers: NH })).json();
    const skip = /trading window|newspaper|loss of share|duplicate share|certificate|74\(5\)|compliance|closure of|ESOP|ESOS|allotment of equity shares under|change in.*(address|email)|reg\. 39/i;
    filings = (Array.isArray(j) ? j : []).filter(x => uni[x.symbol] && !skip.test((x.desc || '') + ' ' + (x.attchmntText || '').slice(0, 120))).slice(0, 150).map(x => {
      const d = new Date(String(x.an_dt || '').replace(/(\d+)-(\w+)-(\d+) /, '$2 $1 $3 ') + ' GMT+0530');
      return { t: `${x.symbol}: ${x.desc}`, s: (x.attchmntText || '').slice(0, 300), u: x.attchmntFile || 'https://www.nseindia.com/companies-listing/corporate-filings-announcements', d: isNaN(d) ? new Date().toISOString() : d.toISOString(), src: 'NSE filing', sec: 'Announcements',
        c: /financial result|results/i.test(x.desc) ? 'Results' : 'Corporate', tone: 'neu', sy: [[x.symbol, uni[x.symbol]]],
        imp: /result|outcome of board|acquisition|award|order|bagging|merger|scheme of arrangement|fund raising|preferential|QIP|buyback|bonus|split/i.test(x.desc) ? 4 : 2 };
    });
  } catch (e) { }
  const t = new Date((ts || Date.now() / 1000) * 1000);
  const tIst = new Date(t.getTime() + 5.5 * 3600e3);
  const out = { t: tIst.toISOString().replace('Z', '+05:30'), date: tIst.toISOString().slice(0, 10), fetched: new Date().toISOString(), n, idx, s, filings, src: 'worker' };
  await env.STORE.put('live.json', JSON.stringify(out));
  return out;
}
async function liveOrGithub(env) { try { return await collectLive(env); } catch (e) { await env.STORE.put('live-error', String(e.message || e)); return dispatch(env, 'intraday.yml'); } }

// ---------------------------------------------------------------- schedule
function ist(d = new Date()) { const t = new Date(d.getTime() + 5.5 * 3600e3); return { h: t.getUTCHours(), m: t.getUTCMinutes(), wd: t.getUTCDay() }; }
async function onSchedule(env, when) {
  const { h, m, wd } = ist(when), weekday = wd >= 1 && wd <= 5, at = (H, M) => h === H && m >= M && m < M + 5;
  const jobs = [collectNews(env)];
  if (weekday && ((h >= 9 && h <= 15 && m >= 15 && m < 20) || at(15, 35))) jobs.push(liveOrGithub(env));
  if ((weekday && (at(18, 30) || at(21, 30))) || at(7, 45)) jobs.push(dispatch(env, 'update.yml'));
  await Promise.allSettled(jobs);
  await env.STORE.put('last-cron', JSON.stringify({ at: when.toISOString(), ist: `${h}:${String(m).padStart(2, '0')}` }));
}

// ---------------------------------------------------------------- requests
export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url), p = url.pathname;
    if (!env.SITE_PASSWORD) return html('<h1>Setup incomplete: SITE_PASSWORD is not set.</h1>', 500);
    if (p === '/login' && req.method === 'POST') {
      const f = await req.formData(); const pw = String(f.get('password') || '').trim();
      // ignore stray spaces/new lines from copy-paste
      if (!safeEq(pw, String(env.SITE_PASSWORD).trim())) { await new Promise(r => setTimeout(r, 600)); return html(LOGIN('Wrong password.'), 401); }
      const exp = Math.floor(Date.now() / 1000) + 30 * DAY;
      return new Response(null, { status: 303, headers: { Location: '/', 'Set-Cookie': `${COOKIE}=${await token(env, exp)}; Path=/; Max-Age=${30 * DAY}; HttpOnly; Secure; SameSite=Lax` } });
    }
    if (p === '/logout') return new Response(null, { status: 303, headers: { Location: '/', 'Set-Cookie': `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax` } });
    if (!(await authed(req, env))) {
      if (p.startsWith('/api/') || p.endsWith('.json')) return json({ error: 'login required' }, 401);
      return html(LOGIN());
    }
    if (p === '/news.json') {
      let n = await env.STORE.get('news.json');
      if (!n) n = JSON.stringify(await collectNews(env));
      return new Response(n, { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
    }
    if (p === '/data/live.json') {
      const l = await env.STORE.get('live.json');
      return l ? new Response(l, { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } }) : json({}, 404);
    }
    if (p === '/api/update' && req.method === 'POST') {
      const { h, wd } = ist(), open = wd >= 1 && wd <= 5 && h >= 9 && h < 16;
      if (url.searchParams.get('what') === 'live' || open) {
        try { const l = await collectLive(env); ctx.waitUntil(collectNews(env)); return json({ ok: true, started: ['live'], done: true, n: l.n, at: new Date().toISOString() }); } catch (e) { /* fall through to GitHub */ }
      }
      const wf = open ? ['intraday.yml'] : ['update.yml'];
      const r = await Promise.all(wf.map(w => dispatch(env, w)));
      ctx.waitUntil(collectNews(env));
      const ok = r.every(x => x.status === 204);
      return json({ ok, started: wf, at: new Date().toISOString(), error: ok ? null : `GitHub said ${r.map(x => x.status).join(',')}` }, ok ? 200 : 502);
    }
    if (p === '/api/status') {
      const wf = url.searchParams.get('wf') === 'intraday' ? 'intraday.yml' : 'update.yml';
      const r = await gh(env, `/actions/workflows/${wf}/runs?per_page=1`);
      const j = r.ok ? await r.json() : {}; const run = (j.workflow_runs || [])[0] || {};
      return json({ status: run.status, conclusion: run.conclusion, created: run.created_at, updated: run.updated_at, cron: await env.STORE.get('last-cron', 'json') });
    }
    const res = await env.ASSETS.fetch(req);
    if (p === '/' || p.endsWith('.html')) { const h2 = new Headers(res.headers); h2.set('cache-control', 'no-store'); return new Response(res.body, { status: res.status, headers: h2 }); }
    return res;
  },
  async scheduled(event, env, ctx) { ctx.waitUntil(onSchedule(env, new Date(event.scheduledTime))); },
};
