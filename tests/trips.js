// Sample trips and the checks every plan must pass.
import assert from 'node:assert/strict';
import { H, wall } from '../app/time.js';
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
const dxb = P('Dubai', 'Asia/Dubai'), sin = P('Singapore', 'Asia/Singapore');
const stop = (city, arrive, depart) => ({ city, arrive, depart });
const via = {
  short: { ...mk(C.bom, C.lon, '2027-02-10T04:00', '2027-02-10T12:30', '2027-02-24T14:00', '2027-02-25T08:00'),
    stops: [stop(dxb, '2027-02-10T06:00', '2027-02-10T08:30')], returnStops: [stop(dxb, '2027-02-25T00:30', '2027-02-25T03:30')] },
  long: { ...mk(C.lon, C.syd, '2027-06-01T21:00', '2027-06-04T19:00', '2027-06-25T16:00', '2027-06-26T06:00'),
    stops: [stop(sin, '2027-06-02T17:00', '2027-06-04T09:00')] },
  two: { ...mk(C.syd, C.nyc, '2027-04-01T08:00', '2027-04-02T10:00'),
    stops: [stop(sin, '2027-04-01T13:30', '2027-04-01T18:00'), stop(C.lon, '2027-04-02T00:30', '2027-04-02T07:00')] },
};
function sane(p) {
  const sl = p.events.filter(e => e.type === 'sleep'), fl = p.events.filter(e => e.type === 'flight');
  sl.forEach((s, i) => {
    assert.ok(s.end > s.start, 'empty sleep');
    if (i) { const g = (s.start - sl[i - 1].end) / H; assert.ok(g >= 0 && g < 30, `awake ${g}h before ${show(s.start, p.trip.dest.tz)}`); }
    for (const f of fl) {
      const apart = s.end <= f.start || s.start >= f.end, inside = s.start >= f.start && s.end <= f.end;
      assert.ok(['flight', 'nap'].includes(s.kind) ? fl.some(x => s.start >= x.start && s.end <= x.end) && (apart || inside) : apart, `${s.kind} sleep hits a flight`);
    }
  });
  const S = p.events.filter(e => e.type === 'seek'), A = p.events.filter(e => e.type === 'avoid');
  for (const l of [...S, ...A]) for (const s of sl) assert.ok(l.end <= s.start + H / 4 || l.start >= s.end - H / 4, 'light overlaps sleep');
  for (const a of S) for (const b of A) assert.ok(a.end <= b.start + H / 4 || b.end <= a.start + H / 4, 'seek and avoid clash');
  p.days.forEach((d, i) => { assert.ok(d.end > d.start); if (i) assert.equal(d.start, p.days[i - 1].end, 'gap between days'); });
  for (const e of p.events) assert.ok(Number.isFinite(e.start) && Number.isFinite(e.end));
  const end = p.trip.roundTrip || !p.adapt ? p.trip.home : p.trip.dest;
  assert.equal(show(sl.at(-1).end, end.tz).slice(6), p.trip.wake);
}
export { C, P, trips, via, sane, show };
