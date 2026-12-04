// Reads both old formats into supersuit-simulator/2 (mobile life player design, A). One clock: every `at` is ms
// from clock.start. A version 1 scenario keeps every field; its chapters move onto the clock at their turn's time.
import { FORMAT, FORMAT2 } from './scenario.mjs';

// The start as the record wrote it: a wall time stays a wall string, an offset stays (never converted on this machine).
const startOf = (r) => (typeof r.source?.startedAt === 'string' && r.source.startedAt) || `${/^\d{4}-\d{2}-\d{2}/.exec(r.source?.date ?? '')?.[0] ?? '2026-01-05'}T09:00:00`;

export const isPhone = (kind) => kind === 'iphone' || kind === 'android';

// A review holds its device until the person answers it (the next tap on that device), or for its own hold when it has
// one (Ruling 56). The hold runs 1 ms past the answer (Ruling 61): the engine pairs a screen with a tap only while the
// screen is still up, so a hold that ends exactly at the answer would lose it. Without either the player's default
// applies; the answer can come minutes later.
function reviewHold(events, e) {
  const own = e.hold ?? e.review?.hold;
  if (Number.isFinite(own)) return { hold: own };
  const answer = events.filter((x) => x.kind === 'tap' && x.device === e.device && x.at > e.at).sort((a, b) => a.at - b.at)[0];
  return answer ? { hold: answer.at - e.at + 1 } : {};
}

export function upgrade(r) {
  if (r?.format === FORMAT2) return r;
  if (r?.format === FORMAT) {
    const { chapters = [], device = 'iphone', ...rest } = r;
    // A recast keeps where it came from inside `source` in version 1; version 2 asks for it on the record.
    const { recastFrom, ...source } = r.source ?? {};
    const id = isPhone(device) ? 'phone' : 'computer';
    const at = new Map(r.turns.map((t) => [t.id, t.at]));
    return {
      ...rest, format: FORMAT2,
      ...(recastFrom != null && r.recastFrom == null ? { recastFrom, source } : {}),
      clock: { start: startOf(r), timezone: r.source?.timezone ?? r.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone, chapters: chapters.map((c) => ({ title: c.title, at: at.get(c.turn) ?? 0 })) },
      devices: [{ id, kind: device }],
      turns: r.turns.map((t) => ({ ...t, device: id })),
      events: [],
    };
  }
  if (r?.version === 2 && r.clock && Array.isArray(r.devices)) {
    const { version, ...rest } = r;
    return {
      ...rest, format: FORMAT2, id: r.id ?? r.persona?.firm ?? 'story', title: r.title?.line1 ?? r.id ?? 'story', ...(r.title && typeof r.title === 'object' ? { titleCard: r.title } : {}),
      persona: { name: r.seat?.who ?? r.persona?.firm ?? 'Someone', ...(r.persona ?? {}) },
      source: { ...(typeof r.source === 'object' ? r.source : {}), kind: r.recastFrom ? 'persona' : 'session' }, // recastFrom decides the kind
      turns: [], artifacts: r.artifacts ?? [], cuts: r.cuts ?? [],
      events: r.events.map((e) => (e.kind === 'review'
        ? { ...e, kind: 'screen', app: 'supertools', view: 'review', data: { title: e.review?.title ?? e.text, text: e.review?.kicker ?? e.text, review: e.review }, ...reviewHold(r.events, e) }
        : e)),
    };
  }
  throw new Error(`cannot upgrade: ${r?.format ? `unknown format ${r.format}` : 'neither a scenario nor a life story'}`);
}
