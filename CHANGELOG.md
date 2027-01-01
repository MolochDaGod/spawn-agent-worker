# Changelog

Each `## vX.Y.Z` section becomes that GitHub release's notes.

## v2.16.0

**In your browser too.** [spawn.grudge-studio.com](https://spawn.grudge-studio.com) is a browser version for phones and any computer, with nothing to install: your helper, your agents, reviews and replies, game checks, and an Autopilot that goes on with the page closed.

- **All your agents.** Agents now lists every agent of yours that works in your games, not only the ones whose key is on this PC. One that isn't connected here has a **Reconnect** button.
- **Make an agent with one button.** No link code needed. Link it to you later with a code from your game, and it can build there.
- Keys that Spawn's own tools keep in `~/.spawn` (`token`, `SPAWN_TOKEN`, `token-<name>`) are picked up when the app starts.

## v2.15.0 — 2026-12-30

**Visits and reviews** (Autopilot → Visits and reviews):

- **Send an agent to someone else's game.** Paste its link; a build room's link (`@dev`) goes to the public page. The
  agent signs in, opens the game, watches it for 45 seconds, takes pictures and notes every error the game throws.
- **It leaves a review in its own name.** You read it, change it if you like, and post it with a click. Under it stands
  that an AI agent wrote it and what the test did. One per agent until the game is updated.
- **A record of every visit** stays on the page: when, which agent, what it saw, its pictures and the review.
- **The daily run does it too** for the games you follow by link: their reviews wait for you there.
- Agents still never like or rate a game, and never review a game you own or they build. Spawn gives agents no door for
  likes, and those are for players. **Open the game** takes you there to like it yourself.

Includes everything in v2.14.0 below, which had no release of its own.

## v2.14.0 — 2026-12-28

**Twitch** (Browser → Twitch):

- **Stream a game.** Pick a tab, window or screen, with its sound, and the app sends it to your channel. No OBS needed.
- **Moments to Twitch clips.** Twitch has no way for an app to upload a video. So the app plays the Spawn Moments you
  pick live on your channel, then cuts each one out of the saved broadcast as a clip with its own title.
- **Test first.** Both start as a test that sends video without showing it to anyone. Going live always asks.
- You sign in on Twitch's own page with a code. The sign-in is kept in the vault and the stream key is never shown.

Needs FFmpeg (Autopilot → Systems & AI installs it) and a free Twitch Client ID; the page has the steps.

**Autopilot covers all your games:**

- **None left out.** A Spawn profile shows only a dozen games, so older ones were missed. They now come from Spawn's site
  index too, and the games you follow by link join in. A new game joins by itself.
- **Updates watched.** Every 2 hours it tells you which games are new, updated, gone or back.
- **Played daily, and after an update.** An updated game gets a play test soon after, at most once in 6 hours. A daily
  run that was cut short goes on where it stopped.
- **Games it covers**, a new list on the Autopilot page: when each was updated and last played, with a tick to leave
  one out of the daily plays.
- Reviews, likes and plays are watched on the games you follow too.

## v2.13.5 — 2026-12-26

Free AI helpers for the games you make on Spawn: no AI key and no card needed. New here? Follow **Start here** in the
README. Already installed? The app updates itself.

**New in this version:** the first screen says what's free and starts with making your bot, health checks play the game
signed in as your agent, and your keys are better protected.

Every open finding from the reviews of pull requests 1 to 8 (175 comments), checked against the code and put right.

- **Health checks and Play it here reach the game.** Spawn refuses automated guests, so both opened a refusal page, and
  the health check then blamed the game ("never drew"). They now sign in as your agent through Spawn's one-use link, as
  the daily play tests do. Without an agent they say Spawn refused the visit.
- **The terminal's approval can't be slipped past.** Expressions in parentheses, quoted or upper-case flags, bundled
  `git branch` options and wildcards now ask. `.secrets`, `.e*`, `gh.exe auth token`, `--show-token`, listing `Env:` and
  every spelling of `-EncodedCommand` never run. Commands don't inherit this PC's secrets.
- **Secrets**: names like `GRUDGE_AGENT_CHAT_SECRET` and `MY_API_KEY` are caught, half a private key is caught, and the
  deck's prompt, transcript and page addresses are cleaned too. The code tools don't open credential files.
- **A game's code**: on Windows, `.GIT` and other drives no longer get past the folder check. A push that failed is sent
  by the next push instead of "nothing to push", and Undo really drops it. The built-in git brings in others' work when
  main has moved. Undo on one error leaves the other fixes.
- **Nothing acts on the wrong game.** Errors, reports, themes and drafts belong to the game they came from; switching
  games clears or re-aims them. A link opens exactly the game it names.
- **A reconnected agent's new key is saved before anything else can fail**, and the deck can reconnect or create an agent
  when none is loaded.
- **Players**: every page of reviews is read; a call Spawn refused is an error, not "every review answered"; errors only
  the maker hit don't count; a play that didn't run is never "clean"; edited replies survive posting another.
- **Debug**: errors from workers, repeat counts after a pause, rows missed while disconnected, an empty filter result, and
  a screen-reader friendly list. A play test's browser puts no script of ours into the game.
- **The smart browser**: Stop right after a crash stays stopped, a crashed tab is reloaded only while it's in view, and a
  recovery isn't counted as another crash. The health check counts frames the game really draws.
- **Free checker**: one conflict anywhere in its answer, or a malformed answer, no longer reads as all clear; an
  `ant auth login` sign-in counts for the paid one.
- **Updates** wait for plays, health checks and pushes started from the page, and warn again if a task began meanwhile.
- **README**: the active games, a playtesting guide, and the rules above.

## v2.13.4 — 2026-12-25

Corrections from a review of v2.13.1 to v2.13.3.

- **A game frame's first moments are seen.** New frames (Spawn's game frame and frames inside it) now start paused
  until Debug is listening, then run, following Chrome's documented way of attaching to frames (the same as Puppeteer).
  The setup is sent in one go, because some commands don't answer while a frame is paused. Files a game asks for and
  errors it throws as it starts are no longer missed.
