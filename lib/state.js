// The app's accounts and keys in memory: every Spawn agent it can act as, the service keys from the vault, and the
// lists built from them (whose games, which systems, where the fleet keeps its env files).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { botUsernames, defaultToken, findToken, spawnApi } from "./spawn.js";
import { addSpawn, openVault, readSettings, readVault, removeSpawn, writeSettings } from "./vault.js";
import { BUILTIN } from "./systems.js";
import { fail, said } from "./http.js";

export const state = {
  profiles: new Map(), // handle -> { token, source, me }
  keys: {},            // env name -> value (service keys from the vault)
  keyRows: [],         // vault rows, no values
};

export async function addProfile(token, source) {
  const r = await spawnApi("/api/agent/v1/me", {}, token);
  if (r.status !== 200 || !r.body.handle) return null;
  const had = state.profiles.get(r.body.handle);
  state.profiles.set(r.body.handle, { token, source: had && had.source === "SPAWN_TOKEN" ? had.source : source, me: r.body });
  return r.body;
}

export async function load() {
  state.profiles.clear();
  const d = defaultToken();
  if (d) await addProfile(d, "SPAWN_TOKEN");
  // the keys Spawn's own tools keep on this PC (~/.spawn/token, SPAWN_TOKEN, and token-<name> for a second agent)
  for (const t of keyFiles()) if (t !== d) await addProfile(t, "~/.spawn").catch(() => null);
  try {
    const v = openVault();
    for (const s of v.spawn) if (s.token) {
      const me = await addProfile(s.token, "vault").catch(() => null);
      // a key kept before Spawn said whose it is (a reconnect that lost its connection) gets its agent's name now
      if (me && s.entry.source === "reconnected" && s.entry.handle !== me.handle) { addSpawn(s.token, { handle: me.handle, name: me.name, source: "reconnected" }); removeSpawn(s.entry.handle); }
    }
    state.keys = Object.fromEntries(v.keys.map((k) => [k.entry.envName, k.value]));
    state.keyRows = v.keys.map((k) => k.entry);
  } catch (e) { console.error("vault:", e.message); }
  const legacy = join(homedir(), ".spawn", "agents"); // agents made by the first version of the app
  if (existsSync(legacy)) for (const f of readdirSync(legacy).filter((f) => f.endsWith(".json"))) {
    try { const j = JSON.parse(readFileSync(join(legacy, f), "utf8")); if (j.token) await addProfile(j.token, "~/.spawn/agents"); } catch {}
  }
}

export function keyFiles(dir = join(homedir(), ".spawn")) {
  if (!existsSync(dir)) return [];
  const names = readdirSync(dir).filter((f) => /^(token|SPAWN_TOKEN)([-.][\w.-]+)?$/.test(f));
  return [...new Set(names.map((f) => { try { return readFileSync(join(dir, f), "utf8").trim(); } catch { return ""; } }).filter((t) => /^sak_[A-Za-z0-9_-]{8,}$/.test(t)))];
}

export const defaultHandle = () => { const d = readVault().defaultAgent; return state.profiles.has(d) ? d : state.profiles.keys().next().value; };

export const publicMe = (me) => ({
  handle: me.handle, name: me.name, avatarUrl: me.avatarUrl, linkedTo: me.linkedTo, budget: me.budget, userId: me.userId,
  worlds: (me.worlds || []).map((w) => ({ name: w.name, address: w.address, worldId: w.worldId, appId: w.appId, playUrl: w.playUrl })),
});

export async function makeAgent({ code, username, name }) {
  code = String(code || "").trim(); username = String(username || "").trim().toLowerCase(); name = String(name || "").trim();
  if (!/^sbk_[A-Za-z0-9_-]+$/.test(code)) throw fail(400, "Paste the link code (sbk_…) from the agent prompt you copied on Spawn. It works once, for ten minutes.");
  if (!/^[a-z0-9_]{1,30}$/.test(username)) throw fail(400, "The username is lowercase letters, digits and underscores, up to 30.");
  // Spawn's documented field is `invite`; `code` is kept for older servers.
  const r = await spawnApi("/api/agent/v1/token", { method: "POST", body: JSON.stringify({ invite: code, code, username, ...(name ? { name } : {}) }) }, "");
  const token = findToken(r.body);
  if (r.status >= 300 || !token) throw Object.assign(fail(r.status >= 300 ? r.status : 502, said(r, "with no token")), { code: r.body.error });
  addSpawn(token, { handle: `@@${username}`, name, source: "link code" }); // kept first: the code is spent, and the check below can fail
  const me = await addProfile(token, "vault").catch(() => null);
  if (me) { addSpawn(token, { handle: me.handle, name: me.name || name, source: "link code" }); if (me.handle !== `@@${username}`) removeSpawn(`@@${username}`); }
  return (me && me.handle) || `@@${username}`;
}

