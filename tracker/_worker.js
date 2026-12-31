// Cloudflare Pages Function: POST /api/update
// Appends coordinator updates (status / start / end per task) as NEW rows in the "Coordinator Updates" tab of the Execution Sheet.
// It never edits or deletes existing rows or other tabs. Needs Cloudflare Access in front (it refuses requests without a signed-in email).
const HEAD_UPD = [
  'Received (IST)',
  'Submitted by (email)',
  'Name given',
  'Area',
  'Task',
  'Status',
  'Start',
  'End',
  'Applied to Tracker?',
];
const STATUS = ['Not started', 'Pending', 'In progress', 'Blocked', 'Done'];
const b64u = (b) =>
  btoa(String.fromCharCode(...new Uint8Array(b)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const enc = (s) => b64u(new TextEncoder().encode(s));

async function token(env, scope = 'https://www.googleapis.com/auth/spreadsheets') {
  const now = Math.floor(Date.now() / 1000);
  const head = enc(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = enc(
    JSON.stringify({
      iss: env.GOOGLE_SA_EMAIL,
      scope,
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3000,
    }),
  );
  let rawKey = String(env.GOOGLE_SA_KEY || '').trim();
  if (rawKey.startsWith('{')) rawKey = JSON.parse(rawKey).private_key; // the whole downloaded JSON file is fine too
  const pem = rawKey.replace(/\\n/g, '\n')
    .replace(/-----[^-]+-----/g, '')
    .replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  const sig = b64u(
    await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(head + '.' + claim)),
  );
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body:
      'grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=' +
      head +
      '.' +
      claim +
      '.' +
      sig,
  });
  const j = await r.json();
  if (!j.access_token) throw new Error('Google sign-in failed' + (j.error_description ? ' (' + j.error_description + ')' : ''));
  return j.access_token;
}

const clean = (v, n) =>
  String(v ?? '')
    .replace(/[\u0000-\u001f]/g, ' ')
    .trim()
    .slice(0, n);
const okDate = (s) =>
  s === '' ||
  (/^\d{4}-\d{2}-\d{2}$/.test(s) &&
    !isNaN(Date.parse(s + 'T00:00:00Z')) &&
    new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s);