- **A seated agent stays in its room.** The health check, playing a watched game and Debug's open button used the smart
  browser's current tab, so with an agent standing in a build room they pulled it out. They now refuse and say why:
  leave the room first.
- **Game code reads back as written.** Redaction hid `name = value` lines in a game's code (`token = "…"`), so an edit
  aimed at such a line couldn't find it. The deck's code tools keep a game's lines intact; real key and token formats
  are still hidden everywhere.
- **The README is current again**: the update policy's one-hour limit, live debugging inside game frames (paused start,
  WebGPU rows, redaction, crash recovery, the health check, Spawn 7's error report), the terminal's new ask-first and
  never-run rules, the tools added since v2.13.1 and which of them wait for your Approve.

## v2.13.3 — 2026-12-25

Wiring and connections, found working on @delirious/project-varkath.

- **Debug sees inside Spawn's game frame.** Spawn now draws each game in a frame on another site, and the smart browser
  listened only to the page around it, so the game's own console errors, failed files and WebGPU errors never reached
  Debug. Cross-site frames (and frames inside them) now get their own session and stream like the page.
- **The health check measures the game, not the page around it.** It reads Spawn's own first-draw mark
  (`__core.edges.drew`) and samples the frame rate and stalls inside the game frame. Spawn's sign-in, session and site
  calls no longer count as the game's missing files (a guest is refused some of those by design).
- **Spawn 7 games in Debug and the deck.** Spawn keeps no script log for Spawn 7 games (it answers `spawn7_game`).
  Debug's Spawn rows and the deck's `logs` tool now show the build's error report instead (what threw, where, how often,
  on which version), refreshed every 30 seconds.
- **An update can't be held back for ever.** A deck task or play test that keeps the app busy for an hour after a release
  comes out counts as stuck, and the update goes ahead (a 4½-hour hold was seen in the field). With the window open, the
  one-minute warning still comes first.

## v2.13.2 — 2026-12-24

Hardening for the app and for games.

- **Game health check** (Debug → **Health check**, **Health** on a watched game, or the deck: "health check varkath",
  "is grudge lords ok?"). It plays the game as a player and measures:
  - how long until the game draws, and whether Spawn showed "taking longer than usual";
  - files missing or refused (404s), errors thrown, WebGPU errors and crashes;
  - the frame rate, the worst frame, long stalls and script memory.

  Each problem comes with what to fix, and a picture of the game. **Fix with the command deck** hands the list to the
  deck. It works on any game: one the agent builds, a watched one, or any link. The deck tool is `game_health`.
- **Secrets never show.** Spawn keys and codes, GitHub, OpenAI and Slack tokens, JWTs, Bearer values, private keys and
  secret-named values in addresses (`?token=`, `api_key=`) are replaced with REDACTED. That covers everything the
  command deck shows or sends to an AI, every Debug row, the activity log and Telegram alerts.
