import { buildPlan, validate, eventsOn } from './engine.js';
import { H, wall, dayOf } from './time.js';
import { search, deviceCity } from './cities.js';
import { toICS } from './calendar.js';

const app = document.getElementById('app'), status = document.getElementById('status');
const KEY = 'jetlag-trip';
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
const save = t => { try { localStorage.setItem(KEY, JSON.stringify(t)); } catch { say('This browser is blocking storage, so your trip won’t be kept.'); } };
let sayTimer;
function say(msg) { status.textContent = msg; clearTimeout(sayTimer); sayTimer = setTimeout(() => status.textContent = '', 6000); }

const clock = (t, tz) => new Intl.DateTimeFormat(undefined, { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(t);
const dayText = (d, o) => new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', ...o }).format(d * 24 * H);
const long = d => dayText(d, { weekday: 'long', day: 'numeric', month: 'long' });
const short = d => dayText(d, { day: 'numeric', month: 'short' });
const hoursText = n => { const a = Math.abs(n), w = Math.floor(a), f = { 0.25: '¼', 0.5: '½', 0.75: '¾' }[a - w] ?? ''; return `${w || ''}${f} ${a <= 1 ? 'hour' : 'hours'}`; };

/* ---------- Trip form ---------- */
function showForm(trip) {
  const here = deviceCity();
  const t = trip ?? { home: here, dest: null, roundTrip: true, bed: '23:00', wake: '07:00', prep: 3, melatonin: false, strategy: 'adapt' };
  const pick = { home: t.home, dest: t.dest };
  const city = (k, label, hint) => `<div class="field"><label for="${k}">${label}</label>
    <input id="${k}" autocomplete="off" autocapitalize="words" spellcheck="false" placeholder="Type a city" value="${esc(pick[k]?.name ?? '')}" aria-describedby="${k}-note">
    <div id="${k}-list"></div><div id="${k}-note" class="hint">${hint}</div><div class="error" data-error="${k}"></div></div>`;
  const when = (k, label) => `<div class="field"><label for="${k}">${label}</label>
    <input id="${k}" type="datetime-local" value="${esc(t[k] ?? '')}"><div class="error" data-error="${k}"></div></div>`;
  app.innerHTML = `<h1>${trip ? 'Edit your trip' : 'Arrive ready, and come home ready'}</h1>
  <p class="soft">Enter your flights to get a day-by-day plan for sleep and light, both ways.</p>
  <form novalidate>
    <fieldset><legend>Going</legend>
      ${city('home', 'Home', here && !trip ? 'Set from your phone’s time zone. Change it if another city is closer.' : '')}
      ${city('dest', 'Destination', '')}
      ${when('depart', 'Take-off, home time')}
      ${when('arrive', 'Landing, destination time')}
    </fieldset>
    <fieldset><legend>Coming back</legend>
      <div class="check"><input type="checkbox" id="roundTrip" ${t.roundTrip ? 'checked' : ''}><label for="roundTrip">Plan my return too</label></div>
      <div id="back" style="display:grid;gap:.875rem">${when('returnDepart', 'Take-off, destination time')}${when('returnArrive', 'Landing, home time')}</div>
    </fieldset>
    <fieldset><legend>Your sleep</legend>
      <div class="pair">
        <div class="field"><label for="bed">Usual bedtime</label><input id="bed" type="time" value="${esc(t.bed)}"></div>
        <div class="field"><label for="wake">Usual wake time</label><input id="wake" type="time" value="${esc(t.wake)}"></div>
      </div><div class="error" data-error="sleep"></div>
      <div class="field"><label for="prep">Start adjusting before each flight</label>
        <select id="prep">${[['0', 'Not before I fly'], ['1', '1 day before'], ['2', '2 days before'], ['3', '3 days before']].map(([v, l]) => `<option value="${v}" ${+v === t.prep ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <div class="hint">Your sleep moves by 1 hour each day.</div></div>
      <div class="check"><input type="checkbox" id="melatonin" ${t.melatonin ? 'checked' : ''}><label for="melatonin">Include melatonin times</label>
        <div class="hint">Ask a doctor or pharmacist first, especially if you are pregnant, have epilepsy or take other medicine. Some countries require a prescription.</div></div>
    </fieldset>
    <div class="actions" style="margin-top:0"><button class="primary">${trip ? 'Save changes' : 'Make my plan'}</button>
    ${trip ? '<button type="button" class="secondary" id="cancel">Cancel</button><button type="button" class="secondary" id="remove">Delete trip</button>' : ''}</div>
  </form>`;
  const $ = id => document.getElementById(id);
  for (const k of ['home', 'dest']) {
    const input = $(k), list = $(k + '-list');
    input.oninput = () => {
      pick[k] = null;
      const found = search(input.value);
      list.innerHTML = found.length ? `<ul class="options">${found.map((c, i) => `<li><button type="button" data-i="${i}">${esc(c.name)} <span class="soft">${esc(c.country)}</span></button></li>`).join('')}</ul>`
        : input.value.trim().length > 1 ? '<p class="hint">No match. Try the nearest big city.</p>' : '';
      list.querySelectorAll('button').forEach(b => b.onclick = () => choose(found[b.dataset.i]));
    };
    const choose = c => { pick[k] = c; input.value = c.name; list.innerHTML = ''; $(k + '-note').textContent = `${c.country}, now ${clock(Date.now(), c.tz)}`; };
    input.onkeydown = e => { const f = search(input.value)[0]; if (e.key === 'Enter' && !pick[k] && f) { e.preventDefault(); choose(f); } };
    input.onfocus = () => input.select();
  }
  const sync = () => $('back').style.display = $('roundTrip').checked ? 'grid' : 'none';
  $('roundTrip').onchange = sync; sync();
  // Save some scrolling through the date picker.
  for (const [a, b] of [['depart', 'arrive'], ['arrive', 'returnDepart'], ['returnDepart', 'returnArrive']])
    $(a).onchange = () => { if (!$(b).value) $(b).value = $(a).value; };
  if (trip) {
    $('cancel').onclick = () => showPlan(trip);
    $('remove').onclick = () => { if (confirm('Delete this trip and its plan? This can’t be undone.')) { localStorage.removeItem(KEY); showForm(null); scrollTo(0, 0); } };
  }
  app.querySelector('form').onsubmit = e => {
    e.preventDefault();
    const v = id => $(id).value;
    const next = { ...t, ...pick, depart: v('depart'), arrive: v('arrive'), returnDepart: v('returnDepart'), returnArrive: v('returnArrive'),
      roundTrip: $('roundTrip').checked, bed: v('bed'), wake: v('wake'), prep: +v('prep'), melatonin: $('melatonin').checked };
    const err = validate(next);
    app.querySelectorAll('[data-error]').forEach(x => {
      x.textContent = err[x.dataset.error] ?? '';
      $(x.dataset.error)?.setAttribute('aria-invalid', x.dataset.error in err);
    });
    const first = Object.keys(err)[0];
    if (first) { $(first === 'sleep' ? 'bed' : first).focus(); return; }
    // Preparation can't start in the past, but a later edit must not drop days already done.
    if (!trip || trip.depart !== next.depart || trip.home.tz !== next.home.tz || !trip.from)
      next.from = new Date(dayOf(Date.now(), next.home.tz) * 24 * H).toISOString().slice(0, 10);
    save(next); showPlan(next); scrollTo(0, 0);
  };
}

/* ---------- Wording ---------- */
function describe(e, tz) {
  const h = (wall(e.start, tz) / H) % 24, daylight = h >= 7 && h < 18;
  switch (e.type) {
    case 'sleep': return e.kind === 'nap' ? ['Nap on the plane', 'It breaks up a very long stretch awake. Set an alarm.']
      : e.kind === 'flight' ? ['Sleep on the plane', 'It’s night where your plan is heading. Use an eye mask and earplugs.']
      : ['Sleep', 'Keep the room dark and cool.'];
    case 'seek': return ['Get bright light', daylight ? 'Go outside, or sit by a window if you can’t.' : 'Turn on bright indoor lights. Screens are fine now.'];
    case 'avoid': return ['Avoid bright light', daylight ? 'Stay indoors or wear sunglasses, but not while driving.' : 'Dim the lights and put screens away.'];
    case 'caffeine': return ['Last coffee or tea', 'Caffeine after this can keep you awake at bedtime.'];
    case 'melatonin': return ['Take melatonin, if you use it', 'Low doses work. Follow the label and your pharmacist’s advice.'];
    case 'flight': return ['Flight', 'Set your watch to the new time at take-off. Drink water and go easy on alcohol.'];
  }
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

  const move = (leg, who) => !leg?.shift ? '' : ` ${who}, your body clock moves ${leg.shift > 0 ? 'earlier' : 'later'}${Math.abs(leg.shift) > 12 ? ', which is quicker even though it’s the long way round' : ''}.`;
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
  <div class="actions"><button class="primary" id="calendar">Add reminders to calendar</button><button class="secondary" id="edit">Edit trip</button></div>
  <p class="fine">This is general guidance for healthy adults, not medical advice. If you work shifts, have a sleep or mood disorder, or take regular medicine, check with your doctor. Never drive when you’re sleepy.</p>`;
  app.querySelectorAll('.row').forEach(b => b.onclick = () => {
    const y = b.getBoundingClientRect().top, id = b.dataset.day;
    open = open === +id ? -1 : +id; if (open === -1) { b.setAttribute('aria-expanded', false); b.nextElementSibling?.classList.contains('detail') && b.nextElementSibling.remove(); return; }
    showPlan(trip);
    const n = app.querySelector(`[data-day="${id}"]`); n.focus({ preventScroll: true }); scrollBy(0, n.getBoundingClientRect().top - y);
  });
  document.getElementById('edit').onclick = () => { clearInterval(tick); showForm(trip); scrollTo(0, 0); };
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
    const [title, note] = describe(e, tz);
    if (e.type === 'flight') {
      if (e.end > d.start && e.end <= d.end) items.push([e.end, 'Land', d.phase === 'travel' && plan.adapt ? 'If you’re struggling before mid-afternoon, a 20-minute nap is fine.' : '', 'flight-c']);
    } else if (e.type === 'sleep' && e.start < d.start) items.push([e.end, 'Wake up', '', 'sleep-c']);
    else if (e.end === e.start) items.push([e.start, title, note, colour(e)]);
    else if (e.start >= d.start) items.push([e.start, title, note, colour(e), e.end]);
  }
  // Take-off belongs to the day you leave, in local time there.
  const off = plan.events.find(e => e.type === 'flight' && e.start === d.end);
  if (off) items.push([off.start, 'Take off', describe(off, tz)[1], 'flight-c']);
  items.sort((a, b) => a[0] - b[0]);
  return `<div class="detail"><h2>${esc(long(d.day))}</h2><p class="soft">${head} Times are for ${esc(d.place.name)}.</p>
  ${items.length ? `<ol>${items.map(([t, title, note, c, end]) => `<li><i class="${c}"></i><div><time>${clock(t, tz)}${end ? ` to ${clock(end, tz)}` : ''}</time><strong>${title}</strong>${note ? `<span class="soft">${note}</span>` : ''}</div></li>`).join('')}</ol>` : ''}</div>`;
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
  const leg = [...plan.legs].reverse().find(l => l.cycles[0].t <= now) ?? plan.legs[0];
  if (!leg?.shift) return '';
  const left = Math.abs((leg.cycles.findLast(c => c.t <= now) ?? leg.cycles[0]).left), total = Math.abs(leg.shift);
  const done = total - left, going = leg === plan.legs[0];
  return `<div class="progress"><div><h2>Body clock, ${going ? 'going' : 'coming back'}</h2><span class="soft">${done < .1 ? `${hoursText(total)} to shift` : left < .1 ? 'Fully adjusted' : `${hoursText(left)} left to shift`}</span></div>
    <div class="tube" aria-hidden="true"><div class="liquid" style="width:${(done / total * 100).toFixed(1)}%"><svg viewBox="0 0 10 40" preserveAspectRatio="none"><path d="M0 0H6C10 9 2 17 5 25C7 31 6 36 3 40H0Z"/></svg></div></div></div>`;
}

function nowBlock(plan, now) {
  const card = (title, text) => `<div class="now">${dial(plan, now)}<strong>${title}</strong><p>${text}</p></div>`;
  const first = plan.days[0], last = plan.days.at(-1), home = plan.trip.home.tz;
  if (now < first.start) {
    const n = first.day - dayOf(now, home);
    return card(`Starts ${n === 1 ? 'tomorrow' : `in ${n} days`}`, `Keep your usual sleep times until ${esc(long(first.day))}.`);
  }
  if (now >= last.end) return card('This plan is finished', 'Edit the trip to plan your next one.');
  const tz = (plan.days.find(d => now >= d.start && now < d.end) ?? last).place.tz;
  const rank = { sleep: 0, avoid: 1, seek: 1, flight: 3 };
  const cur = plan.events.filter(e => e.type in rank && e.start <= now && e.end > now).sort((a, b) => rank[a.type] - rank[b.type])[0];
  const next = plan.events.find(e => e.start > now && e !== cur);
  const nextText = next ? `Next, ${describe(next, tz)[0].toLowerCase()} at ${clock(next.start, tz)}${dayOf(next.start, tz) !== dayOf(now, tz) ? ` on ${dayText(dayOf(next.start, tz), { weekday: 'long' })}` : ''}.` : '';
  if (!cur) return card('Nothing to do right now', nextText);
  const [title, note] = describe(cur, tz);
  return card(`${title} until ${clock(cur.end, tz)}`, `${note} ${nextText}`);
}

async function exportCalendar(plan) {
  const active = plan.days.filter(d => d.phase !== 'settled');
  const items = plan.events.filter(e => e.type !== 'flight' && e.end > Date.now() && active.some(d => e.start >= d.start && e.start < d.end))
    .map(e => { const d = plan.days.find(x => e.start >= x.start && e.start < x.end); const [title, note] = describe(e, d.place.tz); return { ...e, title, note }; });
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

/* ---------- Start ---------- */
const saved = load();
if (saved && saved.home && !Object.keys(validate(saved)).length) showPlan(saved); else showForm(null);
document.addEventListener('visibilitychange', () => { const t = load(); if (!document.hidden && t && document.getElementById('now')) showPlan(t); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
