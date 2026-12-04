// Drafts a scenario from a Claude Code session transcript (~/.claude/projects/<dir>/<id>.jsonl).
//
// The hard part is telling what the PERSON typed from everything else that arrives as a
// "user" line: tool results, skill bodies, task notifications, peer-session messages and
// interrupt markers. Get that wrong and the replay shows the agent talking to itself.
//
// This drafts; it does not publish. Anonymizing people is the promote skill's job. What the
// converter guarantees is a floor: no credential-shaped string and no home path survives,
// and every edit it makes is written to `cuts`, so nothing is staged silently.

import { FORMAT } from './scenario.mjs';
import { openableUrl, linkParts } from './links.mjs';
import { deviceFromSession } from './device.mjs';
import { shellSays, coworkEvents, coworkPeer, partJoiner } from './cowork.mjs';
import { draftScreens, screenCaption } from './screens.mjs';

export { decodeSay } from './cowork.mjs';

const LONG_PASTE = 600;
// Idle time is not work. A session's clock keeps running while a command hangs, the laptop
// sleeps, or the person walks away, and an album release once read as six hours because one
// folder check hung overnight (Gary, 2026-10-10: "There's no way that releasing the album
// took 6 hours"). So: the agent's thinking before a step counts at most THINK_CAP, any one
// step counts at most STEP_CAP, a command that timed out counts as no work, and a question
// counts at most ASK_CAP of the person deciding. Everything removed is kept as `idleMs`.
const THINK_CAP = 3 * 60_000;
const STEP_CAP = 10 * 60_000;
const ASK_CAP = 5 * 60_000;
const timedOut = (data, text) => Boolean(data?.timedOutAfterMs) || /did not complete within its \d+s timeout/.test(text ?? '');
const PASTE_KEEP = 280;

export function parseSession(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* a torn line is skipped, never fatal */ }
  }
  return out;
}

