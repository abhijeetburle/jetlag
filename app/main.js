import { buildPlan, validate, sleepError, autoPrep, prepDays, shiftFor, eventsOn, replan, times } from './engine.js';
import { H, wall, dayOf, offset } from './time.js';
import { search, deviceCity } from './cities.js';
import { toICS } from './calendar.js';

const app = document.getElementById('app'), status = document.getElementById('status');
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const read = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { say('This browser is blocking storage, so changes can’t be saved.'); return false; } };

/* ---------- Trips ---------- */
const TRIPS = 'jetlag-trips';
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
// Current and planned trips, soonest first.
const load = () => read(TRIPS) ?? [];
const save = t => write(TRIPS, [...load().filter(x => x.id !== t.id), t].sort((a, b) => a.depart.localeCompare(b.depart)));
const drop = id => write(TRIPS, load().filter(x => x.id !== id));
const problems = t => { try { return Object.keys(validate(t)).length > 0; } catch { return true; } };
// A trip's plan waits for the one before it to finish, so they never disagree.
function planned(trip) {
  const before = trip.anchor ? null : load().filter(x => x.id !== trip.id && x.depart < trip.depart).at(-1);
  if (!before) return trip;
  const free = isoDay(dayOf(buildPlan(planned(before)).days.at(-1).end, trip.home.tz) + 1);
  return !trip.from || free > trip.from ? { ...trip, from: free, after: before.dest.name } : trip;
}
const isoDay = d => new Date(d * 24 * H).toISOString().slice(0, 10);
// Flights can't overlap those of another trip.
function clash(t) {
  const span = x => { const k = times(x); return [k.dep1, x.roundTrip ? k.arr2 : k.arr1]; }, [a, b] = span(t);
  const hit = load().find(x => { if (x.id === t.id) return false; const [c, d] = span(x); return a < d && c < b; });
  if (!hit) return {};
  const first = a >= span(hit)[0] && $('depart') ? 'depart' : t.roundTrip ? 'returnArrive' : 'arrive';
  return { [first]: `This overlaps your ${hit.dest.name} trip, ${dates(hit)}.` };
}

// Home and sleep times are kept apart from the trip, so they outlive it.
const PREFS = 'jetlag-settings';
let onSettings = () => {}; // whatever is on screen reacts to a changed setting
function settings() {
  const p = read(PREFS) ?? load()[0] ?? {};
  return { home: p.home?.tz ? p.home : deviceCity(), bed: p.bed || '23:00', wake: p.wake || '07:00', type: p.type || 'middle' };
}
const saveSettings = p => write(PREFS, p);
// Carries a changed setting into every trip. Returns any whose flights no longer work.
function spread(p) {
  return load().filter(trip => {
    const next = { ...trip, ...p };
    if (next.home.tz !== trip.home.tz) { delete next.anchor; delete next.earlier; next.from = today(next.home.tz); }
    if (problems(next)) return true;
    save(next);
  }).map(trip => ({ ...trip, ...p, anchor: undefined, earlier: undefined }));
}
let sayTimer;
function say(msg) { status.textContent = msg; clearTimeout(sayTimer); sayTimer = setTimeout(() => status.textContent = '', 6000); }

