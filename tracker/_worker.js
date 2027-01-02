// Cloudflare Pages Function: POST /api/update
// Saves task changes into the task's own row of the Execution Sheet and logs each one in the "Coordinator Updates" tab. It never deletes rows.
// Needs Cloudflare Access in front (it refuses requests without a signed-in email).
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
      '', lit(area), lit(task), lit(clean(it.owner, 120)), '', '', '', due,
      `=IF(NOT(ISNUMBER(H${row})), "", H${row} - TODAY())`,
      lit(clean(it.notes, 1600)), '', `=IF(NOT(ISNUMBER(K${row})), "", K${row} - TODAY())`,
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

// ---- Kala is where people work; the Execution Sheet is its database. A saved change is written into the task's own row
// (Area Milestones or Tracker), and "Coordinator Updates" keeps who changed what, with the old value.
const AREA_TAB = ' Area Milestones';
const NO_AREA = 'No area set';
const TO_AREA = { 'Not started': '', Pending: 'Pending', 'In progress': 'In Process', Blocked: 'Pending', Done: 'Completed' };
const TO_TRACK = { 'Not started': 'Pending', Pending: 'Pending', 'In progress': 'Pending', Blocked: 'Pending', Done: 'Done' };
const FROM_SHEET = { completed: 'Done', done: 'Done', 'in process': 'In progress', 'in progress': 'In progress', pending: 'Pending', 'not started': 'Not started' };
const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
// Text typed by people is stored as text, never run as a formula.
const lit = (v) => (/^[=+\-@']/.test(v) ? "'" + v : v);
const cell = (r, i) => (i < 0 ? '' : String((r || [])[i] ?? '').trim());
const hidden = (v) => /\d[\d\s-]{8,}\d|₹|\brs\.?\s*\d|\blakhs?\b|\bcrores?\b/i.test(v); // phone numbers and amounts never go to the page
function heads(row, want) {
  const h = (row || []).map(norm), c = {};
  for (const [k, names] of Object.entries(want)) c[k] = h.findIndex((x) => names.includes(x));
  return c;
}
const areaCols = (row) => {
  const c = heads(row, { a: ['area'], t: ['task'], o: ['task owner'], due: ['due date (static)'], n: ['remarks'], rev: ['revised date'], s: ['status'], end: ['actual end date'], dash: ['status (for dashboard)'] });
  if ([c.a, c.t, c.o, c.due, c.rev, c.s].some((x) => x < 0)) throw new Error('Area Milestones headings changed');
  return c;
};
const trackCols = (row) => {
  const c = heads(row, { a: ['area'], t: ['action item'], o: ['owner'], due: ['planned end date'], s: ['status'], n: ['remarks'], md: ['date of meeting'], mt: ['meeting title'] });
  if ([c.a, c.t, c.o, c.due, c.s].some((x) => x < 0)) throw new Error('Tracker headings changed');
  return c;
};
function readTask(src, c, r) {
  const st = src === 'Area' ? cell(r, c.s) || (FROM_SHEET[norm(cell(r, c.dash))] ? cell(r, c.dash) : '') : cell(r, c.s);
  const note = cell(r, c.n).replace(/\s+/g, ' ');
  return {
    a: cell(r, c.a) || NO_AREA,
    t: cell(r, c.t).replace(/\s+/g, ' '),
    o: cell(r, c.o).replace(/\s+/g, ' '),
    due: src === 'Area' ? parseDue(cell(r, c.rev)) || parseDue(cell(r, c.due)) : parseDue(cell(r, c.due)),
    ...(src === 'Area' && parseDue(cell(r, c.rev)) && parseDue(cell(r, c.due)) && parseDue(cell(r, c.rev)) !== parseDue(cell(r, c.due)) ? { d0: parseDue(cell(r, c.due)) } : {}),
    s: FROM_SHEET[norm(st)] || (src === 'Area' ? 'Not started' : 'Pending'),
    n: hidden(note) ? '' : note,
    ...(src === 'Tracker' && (cell(r, c.md) || cell(r, c.mt)) ? { md: parseDue(cell(r, c.md)), mt: hidden(cell(r, c.mt)) ? '' : cell(r, c.mt).replace(/\s*\(Kala draft[^)]*\)/i, '').replace(/^From meeting\s*"?|"$/gi, '').slice(0, 120) } : {}),
  };
}
async function sheetGet(env, tok, ranges, extra = '') {
  const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${env.SHEET_ID}/values:batchGet?majorDimension=ROWS${extra}${ranges.map((x) => '&ranges=' + encodeURIComponent(x)).join('')}`, { headers: { Authorization: 'Bearer ' + tok } });
  if (!r.ok) throw new Error('Google read ' + r.status);
  return (await r.json()).valueRanges.map((v) => v.values || []);
}
async function sheetPut(env, tok, data) {
  if (!data.length) return;
  const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${env.SHEET_ID}/values:batchUpdate`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' },
    body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data }),
  });
  if (!r.ok) throw new Error('Sheet write failed (' + r.status + ')');
}
// Finds the one row a change belongs to: the row Kala showed if it still holds that task, otherwise a unique match on area + task.
function findRow(rows, c, was, hint) {
  const same = (r) => r && norm(cell(r, c.a) || NO_AREA) === norm(was.area) && norm(cell(r, c.t)) === norm(was.task);
  if (hint > 1 && same(rows[hint - 1])) return hint;
  const hits = [];
  rows.forEach((r, i) => i > 0 && same(r) && hits.push(i + 1));
  return hits.length === 1 ? hits[0] : hits.length ? -1 : 0;
}
async function applyChanges(env, tok, list) {
  const [A, T] = await sheetGet(env, tok, [`'${AREA_TAB}'!A1:Q4000`, "'Tracker'!A1:N4000"]);
  const tabs = { Area: [AREA_TAB, A, areaCols(A[0])], Tracker: ['Tracker', T, trackCols(T[0])] };
  const data = [], out = [];
  for (const x of list) {
    let src = x.src, row = 0;
    if (tabs[src]) row = findRow(tabs[src][1], tabs[src][2], x.was, x.row);
    else {
      const ra = findRow(A, tabs.Area[2], x.was, 0), rt = findRow(T, tabs.Tracker[2], x.was, 0);
      if (ra && rt) row = -1;
      else (src = ra ? 'Area' : 'Tracker'), (row = ra || rt);
    }
    if (row < 1) { out.push({ ok: false, why: row < 0 ? 'this task is listed more than once in the sheet' : 'this task is no longer in the sheet; refresh the page' }); continue; }
    const [tab, rows, c] = tabs[src], now = readTask(src, c, rows[row - 1]), did = [];
    const put = (i, v) => i >= 0 && data.push({ range: `'${tab}'!${colLetter(i)}${row}`, values: [[v]] });
    const raw = rows[row - 1];
    if (x.set.status !== undefined && x.set.status !== now.s) {
      const v = (src === 'Area' ? TO_AREA : TO_TRACK)[x.set.status];
      put(c.s, v);
      if (src === 'Area' && c.dash >= 0 && !v && FROM_SHEET[norm(cell(raw, c.dash))] === 'Done') put(c.dash, 'Pending');
      if (src === 'Area' && x.set.status === 'Done' && !cell(raw, c.end)) put(c.end, istToday());
      if (src === 'Area' && now.s === 'Done') put(c.end, '');
      did.push(`status ${now.s} > ${x.set.status}`);
    }
    if (x.set.end && x.set.end !== now.due) {
      if (src === 'Area') {
        // The first due date stays as planned; a changed date goes into "Revised Date".
        if (cell(raw, c.due)) {
          put(c.rev, x.set.end);
          if (!cell(raw, c.rev + 1) && norm((rows[0] || [])[c.rev + 1]).startsWith('days rema')) put(c.rev + 1, `=IF(NOT(ISNUMBER(${colLetter(c.rev)}${row})), "", ${colLetter(c.rev)}${row} - TODAY())`);
        } else put(c.due, x.set.end);
      } else put(c.due, x.set.end);
      did.push(`due ${now.due || 'none'} > ${x.set.end}`);
    }
    if (x.set.owner !== undefined && norm(x.set.owner) !== norm(now.o)) { put(c.o, lit(x.set.owner)); did.push(`owner ${now.o || 'none'} > ${x.set.owner || 'none'}`); }
    if (x.set.area && norm(x.set.area) !== norm(now.a)) { put(c.a, lit(x.set.area)); did.push(`area ${now.a} > ${x.set.area}`); }
    if (x.set.task && norm(x.set.task) !== norm(now.t)) { put(c.t, lit(x.set.task)); did.push(`task name was "${now.t}"`); }
    if (x.set.notes !== undefined && x.set.notes !== now.n) {
      const old = cell(raw, c.n);
      // Remarks the page could not show, or that changed meanwhile, are kept and the new note is added after them.
      if (old && (now.n !== (x.was.notes || '') || !now.n)) { if (x.set.notes) put(c.n, lit(old + ' | ' + x.set.notes)); }
      else put(c.n, lit(x.set.notes));
      did.push('remarks were: ' + (old.slice(0, 300) || 'empty'));
    }
    out.push({ ok: true, src, row, did });
  }
  await sheetPut(env, tok, data);
  return out;
}

