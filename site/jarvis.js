/* J.A.R.V.I.S. layer: briefing, live news wire, voice commands, command palette, boot */
'use strict';
Chart.defaults.color = '#6f9bb0';
Chart.defaults.font.family = "'Rajdhani', system-ui, sans-serif";
Chart.defaults.font.size = 12;

// ------------------------------------------------------------------ settings
const pref = (k, d) => { try { const v = localStorage.getItem('nt-' + k); return v == null ? d : v === '1'; } catch (e) { return d; } };
const setPref = (k, v) => { try { localStorage.setItem('nt-' + k, v ? '1' : '0'); } catch (e) { } };
$('#setVoice').checked = pref('voice', true); $('#setBoot').checked = pref('brief', true);
$('#setVoice').onchange = e => setPref('voice', e.target.checked);
$('#setBoot').onchange = e => setPref('brief', e.target.checked);

function openTab(t) { const b = document.querySelector(`#tabs button[data-t="${t}"]`); if (b) b.click(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
function setSeg(id, key, v) { const b = document.querySelector(`#${id} button[data-v="${v}"]`); if (!b) return; document.querySelectorAll(`#${id} button`).forEach(x => x.classList.remove('on')); b.classList.add('on'); st[key] = v; }
function showBriefing(force) { if (force || pref('brief', true)) openTab('brief'); }
let firstLoad = true;
window.onDataLoaded = ({ fresh }) => { applyLive(); if (NEWS.items.length) { NEWS.items.forEach(tagItem); renderTicker(); } if (firstLoad) { firstLoad = false; endBoot(); if (!location.hash || location.hash === '#brief') showBriefing(); } else if (fresh) showBriefing(); if (st.view === 'brief') renderBrief(); };

// ------------------------------------------------------------------ NEWS
let NEWS = { items: [], sources: [] }, newsAt = 0, newsErr = '';
const seen = new Set(JSON.parse((() => { try { return localStorage.getItem('nt-seen') || '[]'; } catch (e) { return '[]'; } })()));
const nst = { c: '', tone: '', mine: false, q: '' };
const NEWS_MS = 5 * 60 * 1000;
let nextNews = Date.now() + NEWS_MS;
// Hosted behind the Cloudflare Worker, everything is same-origin; the old github.io copy reads the news branch.
const ON_WORKER = (!/github\.io$/.test(location.hostname) && location.protocol === 'https:') || location.port === '8787';   // 8787 = local Worker test
const newsURL = () => ON_WORKER ? '/news.json' : `https://raw.githubusercontent.com/${cfg.repo || 'ntacostar/nse-terminal'}/news/news.json`;

// ---- headline tagging (category, tone, importance, stocks named) — runs here so the Worker stays light
const NCAT_RE = [
  ['Policy', /\bRBI\b|\bSEBI\b|government|ministry|cabinet|policy|budget|\bGST\b|tariff|\bduty\b|\bPLI\b|regulat|notification|circular|repo rate|monetary|fiscal|subsid|ban\b|export curb|import curb|\bCCI\b/i],
  ['Funds & Flows', /\bFIIs?\b|\bFPIs?\b|\bDIIs?\b|mutual funds?|\bMFs?\b|block deal|bulk deal|stake|\bSIP\b|\bAMFI\b|inflow|outflow|promoter|pledge|\bOFS\b|\bQIP\b|buys? shares|sells? shares|offloads?|picks up/i],
  ['Results', /\bQ[1-4]\b|results?|net profit|profit|revenue|earnings|EBITDA|margin|guidance|PAT\b/i],
  ['Corporate', /\border\b|orders|contract|wins|bags|acquisition|acquire|merger|demerger|\bIPO\b|listing|launch|approval|USFDA|capex|expansion|plant|dividend|bonus|split|buyback|rating/i],
  ['Global', /\bFed\b|US |Wall Street|China|global|crude|Brent|dollar|Treasury|Europe|Japan|geopolit/i],
  ['Markets', /Sensex|Nifty|market|smallcap|midcap|rupee|stocks? to (buy|watch)|gainers|losers|rally|sell-?off/i]];
const POS_RE = /\b(?:surge|soar|jump|rall(?:y|ies)|gain|rise|rises|climb|record high|wins|bags|upgrade|beats|approval|boost|strong|robust|buy\b|bullish|outperform|top gainer|hits 52-week high|upper circuit|order win|raises stake|hikes stake)/gi;
const NEG_RE = /\b(?:fall|falls|slump|plunge|crash|tumble|slide|decline|drop|cut\b|downgrade|probe|penalty|fine\b|loss|weak|miss|sell-?off|bearish|underperform|raid|default|resign|exit|lower circuit|52-week low|ban\b|pledge|offload|trims stake)/gi;
const UPM = /\b(up|rise[sn]?|jump(s|ed)?|climb(s|ed)?|gain(s|ed)?|surge[sd]?|rall(y|ies|ied)|soar(s|ed)?|zoom(s|ed)?)\s+(over\s+|nearly\s+|about\s+)?\d+(\.\d+)?\s?%/i;
const DNM = /\b(down|fall(s|en)?|fell|drop(s|ped)?|slump(s|ed)?|crash(es|ed)?|plunge[sd]?|tumble[sd]?|sink(s)?|sank|slide[sd]?|tank(s|ed)?)\s+(over\s+|nearly\s+|about\s+)?\d+(\.\d+)?\s?%/i;
const STOPSYM = new Set('STAR CLEAN RAIN GLAND SAFARI TIMEX CERA QUESS ROUTE SKIPPER SUBROS ACE TI SIS NCC BLS EPL FSL IGL IEX KEC KSB MGL PTC RBA SCI AVL OMNI TARC ICIL APOLLO CENTUM MOIL MMTC IFCI IDBI NAVA ATUL CESC'.split(' '));
const GEN_RE = /\b(industries|india|technologies|technology|limited|ltd|enterprises|solutions|services|systems|company|corporation|corp|holdings|international|the|and|of|co|engineering|infrastructure|products)\b/gi;
const reEsc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
let UNI = null;
function newsUniverse() {
  if (UNI && UNI.n === S.length) return UNI.list;
  const core = n => n.replace(GEN_RE, ' ').replace(/[^A-Za-z0-9&' ]/g, ' ').replace(/\s+/g, ' ').trim();
  const cores = S.map(r => core(r.n)), first = {};
  cores.forEach(c => { if (c) { const f = c.split(' ')[0].toLowerCase(); first[f] = (first[f] || 0) + 1; } });
  const list = S.map((r, k) => {
    let c = cores[k]; if (c && first[c.split(' ')[0].toLowerCase()] > 1) c = r.n.replace(/\s+(Ltd\.?|Limited)$/i, '');
    const pats = []; if (c && c.length >= 6) pats.push(new RegExp('\\b' + reEsc(c) + '\\b'));
    if (r.sym.length >= 5 && /^[A-Z]+$/.test(r.sym) && !STOPSYM.has(r.sym)) pats.push(new RegExp('\\b' + r.sym + '\\b'));
    return [r.sym, r.i, pats];
  }).filter(x => x[2].length);
  UNI = { n: S.length, list }; return list;
}
function tagItem(it) {
  if (it.c && it.imp && (it.src === 'NSE filing' || it._u)) return it;
  it._u = S.length > 0;
  const text = it.t + ' . ' + (it.s || '');
  let c = (NCAT_RE.find(([, re]) => re.test(it.t)) || NCAT_RE.find(([, re]) => re.test(text)) || ['Markets'])[0];
  if (/^(RBI|SEBI|PIB)$/.test(it.src)) c = 'Policy';
  let pos = (it.t.match(POS_RE) || []).length, neg = (it.t.match(NEG_RE) || []).length;
  const u = UPM.test(it.t), d = DNM.test(it.t); if (u && !d) pos += 2; else if (d && !u) neg += 2;
  let sy = S.length ? newsUniverse().filter(([, , p]) => p.some(re => re.test(it.t))).slice(0, 4).map(([s, i]) => [s, i]) : [];
  let imp = 1 + (sy.length ? 2 : 0) + (c === 'Policy' ? 2 : /Funds|Results/.test(c) ? 1 : 0) + (/\bRBI\b|\bSEBI\b|repo|budget|tariff|block deal|bulk deal|stake|order|upper circuit|lower circuit|record|crash|surge|plunge/i.test(it.t) ? 1 : 0);
  if (/recovery certificate|release order|notice of attachment|demand notice|settlement order|adjudication order|exemption order|order in the matter of|summons|show cause/i.test(it.t)) { imp = 1; sy = []; }
  return Object.assign(it, { c, tone: pos > neg ? 'pos' : neg > pos ? 'neg' : 'neu', sy, imp: Math.min(imp, 5) });
}
const ago = d => { const m = Math.round((Date.now() - new Date(d)) / 60000); return m < 1 ? 'now' : m < 60 ? m + 'm' : m < 1440 ? Math.floor(m / 60) + 'h' : Math.floor(m / 1440) + 'd'; };
const nkey = it => it.u || it.t;
async function loadNews() {
  nextNews = Date.now() + NEWS_MS;
  try {
    const r = await fetch(newsURL() + '?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) throw new Error('news ' + r.status);
    const j = await r.json();
    const fresh = NEWS.items.length && j.items.filter(it => !NEWS.items.some(o => nkey(o) === nkey(it)));
    j.items = (j.items || []).map(tagItem);
    if (LIVE && LIVE.filings) { const have = new Set(j.items.map(x => x.u)); LIVE.filings.forEach(x => { if (!have.has(x.u)) j.items.push(x); }); j.items.sort((a, b) => String(b.d).localeCompare(String(a.d))); }
    NEWS = j; newsAt = Date.now(); newsErr = '';
    if (!seen.size) NEWS.items.forEach(it => seen.add(nkey(it)));
    renderTicker();
    if (st.view === 'news') renderNews(); if (st.view === 'brief') renderBrief();
    if (fresh && fresh.length) { const big = fresh.filter(x => x.imp >= 4); toast(`${fresh.length} new headline${fresh.length > 1 ? 's' : ''} on the wire${big.length ? ': ' + big[0].t : ''}`, 6000); }
  } catch (e) { newsErr = e.message; if (st.view === 'news') renderNews(); }
}
function markSeen() { NEWS.items.forEach(it => seen.add(nkey(it))); try { localStorage.setItem('nt-seen', JSON.stringify([...seen].slice(-1500))); } catch (e) { } }
function renderTicker() {
  const L = NEWS.items.filter(x => x.imp >= 3).slice(0, 40);
  $('#ticker').innerHTML = (L.length ? L : NEWS.items.slice(0, 30)).map((x, i) => `<span data-i="${i}"><b>${esc(x.c.toUpperCase())}</b>${esc(x.t)}${(x.sy || []).length ? ' · ' + x.sy.map(s => esc(s[0])).join(', ') : ''}</span>`).join('') || 'No headlines yet.';
  $('#ticker').onclick = e => { const sp = e.target.closest('span[data-i]'); if (!sp) return; const x = (L.length ? L : NEWS.items)[+sp.dataset.i]; if (x && x.sy && x.sy[0]) select(x.sy[0][0], true); else if (x) window.open(x.u, '_blank', 'noopener'); };
}
setInterval(() => { if (Date.now() >= nextNews && !document.hidden) loadNews(); if (st.view === 'news') { const el = $('#newsCd'); if (el) { const l = Math.max(0, nextNews - Date.now()); el.textContent = `${Math.floor(l / 60000)}:${String(Math.floor(l / 1000) % 60).padStart(2, '0')}`; } } }, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - newsAt > 60000) loadNews(); });

const stem = w => w.toLowerCase().replace(/(ies)$/, 'y').replace(/(es|s)$/, '');
function newsMatch(x, q) { if (!q) return true; const hay = (x.t + ' ' + (x.s || '') + ' ' + (x.sy || []).map(s => s[0]).join(' ')).toLowerCase(); return q.toLowerCase().split(/\s+/).filter(w => w.length > 1).every(w => hay.includes(stem(w))); }
const NCATS = ['Policy', 'Funds & Flows', 'Results', 'Corporate', 'Global', 'Markets'];
function newsItemHTML(x) {
  const isNew = !seen.has(nkey(x));
  return `<div class="nitem imp${x.imp}"><div class="tm">${ago(x.d)}<br>${new Date(x.d).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}</div><div>
    <a href="${esc(x.u)}" target="_blank" rel="noopener">${isNew ? '<span class="newdot">NEW </span>' : ''}${esc(x.t)}</a>
    ${x.s ? `<div class="sum">${esc(x.s.slice(0, 220))}${x.s.length > 220 ? '…' : ''}</div>` : ''}
    <div class="meta"><span class="badge ${esc(x.c.split(' ')[0])}">${esc(x.c)}</span><span class="dot ${x.tone}" title="${x.tone === 'pos' ? 'Positive tone' : x.tone === 'neg' ? 'Negative tone' : 'Neutral'}"></span><span>${esc(x.src)}${x.sec ? ' · ' + esc(x.sec) : ''}</span>
    ${'★'.repeat(Math.max(0, x.imp - 2))}${(x.sy || []).map(s => `<span class="tag ${s[1]}" style="cursor:pointer" data-sym="${esc(s[0])}">${esc(s[0])}</span>`).join('')}</div></div></div>`;
}
function bindSyms(el) { el.querySelectorAll('[data-sym]').forEach(t => t.onclick = e => { e.preventDefault(); select(t.dataset.sym, true); }); }
function renderNews() {
  const v = $('#v-news'); const q = nst.q.toLowerCase();
  const L = NEWS.items.filter(x => (!nst.c || x.c === nst.c) && (!nst.tone || x.tone === nst.tone) && (!nst.mine || (x.sy || []).length) && newsMatch(x, q));
  const cnt = c => NEWS.items.filter(x => x.c === c).length;
  const ok = (NEWS.sources || []).filter(s => s.n > 0), bad = (NEWS.sources || []).filter(s => !s.n);
  v.innerHTML = `<div class="insights"><h2>LIVE NEWS WIRE</h2><ul>
    <li>${NEWS.items.length} headlines from the last 3 days · wire refreshed ${NEWS.generated ? ago(NEWS.generated) + ' ago' : '—'} · next check in <b id="newsCd">—</b> ${newsErr ? `<span class="stale">(${esc(newsErr)})</span>` : ''}</li>
    <li>Sources live: ${ok.map(s => esc(s.src + (s.sec ? ' ' + s.sec : ''))).join(', ') || '—'}${bad.length ? ` · <span class="mut">silent: ${bad.map(s => esc(s.src + ' ' + s.sec)).join(', ')}</span>` : ''}</li>
    <li>Stock tags link to the terminal. ★ marks headlines most likely to move prices: policy moves, fund flows, results, orders, stake sales.</li></ul></div>
  <div class="newsbar"><button class="chip ${!nst.c ? 'on' : ''}" data-c="">All ${NEWS.items.length}</button>${NCATS.map(c => `<button class="chip ${nst.c === c ? 'on' : ''}" data-c="${c}">${c} ${cnt(c)}</button>`).join('')}</div>
  <div class="newsbar"><button class="chip ${nst.mine ? 'on' : ''}" id="nMine">Only my 500 stocks</button><button class="chip ${nst.tone === 'pos' ? 'on' : ''}" data-t="pos">▲ Positive</button><button class="chip ${nst.tone === 'neg' ? 'on' : ''}" data-t="neg">▼ Negative</button>
    <input id="nQ" placeholder="Search headlines…" value="${esc(nst.q)}" style="background:#04111b;color:var(--text);border:1px solid var(--line);border-radius:14px;padding:5px 12px;font:600 13px var(--sans);min-width:220px">
    <button class="btn ghost" id="nNow">⟳ Check now</button></div>
  <div class="card">${L.slice(0, 300).map(newsItemHTML).join('') || '<div class="empty">No headlines match.</div>'}</div>`;
  v.querySelectorAll('[data-c]').forEach(b => b.onclick = () => { nst.c = b.dataset.c; renderNews(); });
  v.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { nst.tone = nst.tone === b.dataset.t ? '' : b.dataset.t; renderNews(); });
  $('#nMine').onclick = () => { nst.mine = !nst.mine; renderNews(); };
  $('#nQ').oninput = e => { nst.q = e.target.value; clearTimeout(renderNews._t); renderNews._t = setTimeout(() => { renderNews(); const i = $('#nQ'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 350); };
  $('#nNow').onclick = loadNews;
  bindSyms(v);
  setTimeout(markSeen, 4000);
}

// ------------------------------------------------------------------ BRIEFING
const crore = v => '₹' + (Math.abs(v) >= 100 ? Math.round(v).toLocaleString('en-IN') : v.toFixed(1)) + ' cr';
function briefData() {
  const ok = S.filter(r => r.r1 != null);
  const up = ok.slice().sort((a, b) => b.r1 - a.r1), dn = ok.slice().sort((a, b) => a.r1 - b.r1);
  const big = ok.filter(r => Math.abs(r.r1) >= 8).sort((a, b) => Math.abs(b.r1) - Math.abs(a.r1));
  const shock = ok.filter(r => r.vr >= 3).sort((a, b) => b.vr - a.vr);
  const lastD = DL.length ? DL.reduce((m, x) => x.d > m ? x.d : m, DL[0].d) : null;
  const recent = DL.filter(x => lastD && x.d >= isoBack(lastD, 3));
  const dealsU = recent.filter(x => x.u).sort((a, b) => b.val - a.val);
  const instU = dealsU.filter(x => INSTCATS.includes(x.cat));
  const dealsAll = recent.slice().sort((a, b) => b.val - a.val);
  const highs = ok.filter(r => r.nh), lows = ok.filter(r => r.nl);
  const ownUp = S.filter(r => r.dfpi != null || r.dmf != null).map(r => ({ ...r, inst: (r.dfpi || 0) + (r.dmf || 0) })).sort((a, b) => b.inst - a.inst);
  const fd = (MK.fiidii || [])[0];
  const br = (MK.breadth || []).slice(-1)[0] || {};
  const ix = n => (MK.indices || []).find(x => x.name === n) || {};
  const news = NEWS.items.filter(x => x.imp >= 4 && Date.now() - new Date(x.d) < 36 * 36e5).slice(0, 10);
  return { ok, up, dn, big, shock, lastD, dealsU, instU, dealsAll, highs, lows, ownUp, fd, br, sc: ix('Nifty Smallcap 250'), mc: ix('Nifty Microcap 250'), n50: ix('Nifty 50'), vix: ix('India VIX'), news };
}
function isoBack(d, n) { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() - n); return t.toISOString().slice(0, 10); }
function briefSpeech(B) {
  const p = [];
  const dir = v => v >= 0 ? `up ${v.toFixed(1)} percent` : `down ${(-v).toFixed(1)} percent`;
  if (B.sc.r1 != null) p.push(`Smallcap 250 closed ${dir(B.sc.r1)}, Microcap 250 ${dir(B.mc.r1 ?? 0)}, against the Nifty ${dir(B.n50.r1 ?? 0)}.`);
  if (B.br.S) p.push(`${B.br.S.adv} smallcaps advanced and ${B.br.S.dec} declined.`);
  if (B.up[0]) p.push(`Top gainer is ${B.up[0].n.replace(/ Ltd\.?| Limited/i, '')}, ${dir(B.up[0].r1)}. Worst is ${B.dn[0].n.replace(/ Ltd\.?| Limited/i, '')}, ${dir(B.dn[0].r1)}.`);
  if (B.shock.length) p.push(`${B.shock.length} stocks traded at three times normal volume or more, led by ${B.shock[0].sym}.`);
  if (B.instU[0]) { const x = B.instU[0]; p.push(`Biggest institutional deal: ${x.who} ${x.side === 'B' ? 'bought' : 'sold'} ${x.sym} worth ${Math.round(x.val)} crore.`); }
  if (B.fd && B.fd.FII) p.push(`FIIs were net ${B.fd.FII.net >= 0 ? 'buyers' : 'sellers'} of ${Math.abs(Math.round(B.fd.FII.net))} crore in cash; DIIs net ${B.fd.DII.net >= 0 ? 'bought' : 'sold'} ${Math.abs(Math.round(B.fd.DII.net))} crore.`);
  if (B.news[0]) p.push(`Top headline: ${B.news[0].t}.`);
  return p.join(' ');
}
function renderBrief() {
  const v = $('#v-brief');
  if (!S.length) { v.innerHTML = '<div class="empty">Loading market data…</div>'; return; }
  const B = briefData();
  const hr = new Date().toLocaleString('en-IN', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' });
  const greet = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
  const A = [];
  const a = (k, html, cls_, sym) => A.push(`<div class="alert ${cls_ || ''}" ${sym ? `data-sym="${esc(sym)}"` : ''}><b class="k">${k}</b>${html}</div>`);
  if (B.up[0]) a('Top gainer', `<b>${esc(B.up[0].sym)}</b> ${esc(B.up[0].n)} <b class="up">${fmt(B.up[0].r1)}</b>${B.up[0].vr ? ` on ${B.up[0].vr.toFixed(1)}× volume` : ''}`, 'pos', B.up[0].sym);
  if (B.dn[0]) a('Top loser', `<b>${esc(B.dn[0].sym)}</b> ${esc(B.dn[0].n)} <b class="down">${fmt(B.dn[0].r1)}</b>${B.dn[0].vr ? ` on ${B.dn[0].vr.toFixed(1)}× volume` : ''}`, 'neg', B.dn[0].sym);
  if (B.big.length) a('Big moves (±8% or more)', `${B.big.length} stocks: ${B.big.slice(0, 6).map(r => `<span class="${cls(r.r1)}">${esc(r.sym)} ${fmt(r.r1, 0)}</span>`).join(', ')}`, 'hi');
  if (B.shock[0]) a('Volume shock', `<b>${esc(B.shock[0].sym)}</b> traded <b>${B.shock[0].vr.toFixed(1)}×</b> its 20-day volume (${fmt(B.shock[0].r1)}). ${B.shock.length - 1} more above 3×.`, 'hi', B.shock[0].sym);
  if (B.instU[0]) { const x = B.instU[0]; a('Largest institutional deal', `<b>${esc(x.who)}</b> ${x.side === 'B' ? '<span class="up">bought</span>' : '<span class="down">sold</span>'} <b>${esc(x.sym)}</b> · ${crore(x.val)} @ ₹${fnum(x.px, 1)} (${x.t}, ${x.d.slice(5)})`, x.side === 'B' ? 'pos' : 'neg', x.sym); }
  else if (B.dealsU[0]) { const x = B.dealsU[0]; a('Largest bulk/block deal', `<b>${esc(x.who)}</b> ${x.side === 'B' ? 'bought' : 'sold'} <b>${esc(x.sym)}</b> · ${crore(x.val)}`, '', x.sym); }
  if (B.fd && B.fd.FII) a('FII / DII cash', `FII <b class="${cls(B.fd.FII.net)}">${crore(B.fd.FII.net)}</b> · DII <b class="${cls(B.fd.DII.net)}">${crore(B.fd.DII.net)}</b> <span class="mut">(${fdate(B.fd.d)})</span>`, Math.abs(B.fd.FII.net) > 3000 ? 'hi' : '');
  if (B.br.S) { const s = B.br.S; a('Breadth · Smallcap 250', `<span class="up">${s.adv} up</span> / <span class="down">${s.dec} down</span> · ${s.a50 != null ? s.a50.toFixed(0) + '% above 50-DMA' : ''}${s.a50 >= 70 ? ' — <b>overheated</b>' : s.a50 <= 20 ? ' — <b>washed out</b>' : ''}`, s.a50 >= 70 || s.a50 <= 20 ? 'hi' : ''); }
  a('52-week extremes', `<span class="up">${B.highs.length} new highs</span>${B.highs.length ? ' (' + B.highs.slice(0, 5).map(r => esc(r.sym)).join(', ') + ')' : ''} · <span class="down">${B.lows.length} new lows</span>`);
  if (B.ownUp[0] && B.ownUp[0].inst > 0) a('Biggest institutional stake build (last quarter)', `<b>${esc(B.ownUp[0].sym)}</b> FPI+MF <b class="up">${fpp(B.ownUp[0].inst)}</b>; also ${B.ownUp.slice(1, 4).map(r => esc(r.sym) + ' ' + fpp(r.inst)).join(', ')}`, 'pos', B.ownUp[0].sym);
  if (B.news[0]) a('Top headline', `${esc(B.news[0].t)} <span class="mut">· ${esc(B.news[0].src)}, ${ago(B.news[0].d)} ago</span>`, 'hi', (B.news[0].sy || [])[0] ? B.news[0].sy[0][0] : '');
  const row = (r, k = 'r1') => `<div class="row" data-sym="${esc(r.sym)}"><span class="a"><b style="font-family:var(--mono)">${esc(r.sym)}</b><span class="tag ${r.i}">${r.i === 'S' ? 'SC' : 'MC'}</span> <span class="mut">${esc(r.s)}</span></span><span class="b ${cls(r[k])}">${fmt(r[k])}</span></div>`;
  const deal = x => `<div class="row" data-sym="${esc(x.sym)}"><span class="a"><span class="pill ${x.side === 'B' ? 'b' : 's'}">${x.side === 'B' ? 'BUY' : 'SELL'}</span> <b style="font-family:var(--mono)">${esc(x.sym)}</b> <span class="mut" title="${esc(x.who)}">${esc(x.who)}</span></span><span class="b">${crore(x.val)}</span></div>`;
  v.innerHTML = `
  <div class="hero"><div class="reactor mid"><i></i><i></i><i></i><b></b></div><div>
    <h1>${greet}. Here is your briefing.</h1>
    <p>${esc(briefSpeech(B))}</p>
    <div class="acts"><button class="btn accent" id="bSpeak">🔊 Read it to me</button><button class="btn" id="bTalk">🎙 Give a command</button><button class="btn ghost" id="bNews">Open the news wire →</button></div>
    <div class="mut" style="font-size:12.5px;margin-top:6px">Prices as of ${fdate(META.asof)} close · news wire ${NEWS.generated ? ago(NEWS.generated) + ' old' : 'loading'}</div></div></div>
  <div class="alerts">${A.join('')}</div>
  <div class="grid3">
    <div class="card"><h2>Top gainers · 1D</h2><div class="mini">${B.up.slice(0, 10).map(r => row(r)).join('')}</div></div>
    <div class="card"><h2>Top losers · 1D</h2><div class="mini">${B.dn.slice(0, 10).map(r => row(r)).join('')}</div></div>
    <div class="card"><h2>Volume shocks</h2><div class="mini">${B.shock.slice(0, 10).map(r => `<div class="row" data-sym="${esc(r.sym)}"><span class="a"><b style="font-family:var(--mono)">${esc(r.sym)}</b> <span class="${cls(r.r1)}">${fmt(r.r1)}</span></span><span class="b">${r.vr.toFixed(1)}× · ${r.dp != null ? r.dp.toFixed(0) + '% deliv' : ''}</span></div>`).join('') || '<div class="mut">Nothing above 3× today.</div>'}</div></div>
  </div>
  <div class="grid2">
    <div class="card"><h2>Biggest bulk &amp; block deals · your 500</h2><div class="d">Last few sessions to ${fdate(B.lastD)}, by value</div><div class="mini">${B.dealsU.slice(0, 10).map(deal).join('') || '<div class="mut">No deals in these stocks in the last few sessions.</div>'}</div></div>
    <div class="card"><h2>Biggest deals · all NSE</h2><div class="d">The largest negotiated and bulk trades market-wide</div><div class="mini">${B.dealsAll.slice(0, 10).map(deal).join('')}</div></div>
  </div>
  <div class="grid2">
    <div class="card"><h2>Price-moving headlines</h2><div class="d">★ high-impact items from the last 36 hours</div>${B.news.slice(0, 6).map(newsItemHTML).join('') || '<div class="mut">Waiting for the news wire…</div>'}</div>
    <div class="card"><h2>Smart money: stake builds &amp; cuts</h2><div class="d">Change in FPI + MF holding last quarter (percentage points)</div><div class="mini">${B.ownUp.slice(0, 6).map(r => `<div class="row" data-sym="${esc(r.sym)}"><span class="a"><b style="font-family:var(--mono)">${esc(r.sym)}</b> <span class="mut">${esc(r.n)}</span></span><span class="b up">${fpp(r.inst)}</span></div>`).join('')}${B.ownUp.slice(-4).reverse().map(r => `<div class="row" data-sym="${esc(r.sym)}"><span class="a"><b style="font-family:var(--mono)">${esc(r.sym)}</b> <span class="mut">${esc(r.n)}</span></span><span class="b down">${fpp(r.inst)}</span></div>`).join('')}</div></div>
  </div>`;
  bindSyms(v);
  $('#bSpeak').onclick = () => say(briefSpeech(B), true);
  $('#bTalk').onclick = () => greetAndListen();
  $('#bNews').onclick = () => openTab('news');
}

// stock panel: takes the whole terminal column, links pinned on top, everything scrolls
const _select = select;
function closeDetail() { $('#detail').style.display = 'none'; $('#term').classList.remove('detail-open'); st.sel = null; renderTerm(); }
select = function (sym, scroll) {
  _select(sym, scroll);
  const box = $('#detail'), L = NEWS.items.filter(x => (x.sy || []).some(s => s[0] === sym)).slice(0, 8);
  $('#term').classList.add('detail-open');
  const links = box.querySelector('.links'), dh = box.querySelector('.dh');
  if (dh) {
    const back = document.createElement('button'); back.className = 'back'; back.textContent = '← All stocks'; back.onclick = closeDetail;
    dh.prepend(back);
    const x = dh.querySelector('.x'); if (x) x.onclick = closeDetail;
    const top = document.createElement('div'); top.className = 'dtop'; dh.before(top); top.append(dh); if (links) { top.append(links); links.classList.add('top'); }
  }
  box.scrollTop = 0;
  const sec = document.createElement('div'); sec.className = 'sec';
  sec.innerHTML = `<h4>News &amp; filings · last 3 days</h4>${L.length ? L.map(x => `<div class="hold"><a class="hn" href="${esc(x.u)}" target="_blank" rel="noopener" title="${esc(x.t)}" style="text-decoration:none"><span class="dot ${x.tone}"></span> ${esc(x.t)}</a><span class="hp mut">${ago(x.d)}</span></div>`).join('') : '<div class="mut">No headlines tagged to this stock.</div>'}`;
  box.appendChild(sec);
  if (innerWidth < 1150) $('#term').scrollIntoView({ behavior: 'smooth', block: 'start' });
};

// ------------------------------------------------------------------ VOICE
// Fast path: interim results + our own 0.7 s silence detector (Chrome otherwise waits ~2 s before "final"),
// five alternative transcripts scored against stocks and commands, and a per-browser memory of corrections
// so it learns how you pronounce names.
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let oneShot = false, rec = null, listening = false, wake = false, handled = false, silenceT = null, lastAlts = [], lastHeard = '';
const ALIAS_KEY = 'nt-voice-aliases';
const aliases = (() => { try { return JSON.parse(localStorage.getItem(ALIAS_KEY) || '{}'); } catch (e) { return {}; } })();
function saveAliases() { try { localStorage.setItem(ALIAS_KEY, JSON.stringify(aliases)); } catch (e) { } }
// Best-sounding voice the browser offers: Edge's "Natural" neural voices first (same voice as the greeting),
// then Google's online voices, then Apple's enhanced ones. Choice can be overridden in Settings.
const VOICE_RANK = [/Ryan.*Natural/i, /Thomas.*Natural/i, /Prabhat.*Natural/i, /(Online|Natural).*English \(United Kingdom\)/i, /Natural.*English/i, /Google UK English Male/i, /Daniel \(Enhanced\)|Arthur|Oliver \(Enhanced\)/i, /Google US English/i, /Daniel/i];
function pickVoice() {
  const vs = speechSynthesis.getVoices(); let pref = ''; try { pref = localStorage.getItem('nt-voice-name') || ''; } catch (e) { }
  if (pref) { const v = vs.find(x => x.name === pref); if (v) return v; }
  for (const re of VOICE_RANK) { const v = vs.find(x => re.test(x.name)); if (v) return v; }
  return vs.find(v => v.lang === 'en-GB') || vs.find(v => /^en/.test(v.lang));
}
// pre-recorded lines (neural voice, generated by the GitHub job) play instantly; fall back to the browser voice
const CLIPS = {};
['greet1', 'greet2', 'greet3', 'greet4', 'onit', 'again'].forEach(k => { const a = new Audio(`voice/${k}.mp3`); a.preload = 'auto'; a.onerror = () => { CLIPS[k] = null; }; CLIPS[k] = a; });
const CLIP_TEXT = { greet1: 'Hey boss, what can I help you with today?', greet2: 'Hey boss. What are we looking at today?', greet3: 'Morning, boss. What can I pull up for you?', greet4: 'Evening, boss. What do you need?', onit: 'On it, boss.', again: "Sorry boss, I didn't catch that. Say it again?" };
function playClip(k, then) {
  const a = CLIPS[k];
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  if (a && a.readyState >= 2) { a.currentTime = 0; a.onended = () => then && then(); a.play().catch(() => speakThen(CLIP_TEXT[k], then)); }
  else speakThen(CLIP_TEXT[k], then);
}
function speakThen(text, then) {
  if (!('speechSynthesis' in window)) { then && then(); return; }
  speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); const v = pickVoice(); if (v) u.voice = v; u.rate = 1.05;
  let done = false; const go = () => { if (!done) { done = true; then && then(); } };
  u.onend = go; u.onerror = go; setTimeout(go, 4000); speechSynthesis.speak(u);
}
function greetAndListen() {
  if (listening && !wake) { stopListening(); return; }
  oneShot = true; wake = false; try { rec && rec.abort(); } catch (e) { } rec = null;
  const h = +new Date().toLocaleString('en-IN', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' });
  const k = h >= 5 && h < 12 && Math.random() < .5 ? 'greet3' : h >= 18 && Math.random() < .4 ? 'greet4' : Math.random() < .75 ? 'greet1' : 'greet2';
  hud('Jarvis', '', CLIP_TEXT[k], true);
  playClip(k, () => listenOnce(true));
}
function say(text, force) {
  hud(null, null, text);
  if (!('speechSynthesis' in window) || (!force && !$('#setVoice').checked)) return;
  speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); const v = pickVoice(); if (v) u.voice = v; u.rate = 1.05; speechSynthesis.speak(u);
}
if ('speechSynthesis' in window) { speechSynthesis.getVoices(); speechSynthesis.onvoiceschanged = () => speechSynthesis.getVoices(); }
let actx;
function chirp(up) { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = up ? 880 : 520; o.type = 'sine'; g.gain.setValueAtTime(.08, actx.currentTime); g.gain.exponentialRampToValueAtTime(.0001, actx.currentTime + .14); o.connect(g).connect(actx.destination); o.start(); o.stop(actx.currentTime + .15); } catch (e) { } }
let hudT;
function hud(state, heard, reply, keep) {
  const h = $('#hud'); h.classList.remove('hidden');
  if (state != null) $('#hudState').textContent = state;
  if (heard != null) $('#hudHeard').textContent = heard;
  if (reply != null) $('#hudReply').textContent = reply;
  h.querySelector('.reactor').classList.toggle('listening', listening);
  $('#orb').classList.toggle('listening', listening);
  $('#hudTeach').classList.toggle('hidden', !lastHeard || listening);
  clearTimeout(hudT); if (!keep && !listening) hudT = setTimeout(() => { if (document.activeElement !== $('#teachIn')) h.classList.add('hidden'); }, 12000);
}
$('#hudClose').onclick = () => { $('#hud').classList.add('hidden'); stopListening(); };
function stopListening() { clearTimeout(silenceT); try { rec && rec.stop(); } catch (e) { } }
function finish(alts) {
  if (handled) return; handled = true; clearTimeout(silenceT);
  if (!wake) stopListening();
  listening = false; chirp(false);
  let list = alts.filter(Boolean);
  if (wake) list = list.filter(a => /\b(jarvis|jervis|jarvi|service|jarvas)\b/i.test(a)).map(a => a.replace(/^.*?\b(jarvis|jervis|jarvi|service|jarvas)\b[\s,]*/i, ''));
  if (!list.length) { handled = false; return; }
  if (!list[0].trim()) { handled = false; wake = false; oneShot = true; try { rec && rec.abort(); } catch (e) { } rec = null; setTimeout(greetAndListen, 150); return; }   // just "Jarvis": greet, then listen
  act(bestAlt(list));
}
function onResult(e) {
  const alts = [];
  let txt = '';
  for (let i = e.resultIndex; i < e.results.length; i++) txt += e.results[i][0].transcript;
  const last = e.results[e.results.length - 1];
  for (let k = 0; k < last.length; k++) alts.push((e.results.length > 1 ? Array.from(e.results).slice(e.resultIndex, -1).map(r => r[0].transcript).join(' ') + ' ' : '') + last[k].transcript);
  txt = txt.trim(); if (!txt) return;
  if (wake && !/\b(jarvis|jervis|jarvi|jarvas)\b/i.test(txt)) return;
  hud('Listening…', txt, '', true);
  clearTimeout(silenceT);
  if (last.isFinal) return finish(alts);
  silenceT = setTimeout(() => finish(alts.length ? alts : [txt]), 700);   // you stopped talking: act now
}
function makeRec(continuous) {
  const r = new SR(); r.lang = 'en-IN'; r.interimResults = true; r.maxAlternatives = 5; r.continuous = continuous;
  r.onresult = onResult;
  r.onerror = e => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { wake = false; $('#wakeChk').checked = false; listening = false; hud('Microphone blocked', '', 'Allow the microphone for this site (the icon in the address bar), then try again. Ctrl+K lets you type commands.'); }
    else if (e.error === 'no-speech' && !wake) { listening = false; hud('Standing by', '', 'I did not hear anything. Click Jarvis or press J and speak after the greeting.'); playClip('again'); }
  };
  r.onend = () => { listening = false; $('#orb').classList.remove('listening'); $('#hud .reactor').classList.remove('listening'); if (r === rec) { if (!wake) oneShot = false; if ($('#wakeChk').checked && !oneShot) setTimeout(startWake, 250); } };
  return r;
}
function listenOnce(fromGreeting) {
  if (!SR) { openPalette(); toast('Voice needs Chrome or Edge (or Safari). Type your command instead.', 6000); return; }
  try { rec && rec.abort(); } catch (e) { }
  if ('speechSynthesis' in window && !fromGreeting) speechSynthesis.cancel();
  wake = false; oneShot = true; handled = false; lastHeard = '';
  rec = makeRec(true);
  try { rec.start(); listening = true; chirp(true); hud('Listening…', '', fromGreeting ? null : '', true); } catch (e) { }
  setTimeout(() => { if (listening && !handled) stopListening(); }, 9000);
}
function startWake() { if (!SR || !$('#wakeChk').checked || oneShot) return; wake = true; handled = false; try { rec && rec.abort(); } catch (e) { } rec = makeRec(true); try { rec.start(); listening = true; $('#orb').classList.add('listening'); } catch (e) { } }
$('#orb').onclick = greetAndListen;
$('#wakeChk').onchange = e => { if (e.target.checked) { if (!SR) { e.target.checked = false; toast('This browser has no speech recognition. Use Chrome or Edge.'); return; } startWake(); toast('Wake word on. Say "Jarvis" and then a command.', 5000); } else { wake = false; try { rec && rec.abort(); } catch (e) { } } };

// teaching: when Jarvis mishears, type what you meant once; it remembers that sound for next time
function teach() {
  const want = $('#teachIn').value.trim(); if (!want || !lastHeard) return;
  const heardCore = stripVerbs(nrm(lastHeard)), wantStock = findStock(want);
  if (heardCore) aliases[heardCore] = wantStock ? wantStock.sym.toLowerCase() : want.toLowerCase();
  aliases['__' + nrm(lastHeard)] = want;
  saveAliases(); $('#teachIn').value = '';
  toast(`Learned: “${lastHeard}” now means “${wantStock ? wantStock.sym : want}”. ${Object.keys(aliases).filter(k => !k.startsWith('__')).length} words learned in this browser.`, 6000);
  act(want, true);
}
$('#teachGo').onclick = teach;
$('#teachIn').onkeydown = e => { if (e.key === 'Enter') teach(); e.stopPropagation(); };

// ------------------------------------------------------------------ COMMANDS
const nrm = s => String(s).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9 ]/g, ' ').replace(/\b(ltd|limited|the|india|of|co|company|corp|corporation|industries|inds|share|shares|stock|stocks)\b/g, ' ').replace(/\s+/g, ' ').trim();
const NUM = { one: 1, two: 2, three: 3, five: 5, six: 6, fifteen: 15 };
const VERBS = /\b(show|open|chart|pull up|find|search|look up|tell me about|how is|how s|what about|go to|take me to|navigate to|display|bring up|me|please|jarvis|the|of|on|for|price|doing|today)\b/g;
const stripVerbs = q => q.replace(VERBS, ' ').replace(/\s+/g, ' ').trim();
// rough phonetic key so "jupitor wagon", "k fin tech", "garden reach ship builders" still land
const phon = w => w.toLowerCase().replace(/[^a-z]/g, '').replace(/ph/g, 'f').replace(/ck|q/g, 'k').replace(/[wv]/g, 'v').replace(/z/g, 's').replace(/(th)/g, 't').replace(/(.)\1+/g, '$1').replace(/(?!^)[aeiouyh]/g, '');
function lev(a, b) { const m = a.length, n = b.length; if (!m || !n) return Math.max(m, n); let p = Array.from({ length: n + 1 }, (_, j) => j); for (let i = 1; i <= m; i++) { const c = [i]; for (let j = 1; j <= n; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; } return p[n]; }
const sim = (a, b) => 1 - lev(a, b) / Math.max(a.length, b.length, 1);
let STKIDX = null;
function stockIndex() {
  if (STKIDX && STKIDX.n === S.length) return STKIDX;
  STKIDX = { n: S.length, rows: S.map(x => { const w = nrm(x.n).split(' ').filter(Boolean); return { x, w, full: w.join(' '), ph: w.map(phon).join(' '), sym: x.sym.toLowerCase().replace(/[^a-z0-9]/g, '') }; }) };
  return STKIDX;
}
function findStock(q) {
  q = nrm(q); if (!q) return null;
  if (aliases[q]) q = nrm(aliases[q]);
  q = q.replace(/\b([a-z]) (?=[a-z]\b)/g, '$1');                 // "i r c o n" -> "ircon"
  const flat = q.replace(/ /g, '');
  const I = stockIndex().rows;
  let r = I.find(x => x.sym === flat); if (r) return r.x;
  r = I.find(x => x.full === q) || I.find(x => x.full.startsWith(q + ' ')) || (q.length >= 4 && I.find(x => (' ' + x.full + ' ').includes(' ' + q + ' '))); if (r) return r.x;
  const qw = q.split(' '), qph = qw.map(phon).join(' ');
  let best = null, bs = 0;
  for (const x of I) {
    const k = Math.min(x.w.length, Math.max(qw.length, 1));
    const head = x.w.slice(0, k).join(' '), headPh = x.w.slice(0, k).map(phon).join(' ');
    let sc = Math.max(sim(q, head), sim(qph, headPh) * .97, sim(flat, x.sym) * .95, sim(q, x.full) * .9);
    if (qw[0] && x.w[0] && phon(qw[0]) === phon(x.w[0])) sc += .08;
    if (sc > bs) { bs = sc; best = x.x; }
  }
  return bs >= .78 ? best : null;
}
function applyAliases(t) {
  const whole = aliases['__' + nrm(t)]; if (whole) return whole;
  let out = ' ' + nrm(t) + ' ';
  Object.keys(aliases).filter(k => !k.startsWith('__') && k.length >= 3).sort((a, b) => b.length - a.length).forEach(k => { out = out.replace(' ' + k + ' ', ' ' + aliases[k] + ' '); });
  return out.trim();
}
function bestAlt(alts) {
  let best = alts[0], bs = -1;
  alts.forEach((a, i) => {
    const t = ' ' + applyAliases(a) + ' ';
    let sc = -i * .1;
    if (TABS.some(([re]) => re.test(t))) sc += 1;
    if (findStock(stripVerbs(t))) sc += 2;
    if (/\b(refresh|update|briefing|news|gainers|losers|microcap|smallcap|who is buying|holders)\b/.test(t)) sc += 1;
    if (sc > bs) { bs = sc; best = a; }
  });
  return best;
}
function focusCard(t) {   // after opening a tab, scroll to the card the words point at and flash it
  const words = t.toLowerCase().split(/\W+/).filter(w => w.length >= 3 && !/^(the|show|open|and|for|with|what|who|are|how|tab|view|me|give|data)$/.test(w));
  if (!words.length) return null;
  let best = null, bs = 0;
  document.querySelectorAll('.view.on .card, .view.on .insights').forEach(c => { const h = (c.querySelector('h2') || {}).textContent || ''; const sc = words.filter(w => h.toLowerCase().includes(w.slice(0, 5))).length; if (sc > bs) { bs = sc; best = c; } });
  if (best) { best.scrollIntoView({ behavior: 'smooth', block: 'start' }); best.classList.remove('flash'); void best.offsetWidth; best.classList.add('flash'); return best.querySelector('h2').textContent.trim(); }
  return null;
}
const TABS = [[/brief|highlight|summary|what.?s (happening|up|new)|catch me up|overview|morning|update me/, 'brief'], [/news|headline|wire/, 'news'], [/pulse|breadth|market|index|indices|vix|fii|dii|flow/, 'pulse'], [/mover|gainer|loser|top|bottom|heat ?map/, 'movers'],
  [/sector|rotation|theme/, 'sectors'], [/smart money|deal|bulk|block|accumulat|distribut|institution/, 'smart'], [/owner|sharehold|holder|promoter|pledge|mutual fund|fund house/, 'own'], [/screen|scan|breakout|momentum|trend|oversold|compounder|breakdown/, 'screens']];
function act(raw, taught) {
  if (!taught) lastHeard = raw;
  const reply = runCommand(applyAliases(raw));
  hud('Done', raw, reply);
  say(reply);
}
function runCommand(raw) {
  let t = ' ' + raw.toLowerCase().replace(/\b(hey|ok|okay|please|jarvis|can you|could you|would you|for me|now)\b/g, ' ').replace(/[?.!,]/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
  if (!t.trim()) return 'Yes?';
  if (/what can you do|\bhelp\b|\bcommands\b/i.test(raw)) t = ' help ';
  if (/\b(stop|cancel|close|never ?mind|quiet|shut up)\b/.test(t)) { speechSynthesis && speechSynthesis.cancel(); $('#hud').classList.add('hidden'); $('#palette').classList.add('hidden'); return 'Standing by.'; }
  if (/\bhelp\b|what can you do/.test(t)) return 'You can say: briefing; open news, movers, sectors, smart money, ownership or screens; microcap or smallcap; one day, five day or one month; show a stock by name; chart a stock; who is buying a stock; news about a topic; refresh; or update from NSE.';
  if (/\bupdate\b.*\b(nse|data|fresh)|fetch (fresh|new|latest)|run (the )?(job|update)/.test(t)) { $('#btnUpdate').click(); return 'Asking GitHub to pull fresh data from NSE. It takes three to five minutes and I will load it automatically.'; }
  if (/\b(refresh|reload)\b/.test(t)) { $('#btnReload').click(); return 'Refreshing. Opening your briefing.'; }
  if (/\b(read|speak|tell me|give me)\b.*\b(brief|highlight|summary)|\bbrief me\b|what.?s happening|catch me up/.test(t)) { openTab('brief'); return briefSpeech(briefData()); }
  // universe and period
  let changed = [];
  if (/\bmicro ?cap/.test(t)) { setSeg('segIdx', 'idx', 'M'); changed.push('Microcap 250'); }
  else if (/\bsmall ?cap/.test(t)) { setSeg('segIdx', 'idx', 'S'); changed.push('Smallcap 250'); }
  else if (/\b(both|all) (indices|indexes|universes|stocks)\b/.test(t)) { setSeg('segIdx', 'idx', 'A'); changed.push('both indices'); }
  const pm = t.match(/\b(1|one|5|five|15|fifteen|3|three|6|six)?[ -]?(day|days|week|month|months|year|quarter)\b/) || (/\btoday\b/.test(t) ? [0, '1', 'day'] : null);
  if (pm) { const n = NUM[pm[1]] || +pm[1] || 1, u = pm[2]; const p = /day/.test(u) ? (n >= 15 ? 'r15' : n >= 5 ? 'r5' : 'r1') : u === 'week' ? 'r5' : /month/.test(u) ? (n >= 6 ? 'r6m' : n >= 3 ? 'r3m' : 'r1m') : u === 'quarter' ? 'r3m' : 'r1y'; setSeg('segPer', 'per', p); changed.push(PER[p]); }
  // news about X
  const nm = t.match(/\b(news|headlines?)\b(?: (?:on|about|for|regarding|related to))? (.+)$/);
  if (/\b(news|headline|wire)\b/.test(t)) {
    const cat = NCATS.find(c => t.includes(c.split(' ')[0].toLowerCase())) || (/\bpolic|government|rbi|sebi|budget\b/.test(t) ? 'Policy' : /\bfund|fii|dii|flow\b/.test(t) ? 'Funds & Flows' : /\bresult|earning\b/.test(t) ? 'Results' : '');
    nst.c = cat; nst.q = '';
    if (nm && !cat) { const topic = nm[2].replace(/\b(news|latest|today|the)\b/g, '').trim(); const stx = findStock(topic); nst.q = stx ? stx.sym : topic; }
    openTab('news'); markSeen();
    const n = NEWS.items.filter(x => (!nst.c || x.c === nst.c) && newsMatch(x, nst.q));
    return n.length ? `${n.length} headlines${nst.c ? ' in ' + nst.c : ''}${nst.q ? ' on ' + nst.q : ''}. Latest: ${n[0].t}.` : `Nothing on the wire${nst.q ? ' about ' + nst.q : ''} in the last three days.`;
  }
  // who is buying / holders of X
  const wb = t.match(/\b(who (?:is|are|s) (?:buying|selling|holding|in)|holders? (?:of|in)|shareholding (?:of|in|for)|deals? (?:in|for|of)|stake in)\b (.+)$/);
  if (wb) {
    const r = findStock(wb[2]);
    if (!r) {
      const q = nrm(wb[2]); const hits = DL.filter(x => nrm(x.nm).includes(q) || nrm(x.who).includes(q) || x.sym.toLowerCase() === q.replace(/ /g, ''));
      if (!hits.length) return `I couldn't find ${wb[2].trim()} among the 500 stocks or in recent bulk and block deals.`;
      const bySym = hits.every(x => x.sym === hits[0].sym);
      st.dealQ = bySym ? hits[0].sym : wb[2].trim(); st.dealScope = 'A'; st.dealCat = ''; st.dealSide = ''; openTab('smart');
      const buys = hits.filter(x => x.side === 'B' && x.cat !== 'Broker/Prop').sort((a, b) => b.val - a.val).slice(0, 3);
      return `${bySym ? hits[0].nm : wb[2].trim()} is outside the two indices, but it shows up in ${hits.length} bulk or block deals. ${buys.length ? 'Biggest buyers: ' + buys.map(x => `${x.who}, ${Math.round(x.val)} crore`).join('; ') + '.' : ''}`;
    }
    select(r.sym, true); const o = OWN[r.sym] || {}; const d = DL.filter(x => x.sym === r.sym);
    if (/deal|buying|selling/.test(wb[1])) { st.dealQ = r.sym; st.dealScope = 'A'; openTab('smart'); }
    const top = (o.holders || []).filter(h => h.c !== 'Promoter').slice(0, 3).map(h => `${h.n} ${h.p.toFixed(1)} percent`);
    const dd = d.slice(0, 2).map(x => `${x.who} ${x.side === 'B' ? 'bought' : 'sold'} ${Math.round(x.val)} crore on ${x.d.slice(5)}`);
    return `${r.n}. ${top.length ? 'Largest outside holders: ' + top.join('; ') + '.' : 'No institution above one percent.'} ${o.chg ? `Last quarter FPI ${o.chg.fpi >= 0 ? 'up' : 'down'} ${Math.abs(o.chg.fpi || 0).toFixed(2)} points, mutual funds ${o.chg.mf >= 0 ? 'up' : 'down'} ${Math.abs(o.chg.mf || 0).toFixed(2)}.` : ''} ${dd.length ? 'Recent deals: ' + dd.join('; ') + '.' : 'No bulk or block deals recorded.'}`;
  }
  // screens by name
  const SKW = [['brk', /breakout/], ['mom', /momentum lead|momentum stock|momentum screen/], ['trend', /stage ?2|trend template|uptrend/], ['vol', /volume shock|unusual volume/], ['acc', /accumulation/], ['inst', /institutions? buying/],
    ['ovs', /oversold|pullback/], ['lowvol', /quiet|compounder|low vol/], ['brkdn', /breakdown/], ['prom', /pledge|promoter sell/]];
  const sk = SKW.find(([, re]) => re.test(t));
  if (sk) { const scr = SCREENS.find(x => x.id === sk[0]); st.screen = scr.id; openTab('screens'); const ctx = { medVol: median(uni().map(r => r.vol)) }; const n = uni().filter(r => { try { return scr.f(r, ctx); } catch (e) { return false; } }); return `${scr.name}: ${n.length} stocks in the ${uname()}${n.length ? ', including ' + n.slice(0, 3).map(r => r.sym).join(', ') : ''}.`; }
  // chart / show stock
  const sm = t.match(/\b(chart|show|open|pull up|find|search|stock|look up|tell me about|how is|how s|what about)\b (.+)$/);
  if (sm) {
    const target = sm[2].replace(/\b(stock|share|shares|chart|price|doing|tab|view|page|section|palette|on tradingview|in tradingview)\b/g, ' ').trim();
    const tabHit = TABS.find(([re]) => re.test(' ' + target + ' '));
    const r = !tabHit || target.split(' ').length > 2 ? findStock(target) : null;
    if (r) {
      select(r.sym, true);
      if (sm[1] === 'chart' || /tradingview|candle/.test(t)) { const w = window.open(LINKS(r.sym).tv, '_blank', 'noopener'); if (!w) toast('Your browser blocked the chart window: use the TradingView button in the terminal.', 6000); }
      return `Opening ${r.n.replace(/ Ltd\.?| Limited/i, '')}. ${r.s}, ₹${fnum(r.px, 2)}, ${r.r1 >= 0 ? 'up' : 'down'} ${Math.abs(r.r1 ?? 0).toFixed(1)} percent today, ${r.r1m >= 0 ? 'up' : 'down'} ${Math.abs(r.r1m ?? 0).toFixed(1)} percent over a month. Momentum score ${r.mom ?? 'not available'}${r.vr >= 2 ? `, volume ${r.vr.toFixed(1)} times normal` : ''}.`;
    }
  }
  // tabs
  const tb = TABS.find(([re]) => re.test(t));
  if (tb) {
    openTab(tb[1]);
    if (tb[1] === 'movers') { const U = uni().filter(r => r[st.per] != null).sort((a, b) => b[st.per] - a[st.per]); const lose = /loser|bottom|worst|fall/.test(t); const L = lose ? U.slice(-3).reverse() : U.slice(0, 3); return `${lose ? 'Top losers' : 'Top gainers'}, ${uname()}, ${PER[st.per]}: ${L.map(r => `${r.sym} ${fmt(r[st.per])}`).join(', ')}.`; }
    if (tb[1] === 'brief') return briefSpeech(briefData());
    const name = document.querySelector(`#tabs button[data-t="${tb[1]}"]`).textContent.replace('◆ ', '');
    const card = focusCard(t);
    return `Opening ${name}${changed.length ? ' for ' + changed.join(', ') : ''}${card ? ', and taking you to ' + card.toLowerCase() : ''}.`;
  }
  if (changed.length) { renderAll(); return 'Switched to ' + changed.join(', ') + '.'; }
  const r = findStock(stripVerbs(t)); if (r) { select(r.sym, true); return `Opening ${r.n.replace(/ Ltd\.?| Limited/i, '')}: ${fmt(r.r1)} today, ${fmt(r.r1m)} over a month.`; }
  const cardHit = focusCard(t); if (cardHit) return `Here is ${cardHit.toLowerCase()}.`;
  return `I didn't catch that: "${raw.trim()}". If I misheard a name, type what you meant in the box below and I'll remember it.`;
}

// ------------------------------------------------------------------ COMMAND PALETTE
const PCMDS = [['Briefing — today\'s highlights', 'briefing'], ['Read the briefing aloud', 'read the briefing'], ['Open news wire', 'open news'], ['Policy news', 'policy news'], ['Fund-flow news', 'funds news'], ['Results news', 'results news'],
  ['Market pulse', 'open market pulse'], ['Top gainers', 'top gainers'], ['Top losers', 'top losers'], ['Sector rotation', 'open sectors'], ['Smart money: bulk & block deals', 'open smart money'], ['Ownership & fund houses', 'open ownership'],
  ['Screens', 'open screens'], ...SCREENS.map(s => ['Screen: ' + s.name, 'screen ' + s.name.toLowerCase()]), ['Switch to Microcap 250', 'microcap'], ['Switch to Smallcap 250', 'smallcap'], ['Both indices', 'both indices'],
  ['Period: 1 day', '1 day'], ['Period: 5 days', '5 day'], ['Period: 15 days', '15 day'], ['Period: 1 month', '1 month'], ['Period: 3 months', '3 month'], ['Period: 1 year', '1 year'],
  ['Refresh data', 'refresh'], ['Update from NSE now', 'update from nse'], ['Settings', '__settings'], ['Talk to Jarvis (voice)', '__voice']];
let pSel = 0, pItems = [];
function openPalette() { $('#palette').classList.remove('hidden'); $('#pIn').value = ''; drawPalette(); setTimeout(() => $('#pIn').focus(), 20); }
function drawPalette() {
  const q = $('#pIn').value.trim().toLowerCase();
  const cmds = PCMDS.filter(c => !q || c[0].toLowerCase().includes(q) || c[1].includes(q)).map(c => ({ l: c[0], cmd: c[1], k: 'command' }));
  const stks = q.length >= 2 ? S.filter(r => r.sym.toLowerCase().includes(q) || r.n.toLowerCase().includes(q)).slice(0, 8).map(r => ({ l: `${r.sym} · ${r.n}`, sym: r.sym, k: `${fmt(r.r1)} · ${r.i === 'S' ? 'SC' : 'MC'}` })) : [];
  pItems = [...stks, ...cmds].slice(0, 14);
  if (q && !pItems.length) pItems = [{ l: `Run “${q}”`, cmd: q, k: 'ask Jarvis' }];
  pSel = Math.min(pSel, pItems.length - 1); if (pSel < 0) pSel = 0;
  $('#pList').innerHTML = pItems.map((p, i) => `<div class="${i === pSel ? 'on' : ''}" data-i="${i}"><span>${esc(p.l)}</span><small>${esc(p.k)}</small></div>`).join('');
}
function runPalette(i) {
  const p = pItems[i]; const q = $('#pIn').value.trim(); $('#palette').classList.add('hidden');
  if (!p) { if (q) act(q); return; }
  if (p.sym) { select(p.sym, true); return; }
  if (p.cmd === '__settings') return $('#btnSettings').click();
  if (p.cmd === '__voice') return greetAndListen();
  const reply = runCommand(p.cmd); hud('Done', p.l, reply); if (/read/.test(p.cmd)) say(reply, true);
}
$('#pIn').oninput = () => { pSel = 0; drawPalette(); };
$('#pIn').onkeydown = e => {
  if (e.key === 'ArrowDown') { pSel = Math.min(pItems.length - 1, pSel + 1); drawPalette(); e.preventDefault(); }
  else if (e.key === 'ArrowUp') { pSel = Math.max(0, pSel - 1); drawPalette(); e.preventDefault(); }
  else if (e.key === 'Enter') runPalette(pSel);
  else if (e.key === 'Escape') $('#palette').classList.add('hidden');
};
$('#pList').onclick = e => { const d = e.target.closest('[data-i]'); if (d) runPalette(+d.dataset.i); };
$('#palette').onclick = e => { if (e.target.id === 'palette') $('#palette').classList.add('hidden'); };
$('#btnCmd').onclick = openPalette;
document.addEventListener('keydown', e => {
  const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
  else if (!typing && e.key === '/') { e.preventDefault(); openPalette(); }
  else if (!typing && (e.key === 'j' || e.key === 'J') && !e.ctrlKey && !e.metaKey) { e.preventDefault(); greetAndListen(); }
  else if (e.key === 'Escape') { $('#hud').classList.add('hidden'); $('#modal').classList.add('hidden'); }
});

// ------------------------------------------------------------------ BOOT
const BOOT = ['Initialising market systems…', 'Loading 500 stocks from NSE end-of-day files…', 'Reading bulk & block deals and FII/DII flows…', 'Connecting to the live news wire…', 'Compiling your briefing…'];
let bi = 0; const biv = setInterval(() => { bi = (bi + 1) % BOOT.length; $('#bootLine').textContent = BOOT[bi]; }, 600);
function endBoot() { clearInterval(biv); $('#boot').classList.add('done'); setTimeout(() => $('#boot').remove(), 700); }
setTimeout(() => { if ($('#boot')) endBoot(); }, 6000);
const h0 = location.hash.slice(1);
if (h0 && h0 !== 'brief' && document.querySelector(`#tabs button[data-t="${h0}"]`)) document.querySelector(`#tabs button[data-t="${h0}"]`).click(); else renderBrief();
loadNews();
loadAll(true);
loadLive();
setInterval(() => { if (!document.hidden) loadLive(); }, 5 * 60 * 1000);

// voice picker in Settings
function fillVoices() {
  const sel = $('#setVoiceName'); if (!sel || !('speechSynthesis' in window)) return;
  const vs = speechSynthesis.getVoices().filter(v => /^en/i.test(v.lang)); if (!vs.length) return;
  let cur = ''; try { cur = localStorage.getItem('nt-voice-name') || ''; } catch (e) { }
  const auto = pickVoice();
  sel.innerHTML = `<option value="">Automatic (best available${auto && !cur ? ': ' + esc(auto.name) : ''})</option>` + vs.map(v => `<option ${v.name === cur ? 'selected' : ''}>${esc(v.name)}</option>`).join('');
}
if ('speechSynthesis' in window) { fillVoices(); speechSynthesis.addEventListener('voiceschanged', fillVoices); }
$('#setVoiceName').onchange = e => { try { localStorage.setItem('nt-voice-name', e.target.value); } catch (x) { } speakThen('Hey boss, this is how I sound now.'); };


// ------------------------------------------------------------------ LIVE PRICES (hourly in market hours)
let LIVE = null;
async function loadLive() {
  if (!ON_WORKER) return;
  try { const r = await fetch('/data/live.json?t=' + Date.now(), { cache: 'no-store' }); if (!r.ok) return; LIVE = await r.json(); applyLive(); if (S.length) renderAll(); } catch (e) { }
}
function applyLive() {
  if (!S.length) return;
  const use = LIVE && LIVE.s && Object.keys(LIVE.s).length && META.asof && LIVE.date > META.asof;   // only if a licensed live feed is ever added
  S.forEach(r => {
    if (!r._eod) r._eod = { px: r.px, r1: r.r1 };
    const l = use && LIVE.s[r.sym];
    if (l && l.px) { r.px = l.px; r.r1 = l.ch; r.live = true; } else { r.px = r._eod.px; r.r1 = r._eod.r1; r.live = false; }
  });
  const st_ = $('#status'); if (!st_) return;
  const old = st_.querySelector('.livebadge'); if (old) old.remove();
  if (use) {
    const t = new Date(LIVE.t).toLocaleString('en-IN', { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
    st_.insertAdjacentHTML('afterbegin', `<span class="livebadge" title="1D shows today's move so far; other periods use the last close">● LIVE ${esc(t)} IST</span> · `);
  }
}

// ------------------------------------------------------------------ UPDATE BUTTON via the Worker (no token needed)
if (ON_WORKER) {
  ['setRepo', 'setTok'].forEach(id => { const el = $('#' + id); if (el) el.closest('label').style.display = 'none'; });
  const clr = $('#setClear'); if (clr) { clr.textContent = 'Sign out'; clr.onclick = () => { location.href = '/logout'; }; }
  const mrow = document.querySelector('#modal .mrow'); if (mrow) { const al = document.createElement('button'); al.className = 'btn ghost'; al.textContent = 'Access log'; al.title = 'Needs the admin password'; al.onclick = () => { location.href = '/admin'; }; mrow.appendChild(al); }
  document.querySelectorAll('#modal .mbox p').forEach((p, i) => { if (i === 1) p.style.display = 'none'; });
  $('#btnUpdate').onclick = async () => {
    const b = $('#btnUpdate'); b.disabled = true; const label = b.textContent;
    const step = t => { b.textContent = t; };
    try {
      step('⚡ Starting…');
      const r = await fetch('/api/update', { method: 'POST' }); const j = await r.json();
      if (!j.ok) throw new Error(j.error || 'could not start');
      if (false && j.done) { await Promise.all([loadLive(), loadNews()]); toast(`Live prices updated for ${j.n} stocks.`, 5000); showBriefing(true); b.textContent = label; b.disabled = false; return; }
      const wf = j.started[0] === 'intraday.yml' ? 'intraday' : 'update';
      toast(wf === 'intraday' ? 'Fetching live prices for all 500 stocks (about 1 minute).' : 'Fetching the latest NSE files and recalculating (about 2 minutes).', 6000);
      const t0 = Date.now(); let seen = false;
      while (Date.now() - t0 < 10 * 60000) {
        await new Promise(res => setTimeout(res, 6000));
        const s2 = await (await fetch('/api/status?wf=' + wf)).json();
        if (s2.created && new Date(s2.created) >= new Date(j.at) - 30000) seen = true;
        if (!seen) { step('⚡ Queued…'); continue; }
        if (s2.status !== 'completed') { step(`⚡ ${wf === 'intraday' ? 'Fetching prices' : 'Fetching from NSE'}… ${Math.round((Date.now() - t0) / 1000)}s`); continue; }
        if (s2.conclusion !== 'success') throw new Error('the job finished with ' + s2.conclusion);
        step('⚡ Publishing…'); await new Promise(res => setTimeout(res, wf === 'update' ? 25000 : 3000));
        const before = META.generated;
        await Promise.all([loadAll(), loadLive(), loadNews()]);
        toast(wf === 'update' && META.generated === before ? 'Done. NSE has not published anything newer yet.' : 'Updated.', 6000);
        showBriefing(true); break;
      }
    } catch (e) { toast('Update failed: ' + e.message, 8000); }
    b.textContent = label; b.disabled = false;
  };
}
