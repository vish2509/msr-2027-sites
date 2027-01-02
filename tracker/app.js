'use strict';
const $ = (id) => document.getElementById(id),
  modal = $('modal');
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const ic = (n, s = 18, extra = '') =>
  `<svg class="icon ${extra}" aria-hidden="true" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">${ICONS[n] || ''}</svg>`;
const act = (a, v = '') => `data-act="${a}" data-v="${esc(v)}"`;
const btn = (a, label, icon = '', v = '', cls = 'btn') =>
  `<button type="button" ${act(a, v)} class="${cls}">${icon ? ic(icon, 17) : ''}${esc(label)}</button>`;
function syncPost(path, body) {
  if (!/^https:/.test(location.protocol) || /localhost|127\.0\.0\.1/.test(location.hostname)) return;
  fetch('/api/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: db.name || 'MSR team', ...body }) })
    .then(async (r) => {
      let j = {};
      try { j = await r.json(); } catch (e) {}
      if (typeof toast !== 'function') return;
      if (!r.ok) toast('Not saved to the sheet: ' + (j.error || 'error ' + r.status));
      else if (typeof loadExec === 'function') loadExec(true);
    })
    .catch(() => { if (typeof toast === 'function') toast('Not saved to the sheet: no connection'); });
}
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('kala-theme', t); } catch (e) {}
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', t === 'dark' ? '#12101c' : '#6035c4');
  if (typeof render === 'function') try { render(); } catch (e) {}
}
const ib = (a, icon, label, v = '', cls = '') =>
  `<button type="button" class="iconbtn ${cls}" ${act(a, v)} aria-label="${esc(label)}" title="${esc(label)}">${ic(icon, 19)}</button>`;
const more = (a, text = 'View all', v = '') =>
  `<button class="link" ${act(a, v)}>${esc(text)} ${ic('ArrowRight', 15)}</button>`;
const bar = (n, cl = '') => `<div class="bar ${cl}"><i style="width:${Math.min(100, n) || 0}%"></i></div>`;
const tag = (s, c = '') => `<span class="tag ${c}">${esc(s)}</span>`;
const opts = (items, sel) =>
  items
    .map((i) => {
      const [v, l] = Array.isArray(i) ? i : [i, i];
      return `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(l)}</option>`;
    })
    .join('');
const unique = (l) => [...new Set(l.filter(Boolean))].sort((a, b) => a.localeCompare(b));
const td = () =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
let today = td();
const parse = (s) => new Date(s + 'T00:00:00Z'),
  iso = (d) => d.toISOString().slice(0, 10);
const delta = (s, t = today) => Math.round((parse(s) - parse(t)) / 86400000);
const add = (s, n) => iso(new Date(+parse(s) + n * 86400000));
const fmt = (s, style = { day: 'numeric', month: 'short' }) =>
  s ? parse(s).toLocaleDateString('en-GB', { ...style, timeZone: 'UTC' }) : 'No date';
const full = (s) => fmt(s, { day: 'numeric', month: 'short', year: 'numeric' });
const monthName = (s) => fmt(s, { month: 'long', year: 'numeric' });
const count = (n, name) => `${n} ${name}${n !== 1 ? 's' : ''}`;
const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);
const initials = (s) =>
  s
    .trim()
    .split(/\s+/)
    .filter((w) => w !== '+')
    .slice(0, 2)
    .map((k) => k[0])
    .join('')
    .toUpperCase();
const key = 'kala-msr27-v1',
  phoneKey = key + '-directory';
const newState = () => ({
  edits: {},
  added: [],
  milestones: {},
  resolved: {},
  requests: [],
  sent: {},
  name: '',
  queue: {},
  req: {},
  area: '',
  read: '',
});
let persistent = true,
  db = newState(),
  contacts = {},
  D = SNAPSHOT;
try {
  db = { ...db, ...JSON.parse(localStorage.getItem(key) || '{}') };
  contacts = JSON.parse(sessionStorage.getItem(phoneKey) || '{}');
} catch {
  persistent = false;
}
const statusList = ['Not started', 'Pending', 'In progress', 'Blocked', 'Done'];
const norm = (s) => (/^in progress$/i.test(s) ? 'In progress' : s === 'Yet to start' ? 'Not started' : s);
const months = 'January February March April May June July August September October November December'.split(' ');
const pad = (n) => String(n).padStart(2, '0');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
function hash(s) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return (h >>> 0).toString(36);
}
function baseTasks(d) {
  const seen = {};
  return d.area.concat(d.tracker).map((x, i) => {
    const source = i < d.area.length ? 'Area' : 'Tracker',
      h = hash(JSON.stringify([source, x.a, x.t, x.o]));
    const id = h + '-' + (seen[h] = (seen[h] || 0) + 1);
    return {
      source,
      id,
      a: x.a.trim(),
      t: x.t.trim(),
      o: (x.o || '').trim(),
      due: x.due || '',
      s: norm(x.s),
      start: x.st || '',
      notes: x.n || '',
      r: x.r || 0,
      d0: x.d0 || '',
      md: x.md || '',
      mt: x.mt || '',
    };
  });
}
const initial = baseTasks(SNAPSHOT);
const directory = GROUPS.map(([name, idx], i) => ({ name, id: String(i), tasks: idx.map((j) => initial[j].id) }));
let base = new Map(),
  tasks, areas, active, late, soon, dueNow, ms, missed, done, risks, byId, areaMap;
function compute() {
  const remap = new Map();
  const raw = baseTasks(D);
  base = new Map(raw.map((t) => [t.id, t]));
  tasks = raw
    .concat(db.added)
    .map((t) => {
      const x = { ...t, ...db.edits[t.id] };
      const k = x.a.toLowerCase();
      if (!remap.has(k)) remap.set(k, x.a);
      return { ...x, area: remap.get(k) };
    });
  byId = new Map(tasks.map((t) => [t.id, t]));
  areas = unique(tasks.map((x) => x.area));
  areaMap = new Map(areas.map((a) => [a, tasks.filter((t) => t.area === a)]));
  active = tasks.filter(openTask);
  late = active.filter(isLate);
  dueNow = active.filter((t) => t.due === today);
  soon = active.filter((t) => t.due > today && t.due <= add(today, 7));
  ms = D.milestones
    .map((m) => {
      const mo = (m.y || '2026') + '-' + pad(months.indexOf(m.m.trim()) + 1),
        id = hash(mo + m.t);
      const done = db.milestones[id] ?? m.done;
      return { ...m, id, mo, done, late: !done && mo < today.slice(0, 7) };
    })
    .sort((a, b) => a.mo.localeCompare(b.mo));
  done = ms.filter((m) => m.done);
  missed = ms.filter((m) => m.late);
  risks = D.escalations
    .map((e) => ({ ...e, id: hash(e.title) }))
    .concat(db.requests.filter((x) => x.type === 'escalate' && !(x.submitted && D.escalations.some((e) => e.title === x.title))).map((x) => ({ ...x, detail: x.details })));
}
const openTask = (x) => x.s !== 'Done',
  isLate = (x) => openTask(x) && x.due && x.due < today;
const openRisks = () => risks.filter((e) => !db.resolved[e.id]);
const dueSort = (a, b) => (a.due || '9999').localeCompare(b.due || '9999');
const urgency = (a, b) =>
  Number(b.s === 'Blocked') - Number(a.s === 'Blocked') ||
  (isLate(a) && isLate(b) ? dueSort(b, a) : dueSort(a, b));
const views = {
  overview: ['Overview', 'LayoutGrid'],
  tasks: ['All tasks', 'SquareCheckBig'],
  areas: ['Areas', 'Layers'],
  milestones: ['Milestones', 'Flag'],
  calendar: ['Calendar', 'CalendarDays'],
  escalations: ['Escalations', 'TriangleAlert'],
  meetings: ['Meetings', 'Video'],
  registration: ['Registrations', 'Users'],
  projections: ['Projections', 'TrendingUp'],
  requirements: ['Requirements', 'ClipboardCheck'],
  reminders: ['Daily reminders', 'MessageCircle'],
  permissions: ['Permissions', 'Landmark'],
  settings: ['Settings', 'Settings'],
};
// The side menu: the pages used every day, and the rest under More.
const MENU = { Plan: ['overview', 'tasks', 'tracker', 'areas', 'milestones', 'calendar'], Team: ['escalations', 'meetings', 'registration'] };
const MORE = ['projections', 'requirements', 'reminders', 'permissions', 'settings'];
const VIEWS_NAV = { ...views, tracker: ['Tracker', 'ListTodo'] };
const onTracker = () => page === 'tasks' && S.f.source === 'Tracker';
const blank = () => ({
  q: '',
  area: '',
  when: 'open',
  source: '',
  owner: '',
  sort: 'Priority',
  status: '',
  page: 0,
});
const S = {
  focus: 'late',
  f: blank(),
  day: today,
  ms: 'open',
  areaQ: '',
  reqQ: '',
  reqF: 'pending',
  remQ: '',
  remF: 'pending',
  person: '',
  drafts: {},
  risk: 'open',
  chat: [],
  timeline: '30',
  mobile: false,
};
let page = 'overview',
  undoFn,
  timer,
  ready = false,
  server = false,
  preview = false;
const isFile = location.protocol === 'file:' || document.documentElement.hasAttribute('data-offline');
function toast(t, undo) {
  clearTimeout(timer);
  undoFn = undo;
  $('toast').innerHTML =
    ic('CircleCheck') + '<span>' + esc(t) + '</span>' + (undo ? btn('undo', 'Undo', '', '', 'textbtn') : '');
  $('toast').className = 'on';
  timer = setTimeout(() => {
    $('toast').className = '';
  }, 4500);
}
function persist() {
  try {
    localStorage.setItem(key, JSON.stringify(db));
    persistent = true;
  } catch {
    persistent = false;
  }
}
function save(msg, undo) {
  persist();
  compute();
  render();
  if (msg) toast(persistent ? msg : 'Browser storage is unavailable. Export a backup before leaving.', undo);
}
function close() {
  if (modal.open) modal.close();
}
function pop(title, html, cls = '', sub = '') {
  closeNav();
  close();
  modal.className = cls;
  modal.innerHTML = `<div class="modalhead"><div><h2 id="dialogTitle">${esc(title)}</h2>${sub ? `<p>${esc(sub)}</p>` : ''}</div>${ib('close', 'X', 'Close')}</div>${html}`;
  modal.showModal();
  modal.scrollTop = 0;
  const auto = modal.querySelector('[autofocus]');
  if (auto) auto.focus();
}
function closeNav() {
  document.body.classList.remove('showNav');
}
function go(dest) {
  close();
  closeNav();
  if (dest === 'area') dest = 'areas';
  if (dest === 'tracker') {
    S.f = { ...blank(), source: 'Tracker' };
    dest = 'tasks';
  }
  if (!Object.hasOwn(views, dest)) dest = 'overview';
  page = dest;
  try {
    history.replaceState(null, '', '#' + page);
  } catch {}
  render();
  jump(page);
}
let lockScroll = 0;
function jump(k) {
  const el = document.getElementById('sec-' + k);
  lockScroll = Date.now() + 400;
  if (el) window.scrollTo(0, k === 'overview' ? 0 : el.getBoundingClientRect().top + scrollY - 84);
  else window.scrollTo(0, 0);
}
let spyTick = 0;
window.addEventListener(
  'scroll',
  () => {
    if (!ready || Date.now() < lockScroll || spyTick) return;
    spyTick = setTimeout(() => {
      spyTick = 0;
      let cur = 'overview';
      for (const k of Object.keys(views)) {
        const el = document.getElementById('sec-' + k);
        if (el && el.getBoundingClientRect().top <= 120) cur = k;
      }
      if (scrollY + innerHeight >= document.documentElement.scrollHeight - 4) cur = 'settings';
      if (cur !== page) {
        page = cur;
        side();
        try {
          history.replaceState(null, '', '#' + cur);
        } catch {}
      }
    }, 80);
  },
  { passive: true },
);
function list(f = {}) {
  S.f = { ...blank(), ...f };
  go('tasks');
}
function side() {
  const at = onTracker() ? 'tracker' : page;
  const views = { ...VIEWS_NAV };
  const nav = (k) =>
    `<button ${act('go', k)} ${at === k ? 'class="active" aria-current="page"' : ''} title="${views[k][0]}">${ic(views[k][1], 19)}<span>${views[k][0]}</span>${k === 'escalations' && openRisks().length ? `<b>${openRisks().length}</b>` : ''}</button>`;
  $('sidebar').innerHTML =
    `<button class="logo" ${act('go', 'overview')} aria-label="Kala Bot overview"><img src="assets/kala.svg" alt=""><span>Kala Bot</span></button>
 <nav>${Object.entries(MENU).map(([g, l]) => `<div class="navlabel">${g}</div>${l.map(nav).join('')}`).join('')}
 <button ${act('navMore')} class="navmore ${!S.navMore && MORE.includes(page) ? 'active' : ''}" aria-expanded="${!!S.navMore}" title="More pages">${ic('Ellipsis', 19)}<span>${!S.navMore && MORE.includes(page) ? views[page][0] : 'More'}</span>${ic('ChevronDown', 15, S.navMore ? 'up' : '')}</button>${S.navMore ? `<div class="navsub">${MORE.map(nav).join('')}</div>` : ''}</nav>
 <div class="sidebarFoot"><button ${act('ask')} class="ask" title="Ask Kala"><span class="shine">${ic('Sparkles', 19)}</span><span>Ask Kala</span>${ic('ArrowUpRight', 16)}</button>
 <button class="profile" ${act('profile')} title="Workspace profile"><div class="avatar">${esc(initials(db.name || 'MSR Team'))}</div><span><strong>${esc(db.name || 'MSR Team')}</strong><small>${esc(db.area || 'Execution team')}</small></span>${ic('ChevronDown', 16)}</button></div>`;
  $('top').innerHTML =
    `<div class="row topTitle">${ib('menu', 'PanelLeft', 'Toggle navigation')}<span class="sep"></span><h1>${views[at][0]}</h1></div>
 <div class="row actions"><button class="searchButton" ${act('search')} aria-label="Search planner">${ic('Search', 17)}<span>Search planner...</span><kbd>${/Mac|iPhone/i.test(navigator.platform) ? '⌘' : 'Ctrl'} K</kbd></button>
 <button class="themebtn" ${act('theme')} aria-label="Switch light or dark mode" title="Light / dark">${ic(document.documentElement.dataset.theme === 'dark' ? 'Sun' : 'Moon', 18)}</button>
 ${ib('ask', 'Sparkles', 'Ask Kala', '', 'mobileKala')}${ib('alerts', 'Bell', 'Notifications', '', db.read !== today && late.length + openRisks().length + dueNow.length ? 'dot' : '')}
 <button ${act('add')} class="btn primary" aria-label="Add task">${ic('Plus', 18)}<span>Add task</span></button></div>`;
}
function empty(title, txt = '', icon = 'Inbox') {
  return `<div class="empty">${ic(icon, 26)}<strong>${esc(title)}</strong>${txt ? `<small>${esc(txt)}</small>` : ''}</div>`;
}
// Says plainly when the page is not in step with the sheet.
function linkNote() {
  const box = (t, b) => `<div class="warning" role="alert" style="position:sticky;top:82px;z-index:4;margin:12px 0;display:flex;gap:12px;align-items:center;flex-wrap:wrap;justify-content:space-between;font-weight:600">${t}${b}</div>`;
  if (offline) return box('Kala is not connected to the sheet. You are seeing an older copy, and changes will not be saved.', btn('reconnect', 'Reload', 'RefreshCw', '', 'btn primary'));
  if (newVersion) return box('A newer version of Kala is ready.', btn('reconnect', 'Reload', 'RefreshCw', '', 'btn primary'));
  if (server && execFail > 2) return box('The sheet has not answered for a few minutes. What you see may be out of date.', btn('reconnect', 'Reload', 'RefreshCw'));
  const n = Object.keys(db.queue).length;
  return server && n && !pushN ? box(count(n, 'change') + ' made in this browser never reached the sheet.', `<span class="row">${btn('queue', 'See them', 'Inbox')}${btn('sendQueue', 'Save to the sheet', 'Upload', '', 'btn primary')}</span>`) : '';
}
function render() {
  const y = scrollY;
  side();
  const fns = {
    overview,
    tasks: allTasks,
    areas: areaView,
    milestones,
    calendar,
    registration,
    projections,
    requirements,
    reminders,
    escalations,
    meetings,
    permissions,
    settings,
  };
  $('main').innerHTML =
    (!persistent
      ? '<p class="warning">Changes are temporary. Export a backup in Settings before leaving.</p>'
      : '') + linkNote() +
    Object.keys(views)
      .map(
        (k) =>
          `<section class="sec" id="sec-${k}">${fns[k]()}</section>`,
      )
      .join('') +
    `<footer><span>MSR 2027 <i>·</i> ${D.execLive ? 'Live from the Execution Sheet, ' + new Date(D.execLive).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : 'Sheet data from ' + full(D.asof)}</span><button ${act('go', 'settings')}>${ic('HardDrive', 14)} ${server ? 'Changes save to the sheet' : persistent ? 'Saved in this browser' : 'Temporary session'}</button></footer>`;
  lockScroll = Date.now() + 200;
  window.scrollTo(0, y);
}
const metric = (label, num, icon, color, hint, action, v = '') =>
  `<button class="panel stat" ${act(action, v)}><div class="statlabel"><span class="tile ${color}">${ic(icon, 20)}</span>${label}</div><div class="statval">${num}<span>${hint}</span></div></button>`;