async function onRequestPost({ request, env }) {
  const g = await guard(request, env);
  if (g.err) return g.err;
  const { J, email, b, areas, ts } = g;
  const ch = Array.isArray(b.changes) ? b.changes.slice(0, 60).filter((c) => c && inAreas(areas, c.area) && inAreas(areas, (c.was && c.was.area) || c.area)) : [];
  if (!ch.length) return J({ error: 'Nothing to save' }, 400);
  const name = clean(b.name, 60), items = [];
  for (const c of ch) {
    const area = clean(c.area, 120), task = clean(c.task, 300), st = STATUS.includes(c.status) ? c.status : '', s = clean(c.start, 10), e = clean(c.end, 10);
    if (!area || !task || !okDate(s) || !okDate(e)) continue;
    const w = c.was || {};
    items.push({
      isNew: c.isNew === true, area, task, st, s, e, owner: clean(c.owner, 120), notes: clean(c.notes, 1600),
      src: ['Area', 'Tracker'].includes(c.src) ? c.src : '', row: Number.isInteger(c.row) ? c.row : 0,
      was: { area: clean(w.area || area, 120), task: clean(w.task || task, 300), notes: clean(w.notes, 1600) },
      set: { ...(st ? { status: st } : {}), ...(e ? { end: e } : {}), ...(c.owner !== undefined ? { owner: clean(c.owner, 120) } : {}), ...(c.notes !== undefined ? { notes: clean(c.notes, 1600) } : {}), area, task },
    });
  }
  if (!items.length) return J({ error: 'No valid changes' }, 400);
  let res;
  try {
    const tok = await token(env);
    const edits = items.filter((x) => !x.isNew), adds = items.filter((x) => x.isNew);
    const r1 = edits.length ? await applyChanges(env, tok, edits) : [];
    if (adds.length) await areaAdd(env, tok, adds.map((x) => ({ area: x.area, task: x.task, status: x.st, end: x.e, owner: x.owner, notes: x.notes })));
    res = items.map((x) => (x.isNew ? { ok: true, src: 'Area', did: ['new task'] } : r1[edits.indexOf(x)]));
    execCache = { t: 0, body: null };
    try {
      await append(tok, env, items.map((x, i) => {
        const r = res[i];
        return [ts, email, name, x.area, x.task, x.st, x.s, x.e, r.ok ? `Yes, ${r.src === 'Area' ? 'Area Milestones' : 'Tracker'}${r.row ? ' row ' + r.row : ''}: ${r.did.join('; ') || 'no change needed'}`.slice(0, 900) : 'No: ' + r.why];
      }));
    } catch (e) { /* the task itself is already saved; only the history line is missing */ }
  } catch (x) {
    return J({ error: String(x.message || x) }, 502);
  }
  const bad = res.filter((r) => !r.ok);
  if (bad.length === res.length) return J({ error: bad[0].why }, 409);
  return J({ saved: res.length - bad.length, results: res.map((r) => ({ ok: r.ok, why: r.why || '' })) });
}

