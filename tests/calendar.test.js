import test from 'node:test';
import assert from 'node:assert/strict';
import { toICS } from '../app/calendar.js';
test('calendar file is well formed', () => {
  const s = toICS([{ type: 'seek', start: Date.UTC(2027, 0, 4, 2), end: Date.UTC(2027, 0, 4, 5), title: 'Get bright light', note: 'Go outside, or sit by a window; if you can’t. '.repeat(3) }], 0);
  assert.match(s, /DTSTART:20270104T020000Z\r\n/); assert.match(s, /outside\\, or/);
  for (const l of s.split('\r\n')) assert.ok(Buffer.byteLength(l) <= 75);
  assert.equal(s.match(/^BEGIN:/gm).length, s.match(/^END:/gm).length);
});
