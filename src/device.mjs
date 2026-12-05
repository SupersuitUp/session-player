// Where a real session ran. A scenario's optional `device` records it, as an iPhone or a MacBook,
// and the player draws that device; nothing here draws anything.

export const DEVICES = ['iphone', 'macbook'];

// Where a real session ran, when its transcript can say. Typed into an interactive terminal,
// or the desktop app, on a Mac: a MacBook. Remote Control and SDK sessions could be a phone or
// a browser, so they stay unset.
export function deviceFromSession(lines) {
  const human = lines.filter((o) => o?.type === 'user' && o.origin?.kind === 'human');
  if (!human.length) return undefined;
  const onMac = (o) => /^\/Users\//.test(o.cwd ?? '');
  const desk = human.filter((o) => onMac(o) && ((o.entrypoint === 'cli' && ['typed', 'queued'].includes(o.promptSource)) || o.entrypoint === 'claude-desktop'));
  return desk.length * 2 > human.length ? 'macbook' : undefined;
}
