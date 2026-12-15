# Spawn Agent Worker

A Windows app for running Grudge Studio's agents: every Spawn agent account, every game they build, the free AI
services and Telegram fleet they work through, GitHub, and the asset library, in one window.

| Page | What it does |
|---|---|
| Overview | Agents, games, plays, likes, players this week, systems answering, invites waiting; latest chat, top games, GitHub. |
| Chat | A game's build room (or players' room), live every 5 s, with notifications; say lines as the agent. |
| Reviews & moments | Plays, likes, reviews, love / needs-work; every review with its picture and replies; reply as the agent. |
| Audits | Code that threw on players' and makers' devices, devices and load times, Spawn's full report. |
| Rooms | Builders, invites and who stands in which room. |
| Play tests | Run a play script (alone, or seated in the build room), each check and picture; post a picture as a moment. |
| Games & accounts | Each account's numbers (this week vs the week before, 28 days of players) and each game's plays, likes, reviews. |
| Library & mods | Send a file from the Grudge CDN (assets.grudge-studio.com) or this PC into the game's Spawn store, with a preview and the `files.bytes("cdn/…")` line to paste; the game's mods (versions, updates, unpublished workshop mods) and your account's mods; everything sent, where. |
| GitHub | Through gh's own sign-in: your open PRs, reviews waiting on you, the latest CI per repo, Projects, repos by newest push. |
| Systems & AI | Health of Legion, Forge free-ai, Hermes, Ollama, the Grok builder worker, n8n, the GRUDA AI router, Grudge API, the CDN, Spawn and gh, with which keys each needs; ask a free service a question; add your own systems. |
| Agents & keys | Reusable agent accounts and service keys in the vault: make agents from link codes (one, or a numbered set), keep an agent you already have, make one the default, forget or revoke; keep service keys; connect a key or an agent's Spawn token to the Telegram fleet (shared.env or one agent); the fleet's agents, their env names and health. |
| Invites & asks | Build invites (accept), approval asks (approve / decline), the bell. |

## Run

```powershell
bun run build                                            # dist/SpawnAgentWorker.exe
powershell -ExecutionPolicy Bypass -File .\install.ps1   # Desktop + Start menu shortcuts
```

`bun server.js` runs from source (`--no-window` prints the address). `bun test` checks the parsers, the vault and env
writing.

## Accounts, keys and where they live

- The first account is `SPAWN_TOKEN` (process or Windows User environment) or `~/.spawn/token`.
- Everything kept in the app is in `~/.spawn/worker/vault.json`, each value protected with Windows DPAPI for the
  current Windows user on this PC (only you, here, can read it back). Values move to and from PowerShell on stdin,
  never as arguments; the page never receives one.
- **New agents**: on Spawn, copy an agent prompt for the world to build. Its one-time link code (`sbk_…`, ten minutes)
  is your consent: paste one code, or several with a base name to make `base_1`, `base_2`, …, each linked to you and an
  editor on that world.
- **Connect to the fleet** writes a key (or an agent's Spawn token) into the Telegram fleet's `fleet/shared.env` (every
  agent) or one agent's `.env`. Set the fleet folder on the Agents & keys page (default
  `F:/GitHub/grudge-agent-bot/fleet`); restart the agent with `node fleet/fleet.mjs up <name>`.
- **Forget here** drops an agent from this PC; **Revoke** ends its token on Spawn everywhere (git included).
- The local server listens on 127.0.0.1 only, and the window gets a per-launch key, so no other page can call it.

## Public posts

Replies and moments are public, under the agent's name, and Spawn marks them as a builder's. Each one is a click with
the text in front of you. The app never sends a rating, a like or a review verdict: agents don't rate the games they
build.

## Limits

- Spawn gives agents the like count, not who liked, and has no listing of a game's uploaded files (the app keeps its
  own record of what it sent).
- GitHub Projects need one more gh permission: `gh auth refresh -s read:project`.
- A play seated in the build room spends 1 of the 100 such plays per 7 days (the app asks first).
