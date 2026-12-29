'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const L = require('../logic.js');
const { MIN, HOUR, DAY } = L;

const NOW = Date.parse('2026-12-23T23:05:00Z');
const iso = (t) => new Date(t).toISOString().slice(0, 19) + 'Z';
const IDS = L.PARTS.map((p) => p.id);
/* made-up test data: one part measured for `age`, working except the given bad pieces */
function part(id, age, bad = [], over = {}) {
  const from = NOW - age;
  const pieces = [];
  let at = from;
  for (const [a, b, s] of bad) { if (a > at) pieces.push([at, a, 'working']); pieces.push([a, b, s]); at = b; }
  if (NOW > at) pieces.push([at, NOW, 'working']);
  const tier = (lo, step) => pieces.filter(([, b]) => b > lo).map(([a, b, s]) => [iso(Math.floor(Math.max(a, lo) / step) * step), iso(Math.ceil(b / step) * step), s]);
  return { id, state: 'working', since: iso(from), measured_from: iso(from),
    samples: { minute: tier(NOW - DAY, MIN), hour: tier(NOW - 14 * DAY, HOUR), day: tier(NOW - 90 * DAY, DAY) }, ...over };
}
const file = (parts, over = {}) => JSON.stringify({ schema: 1, written_at: iso(NOW), parts, ...over });
const bars = (age, max = 90, bad = []) => {
  const d = L.parseStatus(file([part('app', age, bad)]));
  return L.makeBars(d.parts.app, d.writtenAt, NOW, true, max);
};

