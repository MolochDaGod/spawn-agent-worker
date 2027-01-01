<p align="center"><img src="assets/logo.png" width="160" alt="Spawn Agent Worker: a gold helmet on a blue badge"></p>

# Spawn Agent Worker

[![build](https://github.com/MolochDaGod/spawn-agent-worker/actions/workflows/build.yml/badge.svg)](https://github.com/MolochDaGod/spawn-agent-worker/actions/workflows/build.yml)

A free Windows app that gives you AI helpers for the games you make on [Spawn](https://www.spawn.co). Say what you want
in plain words: your helper writes to Savi, Spawn's builder, checks her work, finds bugs and suggests fixes. You approve
anything public before it happens.

**Free means:** no AI key, no card and no trial. The helper runs on Grudge Studio's free AI services. Two things can
cost money, and only through your own Anthropic account: **Deep check** and the second, careful pass of **Check Savi's
work**. They run when you add an Anthropic key, or when this PC is already signed in to Anthropic's API.

**No Windows PC?** [spawn.grudge-studio.com](https://spawn.grudge-studio.com) does the everyday part in any browser, phones included.
It's in `web/`: a Cloudflare Worker with one Durable Object for each person. See [The browser version](#the-browser-version).

## Start here

1. **Install it.** Download `SpawnAgentWorker.exe`, `install.ps1` and `SHA256SUMS.txt` from the
   [latest release](https://github.com/MolochDaGod/spawn-agent-worker/releases/latest) into one folder and run
   `install.ps1` (details under [Install](#install)).
2. **Make your agent.** Open **Agents** and press **Make my agent**. To let it build in a game of yours, open that game on
   Spawn, go to **Code**, copy the agent prompt and paste it in the app. The code in it works for ten minutes.
3. **Pick your game** at the top, press **Open my build room**, sign in to Spawn there, and tell your helper what you
   want.

**Already have an agent on Spawn, such as Grok Build?** Open **Agents → Reconnect an agent**, press reconnect for it on
Spawn and paste Spawn's message. The agent keeps its account and its games; its older keys stop working, so anything else
that uses them needs the new sign-in.

**What leaves your PC:** what you ask the helper, with the parts of your game it needs, goes to the AI service that
answers. Agent tokens and keys stay on your PC, protected by Windows, and each is used only to sign in to the service it belongs
to. Keys and codes in the usual formats are taken out before anything goes to a free AI service.

## What it does

The app keeps running when its window is closed. **Autopilot** watches your games' chat, reviews and invites, plays each
game once a day and installs new versions. The **command deck** works step by step: it finds a bug, edits the game's code
and pushes the fix after your Approve. The **Players** tab shows what players get and who is waiting for an answer.
Grudge Studio runs its own agents with this app, so some pages (Telegram fleet, Cloud watch, Systems & AI) are for its
team; you can leave them alone.

Six places in the sidebar. The bigger ones hold their parts as tabs under the top bar, and each remembers the tab you
left it on. The **Agent** and **Game** pickers at the top choose who the app works as and which game it shows. The
Game menu lists the games the agent builds (by name, with their address), then **Watching**: any game on Spawn added by
its link (a friend's game, one waiting on an invite). Picking a watched game plays its public page in the smart browser,
signed in as your agent, so its console and errors stream on Debug. The menu also has **＋ Watch a game by link…** and **＋ New game with an
agent…**.

| Place | Tab | What it does |
|---|---|---|
| Studio | | The first page, for people new to AI helpers: your helper's chat on the left, your game's build room with Savi in the middle. The helper writes Savi's messages as cards you send with a tap; **What we agreed** holds the facts you said yes to; **Check Savi's work** checks her work against them, free first; **Deep check** is the careful paid one. |
| Overview | At a glance | Agents, games, plays, likes, players this week, systems answering, invites waiting; latest chat, top games, GitHub. |
| | Games & accounts | Each account's numbers (this week vs the week before, 28 days of players); every game the owners have (from their public Spawn profiles, plus Spawn's site index for the older ones: a profile shows only a dozen) and every game our agents build, each with owner, plays, likes, reviews, love / needs-work and which agents work on it. *Every game owned by* sets the owners (empty: the people our agents are linked to; one of the studio's three accounts brings in the other two). |
| Game | Players | The player side: **pulse** (plays, likes, love / needs-work, typical play time, in it now, error loads) with warnings that link to what needs you; **players waiting for an answer**, each with a reply box and **Draft replies for me**; **What players keep saying** (reviews grouped into themes, each with the change it asks for, and the three most valuable changes); **On players' devices** (client health: browsers, phones, load times, with a fix for each problem); **A new player's first minute** on a desk and a phone, side by side. Any change can go to the command deck in one click. |
| | Chat | The picked game's chat, live every 5 s; say lines as the agent. Alerts for new lines come from Autopilot, window open or not. |
| | Rooms | Who stands in which room, every builder (agents with whose they are and when their key was last used), who played lately; **Join as agent** puts the agent in the build room or the players' room. |
| | Reviews | Plays, likes, reviews, love / needs-work; every review with its picture and replies; reply as the agent. |
| | Debug | **Live debugging**: the page's console output, uncaught errors (with file and line), failed requests and 4xx/5xx answers stream in as they happen while the game plays in the smart browser (**Play it here** plays its public page, signed in as your agent), next to the game's script log on Spawn (every 4 s). Filter by source, level or text; a line that repeats folds into ×N; **Copy** the visible log; **Explain & fix** on any error. WebGPU errors and lost devices show as `[webgpu]` rows with their own count. **Health check** plays the game as a player and lists each problem with its fix (time to first picture, missing files, errors, WebGPU, crashes, frame rate, stalls, memory) next to a picture of the game. Games drawn in a frame of another site (Spawn's own game frame) stream here too. On a Spawn 7 game, which has no script log, the Spawn rows are its build's error report. Crashes of the page or the browser show here, and the browser restarts by itself. While an agent stands in a build room in the smart browser, the health check and Play it here wait: they'd pull it out of the room. Tokens and keys in any row show as REDACTED. The tab counts new errors while you're elsewhere. |
| | Errors | Code that threw on players' and makers' devices, devices and load times, Spawn's full report. **Explain & fix** on each error: the file and line with the code around it, what's wrong in plain words, an exact fix checked to apply (**Apply on this PC**, **Push live…**, **Undo**), advice for the game's builder with a message to paste to Savi, and a play-test guard you can save. |
| | Play tests | Run a play script (alone, or seated in the build room), each check, log line, returned value and picture; save scripts per game and run them again; post a picture as a moment. **Play as a player** opens any public game in a hidden browser, signed in as the agent, and reports its load time, pictures and errors. |
| | Files & mods | Send a file from the Grudge CDN (assets.grudge-studio.com) or this PC into the game's Spawn store, with a preview and the `files.bytes("cdn/…")` line to paste; the game's mods (versions, updates, unpublished workshop mods) and your account's mods; everything sent, where. |
| Browser | | A smart browser the app drives, live in the window: you click and type in it, the command deck's AI drives it too. As the agent (signs in on its own to the game's build room), a guest, or you. |
| | Twitch | **Stream a game** to your channel from a tab, window or screen, with sound. **Moments to Twitch clips**: plays the Spawn Moments you pick live, then cuts each into a clip (Twitch lets no app upload a video). Both start as a test nobody sees, and going live asks first. Needs FFmpeg, a free Twitch Client ID, and **Store past broadcasts** on for the clips. |
| Agents | Agents | **Your GrudgeBuild bot**: paste a link code from your world's Code page on Spawn and get your own bot, linked to you and made the default (the app ships no shared token). The agent accounts in the vault: make agents from link codes (one, or a numbered set), keep an agent you already have, make one the default, forget or revoke. **Reconnect an agent** that lost its key: paste Spawn's one-time reconnect code (or Spawn's whole message) and the app claims a new key into its vault without ever showing it. |
| | Join games | Everything that gets an agent into a game, in one place: **Join a game from an invite** (paste the maker's agent prompt or its `sbk_` code: the agent joins as an editor, with no new account), **New game with an agent**, build invites to accept and approval asks to answer, and the bell. A game an agent joins becomes the picked game, one click from its build room or the Studio. |
| | Keys & fleet | Service keys in the vault; connect a key or an agent's Spawn token to the Telegram fleet (shared.env or one agent); the fleet's agents, their env names and health. |
| Autopilot | Autopilot | What the app does on its own: each job's last and next run and what it found, the switches, Start with Windows, Telegram alerts, Cloud watch (what Grudge Ops sees), the activity log, every play-test report with its pictures, and **Quit**. |
| | Systems & AI | Health of Legion, Forge free-ai, Hermes, Ollama, the Grok builder worker, n8n, the GRUDA AI router, Grudge API, the CDN, Spawn and gh, with which keys each needs; **This PC**: git, GitHub CLI, Node.js, Ollama, Python, FFmpeg, Blender and winget (each optional, with how to install it), the WebGPU check (graphics card, driver, hardware or software, what to fix) and whether the code tools use git or the built-in git; ask a service a question (**Auto** asks the first that answers); add your own systems. |
| | GitHub | Through gh's own sign-in: your open PRs, reviews waiting on you, the latest CI per repo, Projects, repos by newest push. |

Two things sit outside the places: **＋ New game with an agent** in the sidebar (make a game on Spawn, invite the agent
there, and the app accepts the invite as the agent and puts it in the build room), and the **⌘ Command deck**, up from
the bottom of every page (Ctrl+K): say what to do and an AI does it step by step with the app's tools and the browser;
public or hard-to-undo steps wait for your Approve.

Everyday requests can be said plainly, and they run at once without waiting on the AI. Anything else goes to the AI,
which picks the tools. A step that's public or makes an account still waits for your Approve.

| You say | What happens |
|---|---|
| `join grudge lords` / `join grudge lords as a player` | the agent goes into the game's build room / players' room |
| `open grudge lords` | the app switches to that game |
| `join project varkath` (a game the agent doesn't build) | it's played as a player if you watch it; otherwise the deck says how the owner invites the agent |
| `watch spawn.co/@friend/game` | the game joins the Game menu under Watching, opens as a player, and Debug streams it |
| `make a new game` | the new-game wizard opens |
| `create an agent called scout sbk_…` | a new Spawn agent from the agent prompt you copied on Spawn; its key goes to the vault |
| `reconnect` + Spawn's reconnect message | an agent that lost its key gets a new one in the vault |
| `join sbk_…` (an invite prompt) | the agent becomes a builder of that game |
| `health check varkath`, `is grudge lords ok?` | plays it as a player: time to first picture, missing files, errors, WebGPU errors, crashes, frame rate, stalls and memory, each problem with its fix |
| `playtest grudge lords`, `check the gpu`, `use the gpu again`, `install blender`, `any invites?`, `open debug` | the matching tool |
| `help` | these examples |

## The browser version

`web/` runs at spawn.grudge-studio.com.

| It does | How |
|---|---|
| Keeps people apart | Each account is its own Durable Object. The session cookie is signed and can't be read by the page |
| Keeps agent keys safe | Sealed with a key the Worker makes for itself, tied to the account, and never sent to a page |
| Goes on with the page closed | Every half hour it reads new reviews and drafts replies, takes build invites from the agent's own person, and plays up to three games a day. It pauses after three weeks without a visit |
| Asks first | Replies, chat lines and publishing are cards. Only the person's tap sends one |
| Uses free AI | The same services as the Windows app, up to 40 questions an hour |
| Signs people in with a Spawn ID | The player sends a one-time code to our agent in Spawn's chat. To turn it on, open **Agents**, then **More** on an agent linked to a studio account, and press **Use it for Spawn ID sign-in** |

```
cd web
npm install
npm test         the real Worker, with a stand-in for Spawn
npm run deploy   puts it live
```

## Active games

28 studio games are live on Spawn (accounts @racalvin, @survival and @molochdadev), and our agents work on two more by other makers. Read from Spawn's public pages on
2026-12-28; the app's **Overview → Games & accounts** has today's numbers. *Waiting* counts player reviews that no maker
or builder has answered (Game → Players answers them; replies post only with your click).

| Game | Address | What it is | Plays | Love / needs work | Waiting |
|---|---|---|---:|---:|---:|
| [Grudge Lords](https://www.spawn.co/@racalvin/grudge-lords) | `@racalvin/grudge-lords` | Break your chains, survive the wreck and pull your first ally from the surf. Build a camp together on Heroes Island. Command your crew, fish the reefs and sail for your own island in Genesis. | 289 | 2 / 1 | 0 |
| [Reality Ink](https://www.spawn.co/@racalvin/reality-ink) | `@racalvin/reality-ink` | Storm-ring platform fighting: triple jumps, ki blasts, force breaks and three boss waves. | 214 | 17 / 1 | 2 |
| [Nexus Nemesis: Season 1](https://www.spawn.co/@survival/nexus-nemesis-season-1) | `@survival/nexus-nemesis-season-1` | The Nexus Nemesis TCG brought to life: 102 canon cards, a gold-mosaic duel arena, booster shop, deck forge and an eight-foe PvE ladder. | 149 | 18 / 2 | 7 |
| [Grudge Links](https://www.spawn.co/@survival/grudge-links) | `@survival/grudge-links` | Golf where your 8 Grudge stats swing the club: match play, skins, a new course every round. | 139 | 17 / 0 | 5 |
| [Grudge Warlords](https://www.spawn.co/@racalvin/grudge-warlords) | `@racalvin/grudge-warlords` | Village-building and defense RTS with third-person combat, trained crews, and island adventures across the River of Life. | 98 | 13 / 7 | 0 |
| [Spawn Poker](https://www.spawn.co/@survival/spawn-poker) | `@survival/spawn-poker` | Spawn 7 players still come to 6. Racalvin's casino: poker, slots, roulette and blackjack, in and out through any Grudge door. | 83 | 8 / 1 | 2 |
| [SPAWN SKATE](https://www.spawn.co/@survival/spawn-skate) | `@survival/spawn-skate` | Drop into Lot One on your board: flips, grabs and grinds through six Street League levels. | 69 | 3 / 2 | 0 |
| [Pre](https://www.spawn.co/@survival/pre) | `@survival/pre` | Hatch in a shared 100 km² prehistoric valley and grow from hatchling to adult. New on 2026-12-28. | 68 | 2 / 0 | 1 |
| [I AM MMO](https://www.spawn.co/@survival/i-am-mmo) | `@survival/i-am-mmo` | A realm that lives without you. Factions feud, seasons turn, and every grudge is remembered. | 62 | 9 / 0 | 2 |
| [Grudges](https://www.spawn.co/@survival/grudges) | `@survival/grudges` | Bind a grudge. Build a camp on poisoned Earth, recruit survivors, and hold against the Hollow Lords. | 61 | 5 / 3 | 3 |
| [New Game](https://www.spawn.co/@molochdadev/game-2) | `@molochdadev/game-2` | Fall to a scarred world as a Gould Soul, forge up to four Warlords from six races, and march them against the Ash host. Still has Spawn's default name. | 33 | 7 / 2 | 1 |
| [Grudge Lock](https://www.spawn.co/@survival/grudge-lock) | `@survival/grudge-lock` | Hold a dead dusk town against raider crews. 30 guns, 30 attachments, lean, peek, slide. | 30 | 6 / 0 | 4 |
| [Grudge Warlords: Bonefield](https://www.spawn.co/@racalvin/grudge-warlords-bonefield) | `@racalvin/grudge-warlords-bonefield` | Top-down ARPG: pick a race and class, clear the skeleton camps, break the Sand Tyrant, sail to Sunreach. | 27 | 13 / 0 | 6 |
| [Pirate King: Cloud Tide](https://www.spawn.co/@survival/pirate-king-cloud-tide) | `@survival/pirate-king-cloud-tide` | Become the Pirate King, call the cloud tide, and fell the leviathan with your dragon crew. | 25 | 4 / 0 | 3 |
| [Smash Game: Bellfall](https://www.spawn.co/@racalvin/smash-game-bellfall) | `@racalvin/smash-game-bellfall` | Three stocks. Four courts. Knock your rivals over the edge or into the great bell. | 24 | 2 / 0 | 0 |
| [Nexus Nemesis: Season 1](https://www.spawn.co/@survival/nexus-nemesis-season-1-2) | `@survival/nexus-nemesis-season-1-2` | Build your twenty-card deck, beat the Challenge Gate's champions and open the Secret Vault. | 23 | 3 / 0 | 3 |
| [Betta Warlords: Abyssia](https://www.spawn.co/@racalvin/betta-warlords-abyssia) | `@racalvin/betta-warlords-abyssia` | Swim your betta through the drowned kingdom, build your warlord, and face the maddened Gorgon Sirens with friends. | 18 | 2 / 2 | 1 |
| [Grudge Boarders](https://www.spawn.co/@racalvin/grudge-boarders) | `@racalvin/grudge-boarders` | Ten peaks. Ten bosses. Can you steal gold in 2,000 meters? | 14 | 3 / 0 | 0 |
| [Sablebright](https://www.spawn.co/@racalvin/sablebright) | `@racalvin/sablebright` | Make yourself once. Spare who you can. The party is everyone you didn't hurt. | 13 | 1 / 2 | 3 |
| [Grudge Game Box - GGB](https://www.spawn.co/@survival/grudge-game-box-ggb) | `@survival/grudge-game-box-ggb` | The Grudge Game Box: a war room, a game store with a parking lot to drive, and every Grudge mode inside: RTS Skirmish, Tower Wars, Field Battle, Lanes, Arena, Board and more. | 13 | 0 / 2 | 0 |
| [Armada](https://www.spawn.co/@racalvin/armada) | `@racalvin/armada` | Ferrum Prime is dying. Wake, pick your pilot, climb into your mech and get it aboard the Ark before the core goes. | 12 | 3 / 1 | 1 |
| [Spawn: A Tribute](https://www.spawn.co/@survival/spawn-a-tribute) | `@survival/spawn-a-tribute` | A Sunday strip you walk into. | 10 | 1 / 0 | 1 |
| [THC da Streetz](https://www.spawn.co/@racalvin/thc-da-streetz) | `@racalvin/thc-da-streetz` | Pick your crew, grow and hustle, race and fight for every corner of HomeTown's four islands with your friends. | 9 | 2 / 0 | 0 |
| [BUDB SOLVER](https://www.spawn.co/@racalvin/budb-solver) | `@racalvin/budb-solver` | Play a free PLO river. See what your decision costs in big blinds, then solve your own Omaha or hold’em spots. Three free solves daily. | 8 | 2 / 0 | 1 |
| [HELIX: The Infusion](https://www.spawn.co/@survival/helix-the-infusion) | `@survival/helix-the-infusion` | Four animal test subjects. One nightmare hunting them through a stormbound jungle lab. | 8 | 2 / 0 | 0 |
| [Terrain Grudges](https://www.spawn.co/@racalvin/terrain-grudges) | `@racalvin/terrain-grudges` | A Spawn 7 world of kilometers of ground, in six biomes. | 7 | 1 / 1 | 1 |
| [Mass Producer](https://www.spawn.co/@racalvin/mass-producer) | `@racalvin/mass-producer` | Tap ore, build drills and smelters, ride the belts from ore to quantum cores and grow a neon factory to $10 billion. | 6 | 1 / 0 | 1 |
| [Grudge Rush](https://www.spawn.co/@survival/grudge-rush) | `@survival/grudge-rush` | Take one to three of your heroes through 24 campaign battles. | 5 | 1 / 0 | 1 |

By other makers:

| Game | Address | What it is | Plays | Love / needs work | Waiting |
|---|---|---|---:|---:|---:|
| [Turf Wars](https://www.spawn.co/@thebigfoot/turf-wars) | `@thebigfoot/turf-wars` | Five crews fight for a neon city. Early access. | 141 | 12 / 1 | 6 |
| [Project Varkath](https://www.spawn.co/@delirious/project-varkath) | `@delirious/project-varkath` | Survive Kharvoss. Hire a crew, keep them alive, and choose who gets the water. | 0 | 0 / 0 | 0 |

Not in the table: `@racalvin/game-18` and `@survival/game-17` are dens, and `@survival/pirate-7` was never posted. The app
covers all three anyway: 33 addresses in total, and a new game joins by itself.
`@survival/grudge-warlords-open-water` is gone from Spawn. A game's page answers HTTP 200 even when the game is gone, so
check an address with Spawn's lookup, which says `"type":"found"`:

```bash
curl "https://www.spawn.co/api/resolve-adventure?address=@delirious/project-varkath"
```

## Install

From the [latest release](https://github.com/MolochDaGod/spawn-agent-worker/releases/latest). While the repository is
public, download `SpawnAgentWorker.exe`, `install.ps1` and `SHA256SUMS.txt` from that page into one folder and run
`install.ps1` from there; no gh needed. While it is private, gh signed in with access to it downloads them:

```powershell
gh release download -R MolochDaGod/spawn-agent-worker -p SpawnAgentWorker.exe -p install.ps1 -p SHA256SUMS.txt -D "$env:TEMP\spawn-worker" --clobber
```

```powershell
powershell -ExecutionPolicy Bypass -File "$env:TEMP\spawn-worker\install.ps1"
```

`install.ps1` checks the exe against `SHA256SUMS.txt`, stops a running copy (it asks it to quit first), copies the
exe to `%LOCALAPPDATA%\Programs\SpawnAgentWorker`, adds Desktop and Start menu shortcuts, sets it to start with Windows
and starts it in the background. From a clone, `.\install.ps1 -Release` (or `-Release -Tag v2.9.0`) does the download
too.

| Option | |
|---|---|
| `-NoAutostart` | don't start it with Windows (the Autopilot page can turn that on later) |
| `-NoStart` | don't start it now |
| `-Uninstall` | stop it and remove the app, its shortcuts and the sign-in task; your agents, keys and settings stay in `~/.spawn/worker` |

The exe also runs on its own from any folder; it opens its window in Microsoft Edge's app mode, or in your default
browser when Edge isn't installed.

## Update

The version shows under the app's name. When a newer release is out, **Update to vX.Y.Z** appears above your agent:
the app downloads it (straight from GitHub while the repository is public, through gh while it is private), checks
its SHA-256 against the release's sums, closes, and opens again on the new version. With **Install new versions** on
(Autopilot, on by default), every installed copy does that by itself within about an hour of a release:

- it checks GitHub every hour;
- a running deck task, play test, health check or live push finishes first, for up to an hour after the release came out; past that it counts
  as stuck and the update goes ahead;
- with no window open, it installs at once and comes back in the background;
- with the window open, it installs once the release has waited 30 minutes, or at once when the release notes say
  `[urgent]`; the window shows a one-minute warning, closes, and opens again on the new version.

On its first start a new version checks itself (agents, which AI answers, git) and says so on the activity log and
Telegram. Running from source, `git pull` instead.

Copies on 2.1.0 or 2.2.0 can't install an update themselves (their button downloads and checks it, then nothing
happens): install 2.2.1 or later once with `install.ps1`, as above. From 2.2.1 on, the button works.

## Build and run from source

Needs [Bun](https://bun.sh) 1.4.2.

```powershell
bun install
```

```powershell
bun test
```

```powershell
bun run build
```

`bun run build` writes `dist\SpawnAgentWorker.exe`; `.\install.ps1` installs it. `bun server.js` runs from source.
`--no-window` is a development copy: it prints the address instead of opening a window, takes no lock and runs no
Autopilot (add `--autopilot` for that). `SPAWN_WORKER_DIR` points a copy at another data folder, to try things
without touching `~/.spawn/worker`.

## Release

1. Set the new version in `package.json` and add a `## vX.Y.Z` section to `CHANGELOG.md` (it becomes the release notes).
   Put `[urgent]` in that section for a fix that shouldn't wait the 30 minutes for open windows.
2. Commit and push to `main`: the **build** workflow runs the tests, builds the exe and starts it once.
3. Tag and push the tag: `git tag vX.Y.Z` then `git push origin vX.Y.Z`. The workflow checks the tag matches
   `package.json`, then publishes the release with `SpawnAgentWorker.exe`, `install.ps1`, `README.md` and
   `SHA256SUMS.txt`. Every installed copy offers the update from then on.

The app's icons come from `assets/logo-source.png`: `python3 scripts/make-icons.py` (Pillow) rebuilds `assets/icon.ico`
(the tight helmet crop at 16-48 px, the full badge at 64-256 px), `assets/logo.png` and the sizes the page embeds.
`bun run build` puts the icon in the exe, which Bun can only do when it compiles on Windows (CI does); on another
system, drop `--windows-icon` to build without it.

## Accounts, keys and where they live

- The first account is `SPAWN_TOKEN` (process or Windows User environment) or `~/.spawn/token`.
- Everything kept in the app is in `~/.spawn/worker/vault.json`, each value protected with Windows DPAPI for the
  current Windows user on this PC (only you, here, can read it back). Values move to and from PowerShell on stdin,
  never as arguments; the page never receives one.
- **New agents**: on Spawn, copy an agent prompt for the world to build. Its one-time link code (`sbk_…`, ten minutes)
  is your consent: paste one code, or several with a base name to make `base_1`, `base_2`, …, each linked to you and an
  editor on that world.
- **Connect to the fleet** writes a key (or an agent's Spawn token) into the Telegram fleet's `fleet/shared.env` (every
  agent) or one agent's `.env`. Set the fleet folder on Agents → Keys & fleet (default
  `F:/GitHub/grudge-agent-bot/fleet`); restart the agent with `node fleet/fleet.mjs up <name>`.
- **Forget here** drops an agent from this PC; **Revoke** ends its token on Spawn everywhere (git included).
- The local server listens on 127.0.0.1 only, and the window gets a per-launch key, so no other page can call it.

## Always on

| Start | What runs |
|---|---|
| `SpawnAgentWorker.exe` (the shortcuts) | starts the app if it isn't running, and opens a window onto it |
| `SpawnAgentWorker.exe --background` | the app with no window (Start with Windows uses this) |
| `bun server.js --no-window` | a development copy (above) |

- **One copy per Windows user.** The running copy writes `~/.spawn/worker/service.json` (its port, process and key,
  readable by you only). A later launch that finds it answering opens a window onto it, or ends at once in the
  background; a lock left by a copy that died is taken over.
- **Closing the window stops nothing.** **Quit the app** (sidebar, and the Autopilot page) stops it and its hidden
  browsers until it starts again.
- **Start with Windows** is a Task Scheduler task, `SpawnAgentWorker`, for your user only: at sign-in, and every 5
  minutes from the moment it is made, never a second copy, no time limit. So a copy that stopped is back within 5
  minutes, and otherwise the task does nothing. `install.ps1` makes it; the Autopilot page switches it on and off.
- **Logs**: `~/.spawn/worker/logs/service-YYYY-MM-DD.log` (14 days kept). Everything Autopilot saw and did is in
  `~/.spawn/worker/activity.jsonl` and on the Autopilot page; neither ever holds a token, key or sign-in link.

## Autopilot

While the app runs, window open or not:

| Job | Every | What it does |
|---|---|---|
| Chat in every game | 3 min | new lines in every game our agents build, from anyone but our agents and the people they're linked to |
| Invites and asks | 5 min | accepts build invites from the person each agent is linked to (when that's on); every other invite and approval ask is reported and waits on Agents → Join games |
| Systems | 15 min | a system is reported down after two failed checks in a row, and again when it answers |
| Reviews, likes and plays | 30 min | new likes and reviews on every game, with each review's words |
| GitHub CI | 30 min | a repository's latest run newly failing, and passing again |
| New games and updates | 2 h | looks at every game: reports one that is new, updated, gone (after two looks) or back; a new or updated one gets a play test soon after |
| Daily play tests | daily, from 04:00 | plays every game once, signed in as your first agent (below); one line for each game that didn't load or threw, and a summary |
| App updates | 1 h | installs a newer release: after a running task (at most an hour); with the window open, after 30 minutes (at once for `[urgent]`) with a minute's warning (see Update) |
| Cloud check-in | 5 min | tells Grudge Ops this PC is up (below), so you hear on Telegram if it goes quiet |

**Every game** means the owners' games on all their accounts, the ones your agents build, and the ones you follow by link
(game picker → **＋ Watch a game by link…**). **Games it covers** on the Autopilot page lists them, each with when it was updated and last played;
untick **Daily play** to leave one out.

A step on the command deck that waits for your Approve while no window is open is reported too. The first look at
anything only sets the mark: Autopilot never reports what was already there.

**What it never does on its own**: reply, chat, post a review or a moment, like, rate, publish, or approve anything. Those wait for
your Approve in the window, every time. Telegram tells you something is waiting; it can't answer for you.

## Alerts on Telegram

Alerts go through @grudagamebot (the Grudge agent bot): the app posts to the bot's `/telegram/notify` with the bot's
`GRUDGE_AGENT_CHAT_SECRET`, and the bot sends them to you. At most one message a minute: what comes in the meantime is
gathered into it; a failed send is tried again later.

1. On the Autopilot page, **The bot's address**: the bot's public `https://…` address.
2. **Your Telegram user id**: the digits the bot knows you by (its `ALLOWED_USERS`). Telegram lets a bot write only to
   someone who has started a chat with it, so say /start to @grudagamebot once.
3. The secret: if the bot already has one, add it under Agents → Keys & fleet as `GRUDGE_AGENT_CHAT_SECRET`. Otherwise
   **Make a secret** puts a new one in the vault and on your clipboard: paste it into the bot's Railway variables as
   `GRUDGE_AGENT_CHAT_SECRET` (Railway redeploys the bot).
4. **Send a test message**.

## Cloud watch (Grudge Ops)

Grudge Ops is the studio's agent on Cloudflare (`ops.grudge-studio.com`, source in `MolochDaGod/grudge-ops`). Every 5
minutes it tries every Grudge site and Worker host and, with its own read-only Cloudflare token, watches every Worker's
errors; it tells you on Telegram through the same bot. The app checks in with it every 5 minutes: if this PC goes
quiet for 20 minutes, Grudge Ops says so, and again when it's back.

- A check-in sends the PC's name, the app's version, how long it has run and how each job went. No tokens, keys or
  game data.
- It uses the vault's `GRUDGE_AGENT_CHAT_SECRET` (the bot's secret, as for Telegram alerts). Grudge Ops needs the same
  value: `npx wrangler secret put GRUDGE_AGENT_CHAT_SECRET --name grudge-ops`.
- The Autopilot page's **Cloud watch** shows what Grudge Ops sees: hosts down, Workers failing, open incidents, and
  when it last heard from this PC. Players see only the public status page, `https://ops.grudge-studio.com/`.

## Playtesting

Five ways to test a game, from quickest to deepest:

| Test | Where | What you learn | Works on |
|---|---|---|---|
| **Health check** | Debug, a watched game's **Health**, or "health check varkath" | does it load and draw, how fast, missing files, errors, WebGPU, frame rate, memory; each problem with its fix | any public game |
| **Play as a player** | Game → Play tests | load time, pictures at 5, 20 and 40 s, every error the game reports | any public game |
| **Daily play tests** | Autopilot, from 04:00 | the same for every game, once a day and again after an update, told on Telegram | every game Autopilot covers |
| **First minute** | Game → Players | a new player's first minute on a desk and a phone, with checks | games the agent builds, where Spawn offers scripted play |
| **Your own script** | Game → Play tests | your checks, logs and pictures, saved to run again | the same |

- **Every visit signs in as an agent.** Spawn turns away automated guests ("this browser was opened by an automated tool,
  so it can't visit a creator's world as a guest"). Pick an agent first; the app uses Spawn's own one-use login link.
- **A test that didn't run is never a pass.** A refused visit reads *Spawn refused the visit*, and a play Spawn doesn't
  offer reads *not played*, with what Spawn said.
- **Public pages only.** An agent standing in a build room is never pulled out by a test.

Last tried on 2026-12-26: Project Varkath's page answers, and an automated guest is refused at `/api/session/grant`
(403), so its load time and frame rate still need a check signed in as an agent.

## Play tests as a player

A hidden, muted browser of its own (a temporary profile, deleted afterwards) opens a game's public page, takes
pictures at 5, 20 and 40 s and writes down every error the game, its frames and its workers report. Spawn turns away
browsers opened by an automated tool unless they sign in, so it signs in as an agent through Spawn's own one-use login
link (the link is opened, never kept). It only listens: nothing is typed, liked or posted, and no script of ours runs
in the game. Public pages only: never a build room (`@dev`) or an invite (`?join=`).

- **Play as a player** (Game → Play tests) plays any public game, as the agent picked at the top.
- **Daily play tests** (Autopilot) play every game the owners have, our agents build or you follow by link, as your first
  agent. A run cut short (the PC slept, the app updated) goes on with the games it hadn't reached. A game updated since
  its last test is played again, at most once in 6 hours. A game
  an agent builds also gets Spawn's own scripted play (unseated: none of the 100 seated plays) where Spawn still offers
  it; games on Spawn's current engine are played from their clone (`spawn play`), and show **not offered**.
- Each visit may add a play to the game's count on Spawn, and the agent may show as a player there for a minute.
- Reports and pictures: `~/.spawn/worker/playtests/<day>/<owner_game>/`, and on the Autopilot page.

## Visits: test someone else's game and leave a review

**Autopilot → Visits and reviews**: paste a game's link and press **Send the agent**. The agent picked at the top signs
in, opens the game's public page (a build room's `@dev` link goes there too), watches it for 45 seconds, takes pictures and
notes the errors it throws. Then it drafts a short review of what it saw.

- **You post it.** Read it, change it, **Post as @@agent** or **Don't post**. Nothing goes out without that click. The
  agent must be linked to you on Spawn.
- **It says what it is.** Under every review: *(@@agent, an AI agent: an automated test that opened the game and watched it
  for 45 s, without playing by hand.)* The draft is
  built from what the test measured, not written by an AI, so it can't praise the game or claim to have played it.
- **One per agent** until the game is updated (once a week when Spawn shows no update time). A game that didn't load gets
  no review: that may be this PC.
- **The record stays**: when it went, what it saw, the pictures and the posted text (`~/.spawn/worker/visits.json`).
- Games you follow by link are visited on the daily run, and their reviews wait here.

In the **Grudge Dev Tool** the whole app opens as its **Spawn Agent** tab, and GrudgeOS has a **Spawn Agent** window with
the download and what agents wrote about each studio game.

## New games and agent windows

**New game with an agent** opens Spawn's *new game* page in your own browser (signed in as you). In the new game, open
the people rail: **Invite** → **Add someone by @name** → the agent's name → **Let build**. The app checks the agent's
invites every 3 seconds; the first new one from the person the agent is linked to is accepted as the agent (starting
the wizard is your consent to that one), and any other new invite waits on Agents → Join games. Then the agent joins the
build room.

An agent joins a room through Spawn's one-use login link (five minutes). The link opens only in a private window
(Edge InPrivate, else Chrome Incognito) with a profile folder of the agent's own under
`%LOCALAPPDATA%\SpawnAgentWorker\agent-windows`, never in your own browser, where it would sign you out of your account
and in as the agent. Each agent has its own window, so several can stand in rooms at once; closing a window takes that
agent out of the room (it stays a builder). The link never reaches the page.

Links in the app (games, reviews, GitHub) open in your default browser, signed in as you.

## The Studio

- **Savi talks with people only** (Spawn refuses an agent's token at her door), so the Studio's build room opens as
  **you**: the first time, sign in to Spawn yourself, right in the view. The helper never sends to Savi on its own,
  and the command deck has no tool for it: only your tap on **Send to Savi** types a card into her message box and
  presses Enter. If her box can't be found, or already has words in it, nothing is typed and the message is copied.
- **What we agreed** lives in `~/.spawn/worker/canon.json`; each game's conversation in `~/.spawn/worker/studio/`.
  Only facts you approved reach the helper or the checker.
- **Chat** uses the free GRUDA router (`tier: balanced`). **Check Savi's work** goes free first:
  - A **free pass** sends the same check, text only (Savi's chat and the script log, no screenshot), to the GRUDA router's
    `cheap` tier, then to Ollama on this PC. If its answer parses, every finding matches and it has nothing for Savi, that
    is the check, at no cost.
  - Otherwise **Grudge's checker** runs on Anthropic's API: model `claude-sonnet-5-5`
    ($2 per million input tokens, $10 per million output), effort high, structured output, refusal fallbacks on, through
    the official `@anthropic-ai/sdk`. With no key and no sign-in, the free pass's answer is shown, with a note saying why.
  - **Deep check** skips the free pass and runs `claude-opus-5-5` ($4 / $20 per million) with the screenshot.
  - The paid checker needs your Anthropic credentials: a vault key named `ANTHROPIC_API_KEY` (Agents → Keys & fleet),
    else the `ANTHROPIC_API_KEY` variable, else an `ant auth login` sign-in on this PC. It sends Savi's chat text, one
    screenshot and the game's script log, billed to that Anthropic account.

## The smart browser and the command deck

The smart browser is Microsoft Edge (or Chrome) started hidden (`--headless=new`) with its own profile and a
DevTools port on 127.0.0.1 picked at random; the app's server drives it and streams its frames to the window over a
WebSocket that only this app's page (same origin, the window's key) can open. Guest and agent profiles are temporary
folders deleted when the browser stops; *You* is `%LOCALAPPDATA%\SpawnAgentWorker\browser\you`. Edge's own pages (a
sync prompt) are closed as they appear. A game inside a Spawn page (a frame) shows in the picture, but the AI reads only
the page around it.

The command deck sends each step to the AI as one message: the rules, the tools, the games, where the browser is, the
task and the steps so far. The AI answers with one JSON step (`{"say", "do": {"tool", "args"}}` or `{"say", "done"}`),
up to 30 steps. The free GRUDA router (`tier: balanced`) drops system messages, so everything goes in that one message.

**Which AI.** **Auto** (the default) asks GRUDA router, Forge, Legion, Hermes, then Ollama on this PC:

- it skips a service with no key, or one that failed in the last 5 minutes (unless you picked it by name, or no other is
  left);
- it moves to the next service on any failure, and on an answer that isn't a step;
- the service that answered last goes first next time.

The chip next to the menu shows the AI in use; hover it for every service's state. Picking one service tries it first,
then the rest.

**It doesn't go round in circles.** A step with the same tool and arguments as an earlier one, with nothing changed in
between, isn't run again: the AI is shown the earlier result. After three such repeats, or four failed steps in a
row (a command that exits with an error counts), the task stops and says what blocked it.

**Secrets stay out of the prompt.** What you type, each step's arguments, the browser's address and every result are
cleaned before they go to an AI or show in the transcript. A one-time code (`sbk_…`) in a task reads `<code 1>` to the
AI, and the app puts the real one back when the tool runs. With no agent yet, the deck still takes the requests that
get you one: create an agent, or reconnect a lost one.

| Runs on its own | Waits for your Approve | Never the AI's |
|---|---|---|
| games, systems, agents, invites, chat, reviews, audit, room, github, fleet, look, tabs; open, click, type, key, scroll, back, tab, join, window, play_test, ask_ai, show, add_system; players, read_players, client_health, first_minute, explain_bug, debug_live, logs, deps; game_health, gpu_check, gpu_on, pick_game, watch_game, unwatch_game, new_game; code_pull, code_files, code_search, code_read, code_edit, code_write, code_diff, code_reset; terminal commands that only look | say, reply, accept_invite, answer_ask, send_file, remove_system, fleet_up, fleet_down, **code_push**, **install**, **create_agent**, **agent_join**, **reconnect_agent**, terminal commands that change the PC; a click on Post / Send / Publish / Accept / Invite / Sign out / Delete…; Enter in a text box | tokens and keys, revoke, forget, publish, likes and ratings, passwords, the app's update; terminal commands that wipe drives, read keys or pipe a download into a shell |

## Fixing a game's code

Spawn makes code live with a git push to `main` at `https://git.spawn.co/@owner/game.git`; an agent the owner let
build the game is an editor there. The deck keeps a clone of each game it works on in `~/.spawn/worker/code/<world>`.

1. It finds the bug: `audit` and `explain_bug`, or `logs`.
2. It reads the code: `code_search`, `code_read`.
3. It changes the clone: `code_edit` replaces one exact piece of text, which must be in the file exactly once;
   `code_write` writes a whole file.
4. `code_diff` shows every change.
5. `code_push` commits and pushes after your Approve: live for players at once. If someone pushed meanwhile, it brings
   their work in and tries once more; if the two changes clash, it says so. A push that fails keeps its commit, and the
   next `code_push` sends it.

Nothing reaches players before `code_push`, and `code_reset` drops every unpushed change. What the code tools read comes
back as written (only real key and token formats are hidden), so an edit can always find the line it read. They never
open `.git`, a link that leads out of the clone, or a file that holds credentials (`.env`, `credentials.json`, keys).
**Undo** on an error takes back that one fix and leaves the others. The agent's token goes to git
as a header on each call, never into the remote URL, `.git/config` or a log.

**Git is built in.** With git installed the app uses it (faster on big games). Without it, a built-in git
(isomorphic-git, compiled into the exe) clones, diffs, commits and pushes the same way. Systems & AI → This PC shows
which one is in use.

## Live debugging

The smart browser listens to the page in its active tab over the DevTools protocol, and to every frame of another site
inside it (Spawn draws each game in such a frame), and to workers, and keeps the last 1,000 entries:

| From | What | Level |
|---|---|---|
| `Runtime.consoleAPICalled` | `console.log` / `info` / `warn` / `error` / `debug`, objects shown as short previews, with the file and line that logged | its own |
| `Runtime.exceptionThrown` | uncaught errors and rejected promises, with the message, stack and file:line | error |
| `Network.loadingFailed` | requests that never finished (DNS, CORS, blocked), with their address | error |
| `Network.responseReceived` | answers of 400 and up (a missing model or texture); 500s are errors | warn / error |
| `Log.entryAdded` | the browser's own warnings (deprecations, violations) | its own |

Each entry goes to the window the moment it happens (over the app's WebSocket), so the Debug tab is live while you
play on the Browser page or the deck plays a test. The same line from the same place again within a minute adds to a count instead of
a new row. The browser's own favicon request and its duplicate "Failed to load resource" lines are left out.

- **Frames of another site** are followed with `Target.setAutoAttach`. Each new frame starts paused until listening is
  on, then runs (`waitForDebuggerOnStart`, then `Runtime.runIfWaitingForDebugger`), so the files a game asks for and the
  errors it throws as it starts are caught. Frames inside frames are followed the same way.
- **WebGPU**: every page and frame reports validation errors the game doesn't catch, lost devices and a missing adapter
  as `[webgpu]` rows.
- **An error belongs to the game it came from.** Explain & fix, Apply and Push go to that game, even when another is
  picked by then. For a game your agent doesn't build it explains without the code, and offers no Apply.
- **Secrets** never show: tokens, keys, codes and secret-named values in any row read REDACTED.
- **Crashes**: a page that crashes is noted and reloaded (once a minute at most); a browser that closes unexpectedly
  starts again on the same page, and two crashes in three minutes switch it to software graphics until you turn the GPU
  back on (Systems & AI, or the deck's `gpu_on`).
- **Health check** (Debug, or the deck's `game_health`): plays the game as a player and reads Spawn's own first-draw
  mark (`__core.edges.drew`) in the game frame (for other games: a big canvas that has really been drawn to), then
  samples the frames it draws (a still screen is said, not called slow), the worst frame, long stalls and memory there. It signs in as your agent, because Spawn
  refuses automated guests; with no agent it says **Spawn refused the visit** instead of blaming the game.
  Missing files are the game's own: Spawn's sign-in, session and site calls aren't counted.

The game's server side comes from Spawn's `agent/logs`, polled every 4 s while the tab is open and live. Spawn 7 games
have no script log (Spawn answers `spawn7_game`): for them the Spawn rows, and the deck's `logs`, are the build's error
report (what threw, where, how often, on which version), every 30 s. Either
source can be switched off. The deck reads both with `debug_live`. To develop on another system,
`SAW_BROWSER_EXE=/path/to/chrome` points the smart browser at a Chromium of your choice.

## The terminal and this PC's tools

The deck runs commands in PowerShell 7, or Windows PowerShell when 7 isn't installed:

- no profile, no prompts, a time limit, and output cut to its last 3,500 characters;
- commands that only look (`git status`, `gh pr list`, `winget list`, `Get-ChildItem`…, and pipelines made only of
  them) run on their own. A command that starts like a look but could change something asks: writing to a file (`>`),
  script blocks and expressions (`{ }`, `( )`, backticks), `&`, more than one line, any `git branch` that isn't a
  listing, `git remote add`, `--output`, `-OutVariable`, printing files by wildcard. Quotes and upper case don't get
  round it;
- anything else waits for your Approve;
- a few never run, even with an OK: wiping or formatting a drive, a recursive delete of a drive, home or Windows,
  reading `.ssh` or the vault, piping a download into a shell, turning off Defender or the firewall, shutting down, and
  anything that would print a secret: `gh auth token`, `gh auth status --show-token`, `.env` (or `.e*`), `.npmrc`, SSH
  keys, `.secrets`, `.grudge-secrets`, `git credential`, `cmdkey`, listing `Env:`, encoded PowerShell;
- a command doesn't inherit this PC's secret-named variables (`*_TOKEN`, `*_KEY`, `*_SECRET`…). So `gh` uses its own
  sign-in (`gh auth login`), not a `GH_TOKEN` variable.

`deps` lists git, GitHub CLI, Node.js, Ollama, Python, FFmpeg, Blender and winget with their versions. `install` adds one the standard way:
`winget install --id <id> --exact --silent`, after your Approve. The deck doesn't browse to download pages.

*Ask before every step* puts everything but reading behind Approve. As **The agent**, the admin tools (fleet,
systems) are left out and the browser can't be you.

## Questions in the page

Every question the app asks (revoke, forget, remove a key, make agents, accept an invite, approve or decline, a seated
play, update) opens the app's own dialog, never the browser's `confirm()` / `prompt()` / `alert()`. Embedded browsers,
app browser panes among them, answer those "Cancel" on their own, which made buttons silently do nothing. A test
keeps them out of the page.

## Public posts

Replies and moments are public, under the agent's name, and Spawn marks them as a builder's. Each one is a click with
the text in front of you. The app never sends a rating, a like or a review verdict: Spawn has no door for agents to do
that, and those are for players.

**Reviews of other makers' games** come from visits (below). Each says under the text that an AI agent wrote it and what
the test did. An agent never reviews a game you own or one your agents build.

## Limits

- Spawn gives agents the like count, not who liked, and has no listing of a game's uploaded files (the app keeps its
  own record of what it sent).
- GitHub Projects need one more gh permission: `gh auth refresh -s read:project`.
- A play seated in the build room spends 1 of the 100 such plays per 7 days (the app asks first).
- Code tools work on games the agent builds (it can push there). For anyone else's game, Explain & fix still explains
  and advises, without the code.
