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
  // Another Mac app Pluma drives (engine 0.18.0): a window titled with the app's name.
  assert.match(add({ at: 1, device: 'mac', kind: 'screen', app: 'app', why: 'Pluma drives Finder', source: 'real', ref: 'x' }).join(), /app needs a name/);
  assert.deepEqual(add({ at: 1, device: 'mac', kind: 'screen', app: 'app', name: 'Finder', by: 'pluma', why: 'Pluma drives Finder', acts: [{ at: 0, kind: 'click', x: 10, y: 10 }], source: 'real', ref: 'x' }), []);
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

test('the upgraded clock keeps the start as written and the record\'s own zone', () => {
  for (const startedAt of ['2026-10-12T14:03:00', '2026-10-12T14:03:00-04:00', '2026-10-12T18:03:00Z']) {
    const s1 = { ...scenario(), source: { kind: 'session', date: '2026-10-12', startedAt } };
    assert.equal(upgrade(s1).clock.start, startedAt);
  }
  const z = upgrade({ ...scenario(), source: { kind: 'session', startedAt: '2026-10-12T14:03:00', timezone: 'America/Chicago' } });
  assert.equal(z.clock.timezone, 'America/Chicago');
  assert.equal(upgrade(scenario()).clock.start, '2026-10-28T09:00:00', 'no startedAt: nine in the morning on the date, as a wall time');
});

test('the engine story keeps its title card beside the plain title', () => {
  const s = upgrade(LARK);
  assert.deepEqual(s.titleCard, LARK.title);
  assert.equal(s.title, LARK.title.line1);
});

test('a supertools screen needs its data', () => {
  const base = v2();
  const e = { at: 1, device: base.devices[0].id, kind: 'screen', app: 'supertools', view: 'home', source: 'real', ref: 'x' };
  assert.match(validate({ ...base, events: [e] }).join(), /data needs a title and text/);
  assert.deepEqual(validate({ ...base, events: [{ ...e, data: { title: 'T', text: 'x' } }] }), []);
});

// Ruling 56: a review holds the phone until it is answered, not for the screen's default.
test('an upgraded review screen holds 1 ms past its answer, or for the review\'s own hold', () => {
  const s = upgrade(LARK);
  const reviews = LARK.events.map((e, i) => [e, i]).filter(([e]) => e.kind === 'review');
  for (const [e, i] of reviews) {
    const answer = LARK.events.find((x) => x.kind === 'tap' && x.device === e.device && x.at > e.at);
    assert.equal(s.events[i].hold, answer.at - e.at + 1, `review at ${e.at}: the answer falls inside the hold (Ruling 61)`);
  }
  assert.equal(s.events[reviews[0][1]].hold, 2016603 - 1692909 + 1, 'Larkfield: the verdict is approved 323 s later');
  const own = upgrade({ ...LARK, events: [{ ...reviews[0][0], hold: 5000 }] });
  assert.equal(own.events[0].hold, 5000);
  const unanswered = upgrade({ ...LARK, events: [reviews[0][0]] });
  assert.equal(unanswered.events[0].hold, undefined, 'no answer and no hold: the player keeps its default');
});

test('an upgraded recast carries recastFrom on the record, where version 2 asks for it', () => {
  const s1 = { ...scenario(), source: { ...scenario().source, kind: 'persona', illustrative: true, recastFrom: 'session-abc' } };
  const s = upgrade(s1);
  assert.equal(s.recastFrom, 'session-abc');
  assert.equal(s.source.recastFrom, undefined);
  assert.deepEqual(validate(s), []);
});
