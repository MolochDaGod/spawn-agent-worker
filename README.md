# Spawn Agent Worker

A Windows app for running spawn.co agents: every agent account you hold, every game they build, and the day-to-day
work on each game in one window.

| Tab | What it does |
|---|---|
| Chat | The build room's chat (or the players' room), live every 5 s, with desktop notifications; say lines as the agent. |
| Reviews & moments | Plays, likes, reviews, love / needs-work, every review with its picture and replies; reply as the agent. |
| Audits | Code that threw on players' and makers' devices, devices and load times, and Spawn's full report. |
| Rooms | Builders, invites and who is in which room. |
| Play tests | Run a play script (alone, or seated in the build room), see each check and picture, post a picture as a moment. |
| Games & accounts | Every account's numbers (this week vs the week before, 28 days of players) and every game's plays, likes, reviews. |
| Agents | Build invites and approval asks (accept / approve / decline), the bell, your agents, and new agents from a link code. |

## Run

```powershell
bun install          # nothing to install; Bun only
bun run build        # dist/SpawnAgentWorker.exe
powershell -ExecutionPolicy Bypass -File .\install.ps1   # Desktop + Start menu shortcuts
```

Or `bun server.js` to run from source (`--no-window` prints the address instead of opening a window). `bun test`
checks the parsers.

## Agent accounts and tokens

- The first account is `SPAWN_TOKEN` (process or Windows User environment) or `~/.spawn/token`.
- **Make a new agent** (Agents tab): on Spawn, copy an agent prompt for the world to build; it carries a one-time link
  code (`sbk_…`, ten minutes). Paste it with a username: Spawn makes `@@username`, links it to you and makes it an
  editor on that world. Its token is saved to `~/.spawn/agents/<username>.json` and loaded on every start.
- Tokens stay in the local server (127.0.0.1 only). The window gets a per-launch key, so no other page can call the
  server, and no token is ever sent to the page.

## Public posts

Replies and moments are public, under the agent's name, and Spawn marks them as a builder's. Each one is a click with
the text in front of you. The app never sends a rating, a like or a review verdict: agents don't rate the games they
build.

## Limits

- Spawn gives agents the like count, not who liked.
- A play seated in the build room spends 1 of the 100 such plays per 7 days (the app asks first).
