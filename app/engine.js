// Builds a light-and-sleep plan for a trip.
//
// Model: the body clock's low point (core temperature minimum) sits about 3 h
// before habitual wake time. Bright light after it moves the clock earlier;
// bright light before it moves the clock later. The clock moves about 1 h a day
// earlier or 1.5 h a day later.
import { H, parseLocal, dayOf, instant, parseHM, offset } from './time.js';

const LOW = 3;              // hours from body low point to wake
const PREP = 1;             // h/day while still at the starting place
const EARLIER = 1, LATER = 1.5;
const AIRPORT = 3;          // be up this long before departure
const NUDGE = 1.5;          // max offset from normal local bedtime after arrival
const CAFFEINE = 8;         // stop this long before bed

const round = t => Math.round(t / (H / 4)) * (H / 4);
const clip = (a, lo, hi) => ({ start: Math.max(a.start, lo), end: Math.min(a.end, hi) });
const hrs = a => (a.end - a.start) / H;

export function validate(trip) {
  const e = {};
  if (!trip.home) e.home = 'Choose where you live from the list.';
  if (!trip.dest) e.dest = 'Choose your destination from the list.';
  const need = ['depart', 'arrive', ...(trip.roundTrip ? ['returnDepart', 'returnArrive'] : [])];
  for (const k of need) if (!trip[k]) e[k] = 'Add a date and time.';
  if (!trip.bed || !trip.wake) e.sleep = 'Add your usual bedtime and wake time.';
  else {
    const d = (parseHM(trip.wake) - parseHM(trip.bed) + 24) % 24;
    if (d < 4 || d > 12) e.sleep = 'Bedtime and wake time should be 4 to 12 hours apart.';
  }
  if (Object.keys(e).length) return e;
  const t = times(trip);
  const leg = (a, b, k) => {
    if (b <= a) e[k] = 'This is before you take off. Use local time where you land.';
    else if (b - a > 60 * H) e[k] = 'This is more than 60 hours after take-off. Check the date.';
  };
  leg(t.dep1, t.arr1, 'arrive');
  if (trip.roundTrip) {
    if (t.dep2 <= t.arr1) e.returnDepart = 'This is before you arrive. Check the date.';
    else if (t.dep2 - t.arr1 > 365 * 24 * H) e.returnDepart = 'Trips can be up to a year long.';
    leg(t.dep2, t.arr2, 'returnArrive');
  }
  return e;
}

export function times(trip) {
  const h = trip.home.tz, d = trip.dest.tz;
  return {
    dep1: parseLocal(trip.depart, h), arr1: parseLocal(trip.arrive, d),
    dep2: trip.roundTrip ? parseLocal(trip.returnDepart, d) : Infinity,
    arr2: trip.roundTrip ? parseLocal(trip.returnArrive, h) : Infinity,
  };
}

