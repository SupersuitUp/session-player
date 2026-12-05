# @supersuit/session-player

The open record format for replaying agent sessions, and its tools: `supersuit-simulator/2` (one record on one clock), its checker, `upgrade` from older records, the converter that drafts a record from a Claude Code session transcript, and the tidy, recast and bundle steps that make a draft publishable. Every record is built from a real agent session, with the person's corrections left in.

**The player moved** (1.0.0, 2026-12-04). This repo no longer holds a player. Records play on the Continental Works life player, which reads this format. The React player, its embed page, its loader, its playback helpers and `simulator serve` are gone; `summarize` and `duration`, which measure a record, stay and are exported from the package root.

Renamed from `@supersuit/simulator` in 0.4.0 (2026-10-11). The CLI answers to both `session-player` and the old `simulator`.

## Embed a session in any website

One tag, any page, any framework or none. Paste this where the session should appear:

```html
<script src="https://continentalworks.ai/simulator/embed.js" async></script>
<session-player scenario="phone-rescue"></session-player>
```

The tag is unchanged. The script and the player behind it are served by continentalworks.ai, which plays the record on the life player.

## Install

The package is distributed from this GitHub repository, not from npm (since 2026-10-28; the versions already on npm stop at 0.11.0 and get nothing newer). A host pins a commit of `main` with a `github:` dependency, so it moves only when it chooses to:

```json
"@supersuit/session-player": "github:SupersuitUp/session-player#<full commit sha>"
```

For the CLI on its own: `npm install -g github:SupersuitUp/session-player`.

### Shipping a change

A change lands on `main` (CI runs the tests and the install smoke), and that commit is the release. Each host then moves its `github:` pin to the new sha and reinstalls. There is no version bump, no tag and no publish step; `package.json` is `"private": true`, so `npm publish` refuses. The CHANGELOG keeps one entry per change under the date it landed.

## Use

```
simulator convert ~/.claude/projects/<dir>/<session-id>.jsonl --title "Releasing an album" --persona Gary --out album.json
simulator tidy album.json --fixes fixes.json --out album.json   # {"t7": "corrected text"}
simulator recast album.json --spec ambient.json --out ambient.json   # same run, different story
simulator bundle album.json                                    # images into assets/<id>/
simulator validate album.json
```

`convert` keeps only what the person actually typed as turns (tool results, skill bodies, task notifications, messages from other sessions and interrupt markers are not turns), marks a turn that followed an interrupt as the person redirecting, condenses the agent's tool work into named steps timed by the wall clock, and collects what it delivered: pages it published and the documents, images and audio it made or pointed at (never code or folders, which already show as steps).