async function append(tok, env, rows, TAB = 'Coordinator Updates', HEAD = HEAD_UPD) {
  const url = (range) =>
    `https://sheets.googleapis.com/v4/spreadsheets/${env.SHEET_ID}/values/${encodeURIComponent(range)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`;
  const h = { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' };
  let r = await fetch(url(`'${TAB}'!A1`), { method: 'POST', headers: h, body: JSON.stringify({ values: rows }) });
  if (r.status === 400) {
    // tab missing: create it with a header row, then retry
    const mk = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${env.SHEET_ID}:batchUpdate`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify({ requests: [{ addSheet: { properties: { title: TAB } } }] }),
    });
    if (mk.ok) {
      await fetch(url(`'${TAB}'!A1`), { method: 'POST', headers: h, body: JSON.stringify({ values: [HEAD] }) });
      r = await fetch(url(`'${TAB}'!A1`), { method: 'POST', headers: h, body: JSON.stringify({ values: rows }) });
    }
  }
  if (!r.ok) throw new Error('Sheet write failed (' + r.status + ')');
}


// ---- New tasks also go into the Tracker tab (the team's main list), in the same layout Kala uses.
// Rules: only ever adds rows below the last task, never writes over a cell that has text, skips a task that is already there,
// and copies the row-above formulas (WhatsApp no, days remaining) so the new row behaves like the others.
const norm = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const colLetter = (i) => {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
async function trackerAdd(env, tok, items, email) {
  const TAB = 'Tracker',
    base = `https://sheets.googleapis.com/v4/spreadsheets/${env.SHEET_ID}`,
    h = { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' };
  const get = async (range, q = '') => {
    const r = await fetch(`${base}/values/${encodeURIComponent(range)}?${q}`, { headers: h });
    if (!r.ok) throw new Error('Tracker read failed (' + r.status + ')');
    return (await r.json()).values || [];
  };
  const grid = await get(`'${TAB}'!A1:Z`);
  const head = (grid[0] || []).map(norm);
  const need = ['area', 'action item', 'date of meeting / action item', 'planned month', 'owner', 'planned end date', 'status', 'remarks'];
  const c = {};
  for (const k of need) {
    c[k] = head.indexOf(k);
    if (c[k] < 0 && k.startsWith('date of meeting')) c[k] = head.findIndex((x) => x.startsWith('date of meeting')); // the team shortened this heading in Dec 2026
    if (c[k] < 0) throw new Error('The Tracker tab has no "' + k + '" heading in row 1');
  }
  const fcols = ['whatsapp no', 'days remaining (count)', 'days remaining'].map((k) => head.indexOf(k)).filter((i) => i >= 0);
  const have = new Set(grid.slice(1).map((r) => norm(r[c['action item']])).filter(Boolean));
  let last = 1;
  grid.forEach((r, i) => {
    if (i > 0 && norm(r[c['action item']])) last = i + 1;
  });
  const hand = ['area', 'action item', 'date of meeting / action item', 'planned month', 'owner', 'planned end date', 'remarks'].map((k) => c[k]);
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  const used = [],
    cells = [];
  let row = last;
  for (const it of items) {
    const task = clean(it.task, 300);
    if (!task || have.has(norm(task))) continue;
    row++;
    while (row <= grid.length && hand.some((i) => norm((grid[row - 1] || [])[i]))) row++;
    have.add(norm(task));
    used.push(row);
    const due = okDate(it.end || '') && it.end ? it.end : '',
      month = MONTHS[Number((due || today).slice(5, 7)) - 1],
      put = (k, v) => v !== '' && cells.push({ range: `'${TAB}'!${colLetter(c[k])}${row}`, values: [[v]] });
    put('area', clean(it.area, 120));
    put('action item', task);
    put('date of meeting / action item', today);
    put('planned month', month);
    put('owner', clean(it.owner, 120));
    put('planned end date', due);
    put('status', it.status === 'Done' ? 'Done' : 'Pending');
    put('remarks', ('Added on the tracker site by ' + email + (it.notes ? ' - ' + clean(it.notes, 400) : '')).slice(0, 500));
  }
  if (!used.length) return [];
  const meta = await (await fetch(`${base}?fields=sheets(properties(sheetId,title,gridProperties(rowCount)))`, { headers: h })).json();
  const prop = ((meta.sheets || []).map((x) => x.properties).find((x) => x.title === TAB)) || {};
  const requests = [];
  const maxRow = used[used.length - 1];
  if (prop.gridProperties && maxRow > prop.gridProperties.rowCount)
    requests.push({ appendDimension: { sheetId: prop.sheetId, dimension: 'ROWS', length: maxRow - prop.gridProperties.rowCount + 50 } });
  if (fcols.length) {
    const lo = Math.min(last, used[0] - 1),
      f = await get(`'${TAB}'!A${lo}:Z${maxRow}`, 'valueRenderOption=FORMULA');
    const isF = (r, ci) => String(((f[r - lo] || [])[ci]) ?? '').startsWith('=');
    for (const ci of fcols) {
      let src = 0;
      for (let r = lo; r <= maxRow; r++) {
        if (isF(r, ci)) src = r;
        else if (src && used.includes(r))
          requests.push({
            copyPaste: {
              source: { sheetId: prop.sheetId, startRowIndex: src - 1, endRowIndex: src, startColumnIndex: ci, endColumnIndex: ci + 1 },
              destination: { sheetId: prop.sheetId, startRowIndex: r - 1, endRowIndex: r, startColumnIndex: ci, endColumnIndex: ci + 1 },
              pasteType: 'PASTE_FORMULA',
              pasteOrientation: 'NORMAL',
            },
          });
      }
    }
  }
  if (requests.length) {
    const r = await fetch(`${base}:batchUpdate`, { method: 'POST', headers: h, body: JSON.stringify({ requests }) });
    if (!r.ok) throw new Error('Tracker layout step failed (' + r.status + ')');
  }
  const w = await fetch(`${base}/values:batchUpdate`, {
    method: 'POST',
    headers: h,
    body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data: cells }),
  });
  if (!w.ok) throw new Error('Tracker write failed (' + w.status + ')');
  return used;
}


// ---- New tasks are added to the " Area Milestones" tab (one row per task), below the last task. Nothing existing is changed.
async function areaAdd(env, tok, items) {
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${env.SHEET_ID}`,
    h = { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' },
    TAB = ' Area Milestones';
  const r0 = await fetch(`${base}/values/${encodeURIComponent(`'${TAB}'!B1:C4000`)}`, { headers: h });
  if (!r0.ok) throw new Error('Area Milestones read failed (' + r0.status + ')');
  const grid = (await r0.json()).values || [];
  const have = new Set(grid.map((r) => norm(r[0]) + '|' + norm(r[1])));
  let last = 1;
  grid.forEach((r, i) => {
    if (norm(r[1])) last = i + 1;
  });
  const map = { Pending: 'Pending', 'In progress': 'In Process', Done: 'Completed' };
  const out = [];
  let row = last;
  for (const it of items) {
    const task = clean(it.task, 300),
      area = clean(it.area, 120);
    if (!task || !area || have.has(norm(area) + '|' + norm(task))) continue;
    row++;
    const d = clean(it.end, 10).split('-'),
      due = d.length === 3 ? `${+d[1]}/${+d[2]}/${d[0]}` : '';
    out.push([
      '', area, task, clean(it.owner, 120), '', '', '', due,
      `=IF(NOT(ISNUMBER(H${row})), "", H${row} - TODAY())`,
      clean(it.notes, 300), '', `=IF(NOT(ISNUMBER(K${row})), "", K${row} - TODAY())`,
      map[it.status] || '',
    ]);
  }
  if (!out.length) return [];
  const rng = `'${TAB}'!A${last + 1}:M${last + out.length}`;
  const r = await fetch(`${base}/values/${encodeURIComponent(rng)}?valueInputOption=USER_ENTERED`, {
    method: 'PUT', headers: h, body: JSON.stringify({ range: rng, majorDimension: 'ROWS', values: out }),
  });
  if (!r.ok) throw new Error('Area Milestones write failed (' + r.status + ')');
  return out;
}

async function onRequestPost({ request, env }) {
  const J = (o, s = 200) =>
    new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json' } });
  const email = request.headers.get('Cf-Access-Authenticated-User-Email');
  if (!email) return J({ error: 'Sign-in required' }, 401);
  if (!env.SHEET_ID || !env.GOOGLE_SA_EMAIL || !env.GOOGLE_SA_KEY)
    return J({ error: 'Server not configured' }, 500);
  let b;
  try {
    b = await request.json();
  } catch {
    return J({ error: 'Bad request' }, 400);
  }
  const areas = coordAreas(env, email);
  const ch = Array.isArray(b.changes) ? b.changes.slice(0, 60).filter((c) => inAreas(areas, c && c.area)) : [];
  if (!ch.length) return J({ error: 'Nothing to save' }, 400);
  const name = clean(b.name, 60),
    ts = new Date().toLocaleString('en-GB', { timeZone: 'Asia/Kolkata' });
  const rows = [],
    adds = [];
  for (const c of ch) {
    const area = clean(c.area, 120),
      task = clean(c.task, 300),
      st = STATUS.includes(c.status) ? c.status : '',
      s = clean(c.start, 10),
      e = clean(c.end, 10);
    if (!area || !task || !okDate(s) || !okDate(e) || (!st && !s && !e)) continue;
    rows.push([ts, email, name, area, task, st, s, e, '']);
    if (c.isNew === true) adds.push({ area, task, status: st, start: s, end: e, owner: c.owner, notes: c.notes });
  }
  if (!rows.length) return J({ error: 'No valid changes' }, 400);
  let tok;
  try {
    tok = await token(env);
    await append(tok, env, rows);
  } catch (x) {
    return J({ error: String(x.message || x) }, 502);
  }
  // A brand-new task is also added to the Area Milestones tab. The review row above is already saved either way.
  let tracker = 0,
    trackerError = '';
  if (adds.length) {
    try {
      tracker = (await areaAdd(env, tok, adds)).length;
    } catch (x) {
      trackerError = String(x.message || x);
    }
  }
  return J({ saved: rows.length, tracker, ...(trackerError ? { trackerError } : {}) });
}

const HEAD_ESC = [
  'Received (IST)',
  'Raised by (email)',
  'Name given',
  'Area',
  'Severity',
  'Title',
  'Details',
  'Support needed from',
  'Needed by',
  'Status',
  'Handled by / notes',
];
const HEAD_MTG = [
  'Received (IST)',
  'Requested by (email)',
  'Name given',
  'Area',
  'Topic',
  'Why / what to decide',
  'Preferred date 1',
  'Preferred date 2',
  'Time of day',
  'Duration (min)',
  'Mode',
  'Who should attend',
  'Status',
  'Scheduled for / notes',
];
const SEV = ['Low', 'Medium', 'High', 'Critical'],
  FROM = [
    'MSR core team',
    'Execution lead',
    'Budget / Accounts',
    'Dorms / Admin',
    'Vendors / Production',
    'Other',
  ];
const TOD = ['Morning', 'Afternoon', 'Evening', 'Any'],
  MODE = ['Online', 'In person', 'Either'];

// ---- Coordinator access: COORD_MAP secret = {"email@x.org": ["Area A", "Area B"], ...}
function coordAreas(env, email) {
  let m;
  try {
    m = JSON.parse(env.COORD_MAP || '{}');
  } catch {
    return null;
  }
  const e = String(email || '').toLowerCase();
  for (const k of Object.keys(m)) if (k.toLowerCase() === e) return [].concat(m[k]).map((a) => String(a).trim().toLowerCase());
  return null; // not a coordinator: a team member
}
const inAreas = (areas, a) => !areas || areas.includes(String(a || '').trim().toLowerCase());
async function onMe({ request, env }) {
  const J = (o, s = 200) =>
    new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  const email = request.headers.get('Cf-Access-Authenticated-User-Email');
  if (!email) return J({ error: 'Sign-in required' }, 401);
  const areas = coordAreas(env, email);
  if (!areas || !areas.length) return J({ error: 'This email is not set up as an area coordinator.' }, 403);
  const r = await env.ASSETS.fetch(new Request(new URL('/data.json', request.url)));
  const d = await r.json();
  const names = new Map();
  const tasks = [];
  const add = (src, x) => {
    const k = String(x.a || '').trim().toLowerCase();
    if (!areas.includes(k)) return;
    if (!names.has(k)) names.set(k, String(x.a).trim());
    tasks.push({ src, area: names.get(k), t: x.t, o: x.o || '', due: x.due || '', s: x.s || '' });
  };
  (d.tracker || []).forEach((x) => add('Tracker', x));
  (d.area || []).forEach((x) => add('Area plan', x));
  const reqs = ((d.req && d.req.rows) || [])
    .filter((x) => areas.includes(String(x.n || '').trim().toLowerCase()))
    .map((x) => ({ area: x.n, group: x.g, coordinator: x.c || '', bud: x.bud || '', sh: x.sh || '', my: x.my || '' }));
  return J({ email, asof: d.asof, event: d.event, areas: [...names.values()], tasks, reqs });
}
async function guard(request, env) {
  const J = (o, s = 200) =>
    new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json' } });
  const email = request.headers.get('Cf-Access-Authenticated-User-Email');
  if (!email) return { err: J({ error: 'Sign-in required' }, 401) };
  if (!env.SHEET_ID || !env.GOOGLE_SA_EMAIL || !env.GOOGLE_SA_KEY)
    return { err: J({ error: 'Server not configured' }, 500) };
  let b;
  try {
    b = await request.json();
  } catch {
    return { err: J({ error: 'Bad request' }, 400) };
  }
  return { J, email, b, areas: coordAreas(env, email), ts: new Date().toLocaleString('en-GB', { timeZone: 'Asia/Kolkata' }) };
}
async function onEscalate({ request, env }) {
  const g = await guard(request, env);
  if (g.err) return g.err;
  const { J, email, b, ts } = g,
    area = clean(b.area, 120),
    title = clean(b.title, 150),
    det = clean(b.details, 1500);
  const sev = SEV.includes(b.severity) ? b.severity : 'Medium',
    from = FROM.includes(b.from) ? b.from : 'Other',
    by = clean(b.needed_by, 10);
  if (!inAreas(g.areas, area)) return J({ error: 'That area is not assigned to you' }, 403);
  if (!area || !title || !det || !okDate(by)) return J({ error: 'Area, title and details are needed' }, 400);
  try {
    await append(
      await token(env),
      env,
      [[ts, email, clean(b.name, 60), area, sev, title, det, from, by, 'Open', '']],
      'Escalations',
      HEAD_ESC,
    );
  } catch (x) {
    return J({ error: String(x.message || x) }, 502);
  }
  return J({ saved: 1 });
}
const HEAD_REQ = ['Received (IST)', 'Submitted by (email)', 'Name given', 'Area', 'Item', 'Status', 'Applied to sheet?'];
async function onReqStatus({ request, env }) {
  const g = await guard(request, env);
  if (g.err) return g.err;
  const { J, email, b, ts } = g;
  const ch = Array.isArray(b.changes) ? b.changes.slice(0, 40) : [];
  const rows = [];
  for (const c of ch) {
    const area = clean(c && c.area, 120),
      kind = ['Requirement', 'Budget'].includes(c && c.kind) ? c.kind : '',
      st = ['Pending', 'Done'].includes(c && c.status) ? c.status : '';
    if (!area || !kind || !st || !inAreas(g.areas, area)) continue;
    rows.push([ts, email, clean(b.name, 60), area, kind + (clean(c.group, 40) ? ' (' + clean(c.group, 40) + ')' : ''), st, '']);
  }
  if (!rows.length) return J({ error: 'Nothing to save' }, 400);
  try {
    await append(await token(env), env, rows, 'Requirement Updates', HEAD_REQ);
  } catch (x) {
    return J({ error: String(x.message || x) }, 502);
  }
  return J({ saved: rows.length });
}
const HEAD_ESU = ['Received (IST)', 'Updated by (email)', 'Name given', 'Area', 'Escalation', 'Status', 'Applied to sheet?'];
async function onEscStatus({ request, env }) {
  const g = await guard(request, env);
  if (g.err) return g.err;
  const { J, email, b, ts } = g;
  const rows = [];
  for (const c of (Array.isArray(b.changes) ? b.changes : []).slice(0, 20)) {
    const area = clean(c && c.area, 120),
      title = clean(c && c.title, 200),
      st = ['Resolved', 'Open'].includes(c && c.status) ? c.status : '';
    if (!area || !title || !st || !inAreas(g.areas, area)) continue;
    rows.push([ts, email, clean(b.name, 60), area, title, st, '']);
  }
  if (!rows.length) return J({ error: 'Nothing to save' }, 400);
  try {
    await append(await token(env), env, rows, 'Escalation Updates', HEAD_ESU);
  } catch (x) {
    return J({ error: String(x.message || x) }, 502);
  }
  return J({ saved: rows.length });
}

// ---- Government permissions. One tab, "Permissions", used as a history log: every save adds a row and the newest row for an ID wins.
// Nothing already in the sheet is ever changed. The first visit adds the starting list (suggested dates and owners, to be confirmed).
const HEAD_PERM = ['Updated (IST)', 'Updated by (email)', 'ID', 'Department', 'Permission', 'Area', 'Owner', 'Apply by', 'Needed by', 'Status', 'Applied on', 'Received on', 'Notes'];
const PERM_STATUS = ['Not started', 'Preparing papers', 'Applied', 'Follow-up needed', 'Received', 'Not needed'];
const PERM_SEED = [
  ['p1', 'Collector Office', 'Coordination meeting / event permission', 'Venue overall', 'Sw Tapomula / Sw Sitamshu', '2027-01-04', '2027-01-15'],
  ['p2', 'Police', 'Event, crowd and security permission', 'Traffic, parking, security', 'Sw Kaalya / Sw Citrantaga / Sw Prapana', '2027-01-11', '2027-02-10'],
  ['p3', 'Road / Highway', 'Road use, diversions and signage', 'Traffic, parking, security', 'Sw Kaalya / Sw Citrantaga / Sw Prapana', '2027-01-11', '2027-02-10'],
  ['p4', 'Fire Service', 'Fire safety clearance (NOC)', 'Traffic, parking, security', 'Sw Kaalya / Sw Citrantaga / Sw Prapana', '2027-01-18', '2027-02-15'],
  ['p5', 'Electrical lines', 'Power line clearance / temporary connection', 'Electrical', 'Sw Dridapada / Sw Vajaadunda', '2027-01-04', '2027-02-01'],
  ['p6', 'Forest Department', 'Forest land / access permission', 'Venue overall', 'Sw Tapomula / Sw Sitamshu', '2027-01-04', '2027-02-01'],
  ['p7', 'PWD', 'Dais setup permission', 'Venue overall', 'Sw Tapomula / Sw Sitamshu', '2027-01-18', '2027-02-15'],
  ['p8', 'TWAD Board', 'Water supply / plumbing permission', 'Plumbing', 'Sw Jwalesh', '2027-01-18', '2027-02-15'],
  ['p9', 'Food Safety', 'Food safety licence for food stalls and annadanam', 'Food safety', 'Sw Akampita / Sw Devabahu', '2027-01-25', '2027-02-22'],
  ['p10', 'STP', 'Sewage treatment plant clearance', 'STP', 'Sw Marutha / Sw Marula', '2027-01-18', '2027-02-15'],
];
const permObj = (r) => ({ id: r[2] || '', dept: r[3] || '', what: r[4] || '', area: r[5] || '', owner: r[6] || '', apply_by: r[7] || '', need_by: r[8] || '', status: PERM_STATUS.includes(r[9]) ? r[9] : 'Not started', applied_on: r[10] || '', received_on: r[11] || '', notes: r[12] || '', by: r[1] || '', at: r[0] || '' });
async function onPermissions({ request, env }) {
  const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  const email = request.headers.get('Cf-Access-Authenticated-User-Email');
  if (!email) return J({ error: 'Sign-in required' }, 401);
  if (!env.SHEET_ID || !env.GOOGLE_SA_EMAIL || !env.GOOGLE_SA_KEY) return J({ error: 'Server not configured' }, 500);
  if (coordAreas(env, email)) return J({ error: 'Not available for this sign-in' }, 403);
  try {
    const tok = await token(env);
    const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${env.SHEET_ID}/values/${encodeURIComponent("'Permissions'!A:M")}`, { headers: { Authorization: 'Bearer ' + tok } });
    let vals = r.ok ? (await r.json()).values || [] : [];
    if (!r.ok && r.status !== 400) throw new Error('Permissions read failed (' + r.status + ')');
    if (vals.length < 2) {
      const ts = new Date().toLocaleString('en-GB', { timeZone: 'Asia/Kolkata' });
      const rows = PERM_SEED.map(([id, d, w, a, o, ap, nb]) => [ts, 'Starting list (suggested - please confirm)', id, d, w, a, o, ap, nb, 'Not started', '', '', '']);
      await append(tok, env, rows, 'Permissions', HEAD_PERM);
      vals = [HEAD_PERM, ...rows];
    }
    const by = new Map();
    for (const row of vals.slice(1)) if (row[2]) by.set(row[2], permObj(row));
    return J({ rows: [...by.values()] });
  } catch (x) {
    return J({ error: String(x.message || x) }, 502);
  }
}
async function onPermission({ request, env }) {
  const g = await guard(request, env);
  if (g.err) return g.err;
  const { J, email, b, ts } = g;
  if (g.areas) return J({ error: 'Not available for this sign-in' }, 403);
  const id = /^p[a-z0-9]{1,12}$/.test(String(b.id || '')) ? b.id : 'p' + Date.now().toString(36),
    dept = clean(b.dept, 120),
    what = clean(b.what, 300),
    st = PERM_STATUS.includes(b.status) ? b.status : 'Not started',
    d = ['apply_by', 'need_by', 'applied_on', 'received_on'].map((k) => clean(b[k], 10));
  if (!dept) return J({ error: 'Department is needed' }, 400);
  if (!d.every(okDate)) return J({ error: 'Check the dates' }, 400);
  try {
    await append(await token(env), env, [[ts, email, id, dept, what, clean(b.area, 120), clean(b.owner, 300), d[0], d[1], st, d[2], d[3], clean(b.notes, 1000)]], 'Permissions', HEAD_PERM);
  } catch (x) {
    return J({ error: String(x.message || x) }, 502);
  }
  return J({ saved: 1, id });
}

