// Rebuilds the plan at every 7 hours of a trip, with a range of delays.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan, validate, replan, times } from '../app/engine.js';
import { H } from '../app/time.js';
import { trips, via, sane, show } from './trips.js';
const all = Object.entries({ ...trips, ...via });
const lowAt = (p, now) => p.legs.flatMap(l => l?.cycles ?? []).findLast(c => c.t <= now)?.t;
const later = (s, h) => new Date(Date.parse(s + ':00Z') + h * H).toISOString().slice(0, 16);
export const changes = (strategy, half) => { for (const [name, base] of all.filter((_, i) => i % 2 === half))
  test(`flights changed at any point: ${name} ${strategy}`, () => {
    const trip = { ...base, strategy }, old = buildPlan(trip), t = times(trip);
    for (let now = old.days[0].start - 30 * H; now < (trip.roundTrip ? t.arr2 : t.arr1); now += 7 * H) for (const delay of [0, 5, 26, 24 * 9]) {
      const going = now < t.arr1, next = { ...trip };
      for (const k of going ? ['depart', 'arrive'] : ['returnDepart', 'returnArrive']) next[k] = later(trip[k], delay);
      const gone = now >= (going ? t.dep1 : t.dep2);
      if (gone) next[going ? 'depart' : 'returnDepart'] = trip[going ? 'depart' : 'returnDepart'];
      if (delay && (going ? next.stops : next.returnStops)?.length) { // rebooked onto a direct flight
        if (gone) continue;
        next.stops = []; next.returnStops = [];
      }
      if (Object.keys(validate(next)).length) continue;
      try {
        const r = JSON.parse(JSON.stringify(replan(trip, next, now))), p = buildPlan(r);
        sane(p);
        if (r.anchor) assert.ok(p.days[0].start <= now && p.days[0].end > now - 24 * H, 'starts today');
        if (r.anchor && strategy === 'adapt' && lowAt(old, now)) // body clock carries over
          assert.equal((p.legs.find(Boolean).cycles[0].t - lowAt(old, now)) % (24 * H), 0, 'body clock jumped');
        // Nothing changed, so what's ahead shouldn't either.
        if (!delay && strategy === 'adapt' && r.anchor) {
          const ahead = q => q.events.filter(e => e.type === 'sleep' && e.start > now + 24 * H).map(e => `${show(e.start, 'UTC')} ${e.kind}`);
          assert.deepEqual(ahead(p), ahead(old));
        }
        sane(buildPlan(replan(r, r, now + 20 * H))); // and again a day later
      } catch (e) { throw new Error(`${show(now, trip.home.tz)} +${delay}: ${e.message}`); }
    }
  }); };
