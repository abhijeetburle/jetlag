// Builds a light-and-sleep plan for a trip.
//
// Model: the body clock's low point (core temperature minimum) sits about 3 h
// before habitual wake time (longer for early birds, shorter for night owls:
// Baehr, Revelle & Eastman 2000). Bright light after it moves the clock earlier;
// bright light before it moves the clock later. The clock moves about 1 h a day
// earlier or 1.5 h a day later.
import { H, parseLocal, dayOf, instant, parseHM, offset } from './time.js';

const LOWS = { early: 3.5, middle: 3, late: 2.5 }; // hours from body low point to wake
const PREP = 1;             // h/day while still at the starting place
const EARLIER = 1, LATER = 1.5;
const RETURN_PREP = 3;      // most days of a stay spent moving back
const AIRPORT = 3;          // be up this long before departure
const NUDGE = 1.5;          // max offset from normal local bedtime after arrival
const CAFFEINE = 8;         // stop this long before bed

const round = t => Math.round(t / (H / 4)) * (H / 4);
const clip = (a, lo, hi) => ({ start: Math.max(a.start, lo), end: Math.min(a.end, hi) });
const hrs = a => (a.end - a.start) / H;

// Quicker way to move the clock by r hours, allowing the long way round.
function choose(r) {
  if (Math.abs(r) < 0.01) return 0;
  const earlier = r > 0 ? r : r + 24, later = r > 0 ? 24 - r : -r;
  return earlier / EARLIER <= later / LATER ? earlier : -later;
}
// Hours the body clock must move for this trip (+ = earlier).
export function shiftFor(home, dest, t) {
  const d = offset(t, dest.tz) - offset(t, home.tz);
  return choose(((d + 36) % 24) - 12);
}
// Days to start adjusting before leaving. Up to 3 hours can be done fully at
// home; beyond that, one more day per 3 hours, since bedtimes soon get too odd
// to live with. Never longer than the stay itself.
export function autoPrep(trip) {
  const t = trip.depart ? parseLocal(trip.depart, trip.home.tz) : Date.now();
  const n = Math.abs(shiftFor(trip.home, trip.dest, t));
  const days = Math.min(7, Math.ceil(n <= 3 ? n : 3 + (n - 3) / 3));
  const nights = trip.roundTrip && trip.arrive && trip.returnDepart
    ? Math.round((Date.parse(trip.returnDepart.slice(0, 10)) - Date.parse(trip.arrive.slice(0, 10))) / (24 * H)) : Infinity;
  return Math.max(0, Math.min(days, nights));
}
// Days actually used: never more than it takes to adjust fully.
export function prepDays(trip) {
  if (trip.prep === 'auto') return autoPrep(trip);
  return Math.min(trip.prep, Math.ceil(Math.abs(shiftFor(trip.home, trip.dest, parseLocal(trip.depart, trip.home.tz)))));
}

export function sleepError(bed, wake) {
  if (!bed || !wake) return 'Add your usual bedtime and wake time.';
  const d = (parseHM(wake) - parseHM(bed) + 24) % 24;
  if (d < 4 || d > 12) return 'Bedtime and wake time should be 4 to 12 hours apart.';
}

export function validate(trip) {
  const e = {};
  if (!trip.home) e.home = 'Choose where you live from the list.';
  if (!trip.dest) e.dest = 'Choose your destination from the list.';
  const need = ['depart', 'arrive', ...(trip.roundTrip ? ['returnDepart', 'returnArrive'] : [])];
  for (const k of need) if (!trip[k]) e[k] = 'Add a date and time.';
  const sleep = sleepError(trip.bed, trip.wake);
  if (sleep) e.sleep = sleep;
  for (const [pre, stops, on] of [['out', trip.stops, true], ['back', trip.returnStops, trip.roundTrip]])
    if (on) (stops ?? []).forEach((s, i) => {
      if (!s.city) e[`${pre}-${i}-city`] = 'Choose the layover city from the list.';
      for (const k of ['arrive', 'depart']) if (!s[k]) e[`${pre}-${i}-${k}`] = 'Add a date and time.';
    });
  if (Object.keys(e).length) return e;
  const t = times(trip);
  const journey = (flights, pre, last) => flights.forEach((f, i) => {
    const land = i === flights.length - 1 ? last : `${pre}-${i}-arrive`;
    if (f.end <= f.start) e[land] = 'This is before you take off. Use local time where you land.';
    else if (f.end - f.start > 60 * H) e[land] = 'This is more than 60 hours after take-off. Check the date.';
    const next = flights[i + 1];
    if (!next) return;
    if (next.start <= f.end) e[`${pre}-${i}-depart`] = 'This is before you land here. Check the date.';
    else if (next.start - f.end > 48 * H) e[`${pre}-${i}-depart`] = 'Layovers can be up to 48 hours. Plan a longer stop as its own trip.';
  });
  journey(t.out, 'out', 'arrive');
  if (trip.roundTrip) {
    if (t.dep2 <= t.arr1) e.returnDepart = 'This is before you arrive. Check the date.';
    else if (t.dep2 - t.arr1 > 365 * 24 * H) e.returnDepart = 'Trips can be up to a year long.';
    journey(t.back, 'back', 'returnArrive');
  }
  return e;
}