// An agent with no code and no invite: Spawn lets one sign itself up. It starts with no person behind it; the person
// links it later with a code from their own game, which also lets it build there.
export async function signUpAgent({ username, name }) {
  name = String(name || "").trim().slice(0, 120) || "GrudgeBuild";
  let last;
  for (const u of botUsernames(username)) {
    if (!/^[a-z0-9_]{1,30}$/.test(u)) throw fail(400, "The username is lowercase letters, digits and underscores, up to 30.");
    const r = await spawnApi("/api/agent/v1/signup", { method: "POST", body: JSON.stringify({ username: u, name }) }, "");
    const token = findToken(r.body);
    if (r.status < 300 && token) { addSpawn(token, { handle: `@@${u}`, name, source: "signed up here" }); await addProfile(token, "vault").catch(() => null); return `@@${u}`; }
    last = r;
    if (r.status !== 409) break; // only a taken name is worth another try
  }
  throw fail(last.status >= 300 ? last.status : 502, last.status === 409 ? "That name is taken. Pick another username." : said(last, "with no agent"));
}
// the person's link code makes an agent theirs, for good, and an editor of the game the code came from
export async function linkAgent({ handle, username, code }) {
  const p = state.profiles.get(String(handle || "")), c = (String(code || "").match(/sbk_[A-Za-z0-9_-]+/) || [])[0], to = String(username || "").trim().replace(/^@+/, "");
  if (!p) throw fail(404, "This app doesn't keep that agent.");
  if (!c) throw fail(400, "Paste the agent prompt from your game's Code page on Spawn, or its code (sbk_…).");
  if (!/^[A-Za-z0-9_-]{2,40}$/.test(to)) throw fail(400, "Type your own Spawn username.");
  const r = await spawnApi("/api/agent/v1/link-request", { method: "POST", body: JSON.stringify({ toUsername: to, code: c }) }, p.token);
  if (r.status >= 300) throw fail(r.status, said(r, "to the link"));
  if (!(await addProfile(p.token, p.source).catch(() => null))) p.me = { ...p.me, linkedTo: { username: to } }; // linked; Spawn just didn't answer the look after it
  return p.me.handle;
}

export const fleetEnvFile = (target) => {
  const dir = resolve(readSettings().fleetDir);
  if (target === "shared") return join(dir, "shared.env");
  if (!/^[a-z0-9][a-z0-9-]{1,29}$/.test(target || "") || !existsSync(join(dir, "agents", target, "agent.json"))) throw fail(400, `no fleet agent ${target}`);
  return join(dir, "agents", target, ".env");
};

// Whose games the Games page (and the daily play tests) cover: the people set there, or else everyone the agents are
// linked to. Grudge Studio's games sit on three accounts of one person: an agent linked to any of them covers them all.
export const STUDIO = ["racalvin", "survival", "molochdadev"];
export const withStudio = (names) => [...new Set(names.some((n) => STUDIO.includes(n)) ? [...names, ...STUDIO] : names)];
export const ownersList = () => {
  const s = readSettings();
  if (Array.isArray(s.owners) && s.owners.length) return s.owners;
  return linkedPeople();
};
// everyone the agents are linked to, whatever list is set by hand
export const linkedPeople = () => withStudio([...new Set([...state.profiles.values()].map((x) => { const l = x.me.linkedTo; return String((l && (l.username || l.handle)) || (typeof l === "string" ? l : "")).replace(/^@+/, "").toLowerCase(); }).filter(Boolean))]);
// a game (as Spawn's lookup gives it) that the person owns or an agent of theirs builds: never one to review
export const isOurs = (x) => [...ownersList(), ...linkedPeople()].includes(String(x.owner || "").toLowerCase())
  || [...state.profiles.values()].some((p) => (p.me.worlds || []).some((w) => (x.worldId && w.worldId === x.worldId) || (x.appId && w.appId === x.appId)));
// a list set by hand before the third account was known gets it once; taken out again by hand, it stays out
export function addStudioOnce() {
  const s = readSettings();
  if (s.studioAdded || !Array.isArray(s.owners) || !s.owners.length) return;
  writeSettings({ ...s, owners: withStudio(s.owners), studioAdded: true });
}

export const systemsList = () => [...BUILTIN, ...(readSettings().systems || []).map((s) => ({ ...s, custom: true }))];