// ---- Live execution data: the Tracker and Monthly Milestone tabs of the Execution Sheet, read on demand (cached 60 seconds). Read only.
const MON3 = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function parseDue(v) {
  v = String(v || '').trim();
  if (!v) return '';
  let d, m, y;
  let x = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (x) return v;
  if ((x = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) { m = +x[1]; d = +x[2]; y = +x[3]; }
  else if ((x = v.match(/^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([A-Za-z]{3})[a-z]*(?:[\s-]+(\d{2,4}))?$/))) {
    d = +x[1]; m = MON3[x[2].toLowerCase()]; y = x[3] ? +x[3] : 0;
    if (y && y < 100) y += 2000;
  } else return '';
  if (!m || !d || d > 31) return '';
  if (!y) y = m >= 4 ? 2026 : 2027; // the event year runs April 2026 to March 2027
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
let execCache = { t: 0, body: null };
async function onExecution({ request, env }) {
  const H = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  if (!request.headers.get('Cf-Access-Authenticated-User-Email')) return new Response('{"error":"Sign-in required"}', { status: 401, headers: H });
  if (!env.SHEET_ID || !env.GOOGLE_SA_EMAIL || !env.GOOGLE_SA_KEY) return new Response('{"configured":false}', { headers: H });
  try {
    if (!execCache.body || Date.now() - execCache.t > 60000) {
      const tok = await token(env, 'https://www.googleapis.com/auth/spreadsheets.readonly');
      const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${env.SHEET_ID}/values:batchGet?majorDimension=ROWS&ranges=${encodeURIComponent("'Tracker'!A1:K3000")}&ranges=${encodeURIComponent("'Monthly Milestone'!A1:K400")}`, { headers: { Authorization: 'Bearer ' + tok } });
      if (!r.ok) throw new Error('Google read ' + r.status);
      const j = await r.json(), T = j.valueRanges[0].values || [], M = j.valueRanges[1].values || [];
      const th = (T[0] || []).map((x) => String(x).trim().toLowerCase()), ix = (n) => th.indexOf(n);
      const cA = ix('area'), cT = ix('action item'), cO = ix('owner'), cE = ix('planned end date'), cS = ix('status');
      if ([cA, cT, cO, cE, cS].some((c) => c < 0)) throw new Error('Tracker headings changed');
      const tracker = [];
      for (const row of T.slice(1)) {
        const t = String(row[cT] || '').replace(/\s+/g, ' ').trim(), st = String(row[cS] || '').trim().toLowerCase();
        if (!t || st === 'done' || st === 'completed') continue;
        tracker.push({ a: String(row[cA] || '').trim(), t, o: String(row[cO] || '').replace(/\s+/g, ' ').trim(), due: parseDue(row[cE]), s: 'Pending' });
      }
      const mh = (M[0] || []).map((x) => String(x).trim().toLowerCase());
      const mC = mh.indexOf('milestone'), mS = mh.indexOf('status');
      if (mC < 0 || mS < 0) throw new Error('Milestone headings changed');
      const milestones = [];
      for (const row of M.slice(1)) {
        const t = String(row[mC] || '').trim();
        if (!t) continue;
        const st = String(row[mS] || '').trim().toLowerCase();
        milestones.push({ m: String(row[0] || ''), y: String(row[1] || '').trim(), t, a: String(row[3] || '').trim(), done: st === 'done', s: st || 'pending', days: null });
      }
      // Area tasks come from the "Dashboard Feed" tab, which the hourly Apps Script in the sheet rebuilds. Optional: absent until the script is installed.
      let area = [];
      try {
        const fr = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${env.SHEET_ID}/values/${encodeURIComponent("'Dashboard Feed'!A1:F3000")}`, { headers: { Authorization: 'Bearer ' + tok } });
        if (fr.ok) {
          const F = (await fr.json()).values || [];
          if (F[0] && String(F[0][0]).trim() === 'Area' && String(F[0][1]).trim() === 'Task')
            area = F.slice(1).filter((x) => x[1]).map((x) => ({ a: String(x[0] || '').trim(), t: String(x[1]).trim(), o: String(x[2] || '').trim(), due: /^\d{4}-\d{2}-\d{2}$/.test(x[3] || '') ? x[3] : '', s: ['Pending', 'In Progress', 'Not started'].includes(x[4]) ? x[4] : 'Not started' }));
        }
      } catch (e) { /* keep the snapshot */ }
      execCache = { t: Date.now(), body: JSON.stringify({ configured: true, at: new Date().toISOString(), tracker, milestones, area }) };
    }
    return new Response(execCache.body, { headers: H });
  } catch (e) {
    return new Response(JSON.stringify({ configured: false, error: String((e && e.message) || e) }), { headers: H });
  }
}
async function onMeeting({ request, env }) {
  const g = await guard(request, env);
  if (g.err) return g.err;
  const { J, email, b, ts } = g,
    area = clean(b.area, 120),
    topic = clean(b.topic, 150),
    why = clean(b.why, 1500),
    d1 = clean(b.date1, 10),
    d2 = clean(b.date2, 10);
  const tod = TOD.includes(b.tod) ? b.tod : 'Any',
    mode = MODE.includes(b.mode) ? b.mode : 'Either',
    dur = [15, 30, 45, 60, 90].includes(+b.duration) ? +b.duration : 30;
  if (!inAreas(g.areas, area)) return J({ error: 'That area is not assigned to you' }, 403);
  if (!area || !topic || !why || !okDate(d1) || !okDate(d2))
    return J({ error: 'Area, topic and reason are needed' }, 400);
  try {
    await append(
      await token(env),
      env,
      [
        [
          ts,
          email,
          clean(b.name, 60),
          area,
          topic,
          why,
          d1,
          d2,
          tod,
          dur,
          mode,
          clean(b.attendees, 200),
          'Requested',
          '',
        ],
      ],
      'Meeting Requests',
      HEAD_MTG,
    );
  } catch (x) {
    return J({ error: String(x.message || x) }, 502);
  }
  return J({ saved: 1 });
}