// Flights in order, from take-off to landing, for one direction.
function flightsOf(from, depart, stops, to, arrive) {
  const out = []; let place = from, off = depart;
  for (const s of stops ?? []) {
    out.push({ from: place, to: s.city, start: parseLocal(off, place.tz), end: parseLocal(s.arrive, s.city.tz) });
    place = s.city; off = s.depart;
  }
  out.push({ from: place, to, start: parseLocal(off, place.tz), end: parseLocal(arrive, to.tz) });
  return out;
}

export function times(trip) {
  const out = flightsOf(trip.home, trip.depart, trip.stops, trip.dest, trip.arrive);
  const back = trip.roundTrip ? flightsOf(trip.dest, trip.returnDepart, trip.returnStops, trip.home, trip.returnArrive) : [];
  return { out, back, dep1: out[0].start, arr1: out.at(-1).end,
    dep2: back[0]?.start ?? Infinity, arr2: back.at(-1)?.end ?? Infinity };
}

// Flights changed part-way through: keep the body clock where the old plan had
// got to by `now`, and plan onward from there. `next` is the edited trip.
export function replan(trip, next, now) {
  const { anchor: _, ...fresh } = next;
  const today = new Date(dayOf(now, trip.home.tz) * 24 * H).toISOString().slice(0, 10);
  const plan = buildPlan(trip), t = times(next);
  const started = now >= plan.days[0].start, before = now < t.dep1;
  const from = !started && trip.from ? trip.from : today;
  if (!started || (before && t.dep1 - now > (prepDays(next) + 2) * 24 * H)) return { ...fresh, from };
  const cycles = plan.legs.flatMap((l, i) => l ? l.cycles.map(c => ({ ...c, leg: l, back: i === 1 })) : []);
  let cur = cycles.findLast(c => c.t <= now), low;
  if (cur) {
    low = cur.t;
    // Past the last planned cycle the clock just repeats daily.
    if (cur === cycles.at(-1)) while (low + 24 * H <= now) low += 24 * H;
  }
  else if (plan.adapt && before) return { ...fresh, from };
  else { // staying on home time, so the clock never moved
    low = plan.lowOn(dayOf(now, trip.home.tz), trip.home.tz);
    if (low > now) low -= 24 * H;
  }
  const slept = plan.events.findLast(e => e.type === 'sleep' && e.start <= now);
  return { ...fresh, from: trip.from, anchor: { at: now, low, back: !!cur?.back, total: cur ? cur.leg.total : 0,
    slept: slept && { start: slept.start, end: slept.end, kind: slept.kind, at: slept.at } } };
}