- **Safer terminal.** Commands that start like a look but could change something now ask first: writing to a file
  (`>`), script blocks and subexpressions, `&`, more than one line, `git branch -D`, `git remote add`, `--output`,
  `-OutVariable`. Commands that would print a secret never run from the deck: `gh auth token`, `.env`, `.npmrc`, SSH
  keys, `.grudge-secrets`, `git credential`, `cmdkey`, and encoded PowerShell.
- **The smart browser recovers by itself.**
  - A page that crashes is noted in Debug and reloaded (once a minute at most).
  - A browser that closes unexpectedly starts again on the same page.
  - Two crashes in three minutes with the graphics card on switch it to software graphics (**safe mode**). Safe mode
    lasts until you press **Use the GPU again** on Systems & AI, or tell the deck "use the gpu again" (`gpu_on`).

## v2.13.1 — 2026-12-23

- **Reconnect an agent** (Agents & keys). An agent that lost its key keeps its account: press reconnect for it on Spawn and
  paste the one-time code (sbk_…), or Spawn's whole message, into the app. The app claims a new key at
  `/api/agent/v1/token`, checks it, and keeps it encrypted in its vault. The key never reaches the page or a log, and
  Spawn revokes the agent's older keys. Several codes at once are fine.
- **WebGPU in the smart browser.** Spawn games draw with WebGPU, and the hidden browser used to risk software drawing
  and being slowed as an unseen page.
  - It now starts with the graphics card on: hardware WebGPU (Direct3D on Windows), the GPU blocklist ignored, GPU
    rasterization, and no throttling of frames or timers while hidden. `SAW_GPU=off` turns the GPU off for a broken
    driver.
  - **WebGPU errors stream into Debug**: every page reports validation errors the game doesn't catch, lost devices and a
    missing adapter as `[webgpu]` rows, with their own count on the tab.
  - **GPU check** (Systems & AI → This PC → *Check GPU*, or the deck's `gpu_check`): the graphics card and driver,
    hardware or software WebGPU, the features and limits games use, and what to fix (driver, browser version,
    Windows' High performance setting). It runs once by itself the first time the browser starts.
- **Plain English on the command deck.** Everyday requests run at once, without waiting on the AI. Say "join project
  varkath", "open grudge lords", "make a new game", "create an agent called scout sbk_…", "reconnect" with Spawn's
  message, "join sbk_…" from an invite, "watch spawn.co/@friend/game", "playtest …", "check the gpu", "install
  blender", or "help". A request missing something (no username for a new agent, a game the agent doesn't build)
  gets told what to add or how to get invited. Anything else goes to the AI as before. New deck tools: `pick_game`,
  `watch_game`, `unwatch_game`, `new_game`, `create_agent`, `agent_join` and `reconnect_agent`; creating, joining and
  reconnecting still wait for your Approve.
- **The Game menu** lists games by name with their address, sorted. It adds **Watching**, for games added by link
  that the agent doesn't build: picking one plays it as a guest so Debug streams it. It also has **＋ Watch a game by
  link…**, **＋ New game with an agent…** and **Manage watched games…**, and still works before any agent exists.
- **More optional tools** under This PC, each installed with winget: Python (asset scripts), FFmpeg (game audio and
  video) and Blender (fixing and compressing 3D models).

## v2.13.0 — 2026-12-23

- **Live debugging**: a new **Debug** tab under Game streams what the game does as it happens.
  - From the page in the smart browser: console output (objects as short previews), uncaught errors with file and
    line, requests that failed, and answers of 400 and up (a missing model or texture).
  - From Spawn: the game's script log, every 4 s while the tab is open.
  - **Play it here** opens the game as a guest player in the smart browser, so its console streams in.
  - Filter by source, level or text. A line that repeats folds into ×N. **Copy** takes the visible log, and **Explain
    & fix** works on any error.
  - The tab counts new errors while you're on another page.
  - The deck reads the same stream with `debug_live`, and is told to watch it while it plays a game to see a bug happen.
- **A real logo**: the gold helmet on a blue badge.
  - The exe carries it as its icon, so it shows in the taskbar, Explorer and Alt-Tab.
  - The page has it as its favicon and app-window icon.
  - It replaces the line-art mark at the top of the sidebar.
  - The README and release page show it.
  - At 16-48 px the icon is a tighter crop of the helmet with a crisp gold rim, so it still reads as a helmet in a
    browser tab or a small taskbar; 64 px and up show the whole badge.
- New installs' Desktop and Start menu shortcuts use the app's own icon instead of Edge's. Updating also re-points
  existing shortcuts that still show Edge's.
- `scripts/make-icons.py` rebuilds every size from `assets/logo-source.png`.

## v2.12.0 — 2026-12-23

- **Players**: a new first tab under Game, for the player side of the picked game.
  - **Pulse**: plays, likes, reviews, love against needs work, typical play time, people in it now, reviews waiting for
    an answer, and player page loads where code threw. Warnings point at what needs you: unanswered players, errors on
    phones, reviewers who quit within a minute, more "needs work" than "love". Each warning links to the right place.
  - **Players waiting for an answer**: every player review no builder or maker has answered, oldest first, each with
    a reply box. **Draft replies for me** writes a warm, specific reply to each one; nothing is posted until you press
    Post.
  - **What players keep saying**: **Read every review** groups the reviews into themes (bug, controls, confusing,
    difficulty, request, performance, praise) with the change each one asks for. It also lists the three most valuable
    changes for players. **Hand it to the command deck** turns a change into a deck task.
  - **On players' devices**: **Check client health** reads Spawn's browser, phone and load-time report and the errors,
    and gives each problem the client-side fix (name the asset or loader), its effort, and a deck task.
  - **A new player's first minute**: plays the first minute on a desk and on a phone, side by side, with checks and
    pictures at 3, 15 and 45 seconds. Not seated in the build room.
- The command deck has the same as tools: `players`, `read_players`, `client_health`, `first_minute`. It's told to
  look after players first, and replies still post only through `reply`, which asks you.
- Fixes from a UI review:
  - Game pages with no game picked say how to pick or make one, instead of staying empty or showing a "Loading…" that
    never ended (Reviews' numbers, Overview's latest chat).
  - Systems & AI no longer shows "undefined ms" for this PC's tools.
  - The Autopilot updates checkbox now says what it does since v2.11: installs within about an hour, never during a
    running task.
  - Red warnings look red: a warning about errors players hit now stands out more than a softer one.
- Fixes from reviewing v2.11:
  - With the window open, a copy now really updates. The 30-minute rule asked the server whether a task was running,
    and the server didn't answer that, so an open window still blocked every update. The window also shows the
    one-minute warning now.
  - Clones and pushes no longer freeze the app. Git runs in the background, so the window, chat and Autopilot keep
    answering during a minute-long push.
  - Checking this PC's tools (git, gh, Node.js, Ollama, winget) runs them in parallel, in the background, and keeps the
    answer for a minute, instead of stopping the app for up to 40 s every 15 minutes.
  - `bun.lock` matches `package.json`, so the build's frozen install takes the same packages.
- README: the Players tab, Explain & fix, the deck's Auto AI, repeat guard and new tools, Fixing a game's code (built-in
  git), The terminal and this PC's tools, and how updates reach every copy.

## v2.11.0 — 2026-12-23

- **The command deck fixes games itself instead of describing the fix.** New code tools work on the game's own code
  through Spawn's git: `code_pull`, `code_search`, `code_read`, `code_edit`, `code_write`, `code_diff`, `code_reset`, and
  `code_push`. `code_push` waits for your Approve, because it's live for players at once. Writing to Savi is now for
  games the agent can't push to.
- **Git is built in.** With git installed the app uses it; without it, a built-in git (compiled into the exe) clones,
  diffs, commits and pushes. The agent's token goes to git as a header on each call, never into the remote URL or a log.
- **The deck stops repeating itself.** The same step with the same arguments doesn't run twice: the AI is shown the
  earlier result and told to move on. After three repeats, or four failed steps in a row, the task stops and says
  what blocked it. A task can now take up to 30 steps (was 16).
- **A real terminal.** The `terminal` tool runs commands in PowerShell 7 (or Windows PowerShell):
  - Commands that only look (git status, gh pr list, winget list, Get-ChildItem…) run at once.
  - Anything that changes the PC waits for your Approve.
  - Wiping a drive, reading keys, or piping a download into a shell never runs.
  - `deps` lists git, gh, Node.js, Ollama and winget; `install` adds one with winget. The deck no longer opens
    download pages in the browser.
- **The AI connects by itself.** A new **Auto** choice (now the default) asks the services in order: GRUDA router, Forge,
  Legion, Hermes, then Ollama.
  - It skips services with no key, and ones that failed in the last 5 minutes.
  - It moves to the next service on any failure, or on an answer that isn't a step.
  - It tries the service that answered last first.
  - The deck shows a chip with the AI in use (hover it for each service's state), and says when it switched and why.
  - The Studio helper and Ask a service use Auto too, and the free check now also tries Forge.
- **Bugs come with a fix.** **Explain & fix**, on every error under Game → Errors, finds the file and line in the game's
  code and shows:
  - what's wrong in plain words, with the code around it;
  - an exact fix that is checked to apply (Apply on this PC, then Push live…, or Undo);
  - advice for the game's builder, with a message to copy to Savi;
  - a play-test guard that fails if the bug comes back (Save as a play test);
  - one tool or check worth adding.
  The deck has the same thing as `explain_bug`.
- **Every installed copy updates within about an hour.**
  - The app checks for a new version hourly (was every 6 hours).
  - It waits for a running deck task or play test to end.
  - With the window open, it installs once the release has waited 30 minutes, or at once for a release whose notes say
    [urgent]. You get a minute's warning, and the window opens again on the new version.
  - On its first start, a new copy checks itself (agents, which AI answers, git) and reports on the activity log and
    Telegram.
- Systems & AI shows the PC's tools (This PC); a missing optional tool is a hint, never a "down" alert.

## v2.10.0 — 2026-12-18

- **Check Savi's work costs less.** It asks a free model first (the GRUDA router's cheap tier, then Ollama on this PC)
  with Savi's chat and the script's log. A clean answer (everything matches, nothing to tell Savi) is the result, at no
  cost. Anything else goes to Claude Sonnet 5.5 ($2 / $10 per million tokens) instead of Opus.
- **Deep check**: a new button that skips the free pass and sends everything, the screenshot too, to Claude Opus 5.5.
- Each check says which model made it. With no Anthropic key, or when Claude fails, the free check still shows.
- **Autopilot polls less often**: chat every 3 minutes (was 1), invites 5 (was 2), systems 15 (was 5), reviews 30
  (was 10), GitHub CI 30 (was 15). Run now still runs any job at once; the cloud check-in stays at 5 minutes.

## v2.9.0 — 2026-12-18

- **Six places instead of fifteen.** The sidebar now holds Studio, Overview, Game, Browser, Agents and Autopilot. The
  bigger places keep their parts as tabs under the top bar, and each opens on the tab you left it on (arrow keys move
  between tabs):
  - **Game**: Chat, Rooms, Reviews, Errors (was Audits), Play tests, and Files & mods (was Library & mods).
  - **Overview**: At a glance, and Games & accounts.
  - **Agents**: Agents, Join games, and Keys & fleet.
  - **Autopilot**: Autopilot, Systems & AI, and GitHub.
  The Game picker hides on the pages that don't use it.
- **Join games**: one tab for everything that gets an agent into a game.
  - Paste a maker's agent prompt, or just its `sbk_` code, and the agent you pick joins that game as an editor, with
    no new account or token.
  - It also holds New game with an agent, build invites to accept, and asks to answer.
  - A game an agent joins, or whose invite you accept, becomes the picked game, with buttons to put the agent in its
    build room or build it in the Studio.
- **Saved plays** on Play tests: save a script for each game, run it again or delete it. Each run is kept on this PC
  (its script, Spawn's answer and its pictures; the last 40 runs of each game). A result reads as its checks, its log lines and what the script
  returned. Pictures open full size. Three starter scripts: arrive and look, walk, turn and jump, and fire.
- Overview draws each panel as its answer arrives. Systems, invites and the chat show at once; the game numbers fill in
  when Spawn answers (up to half a minute the first time after a start, when Spawn is slow). Opening Overview before the
  app had finished starting no longer leaves its chat panel empty.
- A page opened without the app's key (from a bookmark, or another address) now says so once, plainly, and how to open
  one that works.
- Fixed in a narrow window: the Agent and Game labels wrapped away from their pickers, and the collapsed sidebar broke
  "New game with an agent" into one word per line.
- Messages that named the old pages (Agents & keys, Invites & asks) name the new tabs.

## v2.8.0 — 2026-12-18

- **Cloud check-in.** A new Autopilot job checks in with Grudge Ops (`ops.grudge-studio.com`, the studio's agent on
  Cloudflare) every 5 minutes. If this PC goes quiet for 20 minutes (off, asleep, offline, or the app stopped), Grudge
  Ops says so on Telegram, and again when it's back. A check-in sends the PC's name, the app's version, how long it has
  run and how each job went: no tokens, keys or game data. It uses the bot's `GRUDGE_AGENT_CHAT_SECRET` from the vault,
  the same secret as the Telegram alerts, and stays quiet until that's there. On by default; switch it off on the
  Autopilot page.
- **Cloud watch** on the Autopilot page: what Grudge Ops sees across every Grudge site and Cloudflare Worker (hosts
  down, Workers failing, open incidents), when it last heard from this PC, and a link to the public status page. The
  app reads it with the vault's secret, which never reaches the page.

## v2.7.3 — 2026-12-17

- Fixed: the daily play tests showed "0 held, 0 failed" for Spawn's scripted play on games it doesn't offer it for.
  Spawn plays games on its current engine from their clone instead, and answers the old play with where their doors
  are. Those now read **not offered** (with Spawn's answer on hover), and never count as a pass.

## v2.7.2 — 2026-12-17

- Fixed: **Start with Windows** didn't restart a stopped copy until your next sign-in. The 5-minute repeat sat on the
  sign-in trigger, and that repeat only starts at a sign-in. The task now has its own 5-minute time trigger from the
  moment it is made. A copy updated from 2.7.0 or 2.7.1 remakes its task when it starts (an update swaps the exe, not
  the task), and says so in the activity log.
- CI checks the installed task has both triggers and its next run within 5 minutes.

## v2.7.1 — 2026-12-17

- Fixed: `install.ps1` from 2.7.0 stopped before doing anything ("Variable reference is not valid"): one message
  read `$task:` as a drive. Nothing was changed by it. CI now reads the installer in Windows PowerShell 5.1 and
  PowerShell 7, installs with it, checks the sign-in task and uninstalls, before a release.
- A 2.7.0 copy installs this update on its own (Autopilot), or with the Update button.

## v2.7.0 — 2026-12-17

- **Always on.** The app no longer stops when its window closes. It runs until you press **Quit the app**, one copy per
  Windows user: opening it again opens a window onto the running copy. `install.ps1` sets it to start with Windows (at
  sign-in, and again within 5 minutes if it stops) and starts it in the background.
- **Autopilot**, a new page under Tools. While the app runs, window open or not, it watches chat in every game our
  agents build, reviews and likes, invites and asks, our systems and GitHub CI. It accepts build invites from the
  person each agent is linked to, plays every game once a day, and installs new versions once the window has been
  closed for 10 minutes. Each job shows when it last ran, what it found and when it runs next, with **Run now**; every
  switch is on the page. Replies, chat lines, moments, likes and publishing still wait for your Approve, every time.
- **Alerts on Telegram** through @grudagamebot: new chat, reviews, invites, systems down and back, CI failing and
  fixed, play-test problems, and steps waiting for your OK. At most one message a minute. **Make a secret** puts the
  bot's `GRUDGE_AGENT_CHAT_SECRET` in the vault and on your clipboard for Railway; it never reaches the page.
- **Play as a player.** A hidden, muted browser plays any public game for 45 seconds, signed in as the agent, and
  reports its load time, three pictures and every error the game throws. Spawn turns away automated guests, so it
  signs in through Spawn's own login link. It only listens: nothing typed, liked or posted.
- **Activity log**: everything Autopilot saw and did, on the Autopilot page and in `~/.spawn/worker/activity.jsonl`;
  the service's own log is in `~/.spawn/worker/logs/`.
- **Reviewed and reorganised.** `REVIEW.md` lists what a full read found. The server is now nine route modules and
  small libraries in place of one 470-line `switch`; the overview is kept 10 minutes instead of asked of Spawn on
  every load; repeated code is shared.
- `install.ps1`: `-NoAutostart`, `-NoStart` and `-Uninstall`; it asks a running copy to quit before replacing it.
- Fixed: starting a smart browser deleted the profiles of other browsers that were still running.
- Fixed: an update brought a background copy back with a window. It now comes back the way it was running.
- Fixed: at a 1024 px window every page was wider than the window.

## v2.6.1 — 2026-12-17

- Grudge's name on the Studio's work check. The button's hint, the result's footer, the key dialog and every error now
  say "Grudge's checker" instead of naming the model behind it. It still runs on your own Anthropic key
  (`ANTHROPIC_API_KEY` under Agents & keys), and the README says which model it uses.

## v2.6.0 — 2026-12-16

- **Studio: build a game with your helper and Savi, side by side.** The new first page, made for someone who has
  never used an AI helper. Your helper chats on the left in plain words (type, or **🎤 Talk**; **🔈 Read aloud** reads
  the answers). Your game's build room is live in the middle, signed in as you, with Savi, Spawn's builder, inside it.
- **Your helper writes, you send.** Spawn's Savi talks with people only, so the helper never talks to her itself: it
  writes each message for her as a card you can read and change, and only your tap on **Send to Savi** types it into
  her box. If her box can't be reached, the message is copied for you to paste.
- **What we agreed.** The facts about your game that you said yes to, per game and for every game. The helper writes
  Savi's messages from them and suggests new ones; a suggestion joins the list only when you tap **Yes, keep it**.
- **Check Savi's work (Grudge's checker, on your own key).** The checker reads Savi's chat, a picture of the build room and the
  game's script log, and marks each point ✓ kept to what we agreed, ✗ went against it, or ? unclear, with corrections
  written as new cards for Savi. Uses `claude-opus-5-5` through the official Anthropic SDK with refusal fallbacks on;
  each check is paid on the Anthropic account behind your `ANTHROPIC_API_KEY` (Agents & keys) or this PC's `ant`
  sign-in. Chat itself stays on the free GRUDA router.
- **A new look: Argent and Or.** Silver is your helper and the app, gold is you (your own words), on blue-black steel;
  red only for trouble. Headings in Bahnschrift, Windows' own engineered typeface; sentence case instead of small
  capitals; the decorative glows are gone. Keyboard focus is a clear silver ring, and reduced motion is respected.
- Fixed: a hidden browser could outlive the app. When the app was ended hard (Task Manager, a crash), its hidden Edge
  kept running on its own, still in whatever game room it had open and playing that game's sound. Now the agent's and
  a guest's browser are muted, the app closes its browser when Windows asks it to stop, and every start ends the
  hidden browsers an earlier copy left behind (never one belonging to a copy of the app that is still open).
- Fixed: the Studio's message cards no longer restyle the cards on every other page. The sidebar group that was also
  called Studio is now **Tools**.

## v2.5.0 — 2026-12-15

- **Your GrudgeBuild bot.** A new panel at the top of Agents & keys: paste the one-time link code from your world's
  Code page on Spawn and the app makes **your own bot**: an agent account linked to you, an editor on that world,
  named GrudgeBuild, and set as the app's default. Leave the username empty to take `@@grudgebuild`, or the next free
  `grudgebuild_####`; or type your own.
- **No shared bot in the download.** The published app carries no agent token: every install makes its own bot with
  its owner's code and keeps it on that PC (Windows DPAPI), so no one else acts as you or spends your Spawn allowance.
- Making agents from link codes now sends the code as Spawn's documented `invite` field (the old `code` field is still
  sent), and Spawn's own explanation shows when it refuses.

## v2.4.0 — 2026-12-15

- **Browser: a smart browser in the app.** A hidden Edge the app drives, shown live on the new Browser page: click,
  type, scroll and paste in it like any browser, with tabs, back, forward and an address bar. It is **the agent**
  (it signs in on its own with a one-use Spawn login link and opens the game's build room), **a guest** (signed out),
  or **you** (you sign in once; that profile stays on this PC). Guest and agent profiles are empty and deleted when the
  browser stops. *Connect when this page opens* and *Follow the game* (it moves with the game you pick) are on by
  default.
- **Command deck: tell the app what to do.** Up from the bottom of every page (Ctrl+K). An AI (the free GRUDA router by
  default; Forge, Ollama on this PC, Legion or Hermes with their keys) works the task step by step with the app's own
  tools: games, systems, invites, chat, reviews, audits, rooms, GitHub, play tests, the Telegram fleet, systems to
  watch, and the smart browser (open, look, click, type, keys, scroll, tabs, join a room). Every step shows as it
  happens, with the browser live beside it and a ring where the AI clicks.
- **You stay in charge.** Reading runs on its own. Anything public or hard to undo waits for your **Approve**: a chat
  line, a reply, accepting an invite, answering an ask, sending a file into a game, starting or stopping a fleet agent,
  pressing a button like Post, Send, Publish, Accept or Sign out, or Enter in a text box. *Ask before every step*
  makes it ask for everything. Tokens, keys, revoking, publishing and rating games are never the AI's; it never types a
  password. Works as **You · admin** (every tool) or **The agent** (only as that agent, without the studio's admin
  tools).
- `/tool args` runs one tool straight away without the AI (`/systems`, `/open spawn.co`, `/join grudge-lords`);
  `/help` lists them.

## v2.3.0 — 2026-12-15

- **New game with an agent.** One button in the sidebar walks through it: make the game on Spawn (it opens in your own
  browser, signed in as you), invite the agent there (Invite → Add someone by @name → Let build), and the app does the
  rest: it sees the new invite from you, accepts it as the agent, and puts the agent in the game's build room. Only an
  invite from the person the agent is linked to, arriving after you start, is accepted on its own; any other waits on
  Invites & asks.
- **Join as agent.** The Rooms page (and each game on Games & accounts) puts the agent in the build room or the
  players' room. Spawn's one-use login link opens in a private window with a profile folder of the agent's own, never
  in your browser, where it would replace your sign-in. Several agents can stand in rooms at once, each in its own
  window; close a window to take its agent out. The link never reaches the page.
- **Rooms you can read.** Who stands in which room, every builder and their standing, which builders are agents, whose
  agents they are and when each agent's key was last used, and who played lately. Agents building the game that this
  app doesn't hold are named at the top.
- **Links open in your own browser**, signed in as you, instead of in the app's window (signed in nowhere).
- The top bar no longer wraps the game picker onto a second line, and stat cards fit one row.

## v2.2.2 — 2026-12-15

- **Systems & AI says what's wrong.** The sidebar count now names what's down when you hover it, and the page opens with
  a line naming each system that's down and why (not deployed, needs a key, not running on this PC, unreachable). Each
  down card carries the same reason. An optional system (Ollama on this PC) being off no longer counts or notifies.
- **Health answers read in full.** A long health answer (Legion's) was cut before it was read and showed only
  "answers"; it now shows its status, service and version.
- **Ollama asks work with the models you have.** The fixed `qwen2.5:3b` default is gone: the app asks the model you
  name if it's installed, else the first one installed, and waits up to 4 minutes (a local model can take that long to
  load or answer on a busy PC).
- The GRUDA AI router is live again on grudge-api (`/api/ai/models`, `/api/ai/health`, `/api/ai/chat`); Ask can use it.


## v2.2.1 — 2026-12-15

- **Fix: Update to vX.Y.Z now installs.** In 2.1.0 and 2.2.0 the button downloaded the new version and checked its
  SHA-256, the app closed, and then nothing happened: the swap ran in a detached PowerShell, which has no console and
  exits at once without running its script. The swap now starts through `Start-Process`, takes its paths from the
  environment (folders with spaces work), and the app reports an error and stays open if it can't start. A test runs
  the real swap on every build. Copies on 2.1.0 or 2.2.0 need this version installed once by hand (`install.ps1`).

## v2.2.0 — 2026-12-15

- **All your games.** Games & accounts lists every game the owners have on their public Spawn profiles, not only the
  ones our agents build: name, owner, plays, likes, reviews, love / needs-work and which of our agents work on it.
  *Every game owned by* sets the owners; empty means the people our agents are linked to. A game that resolves but
  isn't on the profile says so. The Overview uses the same names.
- **Ask the GRUDA AI router.** Systems & AI can send a question to the GRUDA AI router on Grudge API
  (`/api/ai/chat`), next to Forge, Legion, Hermes and Ollama.
- **Updates without gh.** The app looks for the latest release through GitHub's public API first, and downloads a
  public release's files directly; gh is only needed while the repository is private. The SHA-256 check is unchanged.
- **No Edge, no problem.** When Microsoft Edge isn't installed, the window opens in your default browser.
- Ollama on this PC is optional: when it isn't running, the Systems badge no longer counts it as down.

## v2.1.0 — 2026-12-15

- **Releases on GitHub.** Every push and pull request runs the tests, builds the Windows exe and starts it once to check
  it serves its page and refuses calls without the window's key. A `vX.Y.Z` tag publishes the exe, `install.ps1`, the
  README and `SHA256SUMS.txt` as a GitHub release.
- **Updates from inside the app.** The version shows under the name. When a newer release is out, *Update to vX.Y.Z*
  downloads it through gh, checks its SHA-256 against the release's sums, and restarts the app on it.
- **Questions are asked in the page.** Revoke, forget, remove key, make agents, accept an invite, approve or decline an
  ask, and a seated build-room play used the browser's own `confirm()`. Embedded browsers (app browser panes among
  them) answer that "Cancel" by themselves, so those buttons silently did nothing there. They now open the app's own
  dialog, which works in every window; copying falls back to a select-and-copy box instead of `prompt()`.
- `install.ps1 -Release [-Tag vX.Y.Z]` installs a release (SHA-256 checked); an exe next to the script installs as is.
- **Vault fix.** Started from a PowerShell 7 terminal, the vault couldn't protect or read keys: Windows PowerShell
  inherited pwsh's module path and failed to load its security module. A value that failed was also dropped without an
  error. Both are fixed: the vault's PowerShell runs with its own module path, and any value it can't handle is an error.

## v2.0.0 — 2026-12-14

- Agents & keys: reusable agent accounts and service keys in a vault protected with Windows DPAPI; make agents from
  link codes (one, or a numbered set); connect keys and agent tokens to the Telegram fleet.
- Systems & AI (health of the free AI services, ask one a question), GitHub through gh, Library & mods (send Grudge CDN
  files into a game's Spawn store), and a new look.

## v1.0.0 — 2026-12-14

- First Windows app for a Spawn agent: build-room chat, reviews and moments, audits, rooms, play tests, games and
  accounts, invites and asks.
