// Drafts the screens a session showed, from its transcript (mobile life player design, E): the pages it built, the
// supertools it made, the Supertools moments it put in front of the person, and the steps that really needed the
// computer while the person was on the phone. These are DRAFTS: whoever makes the record decides which to keep, and a
// page or a supertool gets its picture there. The draft itself never carries HTML or a picture.
//
// One rule above the others: never a draft from a tool's name alone. A Mac step is drafted from what the agent SAID to
// the person ("scan the code on your Mac"), never from a tool that happens to run on the Mac: osascript is also how a
// text goes out.
import { deviceFromSession } from './device.mjs';

const blocks = (m) => (typeof m?.content === 'string' ? [{ type: 'text', text: m.content }] : Array.isArray(m?.content) ? m.content : []);
const textOf = (m) => blocks(m).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
const isHuman = (o) => o?.type === 'user' && !o.isSidechain && !o.isMeta && o.toolUseResult === undefined
  && !blocks(o.message).some((b) => b.type === 'tool_result') && Boolean(textOf(o.message))
  && (o.origin ? o.origin.kind === 'human' : !/^[<[]/.test(textOf(o.message)));

/** A file the person would call a page. */
export const PAGE_FILE = /\.(?:html?|mdx?)$/i;
/** A file inside a supertool's own folder: `apps/<id>/` (a folder named apps, or one whose name ends in -apps). */
export const SUPERTOOL_DIR = /(?:^|[/-])apps\/([^/\s]+)\//;
/**
 * What the agent says when a step needs the computer, not the phone: "on your Mac" (and "needs your Mac"), "scan the
 * code", "QR code", "sign in on the Mac" (and "only the Mac can"), "permission".
 */
export const MAC_STEP = /\byour Mac\b|\bthe Mac can\b|scan the code|QR code|sign in on the Mac|\bpermission/i;
/** A Supertools choice and the view it opens on. */
export const VIEW_OF = { 'mark-up': 'review', 'pick-one': 'question', 'accept-or-reject': 'question' };
/** The last commit a session made, from git's own line: `[main 1a2b3c4] message`. */
const COMMIT_LINE = /^\[[^\]\n]*?\s([0-9a-f]{7,40})\]\s/gm;