// ---- Monthly milestones: tick or reopen, written to the milestone's own row.
async function onMilestone({ request, env }) {
  const g = await guard(request, env);
  if (g.err) return g.err;
  const { J, b } = g;
  const t = clean(b.t, 400), m = clean(b.m, 20), y = clean(b.y, 6), isDone = b.done === true;
  if (!t || typeof b.done !== 'boolean') return J({ error: 'Bad request' }, 400);
  try {
    const tok = await token(env), [M] = await sheetGet(env, tok, ["'Monthly Milestone'!A1:K1000"]);
    const c = heads(M[0], { t: ['milestone'], a: ['area'], s: ['status'], d: ['actual date of completion'] });
    if (c.t < 0 || c.s < 0) throw new Error('Milestone headings changed');
    const hits = [];
    M.forEach((r, i) => i > 0 && norm(cell(r, c.t)) === norm(t) && norm(cell(r, 0)) === norm(m) && cell(r, 1) === y && hits.push(i + 1));
    if (hits.length !== 1) return J({ error: hits.length ? 'this milestone is listed more than once in the sheet' : 'this milestone is no longer in the sheet; refresh the page' }, 409);
    if (g.areas && !(c.a >= 0 && msAreas(cell(M[hits[0] - 1], c.a)).some((a) => g.areas.map(norm).includes(a)))) return J({ error: 'This milestone is not assigned to your area' }, 403);
    const row = hits[0], data = [{ range: `'Monthly Milestone'!${colLetter(c.s)}${row}`, values: [[isDone ? 'done' : 'Pending']] }];
    if (c.d >= 0 && isDone && !cell(M[row - 1], c.d)) data.push({ range: `'Monthly Milestone'!${colLetter(c.d)}${row}`, values: [[istToday()]] });
    if (c.d >= 0 && !isDone) data.push({ range: `'Monthly Milestone'!${colLetter(c.d)}${row}`, values: [['']] });
    await sheetPut(env, tok, data);
    execCache = { t: 0, body: null };
    try { await append(tok, env, [[g.ts, g.email, clean(b.name, 60), 'Monthly Milestone', t, isDone ? 'Done' : 'Pending', '', '', `Yes, Monthly Milestone row ${row}`]]); } catch (e) { /* history line only */ }
  } catch (x) {
    return J({ error: String(x.message || x) }, 502);
  }
  return J({ saved: 1 });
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
// A monthly milestone can belong to several areas: "MSR - Traffic; MSR - Parking".
const msAreas = (v) => String(v || '').split(/[;\n]/).map(norm).filter(Boolean);
const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const monthEnd = (m, y) => { const i = MONTH_NAMES.indexOf(norm(m)); return i < 0 || !/^\d{4}$/.test(y) ? '' : new Date(Date.UTC(+y, i + 1, 0)).toISOString().slice(0, 10); };
async function onMe({ request, env }) {
  const J = (o, s = 200) =>
    new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  const email = request.headers.get('Cf-Access-Authenticated-User-Email');
  if (!email) return J({ error: 'Sign-in required' }, 401);
  let areas = coordAreas(env, email);
  // The core team can look at Kala as one coordinator, or at one area. Coordinators never get this: their areas come only from the access list.
  const view = !areas && AUTH.google, sp = new URL(request.url).searchParams, want = norm(sp.get('area')), as = norm(sp.get('as'));
  let person = null, staff = [];
  if (view) {
    const all = await accessList(env).catch(() => new Map());
    staff = [...all].filter(([, x]) => !x.core && x.areas.length).map(([e, x]) => ({ email: e, name: x.name || e, areas: x.areas }));
    person = as ? staff.find((x) => x.email === as) : null;
    if (as && !person) return J({ error: 'This person is not an active coordinator in the Kala Access list.' }, 404);
    areas = person ? person.areas.map((a) => a.trim().toLowerCase()) : want ? [want] : ['-'];
  }
  if (!areas || !areas.length) return J({ error: 'This email is not set up as an area coordinator.' }, 403);
  const r = await env.ASSETS.fetch(new Request(new URL('/data.json', request.url)));
  const d = await r.json();
  let live = false, updates = {};
  if (env.SHEET_ID && env.GOOGLE_SA_EMAIL && env.GOOGLE_SA_KEY) {
    try {
      const x = await execData(env, new URL(request.url).searchParams.has('fresh'));
      d.tracker = x.tracker;
      d.area = x.area;
      d.milestones = x.milestones;
      d.esc = x.esc;
      d.resolved = x.resolved;
      d.mtg = x.mtg;
      d.asof = istToday();
      updates = x.req;
      live = true;
    } catch (e) { /* fall back to the saved copy; the page says so */ }
  }
  const names = new Map();
  const tasks = [];
  const seen = new Map(), mine = new Set(areas.map(norm));
  const add = (src, x) => {
    const k = norm(x.a);
    if (!mine.has(k)) return;
    if (!names.has(k)) names.set(k, String(x.a).trim());
    const id = k + '|' + norm(x.t), was = seen.get(id), ref = { src: src === 'Meeting tracker' ? 'Tracker' : 'Area', row: x.r || 0 };
    if (was && !was.at.some((y) => y.src === ref.src)) {
      // The same task is in both tabs: one line here, saved to both.
      was.at.push(ref);
      was.src += ' + ' + src;
      if (was.s === 'Done' && x.s !== 'Done') was.s = x.s;
      was.due = was.due || x.due || '';
      was.o = was.o || x.o || '';
      was.start = was.start || x.st || '';
      if (x.md || x.mt) Object.assign(was, { md: x.md, mt: x.mt });
      return;
    }
    const t = { src, at: [ref], area: names.get(k), t: x.t, o: x.o || '', due: x.due || '', s: x.s || '', start: x.st || '', row: x.r || 0, ...(x.d0 ? { d0: x.d0 } : {}), ...(x.md || x.mt ? { md: x.md, mt: x.mt } : {}) };
    tasks.push(t);
    if (!was) seen.set(id, t);
  };
  (d.area || []).forEach((x) => add('Area plan', x));
  (d.tracker || []).forEach((x) => add('Meeting tracker', x));
  const reqs = ((d.req && d.req.rows) || [])
    .filter((x) => areas.includes(String(x.n || '').trim().toLowerCase()))
    .map((x) => ({ area: x.n, group: x.g, coordinator: x.c || '', bud: x.bud || '', sh: x.sh || '', my: x.my || '', set: updates[x.g + '~' + x.n] || {} }));
  const label = new Map([...(d.tracker || []), ...(d.area || [])].map((x) => [String(x.a || '').trim().toLowerCase(), String(x.a || '').trim()]));
  const written = [...(person ? person.areas : env.WHO_AREAS || [])];
  for (const k of areas) if (!names.has(norm(k))) names.set(norm(k), written.find((a) => norm(a) === norm(k)) || label.get(k) || k);
  for (const x of live ? d.milestones || [] : [])
    for (const k of msAreas(x.a)) if (mine.has(k)) tasks.push({ src: 'Monthly milestone', ms: { m: x.m, y: x.y }, area: names.get(k), t: x.t, o: '', due: x.due || monthEnd(x.m, x.y), s: x.done ? 'Done' : 'Pending', start: '', row: 0 });
  if (view && !want && !person) return J({ staff, pick: [...new Map([...(d.tracker || []), ...(d.area || [])].map((x) => [norm(x.a), String(x.a || '').trim()])).values()].filter(Boolean).sort() });
  const log = execLog.filter((r) => areas.includes(String(r[3] || '').trim().toLowerCase())).slice(-15).reverse().map((r) => ({
    at: r[0], by: r[2] && r[2] !== 'MSR team' ? r[2] : String(r[1] || '').split('@')[0], task: r[4],
    what: String(r[8]).replace(/^[^:]*:\s*/, '').replace(/remarks were:.*$/, 'notes changed').replace(/; /g, ', '),
  }));
  const people = accCache.map ? [...accCache.map.values()].filter((x) => !x.core).flatMap((x) => x.areas.filter((a) => areas.includes(norm(a))).map((a) => ({ area: norm(a), name: x.name }))) : [];
  const inMine = (a) => mine.has(norm(a));
  const esc = (d.esc || []).filter((e) => inMine(e.area)).map((e) => ({ area: e.area, title: e.title, detail: e.detail, severity: e.severity, needed_by: e.needed_by, by: e.name, at: e.at, done: e.title in (d.resolved || {}) ? d.resolved[e.title] : /^(resolved|closed|done)$/i.test(e.st || ''), note: e.note || '' })).reverse();
  const mtgs = (d.mtg || []).filter((q) => inMine(q.area)).slice(-20).reverse();
  return J({ live, name: person ? person.name : env.WHO_NAME || '', log, people, view, person: person && person.email, esc, mtgs, email, asof: d.asof, event: d.event, areas: [...names.values()], tasks, reqs });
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
  if (env.WHO_NAME) b.name = env.WHO_NAME;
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
    execCache = { t: 0, body: null };
    tabNames = { t: 0, list: [] };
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
    execCache = { t: 0, body: null };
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
    execCache = { t: 0, body: null };
    tabNames = { t: 0, list: [] };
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
let execLog = [];
let execCache = { t: 0, body: null };
let tabNames = { t: 0, list: [] };
async function execData(env, fresh) {
  if (!fresh && execCache.body && Date.now() - execCache.t < 45000) return execCache.body;
  const tok = await token(env);
  if (Date.now() - tabNames.t > 300000) {
    const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${env.SHEET_ID}?fields=sheets.properties.title`, { headers: { Authorization: 'Bearer ' + tok } });
    if (!r.ok) throw new Error('Google read ' + r.status);
    tabNames = { t: Date.now(), list: ((await r.json()).sheets || []).map((x) => x.properties.title) };
  }
  const want = [['T', 'Tracker', 'A1:N4000'], ['A', AREA_TAB, 'A1:Q4000'], ['M', 'Monthly Milestone', 'A1:K1000'], ['U', 'Coordinator Updates', 'A1:I5000'], ['R', 'Requirement Updates', 'A1:G3000'], ['E', 'Escalations', 'A1:K2000'], ['X', 'Escalation Updates', 'A1:G2000'], ['Q', 'Meeting Requests', 'A1:N2000']].filter((w) => tabNames.list.includes(w[1]));
  const got = await sheetGet(env, tok, want.map((w) => `'${w[1]}'!${w[2]}`)), S = {};
  want.forEach((w, i) => (S[w[0]] = got[i]));
  const T = S.T || [], A = S.A || [], M = S.M || [];
  execLog = (S.U || []).slice(1).filter((r) => r[4] && /^Yes/.test(r[8] || ''));
  // The sheet's status list is shorter than Kala's, so "Blocked", "In progress" (Tracker) and start dates come from the newest history line, as long as it still agrees with the sheet.
  const last = new Map();
  for (const r of (S.U || []).slice(1)) if (r[4] && !String(r[8] || '').startsWith('No')) for (const src of ['Area', 'Tracker']) { if (/^Yes, (Tracker|Area)/.test(r[8] || '') && !r[8].startsWith('Yes, ' + src)) continue; const k = src + '|' + norm(r[3]) + '|' + norm(r[4]), p = last.get(k) || {}; last.set(k, { s: r[5] || p.s || '', st: r[6] || p.st || '' }); }
  const rows = (src, V, c) => V.slice(1).map((r, i) => ({ r, i: i + 2 })).filter((x) => cell(x.r, c.t)).map(({ r, i }) => {
    const x = { ...readTask(src, c, r), r: i }, l = last.get(src + '|' + norm(x.a) + '|' + norm(x.t)), map = src === 'Area' ? TO_AREA : TO_TRACK;
    if (l) {
      if (l.s && l.s in map && map[l.s] === map[x.s]) x.s = l.s;
      if (/^\d{4}-\d{2}-\d{2}$/.test(l.st)) x.st = l.st;
    }
    return x;
  });
  const tracker = rows('Tracker', T, trackCols(T[0])), area = rows('Area', A, areaCols(A[0]));
  const mh = (M[0] || []).map(norm), mC = mh.indexOf('milestone'), mS = mh.indexOf('status'), mE = mh.indexOf('planned end date');
  if (mC < 0 || mS < 0) throw new Error('Milestone headings changed');
  const milestones = [];
  for (const row of M.slice(1)) {
    const t = String(row[mC] || '').trim();
    if (!t) continue;
    const st = norm(row[mS]);
    milestones.push({ m: String(row[0] || ''), y: String(row[1] || '').trim(), t, a: String(row[3] || '').trim(), due: mE < 0 ? '' : parseDue(cell(row, mE)), done: st === 'done', s: st || 'pending', days: null });
  }
  const req = {};
  for (const r of (S.R || []).slice(1)) {
    const m = String(r[4] || '').match(/^(Requirement|Budget) \((.+)\)$/);
    if (m && r[3]) (req[m[2] + '~' + r[3]] = req[m[2] + '~' + r[3]] || {})[m[1] === 'Budget' ? 'bud' : 'req'] = r[5] === 'Done' ? 'in' : 'pending';
  }
  const esc = (S.E || []).slice(1).filter((r) => r[5]).map((r) => ({ title: r[5], detail: hidden(r[6] || '') ? 'Details are in the sheet.' : r[6] || '', area: r[3] || '', severity: r[4] || '', from: r[7] || '', needed_by: r[8] || '', name: r[2] || '', late: null, at: r[0] || '', st: r[9] || '', note: hidden(r[10] || '') ? '' : r[10] || '' }));
  const mtg = (S.Q || []).slice(1).filter((r) => r[4]).map((r) => ({ area: r[3] || '', topic: r[4], date: r[6] || '', alt: r[7] || '', time: r[8] || '', dur: r[9] || '', by: r[2] || '', st: r[12] || 'Requested', note: hidden(r[13] || '') ? '' : r[13] || '' }));
  const resolved = {};
  for (const r of (S.X || []).slice(1)) if (r[4]) resolved[r[4]] = r[5] === 'Resolved';
  execCache = { t: Date.now(), body: { configured: true, at: new Date().toISOString(), tracker, milestones, area, req, esc, resolved, mtg } };
  return execCache.body;
}
async function onExecution({ request, env }) {
  const H = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  const email = request.headers.get('Cf-Access-Authenticated-User-Email');
  if (!email) return new Response('{"error":"Sign-in required"}', { status: 401, headers: H });
  if (coordAreas(env, email)) return new Response('{"error":"Not available for this sign-in"}', { status: 403, headers: H });
  if (!env.SHEET_ID || !env.GOOGLE_SA_EMAIL || !env.GOOGLE_SA_KEY) return new Response('{"configured":false}', { headers: H });
  try {
    return new Response(JSON.stringify(await execData(env, new URL(request.url).searchParams.has('fresh'))), { headers: H });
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
  execCache = { t: 0, body: null };
  tabNames = { t: 0, list: [] };
  return J({ saved: 1 });
}

// ---- Booking against the MSR execution calendar (CAL_ID). Calendar must be shared with the service account
// with "Make changes to events". Only free times are ever returned, never event details.
const CALSCOPE = 'https://www.googleapis.com/auth/calendar';
const IST = '+05:30';
const CAL_DEFAULT = 'msr.execution@sadhguru.org';
const calId = (env) => env.CAL_ID || CAL_DEFAULT;
const calCfg = (env) => ({
  id: calId(env),
  h0: +(env.CAL_START_HOUR || 10),
  h1: +(env.CAL_END_HOUR || 18),
  days: String(env.CAL_DAYS || '1,2,3,4,5,6').split(',').map(Number), // 0=Sun
});
const pad = (n) => String(n).padStart(2, '0');
const istNow = () => new Date(Date.now() + 330 * 60000);
// Meyyammai's calendar is checked together with the MSR execution calendar for every booking.
const CAL_ALSO = [['meyyammai.ganesh@sadhguru.org', 'Meyyammai Ganesh']];
// Busy times per calendar. A calendar that is not shared with the service account comes back as null, never as "free".
async function busyOf(env, tok, date, ids) {
  const r = await fetch('https://www.googleapis.com/calendar/v3/freeBusy', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' },
    body: JSON.stringify({ timeMin: date + 'T00:00:00' + IST, timeMax: date + 'T23:59:59' + IST, timeZone: 'Asia/Kolkata', items: ids.map((id) => ({ id })) }),
  });
  if (!r.ok) throw new Error('Calendar check failed (' + r.status + ')');
  const j = await r.json(), low = Object.fromEntries(Object.entries(j.calendars || {}).map(([k, v]) => [k.toLowerCase(), v]));
  return ids.map((id) => { const c = low[id.toLowerCase()]; return !c || (c.errors && c.errors.length) ? null : (c.busy || []).map((x) => [Date.parse(x.start), Date.parse(x.end)]); });
}
async function busy(env, tok, date, more = []) {
  const also = [...CAL_ALSO, ...more.map((e) => [e, e])].filter(([e], i, l) => e.toLowerCase() !== calId(env).toLowerCase() && l.findIndex((y) => y[0].toLowerCase() === e.toLowerCase()) === i);
  const got = await busyOf(env, tok, date, [calId(env), ...also.map((x) => x[0])]);
  if (!got[0]) throw new Error('The MSR execution calendar is not shared with Kala');
  return { list: got.filter(Boolean).flat(), unread: also.filter((x, i) => !got[i + 1]).map((x) => x[1]) };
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
  if (!env.GOOGLE_SA_EMAIL || !env.GOOGLE_SA_KEY) return J({ configured: false, slots: [] });
  const u = new URL(request.url),
    date = u.searchParams.get('date'),
    dur = [15, 30, 45, 60, 90].includes(+u.searchParams.get('dur')) ? +u.searchParams.get('dur') : 30;
  const cfg = calCfg(env);
  if (!okD(date)) return J({ error: 'Pick a valid date' }, 400);
  const today = istNow().toISOString().slice(0, 10);
  if (date < today || date > new Date(Date.parse(today) + 90 * 864e5).toISOString().slice(0, 10))
    return J({ configured: true, slots: [], note: 'Choose a date in the next 90 days.' });
  try {
    const { list: b, unread } = await busy(env, await token(env, CALSCOPE), date);
    return J({ configured: true, date, dur, unread, slots: freeSlots(cfg, date, dur, b), taken: freeSlots(cfg, date, dur, []).filter((t) => !freeSlots(cfg, date, dur, b).includes(t)), hours: cfg.h0 + ':00–' + cfg.h1 + ':00 IST' });
  } catch (x) {
    return J({ error: String(x.message || x) }, 502);
  }
}
async function onBook({ request, env }) {
  const g = await guard(request, env);
  if (g.err) return g.err;
  const { J, email, b, ts } = g;
  const area = clean(b.area, 120),
    topic = clean(b.topic, 150),
    why = clean(b.why, 1500),
    date = clean(b.date, 10),
    time = clean(b.time, 5),
    dur = [15, 30, 45, 60, 90, 120].includes(+b.duration) ? +b.duration : 30,
    mode = MODE.includes(b.mode) ? b.mode : 'Either';
  if (!inAreas(g.areas, area)) return J({ error: 'That area is not assigned to you' }, 403);
  const guests = g.areas ? [] : (Array.isArray(b.with) ? b.with : []).map((e) => clean(e, 120).toLowerCase()).filter((e) => /^[^@\s]+@[^@\s]+$/.test(e)).slice(0, 8);
  if (!area || !topic || !why || !okD(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
    return J({ error: 'Area, topic, reason and a slot are needed' }, 400);
  const cfg = calCfg(env);
  try {
    const tok = await token(env, CALSCOPE);
    // re-check so two people cannot take the same slot
    const st = Date.parse(date + 'T' + time + ':00' + IST), { list } = await busy(env, tok, date, guests), hr = +time.slice(0, 2);
    // Coordinators book inside the office hours shown to them; the core team can use any time of the day.
    if (g.areas ? !freeSlots(cfg, date, dur, list).includes(time) : st < Date.now() || hr < 6 || hr > 21 || list.some(([a, z]) => st < z && st + dur * 60000 > a))
      return J({ error: g.areas ? 'That slot was just taken. Please pick another.' : 'Someone is already busy at that time. Please pick another.' }, 409);
    const
      iso = (t) => new Date(t + 330 * 60000).toISOString().slice(0, 19);
    const ev = await fetch('https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(cfg.id) + '/events', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        summary: '[MSR] ' + area + ' – ' + topic,
        description:
          'Requested by: ' + (clean(b.name, 60) || '') + ' <' + email + '>\nArea: ' + area + '\nMode: ' + mode +
          '\nAttendees: ' + (clean(b.attendees, 200) || guests.join(', ')) + '\n\nWhy: ' + why + '\n\nBooked through Kala Bot.',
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
    execCache = { t: 0, body: null };
    tabNames = { t: 0, list: [] };
    return J({ saved: 1, date, time, duration: dur, link: String((await ev.json().catch(() => ({}))).htmlLink || '') });
  } catch (x) {
    return J({ error: String(x.message || x) }, 502);
  }
}


// ---- Ask Kala: find a person by a spoken or typed name, and see when they are busy. Core team only; never returns what a meeting is about.
const sound = (v) => String(v || '').toLowerCase().replace(/[^a-z]/g, '').replace(/ph/g, 'f').replace(/w/g, 'v').replace(/[sz]h?/g, 's').replace(/(t|d|b|g|k|c)h/g, '$1').replace(/[ck]/g, 'k').replace(/ee|y|e/g, 'i').replace(/oo|o/g, 'u').replace(/(.)\1+/g, '$1');
function near(a, b) {
  if (!a || !b) return 0;
  let p = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) { const q = [i]; for (let j = 1; j <= b.length; j++) q[j] = Math.min(q[j - 1] + 1, p[j] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = q; }
  return 1 - p[b.length] / Math.max(a.length, b.length);
}
const NICK = { meyyu: 'meyyammai ganesh', 'meyyu akka': 'meyyammai ganesh', meyyammai: 'meyyammai ganesh', 'msr execution': 'msr execution', execution: 'msr execution' };
let dirCache = { t: 0, team: [], all: [] };
async function people(env) {
  if (dirCache.all.length && Date.now() - dirCache.t < 1800000) return dirCache;
  const [K, D] = await sheetGet(env, await token(env), ["'Kala Access'!A2:B3000", "'Directory'!A2:B20000"]), uniq = new Map();
  for (const r of K) if (/@/.test(r[0] || '') && !uniq.has(r[0].trim().toLowerCase())) uniq.set(r[0].trim().toLowerCase(), String(r[1] || '').trim() || r[0].split('@')[0].replace(/[._-]+/g, ' '));
  const fit = (n, e) => ({ n, e, f: sound(n), w: String(n).split(/\s+/).map(sound).filter(Boolean) });
  const team = [...uniq].map(([e, n]) => fit(n, e));
  dirCache = { t: Date.now(), team, all: D.filter((r) => /@/.test(r[1] || '') && !uniq.has(r[1].trim().toLowerCase())).map((r) => fit(String(r[0] || '').trim(), r[1].trim().toLowerCase())) };
  return dirCache;
}
function matchPeople(P, text) {
  let q = norm(text).replace(/\b(akka|anna|ji|calendar|diary|schedule)\b|['’]s\b/g, ' ').replace(/\s+/g, ' ').trim();
  q = NICK[norm(text)] || NICK[q] || q;
  const mail = q.match(/[^\s@]+@[^\s@]+/);
  const f = sound(q), w = q.split(' ').map(sound).filter(Boolean);
  if (!f) return [];
  const score = (x) => mail ? (x.e === mail[0] ? 1 : 0) : Math.max(near(f, x.f), w.reduce((n, a) => n + Math.max(...x.w.map((b) => near(a, b)), 0), 0) / w.length * (w.length > 1 ? 1 : 0.97));
  const pick = (L, min, plus) => L.map((x) => ({ name: x.n, email: x.e, s: score(x) + plus })).filter((x) => x.s >= min + plus);
  const all = [...pick(P.team, 0.62, 0.12), ...pick(P.all, 0.84, 0)].sort((a, b) => b.s - a.s);
  const top = all.length ? all[0].s : 0;
  return all.filter((x) => x.s > top - 0.1).slice(0, 6).map(({ name, email }) => ({ name, email }));
}
async function onWho({ request, env }) {
  const g = await guard(request, env);
  if (g.err) return g.err;
  if (g.areas) return g.J({ error: 'Not available for this sign-in' }, 403);
  try { const P = await people(env); return g.J({ found: (Array.isArray(g.b.names) ? g.b.names : []).slice(0, 6).map((n) => ({ asked: clean(n, 80), people: matchPeople(P, clean(n, 80)) })) }); } catch (x) { return g.J({ error: String(x.message || x) }, 502); }
}
async function onCalendar({ request, env }) {
  const g = await guard(request, env);
  if (g.err) return g.err;
  const { J, b } = g;
  if (g.areas) return J({ error: 'Not available for this sign-in' }, 403);
  const date = clean(b.date, 10), ids = (Array.isArray(b.who) ? b.who : []).map((e) => clean(e, 120).toLowerCase()).filter((e) => /^[^@\s]+@[^@\s]+$/.test(e)).slice(0, 10), dur = [15, 30, 45, 60, 90, 120].includes(+b.duration) ? +b.duration : 30;
  if (!okD(date) || !ids.length) return J({ error: 'A person and a day are needed' }, 400);
  try {
    const got = await busyOf(env, await token(env, CALSCOPE), date, ids), hm = (t) => new Date(t + 330 * 60000).toISOString().slice(11, 16), d0 = Date.parse(date + 'T00:00:00' + IST);
    return J({ date, people: ids.map((id, i) => ({ email: id, ok: !!got[i], busy: (got[i] || []).map(([a, z]) => [a <= d0 ? '00:00' : hm(a), z >= d0 + 864e5 ? '24:00' : hm(z)]) })), free: freeSlots({ ...calCfg(env), days: [0, 1, 2, 3, 4, 5, 6] }, date, dur, got.filter(Boolean).flat()) });
  } catch (x) { return J({ error: String(x.message || x) }, 502); }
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

// ---- Sign in with Google, checked against the "Kala Access" tab of the Execution Sheet.
// google: false keeps the Cloudflare sign-in in charge; /login then only tests Google sign-in and the access list.
// Turn google on BEFORE removing the Cloudflare sign-in: with it off, the site trusts Cloudflare's email header.
const AUTH = { google: true, clientId: '1093241989506-46jb3kv1vu2u6php3dagt0eubbnjqspj.apps.googleusercontent.com', owners: ['maa.sandhya@sadhguru.org'], days: 7 };
const MAIL = 'Cf-Access-Authenticated-User-Email';
const te = new TextEncoder();
const b64s = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64s = (t) => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const utf = (t) => new TextDecoder().decode(unb64s(t));
let sessKey;
async function sessionKey(env) {
  if (!sessKey) {
    const d = await crypto.subtle.digest('SHA-256', te.encode('kala-session-v1|' + env.GOOGLE_SA_KEY));
    sessKey = await crypto.subtle.importKey('raw', d, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  }
  return sessKey;
}
const cookie = (request, n) => ((request.headers.get('Cookie') || '').split(/;\s*/).find((c) => c.startsWith(n + '=')) || '').slice(n.length + 1);
async function makeSession(env, email) {
  const body = b64s(te.encode(JSON.stringify({ e: email, x: Date.now() + AUTH.days * 864e5 })));
  return body + '.' + b64s(await crypto.subtle.sign('HMAC', await sessionKey(env), te.encode(body)));
}
async function readSession(env, request) {
  try {
    const [body, sig] = cookie(request, '__Host-kala').split('.');
    if (!body || !sig || !env.GOOGLE_SA_KEY) return '';
    if (!(await crypto.subtle.verify('HMAC', await sessionKey(env), unb64s(sig), te.encode(body)))) return '';
    const j = JSON.parse(utf(body));
    return j.x > Date.now() ? j.e : '';
  } catch {
    return '';
  }
}
let jwks = { t: 0, keys: [] };
async function googleEmail(tok, nonce) {
  const [h, b, sg] = String(tok || '').split('.');
  if (!h || !b || !sg) throw new Error('Google did not send a sign-in');
  const head = JSON.parse(utf(h)), c = JSON.parse(utf(b));
  if (head.alg !== 'RS256') throw new Error('Unexpected sign-in type');
  let k = jwks.keys.find((x) => x.kid === head.kid);
  if (!k || Date.now() - jwks.t > 36e5) {
    const r = await fetch('https://www.googleapis.com/oauth2/v3/certs');
    if (!r.ok) throw new Error('Google could not be reached');
    jwks = { t: Date.now(), keys: (await r.json()).keys || [] };
    k = jwks.keys.find((x) => x.kid === head.kid);
  }
  if (!k) throw new Error('Google sign-in could not be checked');
  const key = await crypto.subtle.importKey('jwk', { kty: k.kty, n: k.n, e: k.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  if (!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unb64s(sg), te.encode(h + '.' + b)))) throw new Error('Google sign-in could not be checked');
  const now = Date.now() / 1000, email = String(c.email || '').toLowerCase();
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(c.iss) || c.aud !== AUTH.clientId) throw new Error('This sign-in is for another site');
  if (!(c.exp > now - 60) || !(c.iat < now + 300)) throw new Error('The sign-in has expired');
  if (!nonce || c.nonce !== nonce) throw new Error('The sign-in was started in another window');
  // Google vouches for the mailbox only for its own accounts: an organisation (hd) or Gmail.
  if (c.email_verified !== true || !email || !(c.hd || email.endsWith('@gmail.com'))) throw new Error('Please use a Google account of the organisation');
  return email;
}
let accCache = { t: 0, map: null };
async function accessList(env) {
  if (accCache.map && Date.now() - accCache.t < 60000) return accCache.map;
  try {
    const [V] = await sheetGet(env, await token(env), ["'Kala Access'!A1:G3000"]);
    const c = heads(V[0], { e: ['email'], n: ['name'], r: ['role'], a: ['area'], on: ['active'] });
    if (c.e < 0 || c.r < 0 || c.a < 0 || c.on < 0) throw new Error('Kala Access headings changed');
    const m = new Map();
    for (const r of V.slice(1)) {
      const e = cell(r, c.e).toLowerCase(), a = cell(r, c.a);
      if (!e.includes('@') || norm(cell(r, c.on)) !== 'yes') continue;
      const x = m.get(e) || { core: false, areas: [], name: '' };
      if (!x.name) x.name = cell(r, c.n);
      if (norm(cell(r, c.r)) === 'core team') x.core = true;
      else if (a) x.areas.push(a);
      m.set(e, x);
    }
    accCache = { t: Date.now(), map: m };
  } catch (e) {
    // A short Google outage should not lock everyone out; after 30 minutes nobody gets in on an old list.
    if (!accCache.map || Date.now() - accCache.t > 18e5) throw e;
  }
  return accCache.map;
}
async function accessFor(env, email) {
  if (AUTH.owners.includes(email)) {
    const x = await accessList(env).then((m) => m.get(email)).catch(() => null);
    return { core: true, areas: [], name: (x && x.name) || '' };
  }
  const x = (await accessList(env)).get(email);
  return x && (x.core || x.areas.length) ? x : null;
}
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const backTo = (t) => (/^\/(?![\/\\])[\w\-./#?=&%]*$/.test(t || '') && !/^\/(login|logout|api)/.test(t) ? t : '/');
function signPage(title, html, status = 200, extra = {}) {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} · Kala</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f1e7;color:#2b241c;font:17px/1.5 system-ui,sans-serif}main{max-width:400px;margin:20px;padding:34px 28px;background:#fff;border:1px solid #e6dccb;border-radius:16px;text-align:center}h1{font:600 26px/1.25 Georgia,serif;margin:0 0 10px}p{margin:0 0 16px;color:#5d5348}a.b{display:inline-flex;gap:12px;align-items:center;padding:12px 22px;border:1px solid #747775;border-radius:999px;color:#1f1f1f;background:#fff;text-decoration:none;font-weight:600}a.b:hover{background:#f7f7f7}a.b:focus-visible{outline:3px solid #b5651d}small a{color:#8a4b12}ul{text-align:left;color:#5d5348;padding-left:20px}</style></head><body><main>${html}</main></body></html>`, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', ...extra },
  });
}
const clearSess = '__Host-kala=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0';
async function onSign(request, env, u) {
  const J = (o, s = 200, h = {}) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...h } });
  const go = (to, h = {}) => new Response(null, { status: 302, headers: { Location: to, 'Cache-Control': 'no-store', ...h } });
  if (u.pathname === '/logout') return go('/login?out=1', { 'Set-Cookie': clearSess });
  if (!AUTH.clientId || !env.GOOGLE_SA_KEY) return signPage('Sign in', '<h1>Google sign-in is not ready yet</h1><p>Please use the usual Kala link for now.</p>', 503);
  if (u.pathname === '/login') {
    const to = backTo(u.searchParams.get('to'));
    return signPage('Sign in', `<h1>Kala · MSR 2027</h1><p>${u.searchParams.has('out') ? 'You are signed out.' : 'Sign in with your sadhguru.org Google account.'}</p><p><a class="b" href="/login/go?to=${esc(encodeURIComponent(to))}">Sign in with Google</a></p>`);
  }
  if (u.pathname === '/login/go' && /^cal\.[\w-]{20,60}$/.test(u.searchParams.get('cal') || '')) {
    // Ask Kala: the signed-in person lets this browser tab see free and busy times with their own Google permission. The pass lasts an hour and is never sent to Kala's server.
    const q = new URLSearchParams({ client_id: AUTH.clientId, redirect_uri: u.origin + '/login/done', response_type: 'token', scope: 'https://www.googleapis.com/auth/calendar.freebusy', state: u.searchParams.get('cal'), login_hint: (await readSession(env, request)) || '' });
    return go('https://accounts.google.com/o/oauth2/v2/auth?' + q);
  }
  if (u.pathname === '/login/go') {
    const rnd = b64s(crypto.getRandomValues(new Uint8Array(24))), nonce = b64s(await crypto.subtle.digest('SHA-256', te.encode(rnd)));
    const q = new URLSearchParams({ client_id: AUTH.clientId, redirect_uri: u.origin + '/login/done', response_type: 'id_token', scope: 'openid email', nonce, state: backTo(u.searchParams.get('to')), prompt: 'select_account' });
    return go('https://accounts.google.com/o/oauth2/v2/auth?' + q, { 'Set-Cookie': `__Host-kalago=${rnd}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=900` });
  }
  if (u.pathname === '/login/done')
    return signPage('Signing in', `<h1 id="h">Signing you in…</h1><div id="m"></div><script>
const q=new URLSearchParams(location.hash.slice(1)),t=q.get('id_token'),to=q.get('state')||'/';history.replaceState(null,'','/login/done');
const show=(h,p)=>{document.getElementById('h').textContent=h;const m=document.getElementById('m');m.textContent='';const e=document.createElement('p');e.textContent=p;const a=document.createElement('a');a.className='b';a.href='/login';a.textContent='Try again';m.append(e,a)};
if(/^cal\\./.test(to)){const c=new BroadcastChannel('kala-cal');c.postMessage({state:to,token:q.get('access_token')||'',scope:q.get('scope')||'',error:q.get('error')||''});document.getElementById('h').textContent=q.get('access_token')?'Done. You can close this window.':'Calendar permission was not given';setTimeout(()=>window.close(),600)}
else if(!t)show('Sign-in was not completed',q.get('error')==='access_denied'?'You closed the Google page.':'Google did not send a sign-in. Please try again.');
else fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({t,to})}).then(async r=>{const j=await r.json().catch(()=>({}));if(r.ok)location.replace(j.to||'/');else show(j.title||'Sign-in did not work',j.error||'Please try again.')}).catch(()=>show('No connection','Please check the internet and try again.'));
</script><noscript><p>Please turn on JavaScript.</p></noscript>`);
  if (u.pathname === '/login/test') {
    const email = await readSession(env, request);
    if (!email) return go('/login?to=/');
    const a = await accessFor(env, email).catch(() => undefined);
    return signPage('Test', `<h1>Google sign-in works</h1><p>${esc(email)}</p>` + (a === undefined ? '<p>The Kala Access list could not be read.</p>' : !a ? '<p>This email is not on the Kala Access list, so it would see nothing.</p>' : a.core ? '<p>Core team: would see all areas.</p>' : `<p>Coordinator: would see only</p><ul>${a.areas.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`) + '<p><small><a href="/logout">Sign out</a></small></p>');
  }
  if (u.pathname === '/api/login') {
    if (request.method !== 'POST' || request.headers.get('Origin') !== u.origin) return J({ error: 'Not allowed' }, 405);
    try {
      const b = await request.json(), rnd = cookie(request, '__Host-kalago');
      const email = await googleEmail(b.t, rnd && b64s(await crypto.subtle.digest('SHA-256', te.encode(rnd))));
      let a;
      try { a = await accessFor(env, email); } catch { return J({ title: 'Kala is not reachable', error: 'The access list could not be read. Please try again in a few minutes.' }, 503); }
      if (!a && AUTH.google) return J({ title: 'No access yet', error: email + ' is not on the Kala list. Please ask the MSR team to add you.' }, 403);
      const H = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      H.append('Set-Cookie', `__Host-kala=${await makeSession(env, email)}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${AUTH.days * 86400}`);
      H.append('Set-Cookie', '__Host-kalago=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0');
      return new Response(JSON.stringify({ to: AUTH.google ? (a.core ? backTo(b.to) : '/coordinators/') : '/login/test' }), { headers: H });
    } catch (x) {
      return J({ error: String((x && x.message) || x) }, 401);
    }
  }
  return null;
}

