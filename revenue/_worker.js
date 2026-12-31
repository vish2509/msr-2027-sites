// Live revenue dashboard: reads the GOY_MSR analysis sheet with a Google service account, works out revenue, serves /data.json.
const b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const enc = (s) => b64u(new TextEncoder().encode(s));
function creds(env) {
  let k = (env.GOOGLE_SA_KEY || '').trim(), email = env.GOOGLE_SA_EMAIL;
  if (k.startsWith('{')) { const j = JSON.parse(k); k = j.private_key; email = email || j.client_email; }
  return { k, email };
}
async function token(env) {
  const { k, email } = creds(env);
  const now = Math.floor(Date.now() / 1000);
  const head = enc(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = enc(JSON.stringify({ iss: email, scope: 'https://www.googleapis.com/auth/spreadsheets.readonly', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3000 }));
  const pem = k.replace(/\\n/g, '\n').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = b64u(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(head + '.' + claim)));
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=' + head + '.' + claim + '.' + sig });
  const j = await r.json();
  if (!j.access_token) throw new Error('Google sign-in failed' + (j.error_description ? ' (' + j.error_description + ')' : ''));
  return j.access_token;
}
const N = (v) => { v = String(v ?? '').trim().replace(/,/g, '').replace(/\+/g, '').replace(/%/g, ''); if (v === '') return null; const x = Number(v); return Number.isFinite(x) ? x : null; };
const NUM = (v) => N(v);
const after = (rows, pred) => { const i = rows.findIndex((r) => r && r.length && pred(r)); if (i < 0) throw new Error('layout changed'); return i; };
const MON = { Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06', Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12' };
// GOY online: the sheet's layout changed on 24 Dec 2026 (a three-year table by days before MSR). Handles both layouts.
const EVENT = '2027-03-06';
const isoMinus = (days) => { const d = new Date(EVENT + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - days); return d.toISOString().slice(0, 10); };
export function onlineInfo(O, useHist = true) {
  const HIST = useHist ? [['2026-11-25', 4], ['2026-12-02', 6], ['2026-12-10', 26]] : [];
  const out = { series: [], y25: null, y26: null, d0: null, f25: null, f26: null };
  const oi = O.findIndex((r) => r && r[0] === 'Date');
  if (oi >= 0) { // older layout
    for (let j = oi + 1; O[j] && O[j][0]; j++) { const m = O[j][0].match(/(\d+) (\w{3}) (\d{4})/); if (m) out.series.push([`${m[3]}-${MON[m[2]]}-${m[1].padStart(2, '0')}`, NUM(O[j][2])]); }
    return out;
  }
  const hi = O.findIndex((r) => r && r[0] === 'Days Before MSR' && (r.indexOf('2027 Confirmed') > 0));
  if (hi < 0) throw new Error('layout changed');
  const c27 = O[hi].indexOf('2027 Confirmed'), c25 = O[hi].findIndex((x) => /^2025 /.test(x)), c26 = O[hi].findIndex((x) => /^2026 /.test(x));
  const got = {};
  for (let j = hi + 1; O[j] && O[j][0] && /^\d+$/.test(O[j][0]); j++) {
    const d = +O[j][0], v = NUM(O[j][c27]);
    if (v != null && String(O[j][c27]).trim() !== '—') got[isoMinus(d)] = v;
    const a = NUM(O[j][c25]), b = NUM(O[j][c26]);
    if (a != null && b != null && String(O[j][c25]).trim() !== '—' && (out.d0 == null || d < out.d0) && v != null) { out.d0 = d; out.y25 = a; out.y26 = b; }
  }
  for (const [d, n] of HIST) if (!(d in got)) got[d] = n;
  out.series = Object.keys(got).sort().map((d) => [d, got[d]]);
  const f = (lbl) => { const r = O.find((x) => x && x[0] === lbl); return r ? NUM(r[1]) : null; };
  out.f25 = f('2025 Final'); out.f26 = f('2026 Final');
  return out;
}
export function onlineProj(series) {
  if (series.length < 2) return [null, null, null];
  const [d1, n1] = series[series.length - 1];
  const cut = new Date(d1) - 5 * 864e5;
  const back = series.slice(0, -1).filter((x) => new Date(x[0]) <= cut);
  const [d0, n0] = back.length ? back[back.length - 1] : series[series.length - 2];
  const gap = Math.max(1, (new Date(d1) - new Date(d0)) / 864e5), p = ((n1 - n0) / gap) * 7;
  const weeks = Math.max(0, (new Date('2027-03-04') - new Date(d1)) / 864e5 / 7);
  const grow = (g) => { let t = 0; for (let w = 1; w <= Math.floor(weeks); w++) t += p * Math.pow(g, w); return Math.round(n1 + t + p * Math.pow(g, Math.floor(weeks) + 1) * (weeks % 1)); };
  return [Math.round(n1 + p * weeks), grow(1.05), grow(1.1)];
}
// Same-date comparison of registrations: 2025 and 2026 baselines come from the daily tables of the forecast tabs.
export function compareRegs(S, asof, cur) {
  const out = [];
  const defs = [['MSR seating pass', 'MSR Seating Forecast', cur.msr], ['GOY in person', 'GOY Forecast', cur.goy], ['GOY online', 'GOY Online Forecast', cur.online], ['MSR volunteers', 'MSR Volunteering Forecast', cur.vol]];
  for (const [name, tab, y27] of defs) {
    const F = S[tab];
    if (!F) continue;
    try {
      const k = F.findIndex((r) => r[1] === 'Executive KPI Summary');
      const k2 = F[k + 3] || [];
      const fin = (s) => NUM(String(s || '').replace(/.*: /, ''));
      const f25 = fin(k2[3]), f26 = fin(k2[5]);
      const h = F.findIndex((r) => r[1] === 'Date' && r[2] === 'Days Before MSR');
      let row = null;
      for (let j = h + 1; j < F.length && F[j][1] && !String(F[j][1]).startsWith('Total'); j++) if (name === 'MSR volunteers' && y27 != null && NUM(F[j][8]) === y27) { row = F[j]; break; } else if (name !== 'MSR volunteers' && F[j][1] && String(F[j][1]).slice(0, 10) === asof) { row = F[j]; break; }
      out.push({ p: name, y25: row ? NUM(row[11]) : null, y26: row ? NUM(row[12]) : null, y27, f25, f26, at: cur.base || null });
    } catch (e) { /* skip a program whose tab changed shape */ }
  }
  if (cur.oi && cur.oi.d0 != null) {
    const row = { p: 'GOY online', y25: cur.oi.y25, y26: cur.oi.y26, y27: cur.online, f25: cur.oi.f25, f26: cur.oi.f26, at: cur.oi.d0 };
    const k = out.findIndex((x) => x.p === 'GOY online');
    if (k >= 0) out[k] = row; else out.push(row);
  }
  if (cur.vi && cur.vi.d0 != null) {
    const row = { p: 'MSR volunteers', y25: cur.vi.y25, y26: cur.vi.y26, y27: cur.vol, f25: cur.vi.f25, f26: cur.vi.f26, at: cur.vi.d0 };
    const k = out.findIndex((x) => x.p === 'MSR volunteers');
    if (k >= 0) out[k] = row; else out.push(row);
  }
  return out;
}

