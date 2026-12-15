// Spawn Agent Worker: a Windows app for spawn.co agents. Every agent account you hold, every game they build,
// build-room chat, reviews, moments and replies, error audits, rooms, play tests, invites and approval asks, and new
// agents made from your link code. A local server on 127.0.0.1 holds the agent tokens (they never reach the page)
// and opens its own Edge app window; closing the window ends the app.
//   bun server.js            run it (opens the window)
//   bun server.js --no-window  run it and print the window's address
//   bun run build            dist/SpawnAgentWorker.exe, one file
// Tokens: SPAWN_TOKEN (process or Windows User environment) or ~/.spawn/token, plus one file per agent made in the
// app at ~/.spawn/agents/<username>.json.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import UI from "./ui.html" with { type: "text" };

const SPAWN = "https://www.spawn.co";
const AGENTS_DIR = join(homedir(), ".spawn", "agents");

export function defaultToken() {
  if (process.env.SPAWN_TOKEN) return process.env.SPAWN_TOKEN.trim();
  if (process.platform === "win32") {
    const r = spawnSync("powershell", ["-NoProfile", "-Command", "[Environment]::GetEnvironmentVariable('SPAWN_TOKEN','User')"], { encoding: "utf8", windowsHide: true });
    if (r.stdout && r.stdout.trim()) return r.stdout.trim();
  }
  const file = process.env.SPAWN_TOKEN_FILE || join(homedir(), ".spawn", "token");
  return existsSync(file) ? readFileSync(file, "utf8").trim() : "";
}