export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    if (/^\/(login(\/.*)?|logout|api\/login)$/.test(u.pathname)) {
      const r = await onSign(request, env, u);
      if (r) return r;
    }
    if (AUTH.google) {
      const api = u.pathname.startsWith('/api/'), email = await readSession(env, request);
      const J = (o, s) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
      if (!email) return api || request.method !== 'GET' ? J({ error: 'Please sign in again' }, 401) : Response.redirect(new URL('/login?to=' + encodeURIComponent(u.pathname), u), 302);
      if (request.method !== 'GET' && request.method !== 'HEAD' && request.headers.get('Origin') !== u.origin) return J({ error: 'Not allowed' }, 403);
      let a;
      try { a = await accessFor(env, email); } catch { return api ? J({ error: 'The access list could not be read. Please try again in a few minutes.' }, 503) : signPage('Not reachable', '<h1>Kala is not reachable</h1><p>The access list could not be read. Please try again in a few minutes.</p>', 503); }
      if (!a) return api ? J({ error: 'Your access to Kala has ended' }, 401) : signPage('No access', `<h1>No access yet</h1><p>${esc(email)} is not on the Kala list. Please ask the MSR team to add you.</p><p><a class="b" href="/logout">Use another account</a></p>`, 403);
      const h = new Headers(request.headers);
      h.set(MAIL, email); // never the header that came in from outside
      request = new Request(request, { headers: h });
      env = Object.create(env, { COORD_MAP: { value: JSON.stringify(a.core ? {} : { [email]: a.areas }) }, WHO_NAME: { value: a.name }, WHO_AREAS: { value: a.areas } });
    }
    const who = request.headers.get('Cf-Access-Authenticated-User-Email');
    // Defence in depth: a coordinator email can only reach its own page, the API and shared styling.
    if (who && coordAreas(env, who) && !/^\/(coordinators(\/|$)|api\/|assets\/|style\.css$|icons\.js$)/.test(u.pathname))
      return u.pathname === '/' ? Response.redirect(new URL('/coordinators/', request.url), 302) : new Response('Not allowed', { status: 403 });
    if (who && coordAreas(env, who) && /^\/api\/(live|check)$/.test(u.pathname)) return new Response('{"error":"Not available for this sign-in"}', { status: 403, headers: { 'Content-Type': 'application/json' } });
    if (u.pathname === '/api/live' && request.method === 'GET') return onLive({ env });
    if (u.pathname === '/api/slots') {
      if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
      return onSlots({ request, env });
    }
    if (u.pathname === '/api/who' || u.pathname === '/api/calendar') {
      if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
      return (u.pathname === '/api/who' ? onWho : onCalendar)({ request, env });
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
          google: AUTH.google,
          email: who || '',
          v: await env.ASSETS.fetch(new Request(new URL('/version.txt', u))).then((r) => (r.ok ? r.text() : '')).then((t) => (/^\d+\s*$/.test(t) ? t.trim() : '')).catch(() => ''),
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
    if (u.pathname === '/api/milestone') {
      if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
      return onMilestone({ request, env });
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