// ---- Booking against the MSR execution calendar (CAL_ID). Calendar must be shared with the service account
// with "Make changes to events". Only free times are ever returned, never event details.
const CALSCOPE = 'https://www.googleapis.com/auth/calendar';
const IST = '+05:30';
const calCfg = (env) => ({
  id: env.CAL_ID,
  h0: +(env.CAL_START_HOUR || 10),
  h1: +(env.CAL_END_HOUR || 18),
  days: String(env.CAL_DAYS || '1,2,3,4,5,6').split(',').map(Number), // 0=Sun
});
const pad = (n) => String(n).padStart(2, '0');
const istNow = () => new Date(Date.now() + 330 * 60000);
async function busy(env, tok, date) {
  const r = await fetch('https://www.googleapis.com/calendar/v3/freeBusy', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      timeMin: date + 'T00:00:00' + IST,
      timeMax: date + 'T23:59:59' + IST,
      timeZone: 'Asia/Kolkata',
      items: [{ id: env.CAL_ID }],
    }),
  });
  if (!r.ok) throw new Error('Calendar check failed (' + r.status + ')');
  const j = await r.json();
  const c = (j.calendars || {})[env.CAL_ID] || {};
  if (c.errors && c.errors.length) throw new Error('Calendar is not shared with the service account');
  return (c.busy || []).map((b) => [Date.parse(b.start), Date.parse(b.end)]);
}
function freeSlots(cfg, date, dur, busyList) {
  const dow = new Date(Date.parse(date + 'T00:00:00' + IST) + 330 * 60000).getUTCDay();
  if (!cfg.days.includes(dow)) return [];
  const out = [],
    step = dur <= 15 ? 15 : 30,
    earliest = Date.now() + 60 * 60000;
  for (let m = cfg.h0 * 60; m + dur <= cfg.h1 * 60; m += step) {
    const st = Date.parse(date + 'T' + pad(Math.floor(m / 60)) + ':' + pad(m % 60) + ':00' + IST),
      en = st + dur * 60000;
    if (st < earliest) continue;
    if (busyList.some(([a, b]) => st < b && en > a)) continue;
    out.push(pad(Math.floor(m / 60)) + ':' + pad(m % 60));
  }
  return out;
}
const okD = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && !isNaN(Date.parse(d)) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
async function onSlots({ request, env }) {
  const J = (o, s = 200) =>
    new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  const email = request.headers.get('Cf-Access-Authenticated-User-Email');
  if (!email) return J({ error: 'Sign-in required' }, 401);
  if (!env.CAL_ID || !env.GOOGLE_SA_EMAIL || !env.GOOGLE_SA_KEY) return J({ configured: false, slots: [] });
  const u = new URL(request.url),
    date = u.searchParams.get('date'),
    dur = [15, 30, 45, 60, 90].includes(+u.searchParams.get('dur')) ? +u.searchParams.get('dur') : 30;
  const cfg = calCfg(env);
  if (!okD(date)) return J({ error: 'Pick a valid date' }, 400);
  const today = istNow().toISOString().slice(0, 10);
  if (date < today || date > new Date(Date.parse(today) + 90 * 864e5).toISOString().slice(0, 10))
    return J({ configured: true, slots: [], note: 'Choose a date in the next 90 days.' });
  try {
    const b = await busy(env, await token(env, CALSCOPE), date);
    return J({ configured: true, date, dur, slots: freeSlots(cfg, date, dur, b), hours: cfg.h0 + ':00–' + cfg.h1 + ':00 IST' });
  } catch (x) {
    return J({ error: String(x.message || x) }, 502);
  }
}
async function onBook({ request, env }) {
  const g = await guard(request, env);
  if (g.err) return g.err;
  const { J, email, b, ts } = g;
  if (!env.CAL_ID) return J({ error: 'Booking is not set up yet' }, 500);
  const area = clean(b.area, 120),
    topic = clean(b.topic, 150),
    why = clean(b.why, 1500),
    date = clean(b.date, 10),
    time = clean(b.time, 5),
    dur = [15, 30, 45, 60, 90].includes(+b.duration) ? +b.duration : 30,
    mode = MODE.includes(b.mode) ? b.mode : 'Either';
  if (!inAreas(g.areas, area)) return J({ error: 'That area is not assigned to you' }, 403);
  if (!area || !topic || !why || !okD(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
    return J({ error: 'Area, topic, reason and a slot are needed' }, 400);
  const cfg = calCfg(env);
  try {
    const tok = await token(env, CALSCOPE);
    // re-check so two people cannot take the same slot
    if (!freeSlots(cfg, date, dur, await busy(env, tok, date)).includes(time))
      return J({ error: 'That slot was just taken. Please pick another.' }, 409);
    const st = Date.parse(date + 'T' + time + ':00' + IST),
      iso = (t) => new Date(t + 330 * 60000).toISOString().slice(0, 19);
    const ev = await fetch('https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(cfg.id) + '/events', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        summary: '[MSR] ' + area + ' – ' + topic,
        description:
          'Requested by: ' + (clean(b.name, 60) || '') + ' <' + email + '>\nArea: ' + area + '\nMode: ' + mode +
          '\nAttendees: ' + clean(b.attendees, 200) + '\n\nWhy: ' + why + '\n\nBooked through Kala Bot.',
        start: { dateTime: iso(st), timeZone: 'Asia/Kolkata' },
        end: { dateTime: iso(st + dur * 60000), timeZone: 'Asia/Kolkata' },
      }),
    });
    if (!ev.ok) return J({ error: 'Could not book (' + ev.status + '). Check the calendar is shared with the service account.' }, 502);
    // log to the review sheet; a logging failure must not hide a successful booking
    try {
      await append(
        await token(env),
        env,
        [[ts, email, clean(b.name, 60), area, topic, why, date, '', time, dur, mode, clean(b.attendees, 200), 'Booked', 'Booked ' + date + ' ' + time + ' IST']],
        'Meeting Requests',
        HEAD_MTG,
      );
    } catch {}
    return J({ saved: 1, date, time, duration: dur });
  } catch (x) {
    return J({ error: String(x.message || x) }, 502);
  }
}


