// Spawn Agent Worker: Grudge Studio's agents, their games, our systems and GitHub in one window, and an always-on
// service behind it that keeps watching (and does what the person has allowed) when the window is closed.
//   SpawnAgentWorker.exe               starts the service if it isn't running, and opens a window onto it
//   SpawnAgentWorker.exe --background  the service with no window (Start with Windows uses this)
//   bun server.js --no-window          a copy for development and CI: no lock, no Autopilot (unless --autopilot)
// The server listens on 127.0.0.1 only and holds every secret (none reaches the page); every call needs the window's
// key, so no web page can use it.      bun run build → dist/SpawnAgentWorker.exe      bun test
import { randomBytes } from "node:crypto";
import UI from "./ui.html" with { type: "text" };
import ICO from "./assets/icon.ico" with { type: "file" };
import ICON192 from "./assets/icon-192.png" with { type: "file" };
import LOGO from "./assets/logo.png" with { type: "file" };
// the app's icons: no key needed (a browser asks for a favicon without one), embedded in the exe
const ICONS = { "/favicon.ico": [ICO, "image/x-icon"], "/icon-192.png": [ICON192, "image/png"], "/logo.png": [LOGO, "image/png"] };
import { botUsernames, findToken, newInvites, parseHere, parseMods, parseRoom } from "./lib/spawn.js";
import { openAppWindow } from "./lib/window.js";
import { SmartBrowser, sweepOrphans } from "./lib/browser.js";
import { json } from "./lib/http.js";
import { defaultHandle, load, state } from "./lib/state.js";
import { activity, clearLock, ensureAutostart, findLive, startLog, writeLock } from "./lib/service.js";
import { line, makeNotifier, telegramSend } from "./lib/notify.js";
import { autopilotSettings, startAutopilot } from "./lib/watch.js";
import { killPlaying, playing } from "./lib/playtest.js";
import accounts from "./lib/routes/accounts.js";
import game from "./lib/routes/game.js";
import browserRoutes from "./lib/routes/browser.js";
import deck from "./lib/routes/deck.js";
import studio from "./lib/routes/studio.js";
import vaultRoutes from "./lib/routes/vault.js";
import systemsRoutes from "./lib/routes/systems.js";
import libraryRoutes from "./lib/routes/library.js";
import serviceRoutes from "./lib/routes/service.js";
import bugRoutes from "./lib/routes/bugs.js";
import playerRoutes from "./lib/routes/players.js";
import debugRoutes from "./lib/routes/debug.js";
import watchRoutes from "./lib/routes/watch.js";
import twitchRoutes from "./lib/routes/twitch.js";
import visitRoutes from "./lib/routes/visits.js";
import { kill as killBroadcast } from "./lib/broadcast.js";
import pkg from "./package.json" with { type: "json" };

export const VERSION = pkg.version;
export { parseHere, findToken, parseMods, parseRoom, newInvites, botUsernames };
export const ROUTE_MODULES = [accounts, game, browserRoutes, deck, studio, vaultRoutes, systemsRoutes, libraryRoutes, serviceRoutes, bugRoutes, playerRoutes, debugRoutes, watchRoutes, twitchRoutes, visitRoutes];