**A co-work session plays as the conversation between the two Plumas.** When two operators' Plumas talk over co-work, the converter draws each message as a reply with a `peer` field: `{ "text", "at", "peer": { "name": "Dana's Pluma", "dir": "in" | "out" } }`. Incoming messages come from the Monitor's task notifications (a `say` event, as a notification line or a `queued_command` attachment); the numbered parts of one long message (`[1/3]`, `[2/3]`, `[3/3]`, held lines included) are joined into one message in order, and a part that never arrived is said in place (`[part 2 of 3 did not arrive]`). Outgoing messages are the `cowork.mjs say` commands, decoded from their shell quoting: a direct quoted argument, a variable (`T='...'"'"'...'; ... say "$T"`), or a file the session wrote earlier (`say "$(cat <file>)"`, written by the Write tool, `printf '%s' "$B" > <file>` or a `cat > <file> <<'EOF'` heredoc). A send replaces its step; a send that errored, or whose text the transcript cannot show, stays an ordinary step. The other Pluma is named as the messages address it (`For: Dana's Pluma.`), else from the watch's description, else "the other Pluma", or by `convert(..., { peer })`. The room's own events (ready, peer-away, peer-left) and the Monitor's expiry notice are not shown, and the watch itself is a step named by what it watches. A recast's `replace` and `forbid` run over the message text and the other Pluma's name like every other text.

**The converter drafts the screens a session showed** (`draftScreens`, 0.13.0). A draft is a `page` (a `.html`, `.md` or `.mdx` file the session wrote or edited, or a page it published; `ref` is `<sha>:<path>` at the session's last commit when the transcript shows one), a `supertool` (a write under `apps/<id>/`), a `supertools` screen (each `present_choice_experience` call, with `view` and a plain `data.title` and `data.text`), or a `claude-code` step on the computer (the agent told the person, who was on the phone, that a step needs the Mac; `why` is what it said). A draft is never made from a tool's name alone. `convert` returns the drafts as `screens`, each with a `hold`, and a `narration` line for each so the caption says what is on screen while it is up. A draft holds no HTML and no picture: whoever makes the record keeps or drops each one and takes its picture.

**A draft is not ready to publish.** The converter removes credential-shaped strings, phone numbers, email addresses and home-directory paths and records every edit in `cuts`, but it does not anonymize people. Do that, and review the draft, before anyone else sees it.

## The format

`supersuit-simulator/2` (0.12.0) is one record on one clock for the one player: every `at` is milliseconds from `clock.start`, `devices[]` names the devices (`iphone`, `android`, `macbook`, `windows`), each turn and event names its `device`, and `clock.chapters[]` is the one chapter list (`{ title, at }`). Beside `turns[]` it carries `events[]` (`notification`, `card`, `tap`, `chat`, `tool`, `review`, `screen`; each `real`, with a `ref`, or `staged`), and optionally `person[]`, `board[]`, `narration[]`, `sessions[]`, `continent`, `focus` and `suit`. A `screen` event shows an app on a device: `page` and `supertool` carry an `image` (a picture, never HTML), `supertools` carries a `view` (`review`, `question`, `waiting`, `home`) and `data` with a plain `title` and `text`, `claude-code` is the session, and `app` is another Mac app Pluma drives (0.14.0): it needs a `name` ("Finder"), and may carry an `image`, `by: 'pluma'` and the device engine's `acts`. A screen on a computer while the person is on the phone needs a `why`. No record holds HTML, a staged value never sets the board, and a `persona` record needs `recastFrom`. `upgrade(record)` reads a `/1` scenario or a device engine story (`version: 2`) into `/2`; `simulator validate` checks either. A step's `ms` is only the length of its row inside its turn.

`supersuit-simulator/1`, one JSON object:

| Field | What it holds |
|---|---|
| `persona` | `{ name, role, blurb }` |
| `source` | `{ kind: session \| persona, sessionId, date, startedAt, illustrative }` |
| `chapters[]` | `{ title, turn }`, from the session's name changes |
| `turns[]` | `{ id, at, human { text, via, choices[] }, intervention, steps[] { label, tool, ms, count }, replies[] { text, at }, artifacts[] }` |
| `artifacts[]` | `{ id, kind: file \| link \| other, title, path \| url, turn, at }` |
| `cuts[]` | `{ turn, what, reason }`: every edit, so nothing is changed silently |

`device` (optional) is where the real session ran: `iphone` or `macbook`. The converter sets `macbook` when the person typed into a terminal (or the desktop app) on a Mac, and leaves it out when it cannot tell (Remote Control and SDK sessions). Because unset can mean either, whoever ran the session should state it: `convert --device`, or `device` in a recast spec (0.7.0), which overrides the source.

Links in recorded text are markdown: `[the review page](url)` is a link with its text, and `[ⓘ](url)` is a small info mark after its word. `linkParts`, `linkText` and `openableUrl` (in `src/links.mjs`) read them: only http and https links are ever links, and a link no viewer can open is its text alone (an info mark is dropped): this Mac, a private network, a tailnet (`*.ts.net`), an operator's Helm (`*.helm.supersuit.co`), a reserved example domain, and any prefix in `privateLinks` (optional, a list of http(s) URL prefixes, such as a private repo's `https://github.com/Org/`; settable in a recast spec). The converter never makes such a link, or an info mark's definition page, an artifact.

`intervention` is one of `null`, `redirect`, `correct`, `approve`, `decide`. The converter sets only `redirect`; the rest are set by the person reviewing the draft.

## Library

```js
import { convert, parseSession, validate } from '@supersuit/session-player';
const scenario = convert(parseSession(text), { title: 'Releasing an album' });
const problems = validate(scenario); // [] when valid
```

```js
import { summarize, duration, upgrade } from '@supersuit/session-player';
const m = summarize(scenario);  // { commands, steps, agentMs, decisions, redirects, artifacts, idleMs, decisionMs }
duration(m.agentMs);            // "29 min": the agent's measured work time, as a person says it
```

`summarize` reads a version 1 scenario (its turns and steps); `upgrade` reads it, or an engine story, into version 2.

Exit codes: 0 ok, 1 invalid or refused, 2 usage error. Node 20 or newer, no dependencies.
