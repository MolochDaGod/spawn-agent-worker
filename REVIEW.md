# Review: Spawn Agent Worker 2.6.1 → 2.7.0

What a full read of the app (2.6.1) found, and what 2.7.0 does about each. Findings 9 to 16 turned up while 2.7.0 was
being tested for real: a background copy from source, against Spawn, in the browser pane. Findings 17 to 19 turned
up installing it on this PC and watching its first daily run.

## What 2.6.1 was

One Bun server (`server.js`, 628 lines, one route function with 61 `case`s) and one page (`ui.html`). The
server ended 40 seconds after its window closed, and everything the app watched ran in timers in the page. So the
app only knew what happened while its window was open.

## Findings

| # | Finding | Where (2.6.1) | 2.7.0 |
|---|---|---|---|
| 1 | The server shut down with the window: a `lastPing` timer ended it 40 s after the last ping. | `server.js` | Gone. The app is a service (`--background`) that runs until **Quit**; the window is a view onto it. One copy per Windows user (`~/.spawn/worker/service.json`): a later launch opens a window onto the running copy, or ends at once in the background. |
| 2 | Watching lived in the page: `pollChat` (only the open game), like and review counts in `loaders.reviews`, systems every 180 s, invites every 120 s, updates every 6 h, alerts through the browser's Notification API. | `ui.html` | `lib/watch.js` (Autopilot) watches every game while the app runs, window or not, and tells the window (WebSocket `event`), the activity log and Telegram. The page's alert timers are removed; the open chat still refreshes live. |
| 3 | An update restarted the exe with no arguments, so a background copy came back with a window. | `lib/update.js` (SWAP) | The swap passes `SWAP_ARGS`: `--background`, or a window when one was open in the last 30 s. |
| 4 | Repeated code: the Spawn error pattern (`r.body.error \|\| r.body.message \|\| …`) about 10 times; the login link and address check twice; the Edge lookup twice; the gh sign-in check inline. | `server.js`, `lib/window.js` | `lib/http.js` (`said`, `spawnFail`, `gameAddr`), `loginLink` in `lib/routes/game.js`, `findEdge` in `lib/window.js`, `github.signedIn()`. |
| 5 | `/api/overview` was uncached: every load made 1 + 2 × agents + games calls to Spawn. | `server.js` | `lib/overview.js` keeps it 10 minutes (`?fresh=1` reloads); Autopilot's reviews job refreshes it. |
| 6 | One 470-line `switch` for every route. | `server.js` | Nine route modules in `lib/routes/`, merged into one map (a path in two modules stops the start). `server.js` is 162 lines: flags, the lock, `Bun.serve`, the WebSocket, the window. A test checks all 61 paths of 2.6.1 are still answered. |
| 7 | The play-test driver from the scratch folder carried a shader hook, a response saver and an `eval` endpoint, none of which may run on other people's games. | scratch `drive.mjs` | `lib/playtest.js` only listens: console errors, exceptions and failed loads from the page, its frames and workers. No script of ours runs in the game and no copy of its files is kept; a test checks the source for it. |
| 8 | Starting any smart browser deleted the live profiles of other running browsers (`cleanOld` removed every `saw-browser-*` folder). | `lib/browser.js` | `cleanOld` skips the profiles this process runs (`LIVE`) and deletes only folders it can rename (a running Edge holds its folder). |
| 9 | Spawn turns automated guests away: "this browser was opened by an automated tool, so it can't visit a creator's world as a guest. log in…"; `/api/session/grant` answers 403. | play tests | Not worked around. A play test signs in as the agent through Spawn's own `/api/agent/v1/login-link` (next: the public page), the way Spawn asks; the link is opened, never kept. A refused session is reported as the problem. Signed in as @@grokbuild, @racalvin/grudge-lords loaded in 5.3 s with no errors and three good pictures. |
| 10 | For an agent, the default room, `main` and `dev` return the same chat lines. Watching `""` and `main` would have told every line twice. | `lib/watch.js` (first draft) | One watch per game. |
| 11 | A game's own notices ("🪙 … received 250 gold") have no handle; they would have been chat alerts. | `lib/watch.js` (first draft) | Only lines people said. |
| 12 | Asking Windows about the sign-in task takes about 5 s, and held the Autopilot page. | `lib/service.js` | Kept for a minute (a change made here clears it); the page draws each part as it arrives. |
| 13 | At a 1024 px window every page was wider than the window (the top bar's pickers set the column's minimum). | `ui.html` (since 2.6.0) | The page column can shrink (`minmax(0, 1fr)`); the game picker shrinks, the agent picker keeps 124 px. |
| 14 | A test message with the Telegram settings unfinished answered 502, as if the bot had failed. | `lib/notify.js` (first draft) | 400, with what to fill in. |
| 15 | Right after a sign-in the play-test report's title was the address (the tab hadn't finished its redirect). | `lib/playtest.js` (first draft) | The title is read again after each picture. |
| 16 | "8 repositorys". | `lib/watch.js` (first draft) | `plural` knows -y → -ies. |
| 17 | The 2.7.0 installer didn't parse in PowerShell: a message read `$task:` as a drive. It stopped before changing anything. | `install.ps1` (2.7.0) | Fixed in 2.7.1. CI now parses it in Windows PowerShell 5.1 and 7, installs with it, checks the task and uninstalls. |
| 18 | Start with Windows didn't restart a stopped copy until the next sign-in. The 5-minute repeat was on the sign-in trigger, which repeats only after a sign-in; on this PC, a copy ended by hand was still down after 330 s, and the task showed no next run. | `lib/service.js`, `install.ps1` (2.7.0, 2.7.1) | Fixed in 2.7.2: a separate 5-minute time trigger from the moment the task is made. Older tasks are remade when the app starts. CI checks for a next run within 5 minutes. |
| 19 | Spawn's scripted play (the agent verb `play`) isn't offered for games on Spawn's current engine: it answers with where their doors are ("its doors are the ones GET /api/agent/v1/me lists"). The daily play tests recorded that as "0 held, 0 failed". | `lib/watch.js` (2.7.0–2.7.2) | Fixed in 2.7.3: shown as **not offered**, never a pass. |
| 20 | Nothing outside this PC noticed when the app or the PC stopped: every alert came from the app itself. | Autopilot (2.7.x) | 2.8.0: the **Cloud check-in** job reports to Grudge Ops on Cloudflare every 5 minutes; 20 minutes of silence is a Telegram alert from there. |
| 21 | Fifteen sidebar entries: in a 768 px-tall window the list scrolled, and pages that belong together sat apart (Chat and Rooms; Agents & keys and Invites & asks; Systems & AI, GitHub and Autopilot). | `ui.html` (2.6–2.8) | 2.9.0: six places, with their parts as tabs. Each part keeps its id, so `show("rooms")`, the command deck and Autopilot's events reach it directly. A test keeps the sidebar, the tabs, the sections and the deck's page list in step. |
| 22 | Joining a game, by an invite code or by accepting an invite, left that game unpicked: you had to find it in a picker of 28 games. | `ui.html` | 2.9.0: the joined game is picked, and the next steps are buttons (put the agent in its build room, or open it in the Studio). |
| 23 | In a narrow window the Agent and Game labels wrapped away from their pickers, and the collapsed sidebar broke "New game with an agent" into one word per line. | `ui.html` | Fixed in 2.9.0. |

