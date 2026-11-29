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
async function epoch(env) { return (await env.STORE.get('session-epoch')) || '1'; }
async function token(env, exp, role = 'u') { return exp + '.' + role + '.' + await hmac(String(env.SITE_PASSWORD).trim() + '|nt|' + await epoch(env), exp + role); }
function cookie(req, name) { const c = (req.headers.get('Cookie') || '').split(/;\s*/).find(x => x.startsWith(name + '=')); return c ? c.slice(name.length + 1) : ''; }
async function authed(req, env) {         // returns 'u' (member), 'a' (admin) or false
  const [exp, role, sig] = cookie(req, COOKIE).split('.');
  if (!exp || !role || !sig || +exp < Date.now() / 1000) return false;
  return sig === (await token(env, exp, role)).split('.')[2] ? role : false;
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

// ---------------------------------------------------------------- access log
function who(req) {
  const cf = req.cf || {}, ua = req.headers.get('User-Agent') || '';
  const os = /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Other';
  const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Other';
  return { city: cf.city || '', region: cf.region || '', country: cf.country || '', net: cf.asOrganization || '', device: `${br} on ${os}` };
}
async function logEvent(env, key, entry, max = 500) {
  const list = (await env.STORE.get(key, 'json')) || [];
  list.unshift(entry); await env.STORE.put(key, JSON.stringify(list.slice(0, max)));
}
async function touchDevice(env, id, info, login) {
  if (!id) return;
  const all = (await env.STORE.get('devices', 'json')) || {};
  const d = all[id] || { first: new Date().toISOString(), logins: 0, visits: 0 };
  const now = Date.now();
  if (!login && d.last && now - Date.parse(d.last) < 30 * 60e3) return;   // count a visit at most every 30 min
  Object.assign(d, info, { last: new Date(now).toISOString() });
  if (login) d.logins++; else d.visits++;
  all[id] = d; await env.STORE.put('devices', JSON.stringify(all));
}
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtIst = d => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
async function adminPage(env) {
  const [logins, fails, devices] = await Promise.all([env.STORE.get('logins', 'json'), env.STORE.get('login-fails', 'json'), env.STORE.get('devices', 'json')]);
  const L = logins || [], F = fails || [], D = Object.entries(devices || {}).sort((a, b) => b[1].last.localeCompare(a[1].last));
  const wk = Date.now() - 7 * 864e5;
  const active7 = D.filter(([, d]) => Date.parse(d.last) > wk).length;
  const places = [...new Set(L.slice(0, 200).map(x => [x.city, x.country].filter(Boolean).join(', ')))].filter(Boolean);
  const row = cells => '<tr>' + cells.map(c => `<td>${c}</td>`).join('') + '</tr>';
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Terminal access log</title><meta name="robots" content="noindex">
<style>body{margin:0;padding:22px;background:#02070d;color:#d8f3ff;font:14px system-ui,sans-serif}h1{font-size:18px;letter-spacing:.2em;color:#67e8f9}h2{font-size:13px;letter-spacing:.12em;color:#67e8f9;margin-top:26px}
.k{display:flex;gap:10px;flex-wrap:wrap}.k div{border:1px solid #12384c;background:#061521;border-radius:6px;padding:10px 14px}.k b{display:block;font-size:22px;font-family:monospace}
table{border-collapse:collapse;width:100%;font-size:13px}td,th{border-bottom:1px solid #0c2533;padding:6px 8px;text-align:left;vertical-align:top}th{color:#6f9bb0;font-weight:600}.m{color:#6f9bb0}
button{background:#4c0b1c;color:#ffb3c1;border:1px solid #ff4d6d;border-radius:6px;padding:8px 14px;font-weight:700;cursor:pointer}a{color:#67e8f9}</style></head><body>
<h1>ACCESS LOG</h1><p class="m">Everyone uses the same password, so people are told apart by device (a browser on a phone or laptop). City comes from the internet connection and can be approximate. <a href="/">← back to the terminal</a></p>
<div class="k"><div>Devices ever signed in<b>${D.length}</b></div><div>Active in last 7 days<b>${active7}</b></div><div>Sign-ins logged<b>${L.length}</b></div><div>Wrong-password attempts<b>${F.length}</b></div></div>
<p class="m">Places seen recently: ${esc(places.slice(0, 15).join(' · ')) || '—'}</p>
<h2>DEVICES</h2><table><tr><th>Device</th><th>Last seen</th><th>First seen</th><th>Where</th><th>Network</th><th>Sign-ins</th><th>Visits</th></tr>
${D.map(([id, d]) => row([esc(d.device) + ` <span class="m">#${esc(id.slice(0, 6))}</span>`, fmtIst(d.last), fmtIst(d.first), esc([d.city, d.country].filter(Boolean).join(', ')), esc(d.net), d.logins, d.visits])).join('') || '<tr><td colspan=7 class="m">No sign-ins yet.</td></tr>'}</table>
<h2>SIGN-INS (latest 100)</h2><table><tr><th>When (IST)</th><th>Device</th><th>Where</th><th>Network</th><th>Role</th></tr>
${L.slice(0, 100).map(x => row([fmtIst(x.at), esc(x.device) + ` <span class="m">#${esc((x.id || '').slice(0, 6))}</span>`, esc([x.city, x.region, x.country].filter(Boolean).join(', ')), esc(x.net), x.role === 'a' ? 'admin' : 'member'])).join('')}</table>
<h2>WRONG-PASSWORD ATTEMPTS (latest 100)</h2><table><tr><th>When (IST)</th><th>Device</th><th>Where</th><th>Network</th></tr>
${F.slice(0, 100).map(x => row([fmtIst(x.at), esc(x.device), esc([x.city, x.region, x.country].filter(Boolean).join(', ')), esc(x.net)])).join('') || '<tr><td colspan=4 class="m">None.</td></tr>'}</table>
<h2>SIGN EVERYONE OUT</h2><p class="m">Ends every session, including yours. Use it after changing the password so old sessions can't stay in.</p>
<form method="post" action="/admin/signout-all" onsubmit="return confirm('Sign out every device now?')"><button>Sign out all devices</button></form></body></html>`;
}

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

// ---------------------------------------------------------------- hourly NSE snapshot (market hours)
// Index levels and company filings from NSE; live stock prices from Yahoo Finance's NSE quotes.
const r2 = x => x == null || isNaN(x) ? null : Math.round(x * 100) / 100;
const WATCH = ['NIFTY 50', 'NIFTY MIDCAP 150', 'NIFTY SMALLCAP 250', 'NIFTY MICROCAP 250', 'INDIA VIX'];
async function collectLive(env) {
  const uniRes = await env.ASSETS.fetch(new Request('https://assets.local/data/syms.json'));
  const uni = uniRes.ok ? Object.fromEntries(await uniRes.json()) : {};
  const H = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', Accept: 'application/json', Referer: 'https://www.nseindia.com/' };
  const idx = {}; let filings = [];
  try { const j = await (await fetch('https://www.nseindia.com/api/allIndices', { headers: H })).json(); for (const x of j.data || []) if (WATCH.includes(x.index)) idx[x.index] = { last: x.last, ch: x.percentChange }; } catch (e) { }
  try {
    const j = await (await fetch('https://www.nseindia.com/api/corporate-announcements?index=equities', { headers: H })).json();
    const skip = /trading window|newspaper|loss of share|duplicate share|certificate|74\(5\)|compliance|closure of|ESOP|ESOS|allotment of equity shares under|change in.*(address|email)|reg\. 39/i;
    filings = (Array.isArray(j) ? j : []).filter(x => uni[x.symbol] && !skip.test((x.desc || '') + ' ' + (x.attchmntText || '').slice(0, 120))).slice(0, 150).map(x => {
      const d = new Date(String(x.an_dt || '').replace(/(\d+)-(\w+)-(\d+) /, '$2 $1 $3 ') + ' GMT+0530');
      return { t: `${x.symbol}: ${x.desc}`, s: (x.attchmntText || '').slice(0, 300), u: x.attchmntFile || 'https://www.nseindia.com/companies-listing/corporate-filings-announcements', d: isNaN(d) ? new Date().toISOString() : d.toISOString(), src: 'NSE filing', sec: 'Announcements',
        c: /financial result|results/i.test(x.desc) ? 'Results' : 'Corporate', tone: 'neu', sy: [[x.symbol, uni[x.symbol]]],
        imp: /result|outcome of board|acquisition|award|order|bagging|merger|scheme of arrangement|fund raising|preferential|QIP|buyback|bonus|split/i.test(x.desc) ? 4 : 2 };
    });
  } catch (e) { }
  // live stock prices: Yahoo Finance's NSE quotes (real-time per Yahoo), 20 stocks per call
  const s = {}; let ts = 0, yErr = '';
  const syms = Object.keys(uni), batches = [];
  for (let i = 0; i < syms.length; i += 20) batches.push(syms.slice(i, i + 20));
  await Promise.all(batches.map(async (b, k) => {
    const u = `https://query${1 + k % 2}.finance.yahoo.com/v7/finance/spark?range=1d&interval=1d&symbols=` + b.map(x => encodeURIComponent(x) + '.NS').join(',');
    try {
      const r = await fetch(u, { headers: { 'User-Agent': H['User-Agent'], Accept: 'application/json' } }); if (!r.ok) { yErr = 'Yahoo HTTP ' + r.status; return; }
      for (const x of ((await r.json()).spark || {}).result || []) {
        const m = ((x.response || [])[0] || {}).meta || {}, sym = (x.symbol || '').slice(0, -3), px = m.regularMarketPrice, pc = m.chartPreviousClose || m.previousClose;
        if (uni[sym] && px) { s[sym] = { i: uni[sym], px: r2(px), pc: r2(pc), ch: pc ? r2((px / pc - 1) * 100) : null, hi: r2(m.regularMarketDayHigh), lo: r2(m.regularMarketDayLow), v: m.regularMarketVolume ?? null }; ts = Math.max(ts, m.regularMarketTime || 0); }
      }
    } catch (e) { yErr = String(e.message || e).slice(0, 80); }
  }));
  const n = Object.keys(s).length;
  await env.STORE.put('live-status', JSON.stringify({ at: new Date().toISOString(), stocks: n, indices: Object.keys(idx).length, filings: filings.length, yahooError: yErr || null }));
  if (n < 100 && !Object.keys(idx).length && !filings.length) throw new Error('no live data: ' + (yErr || 'NSE silent'));
  const tIst = new Date(((ts || Date.now() / 1000) * 1000) + 5.5 * 3600e3);
  const out = { t: tIst.toISOString().replace('Z', '+05:30'), date: tIst.toISOString().slice(0, 10), fetched: new Date().toISOString(), n, idx, s, filings, src: 'yahoo+nse' };
  await env.STORE.put('live.json', JSON.stringify(out));
  return out;
}
async function liveOrGithub(env) { try { return await collectLive(env); } catch (e) { await env.STORE.put('live-error', String(e.message || e)); return dispatch(env, 'intraday.yml'); } }

// ---------------------------------------------------------------- schedule
function ist(d = new Date()) { const t = new Date(d.getTime() + 5.5 * 3600e3); return { h: t.getUTCHours(), m: t.getUTCMinutes(), wd: t.getUTCDay() }; }
async function onSchedule(env, when) {
  const { h, m, wd } = ist(when), weekday = wd >= 1 && wd <= 5, at = (H, M) => h === H && m >= M && m < M + 5;
  const jobs = [collectNews(env)];
  const dep = env.DEPLOY_ID || 'x';
  if ((await env.STORE.get('live-selftest')) !== dep) { await env.STORE.put('live-selftest', dep); jobs.push(collectLive(env).catch(e => env.STORE.put('live-status', JSON.stringify({ at: new Date().toISOString(), error: String(e.message || e) })))); }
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
      const info = who(req);
      // ignore stray spaces/new lines from copy-paste
      const isAdmin = env.ADMIN_PASSWORD && safeEq(pw, String(env.ADMIN_PASSWORD).trim());
      if (!isAdmin && !safeEq(pw, String(env.SITE_PASSWORD).trim())) {
        ctx.waitUntil(logEvent(env, 'login-fails', { at: new Date().toISOString(), ...info }, 300));
        await new Promise(r => setTimeout(r, 600)); return html(LOGIN('Wrong password.'), 401);
      }
      const role = isAdmin ? 'a' : 'u', exp = Math.floor(Date.now() / 1000) + 30 * DAY;
      const id = cookie(req, 'nt_dev') || crypto.randomUUID().replace(/-/g, '');
      ctx.waitUntil(Promise.all([logEvent(env, 'logins', { at: new Date().toISOString(), id, role, ...info }), touchDevice(env, id, info, true)]));
      const h = new Headers({ Location: isAdmin ? '/admin' : '/' });
      h.append('Set-Cookie', `${COOKIE}=${await token(env, exp, role)}; Path=/; Max-Age=${30 * DAY}; HttpOnly; Secure; SameSite=Lax`);
      h.append('Set-Cookie', `nt_dev=${id}; Path=/; Max-Age=${400 * DAY}; HttpOnly; Secure; SameSite=Lax`);
      return new Response(null, { status: 303, headers: h });
    }
    if (p === '/logout') return new Response(null, { status: 303, headers: { Location: '/', 'Set-Cookie': `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax` } });
    const role = await authed(req, env);
    if (!role) {
      if (p.startsWith('/api/') || p.endsWith('.json')) return json({ error: 'login required' }, 401);
      return html(LOGIN());
    }
    if (p === '/admin') return role === 'a' ? html(await adminPage(env)) : html(LOGIN('The access log needs the admin password.'), 403);
    if (p === '/admin/signout-all' && req.method === 'POST' && role === 'a') {
      await env.STORE.put('session-epoch', String(Date.now()));
      return new Response(null, { status: 303, headers: { Location: '/', 'Set-Cookie': `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax` } });
    }
    if (p === '/' || p === '/index.html') ctx.waitUntil(touchDevice(env, cookie(req, 'nt_dev'), who(req), false));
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
      if (open) {
        try { const l = await collectLive(env); if (l.n >= 100) { ctx.waitUntil(collectNews(env)); return json({ ok: true, started: ['live'], done: true, n: l.n, at: new Date().toISOString() }); } } catch (e) { /* fall back to GitHub */ }
      }
      const wf = open ? ['update.yml', 'intraday.yml'] : ['update.yml'];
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