// trip.from (day string, optional): earliest day the plan may start.
export function buildPlan(trip) {
  const home = trip.home.tz, dest = trip.dest.tz;
  const t = times(trip);
  const wakeH = parseHM(trip.wake);
  const dur = (wakeH - parseHM(trip.bed) + 24) % 24;
  const stayNights = trip.roundTrip ? dayOf(t.dep2, dest) - dayOf(t.arr1, dest) : Infinity;
  const diff = offset(t.arr1, dest) - offset(t.arr1, home);
  const adapt = trip.strategy !== 'home';

  const depDay = dayOf(t.dep1, home);
  const fromDay = trip.from ? Date.parse(trip.from) / (24 * H) : -Infinity;
  const prep1 = adapt ? Math.max(0, Math.min(trip.prep, depDay - fromDay)) : 0;
  const startDay = depDay - prep1;

  const lowOn = (day, tz) => instant((day * 24 + wakeH) * H, tz) - LOW * H;
  // Signed hours the clock must move to match tz (+ = earlier), via nearest day.
  const gap = (c, tz) => {
    const day = dayOf(c, tz);
    return [-1, 0, 1].map(k => (c - lowOn(day + k, tz)) / H)
      .reduce((a, b) => Math.abs(b) < Math.abs(a) ? b : a);
  };
  const choose = r => { // quicker direction, allowing the long way round
    if (Math.abs(r) < 0.01) return 0;
    const earlier = r > 0 ? r : r + 24, later = r > 0 ? 24 - r : -r;
    return earlier / EARLIER <= later / LATER ? earlier : -later;
  };

  const sleeps = [], light = [], legs = [];
  const window = c => ({ start: c - (dur - LOW) * H, end: c + LOW * H });
  const addSleep = (a, kind, min) => {
    a = { start: round(a.start), end: round(a.end), kind };
    if (hrs(a) >= min) sleeps.push(a);
  };

  if (!adapt) {
    const last = trip.roundTrip ? dayOf(t.arr2, home) + 1 : dayOf(t.arr1, home) + 3;
    for (let d = startDay; d <= last; d++) {
      const w = window(lowOn(d, home));
      addSleep(clip(w, -Infinity, t.dep1 - AIRPORT * H), 'night', 2);
      addSleep(clip(w, t.dep1 + .75 * H, t.arr1 - .75 * H), 'flight', 1.5);
      addSleep(clip(w, t.arr1 + H, t.dep2 - AIRPORT * H), 'night', 2);
      if (trip.roundTrip) {
        addSleep(clip(w, t.dep2 + .75 * H, t.arr2 - .75 * H), 'flight', 1.5);
        addSleep(clip(w, t.arr2 + H, Infinity), 'night', 2);
      }
    }
  } else {
    let c = lowOn(startDay, home);
    addSleep(clip(window(c), -Infinity, t.dep1 - AIRPORT * H), 'night', 2);
    const runLeg = (tz, dep, arr, prep, until) => {
      let r = choose(gap(c, tz));
      const leg = { shift: r, tz, settled: null, residual: 0, cycles: [] };
      legs.push(leg);
      for (let i = 0; i < 420; i++) {
        leg.cycles.push({ t: c, left: r });
        const target = c - r * H; // this cycle's low point once adjusted
        // Nights before leaving follow the shifting body clock.
        if (i > 0 && i <= prep) addSleep(clip(window(c), -Infinity, dep - AIRPORT * H), 'night', 2);
        // From take-off onward, sleep follows local night at the next place.
        addSleep(clip(window(target), dep + .75 * H, arr - .75 * H), 'flight', 1.5);
        const n = Math.max(-NUDGE, Math.min(NUDGE, r)) * H;
        const w = window(target + n);
        addSleep(clip(w, arr + 1.5 * H, until.time - AIRPORT * H), 'night', 1.5);

        if (Math.abs(r) > 0.01) {
          const after = { start: c, end: c + 8 * H }, before = { start: c - 8 * H, end: c };
          const dir = Math.sign(r), isLast = until.stop(target, r, leg);
          // On the day the plan turns towards home, the evening before still
          // belongs to the old leg and the morning after to the new one.
          if (i > 0) light.push({ kind: dir > 0 ? 'avoid' : 'seek', dir, ...before });
          if (!isLast) light.push({ kind: dir > 0 ? 'seek' : 'avoid', dir, ...after });
        } else if (leg.settled === null && target > arr) leg.settled = target;
        if (until.stop(target, r, leg)) break;

        const rate = c + 24 * H < dep ? PREP : r > 0 ? EARLIER : LATER;
        const step = Math.sign(r) * Math.min(Math.abs(r), rate);
        c += (24 - step) * H;
        r -= step;
        if (Math.abs(r) < 0.01) { // re-anchor, which also absorbs clock changes
          c -= gap(c, tz) * H; r = 0;
        }
      }
      leg.residual = r;
    };
    if (trip.roundTrip) {
      const backDay = dayOf(t.dep2, dest);
      let prep2 = 0;
      runLeg(dest, t.dep1, t.arr1, prep1, {
        time: t.dep2,
        stop: (target, r) => {
          const left = backDay - dayOf(target, dest);
          // Only start moving back early if already settled, and never for
          // more than a third of the stay.
          if (left > 0 && Math.abs(r) < 0.01 && target > t.arr1 &&
              left <= Math.min(trip.prep, Math.floor(stayNights / 3))) { prep2 = left; return true; }
          return left <= 0;
        },
      });
      runLeg(home, t.dep2, t.arr2, prep2, { time: Infinity, stop: (x, r) => x > t.arr2 && Math.abs(r) < .01 });
      legs[1].prep = prep2;
    } else {
      runLeg(dest, t.dep1, t.arr1, prep1, { time: Infinity, stop: (x, r) => x > t.arr1 && Math.abs(r) < .01 });
    }
    legs[0].prep = prep1;
  }

  // Sort and remove overlaps.
  sleeps.sort((a, b) => a.start - b.start);
  const nights = [];
  for (const s of sleeps) {
    const p = nights.at(-1);
    if (p && s.start < p.end) { s.start = p.end; if (hrs(s) < 1.5) continue; }
    // No point trying to sleep on the plane soon after waking.
    if (p && s.kind === 'flight' && s.start < p.end + 8 * H) { s.start = p.end + 8 * H; if (hrs(s) < 1.5) continue; }
    nights.push(s);
  }
  // Break up very long waking stretches with a nap on the journey.
  for (const [dep, arr] of [[t.dep1, t.arr1], [t.dep2, t.arr2]]) {
    if (dep === Infinity) continue;
    const i = nights.findIndex(s => s.start > dep);
    if (i < 1 || (nights[i].start - nights[i - 1].end) / H <= 18) continue;
    const start = round(Math.max(dep + H, nights[i - 1].end + 14 * H));
    const end = Math.min(start + 3 * H, arr - .75 * H, nights[i].start - 5 * H);
    if (end - start >= H) nights.splice(i, 0, { start, end: round(end), kind: 'nap' });
  }

  const events = nights.map(s => ({ ...s, type: 'sleep' }));
  const planStart = instant(startDay * 24 * H, home);
  const last = nights.at(-1).end;

  // Light advice only applies while awake: trim around sleep, keep the 3 h
  // closest to the body's low point, where it works best.
  for (const l of light) {
    let parts = [{ start: Math.max(l.start, planStart), end: Math.min(l.end, last) }];
    for (const s of nights) parts = parts.flatMap(p =>
      s.end <= p.start || s.start >= p.end ? [p] :
        [{ start: p.start, end: s.start }, { start: s.end, end: p.end }]);
    parts = parts.filter(p => hrs(p) >= .5);
    if (!parts.length) continue;
    const fromLow = (l.kind === 'seek') === (l.dir > 0); // window lies after low point
    const p = fromLow ? parts[0] : parts.at(-1);
    const start = round(fromLow ? p.start : Math.max(p.start, p.end - 3 * H));
    const end = round(fromLow ? Math.min(p.end, p.start + 3 * H) : p.end);
    events.push({ type: l.kind, start, end });
  }
  nights.forEach((s, i) => {
    const next = nights[i + 1];
    if (!next || next.kind === 'nap') return;
    const stop = next.start - CAFFEINE * H;
    if (stop > s.end + H) events.push({ type: 'caffeine', start: stop, end: stop });
  });
  if (trip.melatonin && adapt) for (const s of nights) {
    const leg = s.start >= t.arr2 ? legs[1] : s.start >= t.arr1 && s.start < t.dep2 ? legs[0] : null;
    // Evening melatonin only helps when the clock must move earlier.
    if (leg && leg.shift > 0 && s.kind === 'night' && (!leg.settled || s.end < leg.settled))
      events.push({ type: 'melatonin', start: s.start - H / 2, end: s.start - H / 2 });
  }
  events.push({ type: 'flight', start: t.dep1, end: t.arr1, leg: 1 });
  if (trip.roundTrip) events.push({ type: 'flight', start: t.dep2, end: t.arr2, leg: 2 });
  events.sort((a, b) => a.start - b.start || a.end - b.end);

  // One row per local calendar day at each place. Clocks switch at take-off.
  const segs = [{ place: trip.home, from: planStart, to: t.dep1 },
    { place: trip.dest, from: t.dep1, to: Math.min(t.dep2, trip.roundTrip ? Infinity : last) }];
  if (trip.roundTrip) segs.push({ place: trip.home, from: t.dep2, to: Math.max(last, t.arr2) });
  const days = [];
  segs.forEach((g, seg) => {
    for (let d = dayOf(g.from, g.place.tz); d <= dayOf(g.to - 1, g.place.tz); d++) {
      const s = instant(d * 24 * H, g.place.tz), e = instant((d + 1) * 24 * H, g.place.tz);
      const day = { day: d, seg, place: g.place, start: Math.max(s, g.from), end: Math.min(e, g.to) };
      const ev = events.filter(x => x.start < day.end && (x.end > day.start || x.start >= day.start));
      const has = k => ev.some(x => x.type === k);
      day.phase = has('flight') || day.end === t.dep1 || day.end === t.dep2 ? 'travel' : !adapt ? 'home' : has('seek') || has('avoid') ?
        (seg === 0 || (seg === 1 && legs[1] && legs[1].prep && d >= dayOf(t.dep2, dest) - legs[1].prep) ? 'prepare' : 'adjust') : 'settled';
      days.push(day);
    }
  });
  return { trip, times: t, diff, stayNights, legs, events, days, adapt };
}

export const eventsOn = (plan, day) => plan.events.filter(e =>
  e.start < day.end && (e.end > day.start || e.start >= day.start));
