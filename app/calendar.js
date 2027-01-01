// Calendar file with alarms, so reminders work even when the app is closed.
const stamp = t => new Date(t).toISOString().replace(/[-:]|\.\d+/g, '');
const esc = s => s.replace(/([\\;,])/g, '\\$1').replace(/\n/g, '\\n');
function fold(line) { // RFC 5545: lines of at most 75 bytes
  const out = []; let cur = '', size = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (size + n > 74) { out.push(cur); cur = ' '; size = 1; }
    cur += ch; size += n;
  }
  return [...out, cur].join('\r\n');
}
export function toICS(items, now = Date.now()) {
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Jet Lag Planner//EN', 'CALSCALE:GREGORIAN'];
  for (const e of items) L.push('BEGIN:VEVENT', `UID:${e.type}-${e.start}@jetlag-planner`, `DTSTAMP:${stamp(now)}`,
    `DTSTART:${stamp(e.start)}`, `DTEND:${stamp(Math.max(e.end, e.start + 15 * 60e3))}`,
    `SUMMARY:${esc(e.title)}`, `DESCRIPTION:${esc(e.note)}`, 'TRANSP:TRANSPARENT',
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(e.title)}`, `TRIGGER:${e.type === 'sleep' ? '-PT30M' : 'PT0M'}`, 'END:VALARM', 'END:VEVENT');
  return [...L, 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n';
}