const clock = (t, tz) => new Intl.DateTimeFormat(undefined, { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(t);
const dayText = (d, o) => new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', ...o }).format(d * 24 * H);
const hm = s => clock(Date.parse(`1970-01-01T${s}:00Z`), 'UTC'); // "23:00" as this phone writes it
const long = d => dayText(d, { weekday: 'long', day: 'numeric', month: 'long' });
const short = d => dayText(d, { day: 'numeric', month: 'short' });
const hoursText = n => { const a = Math.abs(n), w = Math.floor(a), f = { 0.25: '¼', 0.5: '½', 0.75: '¾' }[a - w] ?? ''; return `${w || ''}${f} ${a <= 1 ? 'hour' : 'hours'}`; };

/* ---------- Trip form ---------- */
const KEYS = { out: { depart: 'depart', arrive: 'arrive', stops: 'stops' }, back: { depart: 'returnDepart', arrive: 'returnArrive', stops: 'returnStops' } };
const $ = id => document.getElementById(id);
const copy = x => JSON.parse(JSON.stringify(x));
const errorFor = k => `<div class="error" data-error="${k}"></div>`;
const cityField = (id, label, city, hint = '') => `<div class="field"><label for="${id}">${label}</label>
  <input id="${id}" autocomplete="off" autocapitalize="words" spellcheck="false" placeholder="Type a city" value="${esc(city?.name ?? '')}" aria-describedby="${id}-note">
  <div id="${id}-list"></div><div id="${id}-note" class="hint">${hint}</div>${errorFor(id)}</div>`;
const timeField = (id, value) => `<div class="field"><label for="${id}"></label><input id="${id}" type="datetime-local" value="${esc(value ?? '')}">${errorFor(id)}</div>`;

function wireCity(id, set) {
  const input = $(id), list = $(id + '-list');
  let chosen = !!input.value;
  const choose = c => { chosen = true; input.value = c.name; list.innerHTML = ''; $(id + '-note').textContent = `${c.country}, now ${clock(Date.now(), c.tz)}`; settle(id); set(c); };
  input.oninput = () => {
    if (chosen) set(null);
    chosen = false;
    const found = search(input.value);
    list.innerHTML = found.length ? `<ul class="options">${found.map((c, i) => `<li><button type="button" data-i="${i}">${esc(c.name)} <span class="soft">${esc(c.country)}</span></button></li>`).join('')}</ul>`
      : input.value.trim().length > 1 ? '<p class="hint">No match. Try the nearest big city.</p>' : '';
    list.querySelectorAll('button').forEach(b => b.onclick = () => choose(found[b.dataset.i]));
  };
  input.onkeydown = e => { const f = search(input.value)[0]; if (e.key === 'Enter' && !chosen && f) { e.preventDefault(); choose(f); } };
  input.onfocus = () => input.select();
}

// One direction's flights: take-off, any layovers, landing. Edits go straight into `t`.
function journey(box, t, pre, shift) {
  const k = KEYS[pre], stops = t[k.stops] ??= [];
  const draw = () => {
    box.innerHTML = timeField(k.depart, t[k.depart]) + stops.map((s, i) => `<div class="stop" role="group" aria-label="Layover ${i + 1}">
      ${cityField(`${pre}-${i}-city`, stops.length > 1 ? `Layover ${i + 1}` : 'Layover', s.city)}
      ${timeField(`${pre}-${i}-arrive`, s.arrive)}${timeField(`${pre}-${i}-depart`, s.depart)}
      <button type="button" class="text" data-remove="${i}">Remove this layover</button></div>`).join('')
      + (stops.length < 3 ? '<button type="button" class="text" data-add>Add a layover</button>' : '') + timeField(k.arrive, t[k.arrive]);
    stops.forEach((s, i) => wireCity(`${pre}-${i}-city`, c => { s.city = c; label(); }));
    box.querySelectorAll('[data-remove]').forEach(b => b.onclick = () => { stops.splice(+b.dataset.remove, 1); draw(); box.querySelector('[data-add]').focus(); });
    const add = box.querySelector('[data-add]');
    if (add) add.onclick = () => { stops.push({ city: null, arrive: '', depart: '' }); draw(); $(`${pre}-${stops.length - 1}-city`).focus(); };
    const slots = [[k.depart, t, k.depart], ...stops.flatMap((s, i) => [[`${pre}-${i}-arrive`, s, 'arrive'], [`${pre}-${i}-depart`, s, 'depart']]), [k.arrive, t, k.arrive]];
    slots.forEach(([id, obj, key], i) => $(id).onchange = e => {
      const was = obj[key], landing = slots[i + 1];
      obj[key] = e.target.value;
      if (!landing || !obj[key]) return;
      const [nid, nobj, nkey] = landing;
      if (!nobj[nkey]) nobj[nkey] = obj[key]; // saves scrolling through the date picker
      else if (shift && was && i % 2 === 0) nobj[nkey] = new Date(Date.parse(nobj[nkey] + 'Z') + Date.parse(obj[key] + 'Z') - Date.parse(was + 'Z')).toISOString().slice(0, 16);
      $(nid).value = nobj[nkey]; settle(nid);
    });
    label();
  };
  const label = () => {
    const [from, to] = pre === 'out' ? [t.home, t.dest] : [t.dest, t.home];
    const set = (id, text) => box.querySelector(`label[for="${id}"]`).textContent = text;
    const at = (c, other) => c ? `${c.name} time` : other;
    set(k.depart, `Take-off, ${at(from, pre === 'out' ? 'home time' : 'destination time')}`);
    stops.forEach((s, i) => { set(`${pre}-${i}-arrive`, `Landing, ${at(s.city, 'local time there')}`); set(`${pre}-${i}-depart`, `Next take-off, ${at(s.city, 'local time there')}`); });
    set(k.arrive, `Landing, ${at(to, pre === 'out' ? 'destination time' : 'home time')}`);
  };
  draw();
  return label;
}

// Shows what's wrong beside each field; true when there is nothing to fix.
function check(t) {
  let err = validate(t), first;
  if (!Object.keys(err).length) err = clash(t);
  app.querySelectorAll('[data-error]').forEach(x => {
    const k = x.dataset.error;
    x.textContent = err[k] ?? '';
    if ($(k)?.matches('input')) $(k).setAttribute('aria-invalid', k in err);
    if (k in err) first ??= $(k === 'home' ? 'change-home' : k);
  });
  first?.focus();
  return !Object.keys(err).length;
}

// A complaint goes away as soon as its field is touched.
function settle(id) {
  const x = app.querySelector(`[data-error="${id}"]`);
  if (x) x.textContent = '';
  $(id)?.removeAttribute('aria-invalid');
}
let dirty = false; // unsaved typing on screen
for (const type of ['input', 'change']) app.addEventListener(type, e => { dirty = true; settle(e.target.id); });

const today = tz => isoDay(dayOf(Date.now(), tz));
const daysText = n => `${n} ${n === 1 ? 'day' : 'days'}`;

function showForm(trip) {
  clearInterval(tick); dirty = false;
  const adding = !trip;
  const t = { dest: null, roundTrip: true, prep: 'auto', melatonin: false, strategy: 'adapt', ...settings(), ...copy(trip ?? {}) };
  const option = (v, l, now) => `<option value="${v}" ${v === String(now) ? 'selected' : ''}>${l}</option>`;
  app.innerHTML = `<h1>${trip ? 'Edit your trip' : 'Add a trip'}</h1>
  <p class="soft">Enter your flights to get a day-by-day plan for sleep and light, both ways.</p>
  <form novalidate>
    <fieldset><legend>Going</legend>
      <div><div class="from"><span id="from"></span><button type="button" class="text" id="change-home" aria-label="Change home">Change</button></div>${errorFor('home')}</div>
      ${cityField('dest', 'Destination', t.dest)}
      <div class="journey" id="out"></div>
    </fieldset>
    <fieldset><legend>Coming back</legend>
      <div class="check"><input type="checkbox" id="roundTrip" ${t.roundTrip ? 'checked' : ''}><label for="roundTrip">Plan my return too</label></div>
      <div class="journey" id="back"></div>
    </fieldset>
    <fieldset><legend>Adjusting</legend>
      <div class="from"><span id="sleep"></span><button type="button" class="text" id="change-sleep" aria-label="Change sleep times">Change</button></div>
      <div class="field"><label for="prep">Start adjusting before you leave</label>
        <select id="prep">${option('auto', 'Automatic', t.prep)}${option('0', 'Not before I fly', t.prep)}${[1, 2, 3, 4, 5, 6, 7].map(n => option(String(n), daysText(n) + ' before', t.prep)).join('')}</select>
        <div class="hint" id="prep-note"></div></div>
      <div class="check"><input type="checkbox" id="melatonin" ${t.melatonin ? 'checked' : ''}><label for="melatonin">Include melatonin times</label>
        <div class="hint">Ask a doctor or pharmacist first, especially if you are pregnant, have epilepsy or take other medicine. Some countries require a prescription.</div></div>
    </fieldset>
    <div class="actions" style="margin-top:0"><button class="primary">${trip ? 'Save changes' : 'Make my plan'}</button>
    ${trip || adding ? '<button type="button" class="secondary" id="cancel">Cancel</button>' : ''}${trip ? '<button type="button" class="secondary" id="remove">Delete trip</button>' : ''}</div>
  </form>`;
  const labels = ['out', 'back'].map(pre => journey($(pre), t, pre));
  const relabel = () => { $('from').textContent = t.home ? `From ${t.home.name}, your home` : 'Home isn’t set yet'; labels.forEach(f => f());
    $('sleep').textContent = `You sleep ${hm(t.bed)} to ${hm(t.wake)}`; advise(); };
  // Says what the chosen number of days means for this route.
  const advise = () => {
    const pick = $('prep').value, auto = $('prep').options[0];
    auto.textContent = 'Automatic'; $('prep-note').textContent = pick === 'auto' ? 'Worked out from the time difference once you choose a destination.' : 'Your bedtime moves by 1 hour each day.';
    if (!t.home || !t.dest) return;
    const best = autoPrep(t), shift = shiftFor(t.home, t.dest, t.depart ? Date.parse(t.depart + 'Z') : Date.now());
    auto.textContent = `Automatic: ${best ? daysText(best) + ' before' : 'not needed'}`;
    if (!shift) { $('prep-note').textContent = `${t.dest.name} is on the same time as home, so there’s nothing to adjust.`; return; }
    const n = Math.min(pick === 'auto' ? best : +pick, Math.abs(shift)), way = shift > 0 ? 'earlier' : 'later';
    $('prep-note').textContent = `Your body clock needs to move ${hoursText(shift)} ${way}. ` + (n ? `Your bedtime moves 1 hour each day, so by take-off it’s about ${hoursText(n)} ${way} than usual.` : 'You’ll do all of it after you land.')
      + (t.roundTrip && n ? ' Coming back, you start up to 3 days before, if your stay is long enough.' : '');
  };
  $('prep').onchange = advise;
  for (const k of ['out', 'back']) $(k).addEventListener('change', advise);
  relabel();
  onSettings = p => { Object.assign(t, p); if (p.home) settle('home'); relabel(); };
  $('change-home').onclick = () => openSettings('home-city');
  $('change-sleep').onclick = () => openSettings('bed');
  wireCity('dest', c => { t.dest = c; relabel(); });
  const sync = () => { t.roundTrip = $('roundTrip').checked; $('back').hidden = !t.roundTrip; advise(); };
  $('roundTrip').onchange = sync; sync();
  if (trip || adding) $('cancel').onclick = () => showMain(trip?.id);
  if (trip) $('remove').onclick = () => { if (confirm('Delete this trip and its plan? This can’t be undone.') && drop(trip.id)) { open = null; showMain(); } };
  app.querySelector('form').onsubmit = e => {
    e.preventDefault();
    const next = { ...t, id: t.id ?? newId(), prep: $('prep').value === 'auto' ? 'auto' : +$('prep').value, melatonin: $('melatonin').checked };
    if (!check(next)) return;
    // Preparation can't start in the past, but a later edit must not drop days already done.
    if (!trip || trip.depart !== next.depart || trip.home.tz !== next.home.tz || !trip.from) next.from = today(next.home.tz);
    // A plan rebuilt mid-trip stays that way unless something it rests on changes.
    const basis = x => JSON.stringify([x.home, x.dest, x.depart, x.arrive, x.stops ?? [], x.roundTrip, x.returnDepart, x.returnArrive, x.returnStops ?? [], x.prep]);
    if (trip && basis(trip) !== basis(next)) { delete next.anchor; delete next.earlier; }
    saveSettings({ home: next.home, bed: next.bed, wake: next.wake, type: next.type });
    save(next); open = null; showPlan(next); scrollTo(0, 0);
    // Asks the browser not to clear this app's data when space runs low.
    if (matchMedia('(display-mode: standalone)').matches) navigator.storage?.persist?.();
  };
}

/* ---------- Changed flights ---------- */
const finished = trip => { const t = times(trip); return Date.now() >= (trip.roundTrip ? t.arr2 : t.arr1); };
function showChange(trip) {
  clearInterval(tick); dirty = false;
  const t = copy(trip), going = Date.now() < times(trip).arr1;
  app.innerHTML = `<h1>My flight changed</h1>
  <p class="soft">Enter the new times. Your plan is rebuilt from today, starting from where your body clock is now.</p>
  <form novalidate>
    ${going ? '<fieldset><legend>Going</legend><div class="journey" id="out"></div></fieldset>' : ''}
    ${trip.roundTrip ? '<fieldset><legend>Coming back</legend><div class="journey" id="back"></div></fieldset>' : ''}
    <p class="hint">When you move a take-off, the landing after it moves by the same amount. Check it against your new ticket.</p>
    <div class="actions" style="margin-top:0"><button class="primary">Rebuild my plan</button><button type="button" class="secondary" id="cancel">Cancel</button></div>
  </form>`;
  if (going) journey($('out'), t, 'out', true);
  if (trip.roundTrip) journey($('back'), t, 'back', true);
  $('cancel').onclick = () => showPlan(trip);
  app.querySelector('form').onsubmit = e => {
    e.preventDefault();
    if (!check(t)) return;
    const next = replan(planned(trip), t, Date.now());
    // History shows the days before the change as they were planned then.
    if (next.anchor) next.earlier = planned(trip); else delete next.earlier;
    save(next); open = null; showPlan(next); scrollTo(0, 0);
    say('Your plan has been rebuilt.');
  };
}

/* ---------- Wording ---------- */
// Where you are at a moment: in the air, at a layover, or at `place`.
function whereabouts(plan, t, place) {
  for (const flights of [plan.times.out, plan.times.back]) for (const [i, f] of flights.entries()) {
    if (t >= f.start && t < f.end) return { air: true, tz: place.tz };
    if (flights[i + 1] && t >= f.end && t < flights[i + 1].start) return f.to;
  }
  return place;
}
function describe(plan, e, place) {
  const at = whereabouts(plan, e.start, place), h = (wall(e.start, at.tz) / H) % 24, daylight = h >= 7 && h < 18;
  switch (e.type) {
    case 'sleep': return e.kind === 'nap' ? ['Nap on the plane', 'It breaks up a very long stretch awake. Set an alarm.']
      : e.kind === 'flight' ? ['Sleep on the plane', 'It’s night where your plan is heading. Use an eye mask and earplugs.']
      : e.kind === 'layover' ? [`Sleep in ${e.at?.name ?? 'your layover city'}`, 'Your layover is long enough to rest. Book a hotel in or near the airport.']
      : ['Sleep', 'Keep the room dark and cool.'];
    case 'seek': return ['Get bright light', at.air ? 'Open the window shade if it’s light out, or use your reading light and screen.'
      : daylight ? 'Go outside, or sit by a window if you can’t.' : 'Turn on bright indoor lights. Screens are fine now.'];
    case 'avoid': return ['Avoid bright light', at.air ? 'Wear an eye mask or sunglasses, and keep your screen off.'
      : daylight ? 'Stay indoors or wear sunglasses, but not while driving.' : 'Dim the lights and put screens away.'];
    case 'caffeine': return ['Last coffee or tea', 'Caffeine after this can keep you awake at bedtime.'];
    case 'melatonin': return ['Take melatonin, if you use it', 'Low doses work. Follow the label and your pharmacist’s advice.'];
    case 'flight': return [`Flight to ${e.to.name}`, 'Set your watch to the new time at take-off. Drink water and go easy on alcohol.'];
  }
}
// The same moment at the other end of the trip, with the weekday if it differs.
function elsewhere(plan, place, a, b) {
  const other = place === plan.trip.home ? plan.trip.dest : plan.trip.home;
  if (Math.abs(offset(a, other.tz) - offset(a, place.tz)) < .01) return '';
  const d = dayOf(a, other.tz), day = d !== dayOf(a, place.tz) ? `${dayText(d, { weekday: 'short' })} ` : '';
  return `${day}${clock(a, other.tz)}${b ? ` to ${clock(b, other.tz)}` : ''} in ${other.name}`;
}
const colour = e => ['caffeine', 'melatonin'].includes(e.type) ? 'point-c' : e.type + '-c';

/* ---------- Plan ---------- */
let open = null, tick;
let shown = null; // id of the trip on screen
// The main page: the trip asked for, else the soonest one, else an empty form.
function showMain(id, stay) {
  const good = load().filter(t => !problems(t)), trip = good.find(t => t.id === id) ?? good[0];
  if (trip) { if (trip.id !== shown) open = null; showPlan(trip); } else showEmpty();
  if (!stay) scrollTo(0, 0);
}
// Home screen with nothing planned: just the time at home.
function showEmpty() {
  clearInterval(tick); dirty = false; shown = null;
  const draw = () => {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone, home = settings().home ?? { name: 'Home', tz }, now = Date.now();
    return `<div class="now">${dial({ trip: { home }, days: [] }, now)}${clockBoxes([home], now)}<h1>No travels planned yet</h1></div>`;
  };
  app.innerHTML = `${tabs()}<div id="now">${draw()}</div>`;
  $('add').onclick = () => { showForm(null); scrollTo(0, 0); };
  onSettings = showEmpty;
  tick = setInterval(() => { if ($('now')) $('now').innerHTML = draw(); }, 30e3);
}
const clockBoxes = (places, now) => `<div class="clocks">${places.map(p => `<div><span>${esc(p.name)}</span><b>${clock(now, p.tz)}</b><span>${dayText(dayOf(now, p.tz), { weekday: 'long' })}</span></div>`).join('')}</div>`;
function tabs(id) {
  const all = load().filter(t => !problems(t));
  return `<nav class="tabs" aria-label="Your trips"><div>${all.map(t => `<button data-trip="${esc(t.id)}"${t.id === id ? ' aria-current="true"' : ''}><strong>${esc(t.dest.name)}</strong><span>${esc(short(Date.parse(t.depart + 'Z') / H / 24))}</span></button>`).join('')}</div>
    <button class="add" id="add" aria-label="Add a trip"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button></nav>`;
}
function showPlan(trip) {
  clearInterval(tick); dirty = false; shown = trip.id;
  const ready = planned(trip), plan = buildPlan(ready), now = Date.now();
  const { home, dest } = trip, zero = Math.abs(plan.diff) < .01;
  const todayI = plan.days.findIndex(d => now >= d.start && now < d.end);
  open ??= plan.days[Math.max(todayI, 0)].start;
  if (open !== -1 && !plan.days.some(d => d.start === open)) open = plan.days[0].start;

  const move = (leg, who) => !leg?.total ? '' : ` ${who}, your body clock moves ${leg.total > 0 ? 'earlier' : 'later'}${Math.abs(leg.total) > 12 ? ', which is quicker even though it’s the long way round' : ''}.`;
  const intro = zero ? `${dest.name} is on the same time as home, so there’s no jet lag to plan for.`
    : `${dest.name} is ${hoursText(plan.diff)} ${plan.diff > 0 ? 'ahead of' : 'behind'} ${home.name}.` +
      (plan.adapt ? move(plan.legs[0], 'Going') + move(plan.legs[1], 'Coming back') : ' You’re staying on home time for this trip.');
  const shortStay = !zero && trip.roundTrip && plan.stayNights <= 3;

  const wait = ready.after && plan.adapt && !zero && !trip.anchor && (Date.parse(trip.depart.slice(0, 10)) - Date.parse(ready.from)) / (24 * H) < prepDays(trip);
  app.innerHTML = `${tabs(trip.id)}<h1>${esc(home.name)} to ${esc(dest.name)}</h1><p>${esc(intro)}</p>
  ${wait ? `<p class="hint wait">${esc(`This trip is close to your ${ready.after} trip, so you’ll start adjusting later than usual. Expect it to take a little longer after you land.`)}</p>` : ''}
  <div id="now">${nowBlock(plan, now)}</div>
  ${progress(plan, now)}
  ${shortStay ? `<div class="choice"><p>${plan.adapt ? `You’re only there for ${plan.stayNights} ${plan.stayNights === 1 ? 'night' : 'nights'}. It can be easier to stay on home time, if sleeping at those hours suits your plans.`
    : 'Your sleep stays at home hours, shown in local time below.'}</p><button class="secondary" id="strategy">${plan.adapt ? 'Stay on home time' : 'Adjust to local time'}</button></div>` : ''}
  <h2>Your plan</h2>
  ${chart(plan.days.map(d => [plan, d]), todayI, now, open)}
  <div class="actions">${trip.anchor ? '<p class="hint">Your flights changed, so delete the earlier reminders from your calendar before adding these.</p>' : ''}<button class="primary" id="calendar">Add reminders to calendar</button>
  ${finished(trip) ? '<button class="secondary" id="archive">Move to history</button>' : '<button class="secondary" id="changed">My flight changed</button>'}<button class="secondary" id="edit">Edit trip</button></div>`;
  app.querySelectorAll('.row').forEach(b => b.onclick = () => {
    const y = b.getBoundingClientRect().top, id = b.dataset.day;
    open = open === +id ? -1 : +id; if (open === -1) { b.setAttribute('aria-expanded', false); b.nextElementSibling?.classList.contains('detail') && b.nextElementSibling.remove(); return; }
    showPlan(trip);
    const n = app.querySelector(`[data-day="${id}"]`); n.focus({ preventScroll: true }); scrollBy(0, n.getBoundingClientRect().top - y);
  });
  app.querySelectorAll('[data-trip]').forEach(b => b.onclick = () => showMain(b.dataset.trip));
  $('add').onclick = () => { showForm(null); scrollTo(0, 0); };
  app.querySelector('.tabs [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  document.getElementById('edit').onclick = () => { clearInterval(tick); showForm(trip); scrollTo(0, 0); };
  if ($('changed')) $('changed').onclick = () => { showChange(trip); scrollTo(0, 0); };
  if ($('archive')) $('archive').onclick = () => { if (archive(trip)) { showMain(); say('Trip moved to your history.'); } };
  onSettings = (p, bad) => {
    if (!bad.length) return showPlan(load().find(t => t.id === trip.id) ?? trip);
    dialog.close(); showForm(bad[0]); check(bad[0]);
    say(`The ${bad[0].dest.name} flight times don’t work in ${bad[0].home.name} time. Check them below.`);
  };
  document.getElementById('calendar').onclick = () => exportCalendar(plan);
  const s = document.getElementById('strategy');
  if (s) s.onclick = () => { const next = { ...trip, strategy: plan.adapt ? 'home' : 'adapt' }; save(next); showPlan(next); };
  tick = setInterval(() => { const n = document.getElementById('now'); if (n) n.innerHTML = nowBlock(plan, Date.now()); }, 30e3);
}

// The day strips. Each entry is [plan, day], as a changed trip has more than one plan.
function chart(days, todayI, now, opened) {
  let rows = '', seg = -1;
  for (let i = 0; i < days.length; i++) {
    const [plan, d] = days[i], next = k => days[k + 1]?.[1];
    if (d.seg !== seg) { seg = d.seg; rows += `<h2 class="place">${esc(d.place.name)}</h2>`; }
    let j = i;
    while (next(j)?.phase === 'settled' && next(j).seg === seg) j++;
    if (d.phase === 'settled' && j > i + 1 && !(todayI >= i && todayI <= j)) {
      rows += `<p class="settled">${short(d.day)} to ${short(days[j][1].day)}: adjusted, keep your usual sleep times.</p>`;
      i = j; continue;
    }
    rows += row(plan, d, i === todayI, now, d.start === opened);
  }
  return `<ul class="key"><li><i class="sleep-c"></i>Sleep</li><li><i class="seek-c"></i>Bright light</li><li><i class="avoid-c"></i>Avoid light</li><li><i class="flight-c"></i>Flight</li></ul>
  <div class="axis" aria-hidden="true">${[0, 6, 12, 18, 24].map(h => `<span>${new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', hour: 'numeric' }).format(h * H)}</span>`).join('')}</div>
  <div class="rows">${rows}</div>`;
}

function row(plan, d, today, now, expanded) {
  const tz = d.place.tz, at = t => (wall(Math.min(Math.max(t, d.start), d.end), tz) / H - d.day * 24) / 24 * 100;
  const box = (a, b, c) => { const x = at(a); return `<b class="${c}" style="left:${x.toFixed(2)}%;width:${Math.max(0, at(b) - x).toFixed(2)}%"></b>`; };
  const ev = eventsOn(plan, d), order = { flight: 0, avoid: 1, seek: 2, sleep: 3 };
  const bars = ev.filter(e => e.type in order).sort((a, b) => order[a.type] - order[b.type]).map(e => box(e.start, e.end, e.type + '-c')).join('');
  const cursor = today ? `<b class="cursor" style="left:${at(now).toFixed(2)}%"></b>` : '';
  return `<button class="row${today ? ' today' : ''}" data-day="${d.start}" aria-expanded="${expanded}" aria-label="${esc(long(d.day))}, ${esc(d.place.name)}${today ? ', today' : ''}">
    <span>${esc(dayText(d.day, { weekday: 'short', day: 'numeric' }))}</span><div class="bar">${box(d.start, d.end, 'ground')}${bars}${cursor}</div></button>${expanded ? detail(plan, d, ev) : ''}`;
}

function detail(plan, d, ev) {
  const tz = d.place.tz;
  const head = { prepare: 'Getting your body clock moving before you fly.', travel: 'Travel day.', adjust: 'Your body clock is still catching up.',
    settled: 'You’re adjusted. Keep your usual sleep times.', home: 'Staying on home time.' }[d.phase];
  const items = [];
  for (const e of ev) {
    const [title, note] = describe(plan, e, d.place);
    if (e.type === 'flight') {
      if (e.end > d.start && e.end <= d.end) items.push(e.last ? [e.end, 'Land', plan.adapt && wall(e.end, tz) / H % 24 < 15 ? 'If you’re struggling before mid-afternoon, a 20-minute nap is fine.' : '', 'flight-c']
        : [e.end, `Land in ${e.to.name}`, `It’s ${clock(e.end, e.to.tz)} there.`, 'flight-c']);
      if (!e.first && e.start >= d.start && e.start < d.end) items.push([e.start, `Take off from ${e.from.name}`, `It’s ${clock(e.start, e.from.tz)} there.`, 'flight-c']);
    } else if (e.type === 'sleep' && e.start < d.start) items.push([e.end, 'Wake up', '', 'sleep-c']);
    else if (e.end === e.start) items.push([e.start, title, note, colour(e)]);
    else if (e.start >= d.start) items.push([e.start, title, note, colour(e), e.end]);
  }
  // Take-off belongs to the day you leave, in local time there.
  const off = plan.events.find(e => e.type === 'flight' && e.first && e.start === d.end);
  if (off) items.push([off.start, 'Take off', describe(plan, off, d.place)[1], 'flight-c']);
  items.sort((a, b) => a[0] - b[0]);
  const other = (a, b) => { const x = elsewhere(plan, d.place, a, b); return x && `<span class="other">${esc(x)}</span>`; };
  return `<div class="detail"><h2>${esc(long(d.day))}</h2><p class="soft">${head} Times are for ${esc(d.place.name)}${Math.abs(plan.diff) < .01 ? '' : ', with the other end of your trip alongside'}.</p>
  ${items.length ? `<ol>${items.map(([t, title, note, c, end]) => `<li><i class="${c}"></i><div><div class="times"><time>${clock(t, tz)}${end ? ` to ${clock(end, tz)}` : ''}</time>${other(t, end)}</div><strong>${esc(title)}</strong>${note ? `<span class="soft">${note}</span>` : ''}</div></li>`).join('')}</ol>` : ''}</div>`;
}

// 24-hour face, midnight at the top, with today's plan around the rim.
function dial(plan, now) {
  const home = plan.trip.home, d = plan.days.find(x => now >= x.start && now < x.end);
  const place = d?.place ?? home, tz = place.tz, R = 82;
  const turn = t => (wall(t, tz) / H % 24) / 24 * 2 * Math.PI;
  const pt = (a, rad) => `${(100 + rad * Math.sin(a)).toFixed(1)} ${(100 - rad * Math.cos(a)).toFixed(1)}`;
  const arcs = !d ? '' : eventsOn(plan, d).filter(e => ['sleep', 'seek', 'avoid'].includes(e.type)).map(e => {
    const from = Math.max(e.start, d.start), to = Math.min(e.end, d.end);
    if (to - from < 60e3) return '';
    const a = turn(from), b = a + (to - from) / H / 24 * 2 * Math.PI;
    return `<path class="${e.type}-s" d="M${pt(a, R)}A${R} ${R} 0 ${b - a > Math.PI ? 1 : 0} 1 ${pt(b, R)}"/>`;
  }).join('');
  const line = (a, r1, r2, c) => { const [x1, y1] = pt(a, r1).split(' '), [x2, y2] = pt(a, r2).split(' '); return `<line class="${c}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`; };
  const a = turn(now), [x, y] = pt(a, R).split(' ');
  return `<svg class="dial" viewBox="0 0 200 200" role="img" aria-label="${esc(clock(now, tz))} in ${esc(place.name)}"><circle class="face" cx="100" cy="100" r="${R}"/>${arcs}
    ${[0, 1, 2, 3].map(q => line(q * Math.PI / 2, 66, 73, 'tick')).join('')}${line(a, 46, 74, 'hand')}<circle class="tip" cx="${x}" cy="${y}" r="7"/>
    <text class="big" x="100" y="105">${esc(clock(now, tz))}</text><text class="small" x="100" y="122">${esc(place.name)}</text></svg>`;
}

function progress(plan, now) {
  const leg = [...plan.legs].reverse().find(l => l?.cycles[0].t <= now) ?? plan.legs.find(Boolean);
  if (!leg?.total) return '';
  const left = Math.abs((leg.cycles.findLast(c => c.t <= now) ?? leg.cycles[0]).left), total = Math.abs(leg.total);
  const done = total - left, going = leg === plan.legs[0];
  return `<div class="progress"><div><h2>Body clock, ${going ? 'going' : 'coming back'}</h2><span class="soft">${done < .1 ? `${hoursText(total)} to shift` : left < .1 ? 'Fully adjusted' : `${hoursText(left)} left to shift`}</span></div>
    <div class="tube" aria-hidden="true"><div class="liquid" style="width:${(done / total * 100).toFixed(1)}%"><svg viewBox="0 0 10 40" preserveAspectRatio="none"><path d="M0 0H6C10 9 2 17 5 25C7 31 6 36 3 40H0Z"/></svg></div></div></div>`;
}

function nowBlock(plan, now) {
  const { home: here, dest } = plan.trip, two = Math.abs(offset(now, here.tz) - offset(now, dest.tz)) > .01;
  const clocks = two ? clockBoxes([here, dest], now) : '';
  const card = (title, text) => `<div class="now">${dial(plan, now)}${clocks}<strong>${title}</strong><p>${text}</p></div>`;
  const first = plan.days[0], last = plan.days.at(-1), home = plan.trip.home.tz;
  if (now < first.start) {
    const n = first.day - dayOf(now, home);
    return card(`Starts ${n === 1 ? 'tomorrow' : `in ${n} days`}`, `Keep your usual sleep times until ${esc(long(first.day))}.`);
  }
  if (now >= last.end) return card('This plan is finished', 'It moves to your history the next time you open the app. You can also move it yourself below.');
  const place = (plan.days.find(d => now >= d.start && now < d.end) ?? last).place, tz = place.tz;
  const rank = { sleep: 0, avoid: 1, seek: 1, flight: 3 };
  const cur = plan.events.filter(e => e.type in rank && e.start <= now && e.end > now).sort((a, b) => rank[a.type] - rank[b.type])[0];
  const next = plan.events.find(e => e.start > now && e !== cur);
  const nextText = next ? `Next, ${esc(describe(plan, next, place)[0].replace(/^./, c => c.toLowerCase()))} at ${clock(next.start, tz)}${dayOf(next.start, tz) !== dayOf(now, tz) ? ` on ${dayText(dayOf(next.start, tz), { weekday: 'long' })}` : ''}.` : '';
  if (!cur) return card('Nothing to do right now', nextText);
  const [title, note] = describe(plan, { ...cur, start: now }, place); // advice for where you are now
  return card(`${esc(title)} until ${clock(cur.end, tz)}`, `${note} ${nextText}`);
}

async function exportCalendar(plan) {
  const active = plan.days.filter(d => d.phase !== 'settled');
  const items = plan.events.filter(e => e.type !== 'flight' && e.end > Date.now() && active.some(d => e.start >= d.start && e.start < d.end))
    .map(e => { const d = plan.days.find(x => e.start >= x.start && e.start < x.end); const [title, note] = describe(plan, e, d.place); return { ...e, title, note }; });
  if (!items.length) return say('There are no reminders left on this plan.');
  const file = new File([toICS(items)], 'jet-lag-plan.ics', { type: 'text/calendar' });
  if (await deliver(file) === 'saved') say('Calendar file saved. Open it to add the reminders.');
}
// Phones get the share sheet (Calendar, Files, Drive); elsewhere it downloads.
async function deliver(file) {
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return 'shared'; } catch (e) { if (e.name === 'AbortError') return 'cancelled'; }
  }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
  return 'saved';
}

/* ---------- Theme ---------- */
const themeButton = document.getElementById('theme');
function setTheme(name) {
  document.documentElement.dataset.theme = name;
  themeButton.setAttribute('aria-checked', name === 'dark');
  document.querySelector('meta[name=theme-color]').content = name === 'dark' ? '#23262F' : '#DFE5E1';
}
setTheme(document.documentElement.dataset.theme);
themeButton.onclick = () => {
  const name = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  setTheme(name);
  try { localStorage.setItem('jetlag-theme', name); } catch { /* lasts until the app closes */ }
};

/* ---------- History ---------- */
const PAST = 'jetlag-history', past = $('past');
const history = () => read(PAST) ?? [];
const keep = list => write(PAST, list);
// Saved to history first, so a trip is never lost in between.
function archive(trip) {
  if (!keep([planned(trip), ...history().filter(x => x.id !== trip.id)].sort((a, b) => b.depart.localeCompare(a.depart)))) return false;
  drop(trip.id); open = null;
  return true;
}
const over = trip => Date.now() >= buildPlan(planned(trip)).days.at(-1).end;
const dates = t => { const f = s => new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(Date.parse(s + 'Z'));
  return t.roundTrip ? `${f(t.depart)} to ${f(t.returnArrive)}` : `${f(t.depart)}, one way`; };

let back = 0;
function openHistory() {
  if (past.hidden) back = scrollY;
  app.hidden = true; past.hidden = false; mark();
  const list = history();
  past.innerHTML = `<h1>Past trips</h1>
    ${list.length ? `<ul class="trips">${list.map((t, i) => `<li><button data-i="${i}"><strong>${esc(t.home.name)} to ${esc(t.dest.name)}</strong><span class="soft">${esc(dates(t))}</span></button></li>`).join('')}</ul>`
    : '<p class="soft">No past trips yet. A trip moves here once you’re home and its plan is complete.</p>'}`;
  past.querySelectorAll('.trips button').forEach(b => b.onclick = () => { showPast(+b.dataset.i); scrollTo(0, 0); });
}
// Which top button matches what's on screen.
function mark() {
  $('go-home').toggleAttribute('aria-current', past.hidden); $('open-history').toggleAttribute('aria-current', !past.hidden);
}
function goHome() {
  if (!past.hidden) { // a half-filled form is still there underneath
    past.hidden = true; app.hidden = false; mark();
    return dirty ? scrollTo(0, back) : showMain(shown);
  }
  if (!dirty || confirm('Leave without saving your changes?')) showMain();
}

// Days as they were planned at the time: each rebuild takes over from its first day.
function pastDays(trip) {
  const plan = buildPlan(trip), days = plan.days.map(d => [plan, d]);
  return trip.earlier && trip.anchor ? [...pastDays(trip.earlier).filter(([, d]) => d.start < days[0][1].start), ...days] : days;
}
function showPast(i, opened) {
  const trip = history()[i], days = pastDays(trip);
  past.innerHTML = `<h1>${esc(trip.home.name)} to ${esc(trip.dest.name)}</h1><p class="soft">${esc(dates(trip))}</p>
    <h2 class="past-plan">The plan you had</h2>${chart(days, -1, 0, opened)}
    <div class="actions"><button class="secondary" id="past-delete">Delete from history</button></div>`;
  $('past-delete').onclick = () => {
    if (!confirm('Delete this trip from your history? This can’t be undone.')) return;
    if (keep(history().filter((_, k) => k !== i))) { openHistory(); scrollTo(0, 0); }
  };
  past.querySelectorAll('.row').forEach(b => b.onclick = () => {
    const y = b.getBoundingClientRect().top, id = +b.dataset.day;
    showPast(i, id === opened ? undefined : id);
    const n = past.querySelector(`[data-day="${id}"]`); n.focus({ preventScroll: true }); scrollBy(0, n.getBoundingClientRect().top - y);
  });
}
$('open-history').onclick = () => { openHistory(); scrollTo(0, 0); };
$('go-home').onclick = goHome;

/* ---------- Settings ---------- */
const dialog = $('settings');
function openSettings(focus) {
  const p = settings(), option = (v, l) => `<option value="${v}" ${v === p.type ? 'selected' : ''}>${l}</option>`;
  $('prefs').innerHTML = `${cityField('home-city', 'Home', p.home, 'Take-off and landing times at home use this city’s time zone.')}
    <div class="pair"><div class="field"><label for="bed">Usual bedtime</label><input id="bed" type="time" value="${esc(p.bed)}"></div>
      <div class="field"><label for="wake">Usual wake time</label><input id="wake" type="time" value="${esc(p.wake)}"></div></div><div class="error" id="sleep-error" role="alert"></div>
    <div class="field"><label for="type">Are you an early bird or a night owl?</label>
      <select id="type">${option('early', 'Early bird')}${option('middle', 'In between')}${option('late', 'Night owl')}</select>
      <div class="hint">This fine-tunes when to get light and when to avoid it.</div></div>`;
  $('data-note').textContent = '';
  const put = patch => { saveSettings({ ...settings(), ...patch }); onSettings(patch, spread(patch)); };
  wireCity('home-city', c => { if (c) put({ home: c }); });
  const sleep = () => {
    const bed = $('bed').value, wake = $('wake').value, error = sleepError(bed, wake);
    $('sleep-error').textContent = error ?? '';
    if (!error) put({ bed, wake });
  };
  $('bed').onchange = $('wake').onchange = sleep;
  $('type').onchange = () => put({ type: $('type').value });
  dialog.showModal();
  if (focus) $(focus).focus();
}
$('open-settings').onclick = () => openSettings();
$('close-settings').onclick = () => dialog.close();
dialog.onclick = e => { if (e.target === dialog) dialog.close(); };

/* ---------- Backup ---------- */
$('backup').onclick = async () => {
  const data = { app: 'jetlag-planner', version: 1, saved: new Date().toISOString(), settings: settings(), theme: document.documentElement.dataset.theme, trips: load(), history: history() };
  const file = new File([JSON.stringify(data, null, 1)], `jet-lag-backup-${today(Intl.DateTimeFormat().resolvedOptions().timeZone)}.json`, { type: 'application/json' });
  const how = await deliver(file);
  if (how !== 'cancelled') $('data-note').textContent = how === 'saved' ? `Saved as ${file.name} in your downloads.` : 'Backup shared.';
};
// Only accepts trips this app can actually open.
function readBackup(text) {
  const d = JSON.parse(text), time = x => /^\d\d:\d\d$/.test(x), list = x => Array.isArray(x) ? x : [];
  if (d?.app !== 'jetlag-planner' || d.version !== 1) throw Error('not a backup');
  const good = t => { try { return time(t.bed) && time(t.wake) && (t.prep === 'auto' || (Number.isInteger(t.prep) && t.prep >= 0 && t.prep <= 7)) && !problems(t) && pastDays(t).length > 0; } catch { return false; } };
  const fix = l => list(l).filter(good).map(t => ({ ...t, id: typeof t.id === 'string' ? t.id : newId() }));
  const s = d.settings ?? {}, home = s.home?.tz && s.home.name ? s.home : settings().home;
  if (home) dayOf(0, home.tz); // throws on an unknown time zone
  return { trips: fix(d.trips), history: fix(d.history), lost: list(d.trips).length + list(d.history).length - fix(d.trips).length - fix(d.history).length,
    theme: d.theme === 'dark' ? 'dark' : 'light', saved: new Date(d.saved), settings: { home, type: s.type, ...(time(s.bed) && time(s.wake) && !sleepError(s.bed, s.wake) ? { bed: s.bed, wake: s.wake } : {}) } };
}
$('restore').onclick = () => $('restore-file').click();
$('restore-file').onchange = async e => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  let b;
  try { b = readBackup(await file.text()); } catch { $('data-note').textContent = 'That file isn’t a Jet Lag Planner backup. Choose the file you saved with “Back up”.'; return; }
  const count = (n, one, many) => `${n} ${n === 1 ? one : many}`, made = isNaN(b.saved) ? '' : ` from ${new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(b.saved)}`;
  if (!confirm(`Restore the backup${made}? It has ${count(b.trips.length, 'planned trip', 'planned trips')} and ${count(b.history.length, 'past trip', 'past trips')}.\n\nIt replaces everything in the app now: ${count(load().length, 'planned trip', 'planned trips')} and ${count(history().length, 'past trip', 'past trips')}.`)) return;
  if (!(write(TRIPS, b.trips) && write(PAST, b.history) && saveSettings(b.settings))) return;
  setTheme(b.theme);
  try { localStorage.setItem('jetlag-theme', b.theme); } catch { /* lasts until the app closes */ }
  dialog.close(); past.hidden = true; app.hidden = false; mark(); open = null; shown = null;
  begin(true);
  say(b.lost ? `Backup restored. ${count(b.lost, 'trip', 'trips')} couldn’t be read and ${b.lost === 1 ? 'was' : 'were'} left out.` : 'Backup restored.');
};

/* ---------- Start ---------- */
function begin(first) {
  const old = read('jetlag-trip'); // earlier versions kept a single trip
  if (old?.home && save({ ...old, id: newId() })) localStorage.removeItem('jetlag-trip');
  if (load().length && !read(PREFS)) saveSettings(settings());
  const done = load().filter(t => !problems(t) && over(t)).filter(archive);
  if (first || $('now')) showMain(shown, !first);
  if (done.length) say(`Your ${done.map(t => t.dest.name).join(' and ')} ${done.length === 1 ? 'trip is' : 'trips are'} complete, and now in your history.`);
}
mark();
begin(true);
document.addEventListener('visibilitychange', () => { if (!document.hidden && $('now')) begin(false); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
