/* Draws what logic.js says. Text from the two files is only ever set as text. */
(function () {
'use strict';
const L = globalThis.StatusLogic;
const BASE = 'https://raw.githubusercontent.com/Veridical-dev/status/';
const STATUS_URL = `${BASE}data/status.json`;
const NOTES_URL = `${BASE}main/notes.txt`;
const ICONS = {
  ok: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'm8 12.5 2.7 2.7L16 9.8' }]],
  slow: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M12 7v5l3.5 2' }]],
  out: [['path', { d: 'M12 4 2.8 20h18.4z' }], ['path', { d: 'M12 10v4.5M12 17.3v.1' }]],
  plan: [['rect', { x: 4, y: 5, width: 16, height: 15, rx: 2 }], ['path', { d: 'M4 10h16M9 3v4M15 3v4' }]],
  unk: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M9.6 9.4a2.5 2.5 0 1 1 3.6 2.3c-.8.4-1.2 1-1.2 1.9M12 16.8v.1' }]],
};
const CLASS = { working: 'ok', slow: 'slow', not_working: 'out', planned: 'plan', unknown: 'unk' };
const $ = (id) => document.getElementById(id);
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function icon(kind) {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('class', `ic ${kind}`);
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  for (const [tag, attrs] of ICONS[kind]) {
    const c = document.createElementNS(ns, tag);
    for (const k of Object.keys(attrs)) c.setAttribute(k, attrs[k]);
    s.appendChild(c);
  }
  return s;
}

let data = null, notes = [], tried = false, said = '', drawn = '';
const narrow = matchMedia('(max-width: 600px)');
const tip = $('tip');
let tipBar = null;

