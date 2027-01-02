import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan, validate, replan, times, autoPrep } from '../app/engine.js';
import { H, wall, parseLocal, instant } from '../app/time.js';
import { C, P, trips, via, sane, show } from './trips.js';
import { CITIES, search } from '../app/cities.js';
for (const [name, base] of Object.entries(trips)) for (const prep of [0, 1, 3]) for (const strategy of ['adapt', 'home'])
  for (const [bed, wake] of [['23:00', '07:00'], ['01:30', '09:00'], ['21:00', '05:00']])
  test(`${name} prep ${prep} ${strategy} ${bed}`, () => {
    const trip = { ...base, prep, strategy, bed, wake };
    assert.deepEqual(validate(trip), {});
    const p = buildPlan(trip);
    const sl = p.events.filter(e => e.type === 'sleep');
    sl.forEach((s, i) => {
      assert.ok(s.end > s.start);
      if (i) { const g = (s.start - sl[i - 1].end) / H; assert.ok(g >= 0 && g < 30, `awake ${g}h before ${show(s.start, p.trip.dest.tz)}`); }
      if (s.kind === 'night') for (const f of p.events.filter(e => e.type === 'flight')) assert.ok(s.end <= f.start || s.start >= f.end);
    });
    for (const l of p.events.filter(e => e.type === 'seek' || e.type === 'avoid')) {
      assert.ok(l.end - l.start >= .5 * H - 1 && l.end - l.start <= 3.25 * H);
      for (const s of sl) assert.ok(l.end <= s.start + H / 4 || l.start >= s.end - H / 4, 'light overlaps sleep');
    }
    const S = p.events.filter(e => e.type === 'seek'), A = p.events.filter(e => e.type === 'avoid');
    for (const a of S) for (const b of A) assert.ok(a.end <= b.start + H / 4 || b.end <= a.start + H / 4, 'seek and avoid clash ' + show(a.start, trip.dest.tz));
    // Finishes on the usual schedule.
    const endTz = trip.roundTrip ? trip.home.tz : strategy === 'home' ? trip.home.tz : trip.dest.tz;
    assert.equal(show(sl.at(-1).end, endTz).slice(6), wake);
  });
test('first morning in London after New York: avoid early light, seek late morning', () => {
  const p = buildPlan({ ...trips.nyc_lon, prep: 0 });
  const at = s => parseLocal(s, C.lon.tz);
  const seek = p.events.filter(e => e.type === 'seek' && e.start >= at('2027-02-12T00:00'))[0];
  assert.ok(seek.start >= at('2027-02-12T06:30') && seek.start <= at('2027-02-12T10:00'), show(seek.start, C.lon.tz));
});
test('directions', () => {
  assert.ok(buildPlan(trips.nyc_lon).legs[0].shift === 5 && buildPlan(trips.nyc_lon).legs[1].shift === -5);
  assert.ok(buildPlan(trips.bom_nyc).legs[0].shift < 0);
});
test('bad input', () => {
  assert.ok(validate({ ...trips.nyc_lon, arrive: '2027-02-10T18:00' }).arrive);
  assert.ok(validate({ ...trips.nyc_lon, returnDepart: '2027-02-10T18:00' }).returnDepart);
});
test('time round trip and cities', () => {
  const t = Date.UTC(2027, 6, 1, 5); for (const c of CITIES) assert.equal(instant(wall(t, c.tz), c.tz), t);
  assert.equal(search('mum')[0].name, 'Mumbai'); assert.equal(search('san f')[0].name, 'San Francisco');
});

/* ---------- Layovers, changed flights, sleep type ---------- */
for (const [name, base] of Object.entries(via)) for (const strategy of ['adapt', 'home']) for (const type of ['early', 'middle', 'late'])
  test(`layover ${name} ${strategy} ${type}`, () => {
    const trip = { ...base, strategy, type };
    assert.deepEqual(validate(trip), {});
    sane(buildPlan(trip));
  });
test('a long layover gives a night on the ground', () => {
  const p = buildPlan(via.long), s = p.events.filter(e => e.kind === 'layover');
  assert.ok(s.length); assert.equal(s[0].at.name, 'Singapore');
  assert.equal(buildPlan(via.short).events.filter(e => e.kind === 'layover').length, 0);
  assert.equal(buildPlan(via.two).events.filter(e => e.type === 'flight').length, 3);
});
test('layover mistakes are caught', () => {
  const bad = (x, k) => assert.ok(validate({ ...via.short, stops: [{ ...via.short.stops[0], ...x }] })[k], k);
  bad({ city: null }, 'out-0-city'); bad({ depart: '' }, 'out-0-depart'); bad({ arrive: '2027-02-09T06:00' }, 'out-0-arrive');
  bad({ depart: '2027-02-10T05:00' }, 'out-0-depart'); bad({ depart: '2027-02-14T05:00' }, 'out-0-depart'); bad({ depart: '2027-02-10T17:00' }, 'arrive');
});
test('sleep type moves the light times', () => {
  const at = type => buildPlan({ ...trips.nyc_lon, prep: 0, type }).events.find(e => e.type === 'seek' && e.start > times(trips.nyc_lon).arr1);
  assert.equal(at('late').start - at('early').start, H);
  assert.deepEqual(buildPlan({ ...trips.nyc_lon, type: 'middle' }).events, buildPlan(trips.nyc_lon).events);
});

test('changing flights before the plan starts just makes a fresh plan', () => {
  const r = replan({ ...trips.nyc_lon, from: '2027-01-01' }, trips.nyc_lon, Date.UTC(2027, 0, 5));
  assert.equal(r.anchor, undefined); assert.equal(r.from, '2027-01-01');
});

test('automatic preparation fits the route', () => {
  const auto = (home, dest, x = {}) => autoPrep({ home, dest, depart: '2027-02-10T04:00', ...x });
  assert.equal(auto(C.bom, P('Singapore', 'Asia/Singapore')), 3);
  assert.equal(auto(C.bom, C.nyc), 6);
  assert.equal(auto(C.nyc, C.lon), 4);
  assert.equal(auto(C.lon, P('Lisbon', 'Europe/Lisbon')), 0);
  assert.equal(auto(C.bom, C.nyc, { roundTrip: true, arrive: '2027-02-10T10:00', returnDepart: '2027-02-12T10:00' }), 2); // no longer than the stay
  for (const a of CITIES) { const n = auto(C.bom, a); assert.ok(Number.isInteger(n) && n >= 0 && n <= 7, a.name); }
});
for (const [name, base] of Object.entries({ ...trips, ...via })) for (const prep of ['auto', 5, 7])
  test(`prep ${prep}: ${name}`, () => {
    const p = buildPlan({ ...base, prep });
    sane(p);
    const before = p.days.filter(d => d.seg === 0).length - 1, need = Math.ceil(Math.abs(p.legs[0].shift));
    assert.equal(before, prep === 'auto' ? autoPrep(base) : Math.min(prep, need));
    assert.ok(!(p.legs[1]?.prep > 3), 'long wind-down before coming back');
  });