// ---- Live registrations: GET /api/live (read-only, from the GOY_MSR analysis sheet; no names or contact details) ----
const NUM = (v) => { v = String(v ?? '').trim().replace(/,/g, '').replace(/\+/g, '').replace(/%/g, ''); if (v === '') return null; const x = Number(v); return Number.isFinite(x) ? x : null; };
const FIND = (rows, pred) => { const i = rows.findIndex((r) => r && r.length && pred(r)); if (i < 0) throw new Error('layout changed'); return i; };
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

export function liveOverlay(S) {
  const R = S['Registrations'], G = S['GOY Registrations'], O = S['GOY Online Registrations'], V = S['MSR Volunteering'] || [], SU = S['Summary'] || [];
  let i = FIND(R, (r) => r[0] === 'Category' && r.includes('Share of 2027 Total'));
  const cm = {};
  for (let j = i + 1; R[j] && R[j][0] && R[j][0] !== 'TOTAL'; j++) cm[R[j][0]] = { y26: NUM(R[j][1]), y27: NUM(R[j][2]), y25: NUM(R[j][7]) };
  i = FIND(R, (r) => r[0] === 'Year' && /Registrations at \d+ days/.test(r[1] || ''));
  const msr = { y25: NUM(R[i + 1][1]), y26: NUM(R[i + 2][1]), y27: NUM(R[i + 3][1]) };
  const days = +(((R[i + 3][3] || '').match(/\((\d+) days before/) || R[i][1].match(/at (\d+) days/) || [])[1] || 0);
  const base = +((R[i][1].match(/at (\d+) days/) || [])[1] || days);
  i = FIND(G, (r) => r[0] === 'Year' && /GOY registrations at \d+ days/.test(r[1] || ''));
  const goyT = { y26: NUM(G[i + 1][1]), y27: NUM(G[i + 2][1]) };
  i = FIND(G, (r) => r[0] === 'Category' && r.includes('2026 (est.)'));
  const gc = {};
  for (let j = i + 1; G[j] && G[j][0] && G[j][0] !== 'TOTAL'; j++) gc[G[j][0]] = { y26: NUM(G[j][1]), y27: NUM(G[j][2]) };
  i = FIND(G, (r) => r[0] === 'Category' && r.includes('Max seats'));
  const cap = {}; let j = i + 1;
  for (; G[j] && G[j][0] && G[j][0] !== 'TOTAL'; j++) cap[G[j][0]] = { conf: NUM(G[j][1]), parked: NUM(G[j][2]), tot: NUM(G[j][3]), max: NUM(G[j][4]) };
  const cap_total = { conf: NUM(G[j][1]), parked: NUM(G[j][2]), tot: NUM(G[j][3]), max: NUM(G[j][4]) };
  i = FIND(G, (r) => r[0] === 'Category' && r.includes('India share'));
  const io = {};
  for (j = i + 1; G[j] && G[j][0]; j++) { io[G[j][0]] = { india: NUM(G[j][1]), other: NUM(G[j][2]) }; if (G[j][0] === 'TOTAL') break; }
  const oi = onlineInfo(O), series = oi.series;
  let sc = [], k = O.findIndex((r) => r[0] === 'Scenario' && (r[1] || '').includes('Projected'));
  if (k >= 0) for (j = k + 1; O[j] && O[j][0]; j++) sc.push(NUM(O[j][1]));
  if (!sc.length) sc = onlineProj(series);
  let vInfo = null, volN = null;
  try { vInfo = onlineInfo(V, false); } catch (e) { /* older layout */ }
  const vi = V.findIndex((r) => r[0] === 'Total Confirmed (incl. Attended)');
  if (vi >= 0) volN = NUM(V[vi + 1][0]);
  else { const q = V.findIndex((r) => r && r[0] === '2027 Confirmed'); if (q >= 0) volN = NUM(V[q + 1][0]); }
  let trend_msr = null;
  const th = R.findIndex((r) => r && r[0] === 'Days Before MSR' && r[3] === '2027 MSR');
  if (th >= 0) {
    const t = { days: [], y25: [], y26: [], y27: [] };
    for (j = th + 1; R[j] && /^\d+$/.test(R[j][0] || ''); j++) { t.days.push(+R[j][0]); t.y25.push(NUM(R[j][1])); t.y26.push(NUM(R[j][2])); t.y27.push(NUM(R[j][3])); }
    if (t.days.length > 1 && ['y25', 'y26', 'y27'].every((q) => t[q].some((v) => v != null))) trend_msr = t;
  }
  const am = JSON.stringify(SU).match(/As of (\d{1,2}) (\w{3}) (\d{4})/);
  const asof = am ? `${am[3]}-${MON[am[2]]}-${am[1].padStart(2, '0')}` : null;
  const msrCnt = Object.fromEntries(Object.entries(cm).map(([n, v]) => [n, v.y27]).sort((a, b) => b[1] - a[1]));
  return {
    asof, reg: { msr: msr.y27, msr26: msr.y26, msr25: msr.y25, goy: goyT.y27, goy26: goyT.y26, online: series.length ? series[series.length - 1][1] : null, vol: volN },
    cnt: { MSR: msrCnt, GOY: Object.fromEntries(Object.entries(cap).map(([n, v]) => [n, v.tot])) },
    cap: Object.fromEntries(Object.entries(cap).map(([n, v]) => [n, v.max])),
    online: { series, proj: { same: sc[0], spike: sc[1], higher: sc[2] } },
    cmp_msr: Object.fromEntries(Object.entries(cm).map(([n, v]) => [n, { y25: v.y25, y26: v.y26, y27: v.y27 }])),
    cmpr: compareRegs(S, isoMinus(base), { msr: msr.y27, goy: goyT.y27, online: series.length ? series[series.length - 1][1] : null, vol: volN, oi, vi: vInfo, base: base !== days ? base : null }),
    cmp_goy: gc, trend_msr, days, regx: { cap, cap_total, io, volN },
  };
}
let liveCache = { t: 0, body: null };
async function onLive({ env }) {
  const H = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  if (!env.ANALYSIS_SHEET_ID || !env.GOOGLE_SA_EMAIL || !env.GOOGLE_SA_KEY) return new Response('{"configured":false}', { headers: H });
  try {
    if (!liveCache.body || Date.now() - liveCache.t > 60000) {
      const tok = await token(env, 'https://www.googleapis.com/auth/spreadsheets.readonly');
      const names = ['Summary', 'Registrations', 'GOY Registrations', 'GOY Online Registrations', 'MSR Volunteering', 'MSR Seating Forecast', 'GOY Forecast', 'GOY Online Forecast', 'MSR Volunteering Forecast'];
      const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${env.ANALYSIS_SHEET_ID}/values:batchGet?majorDimension=ROWS&` + names.map((n) => 'ranges=' + encodeURIComponent(n)).join('&'), { headers: { Authorization: 'Bearer ' + tok } });
      if (!r.ok) throw new Error('Google read ' + r.status + ' ' + ((await r.text().catch(() => '')).slice(0, 160)));
      const j = await r.json(), S = {};
      j.valueRanges.forEach((v, x) => (S[names[x]] = v.values || []));
      liveCache = { t: Date.now(), body: JSON.stringify({ configured: true, ...liveOverlay(S) }) };
    }
    return new Response(liveCache.body, { headers: H });
  } catch (e) {
    return new Response(JSON.stringify({ configured: false, error: String((e && e.message) || e) }), { headers: H });
  }
}

export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    const who = request.headers.get('Cf-Access-Authenticated-User-Email');
    // Defence in depth: a coordinator email can only reach its own page, the API and shared styling.
    if (who && coordAreas(env, who) && !/^\/(coordinators(\/|$)|api\/|assets\/|style\.css$|icons\.js$)/.test(u.pathname))
      return u.pathname === '/' ? Response.redirect(new URL('/coordinators/', request.url), 302) : new Response('Not allowed', { status: 403 });
    if (u.pathname === '/api/live' && request.method === 'GET') return onLive({ env });
    if (u.pathname === '/api/slots') {
      if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
      return onSlots({ request, env });
    }
    if (u.pathname === '/api/book') {
      if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
      return onBook({ request, env });
    }
    if (u.pathname === '/api/me') {
      if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
      return onMe({ request, env });
    }
    if (u.pathname === '/api/check') {
      const J = (o) => new Response(JSON.stringify(o, null, 2), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
      if (!request.headers.get('Cf-Access-Authenticated-User-Email')) return J({ error: 'Sign-in required' });
      const out = {
        settings: { SHEET_ID: !!env.SHEET_ID, ANALYSIS_SHEET_ID: !!env.ANALYSIS_SHEET_ID, GOOGLE_SA_EMAIL: !!env.GOOGLE_SA_EMAIL, GOOGLE_SA_KEY: !!env.GOOGLE_SA_KEY },
        steps: [],
      };
      const step = (name, ok, note = '') => out.steps.push({ step: name, ok, note });
      try {
        const tok = await token(env);
        step('Google sign-in with the service account', true);
        for (const [label, id] of [['Execution Sheet (writes)', env.SHEET_ID], ['Analysis sheet (live numbers)', env.ANALYSIS_SHEET_ID]]) {
          if (!id) { step(label, false, 'not set'); continue; }
          const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${id}?fields=sheets.properties.title`, { headers: { Authorization: 'Bearer ' + tok } });
          const j = await r.json().catch(() => ({}));
          step(label, r.ok, r.ok ? (j.sheets || []).length + ' tabs readable' : 'Google said ' + r.status + (j.error ? ': ' + j.error.message : ''));
        }
      } catch (x) {
        step('Google sign-in with the service account', false, String(x.message || x));
      }
      return J(out);
    }
    if (u.pathname === '/api/status')
      return Response.json(
        {
          configured: Boolean(
            env.SHEET_ID &&
            env.GOOGLE_SA_EMAIL &&
            env.GOOGLE_SA_KEY &&
            request.headers.get('Cf-Access-Authenticated-User-Email'),
          ),
        },
        { headers: { 'Cache-Control': 'no-store' } },
      );
    if (u.pathname === '/api/update') {
      if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
      return onRequestPost({ request, env });
    }
    if (u.pathname === '/api/execution' && request.method === 'GET') return onExecution({ request, env });
    if (u.pathname === '/api/permissions' && request.method === 'GET') return onPermissions({ request, env });
    if (u.pathname === '/api/permission') {
      if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
      return onPermission({ request, env });
    }
    if (u.pathname === '/api/escstatus') {
      if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
      return onEscStatus({ request, env });
    }
    if (u.pathname === '/api/reqstatus') {
      if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
      return onReqStatus({ request, env });
    }
    if (u.pathname === '/api/escalate' || u.pathname === '/api/meeting') {
      if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
      return (u.pathname === '/api/escalate' ? onEscalate : onMeeting)({ request, env });
    }
    return env.ASSETS.fetch(request);
  },
};
