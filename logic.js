/* Pure functions of the status page: reading the two files, the bar rule, the words.
   No DOM and no network here, so node's test runner can check every rule. */
(function () {
'use strict';
const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const STEPS = [1, 2, 5, 10, 15, 30].map((m) => m * MIN).concat([1, 2, 3, 6, 12].map((h) => h * HOUR), [DAY]);
const KEEP = 90 * DAY;
const STALE_AFTER = 15 * MIN;
const AHEAD_LIMIT = 10 * MIN;
const MAX_STATUS_BYTES = 1048576;
const MAX_NOTES_BYTES = 32768;
const MAX_SEGMENTS = 3000;
const PARTS = [
  { id: 'app', name: 'The app', many: false, mid: 'the app' },
  { id: 'reviews', name: 'Reviews on GitHub', many: true, mid: 'reviews on GitHub' },
  { id: 'ship', name: 'Ship', many: false, mid: 'Ship' },
  { id: 'scans', name: 'Scans', many: true, mid: 'scans' },
  { id: 'sign_in', name: 'Sign-in', many: false, mid: 'sign-in' },
  { id: 'website', name: 'Website', many: false, mid: 'the website' },
];
const STATES = ['working', 'slow', 'not_working', 'unknown'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const COUNT = ['no', 'one', 'two', 'three', 'four', 'five', 'six'];

/* ---------- time and words ---------- */
function parseTime(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(s)) return null;
  const t = Date.parse(s);
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 19) + 'Z' !== s) return null;
  return t;
}
const floorTo = (t, step) => Math.floor(t / step) * step;
const ceilTo = (t, step) => Math.ceil(t / step) * step;
const pad = (n) => String(n).padStart(2, '0');
const clock = (t) => `${pad(new Date(t).getUTCHours())}:${pad(new Date(t).getUTCMinutes())}`;
const dateWords = (t) => `${new Date(t).getUTCDate()} ${MONTHS[new Date(t).getUTCMonth()]}`;
const shortDate = (t) => `${new Date(t).getUTCDate()} ${MONTHS[new Date(t).getUTCMonth()].slice(0, 3)}`;
const sameDay = (a, b) => floorTo(a, DAY) === floorTo(b, DAY);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
function durationWords(ms) {
  if (ms < HOUR) return plural(Math.max(1, Math.floor(ms / MIN)), 'minute');
  if (ms < 2 * DAY) return plural(Math.floor(ms / HOUR), 'hour');
  return plural(Math.floor(ms / DAY), 'day');
}
function stepWords(step) {
  if (step < HOUR) return plural(step / MIN, 'minute');
  if (step < DAY) return plural(step / HOUR, 'hour');
  return '1 day';
}
function listWords(items) {
  if (items.length < 2) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/* ---------- status.json ---------- */
function segments(raw, writtenAt) {
  if (!Array.isArray(raw)) return [];
  if (raw.length > MAX_SEGMENTS) throw new Error('too many segments');
  const out = [];
  for (const s of raw) {
    if (!Array.isArray(s) || s.length !== 3 || !STATES.includes(s[2])) continue;
    const from = parseTime(s[0]), to = parseTime(s[1]);
    if (from === null || to === null || from >= to || from > writtenAt + HOUR || to > writtenAt + 2 * DAY) continue;
    out.push([from, to, s[2]]);
  }
  return flatten(out);
}
/* Overlapping pieces inside one tier are a writer fault: where they overlap the worst one counts, once. */
function flatten(list) {
  const RANK = ['working', 'unknown', 'slow', 'not_working'];
  const events = [];
  for (const [from, to, state] of list) events.push([from, RANK.indexOf(state), 1], [to, RANK.indexOf(state), -1]);
  events.sort((a, b) => a[0] - b[0]);
  const active = [0, 0, 0, 0];
  const out = [];
  for (let i = 0; i < events.length;) {
    const at = events[i][0];
    while (i < events.length && events[i][0] === at) { active[events[i][1]] += events[i][2]; i++; }
    let worst = 3;
    while (worst >= 0 && !active[worst]) worst--;
    if (worst < 0 || i >= events.length) continue;
    const last = out[out.length - 1];
    if (last && last[1] === at && last[2] === RANK[worst]) last[1] = events[i][0];
    else out.push([at, events[i][0], RANK[worst]]);
  }
  return out;
}
/* null means "throw the whole file away" */
function parseStatus(text) {
  if (typeof text !== 'string' || text.length > MAX_STATUS_BYTES) return null;
  try {
    const raw = JSON.parse(text);
    if (!raw || raw.schema !== 1 || !Array.isArray(raw.parts) || raw.parts.length > 20) return null;
    const writtenAt = parseTime(raw.written_at);
    if (writtenAt === null) return null;
    const parts = Object.create(null);
    for (const p of raw.parts) {
      if (!p || typeof p !== 'object' || !PARTS.some((x) => x.id === p.id)) continue;
      if (parts[p.id]) return null;
      let measuredFrom = parseTime(p.measured_from);
      if (measuredFrom !== null && measuredFrom > writtenAt) measuredFrom = null;
      const since = parseTime(p.since);
      const samples = p.samples && typeof p.samples === 'object' ? p.samples : {};
      parts[p.id] = {
        state: measuredFrom !== null && STATES.includes(p.state) ? p.state : 'unknown',
        since: since !== null && since <= writtenAt ? since : null,
        measuredFrom,
        minute: segments(samples.minute, writtenAt),
        hour: segments(samples.hour, writtenAt),
        day: segments(samples.day, writtenAt),
      };
    }
    return { writtenAt, parts };
  } catch (e) {
    return null;
  }
}
function freshness(data, now) {
  if (!data) return 'none';
  if (now - data.writtenAt > STALE_AFTER || data.writtenAt - now > AHEAD_LIMIT) return 'stale';
  return 'fresh';
}

/* ---------- the bar rule ---------- */
/* One timeline from three tiers: minutes for the last 24 hours, hours before that, days before that.
   Bars of 1 day take every day before today from the day tier: it was counted minute by minute, while adding up
   hours would round a second time, and a day would change its colour as it gets older.
   Each piece is [from, to, state, how finely that state is known]. */
function timeline(part, writtenAt, step) {
  const minuteStart = step === DAY ? floorTo(writtenAt, DAY) : floorTo(writtenAt - DAY, MIN);
  const hourStart = step === DAY ? minuteStart : Math.min(ceilTo(writtenAt - 14 * DAY, HOUR), minuteStart);
  const clip = (list, lo, hi, size) => list.map(([a, b, s]) => [Math.max(a, lo), Math.min(b, hi), s, size]).filter(([a, b]) => b > a);
  return clip(part.day, -Infinity, hourStart, DAY).concat(clip(part.hour, hourStart, minuteStart, HOUR), clip(part.minute, minuteStart, Infinity, MIN));
}
/* The end of the newest minute that was really read, or null. */
function lastRead(part, writtenAt) {
  const read = part.minute.filter((s) => s[2] !== 'unknown').pop();
  return read ? Math.min(read[1], writtenAt) : null;
}
/* Where a part's bars stop. Old file: now, so the time since is grey. Fresh file: the writer's time,
   or the newest minute sample if the readings are only a few minutes behind it. */
function barsEnd(part, writtenAt, now, fresh) {
  if (!fresh) return Math.max(floorTo(now, MIN), floorTo(writtenAt, MIN));
  const written = floorTo(writtenAt, MIN);
  const last = part.minute.length ? part.minute[part.minute.length - 1][1] : null;
  return last !== null && last < written && written - last <= 5 * MIN ? last : written;
}
/* The smallest step with which all measured time fits into at most maxBars bars. */
function pickStep(from, end, maxBars) {
  const first = Math.max(from, end - KEEP);
  for (const step of STEPS) {
    const count = (ceilTo(end, step) - floorTo(first, step)) / step;
    if (count <= maxBars) return { step, first: floorTo(first, step), count };
  }
  const step = DAY;
  return { step, first: ceilTo(end, step) - maxBars * step, count: maxBars };
}
/* The written rule for a bar's colour: any time not working gives "not working"; else any slow time gives
   "slow"; else more than 5 percent not known, or one hole longer than 5 minutes, gives "not known"; else "working".
   Without a hole given, all of the not known time is taken as one. */
function barState(bad, slow, unknown, length, hole = unknown) {
  if (bad > 0) return 'not_working';
  if (slow > 0) return 'slow';
  if (hole > 5 * MIN || unknown > length * 0.05) return 'unknown';
  return 'working';
}
function makeBars(part, writtenAt, now, fresh, maxBars) {
  if (!part || part.measuredFrom === null) return null;
  const from = part.measuredFrom;
  const end = Math.max(barsEnd(part, writtenAt, now, fresh), from + 1);
  const { step, first, count } = pickStep(from, end, maxBars);
  const line = timeline(part, writtenAt, step);
  const minutesFrom = floorTo(writtenAt - DAY, MIN);
  const bars = [];
  let j = 0;
  for (let i = 0; i < count; i++) {
    const lo = Math.max(first + i * step, from), hi = Math.min(first + (i + 1) * step, end);
    if (hi <= lo) continue; /* never a bar for time before measuring began */
    while (j < line.length && line[j][1] <= lo) j++;
    const sum = { working: 0, slow: 0, not_working: 0, unknown: 0 };
    const size = {};
    let covered = 0, seen = lo, hole = 0; /* seen: the end of the newest known time */
    for (let k = j; k < line.length && line[k][0] < hi; k++) {
      const d = Math.min(line[k][1], hi) - Math.max(line[k][0], lo);
      if (d <= 0) continue;
      const s = line[k][2];
      sum[s] += d;
      covered += d;
      size[s] = Math.min(size[s] || Infinity, line[k][3]);
      if (s !== 'unknown') { hole = Math.max(hole, Math.max(line[k][0], lo) - seen); seen = Math.min(line[k][1], hi); }
    }
    const unknown = sum.unknown + (hi - lo - covered);
    const state = barState(sum.not_working, sum.slow, unknown, hi - lo, Math.max(hole, hi - seen));
    /* within: the state is only known for the hour or the day around this shorter bar */
    bars.push({ from: lo, to: hi, state, unknown, rough: lo < minutesFrom, within: size[state] > step ? size[state] : 0 });
  }
  return { step, bars, measured: end - from, truncated: bars.length > 0 && bars[0].from > from, stale: !fresh, until: lastRead(part, writtenAt) };
}
function barsCaption(b) {
  const size = `Each bar is ${stepWords(b.step)}.`;
  /* old numbers: the time since then was not measured, so it is not counted */
  if (b.stale) return b.until === null ? size : `${size} Last check ${shortDate(b.until)} ${clock(b.until)} UTC.`;
  if (!b.truncated) return `${size} ${durationWords(b.measured)} measured.`;
  /* cut off means that more calendar days were touched than there are bars, also when the hours add up to fewer */
  const total = Math.max(Math.floor(b.measured / DAY), b.bars.length + 1);
  return `${size} The newest ${b.bars.length} of ${total} days measured.`;
}
const WORD = { working: 'Working', slow: 'Slow', not_working: 'Not working', planned: 'Planned work', unknown: 'Not known' };
function barLabel(bar, step) {
  let when;
  if (step >= DAY) {
    when = dateWords(bar.from);
    if (bar.from > floorTo(bar.from, DAY)) when += `, from ${clock(bar.from)} UTC`;
    else if (bar.to < floorTo(bar.from, DAY) + DAY) when += `, until ${clock(bar.to)} UTC`;
    else when += ' (UTC)';
  } else if (bar.to - bar.from <= MIN) {
    when = `${dateWords(bar.from)}, ${clock(bar.from)} UTC`;
  } else {
    when = `${dateWords(bar.from)}, ${clock(bar.from)} to ${bar.to % DAY === 0 ? '24:00' : clock(bar.to)} UTC`;
  }
  let what = WORD[bar.state];
  /* one bad minute colours a whole bar, so a bar of an hour or longer never says its whole time was so */
  const over = bar.within || step;
  if (bar.state !== 'working' && over >= HOUR) what += ` for all or part of that ${over === DAY ? 'day' : over === HOUR ? 'hour' : 'time'}`;
  if (bar.state !== 'unknown' && bar.unknown >= MIN) what += `, ${bar.rough ? 'up to ' : ''}${durationWords(bar.unknown)} of it not known`;
  return `${when}: ${what}`;
}

/* ---------- notes.txt ---------- */
const clean = (s, max) => s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, max);
function noteTime(date, time) {
  const t = parseTime(`${date}T${time.padStart(5, '0')}:00Z`);
  return t;
}
const NOTE_PARTS = { app: 'app', 'the app': 'app', reviews: 'reviews', 'reviews on github': 'reviews', ship: 'ship', scans: 'scans', 'sign-in': 'sign_in', 'sign in': 'sign_in', signin: 'sign_in', sign_in: 'sign_in', website: 'website' };
function parseNotes(text) {
  if (typeof text !== 'string' || text.length > MAX_NOTES_BYTES) return null;
  const notes = [];
  let note = null;
  for (const raw of text.split('\n')) {
    const line = clean(raw, 600);
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('==')) {
      if (notes.length >= 50) break;
      note = { title: clean(line.replace(/^=+/, ''), 120), state: null, parts: [], planned: null, over: false, updates: [] };
      notes.push(note);
      continue;
    }
    if (!note) continue;
    let m;
    if ((m = /^state\s*:\s*(.*)$/i.exec(line))) {
      const v = m[1].toLowerCase().replace(/[^a-z]+/g, ' ').trim();
      note.state = v === 'not working' ? 'not_working' : v === 'slow' ? 'slow' : null;
    } else if ((m = /^parts?\s*:\s*(.*)$/i.exec(line))) {
      const words = m[1].toLowerCase().split(',').map((w) => w.trim());
      note.parts = words.includes('all') ? PARTS.map((p) => p.id)
        : PARTS.map((p) => p.id).filter((id) => words.some((w) => Object.hasOwn(NOTE_PARTS, w) && NOTE_PARTS[w] === id));
    } else if ((m = /^when\s*:\s*(\d{4}-\d\d-\d\d)\s+(\d\d?:\d\d)\s+to\s+(?:(\d{4}-\d\d-\d\d)\s+)?(\d\d?:\d\d)/i.exec(line))) {
      const from = noteTime(m[1], m[2]);
      let to = noteTime(m[3] || m[1], m[4]);
      if (from !== null && to !== null) {
        if (to <= from && !m[3]) to += DAY;
        if (to > from) note.planned = { from, to };
      }
    } else if (/^over\s*[.!]?$/i.test(line)) { /* the word alone: "Over the next hour ..." is text, not the end */
      note.over = true;
    } else if ((m = /^(\d{4}-\d\d-\d\d)\s+(\d\d?:\d\d)\s+(?:UTC\s+)?(.*)$/i.exec(line)) && noteTime(m[1], m[2]) !== null) {
      if (note.updates.length < 20) note.updates.push({ at: noteTime(m[1], m[2]), text: m[3] });
    } else if (note.updates.length < 20) {
      /* a line without a time is never dropped: it is shown as it stands */
      note.updates.push({ at: null, text: line });
    }
  }
  return notes.filter((n) => n.title);
}

