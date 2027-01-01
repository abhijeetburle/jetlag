// Time zone helpers built on Intl, so daylight saving is always handled.
export const H = 3600e3;
const fmts = new Map();
function fmt(tz) {
  if (!fmts.has(tz)) fmts.set(tz, new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric' }));
  return fmts.get(tz);
}
// Local wall-clock reading of an instant, encoded as if it were UTC.
export function wall(t, tz) {
  const p = {};
  for (const x of fmt(tz).formatToParts(t)) p[x.type] = +x.value;
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}
// Inverse: wall-clock reading in a zone -> instant.
export function instant(w, tz) {
  let t = w - (wall(w, tz) - w);
  return w - (wall(t, tz) - t);
}
export const parseLocal = (s, tz) => instant(Date.parse(s + ':00Z'), tz); // "YYYY-MM-DDTHH:MM"
export const dayOf = (t, tz) => Math.floor(wall(t, tz) / (24 * H));       // day number
export const dayStart = (day, tz) => instant(day * 24 * H, tz);
export const offset = (t, tz) => (wall(t, tz) - Math.floor(t / 1000) * 1000) / H;
export const parseHM = s => { const [h, m] = s.split(':').map(Number); return h + m / 60; };
