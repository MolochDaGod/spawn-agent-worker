// The command deck: say what you want; an AI works it out step by step with the app's own tools and the smart browser.
//   As you (admin) it has every tool; as an agent it acts only as that agent, without the studio's admin tools.
//   Reading runs on its own, and so do steps that change nothing outside this PC or only move the browser. Anything
//   public, anything another person sees, and anything hard to undo waits for your Approve, every time. Some things
//   are never the AI's: tokens, keys, revoking, publishing, rating games, typing passwords.
//   "/tool args" runs one tool directly, no AI; "/help" lists them.
import { understand } from "./intent.js";
import { redact, redactDeep } from "./redact.js";
import { notPlayed } from "./plays.js";
import { gameAddr } from "./http.js";
import { healthText } from "./health.js";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe } from "./browser.js";
import * as code from "./code.js";
import * as term from "./terminal.js";
import { DEPS, deps } from "./deps.js";

export const MAX_STEPS = 30;

// Words on a button or link that make pressing it public or hard to undo
export const RISKY = /\b(post|send|reply|publish|unpublish|delete|remove|like|love|needs work|follow|subscribe|buy|pay|purchase|checkout|order|accept|decline|invite|let build|make player|revoke|sign ?out|log ?out|submit|confirm|transfer|donate|report|block|kick|ban)\b/i;

const short = (s, n = 400) => { s = String(s ?? ""); return s.length > n ? s.slice(0, n) + "…" : s; };
const must = (r) => { if (r.status >= 300) throw new Error(r.body.error || r.body.message || `the app answered ${r.status}`); return r.body; };
const bare = (s) => String(s || "").trim().toLowerCase().replace(/^\/+/, "").replace(/@dev$/, "");

async function gameOf(ctx, g) {
  const me = await ctx.me();
  const k = bare(g), worlds = me.worlds || [];
  const w = k ? (worlds.find((x) => [x.address, x.name, String(x.address || "").split("/")[1]].some((y) => bare(y) === k))
    || worlds.find((x) => bare(x.address).includes(k) || bare(x.name).includes(k)))
    : worlds.find((x) => x.worldId === ctx.world) || worlds[0];
  if (!w) throw new Error(`${me.handle} doesn't build "${g || "a game"}". It builds: ${worlds.map((x) => x.address).join(", ") || "nothing yet"}`);
  return w;
}

function fleetRun(ctx, args, ms) {
  const file = join(ctx.fleetDir(), "fleet.mjs");
  if (!existsSync(file)) return Promise.resolve(`No fleet at ${ctx.fleetDir()} (set the folder on Agents → Keys & fleet).`);
  return new Promise((done) => {
    let out = "";
    const run = (cmd) => {
      const c = spawn(cmd, [file, ...args], { cwd: dirname(ctx.fleetDir()), windowsHide: true });
      const t = setTimeout(() => c.kill(), ms);
      c.stdout.on("data", (d) => (out += d)); c.stderr.on("data", (d) => (out += d));
      c.on("error", () => { clearTimeout(t); if (cmd === "node") run("bun"); else done("Neither node nor bun is on this PC to run the fleet."); });
      c.on("close", (code) => { clearTimeout(t); done(`${short(out.trim(), 1500) || "(no output)"}\n(exit ${code})`); });
    };
    run("node");
  });
}
const fleetName = (n) => { n = String(n || "").trim(); if (!/^[a-z0-9][a-z0-9-]{1,29}$/.test(n)) throw new Error("name a fleet agent (lowercase letters, digits, -)"); return n; };

// the game's clone on this PC (pulled once if there isn't one yet)
async function clone(ctx, g) {
  const w = await gameOf(ctx, g), d = code.dirFor(w.worldId);
  if (!existsSync(join(d, ".git"))) { const r = await code.pull(w, ctx.token(), ctx.handle()); if (!r.ok) throw new Error(r.out); }
  return d;
}