const firstSentence = (t) => (String(t).trim().match(/^[\s\S]*?[.!?](?=\s|$)/)?.[0] ?? String(t).trim().split('\n')[0]).trim();
const filesOf = (name, input) => {
  if (name === 'Write' || name === 'Edit' || name === 'MultiEdit') return typeof input?.file_path === 'string' ? [input.file_path] : [];
  return [];
};
const mdIn = (s) => String(s ?? '').match(/(?:~|\/|\.{0,2}\/)?[^\s'"`]+\.md\b/)?.[0] ?? null;
const relTo = (cwd, p) => (cwd && p.startsWith(`${cwd.replace(/\/+$/, '')}/`) ? p.slice(cwd.replace(/\/+$/, '').length + 1) : p);

/**
 * draftScreens(lines, { start, device }): Draft[] in time order.
 *   Draft = { at, device, app: 'page' | 'supertool' | 'supertools' | 'claude-code', ref, file?, address?, view?, data?, why? }
 * `at` is ms from `start` (the converter passes its own clock zero, the first thing the person typed); with no start,
 * the first person's line, else the whole minute the transcript begins in. `device` is where the person was: a session
 * on a Mac is the computer, any other is the phone (the converter's own rule, device.mjs).
 */
export function draftScreens(lines, { start, device } = {}) {
  const live = (lines ?? []).filter((o) => o && !o.isSidechain);
  const stamped = live.filter((o) => o.timestamp && Number.isFinite(Date.parse(o.timestamp)));
  const firstHuman = live.find(isHuman);
  const zero = Number.isFinite(start) ? start
    : firstHuman ? Date.parse(firstHuman.timestamp)
    : stamped.length ? Math.floor(Date.parse(stamped[0].timestamp) / 60_000) * 60_000 : 0;
  const where = device ?? deviceFromSession(live);
  const onPhone = where !== 'macbook';
  const personDevice = onPhone ? 'phone' : 'computer';

  // The session's last commit: the picture of a page is the page at that commit.
  let sha = null;
  const results = new Map();
  for (const o of live) {
    for (const b of blocks(o.message)) {
      if (b.type !== 'tool_result') continue;
      const text = typeof b.content === 'string' ? b.content : (b.content ?? []).map((c) => c.text ?? '').join('\n');
      results.set(b.tool_use_id, text);
      for (const m of text.matchAll(COMMIT_LINE)) sha = m[1];
    }
  }

  const drafts = [];
  const keyed = new Map();
  // A page or a supertool is drafted once, at the last time the session touched it: the picture shows it as finished.
  const put = (key, d) => {
    if (keyed.has(key)) {
      const old = keyed.get(key);
      drafts.splice(drafts.indexOf(old), 1);
      if (old.address && !d.address) d.address = old.address;
    }
    keyed.set(key, d);
    drafts.push(d);
  };
  const pageRef = (cwd, file, id) => (sha ? `${sha}:${relTo(cwd, file)}` : `tool:${id}`);

  for (const o of live) {
    // The speaker is the message's role (a line's `type` says the same, and older or trimmed lines may lack it).
    if ((o.message?.role ?? o.type) !== 'assistant' || !o.timestamp) continue;
    const at = Math.max(0, Date.parse(o.timestamp) - zero);
    for (const b of blocks(o.message)) {
      if (b.type === 'text') {
        if (onPhone && MAC_STEP.test(b.text ?? '')) drafts.push({ at, device: 'computer', app: 'claude-code', ref: `reply:${o.uuid ?? at}`, why: firstSentence(b.text) });
        continue;
      }
      if (b.type !== 'tool_use') continue;
      const name = String(b.name ?? '');
      const input = b.input ?? {};
      for (const file of filesOf(name, input)) {
        const app = SUPERTOOL_DIR.exec(file);
        if (app && !/\/node_modules\//.test(file)) put(`supertool:${app[1]}`, { at, device: personDevice, app: 'supertool', ref: pageRef(o.cwd, file, b.id), file });
        else if (PAGE_FILE.test(file)) put(`page:${file}`, { at, device: personDevice, app: 'page', ref: pageRef(o.cwd, file, b.id), file });
      }
      const skill = name === 'Skill' ? String(input.skill ?? '') : '';
      const command = name === 'Bash' ? String(input.command ?? '') : '';
      if (/publish-superartifact$/.test(skill) || /publish-superartifact\b/.test(command)) {
        const file = mdIn(skill ? input.args : command);
        const address = (results.get(b.id) ?? '').match(/https:\/\/[^\s)>\]"'`]+/)?.[0]?.replace(/[.,;:]+$/, '');
        put(`page:${file ?? `publish:${b.id}`}`, { at, device: personDevice, app: 'page', ref: file ? pageRef(o.cwd, file, b.id) : `tool:${b.id}`, ...(file ? { file } : {}), ...(address ? { address } : {}) });
      }
      if (/create-or-update-a-personal-supertool$/.test(skill)) put(`supertool:?${b.id}`, { at, device: personDevice, app: 'supertool', ref: `tool:${b.id}` });
      if (/present_choice_experience$/.test(name)) {
        const title = String(input.title ?? '').trim() || 'Supertools';
        drafts.push({ at, device: personDevice, app: 'supertools', ref: `tool:${b.id}`, view: VIEW_OF[input.choice_type] ?? 'waiting', data: { title, text: String(input.why ?? '').trim() || title } });
      }
    }
  }
  // A supertool skill run with no folder of its own is the same supertool a write named, when there is one.
  const named = drafts.some((d) => d.app === 'supertool' && d.file);
  return drafts.filter((d) => !(named && d.app === 'supertool' && !d.file)).sort((a, b) => a.at - b.at);
}

/** What the viewer sees while a drafted screen is up, in one plain sentence: the caption for that span (Ruling 49). */
export function screenCaption(d) {
  const name = (p) => String(p ?? '').split('/').filter(Boolean).pop() ?? '';
  if (d.app === 'page') return `The page it built: ${name(d.file) || String(d.address ?? '').replace(/^https?:\/\//, '') || 'a page'}.`;
  if (d.app === 'supertool') return `The supertool it built: ${SUPERTOOL_DIR.exec(d.file ?? '')?.[1] ?? 'a new supertool'}.`;
  if (d.app === 'supertools') {
    const title = d.data?.title ?? 'Supertools';
    return d.view === 'review' ? `A review waits in Supertools: ${title}.` : d.view === 'question' ? `A question waits in Supertools: ${title}.` : `Supertools shows what waits: ${title}.`;
  }
  return `At the computer: ${d.why ?? 'a step only the computer can do.'}`;
}
