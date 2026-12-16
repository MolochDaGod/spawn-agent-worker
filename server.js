// Spawn Agent Worker 2: one Windows window for our agents and the systems they work through.
//   Spawn: every agent account, every game they build, chat, reviews and moments, audits, rooms, play tests, invites.
//   Agents & keys: reusable agent accounts and service keys in a DPAPI vault, new agents from link codes (one or many),
//     and connections that hand a key or an agent token to the Telegram fleet.
//   Systems: the free AI services, Grudge services and the fleet, their health, and asking them.
//   GitHub (through gh's own sign-in) and the Library (Grudge CDN to a world's Spawn store, uploads, mods).
// A local server on 127.0.0.1 holds every secret (none reaches the page) and opens its own Edge app window.
//   bun server.js [--no-window]      bun run build → dist/SpawnAgentWorker.exe      bun test
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import UI from "./ui.html" with { type: "text" };
import { botUsernames, defaultToken, findToken, linkedName, newInvites, parseHere, parseMods, parseRoom, spawnApi, verb } from "./lib/spawn.js";
import { openAgentWindow, openInBrowser } from "./lib/window.js";
import { SmartBrowser, sweepOrphans } from "./lib/browser.js";
import { runTask } from "./lib/console.js";
import { addKey, addSpawn, openVault, readSettings, readVault, removeKey, removeSpawn, setDefault, upsertEnv, writeSettings } from "./lib/vault.js";
import { ask, BUILTIN, check, fleet } from "./lib/systems.js";
import * as github from "./lib/github.js";
import * as library from "./lib/library.js";
import * as update from "./lib/update.js";
import { ownerGames } from "./lib/owners.js";
import { approvedFacts, canonFor, canonOp, checkPrompt, helperPrompt, makeCard, parseHelper, pushMessage, readConv, saviLook, saviSend, updateCard } from "./lib/studio.js";
import { checkWork, claudeTrouble, MODEL as CLAUDE_MODEL } from "./lib/claude.js";
import pkg from "./package.json" with { type: "json" };

export const VERSION = pkg.version;

export { parseHere, findToken, parseMods, parseRoom, newInvites, botUsernames };