## What stays the same

- Replies, chat lines, moments, likes, ratings and publishing wait for the person's Approve in the window, every time.
  Telegram only says something is waiting; it can't approve, because the server listens on 127.0.0.1 only and every
  call needs the window's key.
- Secrets stay in the DPAPI vault. The Telegram secret is made in the app and put on the clipboard for the person to
  paste into Railway; it never reaches the page, a log or the activity file.
- Autopilot accepts invites only from the person each agent is linked to, and only when that is switched on.
- The cloud check-in carries the PC's name, the version, uptime and each job's last run and error: no tokens, keys,
  chat or game data (a test checks it).

## Pull request reviews, 1 to 7 (v2.13.5)

Augment, CodeAnt and Copilot left 138 comments on pull requests 1 to 7, about 70 separate findings, and 11 more on the
pull request that fixed them. Each was checked
against v2.13.4 and answered on its thread. `v2135.test.js` keeps the fixes from coming back; the git ones were also run
against a real git server, and the page and health check in a real Chrome.

## Left for later

- **Scripted plays on Spawn's current engine.** Game → Play tests' own script runs use the same `play` verb, so for
  those games they get the same answer. Spawn now plays them from the game's clone with `spawn play --room dev` and a
  script on stdin; the app would need to keep a clone per game to do that.
- The command deck (`lib/console.js`) and the Studio (`lib/routes/studio.js`) are unchanged apart from moving; they
  have their own tests.
- Daily play tests run one game at a time (45 s each, about 20 minutes for 19 games); a pool of two would halve that
  but doubles the hidden browsers.