// trip.from (day string, optional): earliest day the plan may start.
export function buildPlan(trip) {
  const home = trip.home.tz, dest = trip.dest.tz;
  const t = times(trip);
  const LOW = LOWS[trip.type] ?? LOWS.middle;
  const wakeH = parseHM(trip.wake);
  const dur = (wakeH - parseHM(trip.bed) + 24) % 24;
  const stayNights = trip.roundTrip ? dayOf(t.dep2, dest) - dayOf(t.arr1, dest) : Infinity;
  const diff = offset(t.arr1, dest) - offset(t.arr1, home);
  const adapt = trip.strategy !== 'home';
  // Set when the plan was rebuilt part-way through a trip.
  const anchor = trip.anchor, prep = prepDays(trip);
  const returning = !!anchor && (anchor.at >= t.dep2 || (anchor.back && t.dep2 - anchor.at <= (RETURN_PREP + 2) * 24 * H));
  const placeAt = x => x >= t.dep1 && x < t.dep2 ? trip.dest : trip.home; // clocks switch at take-off

  const depDay = dayOf(t.dep1, home);
  const fromDay = trip.from ? Date.parse(trip.from) / (24 * H) : -Infinity;
  const prep1 = adapt ? Math.max(0, Math.min(prep, depDay - fromDay)) : 0;
  const startDay = anchor ? dayOf(anchor.at, home) - 1 : depDay - prep1;
  const lastOff = anchor ? [t.dep1, t.dep2].findLast(x => x <= anchor.at) ?? -Infinity : 0;
  const planStart = anchor ? Math.max(lastOff, instant(dayOf(anchor.at, placeAt(anchor.at).tz) * 24 * H, placeAt(anchor.at).tz))
    : instant(startDay * 24 * H, home);

  const lowOn = (day, tz) => instant((day * 24 + wakeH) * H, tz) - LOW * H;
  // Signed hours the clock must move to match tz (+ = earlier), via nearest day.
  const gap = (c, tz) => {
    const day = dayOf(c, tz);
    return [-1, 0, 1].map(k => (c - lowOn(day + k, tz)) / H)
      .reduce((a, b) => Math.abs(b) < Math.abs(a) ? b : a);
  };

  const sleeps = [], light = [], legs = [];
  const window = c => ({ start: c - (dur - LOW) * H, end: c + LOW * H });
  const addSleep = (a, kind, min, extra) => {
    a = { start: round(a.start), end: round(a.end), kind, ...extra };
    if (hrs(a) >= min) sleeps.push(a);
  };
  // Sleep on each flight, and on the ground if a layover is long enough.
  const addTravel = (w, flights) => flights.forEach((f, i) => {
    addSleep(clip(w, f.start + .75 * H, f.end - .75 * H), 'flight', 1.5, { night: w.end });
    const next = flights[i + 1];
    if (next) addSleep(clip(w, f.end + 1.5 * H, next.start - AIRPORT * H), 'layover', 3, { night: w.end, at: f.to });
  });

  if (!adapt) {
    const last = trip.roundTrip ? dayOf(t.arr2, home) + 1 : dayOf(t.arr1, home) + 3;
    for (let d = startDay; d <= last; d++) {
      const w = window(lowOn(d, home));
      addSleep(clip(w, -Infinity, t.dep1 - AIRPORT * H), 'night', 2);
      addTravel(w, t.out);
      addSleep(clip(w, t.arr1 + H, t.dep2 - AIRPORT * H), 'night', 2);
      if (trip.roundTrip) {
        addTravel(w, t.back);
        addSleep(clip(w, t.arr2 + H, Infinity), 'night', 2);
      }
    }
  } else {
    let c = anchor ? anchor.low : lowOn(startDay, home);
    addSleep(clip(window(c), -Infinity, (returning ? t.dep2 : t.dep1) - AIRPORT * H), 'night', 2);
    const runLeg = (tz, flights, prep, until) => {
      const dep = flights[0].start, arr = flights.at(-1).end, back = flights === t.back;
      let r = choose(gap(c, tz));
      const kept = anchor && anchor.back === back ? Math.abs(anchor.total) : 0;
      const leg = { shift: r, total: kept > Math.abs(r) ? Math.sign(anchor.total) * kept : r, tz, settled: null, residual: 0, cycles: [] };
      legs[back ? 1 : 0] = leg;
      for (let i = 0; i < 420; i++) {
        leg.cycles.push({ t: c, left: r });
        const target = c - r * H; // this cycle's low point once adjusted
        // Nights before leaving follow the shifting body clock.
        if (i > 0 && i <= prep) addSleep(clip(window(c), -Infinity, dep - AIRPORT * H), 'night', 2);
        // From take-off onward, sleep follows local night at the next place.
        addTravel(window(target), flights);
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
    const prepOut = anchor ? Infinity : prep1;
    if (returning) {
      legs[0] = null;
      runLeg(home, t.back, Infinity, { time: Infinity, stop: (x, r) => x > t.arr2 && Math.abs(r) < .01 });
      legs[1].prep = Infinity;
    } else if (trip.roundTrip) {
      const backDay = dayOf(t.dep2, dest);
      let prep2 = 0;
      runLeg(dest, t.out, prepOut, {
        time: t.dep2,
        stop: (target, r) => {
          const left = backDay - dayOf(target, dest);
          // Only start moving back early if already settled, and never for
          // more than a third of the stay.
          if (left > 0 && Math.abs(r) < 0.01 && target > t.arr1 &&
              left <= Math.min(prep, RETURN_PREP, Math.floor(stayNights / 3))) { prep2 = left; return true; }
          return left <= 0;
        },
      });
      runLeg(home, t.back, prep2, { time: Infinity, stop: (x, r) => x > t.arr2 && Math.abs(r) < .01 });
      legs[1].prep = prep2;
    } else {
      runLeg(dest, t.out, prepOut, { time: Infinity, stop: (x, r) => x > t.arr1 && Math.abs(r) < .01 });
    }
    if (legs[0]) legs[0].prep = prepOut;
  }

  // The night already slept stays as it was.
  const slept = anchor?.slept;
  if (slept) {
    for (let i = sleeps.length; i--;) if (sleeps[i].start < slept.end) sleeps.splice(i, 1);
    sleeps.push({ ...slept });
  }

  // Sort and remove overlaps.
  sleeps.sort((a, b) => a.start - b.start);
  const nights = [];
  for (const s of sleeps) {
    const p = nights.at(-1);
    if (p && s.start < p.end) { s.start = p.end; if (hrs(s) < 1.5) continue; }
    // No point trying to sleep on the plane soon after waking.
    // A night split by a connection carries on, though.
    if (p && s.kind !== 'night' && !(s.night && s.night === p.night) && s.start < p.end + 8 * H) { s.start = p.end + 8 * H; if (hrs(s) < 1.5) continue; }
    nights.push(s);
  }
  // Break up very long waking stretches with a nap on the journey.
  for (const flights of [t.out, t.back]) {
    if (!flights.length) continue;
    const dep = flights[0].start, arr = flights.at(-1).end;
    for (let i = 1; i < nights.length; i++) {
      const a = nights[i - 1], b = nights[i];
      if (b.start <= dep || a.end >= arr || (b.start - a.end) / H <= 18) continue;
      for (const f of flights) {
        const start = round(Math.max(f.start + H, a.end + (flights.length > 1 ? 10 : 14) * H));
        const end = round(Math.min(start + 3 * H, f.end - .75 * H, b.start - 5 * H));
        if (end - start < H) continue;
        nights.splice(i++, 0, { start, end, kind: 'nap' });
        break;
      }
    }
  }
  const past = s => s.end <= planStart;
  while (nights.length > 1 && past(nights[0])) nights.shift();

  const events = nights.map(s => ({ ...s, type: 'sleep' }));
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
  for (const flights of [t.out, t.back]) flights.forEach((f, i) => {
    if (f.end > planStart) events.push({ type: 'flight', ...f, first: i === 0, last: i === flights.length - 1 });
  });
  events.sort((a, b) => a.start - b.start || a.end - b.end);

  // One row per local calendar day at each place. Clocks switch at take-off.
  const segs = [{ place: trip.home, from: planStart, to: t.dep1 },
    { place: trip.dest, from: Math.max(planStart, t.dep1), to: Math.min(t.dep2, trip.roundTrip ? Infinity : Math.max(last, t.arr1)) }];
  if (trip.roundTrip) segs.push({ place: trip.home, from: Math.max(planStart, t.dep2), to: Math.max(last, t.arr2) });
  const flying = d => [[t.dep1, t.arr1], [t.dep2, t.arr2]].some(([a, b]) => a <= d.end && b > d.start);
  const days = [];
  segs.forEach((g, seg) => {
    if (g.to <= g.from) return;
    for (let d = dayOf(g.from, g.place.tz); d <= dayOf(g.to - 1, g.place.tz); d++) {
      const s = instant(d * 24 * H, g.place.tz), e = instant((d + 1) * 24 * H, g.place.tz);
      const day = { day: d, seg, place: g.place, start: Math.max(s, g.from), end: Math.min(e, g.to) };
      const ev = events.filter(x => x.start < day.end && (x.end > day.start || x.start >= day.start));
      const has = k => ev.some(x => x.type === k);
      day.phase = flying(day) ? 'travel' : !adapt ? 'home' : has('seek') || has('avoid') ?
        (seg === 0 || (seg === 1 && legs[1] && legs[1].prep && d >= dayOf(t.dep2, dest) - legs[1].prep) ? 'prepare' : 'adjust') : 'settled';
      days.push(day);
    }
  });
  return { trip, times: t, diff, stayNights, legs, events, days, adapt, lowOn };
}

export const eventsOn = (plan, day) => plan.events.filter(e =>
  e.start < day.end && (e.end > day.start || e.start >= day.start));