for (const [name, age, step, count, step45, count45] of [
  ['3 minutes', 3 * MIN, MIN, 3, MIN, 3],
  ['40 minutes', 40 * MIN, MIN, 40, MIN, 40],
  ['5 hours', 5 * HOUR, 5 * MIN, 60, 10 * MIN, 31],
  ['30 hours', 30 * HOUR, 30 * MIN, 61, HOUR, 31],
  ['5 days', 5 * DAY, 2 * HOUR, 61, 3 * HOUR, 41],
  ['37 days', 37 * DAY, 12 * HOUR, 75, DAY, 38],
  ['60 days', 60 * DAY, DAY, 61, DAY, 45],
  ['200 days', 200 * DAY, DAY, 90, DAY, 45],
]) {
  test(`scale: ${name}`, () => {
    for (const [max, s, n] of [[90, step, count], [45, step45, count45]]) {
      const b = bars(age, max);
      assert.strictEqual(b.step, s, `step at ${max}`);
      assert.strictEqual(b.bars.length, n, `count at ${max}`);
      assert.ok(b.bars.every((x) => x.state === 'working' && x.to > x.from));
      assert.ok(b.bars[0].from >= NOW - age, 'no bar before measuring began');
      assert.strictEqual(b.bars.at(-1).to, NOW);
    }
  });
}
test('scale: the step is always the smallest that fits', () => {
  for (let age = MIN; age <= 89 * DAY; age = Math.ceil((age * 1.13) / MIN) * MIN) {
    for (const max of [45, 90]) {
      const { step, count } = L.pickStep(NOW - age, NOW, max);
      const i = L.STEPS.indexOf(step);
      if (step < DAY) assert.ok(count <= max);
      if (i > 0) assert.ok(Math.ceil(NOW / L.STEPS[i - 1]) - Math.floor((NOW - age) / L.STEPS[i - 1]) > max, `age ${age}`);
    }
  }
});
test('captions say what a bar is', () => {
  assert.strictEqual(L.barsCaption(bars(3 * MIN)), 'Each bar is 1 minute. 3 minutes measured.');
  assert.strictEqual(L.barsCaption(bars(37 * DAY)), 'Each bar is 12 hours. 37 days measured.');
  assert.strictEqual(L.barsCaption(bars(60 * DAY, 45)), 'Each bar is 1 day. The newest 45 of 60 days measured.');
});
test('a gap in the middle is grey, never green', () => {
  const d = L.parseStatus(file([part('app', 5 * HOUR)]));
  const gap = [NOW - 3 * HOUR, NOW - 2 * HOUR];
  d.parts.app.minute = [[NOW - 5 * HOUR, gap[0], 'working'], [gap[1], NOW, 'working']];
  const b = L.makeBars(d.parts.app, NOW, NOW, true, 90);
  const inside = b.bars.filter((x) => x.from >= gap[0] && x.to <= gap[1]);
  assert.strictEqual(inside.length, 12);
  assert.ok(inside.every((x) => x.state === 'unknown'));
  assert.ok(b.bars.filter((x) => x.to <= gap[0] || x.from >= gap[1]).every((x) => x.state === 'working'));
});
test('lost minutes keep a bar working; one hole longer than 5 minutes does not', () => {
  const state = (holes) => {
    const d = L.parseStatus(file([part('app', 6 * HOUR)]));
    const pieces = [];
    let at = NOW - 6 * HOUR;
    for (const [a, b] of holes) { pieces.push([at, a, 'working']); at = b; }
    pieces.push([at, NOW, 'working']);
    d.parts.app.minute = pieces;
    return L.makeBars(d.parts.app, NOW, NOW, true, 1).bars.map((x) => [x.state, x.unknown / MIN]);
  };
  const one = (m, n) => [NOW - m * MIN, NOW - (m - n) * MIN];
  assert.deepStrictEqual(state([one(300, 5), one(200, 5)]), [['working', 10]]);
  assert.deepStrictEqual(state([one(300, 6)]), [['unknown', 6]]);
  assert.deepStrictEqual(state([one(300, 5), one(295, 1)]), [['unknown', 6]], 'two pieces side by side are one hole');
});
test('a bar of an hour or longer never says its whole time was so', () => {
  const label = (step, state, over = {}) => L.barLabel({ from: NOW - step, to: NOW, state, unknown: 0, rough: false, within: 0, ...over }, step);
  for (const step of [2, 3, 6, 12].map((h) => h * HOUR)) {
    assert.match(label(step, 'slow'), /: Slow for all or part of that time$/);
    assert.match(label(step, 'not_working'), /: Not working for all or part of that time$/);
    assert.match(label(step, 'unknown'), /: Not known for all or part of that time$/);
    assert.match(label(step, 'working'), /: Working$/);
  }
  assert.match(label(HOUR, 'slow'), /: Slow for all or part of that hour$/);
  assert.match(label(DAY, 'not_working'), /: Not working for all or part of that day$/);
  assert.match(label(30 * MIN, 'slow'), /: Slow$/);
  assert.match(label(30 * MIN, 'slow', { within: HOUR }), /: Slow for all or part of that hour$/);
  assert.match(label(6 * HOUR, 'slow', { within: DAY }), /: Slow for all or part of that day$/);
});
test('the worst state decides a bar', () => {
  assert.strictEqual(L.barState(1, 1, DAY, DAY), 'not_working');
  assert.strictEqual(L.barState(0, 1, DAY, DAY), 'slow');
  assert.strictEqual(L.barState(0, 0, 5 * MIN, DAY), 'working');
  assert.strictEqual(L.barState(0, 0, 6 * MIN, DAY), 'unknown');
  assert.strictEqual(L.barState(0, 0, 6 * MIN, DAY, MIN), 'working', 'six single minutes of a day');
  assert.strictEqual(L.barState(0, 0, 72 * MIN, DAY, 5 * MIN), 'working');
  assert.strictEqual(L.barState(0, 0, 73 * MIN, DAY, MIN), 'unknown', 'more than 5 percent');
  assert.strictEqual(L.barState(0, 0, MIN, MIN), 'unknown');
  assert.strictEqual(L.barState(0, 0, MIN, 10 * MIN), 'unknown');
  const b = bars(40 * DAY, 45, [[NOW - 20 * DAY, NOW - 20 * DAY + MIN, 'not_working']]);
  assert.strictEqual(b.bars.filter((x) => x.state === 'not_working').length, 1);
});
test('a part that began today beside one of 60 days: each has its own scale', () => {
  const d = L.parseStatus(file([part('app', 60 * DAY), part('ship', 12 * MIN)]));
  const v = L.view(d, [], NOW, 90);
  const row = (id) => v.rows.find((r) => r.id === id);
  assert.strictEqual(row('app').bars.step, DAY);
  assert.strictEqual(row('ship').bars.step, MIN);
  assert.strictEqual(row('ship').bars.bars.length, 12);
  assert.strictEqual(row('scans').bars, null);
  assert.strictEqual(row('scans').state, 'unknown');
  assert.strictEqual(v.banner.kind, 'unk');
  assert.strictEqual(v.banner.title, 'The app and Ship are working');
});
test('everything working is said only when all six are measured', () => {
  const v = L.view(L.parseStatus(file(IDS.map((id) => part(id, DAY)))), [], NOW + 3 * MIN, 90);
  assert.strictEqual(v.banner.title, 'Everything is working');
  assert.strictEqual(v.banner.kind, 'ok');
});
test('a part with no first measurement is never working', () => {
  const d = L.parseStatus(file([part('app', DAY, [], { measured_from: null })]));
  assert.strictEqual(d.parts.app.state, 'unknown');
  assert.strictEqual(L.makeBars(d.parts.app, NOW, NOW, true, 90), null);
});
test('older than 15 minutes: nothing is working now, and the time since is grey', () => {
  const d = L.parseStatus(file(IDS.map((id) => part(id, 3 * HOUR))));
  assert.strictEqual(L.freshness(d, NOW + 15 * MIN), 'fresh');
  const v = L.view(d, [], NOW + 40 * MIN, 90);
  assert.strictEqual(v.fresh, 'stale');
  assert.strictEqual(v.banner.title, 'We cannot tell how things are');
  assert.ok(v.rows.every((r) => r.state === 'unknown'));
  assert.strictEqual(v.rows[0].bars.bars.at(-1).state, 'unknown');
  assert.strictEqual(v.foot.label, 'Last numbers');
});
test('a part whose own readings stopped is not known, though the file is new', () => {
  const p = part('app', DAY);
  p.samples.minute = [[iso(NOW - DAY), iso(NOW - HOUR), 'working']];
  const v = L.view(L.parseStatus(file([p])), [], NOW, 90);
  assert.strictEqual(v.rows[0].state, 'unknown');
  assert.strictEqual(v.rows[0].bars.bars.at(-1).state, 'unknown');
});
test('clock skew', () => {
  const d = L.parseStatus(file(IDS.map((id) => part(id, DAY))));
  assert.strictEqual(L.freshness(d, NOW - 9 * MIN), 'fresh', 'reader clock a little behind');
  assert.strictEqual(L.freshness(d, NOW - 11 * MIN), 'stale', 'file from the future');
  assert.strictEqual(L.freshness(d, NOW + DAY), 'stale', 'reader clock ahead');
  const early = L.view(d, [], NOW - 9 * MIN, 90);
  assert.ok(early.rows[0].bars.bars.every((b) => b.to <= NOW));
});
test('readings a few minutes behind the writer do not end in grey; longer silence does', () => {
  const p = (lag) => {
    const d = L.parseStatus(file([part('app', HOUR)]));
    d.parts.app.minute = [[NOW - HOUR, NOW - lag, 'working']];
    return L.makeBars(d.parts.app, NOW, NOW, true, 90).bars.at(-1);
  };
  assert.strictEqual(p(3 * MIN).state, 'working');
  assert.strictEqual(p(3 * MIN).to, NOW - 3 * MIN);
  assert.strictEqual(p(20 * MIN).state, 'unknown');
});
test('broken and hostile files are refused or cut down', () => {
  for (const bad of ['', 'x', 'null', '[]', '{}', '{"schema":"1"}', file([], { schema: 2 }), file([], { written_at: 'yesterday' }),
    file([], { written_at: '2026-02-31T00:00:00Z' }), file({}), file(Array(21).fill({})), file([part('app', DAY), part('app', DAY)]),
    ' '.repeat(L.MAX_STATUS_BYTES + 1), '['.repeat(100000),
    file([part('app', DAY, [], { samples: { minute: Array(3001).fill([iso(NOW - MIN), iso(NOW), 'working']) } })])]) {
    assert.strictEqual(L.parseStatus(bad), null, bad.slice(0, 40));
  }
  const d = L.parseStatus(file([null, 7, { id: '__proto__' }, { id: 'evil', state: 'working' },
    { id: 'app', state: '<img onerror=x>', measured_from: iso(NOW - HOUR), since: {}, samples: { minute: [1, [], ['a', 'b', 'working'], [iso(NOW), iso(NOW - HOUR), 'working'], [iso(NOW - HOUR), iso(NOW), 'great'], [iso(NOW - HOUR), iso(NOW + 30 * DAY), 'working']], hour: 'no' } }]));
  assert.deepStrictEqual(Object.keys(d.parts), ['app']);
  assert.strictEqual(d.parts.app.state, 'unknown');
  assert.deepStrictEqual(d.parts.app.minute, []);
  assert.strictEqual(L.makeBars(d.parts.app, NOW, NOW, true, 90).bars.every((b) => b.state === 'unknown'), true);
  const none = L.view(null, null, NOW, 90);
  assert.strictEqual(none.banner.title, 'We cannot tell how things are');
  assert.strictEqual(none.notesFailed, true);
});
test('overlapping pieces count once, and the worst one counts', () => {
  const d = L.parseStatus(file([part('app', HOUR, [], { samples: { minute: [[iso(NOW - HOUR), iso(NOW - 30 * MIN), 'working'], [iso(NOW - HOUR), iso(NOW - 30 * MIN), 'working']] } })]));
  assert.strictEqual(d.parts.app.minute.length, 1);
  const worse = L.parseStatus(file([part('app', HOUR, [], { samples: { minute: [[iso(NOW - HOUR), iso(NOW), 'working'], [iso(NOW - 40 * MIN), iso(NOW - 30 * MIN), 'not_working']] } })]));
  assert.deepStrictEqual(worse.parts.app.minute.map((x) => x[2]), ['working', 'not_working', 'working']);
});
test('a shorter bar says when its state is only known for the hour or the day around it', () => {
  const label = (age, at, max = 90) => {
    const b = bars(age, max, [[at, at + 5 * MIN, 'not_working']]);
    return b.bars.filter((x) => x.state === 'not_working').map((x) => L.barLabel(x, b.step));
  };
  assert.deepStrictEqual(label(30 * DAY, Date.parse('2026-12-01T08:00:00Z')), [
    '1 December, 00:00 to 12:00 UTC: Not working for all or part of that day',
    '1 December, 12:00 to 24:00 UTC: Not working for all or part of that day']);
  assert.deepStrictEqual(label(30 * HOUR, Date.parse('2026-12-22T18:10:00Z')), [
    '22 December, 18:00 to 18:30 UTC: Not working for all or part of that hour',
    '22 December, 18:30 to 19:00 UTC: Not working for all or part of that hour']);
  assert.deepStrictEqual(label(30 * DAY, Date.parse('2026-12-20T08:00:00Z')), ['20 December, 00:00 to 12:00 UTC: Not working for all or part of that time']);
  assert.deepStrictEqual(label(60 * DAY, Date.parse('2026-12-01T08:00:00Z')), ['1 December (UTC): Not working for all or part of that day']);
});
test('a day keeps its colour as it gets older: bars of 1 day come from the day tier', () => {
  const p = part('app', 60 * DAY);
  /* 18 December: one hole of 6 minutes over the edge of an hour. Each hour alone passes, the day does not. */
  p.samples.day = [[iso(NOW - 60 * DAY), '2026-12-18T00:00:00Z', 'working'], ['2026-12-19T00:00:00Z', '2026-12-24T00:00:00Z', 'working']];
  /* 20 December: 4 minutes not known in one hour. The hour does not pass, the day does. */
  p.samples.hour = [['2026-12-09T23:00:00Z', '2026-12-20T04:00:00Z', 'working'], ['2026-12-20T05:00:00Z', '2026-12-24T00:00:00Z', 'working']];
  const d = L.parseStatus(file([p]));
  const b = L.makeBars(d.parts.app, NOW, NOW, true, 90);
  assert.deepStrictEqual(b.bars.filter((x) => x.state !== 'working').map((x) => L.barLabel(x, b.step)), ['18 December (UTC): Not known for all or part of that day']);
});
test('captions never count more bars than days, or time that was not measured', () => {
  const made = (from, end, max) => L.makeBars({ measuredFrom: Date.parse(from), minute: [], hour: [], day: [] }, Date.parse(end), Date.parse(end), true, max);
  assert.strictEqual(L.barsCaption(made('2026-11-17T00:38:00Z', '2027-01-01T00:10:00Z', 45)), 'Each bar is 1 day. The newest 45 of 46 days measured.');
  const d = L.parseStatus(file([part('app', 40 * MIN), part('ship', 60 * DAY)]));
  const old = (id, later) => L.barsCaption(L.makeBars(d.parts[id], NOW, NOW + later, false, 90));
  assert.strictEqual(old('app', 3 * HOUR), 'Each bar is 5 minutes. Last check 23 Dec 23:05 UTC.');
  assert.strictEqual(old('ship', 3650 * DAY), 'Each bar is 1 day. Last check 23 Dec 23:05 UTC.');
});
test('minutes the writer could not read do not count as heard', () => {
  const p = part('app', DAY);
  p.samples.minute = [[iso(NOW - DAY), iso(NOW - 20 * MIN), 'working'], [iso(NOW - 20 * MIN), iso(NOW), 'unknown']];
  assert.strictEqual(L.view(L.parseStatus(file([p])), [], NOW, 90).rows[0].state, 'unknown');
});
test('notes as people type them on a phone', () => {
  const [n] = L.parseNotes('== Reviews stopped\r\nState: Not working.\r\nParts: Reviews\r\nOver the next hour we will look for the cause.\r\n');
  assert.deepStrictEqual([n.state, n.parts, n.over, n.updates[0].text], ['not_working', ['reviews'], false, 'Over the next hour we will look for the cause.']);
  assert.strictEqual(L.parseNotes('== A\nOver.\n')[0].over, true);
  /* local time typed for UTC: a time still to come is not said as the beginning */
  const v = L.view(null, L.parseNotes('== A\nstate: not working\nparts: all\n2026-12-23 23:50 Words\n'), NOW, 90);
  assert.match(v.banner.sub, /^All six parts\./);
  /* a time of another day fits its narrow column */
  const times = L.view(null, L.parseNotes('== A\n2026-09-30 9:05 Old\n2026-12-23 22:00 New\n'), NOW, 90).cards[0].updates.map((u) => u.time);
  assert.deepStrictEqual(times, ['22:00', '30 Sep 09:05']);
});
test('notes: the README examples work once uncommented', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'notes.txt'), 'utf8');
  assert.deepStrictEqual(L.parseNotes(text), []);
  const open = text.split('\n').filter((l) => !/Example|^# (Notes|Lines)/.test(l)).map((l) => l.replace(/^# ?/, '')).join('\n');
  const [out, slow, plan] = L.parseNotes(open);
  assert.deepStrictEqual([out.state, out.parts, out.updates.length, out.over], ['not_working', ['reviews'], 2, false]);
  assert.deepStrictEqual([slow.state, slow.over], ['slow', true]);
  assert.deepStrictEqual(plan.parts, ['app', 'sign_in']);
  assert.strictEqual(plan.planned.to - plan.planned.from, 20 * MIN);
});
test('notes make things worse, never better', () => {
  const data = L.parseStatus(file(IDS.map((id) => part(id, DAY, [], id === 'app' ? { state: 'not_working' } : {}))));
  const notes = L.parseNotes('== Slow\nstate: slow\nparts: app, reviews\n2026-12-23 22:00 Words\n== Good\nstate: working\nparts: all\n');
  const v = L.view(data, notes, NOW, 90);
  assert.strictEqual(v.rows[0].state, 'not_working');
  assert.strictEqual(v.rows[1].state, 'slow');
  assert.strictEqual(v.banner.title, 'The app is not working');
});
test('our whole side down: old numbers and a note', () => {
  const data = L.parseStatus(file(IDS.map((id) => part(id, DAY))));
  const notes = L.parseNotes('== Down\nstate: not working\nparts: all\n2026-12-23 23:20 Nothing answers.\n');
  const v = L.view(data, notes, NOW + HOUR, 90);
  assert.strictEqual(v.banner.title, 'Veridical.dev is down');
  assert.match(v.banner.sub, /^All six parts, since 23:20 UTC/);
});
test('planned work: announced, then running, then in earlier notes', () => {
  const data = (at) => L.parseStatus(JSON.stringify({ schema: 1, written_at: iso(at), parts: IDS.map((id) => part(id, DAY)) }));
  const notes = L.parseNotes('== Work\nparts: app\nwhen: 2026-12-27 06:00 to 06:20\n2026-12-23 09:00 Short.\n');
  assert.strictEqual(L.view(data(NOW), notes, NOW, 90).banner.title, 'Planned work on Sunday');
  assert.strictEqual(L.view(data(NOW), notes, NOW, 90).cards[0].when, 'Sunday 27 December, 06:00 to 06:20 UTC');
  assert.strictEqual(L.view(null, L.parseNotes('== Work\nwhen: 2026-12-27 23:30 to 01:00\n'), NOW, 90).cards[0].when, 'Sunday 27 December, 23:30 to 01:00 UTC on 28 December');
  const t = Date.parse('2026-12-27T06:05:00Z');
  const during = L.view(data(t), notes, t, 90);
  assert.strictEqual(during.rows[0].state, 'planned');
  assert.strictEqual(during.banner.title, 'Planned work now');
  const after = L.view(data(t + HOUR), notes, t + HOUR, 90);
  assert.strictEqual(after.cards.length, 0);
  assert.strictEqual(after.earlier[0], '27 December. Work. Short.');
});
test('hostile notes stay text and stay bounded', () => {
  const n = L.parseNotes(`== <script>alert(1)</script>\u202e\nparts: __proto__, constructor\nstate: <b>\n${'x'.repeat(5000)}\n`);
  assert.strictEqual(n[0].title, '<script>alert(1)</script>');
  assert.deepStrictEqual([n[0].parts, n[0].state, n[0].updates[0].text.length], [[], null, 600]);
  assert.strictEqual(L.parseNotes('x'.repeat(L.MAX_NOTES_BYTES + 1)), null);
});
test('the public files keep the rules', () => {
  const root = path.join(__dirname, '..');
  for (const f of ['index.html', 'page.css', 'page.js', 'logic.js', 'notes.txt', 'README.md']) {
    const s = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(!/[\u2013\u2014]/.test(s), `${f}: long dash`);
    if (f === 'page.css') assert.ok(!/bars i[^{]*\{[^}]*background:(none|transparent)/.test(s), 'a bar is never empty');
    assert.ok(!/innerHTML|insertAdjacentHTML|eval\(|document\.write|localStorage|document\.cookie/.test(s), f);
  }
});