function reqGlance() {
  const q = reqSummary();
  return `<section class="panel"><div class="panelhead"><h2>Requirements</h2>${more('go', 'Details', 'requirements')}</div><div class="glance"><div><b>${q.in}/${q.n}</b><small>requirements in</small></div><div><b>${q.pending}</b><small>requirements pending</small></div><div><b>${q.bpart + q.bnot}</b><small>budgets pending</small></div></div>${bar((100 * q.in) / q.n)}</section>`;
}
function projGlance() {
  const F = D.proj.fc;
  return `<section class="panel"><div class="panelhead"><h2>Projection for Mahashivratri</h2>${more('go', 'Details', 'projections')}</div><div class="glance"><div><b>${F.msr.kpi.final.toLocaleString('en-IN')}</b><small>MSR seating</small></div><div><b>${F.goy.kpi.final.toLocaleString('en-IN')}</b><small>GOY in person</small></div><div><b>${F.online.kpi.final.toLocaleString('en-IN')}</b><small>GOY online</small></div></div></section>`;
}
function overview() {
  const days = delta(D.event),
    chg = Math.round(100 * (D.reg.msr / D.reg.msr26 - 1));
  const after = active.filter((t) => t.due > D.event).length,
    missing = active.filter((t) => !t.due).length;
  return `<section class="hero">
 <div class="kicker"><span></span>MSR execution planner</div>
 <h2>Mahashivaratri 2027</h2>
 <div class="row heroInfo">${ic('CalendarDays', 17)} ${fmt(D.event, { day: 'numeric', month: 'long', year: 'numeric' })}<i></i>${ic('Hourglass', 16)}<strong>${days > 0 ? count(days, 'day') + ' to go' : days === 0 ? 'Event day' : count(-days, 'day') + ' since event'}</strong></div>
 </section>
 <div class="stats">
 ${metric('Open tasks', active.length, 'ClipboardList', 'purple', `Across ${new Set(active.map((t) => t.area)).size} areas`, 'filter', 'open')}
 ${metric('Overdue', late.length, 'Clock3', 'red', `${pct(late.length, active.length)}% of open tasks`, 'filter', 'late')}
 ${metric('Registrations', D.reg.msr, 'Ticket', 'blue', `<b class="growth">${ic(chg >= 0 ? 'TrendingUp' : 'ArrowDownRight', 14)} ${Math.abs(chg)}%</b> vs 2026`, 'go', 'registration')}
 ${metric('Volunteers', D.reg.vol, 'Users', 'green', 'Confirmed', 'go', 'registration')}
 </div>
 <div class="board"><div class="column">
 <section class="panel"><div class="panelhead"><h2>Priority tasks</h2>${more('goTasks', 'View all tasks')}</div>
 <div id="focus">${focusView()}</div></section>
 <section class="panel"><div class="panelhead"><h2>Area workload</h2>${more('go', 'All areas', 'areas')}</div>${workload()}</section>
 </div><div class="column">
 ${progress()}
 ${reqGlance()}
 ${projGlance()}
 <section class="panel"><div class="panelhead"><h2>Open escalations</h2>${more('go', 'View all', 'escalations')}</div>
 <div class="miniRisks">${
   openRisks()
     .slice(0, 3)
     .map(
       (e) =>
         `<button ${act('risk', e.id)}><span class="tile red">${ic('Flag', 16)}</span><span>${esc(e.title)}</span>${ic('ChevronRight', 16)}</button>`,
     )
     .join('') || empty('No open escalations')
 }</div></section>
 <section class="panel"><div class="panelhead"><h2>Schedule checks</h2></div><div class="miniRisks">${[
   [missing, 'Without a due date', 'none'],
   [after, 'Due after the event', 'after'],
   [active.filter((x) => !x.o).length, 'Without an owner', 'unassigned'],
 ]
   .map(
     ([n, t, k]) => `<button ${act('filter', k)}><b>${n}</b><span>${t}</span>${ic('ChevronRight', 16)}</button>`,
   )
   .join('')}</div></section>
 </div></div>`;
}
function focusView() {
  const tabs = [
    ['late', 'Overdue', late],
    ['today', 'Due today', dueNow],
    ['soon', 'Next 7 days', soon],
  ];
  const items = tabs
    .find((t) => t[0] === S.focus)[2]
    .slice()
    .sort(urgency);
  return `<div class="tabs">${tabs.map(([k, n, it]) => `<button class="${S.focus === k ? 'selected' : ''}" ${act('focus', k)}>${n} <b>${it.length}</b></button>`).join('')}</div>
 <div class="focuslist">${
   items
     .slice(0, 5)
     .map((t) => taskRow(t))
     .join('') || empty('No tasks in this window', 'Choose another period or add a task.', 'CircleCheck')
 }</div>
 ${items.length > 5 ? `<div class="panelbottom">${more('filter', 'View all ' + items.length + ' tasks', S.focus)}</div>` : ''}`;
}
function duePill(t) {
  const cl = !openTask(t)
    ? 'green'
    : isLate(t)
      ? 'red'
      : t.due === today || t.due > D.event
        ? 'amber'
        : t.due
          ? 'purple'
          : 'gray';
  return `<span class="due tag ${cl}" title="${full(t.due)}">${ic('CalendarDays', 13)}${t.due === today ? 'Today' : t.due && t.due.slice(0, 4) !== today.slice(0, 4) ? fmt(t.due, { day: 'numeric', month: 'short', year: '2-digit' }) : fmt(t.due)}</span>`;
}
const tick = (t) =>
  `<button ${act('tick', t.id)} class="tick ${openTask(t) ? '' : 'checked'}" aria-label="${openTask(t) ? 'Complete' : 'Reopen'} ${esc(t.t)}">${ic('Check', 13)}</button>`;
function taskRow(t, detail = false) {
  const ctl = `<div class="inl"><label>Status<select data-inl="s" data-id="${esc(t.id)}" aria-label="Status of ${esc(t.t)}">${statusList.map((x) => `<option ${x === t.s ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
 <label>Start<input type="date" max="9999-12-31" data-inl="start" data-id="${esc(t.id)}" value="${esc(t.start || '')}" aria-label="Start date of ${esc(t.t)}"></label>
 <label>End<input type="date" max="9999-12-31" data-inl="due" data-id="${esc(t.id)}" value="${esc(t.due || '')}" aria-label="End date of ${esc(t.t)}"></label>
 <label>Area<select data-inl="a" data-id="${esc(t.id)}" aria-label="Area of ${esc(t.t)}">${[...new Set([t.a, ...areas])].map((x) => `<option ${x === t.a ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label></div>`;
  return `<div class="taskrow ${openTask(t) ? '' : 'finished'}">${tick(t)}
 <button class="tasktext" ${act('edit', t.id)} title="${esc(t.t)}"><strong>${esc(t.t)}</strong>
 <small>${esc(t.area)} <i>·</i> ${esc(t.o || 'Unassigned')}${detail && t.source === 'Tracker' ? ' · ' + (t.mt || t.md ? esc([t.mt || 'Meeting', t.md ? full(t.md) : ''].filter(Boolean).join(', ')) : 'Tracker') : ''}${t.d0 && t.d0 !== t.due ? ` · <span title="Due Date (Static) in the sheet. The date shown here is the Revised Date.">First due ${full(t.d0)}, revised</span>` : ''}</small></button>
 ${ctl}
 ${calLink(taskCal(t))}
 ${ib('taskMenu', 'Ellipsis', 'More actions for ' + t.t, t.id, 'overflow')}</div>`;
}
function progress() {
  const n = ms.length,
    c = done.length,
    l = missed.length,
    u = n - c - l,
    p = pct(c, n);
  const groups = [
    [c, 'Completed', 'finished', '#8056df'],
    [u, 'Upcoming', 'coming', '#e1d6fb'],
    [l, 'Overdue', 'late', '#fb906e'],
  ];
  let pos = 0;
  const arcs = groups
    .map(([num, , k, color]) => {
      const len = (100 * num) / n;
      const out = num
        ? `<circle cx="65" cy="65" r="56" pathLength="100" fill="none" stroke="${color}" stroke-width="14" stroke-dasharray="${Math.max(0.01, len - (len === 100 ? 0 : 0.55))} 100" stroke-dashoffset="${-pos}" transform="rotate(-90 65 65)"/>`
        : '';
      pos += len;
      return out;
    })
    .join('');
  return `<section class="panel progress"><div class="panelhead"><h2>Milestone progress</h2>${ib('go', 'ArrowUpRight', 'All milestones', 'milestones')}</div>
 <div class="ringRow"><button class="ring" ${act('go', 'milestones')} aria-label="${p}% of milestones complete"><svg viewBox="0 0 130 130">${arcs}</svg><span><b>${p}%</b>Complete</span></button>
 <div class="legend">${groups.map(([num, name, k, color]) => `<button ${act('msfilter', k)}><i style="background:${color}"></i>${name}<b>${num}</b></button>`).join('')}</div></div>
 <div class="panelbottom">${page === 'milestones' ? more('msfilter', 'Show all ' + ms.length + ' milestones', 'all') : more('go', 'View milestones', 'milestones')}</div></section>`;
}
function workload() {
  const arr = areas
    .map((a) => [a, areaMap.get(a).filter(openTask).length])
    .sort((x, y) => y[1] - x[1])
    .slice(0, 6);
  return `<div class="workload">${arr.map(([a, n]) => `<button ${act('area', a)} title="${esc(a)}"><span>${esc(a)}</span>${bar((n / arr[0][1]) * 100)}<b>${n}</b></button>`).join('')}</div>`;
}

// Task views and local updates
const whenNames = {
  open: 'Open tasks',
  late: 'Overdue',
  today: 'Due today',
  tomorrow: 'Tomorrow',
  soon: 'Next 7 days',
  none: 'No due date',
  after: 'After event',
  unassigned: 'No owner',
  done: 'Completed',
  all: 'All tasks',
};
const whenTest = {
  open: openTask,
  late: isLate,
  today: (t) => openTask(t) && t.due === today,
  tomorrow: (t) => openTask(t) && t.due === add(today, 1),
  soon: (t) => openTask(t) && t.due > today && t.due <= add(today, 7),
  none: (t) => openTask(t) && !t.due,
  after: (t) => openTask(t) && t.due > D.event,
  unassigned: (t) => openTask(t) && !t.o,
  done: (t) => !openTask(t),
  all: () => true,
};
const matches = (t, q) =>
  q
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .every((w) => [t.t, t.o, t.area, t.notes].join(' ').toLowerCase().includes(w));
function filtered(f = S.f) {
  return tasks
    .filter(
      (t) =>
        whenTest[f.when](t) &&
        (!f.area || t.area === f.area) &&
        (!f.source || (f.source === 'Area' ? t.source !== 'Tracker' : t.source === f.source)) &&
        (!f.owner || t.o === f.owner) &&
        (!f.status || f.status === t.s) &&
        matches(t, f.q),
    )
    .sort(
      f.sort === 'Due date'
        ? dueSort
        : f.sort === 'Area'
          ? (a, b) => a.area.localeCompare(b.area)
          : f.sort === 'Newest'
            ? (a, b) => tasks.indexOf(b) - tasks.indexOf(a)
            : urgency,
    );
}
const select = (k, items, val, label) =>
  `<select aria-label="${label}" title="${label}" data-filter="${k}">${opts(items, val)}</select>`;
const searchBox = (name, val, ph) =>
  `<label class="fieldSearch">${ic('Search', 17)}<input type="search" id="${name}" aria-label="${ph}" placeholder="${ph}" value="${esc(val)}"></label>`;
const heading = (title, sub, buttons = '') =>
  `<div class="pageHead row between wrap"><div><h2>${esc(title)}</h2><small>${esc(sub)}</small></div><div class="row wrap">${buttons}</div></div>`;
function allTasks() {
  const f = S.f, tr = f.source === 'Tracker',
    n = (src) => active.filter((t) => !src || (src === 'Area' ? t.source !== 'Tracker' : t.source === src)).length,
    extra = [f.when !== 'open', f.status, f.owner, f.sort !== 'Priority'].filter(Boolean).length,
    show = S.filters || extra > 0;
  const tab = (k, label) => `<button ${act('tasktab', k)} class="${f.source === k ? 'selected' : ''}" aria-pressed="${f.source === k}">${label}<b>${n(k)}</b></button>`;
  return (
    heading(
      tr ? 'Tracker' : 'Task planner',
      offline ? 'Not connected to the sheet. Changes are not saved.' : !server ? 'Changes stay in this browser. Review coordinator updates before submitting.' : tr ? 'Actions from meetings. Changes save straight to the Execution Sheet.' : 'Changes save straight to the Execution Sheet.',
      (server ? '' : btn('queue', 'Updates (' + Object.keys(db.queue).length + ')', 'Inbox')) + btn('csv', 'Export CSV', 'Download'),
    ) +
    `<section class="panel"><div class="tabs">${tab('', 'All')}${tab('Area', 'Area plan')}${tab('Tracker', 'Tracker')}</div><div class="toolbar tidy">
 ${searchBox('tq', f.q, 'Search tasks or owners')}
 ${select('area', [['', 'All areas'], ...areas], f.area, 'Area')}
 ${btn('moreFilters', show ? 'Fewer filters' : 'Filters', 'SlidersHorizontal', '', 'btn')}
 ${show ? `<div class="morefilters">${select('when', Object.entries(whenNames), f.when, 'Task window')}
 ${select('status', [['', 'All statuses'], ...statusList], f.status, 'Status')}
 ${select('owner', [['', 'All owners'], ...unique(tasks.map((t) => t.o))], f.owner, 'Owner')}
 ${select('sort', [['Priority', 'Sort: priority'], ['Due date', 'Sort: due date'], ['Area', 'Sort: area'], ['Newest', 'Sort: newest']], f.sort, 'Sort by')}
 ${btn('resetFilters', 'Clear', '', '', 'textbtn')}</div>` : ''}</div>
 <div id="results">${results()}</div></section>`
  );
}
function results() {
  const l = filtered(),
    size = 10;
  const pages = Math.ceil(l.length / size) || 1;
  S.f.page = Math.max(0, Math.min(S.f.page, pages - 1));
  let start = S.f.page * size;
  const controls = `<div class="row between resulthead"><strong>${count(l.length, 'task')}</strong><div class="row">${pages > 1 ? `<small>${start + 1}–${Math.min(l.length, start + size)} of ${l.length}</small><button class="iconbtn" ${act('pagenum', -1)} ${!start ? 'disabled' : ''} aria-label="Previous page">${ic('ChevronLeft')}</button><button class="iconbtn" ${act('pagenum', 1)} ${start + size >= l.length ? 'disabled' : ''} aria-label="Next page">${ic('ChevronRight')}</button>` : ''}</div></div>`;
  return (
    controls +
    (l
      .slice(start, start + size)
      .map((t) => taskRow(t, true))
      .join('') || empty('No matching tasks', 'Clear a filter or try a different name.')) +
    (pages > 1 ? controls : '')
  );
}
const field = (n, label, value = '', kind = 'text', attrs = '') =>
  `<label>${esc(label)}<input type="${kind}" name="${n}" value="${esc(value)}" ${kind === 'date' ? 'max="9999-12-31"' : ''} ${attrs}></label>`;
const choose = (n, label, items, v, attrs = '') =>
  `<label>${esc(label)}<select name="${n}" ${attrs}>${opts(items, v)}</select></label>`;
const ta = (n, label, v = '', attrs = '') =>
  `<label>${esc(label)}<textarea name="${n}" ${attrs}>${esc(v)}</textarea></label>`;
function form(title, id, fields, submit, sub = '', extra = '') {
  pop(
    title,
    `<form id="${id}"><div class="formbody">${fields}<span id="formError" role="alert"></span></div><div class="dialogfoot">${extra}${btn('close', 'Cancel')}<button class="btn primary">${submit}</button></div></form>`,
    '',
    sub,
  );
}
const datalist = (id, arr) => `<datalist id="${id}">${opts(arr)}</datalist>`;
function editor(id = '', day = '', area = '') {
  const t = byId.get(id) || { a: area || db.area || '', s: 'Not started', due: day, t: '', o: '' };
  form(
    id ? 'Edit task' : 'Add task',
    'taskform',
    `<input type="hidden" name="id" value="${esc(id)}">
 ${ta('t', 'Task name', t.t, 'required maxlength="300" rows="2" autofocus placeholder="What needs to happen?"')}
 ${field('a', 'Area', t.a, 'text', 'list="areaList" placeholder="Select or enter an area" required maxlength="120"')}${datalist('areaList', areas)}
 <div class="fields">${field('o', 'Owner', t.o, 'text', 'list="owners" placeholder="Unassigned" maxlength="120"')}${choose('s', 'Status', statusList, t.s)}</div>${datalist('owners', unique(tasks.map((t) => t.o)))}
 <div class="fields">${field('start', 'Start date', t.start, 'date')}${field('due', 'Due date', t.due, 'date')}</div><small id="dateWarning" ${t.due > D.event ? '' : 'hidden'} class="warning">Due after Mahashivaratri on ${full(D.event)}. Check the year before saving.</small>
 ${ta('notes', 'Notes', t.notes, 'rows="3" maxlength="1600" placeholder="Decisions, dependencies or next steps"')}
 <small>${server ? 'Saves to the Execution Sheet for everyone.' : 'Local changes update the planner immediately. Submit status and dates separately from All tasks.'}</small>`,
    id ? 'Save changes' : 'Create task',
    id ? t.source + ' · ' + t.area : 'MSR 2027',
    t.source === 'Planner' ? btn('del', 'Delete', 'Trash2', id, 'btn danger push') : '',
  );
}
// Every change is shown at once and written to the task's own row in the Execution Sheet. Anything that could not be written stays in db.queue and can be sent again.
function change(id, values, msg, extra) {
  if (offline) return toast('Not saved. Kala is not connected to the sheet. Please reload the page.'), render();
  const old = db.edits[id],
    q = db.queue[id],
    t = byId.get(id) || db.added.find((x) => x.id === id),
    isNew = !!(extra && extra.isNew) || !!(q && q.isNew);
  const prev = Object.fromEntries(Object.keys(values).map((k) => [k, t[k] ?? '']));
  db.edits[id] = { ...old, ...values };
  const o = base.get(id) || t,
    e = { ...o, ...db.edits[id] },
    renamed = e.a !== o.a || e.t !== o.t;
  db.queue[id] = {
    area: e.a,
    task: e.t,
    status: isNew || renamed || e.s !== o.s ? e.s : '',
    start: isNew || renamed || (e.start || '') !== (o.start || '') ? e.start || '' : '',
    end: isNew || e.due !== o.due ? e.due || '' : '',
    ...(isNew ? { isNew: true, owner: e.o || '', notes: e.notes || '' } : { src: t.source, row: o.r || 0, was: { area: o.a, task: o.t, notes: o.notes || '' }, ...(e.o !== o.o ? { owner: e.o } : {}), ...((e.notes || '') !== (o.notes || '') ? { notes: e.notes || '' } : {}) }),
  };
  S.drafts = {};
  if (server) {
    pushTask(id);
    const row = o.r, src = t.source;
    save(msg, isNew ? undefined : () => {
      const cur = byId.get(id) || tasks.find((x) => row && x.source === src && x.r === row);
      if (cur) change(cur.id, prev, 'Change undone');
    });
    return;
  }
  save(msg, () => {
    if (old) db.edits[id] = old;
    else delete db.edits[id];
    if (q) db.queue[id] = q;
    else delete db.queue[id];
    S.drafts = {};
    save('Change undone');
  });
}
let pushing = Promise.resolve(), pushN = 0;
function pushTask(id) {
  pushN++;
  pushing = pushing.then(async () => {
    const c = db.queue[id];
    if (c) {
      let err = '';
      try {
        const r = await fetch('/api/update', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: db.name || 'MSR team', changes: [c] }) }),
          j = await r.json().catch(() => ({}));
        if (!r.ok || !j.saved) err = j.error || 'error ' + r.status;
      } catch (e) {
        err = 'no connection';
      }
      if (err) toast('Not saved to the sheet: ' + err + '. It is kept under Not saved.');
      else if (db.queue[id] === c) {
        delete db.queue[id];
        await loadExec(true, () => dropLocal(id));
      }
      persist();
    }
    pushN--;
    if (!pushN) quietRender();
  });
}
function dropLocal(id) {
  delete db.edits[id];
  db.added = db.added.filter((x) => x.id !== id);
}
const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
function quietRender() {
  compute();
  if (!modal.open && !typing()) render();
}
let offline = false, execFail = 0, newVersion = false;
let execSeen = '', viaGoogle = false;
async function loadExec(fresh, before) {
  if (!server) return false;
  let ex;
  try {
    const r = await fetch('/api/execution' + (fresh ? '?fresh=1' : ''), { cache: 'no-store' });
    if (r.status === 401 && viaGoogle) return location.assign('/login?to=' + encodeURIComponent(location.pathname)), false;
    ex = r.ok ? await r.json() : null;
  } catch {
    ex = null;
  }
  if (!ex?.configured || !ex.tracker || !ex.milestones?.length) return execFail++, false;
  execFail = 0;
  if (before) before();
  D.tracker = ex.tracker;
  D.milestones = ex.milestones;
  if (ex.area?.length) D.area = ex.area;
  D.esc0 = D.esc0 || D.escalations;
  if (ex.esc) D.escalations = D.esc0.concat(ex.esc);
  if (ex.req) db.req = ex.req;
  for (const [t, v] of Object.entries(ex.resolved || {})) db.resolved[hash(t)] = v;
  D.execLive = ex.at;
  const have = new Set(D.area.map((x) => (x.a + '|' + x.t).toLowerCase()));
  db.added = db.added.filter((x) => db.queue[x.id] || !have.has((x.a + '|' + x.t).toLowerCase()));
  if (!db.v2) {
    // Earlier versions kept edits only in this browser. The sheet is now the one record, so start clean (a copy is kept).
    try { localStorage.setItem(key + '-before-live', JSON.stringify(db)); } catch {}
    const lost = D.milestones.filter((m) => { const v = db.milestones[hash((m.y || '2026') + '-' + pad(months.indexOf(m.m.trim()) + 1) + m.t)]; return v !== undefined && v !== m.done; }).length;
    db.edits = {};
    db.queue = {};
    db.milestones = {};
    db.v2 = true;
    if (lost) setTimeout(() => toast(count(lost, 'milestone') + ' marked earlier in this browser never reached the sheet. Please mark again.'), 1500);
  }
  persist();
  const sig = JSON.stringify([ex.tracker, ex.area, ex.milestones, ex.req, ex.esc, ex.resolved]);
  const changed = sig !== execSeen;
  execSeen = sig;
  return changed || !!before;
}
function removeTask(id) {
  const t = byId.get(id);
  if (t?.source !== 'Planner') return;
  const prev = db.queue[id];
  db.added = db.added.filter((x) => x.id !== id);
  delete db.edits[id];
  delete db.queue[id];
  close();
  save('Task removed', () => {
    db.added.push(t);
    if (prev) db.queue[id] = prev;
    save('Task restored');
  });
}
function taskSubmit({ id, ...v }) {
  if (!v.a || !v.t) return 'Enter a task name and area.';
  if (v.start && v.due && v.start > v.due) return 'The start date must be on or before the due date.';
  if (id && server && ((byId.get(id).due && !v.due) || (byId.get(id).start && !v.start))) return 'A date can be changed but not removed.';
  close();
  if (id) change(id, v, 'Task updated');
  else {
    const id = 'new-' + uid();
    db.added.push({ ...v, source: 'Planner', id });
    change(id, {}, 'Task created', { isNew: true, owner: v.o || '', notes: v.notes || '' });
    if (!server) undoFn = () => removeTask(id);
    if (page === 'tasks') {
      S.f = { ...blank(), sort: 'Newest', when: 'all' };
      render();
      window.scrollTo(0, 0);
    }
  }
}
function taskMenu(id) {
  const t = byId.get(id);
  pop(
    'Task actions',
    `<div class="choiceList">${btn('edit', 'Edit details', 'Pencil', id)}${btn('tick', openTask(t) ? 'Mark complete' : 'Reopen task', 'CircleCheck', id)}
 <a class="choicelink" href="${esc(taskCal(t))}" target="_blank" rel="noopener">${ic('Calendar', 17)}Add to Google Calendar</a>
 ${btn('taskRemind', 'Draft reminder', 'MessageCircle', id)}${btn('escalate', 'Raise escalation', 'TriangleAlert', id)}
 ${btn('meeting', 'Request meeting', 'Video', id)}${btn('area', 'See area tasks', 'Layers', t.area)}</div>`,
    'narrow',
    t.t,
  );
}
function areaView() {
  return (
    heading(
      'Area workload',
      count(areas.length, 'area') + ' · ' + count(active.length, 'open task'),
      searchBox('areaQ', S.areaQ, 'Find an area'),
    ) + `<div id="areaCards" class="cards">${areaCards()}</div>`
  );
}
function areaCards() {
  return (
    areas
      .filter((a) => a.toLowerCase().includes(S.areaQ.toLowerCase()))
      .sort((a, b) => areaMap.get(b).length - areaMap.get(a).length)
      .map((a) => {
        const all = areaMap.get(a),
          l = all.filter(openTask),
          owners = unique(all.map((t) => t.o));
        return `<article class="panel areaCard"><button ${act('area', a)}><div class="row between"><h3>${esc(a)}</h3>${ic('ChevronRight', 17)}</div><small class="ellipsis">${esc(owners.join(', ') || 'Unassigned')}</small>
 <div class="row between"><strong>${l.length} open</strong><small>${all.length - l.length} of ${all.length} done</small></div>${bar(pct(all.length - l.length, all.length))}
 <div class="row wrap">${tag(l.filter(isLate).length + ' overdue', l.some(isLate) ? 'red' : '')}${tag(l.filter((x) => !x.due).length + ' undated')}</div></button>
 <div class="panelbottom">${btn('timeline', 'View timeline', 'CalendarRange', a, 'link')}</div></article>`;
      })
      .join('') || empty('No matching areas')
  );
}
const areaMs = (a) => {
  const k = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const l = ms.filter((m) => k(m.a) && (k(a).includes(k(m.a)) || k(m.a).includes(k(a))));
  return `<div class="hd"><b>Monthly milestones for this area</b></div>${
    l.map((m) => `<div class="lineItem"><span>${esc(m.t)}</span><small>${esc(m.m)} ${esc(m.y || '')} · ${m.done ? 'Done' : m.late ? 'Overdue' : 'Upcoming'}</small></div>`).join('') ||
    '<p class="help">No monthly milestones are listed for this area in the sheet yet.</p>'
  }`;
};
function timeline(a) {
  const end = S.timeline === 'event' ? D.event : add(today, +S.timeline),
    span = Math.max(1, delta(end)),
    l = areaMap.get(a).filter(openTask).sort(dueSort);
  pop(
    a,
    `<div class="pad"><div class="row between wrap"><select id="span" data-area="${esc(a)}" aria-label="Timeline period">${opts(
      [
        ['30', '30 days'],
        ['60', '60 days'],
        ['event', 'Until event'],
      ],
      S.timeline,
    )}</select><span class="row">${btn('addArea', 'Add task', 'Plus', a)}${btn('area', 'View tasks', 'List', a)}</span></div>${areaMs(a)}<p class="help">Bars run from the start date to the deadline. Tasks without a start date show the last two weeks before the deadline.</p>
 <div class="lineItem"><small>${count(l.length, 'open task')}</small><small class="row between">${fmt(today)} <span>${fmt(end)}</span></small><small>Due date</small></div>
 ${
   l
     .map((t) => {
       const start = Math.max(0, delta(t.start || add(t.due || today, -14))),
         until = Math.min(span, delta(t.due || today));
       return `<button ${act('edit', t.id)} class="lineItem"><span>${esc(t.t)}</span><div class="track">${t.due && until >= start && end >= today ? `<i style="left:${(start / span) * 98}%;width:${Math.max(2, ((until - start) / span) * 98)}%"></i>` : ''}</div>${duePill(t)}</button>`;
     })
     .join('') || empty('No open tasks')
 }</div>`,
    'wide',
  );
}
function milestones() {
  const modes = { open: 'Open', late: 'Overdue', coming: 'Upcoming', finished: 'Completed', all: 'All' },
    match = {
      open: (m) => !m.done,
      late: (m) => m.late,
      coming: (m) => !m.done && !m.late,
      finished: (m) => m.done,
      all: (m) => true,
    };
  const l = ms.filter(match[S.ms]);
  return (
    heading('Monthly milestones', done.length + ' of ' + ms.length + ' complete · ' + missed.length + ' overdue') +
    `<div class="grid2 uneven"><div class="panel"><div class="tabs">${Object.entries(modes)
      .map(
        ([k, v]) =>
          `<button class="${S.ms === k ? 'selected' : ''}" ${act('msfilter', k)}>${v} <b>${ms.filter(match[k]).length}</b></button>`,
      )
      .join('')}</div>
 ${
   l
     .map(
       (m, i) => `${l[i - 1]?.mo !== m.mo ? `<h3 class="month">${monthName(m.mo + '-01')}</h3>` : ''}
 <button class="msrow" ${act('mstoggle', m.id)}><span class="tick ${m.done ? 'checked' : ''}">${ic('Check', 14)}</span><span>${esc(m.t)}${m.a ? `<small>${esc(m.a)}</small>` : ''}</span>${m.late ? tag('Overdue', 'red') : m.done ? tag('Done', 'green') : ''}</button>`,
     )
     .join('') || empty('No milestones in this view')
 }</div><div class="column">${progress()}<div class="panel pad"><h3>Monthly review</h3><p class="help">Select a milestone to complete or reopen it for the whole team. Open milestones from past months count as overdue.</p></div></div></div>`
  );
}
function calendar() {
  const first = S.day.slice(0, 7) + '-01',
    start = add(first, -((parse(first).getUTCDay() + 6) % 7));
  const days = Array.from({ length: 42 }, (_, i) => add(start, i));
  if (days[35].slice(0, 7) !== first.slice(0, 7)) days.length = 35;
  const onDay = (d) => tasks.filter((t) => t.due === d);
  const selected = onDay(S.day);
  return (
    heading(
      'Execution calendar',
      count(active.filter((t) => t.due.startsWith(first.slice(0, 7))).length, 'open task') + ' due this month',
      btn('day', 'Today', 'CalendarDays', today) + btn('day', 'Event day', 'Flag', D.event),
    ) +
    `<div class="grid2 uneven"><section class="panel pad">
 <div class="row between">${ib('month', 'ChevronLeft', 'Previous month', -1)}<h2>${monthName(first)}</h2>${ib('month', 'ChevronRight', 'Next month', 1)}</div>
 <div class="cal">${'Mon Tue Wed Thu Fri Sat Sun'
   .split(' ')
   .map((s) => '<small>' + s + '</small>')
   .join('')}
 ${days
   .map((d) => {
     const l = onDay(d);
     return `<button ${act('day', d)} class="${d === today ? 'today' : ''} ${d === S.day ? 'chosen' : ''} ${!d.startsWith(first.slice(0, 7)) ? 'fade' : ''}" aria-label="${full(d)}, ${l.length} tasks"><strong>${+d.slice(8)}</strong>${d === D.event ? ic('Flag', 14) : l.length ? tag(l.length, l.some(isLate) ? 'red' : l.some(openTask) ? 'purple' : 'green') : ''}</button>`;
   })
   .join('')}</div><p class="help">Counts include completed tasks. Red marks a day with overdue work.</p></section>
 <section class="panel"><div class="panelhead"><h2>${full(S.day)}</h2>${ib('addDay', 'Plus', 'Add a task for this day', S.day)}</div>${S.day === D.event ? '<div class="event">Mahashivaratri 2027</div>' : ''}${selected.map((t) => taskRow(t)).join('') || empty('No tasks due', 'Select another date or add a task.', 'CalendarDays')}</section></div>`
  );
}