if (import.meta.main) {
  const KEY = randomBytes(24).toString("hex"); // the window's key: a page elsewhere can't call this server
  const NO_WINDOW = process.argv.includes("--no-window");
  const profiles = new Map(); // handle -> { token, source, me }
  let keys = {};              // env name -> value (service keys from the vault)
  let keyRows = [];           // vault rows, no values

  async function addProfile(token, source) {
    const r = await spawnApi("/api/agent/v1/me", {}, token);
    if (r.status !== 200 || !r.body.handle) return null;
    const had = profiles.get(r.body.handle);
    profiles.set(r.body.handle, { token, source: had && had.source === "SPAWN_TOKEN" ? had.source : source, me: r.body });
    return r.body;
  }
  async function load() {
    profiles.clear();
    const d = defaultToken();
    if (d) await addProfile(d, "SPAWN_TOKEN");
    try {
      const v = openVault();
      for (const s of v.spawn) if (s.token) await addProfile(s.token, "vault");
      keys = Object.fromEntries(v.keys.map((k) => [k.entry.envName, k.value]));
      keyRows = v.keys.map((k) => k.entry);
    } catch (e) { console.error("vault:", e.message); }
    const legacy = join(homedir(), ".spawn", "agents"); // agents made by the first version of the app
    if (existsSync(legacy)) for (const f of readdirSync(legacy).filter((f) => f.endsWith(".json"))) {
      try { const j = JSON.parse(readFileSync(join(legacy, f), "utf8")); if (j.token) await addProfile(j.token, "~/.spawn/agents"); } catch {}
    }
  }
  await load();
  const defaultHandle = () => { const d = readVault().defaultAgent; return profiles.has(d) ? d : profiles.keys().next().value; };
  // a game's address, however it's written (a link, /@a/b, @a/b@dev): "@owner/slug", or "" if it isn't one
  const gameAddr = (s) => { const m = String(s || "").trim().replace(/^https?:\/\/(www\.)?spawn\.co/i, "").replace(/^\/+/, "").match(/^(@[\w.-]+\/[\w.-]+?)(@dev)?\/?$/); return m ? m[1] : ""; };
  const studioBusy = new Set(); // games whose helper is answering or checking right now

  // ---------- the smart browser and the command deck, streamed to the window over one WebSocket ----------
  const clients = new Set();
  const broadcast = (m) => { const s = JSON.stringify(m); for (const c of clients) { try { c.send(s); } catch {} } };
  const browser = new SmartBrowser({
    onFrame: (data, meta) => { for (const c of clients) if (c.data.watching) { try { c.send(JSON.stringify({ t: "frame", data, w: meta.deviceWidth, h: meta.deviceHeight })); } catch {} } },
    onState: (s) => broadcast({ t: "browser", s }),
    onPointer: (x, y) => broadcast({ t: "pointer", x, y }),
  });
  process.on("exit", () => { try { browser.child && browser.child.kill(); } catch {} });
  for (const sig of ["SIGINT", "SIGTERM", "SIGBREAK", "SIGHUP"]) process.on(sig, () => process.exit(0)); // so the exit hook runs
  sweepOrphans().then((ended) => { if (ended.length) console.log(`ended ${ended.length} hidden browser${ended.length === 1 ? "" : "s"} an earlier copy left running (pid ${ended.join(", ")})`); });
  const deckLog = []; // the last events, for a window that opens (or reloads) mid-task
  let task = null;    // the one task running: { id, abort, approvals }
  const deck = (ev) => { const e = { ...ev, task: task && task.id, at: Date.now() }; deckLog.push(e); if (deckLog.length > 300) deckLog.shift(); broadcast({ t: "console", ev: e }); };

  let lastPing = 0;
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  const isId = (s) => /^[0-9a-f-]{36}$/i.test(String(s || ""));
  const publicMe = (me) => ({
    handle: me.handle, name: me.name, avatarUrl: me.avatarUrl, linkedTo: me.linkedTo, budget: me.budget, userId: me.userId,
    worlds: (me.worlds || []).map((w) => ({ name: w.name, address: w.address, worldId: w.worldId, appId: w.appId, playUrl: w.playUrl })),
  });
  async function makeAgent({ code, username, name }) {
    code = String(code || "").trim(); username = String(username || "").trim().toLowerCase(); name = String(name || "").trim();
    if (!/^sbk_[A-Za-z0-9_-]+$/.test(code)) throw Object.assign(new Error("Paste the link code (sbk_…) from the agent prompt you copied on Spawn. It works once, for ten minutes."), { status: 400 });
    if (!/^[a-z0-9_]{1,30}$/.test(username)) throw Object.assign(new Error("The username is lowercase letters, digits and underscores, up to 30."), { status: 400 });
    // Spawn's documented field is `invite`; `code` is kept for older servers.
    const r = await spawnApi("/api/agent/v1/token", { method: "POST", body: JSON.stringify({ invite: code, code, username, ...(name ? { name } : {}) }) }, "");
    const token = findToken(r.body);
    if (r.status >= 300 || !token) throw Object.assign(new Error(r.body.verdict || r.body.error || r.body.message || `Spawn answered ${r.status} with no token`), { status: r.status >= 300 ? r.status : 502, code: r.body.error });
    const me = await addProfile(token, "vault");
    addSpawn(token, { handle: (me && me.handle) || `@@${username}`, name: (me && me.name) || name, source: "link code" });
    return (me && me.handle) || `@@${username}`;
  }
  const fleetEnvFile = (target) => {
    const dir = resolve(readSettings().fleetDir);
    if (target === "shared") return join(dir, "shared.env");
    if (!/^[a-z0-9][a-z0-9-]{1,29}$/.test(target || "") || !existsSync(join(dir, "agents", target, "agent.json"))) throw Object.assign(new Error(`no fleet agent ${target}`), { status: 400 });
    return join(dir, "agents", target, ".env");
  };
  // Whose games the Games page shows: the people set there, or else everyone the agents are linked to.
  const ownersList = () => {
    const set = readSettings().owners;
    if (Array.isArray(set) && set.length) return set;
    return [...new Set([...profiles.values()].map((x) => { const l = x.me.linkedTo; return String((l && (l.username || l.handle)) || (typeof l === "string" ? l : "")).replace(/^@+/, "").toLowerCase(); }).filter(Boolean))];
  };
  const systemsList = () => [...BUILTIN, ...(readSettings().systems || []).map((s) => ({ ...s, custom: true }))];

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: Number(process.env.PORT) || 0,
    idleTimeout: 255,
    maxRequestBodySize: 100 * 1024 * 1024,
    websocket: {
      maxPayloadLength: 16 * 1024 * 1024,
      open(ws) { clients.add(ws); ws.send(JSON.stringify({ t: "browser", s: browser.status() })); },
      async message(ws, raw) {
        let m; try { m = JSON.parse(String(raw)); } catch { return; }
        if (m.t === "watch" && !!m.on !== ws.data.watching) { ws.data.watching = !!m.on; await browser.watch(m.on ? 1 : -1).catch(() => {}); }
        if (m.t === "input") await browser.input(m).catch(() => {});
      },
      close(ws) { clients.delete(ws); if (ws.data.watching) browser.watch(-1).catch(() => {}); },
    },
    async fetch(req, srv) {
      const url = new URL(req.url);
      if (url.pathname === "/ws") {
        // a WebSocket can't carry the key as a header: it comes in the address, from this app's own page only
        if (url.searchParams.get("k") !== KEY || (req.headers.get("origin") || "") !== `http://127.0.0.1:${server.port}`) return new Response("this app's window only", { status: 403 });
        return srv.upgrade(req, { data: { watching: false } }) ? undefined : new Response("not a WebSocket", { status: 400 });
      }
      if (url.pathname === "/") return new Response(UI, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
      if (!url.pathname.startsWith("/api/")) return new Response("not found", { status: 404 });
      if (req.headers.get("x-worker-key") !== KEY) return json({ error: "this app's window only" }, 403);
      if (url.pathname === "/api/ping") { lastPing = Date.now(); return json({ ok: true }); }
      const q = url.searchParams;
      const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
      const p = profiles.get(req.headers.get("x-agent")) || profiles.get(defaultHandle());
      const T = p && p.token;
      const needAgent = () => { if (!T) throw Object.assign(new Error("No Spawn agent yet: make your GrudgeBuild bot under Agents & keys (paste a link code from Spawn)."), { status: 401 }); };
      const worldOf = (worldId) => { needAgent(); const w = (p.me.worlds || []).find((x) => x.worldId === worldId); if (!w) throw Object.assign(new Error(`${p.me.handle} doesn't build that game`), { status: 400 }); return w; };
      try {
        switch (url.pathname) {
          // ---------- accounts ----------
          case "/api/profiles": {
            const d = defaultHandle();
            return json([...profiles.values()].map((x) => ({ handle: x.me.handle, name: x.me.name, avatarUrl: x.me.avatarUrl, linkedTo: x.me.linkedTo, games: (x.me.worlds || []).length, source: x.source, isDefault: x.me.handle === d })));
          }
          case "/api/me": {
            needAgent();
            const r = await spawnApi("/api/agent/v1/me", {}, T);
            if (r.status !== 200) return json(r.body, r.status);
            p.me = r.body;
            return json(publicMe(r.body));
          }
          case "/api/overview": {
            const accounts = [], games = new Map();
            await Promise.all([...profiles.values()].map(async (x) => {
              const [n, g] = await Promise.all([spawnApi("/api/agent/v1/me/numbers", {}, x.token), spawnApi("/api/agent/v1/games", {}, x.token)]);
              const d = n.body && n.body.data;
              accounts.push({ handle: x.me.handle, name: x.me.name, avatarUrl: x.me.avatarUrl, linkedTo: x.me.linkedTo, userId: x.me.userId,
                numbers: d ? { asOf: d.asOf, week: d.week, playingNow: d.playingNow, playingGames: d.playingGames, playsAllTime: d.playsAllTime, days: ((d.board && d.board.days) || []).slice(-28) } : null,
                games: (g.body.games || []).map((y) => y.name) });
              for (const y of g.body.games || []) {
                const e = games.get(y.appId) || { appId: y.appId, worldId: y.variantId, name: y.name, playUrl: y.playUrl, builders: [], token: x.token };
                e.builders.push(x.me.handle); games.set(y.appId, e);
              }
            }));
            // every game the owners have (their public profile), joined with the ones our agents build
            const owners = ownersList(), ownerErrors = [], anyToken = ([...profiles.values()][0] || {}).token || "";
            for (const y of games.values()) { const m = /^\/@([^/]+)\/([^/?#]+)/.exec(y.playUrl || ""); if (m) { y.owner = m[1].toLowerCase(); y.address = `@${m[1]}/${m[2]}`; } }
            const owned = await Promise.all(owners.map((u) => ownerGames(u, { fresh: q.get("fresh") === "1" }).catch((e) => { ownerErrors.push(`@${u}: ${e.message}`); return []; })));
            for (const og of owned.flat()) {
              const e = games.get(og.appId);
              if (e) { e.owner = og.owner; e.address = e.address || og.address; if (og.name) e.name = og.name; e.onProfile = og.onProfile; e.worldId = e.worldId || og.worldId; }
              else games.set(og.appId, { appId: og.appId, worldId: og.worldId, name: og.name, playUrl: og.playUrl, address: og.address, owner: og.owner, onProfile: og.onProfile, builders: [], token: anyToken });
            }
            const list = await Promise.all([...games.values()].map(async (y) => {
              const c = await spawnApi(`/api/games/${y.appId}/comments`, {}, y.token || anyToken);
              const s = (c.body && c.body.data && c.body.data.summary) || {};
              return { appId: y.appId, worldId: y.worldId, name: y.name, playUrl: y.playUrl, address: y.address || null, owner: y.owner || null, onProfile: y.onProfile !== false, builders: y.builders, plays: s.playCount, likes: s.likeCount, reviews: s.commentCount, loves: s.loves, needsWork: s.hates };
            }));
            list.sort((a, b) => (b.plays || 0) - (a.plays || 0));
            accounts.sort((a, b) => a.handle.localeCompare(b.handle));
            return json({ accounts, games: list, owners, ownerErrors });
          }

          // ---------- a game ----------
          case "/api/chat": {
            needAgent();
            if (req.method === "POST") {
              const { world, room, text } = body;
              if (!world || !text || !String(text).trim()) return json({ error: "world and text are required" }, 400);
              const r = await spawnApi("/api/agent/v1/chat/room", { method: "POST", body: JSON.stringify(room ? { world, room, text } : { world, text }) }, T);
              return json(r.body, r.status);
            }
            const s = new URLSearchParams({ world: q.get("world") || "" });
            if (q.get("room")) s.set("room", q.get("room"));
            if (q.get("since")) s.set("since", q.get("since"));
            const r = await spawnApi(`/api/agent/v1/chat/room?${s}`, {}, T);
            return json(r.body, r.status);
          }
          case "/api/here": { needAgent(); const r = await verb(T, q.get("worldId"), "here", q.get("devices") ? ["--devices"] : []); return json({ ...r.body, parsed: parseHere(r.body.text) }, r.status); }
          case "/api/room": { needAgent(); const r = await verb(T, q.get("worldId"), "room"); return json({ ...r.body, parsed: parseRoom(r.body.text) }, r.status); }
          // the agent stands in a game's room: a one-use Spawn login link (five minutes), opened in the agent's own
          // private window; the link never reaches the page
          case "/api/agent/window": {
            if (req.method !== "POST") return json({ error: "POST" }, 405);
            const w = worldOf(body.worldId), addr = String(w.address || "").replace(/^\/+/, "");
            if (!/^@[\w.-]+\/[\w.-]+$/.test(addr)) return json({ error: `no address for ${w.name}` }, 400);
            const r = await spawnApi("/api/agent/v1/login-link", { method: "POST", body: JSON.stringify({ next: `/${addr}${body.room === "play" ? "" : "@dev"}` }) }, T);
            if (r.status >= 300 || !r.body.url) return json({ error: r.body.error || r.body.message || `Spawn answered ${r.status} with no login link` }, r.status >= 300 ? r.status : 502);
            return json({ ok: true, handle: p.me.handle, game: w.name, address: addr, room: body.room === "play" ? "players' room" : "build room", browser: openAgentWindow(p.me.handle, r.body.url) });
          }
          // a new game with an agent: the person makes the game and invites the agent on Spawn; the app watches the
          // agent's invites and accepts the new one from that person (starting the wizard is their consent to that one)
          case "/api/newgame/start": {
            needAgent();
            const r = await spawnApi("/api/invites", {}, T);
            if (r.status !== 200) return json(r.body, r.status);
            return json({ handle: p.me.handle, owner: linkedName(p.me.linkedTo), known: (r.body.invites || []).map((i) => i.id) });
          }
          case "/api/newgame/check": {
            needAgent();
            const owner = linkedName(p.me.linkedTo), known = Array.isArray(body.known) ? body.known.map(String) : [];
            const r = await spawnApi("/api/invites", {}, T);
            if (r.status !== 200) return json(r.body, r.status);
            const { mine, others } = newInvites(r.body.invites || [], known, owner);
            const row = (i) => ({ id: i.id, appId: i.appId, appName: i.appName, inviter: i.inviter });
            if (!mine) return json({ waiting: true, owner, others: others.map(row) });
            const a = await spawnApi(`/api/invites/${mine.id}/accept`, { method: "POST", body: "{}" }, T);
            if (a.status >= 300) return json({ error: a.body.error || a.body.message || `Spawn answered ${a.status} to the accept` }, a.status);
            const m = await spawnApi("/api/agent/v1/me", {}, T);
            if (m.status === 200) p.me = m.body;
            const w = (p.me.worlds || []).find((x) => x.appId === mine.appId) || {};
            return json({ accepted: true, ...row(mine), standing: a.body.standing, worldId: w.worldId || null, address: w.address || null, others: others.map(row) });
          }
          // ---------- the smart browser ----------
          case "/api/browser": return json(browser.status());
          case "/api/browser/start": {
            const as = body.as === "you" ? "you" : body.as === "agent" ? (needAgent(), `agent:${p.me.handle}`) : "guest";
            return json(await browser.start(as));
          }
          case "/api/browser/stop": await browser.stop(); return json(browser.status());
          case "/api/browser/open": return json(await browser.open(body.url));
          case "/api/browser/nav": return json(body.go === "back" ? await browser.history(-1) : body.go === "forward" ? await browser.history(1) : await browser.reload());
          case "/api/browser/tab": return json(body.id === "new" ? await browser.newTab(body.url) : body.close ? await browser.closeTab(body.close) : (await browser.select(body.id), browser.status()));
          case "/api/browser/join": {
            // the smart browser signs in as the agent (a one-use login link) and opens the game's room
            const w = worldOf(body.worldId), addr = String(w.address || "").replace(/^\/+/, "");
            if (!/^@[\w.-]+\/[\w.-]+$/.test(addr)) return json({ error: `no address for ${w.name}` }, 400);
            await browser.start(`agent:${p.me.handle}`);
            const r = await spawnApi("/api/agent/v1/login-link", { method: "POST", body: JSON.stringify({ next: `/${addr}${body.room === "play" ? "" : "@dev"}` }) }, T);
            if (r.status >= 300 || !r.body.url) return json({ error: r.body.error || r.body.message || `Spawn answered ${r.status} with no login link` }, r.status >= 300 ? r.status : 502);
            await browser.open(r.body.url);
            return json(browser.status());
          }

          // ---------- the command deck ----------
          case "/api/console": {
            if (req.method !== "POST") return json({ events: deckLog, running: !!task });
            const text = String(body.text || "").trim();
            if (!text) return json({ error: "say what to do" }, 400);
            if (task) return json({ error: "A task is running: stop it first." }, 409);
            needAgent();
            const handle = p.me.handle, mode = body.mode === "agent" ? "agent" : "admin";
            const brain = ["gruda", "forge", "legion", "hermes", "ollama"].includes(body.brain) ? body.brain : "gruda";
            const t = task = { id: randomBytes(5).toString("hex"), abort: new AbortController(), approvals: new Map() };
            let meCache = null;
            const ctx = {
              mode, world: body.world || null, stepMode: !!body.stepMode, browser,
              handle: () => handle,
              app: async (method, path, b) => {
                const r = await server.fetch(new Request(`http://127.0.0.1:${server.port}${path}`, { method, headers: { "x-worker-key": KEY, "x-agent": handle, "Content-Type": "application/json" }, body: method === "POST" ? JSON.stringify(b || {}) : undefined }));
                return { status: r.status, body: await r.json().catch(() => ({})) };
              },
              me: async () => meCache || (meCache = (await ctx.app("GET", "/api/me")).body),
              think: async (prompt) => {
                const r = await ask(brain, prompt, keys, { tier: "balanced", model: body.model });
                if (r.status >= 400) throw new Error(`${brain} answered ${r.status}: ${String(r.text).slice(0, 200)}`);
                return r;
              },
              approve: (card) => new Promise((resolve) => {
                const id = randomBytes(5).toString("hex");
                t.approvals.set(id, resolve);
                t.abort.signal.addEventListener("abort", () => resolve(false), { once: true });
                deck({ kind: "approve", id, ...card, as: card.tool === "click" || card.tool === "key" ? browser.status().identity : handle });
              }),
              ui: (x) => broadcast({ t: "ui", ...x }),
              fleetDir: () => resolve(readSettings().fleetDir),
            };
            deck({ kind: "start", text, mode, brain, as: handle });
            runTask(text, ctx, deck, t.abort.signal)
              .catch((e) => deck({ kind: "say", text: `Something broke: ${e.message || e}`, error: true }))
              .finally(() => { if (task === t) task = null; deck({ kind: "end" }); });
            return json({ ok: true, id: t.id });
          }
          case "/api/console/approve": {
            const r = task && task.approvals.get(String(body.id));
            if (!r) return json({ error: "nothing is waiting on that" }, 404);
            task.approvals.delete(String(body.id)); r(!!body.yes);
            deck({ kind: "answered", id: String(body.id), yes: !!body.yes });
            return json({ ok: true });
          }
          case "/api/console/stop": { if (task) { task.abort.abort(); deck({ kind: "say", text: "Stopping…" }); } return json({ ok: true }); }
          case "/api/console/clear": { if (!task) deckLog.length = 0; return json({ ok: true }); }

          case "/api/open": { if (req.method !== "POST") return json({ error: "POST" }, 405); return json({ ok: true, url: openInBrowser(body.url) }); }
          case "/api/play": {
            needAgent();
            const { worldId, text, room, seconds, glass } = body;
            if (!worldId || !text || !String(text).trim()) return json({ error: "worldId and the play's text are required" }, 400);
            const args = [];
            if (room) args.push("--room", "dev");
            if (seconds) args.push("--seconds", String(Math.min(Math.max(+seconds || 30, 5), 120)));
            if (glass) args.push("--glass", String(glass));
            const r = await verb(T, worldId, "play", args, String(text));
            return json(r.body, r.status);
          }
          case "/api/comments": {
            needAgent();
            const appId = q.get("appId");
            if (!isId(appId)) return json({ error: "appId is required" }, 400);
            if (req.method === "POST") {
              // a reply under a review, or a moment (a note with a picture); never a verdict: our agents don't rate our games
              const text = String(body.body || "").trim(), max = body.parentId ? 500 : 1000;
              if (!text) return json({ error: "write something first" }, 400);
              if (text.length > max) return json({ error: `at most ${max} characters` }, 400);
              const out = { body: text };
              if (body.parentId) { if (!isId(body.parentId)) return json({ error: "bad parentId" }, 400); out.parentId = body.parentId; }
              if (body.screenshotDataUrl) {
                if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(body.screenshotDataUrl)) return json({ error: "the picture must be a jpeg, png or webp data URL" }, 400);
                if (body.screenshotDataUrl.length > 4_000_000) return json({ error: "the picture is too large" }, 400);
                out.screenshotDataUrl = body.screenshotDataUrl;
              }
              const r = await spawnApi(`/api/games/${appId}/comments`, { method: "POST", body: JSON.stringify(out) }, T);
              return json(r.body, r.status);
            }
            const r = await spawnApi(`/api/games/${appId}/comments${q.get("cursor") ? "?cursor=" + encodeURIComponent(q.get("cursor")) : ""}`, {}, T);
            return json(r.body, r.status);
          }
          case "/api/invites": { needAgent(); const r = await spawnApi("/api/invites", {}, T); return json(r.body, r.status); }
          case "/api/invites/accept": { needAgent(); if (!isId(body.id)) return json({ error: "bad invite id" }, 400); const r = await spawnApi(`/api/invites/${body.id}/accept`, { method: "POST", body: "{}" }, T); return json(r.body, r.status); }
          case "/api/asks": { needAgent(); const r = await spawnApi("/api/notifications", {}, T); const rows = r.body.rows || []; return json({ asks: rows.filter((x) => x.decide && !x.decision), recent: rows.filter((x) => !x.decide).slice(0, 30) }, r.status); }
          case "/api/asks/decide": {
            needAgent();
            if (!isId(body.id) || !["yes", "no"].includes(body.choice)) return json({ error: "id and choice (yes or no) are required" }, 400);
            const r = await spawnApi(`/api/notifications/${body.id}/decide`, { method: "POST", body: JSON.stringify({ choice: body.choice }) }, T);
            return json(r.body, r.status);
          }

          // ---------- the studio: your helper on the left, your build room with Savi in the middle ----------
          // A game is named by its address (@owner/slug): yours may not be one our agent builds.
          case "/api/studio": {
            const w = gameAddr(q.get("world"));
            return json({ world: w, canon: canonFor(w), messages: readConv(w).messages, browser: browser.status(), busy: studioBusy.has(w),
              claude: { ready: !!(keys.ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY), model: CLAUDE_MODEL },
              helper: p ? { handle: p.me.handle, name: p.me.name || p.me.handle.replace(/^@+/, ""), avatarUrl: p.me.avatarUrl } : null });
          }
          case "/api/studio/open": {
            // Savi talks with people only, so the build room opens signed in as you (you sign in once, yourself)
            const w = gameAddr(body.world);
            if (!w) return json({ error: "Pick a game first." }, 400);
            await browser.start("you");
            await browser.open(`https://www.spawn.co/${w}@dev`);
            return json(browser.status());
          }
          case "/api/studio/say": {
            const w = gameAddr(body.world), text = String(body.text || "").trim();
            if (!text) return json({ error: "Say something first." }, 400);
            if (studioBusy.has(w)) return json({ error: "Your helper is still on the last one." }, 409);
            studioBusy.add(w);
            try {
              const history = readConv(w).messages;
              const you = pushMessage(w, { role: "you", text: text.slice(0, 2000) });
              const look = browser.identity === "you" ? await saviLook(browser) : { text: "" };
              const name = p ? (p.me.name || p.me.handle.replace(/^@+/, "")) : "Helper";
              const brain = ["gruda", "forge", "ollama"].includes(body.brain) ? body.brain : "gruda";
              const r = await ask(brain, helperPrompt({ name, game: w, facts: approvedFacts(w), savi: look.text, history, text }), keys, { tier: "balanced" });
              const ok = r.status >= 200 && r.status < 300 && r.text;
              const { say, cards } = ok ? parseHelper(r.text) : { say: `I couldn't think just now (${brain} answered ${r.status || "nothing"}). Try again in a moment.`, cards: [] };
              const msg = pushMessage(w, { role: "helper", text: say, cards, brain, ...(ok ? {} : { error: true }) });
              return json({ you, msg });
            } finally { studioBusy.delete(w); }
          }
          case "/api/studio/check": {
            const w = gameAddr(body.world);
            if (!w) return json({ error: "Pick a game first." }, 400);
            if (studioBusy.has(w)) return json({ error: "Your helper is still on the last one." }, 409);
            studioBusy.add(w);
            try {
              const look = browser.identity === "you" ? await saviLook(browser) : { text: "" };
              const shot = browser.session ? await browser.shot().catch(() => null) : null;
              if (!look.text && !shot) return json({ error: "Open your build room first, so I can see what Savi did." }, 400);
              const sent = readConv(w).messages.flatMap((m) => (m.cards || []).filter((c) => c.kind === "savi" && c.state === "sent").map((c) => c.text)).slice(-6);
              // the game's script log, when our agent builds this game (any standing reads it)
              let logs = "";
              const mine = p && (p.me.worlds || []).find((x) => gameAddr(x.address) === w);
              if (mine) { const r = await spawnApi(`/api/sdk/v1/${encodeURIComponent(mine.worldId)}/agent/logs`, {}, T).catch(() => null); if (r && r.status === 200) logs = JSON.stringify(r.body).slice(0, 4000); }
              let out;
              try { out = await checkWork({ key: keys.ANTHROPIC_API_KEY || "", prompt: checkPrompt({ game: w, facts: approvedFacts(w), savi: look.text, sent, logs }), screenshot: shot }); }
              catch (e) { return json({ error: claudeTrouble(e) }, 502); }
              const cards = [...out.toSavi.slice(0, 2).map((t) => makeCard("savi", t)), ...out.remember.slice(0, 2).map((t) => makeCard("remember", t))].filter((c) => c.text);
              const msg = pushMessage(w, { role: "check", text: out.summary, findings: out.findings.slice(0, 12), cards, model: out.model, usage: out.usage });
              return json({ msg });
            } finally { studioBusy.delete(w); }
          }
          // only your tap on a card sends to Savi: the command deck has no tool for this
          case "/api/studio/savi": {
            const w = gameAddr(body.world);
            let text = "";
            updateCard(w, String(body.cardId), (c) => { if (c.kind !== "savi") throw Object.assign(new Error("That card isn't a message for Savi."), { status: 400 }); text = String(body.text ?? c.text).trim().slice(0, 1500); });
            if (!text) return json({ error: "The message is empty." }, 400);
            const r = await saviSend(browser, text);
            if (r.ok) updateCard(w, String(body.cardId), (c) => { c.text = text; c.state = "sent"; c.sentAt = Date.now(); });
            // not sent is an answer, not a failure: the window shows why, and offers the copy
            return json({ ...r, text });
          }
          case "/api/studio/card": {
            const w = gameAddr(body.world), cid = String(body.cardId);
            if (body.action === "dismiss") return json(updateCard(w, cid, (c) => { c.state = "dismissed"; }));
            if (body.action === "keep") {
              let t = ""; updateCard(w, cid, (c) => { if (c.kind !== "remember") throw Object.assign(new Error("Only a suggested fact can be kept."), { status: 400 }); t = String(body.text ?? c.text); });
              const f = canonOp(w, { op: "add", text: t, by: "helper" });
              return json({ card: updateCard(w, cid, (c) => { c.state = "kept"; c.text = f.text; c.factId = f.id; }), canon: canonFor(w) });
            }
            return json({ error: "action is keep or dismiss" }, 400);
          }
          case "/api/canon": {
            const w = gameAddr(body.world || q.get("world"));
            if (req.method !== "POST") return json(canonFor(w));
            const fact = canonOp(w, { op: body.op, id: body.id, text: body.text, scope: body.scope === "studio" ? "studio" : "game" });
            return json({ fact, canon: canonFor(w) });
          }

          // ---------- agents & keys ----------
          case "/api/vault": {
            const v = readVault(), d = defaultHandle();
            return json({
              agents: [...profiles.values()].map((x) => ({ handle: x.me.handle, name: x.me.name, avatarUrl: x.me.avatarUrl, linkedTo: x.me.linkedTo, games: (x.me.worlds || []).map((w) => w.name), source: x.source, isDefault: x.me.handle === d,
                addedAt: (v.spawn.find((e) => e.handle === x.me.handle) || {}).addedAt })),
              broken: v.spawn.filter((e) => !profiles.has(e.handle)).map((e) => ({ handle: e.handle, addedAt: e.addedAt })),
              keys: keyRows.map((k) => ({ id: k.id, name: k.name, envName: k.envName, service: k.service, note: k.note, addedAt: k.addedAt })),
              protection: process.platform === "win32" ? "Windows DPAPI (this Windows user, this PC)" : "base64 (not protected off Windows)",
            });
          }
          case "/api/agents/create": return json({ handle: await makeAgent(body) });
          // A person's own GrudgeBuild bot: their link code, their account, linked to them, the app's default.
          // Nothing is shared between installs: the published app carries no agent token.
          case "/api/agents/bot": {
            const name = String(body.name || "").trim() || "GrudgeBuild";
            const tried = [];
            for (const username of botUsernames(body.username)) {
              tried.push(username);
              try {
                const handle = await makeAgent({ code: body.code, username, name });
                setDefault(handle);
                return json({ handle, name, tried });
              } catch (e) {
                const taken = e.status === 409 || /username_taken/.test(String(e.code || e.message));
                if (!taken || body.username) return json({ error: taken ? `@@${username} is taken. Pick another username.` : e.message, tried }, e.status || 500);
              }
            }
            return json({ error: `Those names are taken (${tried.map((u) => "@@" + u).join(", ")}). Type a username of your own.`, tried }, 409);
          }
          case "/api/agents/create-batch": {
            const codes = (Array.isArray(body.codes) ? body.codes : String(body.codes || "").split(/[\s,]+/)).map((c) => c.trim()).filter(Boolean);
            const base = String(body.base || "").trim().toLowerCase();
            if (!codes.length) return json({ error: "paste one link code (sbk_…) per agent" }, 400);
            if (!/^[a-z0-9_]{1,26}$/.test(base)) return json({ error: "the base name is lowercase letters, digits and _, up to 26" }, 400);
            const taken = new Set([...profiles.keys()].map((h) => h.replace(/^@@/, "")));
            const results = [];
            let n = 1;
            for (const code of codes) {
              while (taken.has(`${base}_${n}`)) n++;
              const username = `${base}_${n}`; taken.add(username);
              try { results.push({ code: code.slice(0, 8) + "…", ok: true, handle: await makeAgent({ code, username, name: body.name ? `${body.name} ${n}` : "" }) }); }
              catch (e) { results.push({ code: code.slice(0, 8) + "…", ok: false, error: e.message }); }
            }
            return json({ results });
          }
          case "/api/vault/spawn/add": {
            const token = String(body.token || "").trim();
            if (!/^sak_[A-Za-z0-9_-]{8,}$/.test(token)) return json({ error: "an agent token starts with sak_" }, 400);
            const me = await addProfile(token, "vault");
            if (!me) return json({ error: "Spawn doesn't accept that token" }, 401);
            addSpawn(token, { handle: me.handle, name: me.name, source: "pasted" });
            return json({ handle: me.handle });
          }
          case "/api/vault/spawn/default": { if (!profiles.has(body.handle)) return json({ error: "no such agent" }, 400); setDefault(body.handle); return json({ ok: true }); }
          case "/api/vault/spawn/remove": {
            const x = profiles.get(body.handle);
            if (x && x.source === "SPAWN_TOKEN") return json({ error: "That's your SPAWN_TOKEN account; it isn't kept in the vault." }, 400);
            removeSpawn(body.handle); profiles.delete(body.handle);
            return json({ ok: true });
          }
          case "/api/vault/spawn/revoke": {
            const x = profiles.get(body.handle);
            if (!x) return json({ error: "no such agent" }, 400);
            if (x.source === "SPAWN_TOKEN") return json({ error: "That's your SPAWN_TOKEN account; revoke it at spawn.co/settings/tokens so nothing else breaks unseen." }, 400);
            const r = await spawnApi("/api/agent/v1/token/revoke", { method: "POST", body: "{}" }, x.token);
            if (r.status >= 300) return json({ error: r.body.error || `Spawn answered ${r.status}` }, r.status);
            removeSpawn(body.handle); profiles.delete(body.handle);
            return json({ ok: true });
          }
          case "/api/vault/key/add": {
            const name = String(body.name || "").trim(), envName = String(body.envName || "").trim().toUpperCase(), value = String(body.value || "").trim();
            if (!name || !/^[A-Z_][A-Z0-9_]{1,63}$/.test(envName) || !value) return json({ error: "a name, an env name (CAPITALS_AND_DIGITS) and a value" }, 400);
            const e = addKey({ name, envName, service: body.service, value, note: body.note });
            keys[envName] = value; keyRows = keyRows.filter((k) => k.envName !== envName).concat(e);
            return json({ ok: true });
          }
          case "/api/vault/key/remove": {
            const k = keyRows.find((r) => r.id === body.id);
            removeKey(body.id); if (k) { delete keys[k.envName]; keyRows = keyRows.filter((r) => r.id !== body.id); }
            return json({ ok: true });
          }
          case "/api/vault/connect": {
            // hand a stored key, or an agent's Spawn token, to the fleet: shared.env (every agent) or one agent's .env
            const envName = String(body.envName || "").trim().toUpperCase();
            let value;
            if (body.source === "spawn") { const x = profiles.get(body.handle); if (!x) return json({ error: "no such agent" }, 400); value = x.token; }
            else { const k = keyRows.find((r) => r.id === body.id); if (!k) return json({ error: "no such key" }, 400); value = keys[k.envName]; }
            const file = fleetEnvFile(body.target);
            upsertEnv(file, envName, value);
            return json({ ok: true, file: body.target === "shared" ? "fleet/shared.env" : `fleet/agents/${body.target}/.env`, envName });
          }

          // ---------- systems ----------
          case "/api/systems": {
            const list = systemsList();
            const rows = await Promise.all(list.map(async (s) => ({ ...s, keyReady: s.keyEnv ? !!keys[s.keyEnv] : null, ...(await check(s, keys)) })));
            // gh's own config names the signed-in user without a network round trip (gh auth status takes seconds)
            rows.push({ id: "github", name: "GitHub (gh sign-in)", group: "Studio", local: true, ...(await new Promise((res) => {
              const t0 = Date.now(); let out = "";
              const c = spawn("gh", ["config", "get", "-h", "github.com", "user"], { windowsHide: true });
              c.stdout.on("data", (d) => (out += d));
              c.on("error", () => res({ ok: false, status: 0, ms: 0, detail: "gh isn't installed" }));
              c.on("close", (code) => res({ ok: code === 0 && !!out.trim(), status: 0, ms: Date.now() - t0, detail: out.trim() ? `signed in as ${out.trim()}` : "run gh auth login" }));
            })) });
            return json(rows);
          }
          case "/api/systems/add": {
            const name = String(body.name || "").trim(), u = String(body.url || "").trim();
            if (!name || !/^https?:\/\/[^\s]+$/.test(u)) return json({ error: "a name and an http(s) health address" }, 400);
            const s = readSettings(); s.systems = [...(s.systems || []), { id: "c" + Date.now().toString(36), name, url: u, group: String(body.group || "Ours").slice(0, 24) }]; writeSettings(s);
            return json({ ok: true });
          }
          case "/api/systems/remove": { const s = readSettings(); s.systems = (s.systems || []).filter((x) => x.id !== body.id); writeSettings(s); return json({ ok: true }); }
          case "/api/settings": {
            if (req.method === "POST") {
              const s = readSettings();
              if (body.fleetDir) s.fleetDir = String(body.fleetDir);
              if (body.owners !== undefined) {
                const names = (Array.isArray(body.owners) ? body.owners : String(body.owners).split(/[\s,]+/)).map((u) => String(u).trim().replace(/^@+/, "").toLowerCase()).filter(Boolean);
                const bad = names.find((u) => !/^[a-z0-9_-]{1,40}$/.test(u));
                if (bad) return json({ error: `not a Spawn username: ${bad}` }, 400);
                s.owners = [...new Set(names)].slice(0, 20);
              }
              writeSettings(s); return json(s);
            }
            return json(readSettings());
          }
          case "/api/fleet": return json(await fleet(resolve(readSettings().fleetDir)));
          case "/api/ask": {
            const prompt = String(body.prompt || "").trim();
            if (!prompt) return json({ error: "ask something" }, 400);
            const t0 = Date.now();
            const r = await ask(String(body.service), prompt.slice(0, 4000), keys, { role: body.role, model: body.model });
            return json({ ...r, ms: Date.now() - t0 });
          }

          // ---------- GitHub ----------
          case "/api/github": return json(await github.overview());

          // ---------- this app's own releases ----------
          case "/api/version": return json(await update.latest(VERSION));
          case "/api/update/install": {
            if (req.method !== "POST") return json({ error: "POST" }, 405);
            const r = await update.install(String(body.tag || ""));
            setTimeout(() => process.exit(0), 700); // the swap script waits for this process, then starts the new exe
            return json({ ok: true, ...r });
          }

          // ---------- library ----------
          case "/api/library/manifest": return json(await library.manifest());
          case "/api/library/head": return json(await library.head(q.get("path")));
          case "/api/library/preview": {
            const path = library.cdnPath(q.get("path"));
            const r = await fetch(`${library.CDN}/${path}`, { signal: AbortSignal.timeout(20000) });
            const type = r.headers.get("content-type") || "";
            if (!r.ok || !/^image\//.test(type)) return json({ error: "no picture there" }, 404);
            const buf = await r.arrayBuffer();
            if (buf.byteLength > 8 * 1024 * 1024) return json({ error: "too big to preview" }, 413);
            return new Response(buf, { headers: { "Content-Type": type, "Cache-Control": "no-store" } });
          }
          case "/api/library/send": { const w = worldOf(body.worldId); return json(await library.sendFromCdn(T, w, body.path)); }
          case "/api/library/upload": { const w = worldOf(body.worldId); return json(await library.uploadToWorld(T, w, String(body.filename || ""), body.base64)); }
          case "/api/library/history": return json(library.history());
          case "/api/library/mods": { const w = worldOf(q.get("worldId")); const r = await library.modList(T, w.address); return json({ ...r, parsed: parseMods(r.text) }); }
          default: return json({ error: "unknown" }, 404);
        }
      } catch (e) {
        return json({ error: String((e && e.message) || e) }, e && e.status ? e.status : 502);
      }
    },
  });

  const appUrl = `http://127.0.0.1:${server.port}/#k=${KEY}`;
  console.log(`Spawn Agent Worker ${VERSION} on http://127.0.0.1:${server.port}/  (${profiles.size} agent account${profiles.size === 1 ? "" : "s"}: ${[...profiles.keys()].join(", ") || "none"}; ${Object.keys(keys).length} service key${Object.keys(keys).length === 1 ? "" : "s"})`);
  if (NO_WINDOW) console.log(`open: ${appUrl}`);
  else {
    const edge = join(process.env.LOCALAPPDATA || homedir(), "SpawnAgentWorker", "edge-profile");
    const args = [`--app=${appUrl}`, `--user-data-dir=${edge}`, "--window-size=1320,880", "--no-first-run"];
    // Edge's app mode gives the app its own window; without Edge, the default browser opens the same page.
    const edgeExe = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean).map((d) => join(d, "Microsoft", "Edge", "Application", "msedge.exe")).find((f) => existsSync(f));
    if (process.platform === "win32" && edgeExe) spawn(edgeExe, args, { detached: true, stdio: "ignore", windowsHide: false }).unref();
    else if (process.platform === "win32") spawn("cmd", ["/c", "start", '""', appUrl], { detached: true, stdio: "ignore", windowsHide: true }).unref();
    else console.log(`open: ${appUrl}`);
    setInterval(() => { if (lastPing && Date.now() - lastPing > 40_000) process.exit(0); }, 5_000);
  }
}