/* ---------- what the page says ---------- */
const firstTime = (n) => n.updates.reduce((a, u) => (u.at !== null && (a === null || u.at < a) ? u.at : a), null);
const sinceWords = (t, now) => `since ${clock(t)} UTC${sameDay(t, now) ? '' : ` on ${dateWords(t)}`}`;
const names = (ids) => ids.map((id) => PARTS.find((p) => p.id === id));
const inSentence = (ids) => listWords(names(ids).map((p) => p.mid));

function banner(rows, fresh, data, upcoming, live, now) {
  const of = (s) => rows.filter((r) => r.state === s);
  const bad = of('not_working'), slow = of('slow'), unknown = of('unknown'), planned = of('planned');
  const lastNumbers = data ? `No fresh numbers ${sinceWords(data.writtenAt, now)}.` : 'We could not load our numbers.';
  const hit = bad.length ? bad : slow;
  if (hit.length) {
    const verb = bad.length ? 'not working' : 'slow';
    const kind = bad.length ? 'out' : 'slow';
    const since = hit.reduce((a, r) => (r.since !== null && (a === null || r.since < a) ? r.since : a), null);
    let title;
    if (bad.length === 6) title = 'Veridical.dev is down';
    else if (hit.length === 1) { const p = PARTS.find((x) => x.id === hit[0].id); title = `${p.name} ${p.many ? 'are' : 'is'} ${verb}`; }
    else title = `${capital(COUNT[hit.length])} parts are ${verb}`;
    const others = rows.filter((r) => !hit.includes(r));
    const notKnown = others.filter((r) => r.state === 'unknown');
    const sub = [];
    if (bad.length === 6) sub.push(`All six parts${since === null ? '' : `, ${sinceWords(since, now)}`}. This page runs somewhere else, so it still opens.`);
    else {
      if (since !== null) sub.push(`${capital(sinceWords(since, now))}.`);
      if (fresh !== 'fresh') sub.push(lastNumbers);
      else if (notKnown.length) sub.push(`We cannot tell about ${inSentence(notKnown.map((r) => r.id))}.`);
      else if (others.length && others.every((r) => r.state === 'working')) {
        sub.push(bad.length ? (others.length === 1 ? 'The other part works.' : `The other ${COUNT[others.length]} parts work.`) : 'Everything else works normally.');
      }
    }
    return { kind, title, sub: sub.join(' ') };
  }
  if (fresh !== 'fresh') {
    return { kind: 'unk', title: 'We cannot tell how things are', sub: `${lastNumbers} This often means a problem on our side.` };
  }
  if (planned.length) {
    const end = Math.max(...live.map((n) => n.planned.to));
    return { kind: 'plan', title: 'Planned work now', sub: `Until ${clock(end)} UTC${sameDay(end, now) ? '' : ` on ${dateWords(end)}`}.` };
  }
  if (unknown.length === rows.length) return { kind: 'unk', title: 'We cannot tell how things are', sub: 'No part is being measured right now.' };
  const working = of('working');
  if (upcoming) {
    const t = upcoming.planned.from;
    const near = t - now < 6 * DAY;
    const title = sameDay(t, now) ? 'Planned work today' : `Planned work on ${near ? WEEKDAYS[new Date(t).getUTCDay()] : dateWords(t)}`;
    const sub = unknown.length ? `We cannot tell about ${inSentence(unknown.map((r) => r.id))} right now.` : 'All six parts work now.';
    return { kind: 'plan', title, sub };
  }
  if (unknown.length) {
    const title = working.length > 3 ? `${capital(COUNT[working.length])} of six parts are working`
      : `${capital(inSentence(working.map((r) => r.id)))} ${working.length > 1 || PARTS.find((p) => p.id === working[0].id).many ? 'are' : 'is'} working`;
    return { kind: 'unk', title, sub: `We cannot tell about ${inSentence(unknown.map((r) => r.id))} right now.` };
  }
  return { kind: 'ok', title: 'Everything is working', sub: 'All six parts answer normally.' };
}