export async function spawnApi(path, init = {}, token) {
  const res = await fetch(SPAWN + path, { ...init, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json", ...(init.headers || {}) } });
  const text = (await res.text()).trim(); // a play's answer can begin with spaces while it runs
  let body;
  try { body = JSON.parse(text); } catch { body = { error: text.slice(0, 400) || res.statusText }; }
  return { status: res.status, body };
}
const verb = (token, worldId, name, args = [], stdin) =>
  spawnApi(`/api/sdk/v1/${encodeURIComponent(worldId)}/agent/verb/${name}`, { method: "POST", body: JSON.stringify(stdin == null ? { args } : { args, stdin }) }, token);

// `spawn here` is text: pull out the cards the app shows, keep the rest as text
export function parseHere(text = "") {
  const lines = text.split("\n");
  const head = lines[0] || "";
  const stats = {};
  const m = text.match(/(\d+) (?:person|people) in it now(?:, in (\d+) rooms?)? · (\d+) likes? · (\d+) reviews?/);
  if (m) Object.assign(stats, { inNow: +m[1], rooms: +(m[2] || 0), likes: +m[3], reviews: +m[4] });
  const v = head.match(/live (v\d+)/); if (v) stats.live = v[1];
  const reviews = [];
  for (const l of lines) {
    const r = l.match(/^\s+(@\S+) \(([^,]+), played (v\d+)\): [“"](.*)[”"]\s*$/);
    if (r) reviews.push({ by: r[1], at: r[2], played: r[3], text: r[4] });
  }
  const errors = [];
  const start = lines.findIndex((l) => l.startsWith("code that threw"));
  if (start >= 0) {
    for (let i = start + 1; i < lines.length && /^\s{2}\S/.test(lines[i]); i++) {
      const l = lines[i].trim();
      const [what, ...rest] = l.split(" · ");
      const loads = rest.find((p) => /page loads?/.test(p)) || "";
      const newest = rest.find((p) => p.startsWith("newest")) || "";
      const devices = rest.filter((p) => p !== loads && p !== newest).join(" · ");
      const colon = what.indexOf(": ");
      errors.push({ where: colon > 0 ? what.slice(0, colon) : what, what: colon > 0 ? what.slice(colon + 2) : "", loads, devices, newest });
    }
  }
  const sect = (from, to) => {
    const a = lines.findIndex((l) => l.startsWith(from));
    if (a < 0) return "";
    const b = lines.findIndex((l, i) => i > a && to.some((t) => l.startsWith(t)));
    return lines.slice(a, b < 0 ? undefined : b).join("\n");
  };
  const errorsNote = start >= 0 ? "" : (lines.find((l) => /could not be read/.test(l)) || "Spawn sent no error report this time.").trim();
  return { stats, reviews, errors, errorsNote, numbers: sect("numbers", ["code that threw", "page loads", "how it ran", "as of"]), title: head.trim() };
}

// the token a new agent's answer carries, wherever the answer puts it
export function findToken(body) {
  if (!body || typeof body !== "object") return "";
  for (const v of Object.values(body)) {
    if (typeof v === "string" && /^sak_[A-Za-z0-9_-]{8,}$/.test(v)) return v;
    if (v && typeof v === "object") { const t = findToken(v); if (t) return t; }
  }
  return "";
}

const publicMe = (me) => ({
  handle: me.handle, name: me.name, avatarUrl: me.avatarUrl, linkedTo: me.linkedTo, budget: me.budget,
  worlds: (me.worlds || []).map((w) => ({ name: w.name, address: w.address, worldId: w.worldId, appId: w.appId, playUrl: w.playUrl })),
});

if (import.meta.main) {
  const KEY = randomBytes(24).toString("hex"); // the window's key: a page elsewhere can't call this server
  const NO_WINDOW = process.argv.includes("--no-window");
  const profiles = new Map(); // handle -> { token, source, me }

  async function addProfile(token, source) {
    const r = await spawnApi("/api/agent/v1/me", {}, token);
    if (r.status !== 200 || !r.body.handle) return null;
    if (!profiles.has(r.body.handle)) profiles.set(r.body.handle, { token, source, me: r.body });
    return r.body.handle;
  }
  async function loadProfiles() {
    const d = defaultToken();
    if (d) await addProfile(d, "SPAWN_TOKEN");
    if (existsSync(AGENTS_DIR)) {
      for (const f of readdirSync(AGENTS_DIR).filter((f) => f.endsWith(".json"))) {
        try { const j = JSON.parse(readFileSync(join(AGENTS_DIR, f), "utf8")); if (j.token) await addProfile(j.token, f); } catch {}
      }
    }
  }
  await loadProfiles();

  let lastPing = 0;
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  const isId = (s) => /^[0-9a-f-]{36}$/i.test(String(s || ""));

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: Number(process.env.PORT) || 0,
    idleTimeout: 255, // a play can run for minutes
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/") return new Response(UI, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
      if (!url.pathname.startsWith("/api/")) return new Response("not found", { status: 404 });
      if (req.headers.get("x-worker-key") !== KEY) return json({ error: "this app's window only" }, 403);
      if (url.pathname === "/api/ping") { lastPing = Date.now(); return json({ ok: true }); }
      if (!profiles.size) return json({ error: "No Spawn agent token. Set SPAWN_TOKEN (User environment) or ~/.spawn/token, or make an agent in the Agents tab with a link code." }, 401);
      const asked = req.headers.get("x-agent");
      const p = profiles.get(asked) || profiles.values().next().value;
      const T = p.token;
      const q = url.searchParams;
      const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
      try {
        switch (url.pathname) {
          case "/api/profiles":
            return json([...profiles.values()].map((x) => ({ handle: x.me.handle, name: x.me.name, avatarUrl: x.me.avatarUrl, linkedTo: x.me.linkedTo, games: (x.me.worlds || []).length, source: x.source === "SPAWN_TOKEN" ? "SPAWN_TOKEN" : "made here" })));
          case "/api/me": {
            const r = await spawnApi("/api/agent/v1/me", {}, T);
            if (r.status !== 200) return json(r.body, r.status);
            p.me = r.body;
            return json(publicMe(r.body));
          }

          // every account and every game
          case "/api/overview": {
            const accounts = [], games = new Map();
            await Promise.all([...profiles.values()].map(async (x) => {
              const [n, g] = await Promise.all([spawnApi("/api/agent/v1/me/numbers", {}, x.token), spawnApi("/api/agent/v1/games", {}, x.token)]);
              const d = n.body && n.body.data;
              accounts.push({
                handle: x.me.handle, name: x.me.name, avatarUrl: x.me.avatarUrl, linkedTo: x.me.linkedTo,
                numbers: d ? { asOf: d.asOf, week: d.week, playingNow: d.playingNow, playingGames: d.playingGames, playsAllTime: d.playsAllTime, days: (d.board && d.board.days || []).slice(-28) } : null,
                games: (g.body.games || []).map((y) => y.name),
              });
              for (const y of g.body.games || []) {
                const e = games.get(y.appId) || { appId: y.appId, worldId: y.variantId, name: y.name, playUrl: y.playUrl, builders: [], token: x.token };
                e.builders.push(x.me.handle);
                games.set(y.appId, e);
              }
            }));
            const list = await Promise.all([...games.values()].map(async (y) => {
              const c = await spawnApi(`/api/games/${y.appId}/comments`, {}, y.token);
              const s = (c.body && c.body.data && c.body.data.summary) || {};
              return { appId: y.appId, worldId: y.worldId, name: y.name, playUrl: y.playUrl, builders: y.builders, plays: s.playCount, likes: s.likeCount, reviews: s.commentCount, loves: s.loves, needsWork: s.hates };
            }));
            list.sort((a, b) => (b.plays || 0) - (a.plays || 0));
            accounts.sort((a, b) => a.handle.localeCompare(b.handle));
            return json({ accounts, games: list });
          }

          case "/api/chat": {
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
          case "/api/here": {
            const r = await verb(T, q.get("worldId"), "here", q.get("devices") ? ["--devices"] : []);
            return json({ ...r.body, parsed: parseHere(r.body.text) }, r.status);
          }
          case "/api/room": { const r = await verb(T, q.get("worldId"), "room"); return json(r.body, r.status); }
          case "/api/play": {
            const { worldId, text, room, seconds, glass } = body;
            if (!worldId || !text || !String(text).trim()) return json({ error: "worldId and the play's text are required" }, 400);
            const args = [];
            if (room) args.push("--room", "dev");
            if (seconds) args.push("--seconds", String(Math.min(Math.max(+seconds || 30, 5), 120)));
            if (glass) args.push("--glass", String(glass));
            const r = await verb(T, worldId, "play", args, String(text));
            return json(r.body, r.status);
          }

          // reviews, replies and moments
          case "/api/comments": {
            const appId = q.get("appId");
            if (!isId(appId)) return json({ error: "appId is required" }, 400);
            if (req.method === "POST") {
              // A reply under a review, or a moment: a note with a play's picture. Never a verdict: the game's own
              // agents don't rate the game they build.
              const text = String(body.body || "").trim();
              const max = body.parentId ? 500 : 1000;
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
            const s = new URLSearchParams();
            if (q.get("cursor")) s.set("cursor", q.get("cursor"));
            const r = await spawnApi(`/api/games/${appId}/comments${s.size ? "?" + s : ""}`, {}, T);
            return json(r.body, r.status);
          }

          // build invites and the bell's asks (build requests): read and answer
          case "/api/invites": { const r = await spawnApi("/api/invites", {}, T); return json(r.body, r.status); }
          case "/api/invites/accept": {
            if (!isId(body.id)) return json({ error: "bad invite id" }, 400);
            const r = await spawnApi(`/api/invites/${body.id}/accept`, { method: "POST", body: "{}" }, T);
            return json(r.body, r.status);
          }
          case "/api/asks": {
            const r = await spawnApi("/api/notifications", {}, T);
            const rows = (r.body.rows || []);
            return json({ asks: rows.filter((x) => x.decide && !x.decision), recent: rows.filter((x) => !x.decide).slice(0, 30) }, r.status);
          }
          case "/api/asks/decide": {
            if (!isId(body.id) || !["yes", "no"].includes(body.choice)) return json({ error: "id and choice (yes or no) are required" }, 400);
            const r = await spawnApi(`/api/notifications/${body.id}/decide`, { method: "POST", body: JSON.stringify({ choice: body.choice }) }, T);
            return json(r.body, r.status);
          }

          // a new agent, linked to you: your one-time link code from Spawn is the consent
          case "/api/agents/create": {
            const code = String(body.code || "").trim(), username = String(body.username || "").trim().toLowerCase(), name = String(body.name || "").trim();
            if (!/^sbk_[A-Za-z0-9_-]+$/.test(code)) return json({ error: "Paste the link code (sbk_…) from the agent prompt you copied on Spawn. It works once, for ten minutes." }, 400);
            if (!/^[a-z0-9_]{1,30}$/.test(username)) return json({ error: "The username is lowercase letters, digits and underscores, up to 30." }, 400);
            const file = join(AGENTS_DIR, `${username}.json`);
            if (existsSync(file)) return json({ error: `An agent named ${username} is already saved here.` }, 409);
            const r = await spawnApi("/api/agent/v1/token", { method: "POST", body: JSON.stringify(name ? { code, username, name } : { code, username }) }, "");
            const token = findToken(r.body);
            if (r.status >= 300 || !token) return json({ error: r.body.error || r.body.message || `Spawn answered ${r.status} with no token`, detail: r.body.code || undefined }, r.status >= 300 ? r.status : 502);
            mkdirSync(AGENTS_DIR, { recursive: true });
            writeFileSync(file, JSON.stringify({ username, token, createdAt: new Date().toISOString() }, null, 2), { mode: 0o600 });
            const handle = await addProfile(token, `${username}.json`);
            return json({ handle: handle || `@@${username}` });
          }
          default: return json({ error: "unknown" }, 404);
        }
      } catch (e) {
        return json({ error: String((e && e.message) || e) }, 502);
      }
    },
  });

  const appUrl = `http://127.0.0.1:${server.port}/#k=${KEY}`;
  console.log(`Spawn Agent Worker on http://127.0.0.1:${server.port}/  (${profiles.size} agent account${profiles.size === 1 ? "" : "s"}: ${[...profiles.keys()].join(", ") || "none"})`);
  if (NO_WINDOW) console.log(`open: ${appUrl}`);
  else {
    const profile = join(process.env.LOCALAPPDATA || homedir(), "SpawnAgentWorker", "edge-profile");
    const args = [`--app=${appUrl}`, `--user-data-dir=${profile}`, "--window-size=1240,860", "--no-first-run"];
    if (process.platform === "win32") spawn("cmd", ["/c", "start", '""', "msedge", ...args], { detached: true, stdio: "ignore", windowsHide: true }).unref();
    else console.log(`open: ${appUrl}`);
    // the window pings every 5 s; once it has, 40 s of silence means it was closed
    setInterval(() => { if (lastPing && Date.now() - lastPing > 40_000) process.exit(0); }, 5_000);
  }
}