// risk: "read" runs on its own; "act" runs on its own unless step mode is on; "ask" always waits for Approve.
// who: "admin" tools are left out when the deck works as an agent.
export const TOOLS = [
  // ---- the studio, read ----
  { name: "games", risk: "read", args: "{}", help: "every game: address, plays, likes, reviews, which of our agents build it",
    run: async (a, ctx) => { const o = must(await ctx.app("GET", "/api/overview")); return o.games.map((g) => `${g.address || g.name} "${g.name}" · ${g.plays ?? 0} plays · ${g.likes ?? 0} likes · ${g.reviews ?? 0} reviews${g.builders.length ? " · built by " + g.builders.join(", ") : ""}`).join("\n") || "No games."; } },
  { name: "systems", risk: "read", args: "{}", help: "health of our AI services, Grudge services, Spawn and gh",
    run: async (a, ctx) => must(await ctx.app("GET", "/api/systems")).map((s) => `${s.ok ? "up" : "DOWN"} ${s.name}${s.ok ? "" : ` · ${s.why || s.detail}`}`).join("\n") },
  { name: "agents", risk: "read", args: "{}", help: "the agent accounts in this app",
    run: async (a, ctx) => must(await ctx.app("GET", "/api/profiles")).map((p) => `${p.handle}${p.isDefault ? " (default)" : ""} · ${p.games} games · ${p.source}`).join("\n") },
  { name: "invites", risk: "read", args: "{}", help: "build invites and approval asks waiting on the agent",
    run: async (a, ctx) => { const i = must(await ctx.app("GET", "/api/invites")), k = must(await ctx.app("GET", "/api/asks"));
      return [...(i.invites || []).map((x) => `invite ${x.id}: build ${x.appName} for @${x.inviter}`), ...(k.asks || []).map((x) => `ask ${x.id}: ${x.kind} · ${x.message}`)].join("\n") || "Nothing waiting."; } },
  { name: "chat", risk: "read", args: '{"game": "…", "room": "dev or main"}', help: "the latest lines in a game's build room (or players' room)", main: "game",
    run: async (a, ctx) => { const w = await gameOf(ctx, a.game); const q = new URLSearchParams({ world: w.address }); if (a.room === "main") q.set("room", "main");
      const b = must(await ctx.app("GET", "/api/chat?" + q)); return (b.lines || []).slice(-15).map((l) => `${l.name || l.handle}: ${l.text}`).join("\n") || "Nobody has said anything."; } },
  { name: "reviews", risk: "read", args: '{"game": "…"}', help: "a game's numbers and latest reviews (with ids to reply to)", main: "game",
    run: async (a, ctx) => { const w = await gameOf(ctx, a.game); const d = must(await ctx.app("GET", "/api/comments?appId=" + w.appId)).data || {}; const s = d.summary || {};
      return `${w.address}: ${s.playCount ?? 0} plays · ${s.likeCount ?? 0} likes · ${s.commentCount ?? 0} reviews · ${s.loves ?? 0} love · ${s.hates ?? 0} needs work\n`
        + (d.comments || []).slice(0, 8).map((c) => `review ${c.id} by @${c.author && c.author.username}${c.verdict === 1 ? " (love)" : c.verdict === -1 ? " (needs work)" : ""}: ${short(c.body, 200)}${(c.replies || []).length ? ` [${c.replies.length} replies]` : " [no reply yet]"}`).join("\n"); } },
  { name: "audit", risk: "read", args: '{"game": "…"}', help: "code that threw on players' and makers' devices", main: "game",
    run: async (a, ctx) => { const w = await gameOf(ctx, a.game); const p = must(await ctx.app("GET", "/api/here?worldId=" + w.worldId)).parsed;
      return p.errors.length ? p.errors.slice(0, 10).map((e) => `${e.where}: ${short(e.what, 160)} (${e.loads}; ${e.newest})`).join("\n") : p.errorsNote || "Nothing threw recently."; } },
  { name: "room", risk: "read", args: '{"game": "…"}', help: "a game's builders, agents, and who stands in which room now", main: "game",
    run: async (a, ctx) => { const w = await gameOf(ctx, a.game); const r = must(await ctx.app("GET", "/api/room?worldId=" + w.worldId)).parsed;
      return `${r.memberCount} builders, ${r.inNow ?? 0} in it now\nrooms: ${r.rooms.map((x) => `${x.room}: ${x.people.join(", ")}`).join("; ") || "empty"}\nbuilders: ${r.members.map((m) => `${m.handle} ${m.role}${m.keyUsed ? ` (key used ${m.keyUsed})` : ""}`).join(", ")}`; } },
  { name: "github", risk: "read", args: "{}", help: "open pull requests, reviews waiting, failing CI",
    run: async (a, ctx) => { const g = must(await ctx.app("GET", "/api/github"));
      return [`open PRs: ${g.prs.map((p) => `${p.repo}#${p.number} ${p.title}`).join("; ") || "none"}`, `to review: ${g.review.length}`, `failing CI: ${g.runs.filter((r) => r.conclusion === "failure").map((r) => `${r.repo} ${r.name} on ${r.branch}`).join("; ") || "none"}`].join("\n"); } },
  { name: "fleet", risk: "read", who: "admin", args: "{}", help: "the Telegram agent fleet: agents, models, health",
    run: async (a, ctx) => { const f = must(await ctx.app("GET", "/api/fleet")); return f.found ? (f.agents.map((x) => `${x.name} (${x.role}, ${x.provider} ${x.model || ""}, port ${x.port}): ${x.health}`).join("\n") || "No fleet agents.") : `No fleet folder at ${f.dir}.`; } },
  { name: "fleet_logs", risk: "read", who: "admin", args: '{"name": "…"}', help: "the last lines a fleet agent logged", main: "name", run: (a, ctx) => fleetRun(ctx, ["logs", fleetName(a.name)], 30000) },

  // ---- the studio, act ----
  { name: "play_test", risk: "act", args: '{"game": "…", "script": "await clock.wait(3); check(\\"started\\", true); await look(\\"start\\")", "seconds": 40}', help: "play the game with a script (not seated in the build room) and read every check",
    run: async (a, ctx) => { const w = await gameOf(ctx, a.game); if (!String(a.script || "").trim()) throw new Error("a play test needs a script");
      const b = must(await ctx.app("POST", "/api/play", { worldId: w.worldId, text: String(a.script), seconds: a.seconds || 40 })); const no = b.notPlayed ?? notPlayed(200, b); if (no) throw new Error(`the play didn't run: ${no}`); return short(b.text || b.error, 1500); } },
  { name: "ask_ai", risk: "act", args: '{"service": "auto|gruda|forge|legion|hermes|ollama", "question": "…"}', help: "ask one of our AI services a question (auto: the first that answers)", main: "question",
    run: async (a, ctx) => short(must(await ctx.app("POST", "/api/ask", { service: a.service || "auto", prompt: String(a.question || "") })).text, 1500) },
  { name: "show", risk: "read", args: '{"page": "studio|overview|games|browser|chat|rooms|reviews|audits|play|library|agents|invites|keys|autopilot|systems|github"}', help: "turn the person's app to a page", main: "page",
    run: async (a, ctx) => { ctx.ui({ show: String(a.page || "overview") }); return `showing ${a.page}`; } },
  { name: "add_system", risk: "act", who: "admin", args: '{"name": "…", "url": "https://…/health", "group": "Ours"}', help: "watch another service's health address on Systems & AI",
    run: async (a, ctx) => { must(await ctx.app("POST", "/api/systems/add", { name: a.name, url: a.url, group: a.group || "Ours" })); return `watching ${a.name}`; } },
  { name: "window", risk: "act", args: '{"game": "…", "room": "dev or play"}', help: "put the agent in a game's room in its own Edge window on the desktop", main: "game",
    run: async (a, ctx) => { const w = await gameOf(ctx, a.game); const r = must(await ctx.app("POST", "/api/agent/window", { worldId: w.worldId, room: a.room === "play" ? "play" : "dev" })); return `${r.handle} is joining ${r.game}'s ${r.room} in ${r.browser}`; } },

  // ---- the studio, ask first ----
  { name: "say", risk: "ask", args: '{"game": "…", "text": "…", "room": "dev or main"}', help: "say a line in a game's room as the agent (public)", main: "text",
    summary: (a) => `Say in the ${a.room === "main" ? "players'" : "build"} room of ${a.game || "this game"}, publicly as the agent:\n“${a.text}”`,
    run: async (a, ctx) => { const w = await gameOf(ctx, a.game); must(await ctx.app("POST", "/api/chat", { world: w.address, room: a.room === "main" ? "main" : undefined, text: String(a.text || "") })); return "said"; } },
  { name: "reply", risk: "ask", args: '{"game": "…", "review": "<review id>", "text": "…"}', help: "reply under a review, publicly as the agent",
    summary: (a) => `Reply publicly under review ${a.review} on ${a.game || "this game"}:\n“${a.text}”`,
    run: async (a, ctx) => { const w = await gameOf(ctx, a.game); must(await ctx.app("POST", "/api/comments?appId=" + w.appId, { body: String(a.text || ""), parentId: a.review })); return "replied"; } },
  { name: "accept_invite", risk: "ask", args: '{"id": "<invite id>"}', help: "accept a build invite as the agent", main: "id",
    summary: (a) => `Accept build invite ${a.id}: the agent becomes an editor of that game.`,
    run: async (a, ctx) => { must(await ctx.app("POST", "/api/invites/accept", { id: a.id })); return "accepted"; } },
  { name: "answer_ask", risk: "ask", args: '{"id": "<ask id>", "choice": "yes or no"}', help: "approve or decline an ask waiting on the agent",
    summary: (a) => `${a.choice === "yes" ? "Approve" : "Decline"} ask ${a.id} as the agent.`,
    run: async (a, ctx) => { must(await ctx.app("POST", "/api/asks/decide", { id: a.id, choice: a.choice === "yes" ? "yes" : "no" })); return "answered"; } },
  { name: "send_file", risk: "ask", args: '{"game": "…", "path": "models/…glb"}', help: "send a Grudge CDN file into a game's Spawn store", main: "path",
    summary: (a) => `Send assets.grudge-studio.com/${a.path} into ${a.game || "this game"}'s Spawn store.`,
    run: async (a, ctx) => { const w = await gameOf(ctx, a.game); const r = must(await ctx.app("POST", "/api/library/send", { worldId: w.worldId, path: a.path })); return `in the store as ${r.cdn}`; } },
  { name: "remove_system", risk: "ask", who: "admin", args: '{"id": "<system id>"}', help: "stop watching a system you added", main: "id",
    summary: (a) => `Stop watching system ${a.id} on Systems & AI.`,
    run: async (a, ctx) => { must(await ctx.app("POST", "/api/systems/remove", { id: a.id })); return "removed"; } },
  { name: "fleet_up", risk: "ask", who: "admin", args: '{"name": "…"}', help: "start a Telegram fleet agent (its bot goes online)", main: "name",
    summary: (a) => `Start fleet agent ${a.name}: node fleet/fleet.mjs up ${a.name} (Docker; its Telegram bot goes online).`, run: (a, ctx) => fleetRun(ctx, ["up", fleetName(a.name)], 600000) },
  { name: "fleet_down", risk: "ask", who: "admin", args: '{"name": "…"}', help: "stop a Telegram fleet agent", main: "name",
    summary: (a) => `Stop fleet agent ${a.name}: node fleet/fleet.mjs down ${a.name}.`, run: (a, ctx) => fleetRun(ctx, ["down", fleetName(a.name)], 120000) },

  // ---- the game's code: change it ourselves (git push to Spawn is how code goes live) ----
  { name: "logs", risk: "read", args: '{"game": "…"}', help: "the game's script log and errors from Spawn (what threw, where)", main: "game",
    run: async (a, ctx) => { const w = await gameOf(ctx, a.game);
      const r = await ctx.app("GET", "/api/code/logs?worldId=" + encodeURIComponent(w.worldId));
      // Spawn 7 games have no script-log door (Spawn answers "spawn7_game"): what threw comes from the build's own error report
      if (r.status >= 300 && /spawn7/i.test(String(r.body.error || r.body.message || r.body.code || ""))) {
        const p = must(await ctx.app("GET", "/api/here?worldId=" + w.worldId)).parsed;
        return "(a Spawn 7 game: no script log, so this is its error report)\n" + (p.errors.length ? p.errors.slice(0, 10).map((e) => `${e.where}: ${short(e.what, 200)} (${e.loads}; ${e.newest})`).join("\n") : p.errorsNote || "Nothing threw recently.");
      }
      return short(JSON.stringify(must(r), null, 1), 3500); } },
  // ---- the player side ----
  { name: "players", risk: "read", args: '{"game": "…"}', help: "how players are doing: plays, love/needs work, typical play time, reviews waiting for an answer, error loads, what to look at", main: "game",
    run: async (a, ctx) => { const w = await gameOf(ctx, a.game); const b = must(await ctx.app("GET", `/api/players/pulse?worldId=${w.worldId}&appId=${w.appId}`));
      return `${JSON.stringify(b.numbers)}\n${b.flags.map((f) => "! " + f.text).join("\n") || "nothing stands out"}\nwaiting for an answer:\n${b.waiting.slice(0, 12).map((c) => `[${c.id}] @${c.author && c.author.username}: ${String(c.body).slice(0, 160)}`).join("\n") || "none"}`; } },
  { name: "read_players", risk: "act", args: '{"game": "…"}', help: "group every review into themes with the change each asks for, and draft a reply to each unanswered one (reply posts them)", main: "game",
    run: async (a, ctx) => { const w = await gameOf(ctx, a.game); const r = must(await ctx.app("POST", "/api/players/read", { worldId: w.worldId, appId: w.appId, game: w.address }));
      return r.note || [`most valuable: ${(r.next || []).join(" | ")}`, ...(r.themes || []).map((t) => `${t.name} (${t.kind}, ${t.count}): ${t.say} → ${t.do}`), "drafted replies:", ...Object.entries(r.replies || {}).map(([id, t]) => `[${id}] ${t}`)].join("\n"); } },
  { name: "client_health", risk: "act", args: '{"game": "…"}', help: "how the game runs on players' devices (browsers, phones, load times) with a client-side fix for each problem", main: "game",
    run: async (a, ctx) => { const w = await gameOf(ctx, a.game); const r = must(await ctx.app("POST", "/api/players/client", { worldId: w.worldId, game: w.address }));
      return `${r.summary}\n${(r.findings || []).map((f) => `- ${f.issue} (${f.who}; ${f.evidence}) fix: ${f.fix} [${f.effort}]`).join("\n")}`; } },
  { name: "first_minute", risk: "act", args: '{"game": "…"}', help: "play a new player's first minute on a desk and a phone; checks, errors and pictures", main: "game",
    run: async (a, ctx) => { const w = await gameOf(ctx, a.game); const r = must(await ctx.app("POST", "/api/players/first-minute", { worldId: w.worldId }));
      if (r.runs.every((x) => x.notPlayed)) throw new Error(`the first minute didn't run: ${r.runs[0].notPlayed}`);
      return r.runs.map((x) => x.notPlayed ? `${x.name}: NOT PLAYED (${x.notPlayed})` : `${x.name}: ${(x.parsed.failed || []).length} failed, ${(x.parsed.threw || []).length} threw${(x.parsed.failed || []).length ? " — " + JSON.stringify(x.parsed.failed).slice(0, 300) : ""}`).join("\n"); } },
  { name: "gpu_check", risk: "read", args: '{"fresh": false}', help: "what WebGPU can do on this PC: the GPU, hardware or software, features and limits games use, and what to fix", main: "fresh",
    run: async (a, ctx) => { const g = must(await ctx.app("GET", "/api/gpu" + (a.fresh ? "?fresh=1" : "")));
      return [g.line, g.driver && `driver ${g.driver}`, g.browser, g.missing.length ? `features games may want that this GPU lacks: ${g.missing.join(", ")}` : "has the features games use", g.fix].filter(Boolean).join("\n"); } },
  { name: "gpu_on", risk: "act", args: "{}", help: "turn the graphics card back on for the smart browser after safe mode (it went to software after crashing); restarts a guest browser on it",
    run: async (a, ctx) => { const r = must(await ctx.app("POST", "/api/gpu/safe", { on: false })); return `GPU on again${r.restarted ? " (browser restarted)" : ""}. ${r.report ? r.report.line : ""}`; } },
  { name: "debug_live", risk: "read", args: '{"game": "…", "level": "error|warn|all"}', help: "the live debug stream: console, uncaught errors and failed requests of the page open in the smart browser, and the game's script log on Spawn", main: "level",
    run: async (a, ctx) => {
      const lv = a.level === "all" ? "" : a.level === "warn" ? "warn" : "error";
      const keep = (r) => !lv || r.level === "error" || (lv === "warn" && r.level === "warn");
      const page = must(await ctx.app("GET", "/api/debug/page?since=0"));
      let spawnRows = [], spawnSays = "nothing";
      // the browser may be on a game the agent doesn't build (a watched one): the picked game's log isn't that game's
      const onPage = gameAddr(String(page.url || "").split(/[?#]/)[0]).toLowerCase(), picked = ctx.world && ((await ctx.me()).worlds || []).find((x) => x.worldId === ctx.world);
      if (!a.game && picked && onPage && gameAddr(picked.address).toLowerCase() !== onPage) spawnSays = `not read: the browser is on ${onPage}, not the game picked in the app (${picked.address})`;
      else if (a.game || ctx.world) {
        try { const w = await gameOf(ctx, a.game), b = must(await ctx.app("GET", "/api/debug/spawn?worldId=" + w.worldId)); spawnRows = b.rows || []; if (b.error) spawnSays = `COULDN'T BE READ: ${b.error}`; }
        catch (e) { spawnSays = `COULDN'T BE READ: ${e.message}`; }
      }
      const line = (r) => `[${r.source}/${r.level}] ${r.text}${r.url ? `  (${String(r.url).split("?")[0].slice(-80)}${r.line ? ":" + r.line : ""})` : ""}${r.repeat > 1 ? `  x${r.repeat}` : ""}`;
      const p = page.rows.filter(keep).slice(-25).map(line), sp = spawnRows.filter(keep).slice(-25).map(line);
      return `page ${page.running ? `(${page.url})` : "(smart browser not running: open the game first)"}: ${page.counts.error} errors, ${page.counts.warn} warnings\n${p.join("\n") || "nothing"}\nSpawn script log:\n${sp.join("\n") || spawnSays}`;
    } },
  { name: "explain_bug", risk: "act", args: '{"game": "…", "n": 1}', help: "explain error n from audit with the game's code: the bug, an exact fix, advice for the builder, a play-test guard", main: "n",
    run: async (a, ctx) => { const w = await gameOf(ctx, a.game); const p = must(await ctx.app("GET", "/api/here?worldId=" + w.worldId)).parsed;
      const e = p.errors[Math.max(0, (+a.n || 1) - 1)]; if (!e) return p.errorsNote || "Nothing threw recently.";
      const b = must(await ctx.app("POST", "/api/bugs/explain", { worldId: w.worldId, game: w.address, error: e }));
      return [`${b.title}${b.path ? ` (${b.path}:${b.where && b.where.line})` : ""}`, `cause: ${b.cause}`,
        b.fix ? `fix${b.fixOk ? " (checked: applies)" : ` (doesn't apply: ${b.fixWhy})`}: in ${b.fix.path} replace\n${b.fix.find}\nwith\n${b.fix.replace}` : "no fix yet",
        `for the builder: ${b.builder}`, `guard play test:\n${b.guard}`, `worth adding: ${b.tool}`].join("\n"); } },
  { name: "code_pull", risk: "act", args: '{"game": "…"}', help: "clone the game's code to this PC, or bring the clone up to main (do this first)", main: "game",
    run: async (a, ctx) => { const w = await gameOf(ctx, a.game); const r = await code.pull(w, ctx.token(), ctx.handle()); if (!r.ok) throw new Error(r.out); return `${r.out}
${code.files(r.dir).slice(0, 120).join("\n")}`; } },
  { name: "code_files", risk: "read", args: '{"game": "…", "under": "scripts/"}', help: "list the game's files (after code_pull)", main: "under",
    run: async (a, ctx) => { const d = await clone(ctx, a.game); const f = code.files(d, a.under || ""); return f.length ? f.slice(0, 300).join("\n") + (f.length > 300 ? `\n… ${f.length - 300} more` : "") : "no files there"; } },
  { name: "code_search", risk: "read", args: '{"game": "…", "pattern": "having\\(", "under": ""}', help: "find lines in the game's code (regex, case-insensitive)", main: "pattern",
    run: async (a, ctx) => code.search(await clone(ctx, a.game), a.pattern, a.under || "") },
  { name: "code_read", risk: "read", args: '{"game": "…", "path": "scripts/chapter.js", "from": 200, "count": 60}', help: "read lines of a game file, numbered", main: "path",
    run: async (a, ctx) => code.read(await clone(ctx, a.game), a.path, a.from, a.count) },
  { name: "code_edit", risk: "act", args: '{"game": "…", "path": "scripts/offices.js", "find": "<exact text, enough lines to be unique>", "replace": "<new text>"}', help: "change one exact piece of a file on this PC (nothing is live until code_push)",
    run: async (a, ctx) => code.edit(await clone(ctx, a.game), a.path, a.find, a.replace) },
  { name: "code_write", risk: "act", args: '{"game": "…", "path": "scripts/new.js", "content": "…"}', help: "create a file, or replace a whole small file, on this PC",
    run: async (a, ctx) => code.write(await clone(ctx, a.game), a.path, a.content) },
  { name: "code_diff", risk: "read", args: '{"game": "…"}', help: "every change made on this PC since main (check it before code_push)", main: "game",
    run: async (a, ctx) => code.diff(await clone(ctx, a.game)) },
  { name: "code_reset", risk: "act", args: '{"game": "…"}', help: "drop every unpushed change and go back to main", main: "game",
    run: async (a, ctx) => code.reset(await clone(ctx, a.game)) },
  { name: "code_push", risk: "ask", args: '{"game": "…", "message": "fix having() in offices.js"}', help: "commit and push the changes to main: live for players at once", main: "message",
    summary: (a) => `Push the code changes to ${a.game || "this game"}'s main branch, live for players right away:\n“${a.message || "agent edit"}”\n(code_diff shows exactly what changes)`,
    run: async (a, ctx) => { const d = await clone(ctx, a.game); const r = await code.push(d, a.message, ctx.token(), ctx.handle()); if (!r.ok) throw new Error(r.out); return r.out; } },

  // ---- plain requests: games and agents ----
  { name: "pick_game", risk: "act", args: '{"game": "…"}', help: "switch the app's Game menu to a game (one the agent builds), or play a watched game as a player so Debug streams it", main: "game",
    run: async (a, ctx) => {
      try { const w = await gameOf(ctx, a.game); ctx.ui({ pick: w.worldId }); return `the app is on ${w.address}`; }
      catch (e) { const g = (must(await ctx.app("GET", "/api/watch")).games || []).find((x) => bare(x.address).includes(bare(a.game)) || bare(x.name).includes(bare(a.game)));
        if (!g) throw e; const r = must(await ctx.app("POST", "/api/watch/play", { address: g.address })); ctx.ui({ show: "debug" }); if (r.refused) throw new Error(r.note); return `playing ${g.address} as a player (${r.title}); its console streams on Debug`; } } },
  { name: "game_health", risk: "act", args: '{"game": "… (a game the agent builds, a watched one, or a link)"}', help: "health check as a player: how long until the game draws, missing files, errors, WebGPU errors, crashes, frame rate, stalls, memory; each problem with its fix", main: "game",
    run: async (a, ctx) => {
      let address = "";
      try { address = (await gameOf(ctx, a.game)).address; } catch {
        const g = (must(await ctx.app("GET", "/api/watch")).games || []).find((x) => bare(x.address).includes(bare(a.game)) || bare(x.name).includes(bare(a.game)));
        address = g ? g.address : a.game;
      }
      const r = must(await ctx.app("POST", "/api/health/run", { address }));
      ctx.ui({ show: "debug", health: { ...r, image: undefined } });
      return healthText(r);
    } },
  { name: "watch_game", risk: "act", args: '{"url": "https://www.spawn.co/@owner/game"}', help: "add any Spawn game by its link to the Game menu (Watching) and play it as a player so Debug streams its errors; for games the agent doesn't build", main: "url",
    run: async (a, ctx) => { const g = must(await ctx.app("POST", "/api/watch/add", { link: a.url, name: a.name })); ctx.ui({ watch: true });
      const r = must(await ctx.app("POST", "/api/watch/play", { address: g.address })); ctx.ui({ show: "debug" });
      if (r.refused) return `watching ${g.address} (in the Game menu under Watching), but it isn't playing: ${r.note}`;
      return `watching ${g.address} (in the Game menu under Watching); playing it: ${r.title}. Its console, errors and failed requests stream on Debug (debug_live). Spawn's script log is only for its builders.`; } },
  { name: "unwatch_game", risk: "act", args: '{"game": "@owner/game"}', help: "take a game off the Watching list", main: "game",
    run: async (a, ctx) => { const r = must(await ctx.app("POST", "/api/watch/remove", { address: a.game })); ctx.ui({ watch: true }); return r.removed ? `stopped watching ${a.game}` : `${a.game} wasn't on the list`; } },
  { name: "new_game", risk: "act", args: "{}", help: "open the new-game wizard: the person makes the game on Spawn and invites the agent, the app accepts and puts the agent in the build room",
    run: async (a, ctx) => { ctx.ui({ open: "newgame" }); const me = await ctx.me(); const owner = (me.linkedTo && (me.linkedTo.username || me.linkedTo.handle)) || me.linkedTo || "";
      return `The new-game wizard is open in the app. 1) Make the game on spawn.co${owner ? ` as @${String(owner).replace(/^@+/, "")}` : ""} (New game). 2) In its build room press the person-plus button and invite ${me.handle}. 3) The app accepts the invite by itself and puts ${me.handle} in the build room.`; } },
  { name: "create_agent", risk: "ask", who: "admin", args: '{"code": "sbk_…", "username": "scout", "name": "Scout"}', help: "make a new Spawn agent from the link code in an agent prompt copied on Spawn (profile → Agents → New agent); its key goes to the vault",
    summary: (a) => `Create the Spawn agent @@${a.username} from your link code (its key goes into this app's vault, never shown)`,
    run: async (a, ctx) => { const r = must(await ctx.app("POST", "/api/agents/create", { code: a.code, username: a.username, name: a.name })); ctx.ui({ agents: true }); return `${r.handle} is made and kept in the vault. Pick it in the Agent menu.`; } },
  { name: "agent_join", risk: "ask", args: '{"code": "sbk_…", "handle": "@@agent"}', help: "an agent this app keeps joins another game from an invite prompt's code (sbk_…): it becomes a builder there, no new account",
    summary: (a) => `${a.handle || "The agent"} joins the game from the invite code (it becomes a builder there)`,
    run: async (a, ctx) => { const r = must(await ctx.app("POST", "/api/agents/join", { handle: a.handle || ctx.handle(), code: a.code })); ctx.ui({ joined: { handle: r.handle, address: (r.world && r.world.address) || ((r.added || [])[0] || {}).address || "" } });
      return `${r.handle} joined${r.world && r.world.address ? ` ${r.world.address}${r.world.role ? ` as ${r.world.role}` : ""}` : ""}${r.added && r.added.length ? `; new in its games: ${r.added.map((x) => x.address).join(", ")}` : ""}.`; } },
  { name: "reconnect_agent", risk: "ask", who: "admin", args: '{"text": "<Spawn\'s reconnect message, or its sbk_… code>"}', help: "give an agent that lost its key a new one from Spawn's reconnect code; the key goes to the vault, the old keys stop working", main: "text",
    summary: () => "Claim a new key for the agent from Spawn's reconnect code (kept in the vault, never shown; its older keys stop working)",
    run: async (a, ctx) => { const r = must(await ctx.app("POST", "/api/vault/spawn/reconnect", { text: a.text })); ctx.ui({ agents: true });
      return (r.results || []).map((x) => x.ok ? `${x.handle} reconnected` : `${x.code}: ${x.error}`).join("\n") || "done"; } },

  // ---- this PC: a real terminal, and its tools ----
  { name: "deps", risk: "read", args: "{}", help: "which tools this PC has (git, gh, node, ollama, python, ffmpeg, blender, winget) and their versions",
    run: async () => (await deps(true)).map((d) => `${d.ok ? "have" : "MISSING"} ${d.name}${d.ok ? ` ${d.version}` : ` (for ${d.why}${d.winget ? `; install: ${d.id}` : ""})`}`).join("\n") + `\ncode tools use: ${code.gitKind()}` },
  { name: "install", risk: "ask", args: '{"tool": "git|gh|node|ollama|python|ffmpeg|blender"}', help: "install a tool on this PC with winget (the standard way)", main: "tool",
    summary: (a) => { const d = DEPS.find((x) => x.id === a.tool); return d && d.winget ? `Install ${d.name} on this PC:\n${term.wingetInstall(d.winget)}` : `Install ${a.tool}`; },
    run: async (a) => { const d = DEPS.find((x) => x.id === a.tool && x.winget); if (!d) throw new Error(`I can install: ${DEPS.filter((x) => x.winget).map((x) => x.id).join(", ")}`);
      const r = await term.run(term.wingetInstall(d.winget), { ms: 600000 }); return `${r.out}\n${(await deps(true)).find((x) => x.id === d.id).ok ? `${d.name} is installed.` : `${d.name} still isn't found: open a new window or sign out and in, so PATH updates.`}`; } },
  { name: "terminal", risk: "act", args: '{"command": "git status", "game": "<optional: run in that game\'s code folder>", "seconds": 120}', help: "run a command in PowerShell on this PC (commands that only look run at once; anything that changes the PC asks first)", main: "command",
    risk2: async (a) => { const k = term.classify(a.command); return k.risk === "ask" ? `Run in ${term.shell().name} on this PC:\n${a.command}` : null; },
    run: async (a, ctx) => {
      const k = term.classify(a.command);
      if (k.risk === "never") throw new Error(k.why);
      const cwd = a.game ? await clone(ctx, a.game) : undefined;
      const r = await term.run(a.command, { cwd, ms: Math.min(900, Math.max(5, +a.seconds || 120)) * 1000 });
      if (r.code !== 0) throw new Error(`the command failed\n${r.out}`); // counts toward the four failures in a row that stop a task
      return r.out;
    } },

  // ---- the smart browser ----
  { name: "browser", risk: "act", args: '{"as": "guest|agent|you"}', help: "start the smart browser, or switch who it is (agent: empty, signs in with join)", main: "as",
    run: async (a, ctx) => { const id = a.as === "you" ? "you" : a.as === "agent" ? `agent:${ctx.handle()}` : "guest"; if (ctx.mode === "agent" && id === "you") throw new Error("as an agent, the browser can't be you"); await ctx.browser.start(id); return `browser running as ${id}`; } },
  { name: "join", risk: "act", args: '{"game": "…", "room": "dev or play"}', help: "the smart browser signs in as the agent and opens the game's room (others see the agent there)", main: "game",
    run: async (a, ctx) => { const w = await gameOf(ctx, a.game); const r = must(await ctx.app("POST", "/api/browser/join", { worldId: w.worldId, room: a.room === "play" ? "play" : "dev" })); return `in ${r.title || w.address} as ${r.identity}`; } },
  { name: "open", risk: "act", args: '{"url": "https://…"}', help: "open a page in the smart browser", main: "url",
    run: async (a, ctx) => { if (!ctx.browser.status().running) await ctx.browser.start(ctx.mode === "agent" ? `agent:${ctx.handle()}` : "guest"); const s = await ctx.browser.open(a.url); return `${s.title} (${s.url})`; } },
  { name: "look", risk: "read", args: "{}", help: "read the browser's page: its title, the numbered things to press or fill, and its words",
    run: async (a, ctx) => describe(await ctx.browser.snapshot()) },
  { name: "click", risk: "act", args: '{"n": 3}', help: "press the thing numbered n in the latest look", main: "n",
    risk2: async (a, ctx) => { const e = ctx.browser.last && ctx.browser.last.els.find((x) => x.n === +a.n); return e && RISKY.test(e.label) ? `Press “${e.label}” in the browser as ${ctx.browser.status().identity}` : null; },
    run: async (a, ctx) => { await ctx.browser.clickN(a.n); const s = ctx.browser.status(); return `pressed ${a.n}; now at ${s.title} (${s.url})`; } },
  { name: "click_at", risk: "act", args: '{"x": 640, "y": 400}', help: "press a point of the 1280×800 page (for games and canvases)",
    run: async (a, ctx) => { const p = await ctx.browser.clickAt(a.x, a.y); return `pressed at ${p.x},${p.y}`; } },
  { name: "type", risk: "act", args: '{"n": 3, "text": "…"}', help: "type into the field numbered n (replaces what's there); never a password",
    run: async (a, ctx) => { await ctx.browser.typeN(a.n, a.text); return `typed into ${a.n}`; } },
  { name: "key", risk: "act", args: '{"name": "Enter|Escape|Tab|ArrowDown|PageDown|w|…"}', help: "press a key in the browser", main: "name",
    risk2: async (a, ctx) => { if (!/^(enter|return)$/i.test(String(a.name))) return null; const f = await ctx.browser.focus();
      return f && (f.tag === "textarea" || f.editable || (f.tag === "input" && f.type !== "search" && !/search/i.test(f.label))) ? `Press Enter in “${f.label || f.tag}” in the browser as ${ctx.browser.status().identity} (it may send what's typed there)` : null; },
    run: async (a, ctx) => { await ctx.browser.key(a.name); await ctx.browser.settle(3000); const s = ctx.browser.status(); return `pressed ${a.name}; at ${s.title}`; } },
  { name: "scroll", risk: "act", args: '{"dir": "down|up"}', help: "scroll the page", main: "dir",
    run: async (a, ctx) => { await ctx.browser.wheel(a.dir === "up" ? -600 : 600); return `scrolled ${a.dir === "up" ? "up" : "down"}`; } },
  { name: "back", risk: "act", args: "{}", help: "go back a page", run: async (a, ctx) => { const s = await ctx.browser.history(-1); return `at ${s.title} (${s.url})`; } },
  { name: "tabs", risk: "read", args: "{}", help: "the browser's tabs", run: async (a, ctx) => ctx.browser.status().tabs.map((t) => `${t.active ? "* " : ""}${t.id.slice(0, 8)} ${t.title} (${t.url})`).join("\n") || "No tabs." },
  { name: "tab", risk: "act", args: '{"id": "<first characters of a tab id>"}', help: "switch to a tab", main: "id",
    run: async (a, ctx) => { const t = ctx.browser.status().tabs.find((x) => x.id.startsWith(String(a.id || ""))); if (!t) throw new Error("no such tab"); await ctx.browser.select(t.id); return `on ${t.title}`; } },
];

const byName = new Map(TOOLS.map((t) => [t.name, t]));
export const toolsFor = (mode) => TOOLS.filter((t) => mode !== "agent" || t.who !== "admin");

// The first JSON object in a reply that looks like a step: {"say", "do": {"tool", "args"}} or {"say", "done": true}
export function parseReply(text) {
  const s = String(text || "").replace(/```(?:json)?/gi, "");
  for (let i = s.indexOf("{"); i >= 0; i = s.indexOf("{", i + 1)) {
    let depth = 0, str = false, esc = false;
    for (let j = i; j < s.length; j++) {
      const c = s[j];
      if (str) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') str = false; continue; }
      if (c === '"') str = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) {
        try {
          const o = JSON.parse(s.slice(i, j + 1));
          if (o && typeof o === "object" && ("say" in o || "do" in o || "done" in o || "tool" in o)) {
            let d = o.do || (o.tool ? { tool: o.tool, args: o.args } : null);
            if (typeof d === "string") d = { tool: d, args: {} };
            if (d && !d.args) { const { tool, ...rest } = d; d = { tool, args: rest }; }
            return { say: o.say ? String(o.say) : "", do: d && d.tool ? { tool: String(d.tool), args: d.args && typeof d.args === "object" ? d.args : {} } : null, done: !!o.done || !d };
          }
        } catch {}
        break;
      }
    }
  }
  return null;
}

// "/tool args": one tool, no AI. args is JSON, or else the tool's main argument.
export function parseSlash(text) {
  const m = String(text).trim().match(/^\/([a-z_]+)\s*([\s\S]*)$/i);
  if (!m) return null;
  const name = m[1].toLowerCase(), rest = m[2].trim();
  if (name === "help") return { help: true };
  const t = byName.get(name);
  if (!t) return { error: `no tool /${name}: /help lists them` };
  let args = {};
  if (rest.startsWith("{")) { try { args = JSON.parse(rest); } catch { return { error: "those arguments aren't JSON" }; } }
  else if (rest) args = { [t.main || "text"]: rest };
  return { tool: name, args };
}

// The prompt goes to an AI service: no secret in it. What the person typed, a step's arguments and the browser's address
// are cleaned like every result. A one-time code (sbk_…) the task needs is shown by a name, <code 1>, that runTask turns
// back into the code when the tool runs.
export function hideCodes() {
  const codes = [];
  const RE = /sbk_[A-Za-z0-9_-]{8,}/g;
  const deep = (v, f) => typeof v === "string" ? f(v) : Array.isArray(v) ? v.map((x) => deep(x, f)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x, f)])) : v;
  return {
    hide: (v) => deep(v, (s) => s.replace(RE, (c) => { let i = codes.indexOf(c); if (i < 0) i = codes.push(c) - 1; return `<code ${i + 1}>`; })),
    show: (v) => deep(v, (s) => s.replace(/<code (\d+)>/g, (m, n) => codes[n - 1] || m)),
  };
}
const byCode = (tool) => ({ named: !/^code_/.test(tool) }); // a game's own lines stay as written; real key formats hide always
export function buildPrompt({ task, steps, ctx, worlds, browser, codes = hideCodes() }) {
  task = redact(codes.hide(String(task)));
  steps = steps.map((s) => ({ ...s, args: redactDeep(codes.hide(s.args), byCode(s.tool)) }));
  browser = redactDeep(browser);
  const tools = toolsFor(ctx.mode).map((t) => `- ${t.name} ${t.args}: ${t.help}${t.risk === "ask" ? " (asks the person first)" : ""}`).join("\n");
  const done = steps.map((s, i) => `${i + 1}. ${s.tool} ${JSON.stringify(s.args)} → ${short(s.result, i === steps.length - 1 ? 3500 : 260)}`).join("\n");
  return `You are the operator inside Spawn Agent Worker, Grudge Studio's Windows app for its Spawn game-building agents. ${ctx.mode === "agent"
    ? `You act as the agent ${ctx.handle()} and only as it.` : `You work for the studio's admin, the person at this PC; Spawn calls go through the agent ${ctx.handle()}.`}
Reply with ONE JSON object and nothing else.
To act: {"say": "<one short line telling the person what you're doing>", "do": {"tool": "<tool>", "args": {…}}}
When the task is done, or you need the person: {"say": "<the whole answer: what you found, with the names, numbers and what's wrong>", "done": true}
Tools:
${tools}
Rules:
- One tool per reply. Read each result before the next step; don't repeat a step that worked.
- In the browser, look after open, click or key; click and type take the numbers from the latest look. To read, look;
  press things only when the task needs it. A game inside a page shows in the picture but not in look's words.
- Tools that ask the person wait for their OK. If they decline, don't try again: say so and finish.
- Never type passwords or keys. Never like, rate or review games. To review someone else's game, the person uses Autopilot → Visits and reviews.
- Name games by address (like @racalvin/grudge-lords) or name.
- Plain requests map to one tool: "join X" → join (a game the agent builds) or watch_game (any other game's link);
  "open X" → pick_game; "make a new game" → new_game; "create an agent called Y" + sbk_ code → create_agent;
  "reconnect" + sbk_ code → reconnect_agent; an invite prompt's sbk_ code → agent_join. A game the agent doesn't build
  can't be joined as a builder: its owner invites the agent; until then watch_game plays and debugs it.
- A one-time code in the task reads <code 1>: pass it on exactly like that, and the app fills in the real one.
- "Is X OK", "check X", "why is X slow/black": game_health first; it plays the game as a player and lists each problem
  with its fix. Then debug_live for details, explain_bug for an error, code_edit for a fix in a game the agent builds.
- A game that's black, blank, stutters or logs "[webgpu]" errors: gpu_check first (this PC's GPU and WebGPU), then
  debug_live; a "[webgpu]" row is the game's own GPU error (bad buffer, shader or texture), not the PC's.
- To see a bug happen: open the game in the browser (join, or open its page), play it, then debug_live shows what the
  page logged and threw and what its scripts logged on Spawn.
- DO the work, don't describe it. To fix a bug in a game ${ctx.handle()} builds: audit, explain_bug, then code_edit with
  its fix (or your own after code_read), code_diff, code_push. Otherwise: logs or audit to find it, code_pull,
  code_search / code_read the lines, code_edit them, code_diff, then code_push (it asks the person). Only when the agent
  can't push to the game (not one it builds) do you write to Savi or the room instead.
- Put players first: "players" shows who waits for an answer; read_players drafts replies (post each with reply, which
  asks the person); first_minute and client_health show what a new player and a phone player actually get.
- Read before you edit: copy "find" exactly from code_read (without the line numbers), with enough lines to be unique.
- On this PC use the terminal and install tools, never the browser, for commands and software: deps shows what's
  there, install adds git / gh / node / ollama with winget. Don't open download pages.
- Never repeat a step with the same arguments: the result is already above. If a step failed twice, change approach
  or finish and say what blocked you.
Games ${ctx.handle()} builds: ${worlds.map((w) => `${w.address}${w.worldId === ctx.world ? " (the one open in the app)" : ""}`).join(", ") || "none"}
Browser: ${browser.running ? `running as ${browser.identity}, at ${browser.title || "a blank page"} (${browser.url})` : "not running (open or join starts it)"}
Task: ${task}
${steps.length ? `Steps so far:\n${done}\n` : ""}Your next JSON:`;
}

// One task, start to end. ctx: { mode, handle(), world, app(), me(), browser, think(), approve(), ui(), fleetDir(), stepMode }
export async function runTask(text, ctx, emit0, signal) {
  // the window's transcript is cleaned like the prompt: words, arguments and cards (results come cleaned already)
  const codes = hideCodes();
  const emit = (e) => emit0(e.kind === "tool" ? { ...e, args: redactDeep(e.args, byCode(String(e.tool))) } : e.kind === "say" ? { ...e, text: redact(e.text) } : e);
  const runTool = async (name, args, say) => {
    if (signal.aborted) return "Stopped.";
    const t = byName.get(name);
    if (!t || !toolsFor(ctx.mode).includes(t)) { emit({ kind: "tool", tool: name, args, error: true }); return `No tool named ${name}${t ? " for an agent" : ""}.`; }
    let ask = t.risk === "ask" ? (t.summary ? t.summary(args) : `${name} ${JSON.stringify(args)}`) : null;
    if (!ask && t.risk2) ask = await t.risk2(args, ctx).catch(() => null);
    if (!ask && ctx.stepMode && t.risk !== "read") ask = `${name} ${JSON.stringify(args)}`;
    emit({ kind: "tool", tool: name, args, risk: ask ? "ask" : t.risk });
    if (ask) {
      const yes = await ctx.approve({ tool: name, args: redactDeep(args, byCode(name)), text: redact(ask, byCode(name)), why: redact(say || "") });
      if (signal.aborted) return "Stopped.";
      if (!yes) { emit({ kind: "result", tool: name, text: "You declined.", declined: true }); return "The person declined this step. Don't try it again."; }
    }
    try {
      // nothing a tool prints shows a secret, to the person or the AI; a game's code keeps its lines intact (real key formats still hide)
      const out = redact(await t.run(args, ctx), { named: !/^code_/.test(name) });
      emit({ kind: "result", tool: name, text: short(out, 1800), browser: ["open", "click", "click_at", "type", "key", "scroll", "back", "join", "browser", "tab"].includes(name) });
      return out;
    } catch (e) {
      const msg = redact(`Error: ${e.message || e}`);
      emit({ kind: "result", tool: name, text: msg, error: true });
      return msg;
    }
  };

  const slash = parseSlash(text);
  if (slash) {
    if (slash.help) { emit({ kind: "say", text: toolsFor(ctx.mode).map((t) => `/${t.name} ${t.args}  ${t.help}${t.risk === "ask" ? " (asks first)" : ""}`).join("\n") }); return emit({ kind: "done" }); }
    if (slash.error) { emit({ kind: "say", text: slash.error }); return emit({ kind: "done" }); }
    await runTool(slash.tool, slash.args, "");
    return emit({ kind: "done" });
  }

  // plain English for the everyday things: run the tool at once, or ask for what's missing; else the AI
  let worlds = [];
  try { worlds = (await ctx.me()).worlds || []; } catch {}
  if (!ctx.noIntent) {
    let watched = [];
    try { watched = (await ctx.app("GET", "/api/watch")).body.games || []; } catch {}
    if (signal.aborted) { emit({ kind: "say", text: "Stopped." }); return emit({ kind: "done" }); } // Stop pressed while the lists loaded
    const it = understand(text, { worlds, watched, handle: ctx.handle() });
    if (it && it.say) { emit({ kind: "say", text: it.say }); return emit({ kind: "done" }); }
    if (it && it.tool && toolsFor(ctx.mode).some((t) => t.name === it.tool)) {
      emit({ kind: "say", text: `On it: ${it.tool.replace(/_/g, " ")}${it.args && Object.keys(it.args).length ? " " + Object.values(it.args).filter((v) => typeof v === "string" && !/sbk_/.test(v) && v.length < 80).join(" ") : ""}` });
      const out = await runTool(it.tool, it.args, "");
      if (!/^Error: /.test(String(out))) emit({ kind: "say", text: short(out, 1500) });
      return emit({ kind: "done" });
    }
  }

  const steps = [];
  let repeats = 0, errorsInRow = 0;
  const sig = (d) => `${d.tool} ${JSON.stringify(d.args, Object.keys(d.args || {}).sort())}`;
  // the same step again after something changed (a click, an edit, another key) is fine: Enter in a second field, an edit
  // made again after a reset. The same step with nothing new in between isn't.
  const changes = (tool) => { const t = byName.get(tool); return !!t && t.risk !== "read"; };
  const repeated = (d) => { const s = sig(d); for (let k = steps.length - 1; k >= 0; k--) { if (sig(steps[k]) === s) return steps[k]; if (changes(steps[k].tool)) return null; } return null; };
  for (let i = 0; i < MAX_STEPS; i++) {
    if (signal.aborted) return emit({ kind: "say", text: "Stopped." }), emit({ kind: "done" });
    emit({ kind: "thinking", step: i + 1 });
    const prompt = buildPrompt({ task: text, steps, ctx, worlds, browser: ctx.browser.status(), codes });
    let reply;
    try { reply = await ctx.think(prompt); } catch (e) { emit({ kind: "say", text: `The AI didn't answer: ${e.message || e}`, error: true }); return emit({ kind: "done" }); }
    if (signal.aborted) return emit({ kind: "say", text: "Stopped." }), emit({ kind: "done" });
    const plan = parseReply(reply.text);
    if (!plan) { emit({ kind: "say", text: short(reply.text, 2000) || `${reply.model || "The AI"} sent nothing.` }); return emit({ kind: "done" }); }
    if (plan.say) emit({ kind: "say", text: plan.say, model: reply.model });
    if (plan.done || !plan.do) return emit({ kind: "done" });
    plan.do.args = codes.show(plan.do.args);
    const again = repeated(plan.do);
    if (again) {
      if (++repeats >= 3) { emit({ kind: "say", text: `I kept trying the same step (${plan.do.tool}), so I stopped. What I had: ${short(again.result, 600)}`, error: true }); return emit({ kind: "done" }); }
      emit({ kind: "result", tool: plan.do.tool, text: "Skipped: the same step already ran, with this result above.", error: true });
      steps.push({ tool: plan.do.tool, args: plan.do.args, result: `NOT RUN: you already ran exactly this (step ${steps.indexOf(again) + 1}) and got the result above. Use it: take a different step or finish.` });
      continue;
    }
    const out = await runTool(plan.do.tool, plan.do.args, plan.say);
    steps.push({ tool: plan.do.tool, args: plan.do.args, result: out });
    errorsInRow = /^Error: /.test(String(out)) ? errorsInRow + 1 : 0;
    if (errorsInRow >= 4) { emit({ kind: "say", text: `Four steps in a row failed; the last: ${short(out, 400)}. Tell me how to go on.`, error: true }); return emit({ kind: "done" }); }
  }
  emit({ kind: "say", text: `I stopped after ${MAX_STEPS} steps. Tell me how to go on.` });
  emit({ kind: "done" });
}