// every route of every module: path -> handler (a path in two modules is a mistake, caught at start)
export function makeRoutes(svc) {
  const all = new Map();
  for (const make of ROUTE_MODULES) for (const [path, h] of Object.entries(make(svc))) {
    if (all.has(path)) throw new Error(`two routes for ${path}`);
    all.set(path, h);
  }
  return all;
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const MODE = argv.includes("--no-window") ? "dev" : argv.includes("--background") ? "background" : "window";
  // One copy per Windows user. A later launch opens a window onto the running one (or, in the background, just ends).
  if (MODE !== "dev") {
    const live = await findLive();
    if (live) {
      if (MODE === "window") openAppWindow(live.url);
      else console.log(`Spawn Agent Worker is already running (pid ${live.pid}).`);
      process.exit(0);
    }
  }
  const AUTOPILOT = MODE !== "dev" || argv.includes("--autopilot");
  if (AUTOPILOT) startLog();
  const KEY = randomBytes(24).toString("hex"); // the window's key: a page elsewhere can't call this server
  const startedAt = new Date().toISOString();
  await load();

  // ---------- the smart browser and the command deck, streamed to the window over one WebSocket ----------
  const clients = new Set();
  const broadcast = (m) => { const s = JSON.stringify(m); for (const c of clients) { try { c.send(s); } catch {} } };
  const browser = new SmartBrowser({
    onFrame: (data, meta) => { for (const c of clients) if (c.data.watching) { try { c.send(JSON.stringify({ t: "frame", data, w: meta.deviceWidth, h: meta.deviceHeight })); } catch {} } },
    onState: (s) => broadcast({ t: "browser", s }),
    onPointer: (x, y) => broadcast({ t: "pointer", x, y }),
  });
  browser.onDebug = (row) => broadcast({ t: "debug", row });
  process.on("exit", () => {
    try { browser.child && browser.child.kill(); } catch {}
    killPlaying(); killBroadcast();
    if (MODE !== "dev") clearLock(process.pid);
  });
  for (const sig of ["SIGINT", "SIGTERM", "SIGBREAK", "SIGHUP"]) process.on(sig, () => process.exit(0)); // so the exit hook runs
  sweepOrphans().then((ended) => { if (ended.length) console.log(`ended ${ended.length} hidden browser${ended.length === 1 ? "" : "s"} an earlier copy left running (pid ${ended.join(", ")})`); });

  // ---------- alerts on Telegram ----------
  const tg = () => { const t = autopilotSettings().telegram; return { on: t.on, url: t.url, userId: t.userId, secret: state.keys.GRUDGE_AGENT_CHAT_SECRET || "" }; };
  const tgReady = () => { const t = tg(); return !!(t.on && t.url && t.userId && t.secret); };
  const notifier = makeNotifier({
    send: (text) => telegramSend({ ...tg(), text }),
    onDrop: (lines, e) => activity("alert-dropped", `${lines.length} alert lines not sent to Telegram: ${e.message}`),
  });

  let running = 0;  // plays, health checks and pushes under way
  let lastSeen = 0; // when a window last said it is open
  const svc = {
    browser, broadcast, clients, version: VERSION, mode: MODE, startedAt, autopilot: null,
    lastSeen: () => lastSeen,
    // the app is in use: a deck task or a play test runs, or a window was open in the last 10 minutes
    busy: () => svc.working() || Date.now() - lastSeen < 10 * 60_000,
    // something is running right now (a deck task or a play test): an update waits for it, window open or not
    working: () => !!(svc.deckBusy && svc.deckBusy()) || !!playing() || running > 0 || !!(svc.twitchBusy && svc.twitchBusy()),
    // a play, a health check or a live push started from the page counts as running until it settles
    track: async (work) => { running++; try { return await work(); } finally { running--; } },
    // after an update: a window again if one is open now, else the service alone
    relaunchArgs: () => (Date.now() - lastSeen < 30_000 ? [] : ["--background"]),
    selfFetch: async (method, path, b, handle) => {
      const r = await server.fetch(new Request(`http://127.0.0.1:${server.port}${path}`, { method, headers: { "x-worker-key": KEY, "x-agent": handle, "Content-Type": "application/json" }, body: method === "POST" ? JSON.stringify(b || {}) : undefined }));
      return { status: r.status, body: await r.json().catch(() => ({})) };
    },
    // something Autopilot saw or did: the window, the activity log, Telegram
    emit: (ev) => {
      const e = activity(ev.kind, `${ev.head} ${ev.text}`.trim(), { game: ev.game || undefined, auto: ev.auto || undefined });
      broadcast({ t: "event", ev: { ...e, head: ev.head, body: ev.text } });
      if (tgReady()) notifier.push(line(ev.head, ev.text));
    },
    flushAlerts: () => (tgReady() ? notifier.flush() : Promise.resolve()),
    notifyStatus: () => ({ ready: tgReady(), ...notifier.status() }),
    sendTest: () => telegramSend({ ...tg(), text: line("Spawn Agent Worker", "is set up to send alerts here: new chat, reviews, invites, systems going down, CI, play tests and steps waiting for your OK.") }),
    // a deck step waits for Approve while no window is open: say so where the person is (the Approve stays in the window)
    onApproval: (card) => { if (Date.now() - lastSeen > 30_000) svc.emit({ kind: "approve", head: "The command deck waits for your OK:", text: `${card.tool}, ${String(card.text || "").split("\n")[0].slice(0, 200)}. Open the app to answer.` }); },
    quit: (why) => { console.log(`stopping: ${why}`); process.exit(0); },
  };
  const ROUTES = makeRoutes(svc);

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: Number(process.env.PORT) || 0,
    idleTimeout: 255,
    maxRequestBodySize: 100 * 1024 * 1024,
    websocket: {
      maxPayloadLength: 16 * 1024 * 1024,
      open(ws) { if (ws.data.media) return; clients.add(ws); ws.send(JSON.stringify({ t: "browser", s: browser.status() })); },
      async message(ws, raw) {
        if (ws.data.media) { if (typeof raw !== "string" && !svc.onMedia(ws.data.media, raw)) ws.close(); return; } // the recording for Twitch
        let m; try { m = JSON.parse(String(raw)); } catch { return; }
        if (m.t === "watch" && !!m.on !== ws.data.watching) { ws.data.watching = !!m.on; await browser.watch(m.on ? 1 : -1).catch(() => {}); }
        if (m.t === "input") await browser.input(m).catch(() => {});
      },
      close(ws) { if (ws.data.media) return svc.onMediaClose(ws.data.media); clients.delete(ws); if (ws.data.watching) browser.watch(-1).catch(() => {}); },
    },
    async fetch(req, srv) {
      const url = new URL(req.url);
      if (url.pathname === "/ws") {
        // a WebSocket can't carry the key as a header: it comes in the address, from this app's own page only
        if (url.searchParams.get("k") !== KEY || (req.headers.get("origin") || "") !== `http://127.0.0.1:${server.port}`) return new Response("this app's window only", { status: 403 });
        return srv.upgrade(req, { data: { watching: false, media: url.searchParams.get("media") || "" } }) ? undefined : new Response("not a WebSocket", { status: 400 });
      }
      if (ICONS[url.pathname]) { const [f, type] = ICONS[url.pathname]; return new Response(Bun.file(f), { headers: { "Content-Type": type, "Cache-Control": "public, max-age=86400" } }); }
      if (url.pathname === "/") return new Response(UI, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
      if (!url.pathname.startsWith("/api/")) return new Response("not found", { status: 404 });
      if (req.headers.get("x-worker-key") !== KEY) return json({ error: "this app's window only" }, 403);
      // a window says it is open (a later launch's check that this copy answers says nothing)
      if (url.pathname === "/api/ping") { if (!url.searchParams.has("probe")) lastSeen = Date.now(); return json({ ok: true, version: VERSION }); }
      const h = ROUTES.get(url.pathname);
      if (!h) return json({ error: "unknown" }, 404);
      // an answer can take minutes (a check that tries one AI after another, a play): the idle limit doesn't cut it off
      try { srv && srv.timeout(req, 0); } catch {}
      const q = url.searchParams;
      const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
      const p = state.profiles.get(req.headers.get("x-agent")) || state.profiles.get(defaultHandle());
      const T = p && p.token;
      const needAgent = () => { if (!T) throw Object.assign(new Error("No Spawn agent yet: make your GrudgeBuild bot under Agents & keys (paste a link code from Spawn)."), { status: 401 }); };
      const worldOf = (worldId) => { needAgent(); const w = (p.me.worlds || []).find((x) => x.worldId === worldId); if (!w) throw Object.assign(new Error(`${p.me.handle} doesn't build that game`), { status: 400 }); return w; };
      try {
        return await h({ req, url, q, body, p, T, needAgent, worldOf });
      } catch (e) {
        return json({ error: String((e && e.message) || e) }, e && e.status ? e.status : 502);
      }
    },
  });

  if (MODE !== "dev") {
    writeLock({ pid: process.pid, port: server.port, key: KEY, version: VERSION, startedAt, mode: MODE, exe: process.execPath });
    // a sign-in task made by an older version is brought up to date (an update swaps the exe, not the task)
    ensureAutostart().then((r) => { if (r.changed) { activity("autostart", "Start with Windows brought up to date: it now restarts a stopped copy within 5 minutes, not only after the next sign-in"); console.log("Start with Windows: task brought up to date"); } else if (r.error) console.log(`Start with Windows: couldn't update the task: ${r.error}`); }).catch(() => {});
  }
  if (AUTOPILOT) svc.autopilot = startAutopilot(svc);
  const appUrl = `http://127.0.0.1:${server.port}/#k=${KEY}`;
  console.log(`Spawn Agent Worker ${VERSION} (${MODE}${AUTOPILOT ? ", Autopilot on" : ""}) on http://127.0.0.1:${server.port}/  (${state.profiles.size} agent account${state.profiles.size === 1 ? "" : "s"}: ${[...state.profiles.keys()].join(", ") || "none"}; ${Object.keys(state.keys).length} service key${Object.keys(state.keys).length === 1 ? "" : "s"})`);
  if (MODE === "dev") console.log(`open: ${appUrl}`);
  if (MODE === "window") openAppWindow(appUrl);
}
