import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan, validate } from '../app/engine.js';
import { H, wall, parseLocal, instant } from '../app/time.js';
import { CITIES, search } from '../app/cities.js';
const P = (name, tz) => ({ name, tz });
const C = { bom: P('Mumbai', 'Asia/Kolkata'), nyc: P('New York', 'America/New_York'), lon: P('London', 'Europe/London'),
  sfo: P('SF', 'America/Los_Angeles'), tyo: P('Tokyo', 'Asia/Tokyo'), syd: P('Sydney', 'Australia/Sydney'), par: P('Paris', 'Europe/Paris') };
const mk = (home, dest, depart, arrive, returnDepart, returnArrive, x = {}) => ({ home, dest, depart, arrive, returnDepart, returnArrive,
  roundTrip: !!returnDepart, bed: '23:00', wake: '07:00', prep: 3, melatonin: true, strategy: 'adapt', ...x });
const trips = {
  nyc_lon: mk(C.nyc, C.lon, '2027-02-10T19:00', '2027-02-11T07:00', '2027-02-21T11:00', '2027-02-21T14:00'),
  bom_nyc: mk(C.bom, C.nyc, '2027-02-10T01:30', '2027-02-10T07:30', '2027-02-24T21:00', '2027-02-25T21:30'),
  sfo_tyo: mk(C.sfo, C.tyo, '2027-03-08T12:00', '2027-03-09T16:00', '2027-03-20T17:00', '2027-03-20T10:00'), // crosses US clock change
  sfo_par: mk(C.sfo, C.par, '2027-05-01T15:00', '2027-05-02T11:00', '2027-05-05T13:00', '2027-05-05T16:00'), // leaves unadjusted
  lon_syd: mk(C.lon, C.syd, '2027-06-01T21:00', '2027-06-03T06:00', '2027-06-25T16:00', '2027-06-26T06:00'),
  oneway: mk(C.sfo, C.lon, '2027-05-01T15:00', '2027-05-02T09:00'),
  same: mk(C.lon, P('Dublin', 'Europe/Dublin'), '2027-05-01T15:00', '2027-05-01T16:30', '2027-05-05T13:00', '2027-05-05T14:30'),
};
const show = (t, tz) => new Date(wall(t, tz)).toISOString().slice(5, 16);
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
export { trips };
