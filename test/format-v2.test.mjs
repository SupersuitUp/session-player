// One record for the one player (mobile life player design, A, 2026-12-03): the engine's story and the session
// format on one clock, with one `screen` event. Both old formats upgrade when read and still check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validate, upgrade, FORMAT2 } from '../src/index.mjs';
import { boardScenario } from './fixtures.mjs';

const scenario = () => boardScenario({ device: 'iphone' });

const LARK = JSON.parse(readFileSync(new URL('./fixtures/larkfield.story.json', import.meta.url), 'utf8'));
const v2 = (over = {}) => ({ ...upgrade(scenario()), ...over });

test('a version 1 scenario upgrades onto one clock, keeps every session field, and checks', () => {
  const s1 = scenario();
  const s = upgrade(s1);
  assert.equal(s.format, FORMAT2);
  assert.deepEqual(validate(s), []);
  assert.equal(s.devices.length, 1);
  assert.equal(s.turns[0].at, s1.turns[0].at, 'a turn keeps its real time');
  assert.ok(s.turns.every((t) => t.device === s.devices[0].id));
  for (const k of ['persona', 'source', 'artifacts', 'cuts']) assert.deepEqual(s[k], s1[k]);
  assert.equal(s.clock.chapters.length, (s1.chapters ?? []).length, 'one chapter list, on the clock');
  assert.equal(s.chapters, undefined);
});

test('the engine story (Larkfield) upgrades field for field and checks', () => {
  const s = upgrade(LARK);
  assert.deepEqual(validate(s), []);
  assert.deepEqual(s.events.length, LARK.events.length);
  assert.ok(s.events.some((e) => e.kind === 'screen' && e.app === 'supertools' && e.view === 'review'), 'a review event becomes a Supertools screen');
  assert.deepEqual(s.turns, [], 'a story with no turns is still a record');
});

test('the screen rules', () => {
  const base = v2();
  const phone = base.devices[0].id;
  const add = (e) => validate({ ...base, devices: [...base.devices, { id: 'mac', kind: 'macbook' }], person: [{ at: 0, until: 1e9, pose: 'walking', device: phone, source: 'staged' }], events: [e] });
  assert.match(add({ at: 1, device: phone, kind: 'screen', app: 'web', source: 'real', ref: 'x' }).join(), /app must be one of/);
  assert.match(add({ at: 1, device: phone, kind: 'screen', app: 'page', source: 'real', ref: 'x' }).join(), /page needs an image/);
  assert.match(add({ at: 1, device: phone, kind: 'screen', app: 'supertools', view: 'review', data: { title: 'T' }, source: 'real', ref: 'x' }).join(), /data needs a title and text/);
  assert.match(add({ at: 1, device: 'mac', kind: 'screen', app: 'claude-code', source: 'real', ref: 'x' }).join(), /needs a why/);
  assert.deepEqual(add({ at: 1, device: 'mac', kind: 'screen', app: 'claude-code', why: 'WhatsApp shows its code only on the Mac', source: 'real', ref: 'x' }), []);
  assert.match(add({ at: 1, device: phone, kind: 'screen', app: 'page', image: { id: 'p', src: 'assets/p.webp' }, html: '<p>', source: 'real', ref: 'x' }).join(), /no html/);
});

test('the rules both old checkers held', () => {
  const b = v2({ board: [{ key: 'held', label: 'Held', at: 5, value: 5, from: 'run/x.md', source: 'staged' }] });
  assert.match(validate(b).join(), /a staged value cannot set the board/);
  assert.match(validate(v2({ events: [{ at: 1, device: v2().devices[0].id, kind: 'chat', text: 'x', source: 'real' }] })).join(), /real event needs a ref/);
  assert.match(validate(v2({ source: { kind: 'persona' } })).join(), /persona record needs recastFrom/);
});

test('one clock: a step never moves its turn', () => {
  const s = v2();
  s.turns[0].steps[0].ms = 9e9;
  assert.deepEqual(validate(s), []);
  assert.equal(s.turns[0].at, scenario().turns[0].at);
});
