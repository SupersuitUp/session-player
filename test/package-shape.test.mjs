// After the move, this repo holds the open format and its tools; the one player is the life player.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const at = (f) => new URL(`../${f}`, import.meta.url);

test('no player is left here, and the embed line is still documented', () => {
  for (const f of ['src/player.mjs', 'src/player-css.mjs', 'src/gesture.mjs', 'src/embed.mjs', 'src/loader.js', 'src/serve.mjs', 'src/playback.mjs']) assert.ok(!existsSync(at(f)), f);
  for (const f of ['src/convert.mjs', 'src/device.mjs', 'src/cowork.mjs', 'src/clock.mjs']) assert.ok(existsSync(at(f)), `${f} stays: the converter or a vendor step needs it`);
  const pkg = JSON.parse(readFileSync(at('package.json'), 'utf8'));
  assert.deepEqual(Object.keys(pkg.exports).sort(), ['.', './package.json']);
  assert.equal(pkg.peerDependencies, undefined, 'no React: nothing here draws');
  assert.match(readFileSync(at('README.md'), 'utf8'), /continentalworks\.ai\/simulator\/embed\.js/);
});

test('the measured summary is a format tool, imported from the root', async () => {
  const { summarize, duration } = await import('@supersuit/session-player');
  const step = (ms, extra = {}) => ({ label: 's', tool: 'Bash', ms, count: 1, ...extra });
  const ask = { questions: [{ question: 'Which?', options: [], answer: 'A', chosen: null }], dismissed: false };
  const record = {
    turns: [
      { id: 't1', human: { text: 'go' }, intervention: null, steps: [step(431000), step(262000, { ask })], replies: [], artifacts: ['a1'] },
      { id: 't2', human: { text: 'stop' }, intervention: 'redirect', steps: [step(30000, { idleMs: 600000 })], replies: [], artifacts: [] },
    ],
    artifacts: [{ id: 'a1', kind: 'link', title: 'x', turn: 't1' }],
  };
  assert.deepEqual(summarize(record), { commands: 2, steps: 2, agentMs: 461000, decisions: 1, redirects: 1, artifacts: 1, idleMs: 600000, decisionMs: 262000 });
  assert.equal(duration(400), 'under a second');
  assert.equal(duration(42000), '42 s');
  assert.equal(duration(1721661), '29 min');
  assert.equal(duration(2 * 3600000 + 13 * 60000), '2 h 13 min');
});

test('the device names only the player used are gone from the root', async () => {
  const root = await import('@supersuit/session-player');
  for (const n of ['resolveDevice', 'classifyViewer', 'normalizeMode', 'MODES']) assert.equal(root[n], undefined, n);
  assert.equal(typeof root.deviceFromSession, 'function');
  assert.deepEqual(root.DEVICES, ['iphone', 'macbook']);
});

test('the CLI no longer serves a player: serve is an unknown command', async () => {
  const { spawnSync } = await import('node:child_process');
  const cli = new URL('../bin/simulator.mjs', import.meta.url).pathname;
  assert.doesNotMatch(spawnSync(process.execPath, [cli, '--help'], { encoding: 'utf8' }).stdout, /serve/);
  const r = spawnSync(process.execPath, [cli, 'serve', 'x.json'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown command: serve/);
});