function showTip(bar) {
  tipBar = bar;
  tip.textContent = bar.getAttribute('aria-label');
  tip.hidden = false;
  const r = bar.getBoundingClientRect();
  const w = tip.offsetWidth, h = tip.offsetHeight;
  const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, document.documentElement.clientWidth - w - 8));
  const top = r.top - h - 8 >= 0 ? r.top - h - 8 : r.bottom + 8;
  tip.style.left = `${left + scrollX}px`;
  tip.style.top = `${top + scrollY}px`;
}
function hideTip() { tip.hidden = true; tipBar = null; }
function choose(row, bar) {
  for (const b of row.children) b.tabIndex = -1;
  bar.tabIndex = 0;
}
function barRow(r) {
  const row = el('div', 'bars');
  row.dataset.part = r.id;
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', `History of ${r.name}. Arrow keys move between bars.`);
  r.bars.bars.forEach((b, i) => {
    const bar = el('i', CLASS[b.state]);
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', L.barLabel(b, r.bars.step));
    bar.dataset.from = b.from;
    bar.tabIndex = i === r.bars.bars.length - 1 ? 0 : -1;
    row.appendChild(bar);
  });
  /* bars are thin, so a pointer anywhere on the row takes the bar under it */
  const under = (x) => {
    let best = null, dist = Infinity;
    for (const b of row.children) {
      const q = b.getBoundingClientRect();
      const d = Math.abs(q.left + q.width / 2 - x);
      if (d < dist) { dist = d; best = b; }
    }
    return best;
  };
  row.addEventListener('pointermove', (e) => showTip(under(e.clientX)));
  row.addEventListener('pointerdown', (e) => { const b = under(e.clientX); choose(row, b); showTip(b); });
  row.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hideTip(); });
  row.addEventListener('focusin', (e) => showTip(e.target));
  row.addEventListener('focusout', hideTip);
  row.addEventListener('keydown', (e) => {
    const list = [...row.children];
    const i = list.indexOf(document.activeElement);
    if (i < 0) return;
    const to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: list.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = list[Math.max(0, Math.min(list.length - 1, to))];
    choose(row, next);
    next.focus();
  });
  return row;
}
function status(state) {
  const s = el('span', `st ${CLASS[state]}`);
  s.append(icon(CLASS[state]), L.WORD[state]);
  return s;
}
function noteCard(c) {
  const a = el('article', 'card note');
  a.appendChild(el('h2', '', c.title));
  if (c.when) a.appendChild(el('p', 'quiet', c.when));
  for (const u of c.updates) {
    const d = el('div', 'up');
    d.append(el('time', '', u.time), el('p', '', u.text));
    a.appendChild(d);
  }
  return a;
}
function draw() {
  if (!tried) return;
  const v = L.view(data, notes, Date.now(), narrow.matches ? 45 : 90);
  /* nothing new: leave the page alone, so a reader's place, selection and open label stay */
  const next = JSON.stringify([v, narrow.matches]);
  if (next === drawn) return;
  drawn = next;
  const focused = document.activeElement && document.activeElement.parentNode && document.activeElement.parentNode.dataset
    ? { part: document.activeElement.parentNode.dataset.part, from: Number(document.activeElement.dataset.from) } : null;
  hideTip();
  document.body.classList.toggle('stale', v.fresh !== 'fresh');

  const out = [];
  const banner = el('div', `banner tint-${v.banner.kind}`);
  const words = el('div');
  words.append(el('h1', '', v.banner.title), el('p', '', v.banner.sub));
  banner.append(icon(v.banner.kind), words);
  out.push(banner);
  for (const c of v.cards) out.push(noteCard(c));
  if (v.notesFailed) out.push(el('p', 'quiet', 'We could not load our notes.'));

  const card = el('div', 'card');
  for (const r of v.rows) {
    const day = el('section', 'day');
    const head = el('div', 'head');
    head.append(el('h3', '', r.name), status(r.state));
    day.appendChild(head);
    if (r.bars && r.bars.bars.length) {
      day.append(barRow(r), el('p', 'cap', L.barsCaption(r.bars)));
    } else {
      day.appendChild(el('p', 'cap', data ? 'Not measured yet. Bars start with the first check.' : 'No history loaded.'));
    }
    card.appendChild(day);
  }
  out.push(card);
  const key = el('div', 'key');
  for (const [cls, word] of [['ok', 'Working'], ['slow', 'Slow'], ['out', 'Not working'], ['unk', 'Not known']]) {
    const s = el('span');
    s.append(el('i', cls), word);
    key.appendChild(s);
  }
  out.push(key);
  if (v.earlier.length) {
    const past = el('div', 'past');
    past.appendChild(el('h2', '', 'Earlier notes'));
    for (const line of v.earlier) past.appendChild(el('p', 'quiet', line));
    out.push(past);
  }
  $('bd').replaceChildren(...out);

  const foot = $('checked');
  foot.replaceChildren(v.foot.label, ' ', el('time', '', v.foot.time));
  if (v.banner.title !== said) { said = v.banner.title; $('say').textContent = `${v.banner.title}. ${v.banner.sub}`; }
  if (focused && focused.part) {
    const row = document.querySelector(`.bars[data-part="${focused.part}"]`);
    if (row) {
      const bar = [...row.children].reverse().find((b) => Number(b.dataset.from) <= focused.from) || row.firstElementChild;
      choose(row, bar);
      bar.focus({ preventScroll: true });
    }
  }
}

/* reads at most `max` bytes; more than that and the file is refused */
async function read(url, max) {
  const res = await fetch(`${url}?t=${Math.floor(Date.now() / 60000)}`,
    { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: AbortSignal.timeout(10000) });
  if (!res.ok || !res.body) return null;
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  return new Blob(chunks).text();
}
let busy = false;
async function refresh() {
  if (busy) return;
  busy = true;
  const [s, n] = await Promise.all([
    read(STATUS_URL, L.MAX_STATUS_BYTES).catch(() => null),
    read(NOTES_URL, L.MAX_NOTES_BYTES).catch(() => null),
  ]);
  /* a failed or refused read keeps the last good copy; its age then decides what the page says */
  const parsed = s === null ? null : L.parseStatus(s);
  /* two copies of the file can be served in turn: a fresh one is not swapped for an older one */
  if (parsed && !(data && parsed.writtenAt < data.writtenAt && L.freshness(data, Date.now()) === 'fresh')) data = parsed;
  const read2 = n === null ? null : L.parseNotes(n);
  if (read2 !== null) notes = read2;
  else if (!tried) notes = null;
  tried = true;
  busy = false;
  draw();
}

document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideTip(); });
document.addEventListener('pointerdown', (e) => { if (tipBar && !e.target.closest('.bars')) hideTip(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { draw(); refresh(); } });
narrow.addEventListener('change', draw);
setInterval(() => { if (!document.hidden) refresh(); }, 60000);
refresh();
})();
