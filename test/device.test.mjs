// Where a session ran: a scenario records it as an iPhone or a MacBook, the converter reads it from the
// transcript when it can, and a recast keeps it. The life player draws the device.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deviceFromSession, DEVICES } from '../src/device.mjs';
import { validate } from '../src/scenario.mjs';
import { convert } from '../src/convert.mjs';
import { recast } from '../src/recast.mjs';

const sc = (extra = {}) => ({
  format: 'supersuit-simulator/1', id: 'a', title: 'A day as Dana', persona: { name: 'Dana' }, source: { kind: 'session' }, chapters: [],
  turns: [{ id: 't1', at: 0, human: { text: 'go Dana', via: 'typed', choices: [] }, intervention: null, steps: [], replies: [], artifacts: [] }],
  artifacts: [], cuts: [], ...extra,
});

test('a scenario may record where it ran, and only as an iPhone or a MacBook', () => {
  assert.deepEqual(DEVICES, ['iphone', 'macbook']);
  assert.deepEqual(validate(sc()), []);
  assert.deepEqual(validate(sc({ device: 'macbook' })), []);
  assert.deepEqual(validate(sc({ device: 'iphone' })), []);
  assert.match(validate(sc({ device: 'ipad' })).join(), /device must be one of iphone, macbook/);
});

// The promote flow converts the real session, so the converter records where it ran when the
// transcript says so: typed into an interactive terminal (or the desktop app) on a Mac.
const line = (o) => JSON.stringify({ sessionId: 's', timestamp: '2026-01-01T00:00:00Z', ...o });
const humanLine = (entrypoint, promptSource, cwd = '/Users/someone/work') => line({ type: 'user', entrypoint, promptSource, cwd, origin: { kind: 'human' }, message: { content: 'ship it' } });

test('the converter marks a Mac terminal session as a MacBook, and leaves anything it cannot tell unset', () => {
  const parse = (s) => s.split('\n').map((l) => JSON.parse(l));
  assert.equal(deviceFromSession(parse([humanLine('cli', 'typed'), humanLine('cli', 'queued')].join('\n'))), 'macbook');
  assert.equal(deviceFromSession(parse(humanLine('claude-desktop', 'sdk'))), 'macbook');
  // Remote Control and the SDK: could be the phone or a browser, so not determinable.
  assert.equal(deviceFromSession(parse(humanLine('sdk-cli', 'sdk'))), undefined);
  // A terminal that is not a Mac is not a MacBook.
  assert.equal(deviceFromSession(parse(humanLine('cli', 'typed', '/home/someone/work'))), undefined);
  assert.equal(convert(parse(humanLine('cli', 'typed'))).device, 'macbook');
  assert.equal('device' in convert(parse(humanLine('sdk-cli', 'sdk'))), false);
  assert.equal(convert(parse(humanLine('sdk-cli', 'sdk')), { device: 'iphone' }).device, 'iphone');
});

test('a recast keeps where the real session ran', () => {
  const out = recast(sc({ device: 'macbook' }), { id: 'b', title: 'B', persona: { name: 'Bo' }, forbid: [] });
  assert.equal(out.device, 'macbook');
});

test('a recast spec can state where the session ran when the source could not tell (0.7.0)', () => {
  const base = { id: 'b', title: 'B', persona: { name: 'Bo' }, forbid: [] };
  assert.equal(recast(sc({}), { ...base, device: 'macbook' }).device, 'macbook');
  assert.equal(recast(sc({ device: 'macbook' }), base).device, 'macbook', 'no spec device keeps the source');
  assert.throws(() => recast(sc({}), { ...base, device: 'laptop' }), /iphone or macbook/);
});