function view(data, notes, now, maxBars) {
  const fresh = freshness(data, now);
  const all = notes || [];
  const problems = all.filter((n) => !n.over && !n.planned);
  const plans = all.filter((n) => !n.over && n.planned && n.planned.to > now);
  const live = plans.filter((n) => n.planned.from <= now);
  const upcoming = plans.filter((n) => n.planned.from > now).sort((a, b) => a.planned.from - b.planned.from)[0] || null;
  const rows = PARTS.map(({ id, name }) => {
    const part = data ? data.parts[id] : null;
    /* a part whose own readings stopped is not known, whatever the file claims for it */
    const read = part ? lastRead(part, data.writtenAt) : null;
    const heard = read !== null && data.writtenAt - read <= STALE_AFTER;
    const measured = fresh === 'fresh' && heard ? part.state : 'unknown';
    const saying = problems.filter((n) => n.state && n.parts.includes(id));
    const said = saying.some((n) => n.state === 'not_working') ? 'not_working' : saying.length ? 'slow' : null;
    let state = measured;
    if (said === 'not_working' || (said === 'slow' && measured !== 'not_working')) state = said;
    else if (live.some((n) => n.parts.includes(id))) state = 'planned';
    let since = null;
    if (part && measured === state) since = part.since;
    if (since === null && said === state) {
      /* a time still to come is a typing mistake (local time for UTC), so it is not said */
      for (const n of saying) { const t = firstTime(n); if (t !== null && t <= now && (since === null || t < since)) since = t; }
    }
    const bars = part ? makeBars(part, data.writtenAt, now, fresh === 'fresh', maxBars) : null;
    return { id, name, state, since, bars };
  });
  const newest = (n) => n.updates.reduce((a, u) => Math.max(a, u.at === null ? 0 : u.at), n.planned ? n.planned.from : 0);
  const cards = problems.concat(plans).sort((a, b) => newest(b) - newest(a)).map((n) => ({
    title: n.title,
    when: n.planned ? `${WEEKDAYS[new Date(n.planned.from).getUTCDay()]} ${dateWords(n.planned.from)}, ${clock(n.planned.from)} to ${clock(n.planned.to)} UTC${
      sameDay(n.planned.from, n.planned.to) ? '' : ` on ${dateWords(n.planned.to)}`}` : null,
    updates: n.updates.slice().sort((a, b) => (b.at || 0) - (a.at || 0)).map((u) => ({
      time: u.at === null ? '' : sameDay(u.at, now) ? clock(u.at) : `${shortDate(u.at)} ${clock(u.at)}`, text: u.text })),
  }));
  const earlier = all.filter((n) => n.over || (n.planned && n.planned.to <= now))
    .sort((a, b) => newest(b) - newest(a)).slice(0, 10).map((n) => {
      const last = n.updates.slice().sort((a, b) => (b.at || 0) - (a.at || 0))[0];
      const t = newest(n);
      const title = /[.!?]$/.test(n.title) ? n.title : `${n.title}.`;
      return `${t ? `${dateWords(t)}. ` : ''}${title}${last ? ` ${last.text}` : ''}`;
    });
  const foot = data
    ? { label: fresh === 'fresh' ? 'Checked' : 'Last numbers', time: `${clock(data.writtenAt)} UTC, ${dateWords(data.writtenAt)}` }
    : { label: 'No numbers loaded', time: '' };
  return { fresh, banner: banner(rows, fresh, data, upcoming, live, now), rows, cards, earlier, foot, notesFailed: notes === null };
}

const api = { MIN, HOUR, DAY, STEPS, PARTS, WORD, MAX_STATUS_BYTES, MAX_NOTES_BYTES, parseTime, parseStatus, parseNotes, freshness,
  timeline, barsEnd, pickStep, barState, makeBars, barsCaption, barLabel, durationWords, stepWords, view };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else globalThis.StatusLogic = api;
})();
