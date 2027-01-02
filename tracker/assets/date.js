// Date boxes read "22 Dec 2026" on every computer, whatever its own date setting. A tap anywhere in the box opens the calendar.
// iPhones already show dates this way, and Firefox cannot be restyled, so both keep their own box.
(() => {
  const S = CSS.supports('selector(::-webkit-datetime-edit)') && !CSS.supports('-webkit-touch-callout', 'none');
  const txt = (v) => { const d = v && new Date(v + 'T00:00:00'); return d && !isNaN(d) ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Pick a date'; };
  const all = (root) => root.querySelectorAll?.('input[type=date]').forEach(set);
  const set = (i) => { const t = txt(i.value); if (i.dataset.d !== t) i.dataset.d = t; i.toggleAttribute('data-empty', !i.value); };
  if (S) {
    const c = document.createElement('style');
    c.textContent = `input[type=date][data-d]{position:relative;cursor:pointer;min-width:118px}
input[type=date][data-d]::before{content:attr(data-d);position:absolute;inset:0 26px 0 10px;display:flex;align-items:center;white-space:nowrap;overflow:hidden;pointer-events:none}
input[type=date][data-empty]::before{opacity:.6}
input[type=date][data-d]::-webkit-datetime-edit{opacity:0}
input[type=date][data-d]::-webkit-calendar-picker-indicator{position:absolute;right:8px;margin:0;cursor:pointer}`;
    document.head.append(c);
    new MutationObserver((l) => l.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType === 1) { if (n.matches('input[type=date]')) set(n); all(n); } }))).observe(document.documentElement, { childList: true, subtree: true });
    for (const e of ['input', 'change']) document.addEventListener(e, (x) => x.target.matches?.('input[type=date]') && set(x.target), true);
    document.addEventListener('focusin', () => all(document));
    document.addEventListener('click', (e) => { const i = e.target; if (i.matches?.('input[type=date]') && !i.disabled) try { i.showPicker(); } catch {} });
    all(document);
  }
})();
