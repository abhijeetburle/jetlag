import { buildPlan, validate, eventsOn, replan, times } from './engine.js';
import { H, wall, dayOf, offset } from './time.js';
import { search, deviceCity } from './cities.js';
import { toICS } from './calendar.js';

const app = document.getElementById('app'), status = document.getElementById('status');
const KEY = 'jetlag-trip';
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
const save = t => { try { localStorage.setItem(KEY, JSON.stringify(t)); } catch { say('This browser is blocking storage, so your trip won’t be kept.'); } };
// Home is kept apart from the trip, so it survives deleting one while you're away.
const HOME = 'jetlag-home';
let onHome = () => {};
function homeCity() { try { const h = JSON.parse(localStorage.getItem(HOME)); if (h?.tz) return h; } catch { /* fall through */ } return load()?.home ?? deviceCity(); }
function setHome(c) { try { localStorage.setItem(HOME, JSON.stringify(c)); } catch { /* lasts until the app closes */ } }
let sayTimer;
function say(msg) { status.textContent = msg; clearTimeout(sayTimer); sayTimer = setTimeout(() => status.textContent = '', 6000); }

const clock = (t, tz) => new Intl.DateTimeFormat(undefined, { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(t);
const dayText = (d, o) => new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', ...o }).format(d * 24 * H);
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
  const err = validate(t);
  let first;
  app.querySelectorAll('[data-error]').forEach(x => {
    const k = x.dataset.error;
    x.textContent = err[k] ?? '';
    if ($(k)?.matches('input')) $(k).setAttribute('aria-invalid', k in err);
    if (k in err) first ??= $({ sleep: 'bed', home: 'change-home' }[k] ?? k);
  });
  first?.focus();
  return !Object.keys(err).length;
}

// A complaint goes away as soon as its field is touched.
function settle(id) {
  const x = app.querySelector(`[data-error="${id === 'bed' || id === 'wake' ? 'sleep' : id}"]`);
  if (x) x.textContent = '';
  $(id)?.removeAttribute('aria-invalid');
}
for (const type of ['input', 'change']) app.addEventListener(type, e => settle(e.target.id));

const today = tz => new Date(dayOf(Date.now(), tz) * 24 * H).toISOString().slice(0, 10);

function showForm(trip) {
  const t = { dest: null, roundTrip: true, bed: '23:00', wake: '07:00', type: 'middle', prep: 3, melatonin: false, strategy: 'adapt', ...copy(trip ?? {}), home: trip?.home ?? homeCity() };
  const option = (v, l, now) => `<option value="${v}" ${v === String(now) ? 'selected' : ''}>${l}</option>`;
  app.innerHTML = `<h1>${trip ? 'Edit your trip' : 'Arrive ready, and come home ready'}</h1>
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
    <fieldset><legend>Your sleep</legend>
      <div class="pair">
        <div class="field"><label for="bed">Usual bedtime</label><input id="bed" type="time" value="${esc(t.bed)}"></div>
        <div class="field"><label for="wake">Usual wake time</label><input id="wake" type="time" value="${esc(t.wake)}"></div>
      </div>${errorFor('sleep')}
      <div class="field"><label for="type">Are you an early bird or a night owl?</label>
        <select id="type">${option('early', 'Early bird', t.type)}${option('middle', 'In between', t.type ?? 'middle')}${option('late', 'Night owl', t.type)}</select>
        <div class="hint">This fine-tunes when to get light and when to avoid it.</div></div>
      <div class="field"><label for="prep">Start adjusting before each flight</label>
        <select id="prep">${option('0', 'Not before I fly', t.prep)}${option('1', '1 day before', t.prep)}${option('2', '2 days before', t.prep)}${option('3', '3 days before', t.prep)}</select>
        <div class="hint">Your sleep moves by 1 hour each day.</div></div>
      <div class="check"><input type="checkbox" id="melatonin" ${t.melatonin ? 'checked' : ''}><label for="melatonin">Include melatonin times</label>
        <div class="hint">Ask a doctor or pharmacist first, especially if you are pregnant, have epilepsy or take other medicine. Some countries require a prescription.</div></div>
    </fieldset>
    <div class="actions" style="margin-top:0"><button class="primary">${trip ? 'Save changes' : 'Make my plan'}</button>
    ${trip ? '<button type="button" class="secondary" id="cancel">Cancel</button><button type="button" class="secondary" id="remove">Delete trip</button>' : ''}</div>
  </form>`;
  const labels = ['out', 'back'].map(pre => journey($(pre), t, pre));
  const relabel = () => { $('from').textContent = t.home ? `From ${t.home.name}, your home` : 'Home isn’t set yet'; labels.forEach(f => f()); };
  relabel();
  onHome = c => { t.home = c; settle('home'); relabel(); };
  $('change-home').onclick = openSettings;
  wireCity('dest', c => { t.dest = c; relabel(); });
  const sync = () => { t.roundTrip = $('roundTrip').checked; $('back').hidden = !t.roundTrip; };
  $('roundTrip').onchange = sync; sync();
  if (trip) {
    $('cancel').onclick = () => {
      const was = load(), h = homeCity();
      if (!was) return showForm(null);
      showPlan(was);
      if (h && h.name !== was.home.name) onHome(h); // home changed in settings meanwhile
    };
    $('remove').onclick = () => { if (confirm('Delete this trip and its plan? This can’t be undone.')) { localStorage.removeItem(KEY); open = null; showForm(null); scrollTo(0, 0); } };
  }
  app.querySelector('form').onsubmit = e => {
    e.preventDefault();
    const next = { ...t, bed: $('bed').value, wake: $('wake').value, type: $('type').value, prep: +$('prep').value, melatonin: $('melatonin').checked };
    if (!check(next)) return;
    // Preparation can't start in the past, but a later edit must not drop days already done.
    if (!trip || trip.depart !== next.depart || trip.home.tz !== next.home.tz || !trip.from) next.from = today(next.home.tz);
    // A plan rebuilt mid-trip stays that way unless something it rests on changes.
    const basis = x => JSON.stringify([x.home, x.dest, x.depart, x.arrive, x.stops ?? [], x.roundTrip, x.returnDepart, x.returnArrive, x.returnStops ?? [], x.bed, x.wake, x.type ?? 'middle', x.prep]);
    if (trip && basis(trip) !== basis(next)) delete next.anchor;
    setHome(next.home); save(next); open = null; showPlan(next); scrollTo(0, 0);
  };
}

/* ---------- Changed flights ---------- */
const finished = trip => { const t = times(trip); return Date.now() >= (trip.roundTrip ? t.arr2 : t.arr1); };
function showChange(trip) {
  clearInterval(tick);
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
    const next = replan(trip, t, Date.now());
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
function showPlan(trip) {
  clearInterval(tick);
  const plan = buildPlan(trip), now = Date.now();
  const { home, dest } = trip, zero = Math.abs(plan.diff) < .01;
  const todayI = plan.days.findIndex(d => now >= d.start && now < d.end);
  open ??= plan.days[Math.max(todayI, 0)].start;
  if (open !== -1 && !plan.days.some(d => d.start === open)) open = plan.days[0].start;

  const move = (leg, who) => !leg?.total ? '' : ` ${who}, your body clock moves ${leg.total > 0 ? 'earlier' : 'later'}${Math.abs(leg.total) > 12 ? ', which is quicker even though it’s the long way round' : ''}.`;
  const intro = zero ? `${dest.name} is on the same time as home, so there’s no jet lag to plan for.`
    : `${dest.name} is ${hoursText(plan.diff)} ${plan.diff > 0 ? 'ahead of' : 'behind'} ${home.name}.` +
      (plan.adapt ? move(plan.legs[0], 'Going') + move(plan.legs[1], 'Coming back') : ' You’re staying on home time for this trip.');
  const shortStay = !zero && trip.roundTrip && plan.stayNights <= 3;

  let rows = '', seg = -1;
  for (let i = 0; i < plan.days.length; i++) {
    const d = plan.days[i];
    if (d.seg !== seg) { seg = d.seg; rows += `<h2 class="place">${esc(d.place.name)}</h2>`; }
    let j = i;
    while (plan.days[j + 1]?.phase === 'settled' && plan.days[j + 1].seg === seg) j++;
    if (d.phase === 'settled' && j > i + 1 && !(todayI >= i && todayI <= j)) {
      rows += `<p class="settled">${short(d.day)} to ${short(plan.days[j].day)}: adjusted, keep your usual sleep times.</p>`;
      i = j; continue;
    }
    rows += row(plan, d, i === todayI, now);
  }
  app.innerHTML = `<h1>${esc(home.name)} to ${esc(dest.name)}</h1><p>${esc(intro)}</p>
  <div id="now">${nowBlock(plan, now)}</div>
  ${progress(plan, now)}
  ${shortStay ? `<div class="choice"><p>${plan.adapt ? `You’re only there for ${plan.stayNights} ${plan.stayNights === 1 ? 'night' : 'nights'}. It can be easier to stay on home time, if sleeping at those hours suits your plans.`
    : 'Your sleep stays at home hours, shown in local time below.'}</p><button class="secondary" id="strategy">${plan.adapt ? 'Stay on home time' : 'Adjust to local time'}</button></div>` : ''}
  <h2>Your plan</h2>
  <ul class="key"><li><i class="sleep-c"></i>Sleep</li><li><i class="seek-c"></i>Bright light</li><li><i class="avoid-c"></i>Avoid light</li><li><i class="flight-c" style="height:.2rem"></i>Flight</li></ul>
  <div class="axis" aria-hidden="true">${[0, 6, 12, 18, 24].map(h => `<span>${new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', hour: 'numeric' }).format(h * H)}</span>`).join('')}</div>
  <div id="rows">${rows}</div>
  <div class="actions">${trip.anchor ? '<p class="hint">Your flights changed, so delete the earlier reminders from your calendar before adding these.</p>' : ''}<button class="primary" id="calendar">Add reminders to calendar</button>
  ${finished(trip) ? '' : '<button class="secondary" id="changed">My flight changed</button>'}<button class="secondary" id="edit">Edit trip</button></div>
  <p class="fine">This is general guidance for healthy adults, not medical advice. If you work shifts, have a sleep or mood disorder, or take regular medicine, check with your doctor. Never drive when you’re sleepy.</p>`;
  app.querySelectorAll('.row').forEach(b => b.onclick = () => {
    const y = b.getBoundingClientRect().top, id = b.dataset.day;
    open = open === +id ? -1 : +id; if (open === -1) { b.setAttribute('aria-expanded', false); b.nextElementSibling?.classList.contains('detail') && b.nextElementSibling.remove(); return; }
    showPlan(trip);
    const n = app.querySelector(`[data-day="${id}"]`); n.focus({ preventScroll: true }); scrollBy(0, n.getBoundingClientRect().top - y);
  });
  document.getElementById('edit').onclick = () => { clearInterval(tick); showForm(trip); scrollTo(0, 0); };
  if ($('changed')) $('changed').onclick = () => { showChange(trip); scrollTo(0, 0); };
  onHome = c => {
    const next = { ...trip, home: c };
    if (c.tz !== trip.home.tz) { delete next.anchor; next.from = today(c.tz); }
    if (Object.keys(validate(next)).length) { clearInterval(tick); showForm(next); check(next); return say(`Your flight times don’t work in ${c.name} time. Check them below.`); }
    save(next); open = null; showPlan(next);
  };
  document.getElementById('calendar').onclick = () => exportCalendar(plan);
  const s = document.getElementById('strategy');
  if (s) s.onclick = () => { const next = { ...trip, strategy: plan.adapt ? 'home' : 'adapt' }; save(next); showPlan(next); };
  tick = setInterval(() => { const n = document.getElementById('now'); if (n) n.innerHTML = nowBlock(plan, Date.now()); }, 30e3);
}

function row(plan, d, today, now) {
  const tz = d.place.tz, at = t => (wall(Math.min(Math.max(t, d.start), d.end), tz) / H - d.day * 24) / 24 * 100;
  const box = (a, b, c) => { const x = at(a); return `<b class="${c}" style="left:${x.toFixed(2)}%;width:${Math.max(0, at(b) - x).toFixed(2)}%"></b>`; };
  const ev = eventsOn(plan, d), order = { avoid: 0, seek: 1, sleep: 2, flight: 3 };
  const bars = ev.filter(e => e.type in order).sort((a, b) => order[a.type] - order[b.type]).map(e => box(e.start, e.end, e.type + '-c')).join('');
  const expanded = d.start === open;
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
  const clocks = two ? `<div class="clocks">${[here, dest].map(p => `<div><span>${esc(p.name)}</span><b>${clock(now, p.tz)}</b><span>${dayText(dayOf(now, p.tz), { weekday: 'long' })}</span></div>`).join('')}</div>` : '';
  const card = (title, text) => `<div class="now">${dial(plan, now)}${clocks}<strong>${title}</strong><p>${text}</p></div>`;
  const first = plan.days[0], last = plan.days.at(-1), home = plan.trip.home.tz;
  if (now < first.start) {
    const n = first.day - dayOf(now, home);
    return card(`Starts ${n === 1 ? 'tomorrow' : `in ${n} days`}`, `Keep your usual sleep times until ${esc(long(first.day))}.`);
  }
  if (now >= last.end) return card('This plan is finished', 'Edit the trip to plan your next one.');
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
  const phone = matchMedia('(pointer: coarse)').matches;
  if (phone && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
  say('Calendar file saved. Open it to add the reminders.');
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

/* ---------- Settings ---------- */
const dialog = $('settings');
function openSettings() {
  $('home-box').innerHTML = cityField('home-city', 'Home', homeCity(), 'Take-off and landing times at home use this city’s time zone.');
  wireCity('home-city', c => { if (c) { setHome(c); onHome(c); } });
  dialog.showModal();
}
$('open-settings').onclick = openSettings;
$('close-settings').onclick = () => dialog.close();
dialog.onclick = e => { if (e.target === dialog) dialog.close(); };

/* ---------- Start ---------- */
const saved = load();
if (saved && saved.home && !Object.keys(validate(saved)).length) showPlan(saved); else showForm(null);
document.addEventListener('visibilitychange', () => { const t = load(); if (!document.hidden && t && document.getElementById('now')) showPlan(t); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
