// The converter drafts each screen from the transcript (mobile life player design, E). Never a Mac step from a
// tool's name: osascript is also how a text goes out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftScreens } from '../src/screens.mjs';

const t0 = Date.parse('2026-12-05T23:00:00Z');
const line = (s, message) => ({ timestamp: new Date(t0 + s * 1000).toISOString(), message });
const tool = (s, name, input) => line(s, { role: 'assistant', content: [{ type: 'tool_use', name, input }] });
const say = (s, text) => line(s, { role: 'assistant', content: [{ type: 'text', text }] });

test('pages, reviews and a real Mac step are drafted; an osascript send is not a Mac step', () => {
  const d = draftScreens([
    tool(10, 'Write', { file_path: '/w/documents/dinner.html', content: '<h1>Dinner</h1>' }),
    tool(20, 'mcp__plugin_supersuit_supersuit-tools__present_choice_experience', { choice_type: 'mark-up', title: 'Dinner page for Saturday', why: 'The guests wait on it' }),
    tool(30, 'Bash', { command: "osascript -e 'tell application \"Messages\" to send \"hi\"'" }),
    say(40, 'WhatsApp shows its code only on the Mac. Scan the code on your Mac with your phone. Then come back here.'),
  ]);
  assert.deepEqual(d.map((x) => [x.app, x.at]), [['page', 10000], ['supertools', 20000], ['claude-code', 40000]]);
  assert.equal(d[1].view, 'review');
  assert.deepEqual(d[1].data, { title: 'Dinner page for Saturday', text: 'The guests wait on it' });
  assert.equal(d[2].why, 'Scan the code on your Mac with your phone.', 'the why is the sentence that asks, not the first one');
  assert.equal(d[2].keep, false, 'a Mac step starts left out: the member keeps it only when it was real');
});

// Made-up fixtures below, in the same shape: lines as Claude Code writes them, with type and ids.
const typed = (s, text) => ({ type: 'user', origin: { kind: 'human' }, timestamp: new Date(t0 + s * 1000).toISOString(), message: { role: 'user', content: text } });
const use = (s, id, name, input, cwd = '/w') => ({ type: 'assistant', uuid: `a${s}`, cwd, timestamp: new Date(t0 + s * 1000).toISOString(), message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
const result = (s, id, text) => ({ type: 'user', timestamp: new Date(t0 + s * 1000).toISOString(), toolUseResult: {}, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text }] } });
const reply = (s, text) => ({ type: 'assistant', uuid: `r${s}`, timestamp: new Date(t0 + s * 1000).toISOString(), message: { role: 'assistant', content: [{ type: 'text', text }] } });

test('a page is the file at the session\'s last commit, drafted once at the last time it was touched', () => {
  const d = draftScreens([
    typed(0, 'make the dinner page'),
    use(5, 't1', 'Write', { file_path: '/w/site/dinner.html', content: 'x' }),
    use(9, 't2', 'Edit', { file_path: '/w/site/dinner.html', old_string: 'x', new_string: 'y' }),
    use(12, 't3', 'Bash', { command: 'git commit -m "dinner page"' }),
    result(13, 't3', '[main 1a2b3c4] dinner page\n 1 file changed'),
    use(14, 't4', 'Write', { file_path: '/w/src/app.js', content: 'code is not a page' }),
  ]);
  assert.deepEqual(d.map((x) => [x.app, x.at, x.ref, x.file]), [['page', 9000, '1a2b3c4:site/dinner.html', '/w/site/dinner.html']]);
});

test('a supertool is a write under apps/<id>/ or the supertool skill; questions and waiting cards keep their view', () => {
  const d = draftScreens([
    typed(0, 'a tracker for my runs'),
    use(2, 's1', 'Skill', { skill: 'supersuit:create-or-update-a-personal-supertool' }),
    use(4, 's2', 'Write', { file_path: '/w/apps/runs/screen.mjs', content: 'x' }),
    use(6, 's3', 'mcp__x__present_choice_experience', { choice_type: 'pick-one', title: 'Which colour?' }),
    use(7, 's4', 'mcp__x__present_choice_experience', { choice_type: 'something-else', title: 'Later', why: 'when it is ready' }),
  ]);
  assert.deepEqual(d.map((x) => [x.app, x.view ?? null]), [['supertool', null], ['supertools', 'question'], ['supertools', 'waiting']]);
  assert.equal(d[0].file, '/w/apps/runs/screen.mjs');
  assert.deepEqual(d[1].data, { title: 'Which colour?', text: 'Which colour?' });
});

test('a Mac step is drafted only while the person is on the phone, and never from a tool alone', () => {
  const atDesk = [typed(0, 'set up WhatsApp'), reply(3, 'Scan the code on your Mac to link it.')].map((o) => ({ ...o, cwd: '/Users/someone/w', entrypoint: 'cli', promptSource: 'typed' }));
  assert.deepEqual(draftScreens(atDesk), []);
  const fromPhone = [typed(0, 'set up WhatsApp'), use(1, 'o1', 'Bash', { command: 'osascript -e "tell application \\"System Events\\""' }), reply(3, 'Scan the QR code with your phone.')];
  assert.deepEqual(draftScreens(fromPhone).map((x) => [x.app, x.device, x.at]), [['claude-code', 'computer', 3000]]);
});

// Ruling 60: a Mac step is an instruction to the person, never a status line; at most one for each turn.
test('a status line about the Mac is not a step; an instruction to the person is, once a turn', () => {
  const status = [typed(0, 'is it fixed?'), reply(2, 'Yes. The fix is on your Mac, and your Mac is busy with the build.')];
  assert.deepEqual(draftScreens(status), []);
  const ask = [
    typed(0, 'link the app'),
    reply(2, 'Nearly there. Open System Settings on your Mac and allow it.'),
    reply(4, 'Then open System Settings on your Mac again and turn it on.'),
    typed(6, 'done, what next?'),
    reply(8, "When you're at your Mac, sign in to the app."),
  ];
  const d = draftScreens(ask);
  assert.deepEqual(d.map((x) => [x.app, x.at, x.why]), [
    ['claude-code', 2000, 'Open System Settings on your Mac and allow it.'],
    ['claude-code', 8000, "When you're at your Mac, sign in to the app."],
  ]);
});

test('a supertool written from a Windows computer is drafted like one from a Mac', () => {
  const d = draftScreens([
    { ...typed(0, 'a tracker for my runs'), entrypoint: 'remote' },
    { ...use(4, 's2', 'Write', { file_path: 'C:\\Users\\someone\\w\\apps\\runs\\screen.mjs', content: 'x' }, 'C:\\Users\\someone\\w'), entrypoint: 'remote' },
  ]);
  assert.deepEqual(d.map((x) => x.app), ['supertool']);
});