export function build(S, ST) {
  const R = S['Registrations'], G = S['GOY Registrations'], O = S['GOY Online Registrations'];
  let i = after(R, (r) => r[0] === 'Category' && r.includes('Share of 2027 Total'));
  const cm = {};
  for (let j = i + 1; R[j] && R[j][0] && R[j][0] !== 'TOTAL'; j++) cm[R[j][0]] = { y26: N(R[j][1]), y27: N(R[j][2]), y25: N(R[j][7]) };
  i = after(R, (r) => r[0] === 'Category' && r.includes('Total Seats'));
  let tami = 0;
  for (let j = i + 1; R[j] && R[j][0] && R[j][0] !== 'TOTAL'; j++) if (/^tamira/i.test(R[j][0])) tami = N(R[j][3]) || 0;
  i = after(G, (r) => r[0] === 'Category' && r.includes('2026 (est.)'));
  const gc = {};
  for (let j = i + 1; G[j] && G[j][0] && G[j][0] !== 'TOTAL'; j++) gc[G[j][0]] = { y26: N(G[j][1]), y27: N(G[j][2]) };
  i = after(G, (r) => r[0] === 'Category' && r.includes('Max seats'));
  const cap = {};
  for (let j = i + 1; G[j] && G[j][0] && G[j][0] !== 'TOTAL'; j++) cap[G[j][0]] = N(G[j][4]);
  const oi = onlineInfo(O), trend = oi.series;
  let sc = [];
  const k = O.findIndex((r) => r[0] === 'Scenario' && (r[1] || '').includes('Projected'));
  if (k >= 0) for (let j = k + 1; O[j] && O[j][0]; j++) sc.push(N(O[j][1]));
  if (!sc.length) sc = onlineProj(trend).map((n) => (n || 0));
  const txt = JSON.stringify(S['Summary'] || []);
  const m = txt.match(/at (\d+) days before MSR[^\/]*\/\s*As of (\d{1,2} \w{3} \d{4})/);
  const msr = ST.order_msr.filter((n) => cm[n]).map((n) => [n, ST.fees_msr[n], cm[n].y25, cm[n].y26, cm[n].y27]);
  const goy = ST.order_goy.filter((n) => gc[n]).map((n) => [n, ST.fees_goy[n], gc[n].y26, gc[n].y27, cap[n] ?? gc[n].y27]);
  const cap_total = goy.reduce((s, r) => s + r[1] * r[4], 0);
  const on = trend.length ? trend[trend.length - 1][1] : 0;
  const so = ST.online_fee;
  const iso = m ? (m[2].replace(/^(\d{1,2}) (\w{3}) (\d{4})$/, (_, d, mo, y) => `${y}-${{ Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06', Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12' }[mo]}-${d.padStart(2, '0')}`)) : '';
  const regT = (() => { const a = after(R, (r) => r[0] === 'Year' && /Registrations at \d+ days/.test(r[1] || '')); return NUM(R[a + 3][1]); })();
  const gT = (() => { const a = after(G, (r) => r[0] === 'Year' && /GOY registrations at \d+ days/.test(r[1] || '')); return NUM(G[a + 2][1]); })();
  let vInfo = null, volN = null;
  const V = S['MSR Volunteering'] || [];
  try { vInfo = onlineInfo(V, false); } catch (e) { /* older layout */ }
  const vi = V.findIndex((r) => r[0] === 'Total Confirmed (incl. Attended)');
  if (vi >= 0) volN = NUM(V[vi + 1][0]);
  else { const q2 = V.findIndex((r) => r && r[0] === '2027 Confirmed'); if (q2 >= 0) volN = NUM(V[q2 + 1][0]); }
  const keyRow = R[after(R, (r) => r[0] === 'Year' && /Registrations at \d+ days/.test(r[1] || ''))];
  const base = +((keyRow[1].match(/at (\d+) days/) || [])[1] || (m ? +m[1] : 0));
  const cmpr = compareRegs(S, isoMinus(base), { msr: regT, goy: gT, online: on, vol: volN, oi, vi: vInfo, base: m && base !== +m[1] ? base : null });
  return {
    asof: m ? m[2] : '', days: m ? +m[1] : null, event: ST.event, live: true,
    msr, goy, online: { n27: on, fee: so, trend }, ly: ST.ly, ly_online26: ST.ly_online26, cap_total,
    cmpr, scen: { msr: ST.scen.msr, online: ST.online_scen_names.map((n, x) => [n, (sc[x] || 0) * so]) }, tami,
  };
}
let cache = { t: 0, body: null };
async function live(env) {
  if (cache.body && Date.now() - cache.t < 60000) return cache.body;
  const tok = await token(env);
  const names = ['Summary', 'Registrations', 'GOY Registrations', 'GOY Online Registrations', 'MSR Seating Forecast', 'GOY Forecast', 'GOY Online Forecast', 'MSR Volunteering Forecast', 'MSR Volunteering'];
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${env.ANALYSIS_SHEET_ID}/values:batchGet?majorDimension=ROWS&` + names.map((n) => 'ranges=' + encodeURIComponent(n)).join('&');
  const r = await fetch(url, { headers: { Authorization: 'Bearer ' + tok } });
  if (!r.ok) throw new Error('Sheet read failed ' + r.status);
  const j = await r.json();
  const S = {}; j.valueRanges.forEach((v, x) => (S[names[x]] = v.values || []));
  const ST = await (await env.ASSETS.fetch(new URL('/static.json', 'https://x'))).json();
  cache = { t: Date.now(), body: JSON.stringify(build(S, ST)) };
  return cache.body;
}

// ---- Campaign monitor: reads the "Campaign Monitor" and "Campaign Posts" tabs of the revenue sheet, plus YouTube when a key is set. ----
const REVENUE_SHEET_ID = '1A8UAO7f0HVJMRuN5qb3SeUERcD6RgW1PX0kZcGRZFho';
const POSTS_SINCE = '2026-08-01';
export function campaign(M, P) {
  const sec = (re) => { const i = M.findIndex((r) => re.test((r && r[0]) || '')); const out = []; if (i < 0) return out; for (let j = i + 2; M[j] && M[j][0] && !/^\d\. /.test(M[j][0]); j++) out.push(M[j].map((c) => (c == null ? '' : String(c)))); return out; };
  const chk = M.find((r) => r && r[0] === 'Last checked');
  const H = (P[0] || []).map((h) => String(h).trim()), col = (r, n) => String(r[H.indexOf(n)] ?? '').trim();
  return {
    checked: chk ? chk[1] : '', daily: sec(/^1\. /), programs: sec(/^2\. /), annadanam: sec(/^3\. /), forms: sec(/^4\. /),
    posts: P.slice(1).filter((r) => r && r[0]).map((r) => ({ platform: col(r, 'Platform'), handle: col(r, 'Handle'), program: col(r, 'Program'), title: col(r, 'Post or campaign'), planned: col(r, 'Planned date'), posted: col(r, 'Posted date'), status: col(r, 'Status'), link: col(r, 'Link'), views: NUM(col(r, 'Views')), likes: NUM(col(r, 'Likes')), comments: NUM(col(r, 'Comments')), notes: col(r, 'Notes') })),
  };
}
export const programOf = (t) => (/annadan|annadhan/i.test(t) ? 'Maha Annadanam' : /ratham|ratha yatra|shiva padma/i.test(t) ? 'Ratham' : /abhishekam/i.test(t) ? 'Adiyogi Abhishekam' : /grace of yoga|pancha bhuta/i.test(t) ? (/online/i.test(t) ? 'GOY online' : 'GOY in person') : /volunteer/i.test(t) ? 'Volunteering' : /seating|seat pass/i.test(t) ? 'MSR seating' : 'MSR general');
const YT_CHANNELS = ['@sadhguru', '@ishafoundation', '@SadhguruTamil', '@SadhguruTelugu', '@SadhguruHindi', '@SadhguruKannada', '@soundsofisha'];
const YT_Q = 'mahashivratri|"grace of yoga"|annadanam|ratham|abhishekam';
const YT_TITLE = /mahashiv|maha ?shiv|shivrat|shivarat|शिवरात्र|சிவராத்திரி|శివరాత్రి|ಶಿವರಾತ್ರಿ|grace of yoga|annadan|annadhan|ratham|ratha yatra|abhishekam/i;
const YT_DESC = /mahashiv\w* 2027|march 2027|grace of yoga|maha annadan|adiyogi ratham/i;
const ytId = (l) => (String(l).match(/(?:v=|shorts\/|youtu\.be\/)([\w-]{11})/) || [])[1];
// Isha's own channels only. known: video ids already listed in the sheet, so that their numbers stay fresh too.
export async function youtube(key, known = [], get = fetch) {
  const api = async (path, q) => {
    const r = await get('https://www.googleapis.com/youtube/v3/' + path + '?' + new URLSearchParams({ ...q, key }));
    if (!r.ok) throw new Error('YouTube answered ' + r.status);
    return (await r.json()).items || [];
  };
  const ids = new Set(known);
  let ok = 0, last;
  await Promise.all(YT_CHANNELS.map(async (h) => {
    try {
      const c = (await api('channels', { part: 'id', forHandle: h }))[0];
      ok++;
      if (!c) return;
      for (const x of await api('search', { part: 'id', type: 'video', order: 'date', maxResults: '50', channelId: c.id, publishedAfter: POSTS_SINCE + 'T00:00:00Z', q: YT_Q })) if (x.id && x.id.videoId) ids.add(x.id.videoId);
    } catch (e) { last = e; }
  }));
  if (!ok) throw last;
  const all = [...ids], out = [], keep = new Set(known);
  for (let i = 0; i < all.length; i += 50) for (const v of await api('videos', { part: 'snippet,statistics', id: all.slice(i, i + 50).join(',') })) {
    const s = v.snippet, st = v.statistics || {}, desc = (s.description || '').slice(0, 900), t = s.title + ' ' + desc;
    if (!keep.has(v.id) && !YT_TITLE.test(s.title) && !YT_DESC.test(desc)) continue;
    if (!keep.has(v.id) && /sadhanapada/i.test(s.title)) continue; // a different program that mentions Mahashivratri
    if (!keep.has(v.id) && /\b20(1\d|2[0-6])\b/.test(s.title) && !/2027/.test(t)) continue; // about an earlier year
    let program = programOf(t);
    if (program === 'Maha Annadanam' && !/maha annadan|mahashiv|bhikshuka/i.test(t)) program = 'Annadanam, not MSR';
    out.push({ id: v.id, platform: 'YouTube', handle: s.channelTitle, program, title: s.title, planned: '', posted: s.publishedAt ? new Date(Date.parse(s.publishedAt) + 330 * 60000).toISOString().slice(0, 10) : '', status: 'Posted', link: 'https://www.youtube.com/watch?v=' + v.id, views: NUM(st.viewCount), likes: NUM(st.likeCount), comments: NUM(st.commentCount) });
  }
  return out.sort((a, b) => (b.views || 0) - (a.views || 0));
}
// Fresh YouTube numbers go onto the sheet's rows (title and campaign stay as in the sheet); new videos are added.
export function mergeYoutube(posts, yt) {
  const by = new Map(yt.map((v) => [v.id, v])), seen = new Set();
  const rows = posts.map((p) => {
    const id = p.platform === 'YouTube' && ytId(p.link), v = id && by.get(id);
    if (!v) return p;
    seen.add(id);
    return { ...p, views: v.views ?? p.views, likes: v.likes ?? p.likes, comments: v.comments ?? p.comments, posted: p.posted || v.posted };
  });
  return [...rows, ...yt.filter((v) => !seen.has(v.id))];
}
let cCache = { t: 0, v: null }, yCache = { t: 0, v: null, err: '' };
async function campaignLive(env, request) {
  let C;
  if (cCache.v && Date.now() - cCache.t < 60000) C = { ...cCache.v };
  else {
    try {
      const tok = await token(env);
      const rs = ["'Campaign Monitor'!A1:I120", "'Campaign Posts'!A1:M2000"];
      const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${REVENUE_SHEET_ID}/values:batchGet?majorDimension=ROWS&` + rs.map((n) => 'ranges=' + encodeURIComponent(n)).join('&'), { headers: { Authorization: 'Bearer ' + tok } });
      if (!r.ok) throw new Error(r.status === 403 ? 'the revenue sheet is not shared with the website yet' : 'sheet read failed ' + r.status);
      const j = await r.json();
      C = { ...campaign(j.valueRanges[0].values || [], j.valueRanges[1].values || []), live: true };
      cCache = { t: Date.now(), v: C };
    } catch (e) {
      C = await (await env.ASSETS.fetch(new URL('/campaign.json', request.url))).json();
      C.live = false; C.live_error = String((e && e.message) || e).slice(0, 200);
    }
  }
  C = { ...C, youtube: env.YOUTUBE_API_KEY ? 'on' : 'off' };
  if (env.YOUTUBE_API_KEY) {
    const age = Date.now() - yCache.t; // one scan makes 7 searches (limit 100 a day)
    if (age > (yCache.v && !yCache.err ? 6 * 3600e3 : 900e3)) {
      const store = typeof caches !== 'undefined' && caches.default, ck = new Request('https://cache.local/yt-posts-v3');
      const hit = store && (await store.match(ck));
      if (hit) yCache = { t: Date.now(), v: await hit.json(), err: '' };
      else {
        try {
          yCache = { t: Date.now(), v: await youtube(env.YOUTUBE_API_KEY, (C.posts || []).filter((p) => p.platform === 'YouTube').map((p) => ytId(p.link)).filter(Boolean)), err: '' };
          if (store) await store.put(ck, new Response(JSON.stringify(yCache.v), { headers: { 'Cache-Control': 'max-age=21600' } }));
        } catch (e) { yCache = { t: Date.now(), v: yCache.v, err: String((e && e.message) || e).slice(0, 120) }; }
      }
    }
    C.posts = mergeYoutube(C.posts || [], yCache.v || []);
    if (yCache.err) { C.youtube = 'error'; C.youtube_error = yCache.err; }
  }
  return JSON.stringify(C);
}
export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    if (u.pathname === '/data.json' && env.GOOGLE_SA_KEY && env.ANALYSIS_SHEET_ID) {
      try {
        return new Response(await live(env), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
      } catch (e) {
        // fall back to the last uploaded snapshot, and say why the live read failed
        try {
          const snap = await (await env.ASSETS.fetch(new URL('/data.json', request.url))).json();
          snap.live_error = String((e && e.message) || e).slice(0, 300);
          return new Response(JSON.stringify(snap), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
        } catch (e2) { /* plain fallback below */ }
      }
    }
    if (u.pathname === '/campaign.json') {
      try { return new Response(await campaignLive(env, request), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }); } catch (e) { /* plain file below */ }
    }
    return env.ASSETS.fetch(request);
  },
};
