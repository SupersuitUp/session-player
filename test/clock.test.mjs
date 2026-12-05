// The session clock: a session's time is its recorded start plus the work done so far, never the
// viewer's now.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sessionStart, sessionTime, menuBarText, statusText, normalizeClock } from '../src/clock.mjs';
import { validate } from '../src/scenario.mjs';

const sc = (source = {}, device) => ({
  format: 'supersuit-simulator/1', id: 'a', title: 'Rescue', persona: { name: 'Dana' }, ...(device ? { device } : {}),
  source: { kind: 'session', date: '2026-10-10', ...source }, chapters: [],
  turns: [{ id: 't1', at: 0, human: { text: 'Fix it', via: 'typed' }, intervention: null, steps: [{ label: 'fix', ms: 120000, count: 1 }], replies: [], artifacts: [] }],
  artifacts: [], cuts: [],
});
const parts = (d) => [d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()];

test('a session starts at its recorded startedAt, else nine in the morning on its date, never the viewer now', () => {
  assert.deepEqual(parts(sessionStart(sc())), [2026, 9, 10, 9, 0], 'no time of day recorded');
  assert.deepEqual(parts(sessionStart(sc({ startedAt: '2026-10-10T14:03:00' }))), [2026, 9, 10, 14, 3], 'a recorded start wins');
  assert.deepEqual(parts(sessionStart(sc({ startedAt: 'not a time' }))), [2026, 9, 10, 9, 0], 'an unreadable start is ignored, not shown as Invalid Date');
  assert.equal(sessionStart({ turns: [] }).getHours(), 9, 'no date at all: still a fixed morning');
  assert.equal(statusText(sessionTime(sc(), 13 * 60000)), '9:13', 'it moves with the work done');
  assert.equal(menuBarText(sessionTime(sc({ startedAt: '2026-10-10T14:03:00' }), 120000)), 'Sat Oct 10  2:05 PM');
  assert.equal(statusText(sessionTime(sc(), NaN)), '9:00');
  assert.equal(normalizeClock('WALL'), 'wall');
  assert.equal(normalizeClock(undefined), 'session');
  assert.equal(normalizeClock('sideways'), 'session');
});

test('startedAt, when a scenario carries one, must be a date and time', () => {
  assert.deepEqual(validate(sc({ startedAt: '2026-10-10T14:03:00' })), []);
  assert.deepEqual(validate(sc()), []);
  assert.match(validate(sc({ startedAt: 'tea time' })).join('\n'), /source\.startedAt must be a date and time/);
  assert.match(validate(sc({ startedAt: 1760100000 })).join('\n'), /source\.startedAt/);
});