const RK = (r) => r.g + '~' + r.n;
const gcal = (title, date, details) => {
  const e = encodeURIComponent, d = (date || '').replace(/-/g, '');
  const nx = date ? new Date(Date.parse(date + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10).replace(/-/g, '') : '';
  return 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + e(title) + (date ? '&dates=' + d + '/' + nx : '') + '&details=' + e(details) + '&ctz=Asia/Kolkata';
};
const nextDay = () => new Date(Date.parse(today + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10);
const calLink = (href, label = 'Add to Google Calendar') => `<a class="iconlink" href="${esc(href)}" target="_blank" rel="noopener" title="${label}" aria-label="${label}">${ic('Calendar', 17)}</a>`;
const taskCal = (t) => gcal('[MSR] ' + t.area + ' – ' + t.t, t.due, `Area: ${t.area}\nOwner: ${t.o || 'Unassigned'}\nStatus: ${t.s}\nMSR 2027 execution tracker`);
const reqCal = (r) => gcal('[MSR] Requirements – ' + r.n, nextDay(), `Area: ${r.n}\nCoordinator: ${r.c || '—'}\nRequirement: ${reqState(r) === 'in' ? 'In' : 'Pending'}\nBudget: ${budApplies(r) ? (budPending(r) ? 'Pending' : 'In') : 'n/a'}\nFollow up on the requirement and budget for MSR 2027.`);
const reqLabel = (v) => (v === 'Need not Follow' ? 'Not needed' : v === "Doesn't Apply" ? 'N/A' : v || '—');
const NOREQ = ['Need not Follow', "Doesn't Apply", ''];
// requirement state comes from the Sahayaka and Meyyu Akka forms (not shown separately)
function reqState(r) {
  const o = db.req[RK(r)];
  if (o && o.req) return o.req;
  if (['Partial', 'Empty'].includes(r.sh) || ['Partial', 'Empty'].includes(r.my)) return 'pending';
  return NOREQ.includes(r.sh) && NOREQ.includes(r.my) ? 'na' : 'in';
}
const budPending = (r) => (db.req[RK(r)] && db.req[RK(r)].bud ? db.req[RK(r)].bud === 'pending' : ['Partial', 'Not Submitted'].includes(r.bud));
const budIn = (r) => (db.req[RK(r)] && db.req[RK(r)].bud ? db.req[RK(r)].bud === 'in' : r.bud === 'Submitted');
const budApplies = (r) => ['Submitted', 'Partial', 'Not Submitted'].includes(r.bud) || !!(db.req[RK(r)] && db.req[RK(r)].bud);
function reqFiltered() {
  const q = S.reqQ.toLowerCase(), f = S.reqF;
  return D.req.rows
    .filter((r) => reqState(r) !== 'na' || budApplies(r))
    .filter((r) => (f === 'all' ? true : f === 'bpending' ? budPending(r) : f === 'bin' ? budApplies(r) && budIn(r) : f === 'pending' ? reqState(r) === 'pending' : reqState(r) === 'in'))
    .filter((r) => !q || (r.n + ' ' + r.c + ' ' + r.g + ' ' + r.rem).toLowerCase().includes(q));
}
function reqRows() {
  const l = reqFiltered();
  if (!l.length) return empty('No areas match', 'Try another filter or search.', 'ClipboardCheck');
  const seg = (r, kind, cur) => `<div class="seg" role="group" aria-label="${kind} status for ${esc(r.n)}">${[['pending', 'Pending'], ['in', 'Done']].map(([v, l]) => `<button type="button" class="${cur === v ? 'on ' + v : ''}" ${act('reqset', RK(r) + '|' + kind + '|' + v)}>${l}</button>`).join('')}</div>`;
  return l
    .map((r) => `<div class="reqrow"><div class="reqmain"><strong>${esc(r.n)}</strong><small>${esc(r.g)} · ${esc(r.c || 'No coordinator listed')}</small>${r.rem ? `<em>${esc(r.rem)}</em>` : ''}</div>
 <div class="reqtags"><span><small>Requirement</small>${reqState(r) === 'na' ? tag('—') : seg(r, 'req', reqState(r))}</span><span><small>Budget</small>${budApplies(r) ? seg(r, 'bud', budPending(r) ? 'pending' : 'in') : tag('—')}</span>${calLink(reqCal(r), 'Add a follow-up to Google Calendar')}</div></div>`)
    .join('');
}
function reqSummary() {
  const rows = D.req.rows.filter((r) => reqState(r) !== 'na'),
    b = D.req.rows.filter(budApplies);
  return { n: rows.length, in: rows.filter((r) => reqState(r) === 'in').length, pending: rows.filter((r) => reqState(r) === 'pending').length, bn: b.length, bin: b.filter(budIn).length, bpart: b.filter(budPending).length, bnot: 0 };
}
function requirements() {
  const R = D.req, rows = R.rows, q = reqSummary();
  const kpi = (l, v, sub) => `<div class="panel pad kpi"><small>${l}</small><b class="kv">${v}</b><span>${sub}</span></div>`;
  const sums = R.cats.map((c) => [c, rows.reduce((a, r) => a + (typeof r.cnt[c] === 'number' ? r.cnt[c] : 0), 0), rows.filter((r) => typeof r.cnt[c] === 'number').length]).filter((x) => x[1] > 0);
  const maxs = Math.max(...sums.map((x) => x[1]));
  const chips = [['pending', 'Requirement pending', q.pending], ['bpending', 'Budget pending', q.bpart + q.bnot], ['in', 'Requirement in', q.in], ['bin', 'Budget in', q.bin], ['all', 'All', rows.filter((r) => reqState(r) !== 'na' || budApplies(r)).length]];
  return (
    heading('Requirements and budget', `${q.n} areas with requirements · read from the Requirement Status sheet on ${full(R.asof)}`) +
    `<div class="kpirow">${kpi('Requirements in', q.in, `of ${q.n} areas`)}${kpi('Requirements pending', q.pending, 'forms still partial or empty')}${kpi('Budget in', `${q.bin} <small class="of">of ${q.bn}</small>`, 'submitted')}${kpi('Budget pending', q.bpart + q.bnot, 'still to be submitted')}</div>` +
    `<section class="panel pad"><h2>What has been asked for</h2><p class="help">Line items entered across all areas, by type.</p><div class="reqcats">${sums.map(([c, n, a]) => `<div class="chartRow"><div class="row between"><span>${c}</span><b>${n.toLocaleString('en-IN')} <small>· ${a} areas</small></b></div>${bar((n / maxs) * 100)}</div>`).join('')}</div></section>` +
    `<section class="panel pad reqpanel"><div class="row between wrap"><div class="tabs">${chips.map(([k, v, n]) => `<button class="${S.reqF === k ? 'selected' : ''}" ${act('reqfilter', k)}>${v} <b>${n}</b></button>`).join('')}</div>${searchBox('reqQ', S.reqQ, 'Find an area or coordinator')}</div><div id="reqRows" class="reqlist">${reqRows()}</div></section>`
  );
}
function trendChart(title, T, series, note) {
  const W = 620, H = 250, L = 44, R = 18, TP = 16, B = 34;
  const pts = T.days.map((d, i) => ({ d, i }));
  const all = series.flatMap((s) => T[s.k].filter((v) => v != null));
  const mx = Math.max(...all), st = mx > 5000 ? 5000 : mx > 800 ? 500 : mx > 200 ? 100 : 50, ymax = Math.ceil(mx / st) * st || st;
  const dmax = Math.max(...T.days), dmin = Math.min(...T.days);
  const x = (d) => L + ((dmax - d) / (dmax - dmin || 1)) * (W - L - R);
  const y = (v) => TP + (1 - v / ymax) * (H - TP - B);
  const grid = [0, 0.25, 0.5, 0.75, 1].map((f) => `<line x1="${L}" x2="${W - R}" y1="${y(ymax * f)}" y2="${y(ymax * f)}" stroke="var(--border)"/><text x="${L - 8}" y="${y(ymax * f) + 4}" text-anchor="end" font-size="11" fill="var(--muted)">${Math.round(ymax * f)}</text>`).join('');
  const ticks = pts.filter((p, j) => j % Math.ceil(pts.length / 6) === 0 || j === pts.length - 1).map((p) => `<text x="${x(p.d)}" y="${H - 10}" text-anchor="middle" font-size="11" fill="var(--muted)">${p.d}d</text>`).join('');
  const lines = series.map((s) => {
    const p = pts.filter((q) => T[s.k][q.i] != null);
    const last = p[p.length - 1];
    return `<polyline fill="none" stroke="${s.c}" stroke-width="${s.w || 2.5}" ${s.dash ? 'stroke-dasharray="6 5"' : ''} stroke-linejoin="round" points="${p.map((q) => x(q.d) + ',' + y(T[s.k][q.i])).join(' ')}"/>` +
      (s.lbl === false ? '' : `<circle cx="${x(last.d)}" cy="${y(T[s.k][last.i])}" r="4" fill="${s.c}"/><text x="${x(last.d) - 8}" y="${y(T[s.k][last.i]) - 9}" text-anchor="end" font-size="12" font-weight="700" fill="${s.c}">${T[s.k][last.i].toLocaleString('en-IN')}</text>`);
  }).join('');
  const legend = series.map((s) => `<span class="lgd"><i style="background:${s.c}"></i>${s.n}</span>`).join('');
  return `<section class="panel pad"><h2>${title}</h2><div class="lgdrow">${legend}</div><svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${title}">${grid}${ticks}${lines}</svg><p class="help">${note}</p></section>`;
}
function registration() {
  const r = D.reg, T = D.trend, X = D.regx;
  const pct = (a, b) => Math.round(100 * (a / b - 1));
  const g = (a, b, est) => `<b class="growth ${a >= b ? '' : 'down'}">${a >= b ? '▲' : '▼'} ${Math.abs(pct(a, b))}% vs 2026${est ? ' (est.)' : ''}</b>`;
  const kpi = (l, v, sub) => `<div class="panel pad kpi"><small>${l}</small><b class="kv">${v.toLocaleString('en-IN')}</b><span>${sub}</span></div>`;
  const bars = (rows, cap, sub = '', title) => {
    const max = Math.max(...rows.map((x) => x[1]));
    return `<section class="panel pad"><h2>${title}</h2>${sub ? `<p class="help">${sub}</p>` : ''}${rows.map(([k, v]) => `<div class="chartRow"><div class="row between"><span>${esc(k)}</span><b>${v}${cap && cap[k] ? ' / ' + cap[k] : ''}</b></div>${bar((v / (cap && cap[k] ? cap[k] : max)) * 100)}</div>`).join('')}</section>`;
  };
  const cmpTable = (title, rows, cols, note) => `<section class="panel pad"><h2>${title}</h2><table class="cmp"><thead><tr><th></th>${cols.map(([, n]) => `<th>${n}</th>`).join('')}</tr></thead><tbody>${Object.entries(rows).map(([k, v]) => `<tr><td>${esc(k)}</td>${cols.map(([c]) => `<td>${v[c].toLocaleString('en-IN')}</td>`).join('')}</tr>`).join('')}<tr class="tot"><td>Total</td>${cols.map(([c]) => `<td>${Object.values(rows).reduce((a, v) => a + v[c], 0).toLocaleString('en-IN')}</td>`).join('')}</tr></tbody></table>${note ? `<p class="help">${note}</p>` : ''}</section>`;
  const io = X.io.TOTAL, ioTot = io.india + io.other;
  const age = X.vol.age, amax = Math.max(...age.map((a) => a[1]));
  const ser = D.online.series;
  return (
    heading('Registrations', `As of ${full(D.reg_asof)} · ${T.msr_days} days before MSR. MSR counts all seating categories (the river tables below cover seven of them; Tamiraparani is in the total but not in the river tables). 2026 MSR is confirmed registrations and 2026 GOY is attended, at the same point. Category tables use 79-day estimates for 2026.`) +
    `<div class="kpirow">${kpi('MSR registrations', r.msr, g(r.msr, r.msr26, false) + ' · 2025: ' + r.msr25.toLocaleString('en-IN'))}${kpi('GOY in person', r.goy, `${X.cap_total.tot} of ${X.cap_total.max.toLocaleString('en-IN')} seats · ${g(r.goy, r.goy26, false)}`)}${kpi('GOY online', r.online, '+' + (ser[ser.length - 1][1] - ser[ser.length - 2][1]) + ' since ' + full(ser[ser.length - 2][0]))}${kpi('MSR volunteers', X.vol.n, '+' + (X.vol.n - X.vol.prev) + ' since ' + full(X.vol.prev_asof))}</div>` +
    (D.cmpr?.length
      ? `<section class="panel pad"><div class="yyttl"><h2>Same date, three years</h2><span class="daypill"><b>${T.msr_days} days before MSR</b><small>${full(D.reg_asof)}${D.cmpr[0]?.at && D.cmpr[0].at !== T.msr_days ? ' · earlier years at ' + D.cmpr[0].at + ' days' : ''}</small></span></div><p class="help" style="margin-top:0">${D.cmpr[0]?.at && D.cmpr[0].at !== T.msr_days ? `2027 is shown as of today (${T.msr_days} days before MSR). 2025 and 2026 are their latest recorded counts, at ${D.cmpr[0].at} days before their own MSR, so the comparison slightly understates 2027's lead.` : `Each year is shown at the same point, ${T.msr_days} days before its own MSR.`} Each program has its own scale.</p><div class="yy">${D.cmpr
          .map((x) => {
            const fmt = (n) => (n == null ? '–' : n.toLocaleString('en-IN'));
            const pct = (a, b) => (b ? Math.round((1000 * (a - b)) / b) / 10 : null);
            const chip = (lbl, v) => (v == null ? '' : `<span class="chip ${v >= 0 ? 'up' : 'dn'}">${v >= 0 ? '▲ +' : '▼ '}${v}%<small>${lbl}</small></span>`);
            const bars3 = [['2025', x.y25, '#9a98aa'], ['2026', x.y26, '#c9892b'], ['2027', x.y27, 'var(--accent)']];
            const mx = Math.max(...bars3.map((q) => q[1] || 0), 1);
            const done = x.f26 ? Math.round((1000 * x.y27) / x.f26) / 10 : null;
            return `<div class="yycard"><div class="yyhead"><span>${esc(x.p)}</span>${x.p === 'GOY online' ? '<em title="2027 counts India sign-ups only; earlier years include overseas programmes">India only in 2027</em>' : ''}</div><div class="yybig">${fmt(x.y27)}</div><div class="yychips">${chip('vs 2026', pct(x.y27, x.y26))}${chip('vs 2025', pct(x.y27, x.y25))}</div><div class="yybars">${bars3
              .map(([l, v, c]) => `<div class="yycol"><b>${fmt(v)}</b><i style="height:${v == null ? 2 : Math.max(3, Math.round((v / mx) * 100))}px;background:${c}"></i><span>${l}</span></div>`)
              .join('')}</div><div class="yyfoot">Final: 2025 ${fmt(x.f25)} · 2026 ${fmt(x.f26)}${x.p === 'GOY online' && x.y26 === 0 ? '<br>2026 online opened on 11 Dec 2025, so it had none at this point.' : ''}${done == null ? '' : `<br><b>2027 is already ${done}% of the 2026 final</b>`}</div></div>`;
          })
          .join('')}</div><details class="wkdet"><summary>Show as a table</summary><table class="cmp"><thead><tr><th>Program</th><th>2025</th><th>2026</th><th>2027</th><th>vs 2026</th><th>vs 2025</th><th>2025 final</th><th>2026 final</th></tr></thead><tbody>${D.cmpr
          .map((x) => `<tr><td>${esc(x.p)}</td><td>${x.y25 == null ? '–' : x.y25.toLocaleString('en-IN')}</td><td>${x.y26 == null ? '–' : x.y26.toLocaleString('en-IN')}</td><td><b>${x.y27.toLocaleString('en-IN')}</b></td><td>${x.y26 ? (x.y27 >= x.y26 ? '+' : '') + Math.round((1000 * (x.y27 - x.y26)) / x.y26) / 10 + '%' : '–'}</td><td>${x.y25 ? (x.y27 >= x.y25 ? '+' : '') + Math.round((1000 * (x.y27 - x.y25)) / x.y25) / 10 + '%' : '–'}</td><td>${x.f25 == null ? '–' : x.f25.toLocaleString('en-IN')}</td><td>${x.f26 == null ? '–' : x.f26.toLocaleString('en-IN')}</td></tr>`)
          .join('')}</tbody></table></details><p class="help">2025 and 2026 come from the baselines in the analysis sheet. MSR counts every seating category. Revenue is on the separate revenue dashboard.</p></section>`
      : '') +
    `<div class="grid2">${trendChart('MSR: registrations coming in', T.msr, [{ k: 'y27', n: '2027', c: 'var(--accent)', w: 3 }, { k: 'y26', n: '2026 (79d is an estimate)', c: '#c9892b' }, { k: 'y25', n: '2025', c: '#9a98aa' }], 'Cumulative total by days before the event. 2025 and 2026 stop at their last recorded day.')}
 ${cmpTable('MSR by river, same point in each year', T.cmp_msr, [['y25', '2025'], ['y26', '2026 est.'], ['y27', '2027']], '2026 values at 79 days are estimates; the 2025 river mapping is by row position in the source report.')}</div>` +
    `<div class="grid2">${bars(Object.entries(D.cnt.GOY), D.cap, `Seats filled · ${r.goy} of ${X.cap_total.max.toLocaleString('en-IN')} (${Math.round((100 * r.goy) / X.cap_total.max * 10) / 10}%), including ${X.cap_total.parked} parked`, 'GOY in person by category')}
 <div class="column">${cmpTable('GOY: this year against last year', T.cmp_goy, [['y26', '2026 est.'], ['y27', '2027']])}
 <section class="panel pad"><h2>India and overseas</h2><div class="row between"><span>India</span><b>${io.india} · ${Math.round((100 * io.india) / ioTot)}%</b></div>${bar((100 * io.india) / ioTot)}<div class="row between" style="margin-top:8px"><span>Other countries</span><b>${io.other} · ${Math.round((100 * io.other) / ioTot)}%</b></div>${bar((100 * io.other) / ioTot)}</section></div></div>` +
    `<div class="grid2">${bars(X.co.slice(0, 10), null, `All GOY programs, as of ${full(X.co_asof)} (${X.co_total} in total)`, 'GOY by country')}
 <div class="column"><section class="panel pad"><h2>GOY online sign-ups</h2><div class="counts">${ser.map(([d, n]) => `<div><small>${full(d).replace(/ 20\d\d$/, '')}</small><b>${n}</b></div>`).join('')}</div><p class="help">Simple scenarios to 4 Mar: same pace ${D.online.proj.same}, spike ${D.online.proj.spike}, higher spike ${D.online.proj.higher}. See Projections for the forecast.</p></section>
 <section class="panel pad"><h2>MSR volunteers · ${X.vol.n.toLocaleString('en-IN')}</h2><p class="help">Gender and age as of 17 Dec (${X.vol.male + X.vol.female}): ${X.vol.male} men (${Math.round((100 * X.vol.male) / (X.vol.male + X.vol.female))}%) · ${X.vol.female} women (${Math.round((100 * X.vol.female) / (X.vol.male + X.vol.female))}%). No seat limit.</p>${age.filter((a) => a[1] > 0).map(([k, v]) => `<div class="chartRow"><div class="row between"><span>${k}</span><b>${v}</b></div>${bar((v / amax) * 100)}</div>`).join('')}</section></div></div>` +
    `<p class="help srcnote">Source: ${esc(T.source)} (registration tabs)${D.live ? ', read live from the sheet' : ''}. Calling data is not used in Kala.</p>`
  );
}
const FC = [
  ['msr', 'MSR seating registrations', 'Seating registrations projected to the day before Mahashivratri (6 Mar 2027)'],
  ['goy', 'GOY in person', 'Grace of Yoga in-person registrations'],
  ['online', 'GOY online', 'Grace of Yoga online sign-ups'],
];
function fcBlock([k, title, sub]) {
  const F = D.proj.fc[k], K = F.kpi, sc = F.scen;
  const T = { days: F.daily.map((d) => d[1]), base: F.daily.map((d) => d[2]), cons: F.daily.map((d) => d[3]), aggr: F.daily.map((d) => d[4]), y25: F.daily.map((d) => d[5]), y26: F.daily.map((d) => d[6]) };
  const n = (v) => v.toLocaleString('en-IN');
  const wk = F.weeks.map((w) => `<tr><td>${esc(w.w)}</td><td>${esc(w.s)} – ${esc(w.e)}</td><td>${n(w.base)}</td><td>${n(w.cons)}</td><td>${n(w.aggr)}</td><td>${n(w.cum)}</td><td>${n(w.b26)}</td></tr>`).join('');
  return `<section class="panel pad fcblock"><div class="row between wrap"><div><h2>${title}</h2><p class="help">${sub}</p></div></div>
 <div class="kpirow slim"><div><small>Now (17 Dec)</small><b>${n(K.start)}</b></div><div><small>Base forecast</small><b>${n(K.final)}</b></div><div><small>Range</small><b>${esc(K.rng)}</b></div><div><small>2025 final</small><b>${n(K.y25)}</b></div><div><small>2026 final</small><b>${n(K.y26)}</b></div></div>
 ${trendChart('Cumulative forecast by days before MSR', T, [{ k: 'base', n: 'Base', c: 'var(--accent)', w: 3 }, { k: 'cons', n: 'Conservative', c: '#16805a', dash: 1, lbl: false }, { k: 'aggr', n: 'Aggressive', c: '#c43a3a', dash: 1, lbl: false }, { k: 'y26', n: '2026 baseline', c: '#c9892b', lbl: false }, { k: 'y25', n: '2025 actual', c: '#9a98aa', lbl: false }], 'Right edge is the day before the event. Dashed lines are the conservative and aggressive scenarios.').replace('class="panel pad"', 'class="inner"')}
 <details class="wkdet"><summary>Week by week</summary><table class="cmp"><thead><tr><th>Week</th><th>Dates</th><th>Base added</th><th>Cons. added</th><th>Aggr. added</th><th>Base total</th><th>2026 total</th></tr></thead><tbody>${wk}</tbody></table></details></section>`;
}
function projections() {
  const P = D.proj, o = P.fc.online.kpi;
  return (
    heading('Projections to Mahashivratri', `Forecast tabs of the GOY_MSR analysis, from ${full(P.asof)} to ${full(D.event)}. These are model projections, not commitments.`) +
    FC.map(fcBlock).join('') +
    `<section class="panel pad"><h3>Read before sharing</h3><ul class="reqnotes"><li>The GOY forecast starts from 319 and the registration report shows 322 at the same date, a gap of 3.</li><li>The GOY online base case reaches ${o.final} by 6 Mar, against ${o.y26.toLocaleString('en-IN')} last year. The simpler scenarios on the registrations tab reach ${P.online_sc.map((s) => s.v).join(', ')} by 4 Mar. The two methods disagree, so pick one before quoting a number.</li><li>2026 at 79 days (647 MSR, 328 GOY) is an estimate, so every comparison with 2026 depends on it.</li></ul></section>`
  );
}
// Contact information is kept out of the deployable files and planner backups.
const subs = (p) =>
  p.tasks
    .map((id) => byId.get(id))
    .filter((t) => t && openTask(t) && !db.edits[t.id]?.reassigned)
    .sort(dueSort);
const sent = (p) => db.sent[p.id] === today;
const getPeople = () =>
  directory
    .filter((p) => subs(p).length)
    .sort((a, b) => subs(b).filter(isLate).length - subs(a).filter(isLate).length);
const isMatch = (p) =>
  p.name.toLowerCase().includes(S.remQ.toLowerCase()) && (S.remF === 'all' || (S.remF === 'sent') === sent(p));
function draft(name, items) {
  const first = name.split('+')[0].trim();
  return (
    `Namaskaram${first ? ' ' + first : ''},\n\nYour pending MSR 2027 action items\n\n` +
    items
      .slice(0, 10)
      .map(
        (x, i) =>
          `${i + 1}. ${x.t} — ${x.due ? 'due ' + full(x.due) + (isLate(x) ? ' (overdue)' : '') : 'please confirm a date'}`,
      )
      .join('\n') +
    (items.length > 10 ? `\n…and ${items.length - 10} more in the execution plan.` : '') +
    '\n\nKindly update the status and dates today.\nPranam'
  );
}
function reminders() {
  const l = getPeople(),
    n = l.filter(sent).length;
  return (
    heading(
      'Daily reminders',
      fmt(today, { weekday: 'long', day: 'numeric', month: 'long' }) +
        ' · ' +
        n +
        ' of ' +
        l.length +
        ' marked sent today',
      btn('next', 'Review next', 'ArrowRight', '', 'btn primary'),
    ) +
    `<div class="notice row wrap">${ic('LockKeyhole', 18)}<span>${Object.keys(contacts).length ? 'Private phone list loaded for this tab.' : 'Load your Daily Reminders HTML to match WhatsApp numbers in this tab.'} Messages always need your approval in WhatsApp.</span>${Object.keys(contacts).length ? btn('forget', 'Clear numbers', '', '', 'btn small') : btn('contacts', 'Load contacts', 'Upload', '', 'btn small')}</div>
 <section class="panel reminderPane"><div class="people"><div class="peopleHead">${bar(pct(n, l.length))}
 ${searchBox('remQ', S.remQ, 'Find a coordinator')}<select aria-label="Filter reminders" id="remF">${opts(
   [
     ['pending', 'Not sent today'],
     ['all', 'Everyone'],
     ['sent', 'Sent today'],
   ],
   S.remF,
 )}</select></div>
 <div id="peopleList">${peopleList()}</div></div><div id="draft">${draftPane()}</div></section>`
  );
}
function peopleList() {
  const l = getPeople().filter(isMatch);
  if (!l.some((p) => p.id === S.person)) S.person = l[0]?.id || '';
  return (
    l
      .map(
        (p) =>
          `<button class="person ${p.id === S.person ? 'chosen' : ''}" ${act('person', p.id)}><span class="avatar">${esc(initials(p.name))}</span><span><strong>${esc(p.name)}</strong><small>${subs(p).length} pending · Contact ${pad(+p.id + 1)}${contacts[p.id] ? ' · ••' + esc(contacts[p.id].slice(-4)) : ''}</small></span>${sent(p) ? ic('CheckCheck', 16) : ''}</button>`,
      )
      .join('') || empty('No matching contacts')
  );
}
function draftPane() {
  const p = directory[S.person];
  if (!p) return empty('No reminders here', 'Try a different filter.', 'CheckCheck');
  const items = subs(p);
  return `<div class="row between wrap"><h2>${esc(p.name)}</h2>${sent(p) ? tag('Marked sent', 'green') : tag('Pending', 'amber')}</div>
 <p class="help">Contact ${pad(+p.id + 1)} · ${items.length} open · ${items.filter(isLate).length} overdue · ${items.filter((t) => !t.due).length} need dates</p>
 <label>WhatsApp message<textarea id="message" rows="13">${esc(S.drafts[p.id] ?? draft(p.name, items))}</textarea></label>
 <div class="row wrap">${btn('whatsapp', 'Open WhatsApp', 'MessageCircle', p.id, 'btn primary')}${btn('copy', 'Copy', 'Copy', 'message')}${btn('sent', sent(p) ? 'Undo sent' : 'Mark sent', sent(p) ? 'Undo2' : 'Check', p.id)}</div>
 <p class="help">Review the recipient and press Send in WhatsApp. Mark it sent here when you’re done. Sent marks reset at midnight IST.</p>
 <details><summary>All ${items.length} tasks</summary>${items.map((t) => taskRow(t)).join('')}</details>`;
}
function singleReminder(id) {
  const t = byId.get(id);
  pop(
    'Draft reminder',
    `<div class="pad column">${ta('one', 'Message', draft(t.o, [t]), 'id="single" rows=8')}
 ${field('phone', 'WhatsApp number with country code', '', 'tel', 'id="phone" placeholder="Optional" autocomplete="off"')}
 <div class="row wrap">${btn('singleSend', 'Open WhatsApp', 'MessageCircle', '', 'btn primary')}${btn('copy', 'Copy message', 'Copy', 'single')}</div><small>Choose the recipient and press Send in WhatsApp.</small></div>`,
    '',
    t.area,
  );
}
function wa(phone, body) {
  if (!body.trim()) return alert('Enter a message first.');
  if (phone && !/^\d{8,15}$/.test(phone)) return alert('Use a complete number with country code.');
  window.open('https://wa.me/' + phone + '?text=' + encodeURIComponent(body), '_blank', 'noopener,noreferrer');
}
function refreshPeople() {
  $('peopleList').innerHTML = peopleList();
  $('draft').innerHTML = draftPane();
}
async function loadPeople(f) {
  if (!f) return;
  try {
    if (f.size > 2e6) throw Error();
    const source = await f.text();
    const group = JSON.parse(source.split('const P=')[1].split('],TODAY=')[0] + ']');
    if (group.length !== directory.length) throw Error();
    const data = {};
    group.forEach((p, i) => {
      const orig = directory[i];
      if (p.name.trim() !== orig.name || !/^\d{8,15}$/.test(p.phone) || p.items.length !== orig.tasks.length)
        throw Error();
      if (
        p.items.some((x, j) => {
          const t = initial.find((t) => t.id === orig.tasks[j]);
          return x.a.trim() !== t.a || x.t.trim() !== t.t || x.due !== t.due;
        })
      )
        throw Error();
      data[i] = String(p.phone);
    });
    contacts = data;
    try {
      sessionStorage.setItem(phoneKey, JSON.stringify(contacts));
    } catch {}
    render();
    toast('43 contact numbers matched in this tab');
  } catch {
    toast('Use the original MSR2027_Daily_Reminders.html file. No contacts changed.');
  }
}
async function copyText(id) {
  const el = $(id);
  try {
    await navigator.clipboard.writeText(el.value);
  } catch {
    el.hidden = false;
    el.select();
    if (!document.execCommand('copy')) {
      alert('Use the Copy command to copy the selected message.');
      return;
    }
  }
  if (modal.open) {
    const b = modal.querySelector('[data-act="copy"]');
    if (b) {
      const original = b.innerHTML;
      b.textContent = 'Copied';
      setTimeout(() => {
        b.innerHTML = original;
      }, 1500);
    }
  } else toast('Copied to clipboard');
}

// Coordinator review and explicit, append-only submission
const requestNames = { escalate: 'Escalation', meeting: 'Meeting request' };
function requestForm(type, id) {
  const t = byId.get(id),
    risk = type === 'escalate';
  const common = `<div class="fields">${field('name', 'Your name', db.name, 'text', 'maxlength=60 required')}${choose('area', 'Area', [['', 'Select area'], ...areas], t?.area || db.area, 'required')}</div>`;
  const body = risk
    ? field('title', 'Title', t?.t.slice(0, 150), 'text', 'maxlength=150 required') +
      `<div class="fields">${choose('severity', 'Severity', ['Low', 'Medium', 'High', 'Critical'], 'Medium')}${field('needed_by', 'Needed by', '', 'date')}</div>` +
      choose('from', 'Support needed from', [
        'MSR core team',
        'Execution lead',
        'Budget / Accounts',
        'Dorms / Admin',
        'Vendors / Production',
        'Other',
      ]) +
      ta('details', 'What is blocked and what do you need?', '', 'required maxlength=1500 rows=4')
    : field('topic', 'Meeting topic', t?.t.slice(0, 150), 'text', 'maxlength=150 required') +
      ta('why', 'What needs to be decided?', '', 'maxlength=1500 required rows=3') +
      `<div class="fields">${field('date1', 'Preferred date', '', 'date', 'min="' + today + '" required')}${field('date2', 'Second choice', '', 'date', 'min="' + today + '"')}</div>
 <div class="fields">${choose('tod', 'Time', ['Any', 'Morning', 'Afternoon', 'Evening'])}${choose('duration', 'Minutes', ['15', '30', '45', '60', '90'], '30')}</div>` +
      choose('mode', 'Format', ['Either', 'Online', 'In person']) +
      field('attendees', 'Attendees', '', 'text', 'maxlength=200');
  form(
    risk ? 'Raise escalation' : 'Request meeting',
    'requestform',
    `<input type="hidden" name="type" value="${type}">${common + body}`,
    risk ? 'Save escalation' : 'Save request',
    server ? 'Goes to the MSR team and is saved in the Execution Sheet.' : 'Save locally for review. Submission is a separate step.',
  );
}
const sendState = (e) => (e.submitted ? 'Submitted' : 'Not sent yet');

// Government permissions: read from and saved to the "Permissions" tab of the Execution Sheet (every save adds a row; nothing is overwritten).
let perms = null,
  permsErr = '';
const PERM_STATUS = ['Not started', 'Preparing papers', 'Applied', 'Follow-up needed', 'Received', 'Not needed'];
async function loadPerms() {
  try {
    const r = await fetch('/api/permissions', { cache: 'no-store' }),
      j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'error ' + r.status);
    perms = j.rows || [];
    permsErr = '';
  } catch (e) {
    permsErr = String(e.message || e);
  }
  if (ready) render();
}
function permFlag(p) {
  if (p.status === 'Received') return ['Received', 'green'];
  if (p.status === 'Not needed') return ['Not needed', ''];
  const need = p.need_by ? delta(p.need_by) : null,
    app = p.apply_by ? delta(p.apply_by) : null,
    open = p.status === 'Not started' || p.status === 'Preparing papers';
  if (need !== null && need < 0) return ['Overdue by ' + -need + ' days', 'red'];
  if (open && app !== null && app < 0) return ['Should have applied ' + -app + ' days ago', 'red'];
  if (need !== null && need <= 14) return ['Needed in ' + need + ' days', 'amber'];
  if (open && app !== null && app <= 7) return ['Apply in ' + app + ' days', 'amber'];
  return ['On track', 'purple'];
}
function permissions() {
  const rows = (perms || []).slice().sort((a, b) => Number(['Received', 'Not needed'].includes(a.status)) - Number(['Received', 'Not needed'].includes(b.status)) || (a.need_by || '9999').localeCompare(b.need_by || '9999'));
  const got = rows.filter((p) => p.status === 'Received').length,
    attn = rows.filter((p) => permFlag(p)[1] === 'red').length;
  return (
    heading(
      'Government permissions',
      perms ? `${got} of ${rows.length} received · ${attn} need attention · ${delta(D.event)} days to Mahashivaratri` : 'Department, owner and dates for each permission',
      server ? btn('permEdit', 'Add permission', 'Plus', '', 'btn primary') : '',
    ) +
    `<section class="panel">${
      !server
        ? empty('Available on the live site', 'Open the team site and sign in to see and update permissions.', 'Landmark')
        : permsErr
          ? empty('Could not load permissions', permsErr, 'TriangleAlert')
          : !perms
            ? empty('Loading permissions', '', 'Clock')
            : `<p class="note"><small>The first dates and owners are suggestions from the area list and the 2025 contacts. Please confirm them and edit here. Every save adds a row in the Permissions tab of the Execution Sheet.</small></p>` +
              rows
                .map((p) => {
                  const [label, col] = permFlag(p);
                  return `<button class="record" ${act('permEdit', p.id)}><span class="tile ${col || 'purple'}">${ic(p.status === 'Received' ? 'Check' : 'Landmark')}</span>
 <div><h3>${esc(p.dept)}${p.what ? ' · ' + esc(p.what) : ''}</h3><small>Owner: ${esc(p.owner || 'not set')} · Apply by ${p.apply_by ? full(p.apply_by) : '-'} · Needed by ${p.need_by ? full(p.need_by) : '-'}</small><div class="row wrap">${tag(p.status, 'purple')}${tag(label, col)}${p.area ? tag(p.area) : ''}</div></div>${ic('ChevronRight')}</button>`;
                })
                .join('') || empty('No permissions yet')
    }</section>`
  );
}
function permForm(id) {
  const p = (perms || []).find((x) => x.id === id) || { id: '', dept: '', what: '', area: '', owner: '', apply_by: '', need_by: '', status: 'Not started', applied_on: '', received_on: '', notes: '' };
  form(
    id ? 'Edit permission' : 'Add permission',
    'permform',
    `<input type="hidden" name="id" value="${esc(p.id)}">
 ${field('dept', 'Department', p.dept, 'text', 'required maxlength="120"')}${field('what', 'Permission needed', p.what, 'text', 'maxlength="300"')}
 <div class="fields">${field('area', 'Area', p.area, 'text', 'maxlength="120"')}${field('owner', 'Owner (who follows up)', p.owner, 'text', 'maxlength="300"')}</div>
 <div class="fields">${field('apply_by', 'Apply by', p.apply_by, 'date')}${field('need_by', 'Needed by', p.need_by, 'date')}</div>
 ${choose('status', 'Status', PERM_STATUS, p.status)}
 <div class="fields">${field('applied_on', 'Applied on', p.applied_on, 'date')}${field('received_on', 'Received on', p.received_on, 'date')}</div>
 ${ta('notes', 'Notes', p.notes, 'maxlength="1000" rows="3"')}`,
    'Save',
    'Adds a row in the Permissions tab of the Execution Sheet. Earlier rows stay as history.',
  );
}
async function permSave(v) {
  try {
    const r = await fetch('/api/permission', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: db.name || 'MSR team', ...v }) }),
      j = await r.json().catch(() => ({}));
    if (!r.ok) return ($('formError').textContent = j.error || 'Not saved (error ' + r.status + ')');
    close();
    toast('Permission saved to the sheet');
    loadPerms();
  } catch (e) {
    $('formError').textContent = 'Not saved: no connection';
  }
}
function escalations() {
  const rows = risks.filter((e) => !!db.resolved[e.id] === (S.risk === 'resolved')).reverse();
  return (
    heading(
      'Escalations',
      openRisks().length + ' open · ' + (risks.length - openRisks().length) + ' resolved',
      btn('escalate', 'Raise escalation', 'Plus', '', 'btn primary'),
    ) +
    `<section class="panel"><div class="tabs">${[
      ['open', 'Open'],
      ['resolved', 'Resolved'],
    ]
      .map(([k, n]) => `<button class="${S.risk === k ? 'selected' : ''}" ${act('riskMode', k)}>${n}</button>`)
      .join('')}</div>
 ${
   rows
     .map(
       (
         e,
       ) => `<button class="record" ${act('risk', e.id)}><span class="tile ${S.risk === 'open' ? 'red' : 'green'}">${ic(S.risk === 'open' ? 'Flag' : 'Check')}</span>
 <div><h3>${esc(e.title)}</h3><small>${esc(e.detail)}</small><div class="row wrap">${e.type ? tag(e.severity, 'amber') + tag(e.area) + tag(sendState(e), 'purple') : e.late ? tag(e.late + ' days late at source', 'red') : ''}</div></div>${ic('ChevronRight')}</button>`,
     )
     .join('') || empty('No ' + S.risk + ' escalations')
 }</section>`
  );
}
function meetings() {
  const rows = db.requests.filter((e) => e.type === 'meeting').reverse();
  return (
    heading(
      'Meeting requests',
      'Preferred dates stay tentative until the MSR team confirms them.',
      btn('meeting', 'Request meeting', 'Plus', '', 'btn primary'),
    ) +
    `<section class="panel">${rows.map((e) => `<button class="record" ${act('request', e.id)}><span class="tile purple">${ic('Video')}</span><div><h3>${esc(e.topic)}</h3><small>${esc(e.area)} · ${full(e.date1)} · ${esc(e.duration)} minutes · ${esc(e.mode)}</small>${tag(sendState(e), e.submitted ? 'green' : 'purple')}</div>${ic('ChevronRight')}</button>`).join('') || empty('No meeting requests yet', 'Request a meeting to record a decision needed from the MSR team.', 'Video')}</section>`
  );
}
function requestDetails(e) {
  const isRisk = !!e.title,
    r = db.resolved[e.id];
  const entries = isRisk
    ? [
        ['Area', e.area],
        ['Severity', e.severity],
        ['Support', e.from],
        ['Needed by', e.needed_by && full(e.needed_by)],
        ['Source delay', e.late ? e.late + ' days when recorded' : ''],
      ]
    : [
        ['Area', e.area],
        ['Preferred', full(e.date1)],
        ['Alternative', e.date2 && full(e.date2)],
        ['Time', e.tod],
        ['Minutes', e.duration],
        ['Mode', e.mode],
        ['Attendees', e.attendees],
      ];
  pop(
    isRisk ? 'Escalation' : 'Meeting request',
    `<div class="pad">
 <h2>${esc(e.title || e.topic)}</h2><p class="help pre">${esc(e.detail || e.why)}</p><dl>${entries
   .concat([
     ['Coordinator', e.name],
     ['Status', e.type ? sendState(e) : r ? 'Resolved' : 'Open'],
   ])
   .filter(([, v]) => v)
   .map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`)
   .join('')}</dl>
 ${e.type && !e.submitted ? notice() : ''}<div id="submitError" role="alert"></div></div>
 <div class="dialogfoot">${isRisk ? btn('resolve', r ? 'Reopen' : 'Mark resolved', 'CircleCheck', e.id) : ''}${e.type && !e.submitted ? btn('copy', 'Copy details', 'Copy', 'requestText') : ''}${e.type && server && !e.submitted && !r ? btn('submitReq', 'Submit to team', 'Send', e.id, 'btn primary') : ''}</div>
 <textarea id="requestText" hidden>${esc([e.title || e.topic, e.detail || e.why, ...entries.filter(([, v]) => v).map(([k, v]) => k + ' — ' + v), e.name].join('\n'))}</textarea>`,
  );
}
function notice() {
  return `<div class="notice">${server ? 'Saves to the Execution Sheet, where the whole team sees it.' : 'Local mode. The team submission service is unavailable here. You can copy or export these details.'}</div>`;
}
function queue() {
  const l = Object.entries(db.queue);
  pop(
    'Coordinator updates',
    `<div class="pad">${notice()}${l.length ? field('name', 'Your name', db.name, 'text', 'maxlength=60 id="updateName" placeholder="Coordinator name"') + `<div id="changes">${l.map(([id, c]) => `<div class="row between"><div>${esc(c.task)}<small>${esc(c.area)} · ${esc(c.status)} · ${full(c.start)} → ${full(c.end)}</small></div>${ib('omit', 'X', 'Remove from submission', id)}</div>`).join('')}</div>` : empty('No updates waiting', 'Edit a task to prepare a status or date update.')}<div id="submitError" role="alert"></div></div>
 <div class="dialogfoot">${l.length ? btn('exportUpdates', 'Export updates', 'Download') : ''}${server && l.length ? btn('submitQueue', 'Submit ' + Math.min(60, l.length) + ' updates', 'Send', '', 'btn primary') : btn('close', 'Close')}</div>`,
    '',
    'Only areas, task names, status and dates are included. Removing a row keeps your local changes.',
  );
}
async function submitServer(id, button) {
  if (!server || button.disabled) return;
  const e = db.requests.find((r) => r.id === id),
    rows = Object.entries(db.queue).slice(0, 60);
  if (e?.submitted) return;
  const name = e ? e.name : $('updateName').value.trim();
  if (!name) {
    $('submitError').textContent = 'Enter your name first.';
    return;
  }
  const payload = e || { name, changes: rows.map(([, v]) => v) };
  const error = $('submitError');
  button.disabled = true;
  error.textContent = 'Submitting…';
  try {
    const res = await fetch('/api/' + (e ? e.type : 'update'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const j = await res.json();
    if (!res.ok || j.saved !== (e ? 1 : rows.length))
      throw Error(j.error || 'Could not verify all rows. Check the sheet before retrying.');
    if (e) e.submitted = true;
    else
      rows.forEach(([k, v]) => {
        if (db.queue[k] === v) {
          delete db.queue[k];
          dropLocal(k);
        }
      });
    db.name = name;
    if (error.isConnected) close();
    await loadExec(true);
    save(e && e.type === 'meeting' ? 'Request sent to the MSR team' : 'Saved to the sheet');
  } catch (err) {
    button.disabled = false;
    error.textContent =
      err instanceof SyntaxError ? 'No response from the submission service. Check Access sign-in.' : err.message;
    if (!error.isConnected) toast('Could not verify the submission. Check the sheet.');
  }
}

// Kala answers are deterministic views over the same data as the planner.
function search() {
  pop(
    'Search planner',
    `<div class="pad">${searchBox('query', '', 'Search tasks, owners, areas and milestones')}<div class="choiceList" id="hits">${hits('')}</div></div>`,
    'searchModal',
  );
  $('query').focus();
}
function hits(q) {
  q = q.toLowerCase().trim();
  const links = Object.entries(views)
    .filter(([, v]) => v[0].toLowerCase().includes(q))
    .map(([i, v]) => btn('go', v[0], v[1], i))
    .join('');
  if (!q) return links;
  const match = tasks.filter((t) => matches(t, q));
  return (
    links +
    areas
      .filter((a) => a.toLowerCase().includes(q))
      .slice(0, 4)
      .map((a) => btn('area', a, 'Layers', a))
      .join('') +
    ms
      .filter((m) => m.t.toLowerCase().includes(q))
      .slice(0, 4)
      .map((m) => btn('msfilter', m.t, 'Flag', m.done ? 'finished' : m.late ? 'late' : 'coming'))
      .join('') +
    risks
      .filter((e) => e.title.toLowerCase().includes(q))
      .map((e) => btn('risk', e.title, 'TriangleAlert', e.id))
      .join('') +
    match
      .slice(0, 8)
      .map(
        (t) =>
          `<button ${act('edit', t.id)}>${ic('ClipboardList', 17)}<span>${esc(t.t)}<small>${esc(t.area)} · ${esc(t.o || 'Unassigned')} · ${full(t.due)}</small></span></button>`,
      )
      .join('') +
    (match.length
      ? more('hits', 'View all ' + match.length + ' matching tasks', q)
      : btn('ask', 'Ask Kala about “' + q + '”', 'Sparkles', q))
  );
}
function notifications() {
  db.read = today;
  persist();
  side();
  pop(
    'Notifications',
    `<div class="choiceList">${[
      ['filter', dueNow.length + ' tasks due today', 'CalendarDays', 'today'],
      ['filter', late.length + ' overdue tasks', 'Clock3', 'late'],
      ['go', openRisks().length + ' open escalations', 'TriangleAlert', 'escalations'],
      ['filter', active.filter((t) => !t.due).length + ' tasks need dates', 'CalendarClock', 'none'],
      ['filter', active.filter((t) => t.due > D.event).length + ' deadlines after the event', 'Flag', 'after'],
      ['queue', Object.keys(db.queue).length + (server ? ' changes not saved yet' : ' coordinator updates to review'), 'Inbox', ''],
    ]
      .map((a) => btn(...a))
      .join('')}</div>
`,
    'narrow',
    full(today) + ' · India time',
  );
}
function kalaReply(query) {
  const q = query.toLowerCase().replace(/[?!.,]/g, ' '),
    f = blank();
  const phrase = (s) =>
    s
      .toLowerCase()
      .replace(/[?!.,'’]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const contains = (n) => (' ' + phrase(q) + ' ').includes(' ' + phrase(n) + ' ');
  const longer = (a, b) => b.length - a.length;
  const area = areas
    .slice()
    .sort(longer)
    .find((a) => (a === 'IT' ? /\bIT\b/.test(query) : contains(a)));
  const owner = unique(tasks.map((t) => t.o))
    .sort(longer)
    .find(contains);
  const response = (s, a, l, v) => `<p>${esc(s)}</p>${a ? more(a, l, v) : ''}`;
  const askTime = /when is.*(msr|event|mahashivaratri)|how (many|long).*days|event date|countdown/.test(q);
  if (askTime)
    return response(
      `Mahashivaratri is on ${full(D.event)}. ${delta(D.event) > 0 ? count(delta(D.event), 'day') + ' to go.' : delta(D.event) === 0 ? 'Today is event day.' : 'The event date has passed.'}`,
      'day',
      'View event day',
      D.event,
    );
  if (/milestone/.test(q))
    return response(
      `${done.length} of ${ms.length} milestones complete (${pct(done.length, ms.length)}%). ${missed.length} are overdue and ${ms.length - done.length - missed.length} are due this month or later.`,
      'msfilter',
      'Review open milestones',
      'open',
    );
  if (
    /registrations?|sign.up|goy|volunteers? confirmed|how many volunteers/.test(q) &&
    !area &&
    !owner &&
    !/tasks?|overdue|actions?/.test(q)
  )
    return response(
      `At ${full(D.reg_asof)} there were ${D.reg.msr} MSR registrations, ${D.reg.vol} confirmed volunteers and ${D.reg.goy} GOY in-person registrations. GOY online had ${D.reg.online} sign-ups.`,
      'go',
      'View registrations',
      'registration',
    );
  if (/escalat|risk|red flag/.test(q))
    return response(
      openRisks().length
        ? `${openRisks().length} open escalations. Review “${openRisks().at(-1).title}”.`
        : 'There are no open escalations.',
      'go',
      'See escalations',
      'escalations',
    );
  if (/remind|whatsapp/.test(q))
    return response(
      `${getPeople().filter((p) => !sent(p)).length} of ${getPeople().length} contacts still need a reminder today. Review each draft before sending.`,
      'go',
      'Review reminders',
      'reminders',
    );
  if (!area && !owner && /brief|daily plan|prioriti|focus|what should|where.*start|overview/.test(q)) {
    const leader = areas.map((a) => [a, late.filter((t) => t.area === a).length]).sort((a, b) => b[1] - a[1])[0];
    return response(
      `${count(dueNow.length, 'task')} due today, ${late.length} overdue and ${soon.length} due in the next seven days. ${late.length ? leader[0] + ' has the most overdue work (' + leader[1] + '). ' : ''}${active.filter((t) => !t.due).length} open tasks still need dates.`,
      'filter',
      dueNow.length ? 'Review today’s tasks' : 'Review overdue tasks',
      dueNow.length ? 'today' : 'late',
    );
  }
  if (!area && !owner && /busiest|workload|most (open|tasks)|by area/.test(q))
    return response(
      'Largest open task lists include ' +
        areas
          .map((a) => [a, areaMap.get(a).filter(openTask).length])
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([k, n]) => k + ' (' + n + ')')
          .join(', ') +
        '.',
      'go',
      'View areas',
      'areas',
    );
  const dates = [
    [/after.*event|after.*msr/, 'after'],
    [/overdue|past due|late\b|missed/, 'late'],
    [/tomorrow/, 'tomorrow'],
    [/today/, 'today'],
    [/upcoming|week|7 days|due soon/, 'soon'],
    [/undated|no (due )?date|need.*date|without.*date|missing.*date/, 'none'],
    [/unassigned|without.*owner|no owner/, 'unassigned'],
    [/complete|done/, 'done'],
  ];
  const when = dates.find(([re]) => re.test(q));
  if (when) f.when = when[1];
  if (area) f.area = area;
  if (owner) f.owner = owner;
  const datesInPlan = unique(tasks.map((t) => t.due));
  const particular = datesInPlan.find(
    (d) => q.includes(d) || contains(fmt(d)) || contains(fmt(d, { day: 'numeric', month: 'long' })),
  );
  if (particular && !area && !owner) {
    const rows = active.filter((t) => t.due === particular);
    return response(
      `${count(rows.length, 'open task')} due on ${full(particular)}.`,
      'day',
      'Review this day',
      particular,
    );
  }
  if (/blocked/.test(q)) f.status = 'Blocked';
  if (/in progress/.test(q)) f.status = 'In progress';
  if (!area && !owner) {
    const words = q
      .split(/\s+/)
      .filter(
        (w) =>
          w.length >= 3 &&
          !/^(msr|2027|the|with|what|who|where|which|when|how|show|open|due|recent|from|work|for|are|many|tasks?|list|about|tell|all|give|please|find|has|have|assigned|items?|pending|actions?|does|status|any|and|update|plan|can|you)$/.test(
            w,
          ),
      );
    const word = words.find((w) => tasks.some((t) => t.o.toLowerCase().split(/\s+/).includes(w)));
    if (word) f.q = word;
    else if (!when && !f.status)
      f.q = words.filter((w) => !/^(deadline|dates?|is|exactly|needs?|check)$/.test(w)).join(' ');
    else if (when) {
      const topic = words.filter(
        (w) =>
          !/^(due|late|dates?|without|overdue|past|today|tomorrow|unassigned|owners?|days?|need|missing|missed|event|upcoming|next|this|soon|tasks?|week|done|completed?|after|undated)$/.test(
            w,
          ),
      );
      if (topic.length && tasks.some((t) => matches(t, topic.join(' ')))) f.q = topic.join(' ');
    }
  }
  const items = filtered(f),
    scope = [f.area, f.owner, f.q, f.status].filter(Boolean).join(' · ');
  if (!items.length && f.q)
    return response(
      'I couldn’t find a match. Try an area or coordinator name, “overdue”, “due tomorrow”, “milestones” or “registrations”.',
    );
  return (
    response(
      `${whenNames[f.when]}${scope ? ' · ' + scope : ''} — ${items.length + (items.length === 1 ? ' match' : ' matches')}.`,
    ) +
    items
      .slice(0, 3)
      .map(
        (t) =>
          `<button class="kalaHit" ${act('edit', t.id)}>${esc(t.t)}<small>${esc(t.o || t.area)} · ${full(t.due)}</small></button>`,
      )
      .join('') +
    (items.length ? more('answerList', 'View matching tasks', JSON.stringify(f)) : '')
  );
}
// ---- Ask Kala: meetings and calendars, typed or spoken
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MON3 = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const NUMW = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
function readMeeting(text) {
  let q = ' ' + text.toLowerCase().replace(/[?!,]/g, ' ').replace(/\ba\.m\.?/g, 'am').replace(/\bp\.m\.?/g, 'pm').replace(/\bo'?clock\b/g, ' ').replace(/\.(?=\s|$)/g, ' ').replace(/\s+/g, ' ') + ' ';
  const talk = /\b(meeting|meet|call|review|discussion|appointment|slot)\b/, doing = /\b(fix|book|schedule|set ?up|arrange|plan|keep|block|create|put|make)\b/;
  const book = doing.test(q) && talk.test(q);
  if (!book && !(/\b(calendar|availability|available|free|busy)\b/.test(q) && !/\b(tasks?|overdue|milestones?|registrations?|volunteers?)\b/.test(q))) return null;
  const cut = (re) => { const m = q.match(re); if (m) q = q.replace(m[0], ' | '); return m; };
  let dur = 30, m;
  if ((m = cut(/ (?:for |of )?(?:an? |one )?hour and a half /)) || (m = cut(/ (?:for )?(?:1\.5|one and a half) hours? /))) dur = 90;
  else if (cut(/ (?:for )?half an? hour /)) dur = 30;
  else if ((m = cut(/ (?:for )?(\d+|one|two|an?) hours? /))) dur = /^an?$/.test(m[1]) ? 60 : 60 * (+m[1] || NUMW[m[1]] || 1);
  else if ((m = cut(/ (?:for )?(\d+|fifteen|thirty|forty five|sixty) ?(?:min|mins|minutes?) /))) dur = +m[1] || { fifteen: 15, thirty: 30, 'forty five': 45, sixty: 60 }[m[1]];
  dur = [15, 30, 45, 60, 90, 120].reduce((a, b) => (Math.abs(b - dur) < Math.abs(a - dur) ? b : a));
  let date = '';
  const mk = (d, mo) => { const y = +today.slice(0, 4), iso = (yy) => `${yy}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`; return d > 31 || d < 1 ? '' : iso(y) < today ? iso(y + 1) : iso(y); };
  const MN = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*';
  if (cut(/ (?:on )?(?:the )?day after tomorrow /)) date = add(today, 2);
  else if (cut(/ (?:on )?tomorrow /)) date = add(today, 1);
  else if (cut(/ today | tonight /)) date = today;
  else if ((m = cut(new RegExp(` (?:on )?(?:the )?(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ${MN}(?: 20\\d\\d)? `)))) date = mk(+m[1], MON3.indexOf(m[2]) + 1);
  else if ((m = cut(new RegExp(` (?:on )?${MN} (?:the )?(\\d{1,2})(?:st|nd|rd|th)?(?: 20\\d\\d)? `)))) date = mk(+m[2], MON3.indexOf(m[1]) + 1);
  else if ((m = cut(/ (?:on )?(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})? /))) date = mk(+m[1], +m[2]);
  else if ((m = cut(/ (?:on )?(?:the )?(\d{1,2})(?:st|nd|rd|th) /))) { date = today.slice(0, 8) + m[1].padStart(2, '0'); if (date < today) { const d = new Date(today.slice(0, 7) + '-15T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 1); date = d.toISOString().slice(0, 8) + m[1].padStart(2, '0'); } }
  // "next Monday" is read as the coming Monday; the day is shown on the card to confirm.
  const wd = cut(new RegExp(` (?:on )?(?:this |next |coming )?(${DAYS.join('|')}) `));
  if (wd && !date) { const now = new Date(today + 'T00:00:00Z').getUTCDay(); date = add(today, (DAYS.indexOf(wd[1]) - now + 7) % 7 || 7); }
  let time = '';
  const tm = (h, mi, ap) => { h = +h || NUMW[h] || 0; if (ap === 'pm' && h < 12) h += 12; if (ap === 'am' && h === 12) h = 0; if (!ap && h >= 1 && h <= 7) h += 12; return h > 23 ? '' : String(h).padStart(2, '0') + ':' + String(mi || 0).padStart(2, '0'); };
  const H = '(\\d{1,2}|' + Object.keys(NUMW).join('|') + ')', part = / in the (morning|afternoon|evening) | (morning|afternoon|evening) /;
  const pd = cut(part), ap0 = pd ? ((pd[1] || pd[2]) === 'morning' ? 'am' : 'pm') : '';
  if ((m = cut(new RegExp(` (?:at |by |from )?half past ${H} ?(am|pm)? `)))) time = tm(m[1], 30, m[2] || ap0);
  else if ((m = cut(new RegExp(` (?:at |by |from )?${H}[:.](\\d{2}) ?(am|pm)? `)))) time = tm(m[1], m[2], m[3] || ap0);
  else if ((m = cut(new RegExp(` (?:at |by |from )?${H} (\\d{2}) ?(am|pm) `)))) time = tm(m[1], m[2], m[3]);
  else if ((m = cut(new RegExp(` (?:at |by |from )?${H} ?(am|pm) `)))) time = tm(m[1], 0, m[2]);
  else if ((m = cut(new RegExp(` (?:at|by|from) ${H} `)))) time = tm(m[1], 0, ap0);
  let topic = '';
  if ((m = cut(/ (?:about|regarding|on the topic of|to discuss|topic is|for|on) ([^|]+)/))) topic = m[1];
  let names = [];
  if ((m = q.match(/ (?:with|of|for|is|check|between) ([^|]+)/))) names = m[1].split(/ and | with | \| |&|\+/);
  else if ((m = q.match(/ ([^|]+?)(?:'s|s'|’s)? calendar /))) names = m[1].split(/ and /);
  if (!book && topic && !names.some((n) => n.trim())) { names = topic.split(/ and /); topic = ''; }
  const junk = /\b(check|show|see|tell|me|my|a|an|the|please|can|you|could|is|are|was|calendars?|calendar's|meeting|free|busy|available|availability|slots?|time|when|what|whether|if|and|on|at|hey|ask|kala|scala|somebody|for|of|to|open|look|into|up|people|s)\b/g;
  names = names.map((n) => n.replace(/['’]s\b/g, ' ').replace(junk, ' ').replace(/[^a-z@._ -]/g, ' ').replace(/\s+/g, ' ').trim()).filter((n) => n.length > 2);
  const mine = /\bmy (calendar|diary)\b|\bam i (free|busy)\b|\bi am free\b/.test(text.toLowerCase());
  return { book, date, time, dur, topic: topic.replace(/^(a|the) /, '').trim(), names, mine };
}
const KCAL = { text: '', st: null };
const hm12 = (t) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h % 24 < 12 ? 'am' : 'pm'}`; };
const EXEC_CAL = { name: 'MSR Execution', email: 'msr.execution@sadhguru.org' }, MEYYU_CAL = { name: 'Meyyammai Ganesh', email: 'meyyammai.ganesh@sadhguru.org' };
async function kpost(path, body) {
  const r = await fetch('/api/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Could not reach Kala. Please try again.');
  return j;
}
async function kcalStart(text) {
  const p = readMeeting(text), st = { ...p, date: p.date || (p.book ? '' : today), people: [], ask: [], cal: null, err: '', done: '' };
  KCAL.text = text; KCAL.st = st;
  try {
    if (p.names.length) {
      const j = await kpost('who', { names: p.names });
      for (const f of j.found) f.people.length === 1 ? st.people.push(f.people[0]) : st.ask.push(f);
    }
    const who = await fetch('/api/status', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
    if (p.mine && who.email) st.people.push({ name: 'You', email: who.email });
    if (!p.book && !st.people.length && !st.ask.length) st.people.push(MEYYU_CAL, EXEC_CAL);
    if (p.book) for (const c of [MEYYU_CAL, EXEC_CAL]) if (!st.people.some((x) => x.email === c.email)) st.people.push(c);
    st.people = st.people.filter((x, i, l) => l.findIndex((y) => y.email === x.email) === i);
  } catch (e) { st.err = e.message; }
  await kcalCheck();
}
async function kcalCheck() {
  if (Date.now() > gpass.till) gpass = { token: '', till: 0 };
  const st = KCAL.st; st.cal = null; st.err = ''; kcalDraw();
  if (!st.date || !st.people.length) return;
  const sig = (st.sig = Math.random());
  try { const j = await kpost('calendar', { who: st.people.map((x) => x.email), date: st.date, duration: st.dur }); if (st.sig === sig) { st.cal = j; await gcalFill(st, j); } } catch (e) { if (st.sig === sig) st.err = e.message; }
  if (st.sig === sig) kcalDraw();
}
// Calendars not shared with Kala are read with the person's own Google permission, in this browser only.
let gpass = { token: '', till: 0 };
async function gcalFill(st, j) {
  const miss = j.people.filter((p) => !p.ok);
  if (!miss.length || !gpass.token || Date.now() > gpass.till) return j;
  const r = await fetch('https://www.googleapis.com/calendar/v3/freeBusy', { method: 'POST', headers: { Authorization: 'Bearer ' + gpass.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ timeMin: st.date + 'T00:00:00+05:30', timeMax: st.date + 'T23:59:59+05:30', timeZone: 'Asia/Kolkata', items: miss.map((p) => ({ id: p.email })) }) });
  if (!r.ok) { gpass = { token: '', till: 0 }; throw new Error('Google did not allow the calendar check (' + r.status + '). Please try the button again.'); }
  const C = Object.fromEntries(Object.entries((await r.json()).calendars || {}).map(([k, v]) => [k.toLowerCase(), v])), d0 = Date.parse(st.date + 'T00:00:00+05:30');
  const hm = (t) => (t <= d0 ? '00:00' : t >= d0 + 86399000 ? '24:00' : new Date(t + 198e5).toISOString().slice(11, 16)), min = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
  for (const p of miss) { const c = C[p.email.toLowerCase()]; if (c && !(c.errors || []).length) { p.ok = true; p.busy = (c.busy || []).map((x) => [hm(Date.parse(x.start)), hm(Date.parse(x.end))]); } }
  j.free = j.free.filter((t) => !miss.some((p) => p.busy.some(([a, z]) => min(t) < min(z) && min(t) + st.dur > min(a))));
  return j;
}
function gcalAllow() {
  const state = 'cal.' + [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, '0')).join('');
  const ch = new BroadcastChannel('kala-cal');
  ch.onmessage = (e) => {
    if (e.data?.state !== state) return;
    ch.close();
    if (e.data.token) { gpass = { token: e.data.token, till: Date.now() + 33e5 }; kcalCheck(); }
    else { KCAL.st.err = 'Google did not give the calendar permission.'; kcalDraw(); }
  };
  if (!window.open('/login/go?cal=' + state, 'kalacal', 'width=480,height=640')) { ch.close(); KCAL.st.err = 'The browser blocked the Google window. Please allow pop-ups for Kala.'; kcalDraw(); }
}
const clash = (st) => { if (!st.cal || !st.time) return []; const min = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5), a = min(st.time), z = a + st.dur; return st.cal.people.filter((p) => p.busy.some(([x, y]) => a < min(y) && z > min(x))).map((p) => st.people.find((q) => q.email === p.email)?.name || p.email); };
const gcalInvite = (st) => { const e = encodeURIComponent, a = st.date.replace(/-/g, '') + 'T' + st.time.replace(':', '') + '00', t = new Date(Date.parse(st.date + 'T' + st.time + ':00Z') + st.dur * 6e4).toISOString().slice(0, 19).replace(/[-:]/g, ''); return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${e('[MSR] ' + (st.topic || 'Meeting'))}&dates=${a}/${t}&ctz=Asia/Kolkata&add=${e(st.people.map((x) => x.email).join(','))}`; };
function kcalDraw() {
  const box = $('kcal'), st = KCAL.st;
  if (!box || !st) return;
  const nm = (e) => st.people.find((x) => x.email === e)?.name || e, hit = clash(st), un = st.cal ? st.cal.people.filter((p) => !p.ok) : [];
  const asks = st.ask.map((f, i) => `<p>${f.people.length ? `Which person is “${esc(f.asked)}”?` : `I could not find “${esc(f.asked)}”. Type the name or email below.`}</p><div class="row wrap">${f.people.map((x, k) => `<button type="button" class="btn small" data-kc="pick" data-i="${i}" data-k="${k}">${esc(x.name)}<small style="margin-left:6px">${esc(x.email)}</small></button>`).join('')}</div>`).join('');
  const who = `<div class="row wrap" style="margin:8px 0">${st.people.map((x, i) => `<span class="tag purple">${esc(x.name)}${st.book && [EXEC_CAL.email, MEYYU_CAL.email].includes(x.email) ? '' : ` <button type="button" data-kc="drop" data-i="${i}" aria-label="Remove ${esc(x.name)}">×</button>`}</span>`).join('')}</div>`;
  const busy = st.cal ? st.cal.people.map((p) => `<p><b>${esc(nm(p.email))}</b>: ${!p.ok ? (gpass.token ? 'I cannot see this calendar.' : 'not visible yet.') : p.busy.length ? 'busy ' + p.busy.map(([a, z]) => (a === '00:00' && z === '24:00' ? 'all day' : hm12(a) + ' to ' + hm12(z))).join(', ') : 'nothing booked.'}</p>`).join('') : st.date && st.people.length && !st.err ? '<p>Checking the calendar…</p>' : '';
  const free = st.cal && un.length < st.people.length ? (st.cal.free.length ? `<p>Free for ${un.length ? 'the calendars I can see' : 'everyone'}, 10 am to 6 pm:</p><div class="row wrap">${st.cal.free.map((t) => `<button type="button" class="btn small ${t === st.time ? 'primary' : 'soft'}" data-kc="time" data-t="${t}">${hm12(t)}</button>`).join('')}</div>` : '<p>No free time between 10 am and 6 pm that day.</p>') : '';
  const fld = (l, x) => `<label style="display:grid;gap:3px;font-size:12px">${l}${x}</label>`;
  const ready = st.topic && st.date && st.time && !st.ask.length && st.cal && !hit.length;
  box.innerHTML = st.done || `<p><b>${st.book ? 'New meeting. Please check before booking.' : 'Calendar for ' + (st.date ? full(st.date) : '')}</b></p>${asks}${who}
 <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin:8px 0">${st.book ? fld('Topic', `<input data-kf="topic" value="${esc(st.topic)}" maxlength="150" placeholder="What is it about?">`) : ''}${fld('Day', `<input type="date" data-kf="date" min="${today}" value="${esc(st.date)}">`)}${st.book ? fld('Time', `<input type="time" data-kf="time" value="${esc(st.time)}">`) : ''}${fld('Length', `<select data-kf="dur">${[15, 30, 45, 60, 90, 120].map((x) => `<option value="${x}" ${x === st.dur ? 'selected' : ''}>${x} min</option>`).join('')}</select>`)}${fld('Add a person', '<input data-kf="who" placeholder="Name or email, then Enter">')}</div>
 ${!st.date ? '<p>Which day?</p>' : ''}${busy}${un.length && !gpass.token ? '<button type="button" class="btn small" data-kc="allow" style="margin-bottom:8px">Check with my Google account</button>' : ''}${free}${hit.length ? `<p style="color:var(--red)"><b>${esc(hit.join(', '))} ${hit.length > 1 ? 'are' : 'is'} busy at ${hm12(st.time)}.</b> Please pick a free time above.</p>` : ''}${st.err ? `<p style="color:var(--red)">${esc(st.err)}</p>` : ''}
 ${st.book ? `<div class="row wrap" style="margin-top:10px"><button type="button" class="btn primary" data-kc="book" ${ready ? '' : 'disabled'}>Book in the MSR execution calendar</button>${ready ? `<a class="btn" target="_blank" rel="noopener" href="${esc(gcalInvite(st))}">Send invites from my calendar</a>` : ''}</div>${ready ? '<small>Use one of the two. Booking here blocks the time but does not email anyone. The second opens Google Calendar with everyone added.</small>' : ''}` : ''}`;
  if (st.book && !st.done && !st.topic && document.activeElement === document.body) box.querySelector('[data-kf=topic]')?.focus();
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-kc]'), st = KCAL.st;
  if (!b || !st) return;
  const k = b.dataset.kc;
  if (k === 'pick') { const f = st.ask.splice(+b.dataset.i, 1)[0]; if (!st.people.some((x) => x.email === f.people[+b.dataset.k].email)) st.people.unshift(f.people[+b.dataset.k]); return kcalCheck(); }
  if (k === 'allow') return gcalAllow();
  if (k === 'drop') { st.people.splice(+b.dataset.i, 1); return kcalCheck(); }
  if (k === 'time') { st.time = b.dataset.t; if (!st.book) { st.book = true; for (const c of [MEYYU_CAL, EXEC_CAL]) if (!st.people.some((x) => x.email === c.email)) st.people.push(c); return kcalCheck(); } return kcalDraw(); }
  if (k === 'book') {
    b.disabled = true; b.textContent = 'Booking…';
    try {
      await kpost('book', { name: db.name || 'MSR team', area: 'MSR', topic: st.topic, why: 'Asked through Ask Kala', date: st.date, time: st.time, duration: st.dur, mode: 'Either', with: st.people.map((x) => x.email), attendees: st.people.map((x) => x.name).join(', ') });
      st.done = `<p><b>Booked: ${esc(st.topic)}</b></p><p>${full(st.date)}, ${hm12(st.time)}, ${st.dur} min. It is in the MSR execution calendar. No invites were sent.</p>`;
    } catch (x) { st.err = x.message; }
    kcalDraw();
  }
});
document.addEventListener('change', async (e) => {
  const k = e.target.dataset?.kf, st = KCAL.st, v = e.target.value?.trim();
  if (!k || !st) return;
  if (k === 'who') {
    if (!v) return;
    try { const j = await kpost('who', { names: [v] }), f = j.found[0]; st.ask = st.ask.filter((x) => x.people.length); f.people.length === 1 ? st.people.some((x) => x.email === f.people[0].email) || st.people.unshift(f.people[0]) : st.ask.push(f); } catch (x) { st.err = x.message; return kcalDraw(); }
    return kcalCheck();
  }
  st[k] = k === 'dur' ? +v : v;
  return k === 'date' || k === 'dur' ? kcalCheck() : kcalDraw();
});
// Voice: the browser turns speech into text; Kala keeps only the text.
const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
function listen() {
  const inp = document.querySelector('#kala input[name=ask]'), b = $('kmic'), say = $('kmicSay');
  if (rec) return rec.stop();
  rec = new Speech();
  rec.lang = 'en-IN'; rec.interimResults = true; rec.maxAlternatives = 1;
  let text = '', bad = '';
  rec.onresult = (e) => { text = [...e.results].map((r) => r[0].transcript).join(' '); inp.value = text.slice(0, 200); };
  rec.onerror = (e) => { bad = { 'not-allowed': 'Please allow the microphone for Kala in your browser, then tap the mic again.', 'service-not-allowed': 'Voice is not allowed in this browser. Please use Chrome.', 'no-speech': 'I did not hear anything. Tap the mic and speak.', network: 'Voice needs the internet. Please try again.' }[e.error] || 'Voice did not work. Please try again or type.'; };
  rec.onend = () => { rec = null; b.classList.remove('primary'); say.textContent = bad; if (!bad && text.trim() && $('kala')) ask(text); };
  b.classList.add('primary'); say.textContent = 'Listening… speak now. Tap the mic again to stop.';
  try { rec.start(); } catch { rec = null; say.textContent = 'Voice did not start. Please try again.'; }
}
document.addEventListener('click', (e) => { if (e.target.closest('#kmic')) listen(); });
function ask(q) {
  if (q?.trim()) S.chat.push(q.trim().slice(0, 200));
  pop(
    'Ask Kala',
    `<div id="chat"><div class="intro"><span class="tile purple">${ic('Sparkles', 21)}</span><div><h3>How can I help with MSR?</h3><small>Ask about deadlines, owners and areas, check a calendar, or fix a meeting.</small></div></div>
 ${S.chat
   .slice(-6)
   .map((v, i, l) => `<div class="userQ">${esc(v)}</div><div class="reply" ${calAsk(v) && i === l.length - 1 ? 'id="kcal" style="max-width:100%"' : ''}>${calAsk(v) ? (i === l.length - 1 ? '<p>One moment…</p>' : '<p>Calendar question, see the latest answer below.</p>') : kalaReply(v)}</div>`)
   .join('')}
 <div class="row wrap">${[...(server ? ['Check Meyyu Akka’s calendar tomorrow', 'Fix a meeting tomorrow'] : []), 'Daily brief', 'Tasks without dates', 'What’s overdue?', 'Milestone status', 'Area workload'].map((p) => btn('ask', p, '', p, 'btn small soft')).join('')}</div></div>
 <small id="kmicSay" role="status" style="display:block;padding:0 20px 6px;min-height:1.4em"></small><form id="kala" class="dialogfoot">${Speech && server ? `<button type="button" id="kmic" class="btn" aria-label="Speak to Kala" title="Speak">${ic('Mic')}</button>` : ''} <input name="ask" placeholder="Ask, or say: fix a meeting on Monday at 3" aria-label="Ask Kala" required maxlength="200" autofocus><button class="btn primary" aria-label="Ask">${ic('ArrowUp')}</button></form>`,
    'kala',
    'Uses the current planner data and, for meetings, free and busy times only',
  );
  $('chat').scrollTop = $('chat').scrollHeight;
  const end = S.chat[S.chat.length - 1];
  if (end && calAsk(end)) (q?.trim() || KCAL.text !== end ? kcalStart(end) : Promise.resolve(kcalDraw())).then(() => { const c = $('chat'); if (c) c.scrollTop = c.scrollHeight; });
}
const calAsk = (v) => server && !!readMeeting(v);
function profile() {
  form(
    'Workspace profile',
    'profileform',
    field('name', 'Coordinator name', db.name, 'text', 'maxlength="60" placeholder="MSR Team"') +
      choose('area', 'Default area', [['', 'All areas'], ...areas], db.area),
    'Save profile',
    'Used for new tasks and coordinator forms on this device.',
  );
}
function settings() {
  return (
    heading('Workspace settings', 'MSR 2027 · All dates follow India Standard Time.') +
    `<div class="grid2"><div class="column">
 <section class="panel pad"><h2>Planner data</h2><p class="help">Source snapshot from ${full(D.asof)}. ${server ? 'Task and milestone changes are saved in the Execution Sheet. Sent marks and your profile stay in this browser.' : 'Task edits, milestones, requests and sent marks are saved in this browser.'} Back up your changes before switching devices or clearing storage. Phone numbers stay out of backups.</p>
 <div class="row wrap">${btn('backup', 'Back up planner', 'Download', '', 'btn primary')}${btn('restore', 'Restore backup', 'Upload')}</div></section>
 <section class="panel pad"><h2>Coordinator profile</h2><p class="help">${esc(db.name || 'MSR Team')} · ${esc(db.area || 'All areas')}</p>${btn('profile', 'Edit profile', 'Pencil')}${viaGoogle ? ' <a class="btn" href="/logout">Sign out</a>' : ''}</section>
 <section class="panel pad"><h2>${server ? 'Not saved yet' : 'Coordinator submissions'}</h2>${notice()}${btn('queue', (server ? 'Not saved (' : 'Review updates (') + Object.keys(db.queue).length + ')', 'Inbox')}</section>
 </div><div class="column">
 ${
   preview
     ? `<section class="panel pad"><h2>Download Kala Bot</h2><p class="help">Use the standalone HTML offline or deploy the site package. Both include the source snapshot without phone numbers. Transfer your changes separately with a backup.</p>
 <div class="row wrap"><a class="btn primary" download href="/download/Kala-Bot-MSR-2027.html">${ic('Download')} Offline HTML</a><a class="btn" download href="/download/Kala-Bot-MSR-2027.zip">${ic('Download')} Site ZIP</a></div></section>`
     : ''
 }
 <section class="panel pad"><h2>Daily reminders</h2><p class="help">Recipients come from the original reminder groups. Load MSR2027_Daily_Reminders.html in this browser tab to match private numbers. Only open tasks are included. If ownership changes, use the task’s own reminder action for the new owner.</p>${btn('go', 'Open reminders', 'MessageCircle', 'reminders')}</section>
 <section class="panel pad"><h2>Using Kala</h2><p class="help">Press Ctrl or ⌘ + K to search. Ask Kala uses local rules to look up deadlines, areas, owners and progress. Service credentials are only needed for submitting coordinator forms.</p>${btn('ask', 'Ask Kala', 'Sparkles')}</section>
 </div></div>`
  );
}
function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type })),
    a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function csv(rows, name) {
  const cell = (x) => {
    const s = String(x ?? '');
    return '"' + (/^[\s]*[=+\-@]/.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"';
  };
  download(
    'MSR-2027-' + name + '-' + today + '.csv',
    '\ufeff' + rows.map((arr) => arr.map(cell).join(',')).join('\r\n'),
    'text/csv',
  );
}
let restoreData = null;
async function restore(f) {
  if (!f) return;
  try {
    if (f.size > 6000000) throw Error();
    const { version, data: d } = JSON.parse(await f.text());
    const obj = (o) => o && typeof o === 'object' && !Array.isArray(o);
    if (
      version !== key ||
      !obj(d) ||
      !Array.isArray(d.added) ||
      !Array.isArray(d.requests) ||
      !['name', 'area', 'read'].every((k) => typeof d[k] === 'string') ||
      !['edits', 'sent', 'queue', 'resolved', 'milestones'].every((k) => obj(d[k]))
    )
      throw Error();
    const strings = (x) =>
      obj(x) &&
      Object.entries(x).every(
        ([k, v]) => typeof v === 'string' || (['submitted', 'reassigned'].includes(k) && typeof v === 'boolean'),
      );
    const validDate = (s) => s === '' || (/^\d{4}-\d\d-\d\d$/.test(s) && iso(parse(s)) === s);
    const validTask = (t) =>
      strings(t) && t.a && t.t && statusList.includes(t.s) && validDate(t.due) && validDate(t.start);
    if (
      !d.added.every((t) => validTask(t) && /^new-[a-z0-9]+$/.test(t.id)) ||
      !Object.values(d.edits).every(strings) ||
      !Object.values(d.queue).every(strings) ||
      !d.requests.every(
        (r) =>
          strings(r) &&
          /^[a-z0-9]+$/.test(r.id) &&
          ['meeting', 'escalate'].includes(r.type) &&
          r.name &&
          r.area &&
          (r.type === 'meeting'
            ? r.topic && r.why && validDate(r.date1) && validDate(r.date2)
            : r.title && r.details && validDate(r.needed_by)),
      )
    )
      throw Error();
    for (const x of baseTasks(D).concat(d.added)) {
      const v = d.edits[x.id] || {};
      if (
        Object.keys(v).some((k) => !['t', 'a', 'o', 's', 'due', 'start', 'notes', 'reassigned'].includes(k)) ||
        !validTask({ ...x, ...v })
      )
        throw Error();
    }
    restoreData = d;
    pop(
      'Restore this backup?',
      `<p class="pad">This replaces edits, new tasks, reminders and requests in this browser. The original snapshot stays intact.</p><div class="dialogfoot">${btn('close', 'Cancel')}${btn('doRestore', 'Restore backup', 'Upload', '', 'btn primary')}</div>`,
      'narrow',
    );
  } catch {
    toast('Choose a valid Kala Bot MSR 2027 JSON backup.');
  }
}

// UI events
const actions = {
  go: (v) => {
    if (v === 'tasks') S.f = blank();
    if (v === 'escalations') S.risk = 'open';
    if (v === 'areas') S.areaQ = '';
    if (v === 'milestones') S.ms = 'open';
    go(v);
  },
  closeNav,
  close,
  search,
  ask,
  profile,
  queue,
  copy: copyText,
  alerts: notifications,
  theme: () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'),
  menu: () => document.body.classList.toggle(innerWidth <= 980 ? 'showNav' : 'collapsed'),
  focus: (v) => {
    S.focus = v;
    $('focus').innerHTML = focusView();
  },
  filter: (v) => list({ when: v }),
  goTasks: () => list(),
  area: (v) => list({ area: v, when: 'all' }),
  timeline,
  add: () => editor('', '', page === 'tasks' ? S.f.area : ''),
  addDay: (d) => editor('', d),
  edit: (v) => editor(v),
  addArea: (a) => {
    close();
    editor('', '', a);
  },
  taskMenu,
  tick: (id) => {
    close();
    const t = byId.get(id);
    change(id, { s: openTask(t) ? 'Done' : 'Not started' }, openTask(t) ? 'Task completed' : 'Task reopened');
  },
  undo: () => {
    const fn = undoFn;
    undoFn = null;
    fn?.();
  },
  del: (id) =>
    pop(
      'Delete task?',
      `<p class="pad">${esc(byId.get(id).t)}</p><div class="dialogfoot">${btn('edit', 'Cancel', '', id)}${btn('delete', 'Delete task', 'Trash2', id, 'btn danger')}</div>`,
      'narrow',
    ),
  delete: removeTask,
  pagenum: (v) => {
    S.f.page += Number(v);
    const r = $('results');
    r.innerHTML = results();
    lockScroll = Date.now() + 400;
    const top = r.getBoundingClientRect().top;
    if (top < 90 || top > innerHeight - 120) window.scrollTo(0, top + scrollY - 90);
  },
  resetFilters: () => { S.filters = false; list({ source: S.f.source }); },
  reqset: (v) => {
    const [k, kind, val] = v.split('|'),
      [g, n] = k.split('~');
    db.req[k] = { ...db.req[k], [kind]: val };
    persist();
    syncPost('reqstatus', { changes: [{ area: n, group: g, kind: kind === 'bud' ? 'Budget' : 'Requirement', status: val === 'in' ? 'Done' : 'Pending' }] });
    toast(`${n}: ${kind === 'bud' ? 'budget' : 'requirement'} marked ${val === 'in' ? 'done' : 'pending'}`);
    const y = scrollY;
    render();
    scrollTo(0, y);
  },
  reqfilter: (k) => {
    S.reqF = k;
    go('requirements');
  },
  msfilter: (k) => {
    S.ms = k;
    go('milestones');
  },
  mstoggle: (id) => {
    const m = ms.find((m) => m.id === id);
    const to = !m.done;
    if (offline) return toast('Not saved. Kala is not connected to the sheet. Please reload the page.');
    db.milestones[id] = to;
    if (server) {
      save(to ? 'Milestone complete' : 'Milestone reopened', () => actions.mstoggle(id));
      fetch('/api/milestone', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: db.name || 'MSR team', t: m.t, m: m.m, y: m.y || '', done: to }) })
        .then(async (r) => {
          const j = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(j.error || 'error ' + r.status);
          await loadExec(true, () => delete db.milestones[id]);
        })
        .catch((e) => {
          delete db.milestones[id];
          toast('Milestone not saved to the sheet: ' + (e.message || 'no connection'));
        })
        .finally(() => { persist(); quietRender(); });
      return;
    }
    save(m.done ? 'Milestone reopened' : 'Milestone complete', () => {
      db.milestones[id] = m.done;
      save('Change undone');
    });
  },
  day: (d) => {
    S.day = d;
    if (page === 'calendar') {
      close();
      render();
    } else go('calendar');
  },
  month: (v) => {
    const d = parse(S.day.slice(0, 7) + '-01');
    d.setUTCMonth(d.getUTCMonth() + Number(v));
    S.day = iso(d);
    render();
  },
  riskMode: (v) => {
    S.risk = v;
    render();
  },
  risk: (id) => requestDetails(risks.find((e) => e.id === id)),
  request: (id) => requestDetails(db.requests.find((e) => e.id === id)),
  escalate: (id) => requestForm('escalate', id),
  reconnect: () => location.reload(),
  navMore: () => { S.navMore = !S.navMore; side(); },
  tasktab: (k) => { S.f = { ...S.f, source: k, page: 0 }; render(); },
  moreFilters: () => { S.filters = !S.filters; render(); },
  sendQueue: () => { const ids = Object.keys(db.queue); ids.forEach(pushTask); toast('Saving ' + count(ids.length, 'change') + ' to the sheet'); pushing.then(() => { const left = Object.keys(db.queue).length; toast(left ? count(left, 'change') + ' could not be saved. Open "See them" to check.' : 'All saved to the sheet'); render(); }); render(); },
  permEdit: (id) => permForm(id),
  meeting: (id) => requestForm('meeting', id),
  resolve: (id) => {
    db.resolved[id] = !db.resolved[id];
    const e = risks.find((x) => x.id === id);
    if (e) syncPost('escstatus', { changes: [{ id, area: e.area, title: e.title, status: db.resolved[id] ? 'Resolved' : 'Open' }] });
    close();
    save(db.resolved[id] ? 'Escalation marked resolved' : 'Escalation reopened');
  },
  submitReq: submitServer,
  submitQueue: submitServer,
  omit: (id) => {
    delete db.queue[id];
    if (server) dropLocal(id);
    save();
    queue();
  },
  person: (v) => {
    S.person = v;
    refreshPeople();
    if (innerWidth <= 700) $('draft').scrollIntoView({ block: 'start' });
  },
  sent: (id) => {
    if (db.sent[id] === today) delete db.sent[id];
    else db.sent[id] = today;
    const mark = db.sent[id];
    save(mark ? 'Marked sent for today' : 'Sent mark removed', () => {
      if (mark) delete db.sent[id];
      else db.sent[id] = today;
      save('Change undone');
    });
  },
  next: () => {
    S.remF = 'pending';
    S.remQ = '';
    S.person = getPeople().find((p) => !sent(p))?.id || '';
    render();
    if (S.person) {
      $('message').focus();
      $('draft').scrollIntoView({ block: 'nearest' });
    } else toast('All active contacts are marked sent');
  },
  taskRemind: singleReminder,
  singleSend: () => wa($('phone').value.replace(/[+\s()-]/g, ''), $('single').value),
  whatsapp: (id) => {
    if (!contacts[id]) {
      pop(
        'Choose a recipient',
        `<div class="pad column"><p>Load the original Daily Reminders HTML to match the number for ${esc(directory[id].name)}, or choose the recipient yourself in WhatsApp.</p>${btn('contacts', 'Load contacts', 'Upload', '', 'btn primary')}${btn('waChoose', 'Choose in WhatsApp', 'ExternalLink')}</div>`,
        'narrow',
      );
      return;
    }
    wa(contacts[id], $('message').value);
  },
  waChoose: () => {
    close();
    wa('', $('message').value);
  },
  contacts: () => {
    close();
    $('contacts').click();
  },
  forget: () => {
    contacts = {};
    try {
      sessionStorage.removeItem(phoneKey);
    } catch {}
    render();
    toast('Contact numbers cleared');
  },
  hits: (q) => list({ q, when: 'all' }),
  answerList: (v) => list(JSON.parse(v)),
  csv: () =>
    csv(
      [
        ['Task', 'Area', 'Owner', 'Status', 'Start', 'Due', 'Source', 'Notes'],
        ...filtered().map((t) => [t.t, t.a, t.o, t.s, t.start, t.due, t.source, t.notes]),
      ],
      'tasks',
    ),
  exportUpdates: () =>
    csv(
      [
        ['Coordinator', 'Area', 'Task', 'Status', 'Start', 'Due'],
        ...Object.values(db.queue).map((t) => [$('updateName').value, t.area, t.task, t.status, t.start, t.end]),
      ],
      'updates',
    ),
  backup: () =>
    download(
      'Kala-MSR-2027-' + today + '.json',
      JSON.stringify({ version: key, data: db }, null, 2),
      'application/json',
    ),
  restore: () => $('restore').click(),
  doRestore: () => {
    db = restoreData;
    restoreData = null;
    S.drafts = {};
    close();
    save('Backup restored');
  },
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (b && !b.disabled) actions[b.dataset.act]?.(b.dataset.v || '', b);
  if (e.target === modal) {
    const r = modal.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close();
  }
});
document.addEventListener('input', (e) => {
  const { value: v, id, name } = e.target;
  if (id === 'query') $('hits').innerHTML = hits(v);
  if (id === 'tq') {
    S.f.q = v;
    S.f.page = 0;
    $('results').innerHTML = results();
  }
  if (id === 'reqQ') {
    S.reqQ = v;
    $('reqRows').innerHTML = reqRows();
  }
  if (id === 'areaQ') {
    S.areaQ = v;
    $('areaCards').innerHTML = areaCards();
  }
  if (name === 'due') $('dateWarning').hidden = v <= D.event;
  if (id === 'remQ') {
    S.remQ = v;
    refreshPeople();
  }
  if (id === 'message') S.drafts[S.person] = v;
});
document.addEventListener('change', (e) => {
  const { dataset: d, value: v, id, files } = e.target;
  if (d.inl) {
    const t = byId.get(d.id) || db.added.find((x) => x.id === d.id);
    if (!t) return;
    if (server && !v && ['start', 'due'].includes(d.inl) && t[d.inl]) {
      toast('A date can be changed but not removed');
      render();
      return;
    }
    const nv = { start: t.start, due: t.due, [d.inl]: v };
    if (nv.start && nv.due && nv.start > nv.due) {
      toast('Start date must be on or before the end date');
      render();
      return;
    }
    const y = scrollY;
    change(d.id, { [d.inl]: v }, d.inl === 'a' ? 'Area changed' : 'Updated');
    render();
    scrollTo(0, y);
    return;
  }
  if (d.filter) {
    S.f[d.filter] = v;
    S.f.page = 0;
    if (d.filter === 'status' && v === 'Done') S.f.when = 'done';
    if (d.filter === 'status' && v && v !== 'Done' && S.f.when === 'done') S.f.when = 'open';
    if (d.filter === 'when' && v !== 'all' && (v === 'done') !== (S.f.status === 'Done')) S.f.status = '';
    render();
  }
  if (id === 'span') {
    S.timeline = v;
    timeline(d.area);
  }
  if (id === 'remF') {
    S.remF = v;
    refreshPeople();
  }
  if (id === 'contacts' || id === 'restore') {
    (id === 'contacts' ? loadPeople : restore)(files[0]);
    e.target.value = '';
  }
});
document.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target;
  const v = Object.fromEntries([...new FormData(f)].map(([k, x]) => [k, x.trim()]));
  if (f.getAttribute('id') === 'taskform') {
    if (v.id && v.o !== byId.get(v.id).o) v.reassigned = initial.find((t) => t.id === v.id)?.o !== v.o;
    const error = taskSubmit(v);
    if (error) $('formError').textContent = error;
  }
  if (f.getAttribute('id') === 'profileform') {
    db.name = v.name;
    db.area = v.area;
    close();
    save('Profile saved');
  }
  if (f.getAttribute('id') === 'permform') permSave(v);
  if (f.getAttribute('id') === 'kala') ask(v.ask);
  if (f.getAttribute('id') === 'requestform') {
    if (!v.name || !v.area || !(v.type === 'meeting' ? v.topic && v.why : v.title && v.details))
      return ($('formError').textContent = 'Fill in the required fields.');
    const req = { id: uid(), ...v, submitted: false };
    db.name = v.name;
    db.requests.push(req);
    S.risk = 'open';
    close();
    if (server) {
      (async () => {
        let err = '';
        try {
          const r = await fetch('/api/' + v.type, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req) }), j = await r.json().catch(() => ({}));
          if (!r.ok || !j.saved) err = j.error || 'error ' + r.status;
        } catch (e) { err = 'no connection'; }
        if (err) return toast('Not sent: ' + err + '. Open it and press Submit to try again.');
        req.submitted = true;
        close();
        await loadExec(true);
        save(requestNames[v.type] + ' sent to the MSR team');
      })();
    }
    save(server ? '' : requestNames[v.type] + ' saved locally');
    go(v.type === 'meeting' ? 'meetings' : 'escalations');
    if (!server) requestDetails(v.type === 'meeting' ? req : risks.find((x) => x.id === req.id));
  }
});
window.addEventListener('storage', (e) => {
  if (e.key !== key || !e.newValue) return;
  try {
    const next = JSON.parse(e.newValue);
    db = { ...newState(), ...next };
    S.drafts = {};
    compute();
    render();
    if (modal.open) toast('Another tab changed this plan. Recheck any open edits.');
  } catch {}
});
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (!modal.open) search();
  }
  if (e.key === 'Escape') closeNav();
});
window.addEventListener('hashchange', () => {
  if (ready && location.hash !== '#main') go(location.hash.slice(1));
});
function checkDate() {
  if (today !== td() && !modal.open) {
    if (S.day === today) S.day = td();
    today = td();
    db.read = '';
    S.drafts = {};
    compute();
    render();
  }
}
async function start() {
  if (!isFile) {
    const read = async (url, ms = 5000) => {
      try {
        const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(ms) });
        if (r.ok) return await r.json();
      } catch {
        return null;
      }
    };
    // One slow reply here used to switch the whole page to "saved in this browser only" without anyone noticing.
    // Now it tries again, and if the sheet still cannot be reached the page says so and does not accept changes.
    const readStatus = async () => {
      for (let i = 0; i < 4; i++) {
        try {
          const r = await fetch('/api/status', { cache: 'no-store', signal: AbortSignal.timeout(12000) });
          if (r.status === 404) return {};
          if (r.status === 401) return location.assign('/login?to=' + encodeURIComponent(location.pathname)), {};
          if (r.ok) return await r.json();
        } catch { /* try again */ }
        await new Promise((d) => setTimeout(d, 800 * (i + 1)));
      }
      return null;
    };
    const [data, status] = await Promise.all([read('data.json', 15000), readStatus()]);
    if (!status) {
      offline = true;
      setInterval(async () => { if (!document.hidden && (await read('/api/status', 10000))?.configured) location.reload(); }, 15000);
    }
    if (data?.area && data?.tracker && data?.milestones && data?.event) D = data;
    else toast('Data file unavailable. Showing the bundled snapshot.');
    const loadLive = async () => {
      const live = await read('/api/live', 15000);
      if (live?.configured && live.reg?.msr) {
        try {
          D.reg = { ...D.reg, ...Object.fromEntries(Object.entries(live.reg).filter(([, v]) => v != null)) };
          D.cnt = { MSR: live.cnt.MSR, GOY: live.cnt.GOY };
          D.cap = live.cap;
          D.online = { ...D.online, series: live.online.series, proj: live.online.proj };
          D.trend = { ...D.trend, cmp_msr: live.cmp_msr, cmp_goy: live.cmp_goy, msr: live.trend_msr || D.trend.msr, msr_days: live.days, goy_days: live.days };
          D.regx = { ...D.regx, cap: live.regx.cap, cap_total: live.regx.cap_total, io: live.regx.io, vol: { ...D.regx.vol, prev: D.regx.vol.n === live.regx.volN ? D.regx.vol.prev : D.regx.vol.n, prev_asof: D.regx.vol.n === live.regx.volN ? D.regx.vol.prev_asof : D.reg_asof, n: live.regx.volN ?? D.regx.vol.n } };
          if (live.asof) D.reg_asof = D.msr_asof = live.asof;
          if (live.cmpr?.length) D.cmpr = live.cmpr;
          D.live = true;
          return true;
        } catch {
          /* keep the bundled snapshot */
        }
      }
      return false;
    };
    await loadLive();
    // Registrations refresh while the page stays open, and when someone comes back to the tab.
    let liveAt = Date.now(), liveBusy = false;
    const refreshLive = async (gap) => {
      if (!ready || document.hidden || liveBusy || Date.now() - liveAt < gap) return;
      liveBusy = true;
      try {
        if (!(await loadLive())) return;
        liveAt = Date.now();
        compute();
        if (!modal.open && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) render();
      } finally {
        liveBusy = false;
      }
    };
    setInterval(() => refreshLive(290000), 60000);
    document.addEventListener('visibilitychange', () => refreshLive(60000));
    window.addEventListener('focus', () => refreshLive(60000));
    window.addEventListener('pageshow', () => refreshLive(60000));
    server = status?.configured === true;
    if (server) loadPerms();
    if (server) {
      viaGoogle = status?.google === true;
      if (!(await loadExec(false)) && !D.execLive) toast('The Execution Sheet could not be read. Showing an older copy.');
      let execAt = Date.now(), execBusy = false;
      const poll = async (gap) => {
        if (!ready || document.hidden || execBusy || pushN || Date.now() - execAt < gap) return;
        execBusy = true;
        try {
          const ch = await loadExec(false);
          execAt = Date.now();
          if (ch) quietRender();
        } finally { execBusy = false; }
      };
      setInterval(() => poll(55000), 20000);
      document.addEventListener('visibilitychange', () => poll(15000));
      window.addEventListener('focus', () => poll(15000));
    }
    preview = status?.preview === true;
    // A tab left open for days must not go on running an old version of Kala: it reloads by itself when nobody is typing.
    if (status?.v) {
      let at = Date.now();
      const fresh = async (gap) => {
        if (document.hidden || Date.now() - at < gap) return;
        at = Date.now();
        const v = (await read('/api/status', 12000))?.v;
        if (v && v !== status.v) newVersion = true;
        if (newVersion && !modal.open && !typing() && !pushN) location.reload();
        else if (newVersion) quietRender();
      };
      setInterval(() => fresh(240000), 60000);
      window.addEventListener('focus', () => fresh(30000));
      document.addEventListener('visibilitychange', () => fresh(30000));
    }
  }
  compute();
  ready = true;
  go(location.hash.slice(1) || 'overview');
  setInterval(checkDate, 60000);
  window.addEventListener('focus', checkDate);
}
start().catch((e) => {
  $('main').innerHTML = empty('The planner could not open', 'Check the data snapshot and reload.');
  console.error(e);
});