const blocks = (m) => (typeof m?.content === 'string' ? [{ type: 'text', text: m.content }] : Array.isArray(m?.content) ? m.content : []);
const textOf = (m) => blocks(m).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
const isInterrupt = (o) => o.type === 'user' && /^\[Request interrupted by user/.test(textOf(o.message));

function isHuman(o) {
  if (o.type !== 'user' || o.isSidechain || o.isMeta || o.toolUseResult !== undefined) return false;
  if (blocks(o.message).some((b) => b.type === 'tool_result')) return false;
  const text = textOf(o.message);
  if (!text) return false;
  if (o.origin) return o.origin.kind === 'human';
  // Sessions recorded before Claude Code wrote `origin`: anything machine-made starts with a tag or a bracket.
  return !/^[<[]/.test(text);
}

// Credential shapes, and env-style assignments whose value looks like a secret.
const SECRETS = [
  /\b(sk-[A-Za-z0-9_-]{20,})/g,
  /\b(gh[pousr]_[A-Za-z0-9]{30,})/g,
  /\b(AIza[0-9A-Za-z_-]{30,})/g,
  /\b(xox[abprs]-[A-Za-z0-9-]{10,})/g,
  /\b[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD)[A-Z0-9_]*=(["']?)([A-Za-z0-9_\-./+]{16,})\1/g,
];

// Contact details: a scenario is shown to strangers, and an agent session is full of them
// (every text-message approval names a number). Dates (2026-10-10), versions (4.259.1) and
// counts (1,000) do not match: a phone needs 10 digits in 3-3-4 groups.
const CONTACTS = [
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email removed]'],
  [/(?<![\w.-])(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?![\w-]|\.\d)/g, '[phone removed]'],
  [/(?<![\w.-])\+\d{11,15}(?![\w-])/g, '[phone removed]'],
];

function cleaner(home, cuts) {
  const homeRe = home ? new RegExp(home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g') : null;
  return (text, turn, where) => {
    let s = String(text ?? '');
    if (homeRe) s = s.replace(homeRe, '~');
    for (const [re, mark] of CONTACTS) {
      s = s.replace(re, () => {
        cuts.push({ turn, what: where, reason: 'contact detail removed' });
        return mark;
      });
    }
    for (const re of SECRETS) {
      s = s.replace(re, (m) => {
        cuts.push({ turn, what: where, reason: 'credential removed' });
        const eq = m.indexOf('=');
        return eq > 0 && /[A-Z]/.test(m[0]) ? `${m.slice(0, eq + 1)}[removed]` : '[removed]';
      });
    }
    return s;
  };
}

const base = (p) => String(p).split('/').filter(Boolean).pop() ?? String(p);

function stepFor(name, input = {}) {
  switch (name) {
    case 'Read': return { kind: 'read', label: `read ${base(input.file_path)}` };
    case 'Write': return { kind: 'write', label: `wrote ${base(input.file_path)}` };
    case 'Edit': case 'MultiEdit': case 'NotebookEdit': return { kind: 'edit', label: `edited ${base(input.file_path ?? input.notebook_path)}` };
    case 'Grep': case 'Glob': return { kind: 'search', label: 'searched the files' };
    case 'Skill': return { kind: `skill:${input.skill}`, label: `used ${input.skill}` };
    case 'Agent': case 'Task': return { kind: `agent:${input.description}`, label: input.description || 'ran an agent' };
    case 'Bash': return { kind: `bash:${input.description ?? input.command}`, label: input.description || 'ran a command' };
    case 'WebFetch': case 'WebSearch': return { kind: 'web', label: 'read the web' };
    case 'AskUserQuestion': return { kind: 'ask', label: 'asked a question' };
    // A watch is named by what it watches ("co-work messages from ..."), never the bare tool.
    case 'Monitor': return { kind: `monitor:${input.description ?? ''}`, label: input.description ? `watched ${input.description}` : 'watched for events' };
    default: return { kind: `tool:${name}`, label: name.replace(/^mcp__[^_]+__/, '').replace(/_/g, ' ') };
  }
}

const PLURAL = { read: (n) => `read ${n} files`, write: (n) => `wrote ${n} files`, edit: (n) => `edited ${n} files`, search: (n) => `searched the files ${n} times`, web: (n) => `read ${n} web pages` };

function merge(steps) {
  const out = [];
  for (const s of steps) {
    const last = out[out.length - 1];
    if (last && last.kind === s.kind) {
      last.count += 1; last.ms += s.ms; last.at = s.at;
      if (s.idleMs) last.idleMs = (last.idleMs ?? 0) + s.idleMs;
      continue;
    }
    out.push({ ...s, count: 1 });
  }
  return out.map(({ kind, ...s }) => (s.count > 1 && PLURAL[kind] ? { ...s, label: PLURAL[kind](s.count) } : s));
}

const HARNESS_NOTICE = /^\s*(You've hit your (weekly |session |daily )?limit|API Error:|Claude AI usage limit reached|Request timed out)/i;
const URL_RE = /https:\/\/[^\s)>\]"'`]+/g;
// A path the agent names in backticks is something it is pointing the person at.
const PATH_RE = /`((?:~|\/)[^`\s]*\/[^`\s]+)`/g;
// What a viewer counts as "made": a page, a picture, a sound, a document. Code, config and
// folders are how the work got done, and they already show as steps. Counting every file
// written put a session's tooling in the "made" list (Gary, 2026-10-10: "This session
// definitely didn't make all these files").
const DELIVERABLE = /\.(md|pdf|docx?|pptx?|key|xlsx?|csv|html?|png|jpe?g|gif|webp|svg|heic|wav|mp3|m4a|aac|flac|mp4|mov|webm|epub)$/i;

// Tools that are harness plumbing rather than work a viewer would recognize. They are not
// shown; their time is carried into the next real step so the clock still adds up.
const PLUMBING = new Set(['ToolSearch', 'EnterWorktree', 'ExitWorktree', 'TaskOutput', 'TaskStop', 'TodoWrite', 'ListAgents', 'ScheduleWakeup']);

// How long a drafted screen stays up: until the next screen or the person's next turn, at least SCREEN_MIN and at most
// SCREEN_MAX of the session's time (the player gives each screen its own viewer-time hold on top of this).
const SCREEN_MIN = 1000;
const SCREEN_MAX = 30_000;
const SCREEN_BACK = 'Back to the chat.';

// The drafted screens (screens.mjs) with how long each holds, every string cleaned like the rest of the draft, and the
// narration that goes with them (Ruling 49): while a screen is up, the caption says what the viewer sees (the page,
// the review, the step at the computer), never the step before it; when it goes, the caption says so. A session with
// no drafted screen gets no narration from the converter.
function screensOf(lines, { start, device, turns, clean }) {
  const drafts = draftScreens(lines, { start, device });
  const screens = drafts.map((d, i) => {
    const next = Math.min(drafts[i + 1]?.at ?? Infinity, turns.find((t) => t.at > d.at)?.at ?? Infinity);
    const hold = Math.max(SCREEN_MIN, Math.min(next - d.at, SCREEN_MAX));
    const turn = [...turns].reverse().find((t) => t.at <= d.at)?.id ?? turns[0].id;
    const c = (v) => clean(v, turn, 'screen');
    return {
      ...d, hold, ref: c(d.ref),
      ...(d.file ? { file: c(d.file) } : {}), ...(d.address ? { address: c(d.address) } : {}), ...(d.why ? { why: c(d.why) } : {}),
      ...(d.data ? { data: { title: c(d.data.title), text: c(d.data.text) } } : {}),
    };
  });
  const narration = [];
  screens.forEach((d, i) => {
    narration.push({ at: d.at, text: screenCaption(d), source: 'real', ref: d.ref });
    const end = d.at + d.hold;
    if (!(screens[i + 1] && screens[i + 1].at <= end)) narration.push({ at: end, text: SCREEN_BACK, source: 'real', ref: d.ref });
  });
  return { screens, narration };
}

export function convert(lines, opts = {}) {
  const home = opts.home ?? process.env.HOME ?? '';
  const cuts = [];
  const clean = cleaner(home, cuts);

  const results = new Map();
  const resultText = new Map();
  const resultData = new Map();
  const resultError = new Set();
  for (const o of lines) {
    if (o.type !== 'user') continue;
    for (const b of blocks(o.message)) {
      if (b.type !== 'tool_result') continue;
      results.set(b.tool_use_id, Date.parse(o.timestamp));
      resultText.set(b.tool_use_id, typeof b.content === 'string' ? b.content : (b.content ?? []).map((c) => c.text ?? '').join('\n'));
      resultData.set(b.tool_use_id, o.toolUseResult);
      if (b.is_error) resultError.add(b.tool_use_id);
    }
  }

  // Co-work, outgoing: every `cowork.mjs say` the agent ran, decoded from its shell quoting.
  // Read in order, because a reply is often staged in a file by one command and sent by a later
  // one; a send whose text the transcript cannot show stays an ordinary step. A send that
  // errored did not reach the other Pluma, so it is not drawn as a message either.
  const outgoing = new Map();
  const files = new Map();
  let watched = null;
  for (const o of lines) {
    if (o.isSidechain) continue;
    watched ??= coworkPeer(o);
    if (o.type !== 'assistant') continue;
    for (const b of blocks(o.message)) {
      if (b.type !== 'tool_use') continue;
      if (b.name === 'Write' && typeof b.input?.file_path === 'string') files.set(b.input.file_path, String(b.input.content ?? ''));
      if (b.name !== 'Bash') continue;
      const text = shellSays(b.input?.command, files).find((t) => t != null);
      if (text != null && text.trim() && !resultError.has(b.id)) outgoing.set(b.id, text.trim());
    }
  }
  // The other Pluma, named as the messages themselves address it ("For: Dana Reed's Pluma."),
  // else from the watch, else plainly. A recast swaps the name like any other text.
  const addressed = [...outgoing.values()].map((t) => t.match(/^For:\s+(.+?'s Pluma)\b/)?.[1]).find(Boolean);
  const peerName = opts.peer ?? addressed ?? (watched ? `${watched}'s Pluma` : 'the other Pluma');

  const turns = [];
  const chapters = [];
  const artifacts = [];
  const seenArtifact = new Map();
  // Claude Code writes two title streams that alternate line by line: the session's name
  // (custom-title) and an automatic one (ai-title). Chapters follow the name when the
  // session has one, else the automatic title; mixing them flips the chapter every line.
  const titleType = lines.some((o) => o.type === 'custom-title') ? 'custom-title' : 'ai-title';
  let title = null;
  let pendingTitle = null;
  let cursor = null;
  let carry = { ms: 0, idle: 0 };
  let interrupted = false;
  let start = null;
  let raw = [];
  let sessionId = null;
  // Co-work, incoming: one message per sender message, its numbered parts joined in order.
  const seenEvent = new Set();
  const joiner = partJoiner((text, o) => {
    const turn = turns[turns.length - 1];
    if (!turn || !text) return;
    const ts = Date.parse(o.timestamp);
    turn.replies.push({ text: clean(text, turn.id, 'peer'), at: ts - start, peer: { name: clean(peerName, turn.id, 'peer'), dir: 'in' } });
  });

  const addArtifact = (turn, a, at) => {
    const key = a.path ?? a.url;
    if (seenArtifact.has(key)) return;
    const id = `a${artifacts.length + 1}`;
    seenArtifact.set(key, id);
    artifacts.push({ id, ...a, turn: turn.id, at });
    turn.artifacts.push(id);
  };
  const flush = () => {
    const t = turns[turns.length - 1];
    if (carry.ms && raw.length) raw[raw.length - 1].ms += carry.ms;
    if (t) t.steps = merge(raw);
    raw = [];
    carry = { ms: 0, idle: 0 };
  };

  for (const o of lines) {
    if (o.isSidechain) continue;
    sessionId ??= o.sessionId ?? null;
    if (o.type === 'custom-title' || o.type === 'ai-title') {
      if (o.type !== titleType) continue;
      const t = o.customTitle ?? o.aiTitle;
      if (t && t !== title) { title = t; pendingTitle = t; }
      continue;
    }
    if (isInterrupt(o)) { interrupted = true; continue; }
    // A co-work watch firing. Only `say` is a message; ready, peer-away, peer-left and the
    // Monitor's own expiry notice are the room's plumbing and are not shown.
    const events = coworkEvents(o);
    if (events) {
      for (const e of events) {
        if (e.type !== 'say' || typeof e.text !== 'string' || seenEvent.has(e.raw)) continue;
        seenEvent.add(e.raw);
        joiner.push(e.text, o);
      }
      continue;
    }

    if (isHuman(o)) {
      flush();
      const ts = Date.parse(o.timestamp);
      start ??= ts;
      cursor = ts;
      const id = `t${turns.length + 1}`;
      // A slash command arrives wrapped in tags; show it as the person typed it.
      let raw = textOf(o.message);
      const cmd = raw.match(/<command-name>([^<]+)<\/command-name>/);
      if (cmd) raw = [cmd[1].trim(), raw.match(/<command-args>([^<]*)<\/command-args>/)?.[1].trim()].filter(Boolean).join(' ');
      let text = clean(raw, id, 'human');
      if (text.length > LONG_PASTE) {
        cuts.push({ turn: id, what: 'human', reason: 'long paste collapsed' });
        text = `${text.slice(0, PASTE_KEEP).trimEnd()} [pasted ${text.length} characters]`;
      }
      const pasted = blocks(o.message).filter((b) => b.type === 'image' && b.source?.type === 'base64' && b.source.data)
        .map((b, n) => ({ id: `pasted-${id}-${n + 1}`, src: `data:${b.source.media_type ?? 'image/png'};base64,${b.source.data}`, caption: 'pasted by the operator' }));
      turns.push({ id, at: ts - start, human: { text, via: o.promptSource === 'voice' ? 'spoken' : 'typed', choices: [], ...(pasted.length ? { images: pasted } : {}) }, intervention: interrupted ? 'redirect' : null, steps: [], replies: [], artifacts: [] });
      if (pendingTitle) { chapters.push({ title: pendingTitle, turn: id }); pendingTitle = null; }
      interrupted = false;
      continue;
    }

    const turn = turns[turns.length - 1];
    if (!turn || o.type !== 'assistant') continue;
    // Usage limits and API errors are the harness talking, not the agent; they also carry the
    // operator's plan and time zone.
    if (o.isApiErrorMessage || blocks(o.message).some((b) => b.type === 'text' && HARNESS_NOTICE.test(b.text))) {
      cuts.push({ turn: turn.id, what: 'reply', reason: 'harness notice dropped' });
      continue;
    }
    interrupted = false;
    const ts = Date.parse(o.timestamp);
    for (const b of blocks(o.message)) {
      if (b.type === 'text' && b.text.trim()) {
        const text = clean(b.text.trim(), turn.id, 'reply');
        turn.replies.push({ text, at: ts - start });
        cursor = Math.max(cursor, ts);
        // A link is an artifact only when a viewer could open it (links.mjs), and an info mark's
        // definition page is a word explained, not something the session made.
        const infos = new Set(linkParts(text).filter((p) => p.info).map((p) => p.href));
        for (const raw of text.match(URL_RE) ?? []) {
          const url = raw.replace(/[.,;:]+$/, '');
          if (!openableUrl(url) || infos.has(openableUrl(url))) continue;
          addArtifact(turn, { kind: 'link', title: url.replace(/^https:\/\//, ''), url }, ts - start);
        }
        for (const [, path] of text.matchAll(PATH_RE)) if (DELIVERABLE.test(path)) addArtifact(turn, { kind: 'file', title: base(path), path }, ts - start);
      } else if (b.type === 'tool_use') {
        // Real tools return in well under a second; the time goes to the agent thinking
        // before it calls them. So a step owns the whole gap since the previous step ended.
        const end = Math.max(results.get(b.id) ?? ts, ts);
        const think = Math.max(0, ts - cursor);
        const runFor = end - ts;
        const stalled = timedOut(resultData.get(b.id), resultText.get(b.id));
        const cap = b.name === 'AskUserQuestion' ? ASK_CAP : STEP_CAP;
        const counted = stalled ? 0 : Math.min(Math.min(think, THINK_CAP) + runFor + carry.ms, cap);
        const idleMs = think + runFor + carry.ms + carry.idle - counted;
        const ms = counted;
        cursor = end;
        carry = { ms: 0, idle: 0 };
        if (PLUMBING.has(b.name)) { carry = { ms, idle: idleMs }; continue; }
        // A co-work send is the message itself, not a step about it; its time goes to the next step.
        if (outgoing.has(b.id)) {
          carry = { ms, idle: idleMs };
          turn.replies.push({ text: clean(outgoing.get(b.id), turn.id, 'peer'), at: end - start, peer: { name: clean(peerName, turn.id, 'peer'), dir: 'out' } });
          continue;
        }
        const { kind, label } = stepFor(b.name, b.input);
        const step = { kind, label: clean(label, turn.id, 'step'), tool: b.name, ms, at: end - start };
        if (idleMs > 1000) { step.idleMs = idleMs; cuts.push({ turn: turn.id, what: 'step', reason: 'idle time removed', ms: idleMs }); }
        if (stalled) step.stalled = true;
        if (b.name === 'AskUserQuestion') {
          // The agent stopped and the person decided: the clearest human-in-the-loop moment a
          // session has. The whole board is kept, as the person saw it, so a replay can draw it.
          const ask = askBoard(b.input, resultData.get(b.id), resultText.get(b.id) ?? '', (t) => clean(t, turn.id, 'step'));
          Object.assign(step, { kind: `ask:${b.id}`, label: ask.questions[0]?.question ? `asked: ${ask.questions[0].question}` : 'asked a question', ask });
        }
        raw.push(step);
        if (b.name === 'Write' && DELIVERABLE.test(b.input?.file_path ?? '')) addArtifact(turn, { kind: 'file', title: base(b.input.file_path), path: clean(b.input.file_path, turn.id, 'artifact') }, ts - start);
      }
    }
  }
  joiner.flush();
  flush();
  if (turns.length === 0) throw new Error('no human turns in this session: nothing to draft');

  const first = lines.find((o) => o.timestamp && !o.isSidechain);
  // Where it ran, when the transcript can tell (or the caller knows); left out otherwise.
  const device = opts.device ?? deviceFromSession(lines);
  const { screens, narration } = screensOf(lines, { start, device, turns, clean });
  return {
    format: FORMAT,
    id: opts.id ?? `session-${(sessionId ?? 'unknown').slice(0, 8)}`,
    title: opts.title ?? title ?? turns[0].human.text.slice(0, 60),
    persona: { name: 'the operator', role: '', blurb: '', ...opts.persona },
    source: { kind: 'session', sessionId, date: first ? first.timestamp.slice(0, 10) : null, illustrative: false },
    ...(device ? { device } : {}),
    chapters,
    turns,
    artifacts,
    // Drafts for whoever makes the record: each is kept or dropped there, and a page or a supertool gets its picture
    // there. Never HTML, never a picture here.
    ...(screens.length ? { screens, narration } : {}),
    cuts,
  };
}

// One AskUserQuestion call as the board the person saw: every question, every option, the
// answer (the option's label, or what they typed in Other), and whether they closed it.
function askBoard(input, data, text, clean) {
  const dismissed = typeof data === 'string' ? /rejected/i.test(data) : /doesn't want to proceed|rejected/i.test(text) && !data?.answers;
  const answers = data && typeof data === 'object' && data.answers ? data.answers : {};
  const questions = (input?.questions ?? []).map((q) => {
    let answer = dismissed ? null : answers[q.question] ?? null;
    if (answer == null && !dismissed) {
      const esc = q.question.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      answer = text.match(new RegExp(`"${esc}"="([^"]*)"`))?.[1] ?? null;
    }
    const options = (q.options ?? []).map((o) => ({ label: clean(o.label ?? ''), description: clean(o.description ?? '') }));
    const chosen = answer == null ? null : (q.options ?? []).findIndex((o) => o.label === answer);
    return {
      header: clean(q.header ?? ''),
      question: clean(q.question ?? ''),
      multiSelect: Boolean(q.multiSelect),
      options,
      answer: answer == null ? null : clean(answer),
      chosen: chosen == null || chosen < 0 ? null : chosen,
    };
  });
  return { questions, dismissed };
}
