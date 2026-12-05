// What a record measures: the agent's work time and steps, the person's messages and decisions, and the idle
// time taken out. Read straight off the record, never estimated, so a page beside the player can show it.

const isAsk = (s) => Boolean(s.ask);

/** A length of time as a person would say it: "under a second", "42 s", "7 min", "2 h 13 min". */
export function duration(ms) {
  if (ms < 1000) return 'under a second';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m} min`;
  const h = Math.floor(ms / 3600000);
  const rest = Math.round((ms - h * 3600000) / 60000);
  return rest ? `${h} h ${rest} min` : `${h} h`;
}

/** The measured summary of a version 1 scenario (its turns, steps and artifacts). */
export function summarize(sc) {
  const all = sc.turns.flatMap((t) => t.steps);
  return {
    commands: sc.turns.length,
    steps: all.filter((s) => !isAsk(s)).reduce((n, s) => n + (s.count ?? 1), 0),
    agentMs: all.filter((s) => !isAsk(s)).reduce((n, s) => n + s.ms, 0),
    decisions: all.filter(isAsk).length,
    redirects: sc.turns.filter((t) => t.intervention).length,
    artifacts: (sc.artifacts ?? []).length,
    idleMs: all.reduce((n, s) => n + (s.idleMs ?? 0), 0),
    decisionMs: all.filter(isAsk).reduce((n, s) => n + s.ms, 0),
  };
}
