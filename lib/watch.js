// Autopilot: what the service does while nobody has the window open. It watches every game's chat, reviews, invites
// and asks, our systems, GitHub CI and the app's releases; it accepts build invites from the person an agent is linked
// to, plays every game once a day as a player (signed in as the default agent) and again after it is updated, and
// installs updates when idle. "Every game" is the owners', the agents' and the ones followed by link. It says what it saw and did in the
// window, in the activity log and on Telegram. It never posts, chats, likes, rates or publishes: those wait for the
// person's Approve in the window, every time. It also checks in with Grudge Ops (ops.grudge-studio.com) every 5 minutes,
// so Telegram hears when this PC goes quiet.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { WORKER_DIR, readSettings, writeSettings } from "./vault.js";
import { linkedName, spawnApi, verb } from "./spawn.js";
import { gameAddr } from "./http.js";
import { addStudioOnce, defaultHandle, isOurs, ownersList, state } from "./state.js";
import { everyGame, gameChanges, lookAt } from "./everygame.js";
import { record } from "./visits.js";
import { computeOverview, overview } from "./overview.js";
import { systemsHealth } from "./routes/systems.js";
import * as github from "./github.js";
import * as update from "./update.js";
import { selfCheck } from "./deps.js";
import { playOnce, playing } from "./playtest.js";

// ---------- settings ----------
export const CLOUD_URL = "https://ops.grudge-studio.com";
export const UPDATE_GRACE = 30 * 60_000; // how long a release waits for an open window before it installs anyway
export const UPDATE_STUCK = 60 * 60_000; // how long "something is running" may hold a release back: past this it counts as stuck
export const holdIsStuck = (working, seenAt, now = Date.now()) => !!working && now - (seenAt || now) >= UPDATE_STUCK;
export const DEFAULTS = { watch: true, acceptInvites: true, playtests: true, updates: true, playtestHour: 4, playtestSkip: [], telegram: { on: true, url: "", userId: "" }, cloud: { on: true, url: CLOUD_URL } };
export function autopilotSettings(s = readSettings()) {
  const a = s.autopilot || {};
  return { ...DEFAULTS, ...a, playtestSkip: Array.isArray(a.playtestSkip) ? a.playtestSkip : [], telegram: { ...DEFAULTS.telegram, ...(a.telegram || {}) }, cloud: { ...DEFAULTS.cloud, ...(a.cloud || {}) } };
}
export function saveAutopilot(patch = {}) {
  const s = readSettings(), a = autopilotSettings(s);
  for (const k of ["watch", "acceptInvites", "playtests", "updates"]) if (k in patch) a[k] = !!patch[k];
  if ("playtestHour" in patch) { const h = Math.round(+patch.playtestHour); if (!(h >= 0 && h <= 23)) throw Object.assign(new Error("The play-test hour is 0 to 23."), { status: 400 }); a.playtestHour = h; }
  if ("playtestSkip" in patch) a.playtestSkip = [...new Set((Array.isArray(patch.playtestSkip) ? patch.playtestSkip : []).map(gameAddr).filter(Boolean))].slice(0, 200);
  if (patch.telegram) {
    const t = patch.telegram;
    if ("on" in t) a.telegram.on = !!t.on;
    if ("url" in t) { const u = String(t.url || "").trim().replace(/\/+$/, ""); if (u && !/^https:\/\/[^\s/]+(\/[^\s]*)?$/.test(u)) throw Object.assign(new Error("The bot's address starts with https://"), { status: 400 }); a.telegram.url = u; }
    if ("userId" in t) { const id = String(t.userId || "").trim(); if (id && !/^\d{3,15}$/.test(id)) throw Object.assign(new Error("A Telegram user id is digits only."), { status: 400 }); a.telegram.userId = id; }
  }
  if (patch.cloud) {
    const c = patch.cloud;
    if ("on" in c) a.cloud.on = !!c.on;
    if ("url" in c) { const u = String(c.url || "").trim().replace(/\/+$/, "") || CLOUD_URL; if (!/^https:\/\/[^\s/]+$/.test(u)) throw Object.assign(new Error("Grudge Ops' address is https:// and a host name."), { status: 400 }); a.cloud.url = u; }
  }
  s.autopilot = a; writeSettings(s);
  return a;
}

// ---------- Grudge Ops, the studio's agent on Cloudflare ----------
// What a check-in sends: the PC's name, this version, how long it has run and how each job went. No tokens, keys or
// game data.
export function checkinBody({ device = "", version = "", startedAt = null, jobs = [], now = Date.now() } = {}) {
  return {
    device: String(device || "").slice(0, 64),
    version: String(version || "").slice(0, 32),
    uptimeSec: startedAt ? Math.max(0, Math.round((now - Date.parse(startedAt)) / 1000)) : null,
    jobs: jobs.slice(0, 30).map((j) => ({ id: String(j.id), lastRun: j.lastRun || null, ok: j.lastRun ? !j.lastError : null, lastError: j.lastError ? String(j.lastError).slice(0, 200) : null })),
  };
}
// GET or POST one of Grudge Ops' private routes with the bot's GRUDGE_AGENT_CHAT_SECRET
export async function cloudCall(path, { url = CLOUD_URL, secret, method = "GET", body, fetchImpl = fetch } = {}) {
  if (!secret) throw Object.assign(new Error("GRUDGE_AGENT_CHAT_SECRET isn't in the vault."), { status: 400 });
  const r = await fetchImpl(`${String(url).replace(/\/+$/, "")}${path}`, {
    method, headers: { Authorization: `Bearer ${secret}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000),
  });
  const b = await r.json().catch(() => ({}));
  if (r.status === 401) throw new Error("Grudge Ops refused the secret (401): its GRUDGE_AGENT_CHAT_SECRET differs from the vault's.");
  if (r.status === 503) throw new Error("Grudge Ops has no GRUDGE_AGENT_CHAT_SECRET yet (wrangler secret put GRUDGE_AGENT_CHAT_SECRET --name grudge-ops).");
  if (!r.ok) throw new Error(`Grudge Ops answered ${r.status}${b.error ? ": " + b.error : ""}`);
  return b;
}
// the part of Grudge Ops' report the Autopilot page shows
export function cloudSummary(r = {}) {
  const list = (r.hosts && r.hosts.list) || [];
  const down = list.filter((h) => h.down);
  return {
    at: r.now || null,
    hosts: { total: list.length, down: down.length, downList: down.slice(0, 15).map((h) => ({ id: h.id, status: h.status, error: h.error ? String(h.error).slice(0, 120) : null, since: h.since })) },
    incidents: ((r.incidents && r.incidents.open) || []).slice(0, 15).map((i) => ({ kind: i.kind, subject: i.subject, openedAt: i.opened_at, triage: i.triage || null })),
    lastCheckin: (r.saw && r.saw.last) ? { at: r.saw.last.at, device: r.saw.last.device, version: r.saw.last.version } : null,
    workersFailing: r.workers ? r.workers.failing || [] : null,
    agent: { telegram: !!(r.config && r.config.telegram), cloudflareToken: !!(r.config && r.config.cloudflareToken), triage: !!(r.config && r.config.triage) },
  };
}

// ---------- what changed (pure, so they can be tested) ----------
// chat lines worth telling: not taken back, not our agents', not the people the agents work for
export function newChatLines(lines = [], { ours = new Set(), people = new Set() } = {}) {
  const lower = (s) => String(s || "").toLowerCase();
  const o = new Set([...ours].map(lower)), p = new Set([...people].map(lower));
  // a person's line: a game's own notices ("🪙 … received 250 gold") have no handle
  return lines.filter((l) => l && l.handle && !l.retracted && String(l.text || "").trim() && !o.has(lower(l.handle)) && !p.has(lower(l.handle)));
}
// What Spawn's scripted play answered. A game on Spawn's current engine isn't played through this verb (Spawn answers
// with where its doors are instead): that is "not offered", not "0 held, 0 failed".
export function playResult(body = {}) {
  const text = String(body.text || body.error || "");
  const held = (text.match(/^held\b/gm) || []).length, failed = (text.match(/^FAILED\b/gm) || []).length;
  if (body.exit == null && !held && !failed) return { offered: false, note: text.split("\n")[0].slice(0, 160) };
  return { offered: true, exit: body.exit ?? null, held, failed };
}
// likes and reviews that went up since the last look (a game seen for the first time only sets the mark)
export function countChanges(prev = {}, games = []) {
  const next = { ...prev }, events = [];
  for (const g of games) {
    const was = prev[g.appId], now = { likes: g.likes ?? null, reviews: g.reviews ?? null, plays: g.plays ?? null };
    next[g.appId] = now;
    if (!was) continue;
    for (const k of ["likes", "reviews"]) if (now[k] != null && was[k] != null && now[k] > was[k]) events.push({ appId: g.appId, name: g.name, address: g.address, kind: k, from: was[k], to: now[k] });
  }
  return { next, events };
}
// a system is down after `need` failed checks in a row, and back on its first good one
export function systemTransitions(prev = {}, rows = [], need = 2) {
  const next = {}, events = [];
  for (const r of rows) {
    const p = prev[r.id] || { fails: 0, down: false };
    if (r.ok) { if (p.down) events.push({ id: r.id, name: r.name, kind: "back" }); next[r.id] = { fails: 0, down: false }; continue; }
    const fails = p.fails + 1, down = p.down || fails >= need;
    if (down && !p.down) events.push({ id: r.id, name: r.name, kind: "down", detail: r.why || r.detail || (r.status ? `HTTP ${r.status}` : "no answer") });
    next[r.id] = { fails, down };
  }
  return { next, events };
}
const FAILED = new Set(["failure", "timed_out", "startup_failure"]);
// a repository's newest finished run failing (each run once), and the first good run after that
export function ciTransitions(prev = {}, runs = []) {
  const next = { ...prev }, events = [];
  for (const r of runs) {
    if (r.status !== "completed") continue;
    const p = prev[r.repo], failed = FAILED.has(r.conclusion);
    next[r.repo] = { id: r.id, failed };
    if (!p || p.id === r.id) continue;
    if (failed) events.push({ repo: r.repo, kind: "failed", name: r.name, branch: r.branch, url: r.url });
    else if (p.failed && r.conclusion === "success") events.push({ repo: r.repo, kind: "fixed", name: r.name, branch: r.branch, url: r.url });
  }
  return { next, events };
}
// of an agent's invites: the new ones from the person it is linked to are accepted (when that's on), the others wait
export function invitePlan(invites = [], seen = [], owner = "", acceptOn = true) {
  const known = new Set(seen), accept = [], report = [];
  for (const i of invites) {
    if (!i || !i.id || known.has(i.id)) continue;
    if (acceptOn && owner && linkedName(i.inviter) === linkedName(owner)) accept.push(i); else report.push(i);
  }
  return { accept, report, ids: invites.filter((i) => i && i.id).map((i) => i.id) };
}

// ---------- the jobs ----------
const statePath = () => join(WORKER_DIR, "watch.json");
const fresh = () => ({ chat: {}, counts: {}, reviewIds: {}, invites: {}, asks: {}, systems: {}, ci: {}, jobs: {}, playtestDay: "", updateTold: "", games: {}, replay: [], lastPlay: {}, daily: null });
function loadState() { try { return { ...fresh(), ...JSON.parse(readFileSync(statePath(), "utf8")) }; } catch { return fresh(); } }
function saveState(st) { try { mkdirSync(dirname(statePath()), { recursive: true }); writeFileSync(statePath(), JSON.stringify(st) + "\n"); } catch {} }
export const plural = (n, w) => `${n} ${n === 1 ? w : /[^aeiou]y$/.test(w) ? w.slice(0, -1) + "ies" : w + "s"}`;
export const REPLAY_GAP = 6 * 3600_000; // a game updated many times a day is played again at most this often
const today = () => new Date().toLocaleDateString("sv");
const DAILY_SCRIPT = `await clock.wait(4);
check("the game started", !!having("player").find((t) => t.player === me));
await look("arrived");`;

// svc: { emit(ev), busy(), version, quit(), flushAlerts() }
export function startAutopilot(svc) {
  const st = loadState();
  const save = () => saveState(st);
  const emit = (ev) => svc.emit(ev);
  addStudioOnce();
  const anyToken = () => ([...state.profiles.values()][0] || {}).token || "";

  // First start on a new version: check the parts the agent needs and say whether the new copy is working
  if (st.lastVersion !== svc.version) {
    const from = st.lastVersion;
    st.lastVersion = svc.version; save();
    // (no version on file: a new install, or a copy from before versions were kept; it gets its check too)
    const head = from ? `Updated to ${svc.version}` : `Running ${svc.version}`, was = from ? `(from ${from})` : "";
    setTimeout(async () => {
      try { const r = await selfCheck(); emit({ kind: "update", head, text: `${was ? was + ". " : ""}${r.line}` }); }
      catch (e) { emit({ kind: "update", head, text: `${was}${was ? ", but" : "but"} its self-check broke: ${String(e.message || e).slice(0, 200)}` }); }
    }, 20_000);
  }

  async function chat() {
    const worlds = new Map(); // "@owner/slug" -> { token, name, address }
    for (const x of state.profiles.values()) for (const w of x.me.worlds || []) { const a = gameAddr(w.address); if (a && !worlds.has(a)) worlds.set(a, { token: x.token, name: w.name, address: w.address }); }
    const ours = new Set(state.profiles.keys()), people = new Set(ownersList().map((u) => "@" + u));
    const problems = [];
    // one chat per game: for an agent, Spawn's default room, "main" and "dev" hold the same lines (checked 2026-12-17),
    // so watching more than one would tell each line twice
    for (const [addr, w] of worlds) {
      const key = `${addr}|dev`, since = st.chat[key];
      const q = new URLSearchParams({ world: w.address });
      if (since != null) q.set("since", since);
      let r = await spawnApi(`/api/agent/v1/chat/room?${q}`, {}, w.token);
      if (r.status !== 200) { problems.push(`${addr}: ${r.status}`); continue; }
      const lines = [...(r.body.lines || [])];
      for (let i = 0; r.body.more && r.body.next && i < 5; i++) { q.set("since", r.body.next); r = await spawnApi(`/api/agent/v1/chat/room?${q}`, {}, w.token); lines.push(...(r.body.lines || [])); }
      st.chat[key] = r.body.next ?? since ?? 0;
      if (since == null) continue; // the first look only sets the mark
      for (const l of newChatLines(lines, { ours, people }))
        emit({ kind: "chat", head: `${l.name || l.handle} in ${w.name}${l.mentionsYou ? ", to the agent" : ""}:`, text: String(l.text).slice(0, 300), game: addr });
    }
    save();
    if (problems.length === worlds.size && problems.length) throw new Error(`no room answered (${problems.slice(0, 3).join("; ")})`);
    return `${plural(worlds.size, "game")} watched`;
  }

  async function reviews() {
    const data = await computeOverview(), games = (await everyGame(data, anyToken())).filter((g) => g.appId);
    for (const g of data.games) if (!g.address) games.push(g); // one the profile lists without a link still has numbers
    const { next, events } = countChanges(st.counts, games);
    st.counts = next;
    for (const e of events) {
      if (e.kind === "likes") { emit({ kind: "likes", head: `${e.name}:`, text: `${plural(e.to - e.from, "new like")} (${e.to} now)`, game: e.address }); continue; }
      const g = games.find((x) => x.appId === e.appId) || {};
      const token = (state.profiles.get((g.builders || [])[0]) || [...state.profiles.values()][0] || {}).token || "";
      const r = await spawnApi(`/api/games/${e.appId}/comments`, {}, token).catch(() => null);
      const list = (r && r.body && r.body.data && r.body.data.comments) || [];
      const had = new Set(st.reviewIds[e.appId] || []);
      const newOnes = had.size ? list.filter((c) => !had.has(c.id)) : [];
      if (!newOnes.length) emit({ kind: "reviews", head: `${e.name}:`, text: `${plural(e.to - e.from, "new review")} (${e.to} now)`, game: e.address });
      for (const c of newOnes.slice(0, 5)) {
        const what = c.verdict === 1 ? "loved it" : c.verdict === -1 ? "says it needs work" : c.screenshotUrl ? "posted a moment" : "wrote";
        emit({ kind: "review", head: `${e.name}: @${(c.author && c.author.username) || "someone"} ${what}:`, text: String(c.body || "").slice(0, 280), game: e.address });
      }
      st.reviewIds[e.appId] = list.map((c) => c.id).slice(0, 200);
    }
    for (const g of games) if (!st.reviewIds[g.appId] && !g.reviews) st.reviewIds[g.appId] = [];
    save();
    return `${plural(games.length, "game")}, ${plural(events.length, "change")}`;
  }

  // New games on the owners' profiles, games updated since the last look, and games that went missing. A new or updated
  // one is queued for a play test, so a bad update is caught within hours, not the next morning.
  async function games() {
    const list = await everyGame(await computeOverview(), anyToken()), rows = [];
    for (const g of list) rows.push({ name: g.name, address: gameAddr(g.address), ...(await lookAt(gameAddr(g.address))) }); // one at a time: easy on Spawn
    // a deleted game leaves the lists above, so the ones marked before are looked up too
    for (const [k, was] of Object.entries(st.games)) if ((was.misses || 0) < 2 && !rows.some((r) => r.address.toLowerCase() === k)) rows.push({ name: was.name || k, address: k, unlisted: true, ...(await lookAt(k)) });
    if (rows.length && rows.every((r) => r.there == null)) throw new Error("Spawn didn't answer for any game");
    const { next, events } = gameChanges(st.games, rows);
    st.games = next;
    for (const e of events) {
      if (e.kind === "gone") emit({ kind: "game-gone", head: `${e.name}:`, text: `${e.address} isn't on Spawn any more (looked twice).`, game: e.address });
      else if (e.kind === "back") emit({ kind: "game-back", head: `${e.name}:`, text: "is on Spawn again.", game: e.address });
      else emit({ kind: e.kind === "new" ? "game-new" : "game-updated", head: `${e.name}:`, text: `${e.kind === "new" ? "is new here, so it joins the daily plays" : "was updated"}${autopilotSettings().playtests ? "; it gets a play test soon." : "."}`, game: e.address });
      if (e.kind !== "gone" && !st.replay.includes(e.address)) st.replay.push(e.address);
    }
    st.replay = st.replay.slice(-60); save();
    const n = (k) => events.filter((e) => e.kind === k).length;
    return `${plural(list.length, "game")}: ${n("new")} new, ${n("updated")} updated, ${n("gone")} gone`;
  }

  async function invites() {
    const a = autopilotSettings();
    let accepted = 0, waiting = 0;
    for (const x of state.profiles.values()) {
      const handle = x.me.handle, owner = linkedName(x.me.linkedTo);
      const r = await spawnApi("/api/invites", {}, x.token);
      if (r.status !== 200) throw new Error(`${handle}'s invites: Spawn answered ${r.status}`);
      const plan = invitePlan(r.body.invites || [], st.invites[handle] || [], owner, a.acceptInvites);
      let changed = false;
      for (const i of plan.accept) {
        const acc = await spawnApi(`/api/invites/${i.id}/accept`, { method: "POST", body: "{}" }, x.token);
        if (acc.status < 300) { accepted++; changed = true; emit({ kind: "accepted", head: `${handle} now builds ${i.appName || "a game"}:`, text: `accepted the invite from @${owner}.`, auto: true }); }
        else emit({ kind: "invite", head: `${handle} couldn't accept ${i.appName || "an invite"}:`, text: `Spawn answered ${acc.status}. It waits on Agents → Join games.` });
      }
      for (const i of plan.report) { waiting++; emit({ kind: "invite", head: `${handle} has an invite:`, text: `${i.appName || "a game"} from ${i.inviter || "someone"}. It waits on Agents → Join games.` }); }
      st.invites[handle] = plan.ids;
      if (changed) { const m = await spawnApi("/api/agent/v1/me", {}, x.token); if (m.status === 200) x.me = m.body; svc.broadcast({ t: "profiles" }); }
      const n = await spawnApi("/api/notifications", {}, x.token);
      if (n.status === 200) {
        const asks = (n.body.rows || []).filter((y) => y.decide && !y.decision), seen = new Set(st.asks[handle] || []);
        for (const y of asks) if (!seen.has(y.id)) { waiting++; emit({ kind: "ask", head: `${handle} is asked:`, text: String(y.message || y.kind || "a yes or no").slice(0, 240) + ". It waits on Agents → Join games." }); }
        st.asks[handle] = asks.map((y) => y.id);
      }
    }
    save();
    return `${plural(accepted, "invite")} accepted, ${waiting} new waiting`;
  }

  async function systems() {
    const rows = await systemsHealth();
    svc.broadcast({ t: "systems", rows });
    const { next, events } = systemTransitions(st.systems, rows.filter((r) => !r.optional));
    st.systems = next; save();
    for (const e of events) emit({ kind: e.kind === "down" ? "down" : "back", head: `${e.name}`, text: e.kind === "down" ? `is down: ${String(e.detail).slice(0, 160)}` : "answers again." });
    const down = Object.values(next).filter((x) => x.down).length;
    return down ? `${down} down` : "every system answers";
  }

  async function ci() {
    const runs = await github.latestRuns(10);
    const { next, events } = ciTransitions(st.ci, runs);
    st.ci = next; save();
    for (const e of events) emit({ kind: e.kind === "failed" ? "ci-failed" : "ci-fixed", head: `${e.repo}`, text: `${e.name} on ${e.branch} ${e.kind === "failed" ? "failed" : "passes again"}: ${e.url}` });
    return `${plural(runs.length, "repository")}`;
  }

  // Every installed copy gets a release on its own, within about an hour, window open or not:
  //   - something running (a deck task, a play test): wait for it, look again in 10 minutes
  //   - the window open: install once the release has waited UPDATE_GRACE (a release marked [urgent] at once), after a
  //     one-minute warning in the window; the swap opens the window again on the new version
  //   - nothing open: install now, come back in the background
  async function checkUpdate() {
    const rel = await update.latest(svc.version);
    svc.broadcast({ t: "version", rel });
    if (rel.error) throw new Error(rel.error);
    if (!rel.newer || !rel.ready) return { note: `up to date (${svc.version})` };
    if (!update.compiled()) return { note: `${rel.latest} is out; this copy runs from source` };
    if (st.updateSeen !== rel.latest) { st.updateSeen = rel.latest; st.updateSeenAt = Date.now(); save(); }
    const working = svc.working ? svc.working() : svc.busy();
    // a task or play test that has run for an hour since the release came out is taken as stuck (a 4½-hour hold was seen
    // in the field): the update goes ahead and the window's one-minute warning still comes first when it's open
    const stuck = holdIsStuck(working, st.updateSeenAt);
    if (stuck && st.updateStuck !== rel.latest) { st.updateStuck = rel.latest; save(); emit({ kind: "update", head: `${rel.latest} goes ahead:`, text: "something has kept the app busy for an hour since it came out, so it installs now (anything still running stops)." }); }
    if (working && !stuck) {
      if (st.updateWarned) { st.updateWarned = ""; save(); } // a task began during the warning's minute: it gets a fresh one afterwards
      if (st.updateTold !== rel.latest) { st.updateTold = rel.latest; save(); emit({ kind: "update", head: `${rel.latest} is out:`, text: "it installs as soon as the task or play test running now ends." }); }
      return { note: `${rel.latest} waits for the running task`, again: 10 * 60_000 };
    }
    const windowOpen = svc.busy();
    if (windowOpen) {
      const urgent = /\[urgent\]/i.test(rel.notes || "");
      const waited = Date.now() - (st.updateSeenAt || Date.now());
      if (!urgent && waited < UPDATE_GRACE) {
        if (st.updateTold !== rel.latest) { st.updateTold = rel.latest; save(); emit({ kind: "update", head: `${rel.latest} is out:`, text: `Update now from the button above your agent, or it installs on its own within ${Math.round(UPDATE_GRACE / 60_000)} minutes (the window opens again on the new version).` }); }
        return { note: `${rel.latest} installs within ${Math.round((UPDATE_GRACE - waited) / 60_000)} min`, again: Math.min(10 * 60_000, Math.max(60_000, UPDATE_GRACE - waited)) };
      }
      if (st.updateWarned !== rel.latest) {
        st.updateWarned = rel.latest; save();
        svc.broadcast({ t: "updating", version: rel.latest, inSeconds: 60 });
        emit({ kind: "update", head: "Updating in a minute", text: `to ${rel.latest}${urgent ? " (an urgent fix)" : ""}. The window closes and opens again on its own.` });
        return { note: `installing ${rel.latest} in a minute`, again: 60_000 };
      }
    }
    emit({ kind: "update", head: "Updating", text: `from ${svc.version} to ${rel.latest}. It starts again on its own.`, auto: true });
    await svc.flushAlerts();
    await update.install(rel.latest, { args: svc.relaunchArgs() });
    setTimeout(() => svc.quit("update"), 700);
    return { note: `installing ${rel.latest}` };
  }

  // One game, played and told. Answers "ok", "threw" (it loaded, with errors) or "bad".
  async function playGame(g, agent) {
    st.lastPlay[g.address.toLowerCase()] = Date.now(); save();
    const r = await playOnce({ address: g.address, agent }).catch((e) => ({ ok: false, problem: e.message, errors: [], dir: "" }));
    // a game an agent builds also gets Spawn's own scripted play (unseated: none of the 100 seated plays)
    const builder = state.profiles.get((g.builders || [])[0]);
    if (builder && g.worldId && r.dir) {
      const p = await verb(builder.token, g.worldId, "play", ["--seconds", "30"], DAILY_SCRIPT).catch(() => null);
      if (p && p.body) {
        const text = String(p.body.text || p.body.error || "");
        r.play = playResult(p.body);
        try {
          writeFileSync(join(r.dir, "play.txt"), text);
          (p.body.pictures || []).slice(0, 4).forEach((pic, i) => writeFileSync(join(r.dir, `play-${i + 1}.${/png/.test(pic.mediaType) ? "png" : "jpg"}`), Buffer.from(pic.base64, "base64")));
          const rep = JSON.parse(readFileSync(join(r.dir, "report.json"), "utf8")); rep.play = r.play; writeFileSync(join(r.dir, "report.json"), JSON.stringify(rep, null, 2) + "\n");
        } catch {}
      }
    }
    // someone else's game that's only followed: the visit is filed, and the agent's review waits for the person
    if (g.watched && r.dir && !isOurs(g)) {
      const { mark } = await lookAt(gameAddr(g.address)); // as it is now: the update watch looks only every two hours
      const v = await record({ report: { ...r, address: g.address.toLowerCase() }, agent: agent.handle, name: g.name, appId: g.appId, mark }).catch(() => null);
      if (v && v.state === "waiting") emit({ kind: "visit", head: `${agent.handle} visited ${v.name}:`, text: "its review waits on the Autopilot page for you to post.", game: g.address });
    }
    const exceptions = (r.errors || []).filter((e) => e.kind === "exception");
    if (!r.ok) { emit({ kind: "playtest", head: `Play test, ${g.name}:`, text: r.problem || "didn't load", game: g.address }); return "bad"; }
    if (!exceptions.length && !(r.play && r.play.failed)) return "ok";
    emit({ kind: "playtest", head: `Play test, ${g.name}:`, text: exceptions.length ? `${plural(exceptions.length, "error")} thrown, first: ${exceptions[0].text.slice(0, 200)}` : `${plural(r.play.failed, "check")} failed in Spawn's play`, game: g.address });
    return "threw";
  }

  async function playtests({ force = false } = {}) {
    const a = autopilotSettings(), d = today();
    if (playing()) return { note: "a play test is running", again: 5 * 60_000 };
    const due = force || (st.playtestDay !== d && new Date().getHours() >= a.playtestHour);
    // a run cut short (the PC slept, the app updated) goes on with the games it hadn't reached
    const unfinished = !!st.daily && st.daily.day === d && !st.daily.ended;
    const now = Date.now(), soon = st.replay.filter((x) => now - (st.lastPlay[x.toLowerCase()] || 0) >= REPLAY_GAP);
    if (!due && !unfinished && !soon.length) return { note: (st.playtestDay === d ? "done today" : `waits for ${a.playtestHour}:00`) + (st.replay.length ? `; ${st.replay.length} updated since` : "") };
    const me = state.profiles.get(defaultHandle());
    if (!me || !me.token) return { note: "needs an agent (Spawn turns automated guests away)" };
    const agent = { handle: me.me.handle, token: me.token }, skip = new Set(a.playtestSkip.map((x) => x.toLowerCase()));
    const list = (await everyGame(await overview(), anyToken())).filter((g) => !skip.has(gameAddr(g.address).toLowerCase()));

    if (!due && !unfinished) { // only the ones updated since they were last played
      const games = list.filter((g) => soon.includes(gameAddr(g.address))), said = [];
      st.replay = st.replay.filter((x) => !soon.includes(x)); save();
      for (const g of games) { const how = await playGame(g, agent); if (how === "ok") emit({ kind: "playtest", head: `Play test, ${g.name}:`, text: "loads fine after its update.", game: g.address, auto: true }); said.push(how); }
      return `${said.filter((x) => x !== "bad").length}/${games.length} updated games loaded`;
    }

    if (due) { st.playtestDay = d; st.daily = { day: d, done: {}, ended: false }; }
    const run = st.daily; save();
    for (const g of list) {
      const k = g.address.toLowerCase();
      if (run.done[k]) continue;
      run.done[k] = "bad"; save(); // marked first: a game that takes the app down with it isn't tried again and again today
      run.done[k] = await playGame(g, agent); st.replay = st.replay.filter((x) => x.toLowerCase() !== k); save();
    }
    run.ended = true; save();
    const all = Object.values(run.done), threw = all.filter((x) => x === "threw").length, ok = all.length - all.filter((x) => x === "bad").length;
    emit({ kind: "playtests", head: "Daily play tests:", text: `${ok} of ${plural(all.length, "game")} loaded${threw ? `, ${threw} with errors` : ", no errors thrown"}. Reports are on the Autopilot page.`, auto: true });
    return `${ok}/${all.length} loaded`;
  }

  async function cloud() {
    const a = autopilotSettings(), secret = state.keys.GRUDGE_AGENT_CHAT_SECRET || "";
    if (!secret) return { note: "waits for GRUDGE_AGENT_CHAT_SECRET in the vault" };
    const body = checkinBody({ device: hostname(), version: svc.version, startedAt: svc.startedAt, jobs: statusRows() });
    await cloudCall("/v1/heartbeat", { url: a.cloud.url, secret, method: "POST", body });
    return `checked in with ${a.cloud.url.replace(/^https:\/\//, "")}`;
  }

  const a0 = () => autopilotSettings();
  // Spaced to save API calls and CPU: chat 3 min, invites 5, systems 15, reviews and CI 30. "Run now" on the Autopilot
  // page still runs any of them at once. Play tests only look at the clock every 15 min; the cloud check-in keeps 5 min
  // so Grudge Ops doesn't think this PC is gone.
  const jobs = [
    { id: "chat", title: "Chat in every game", every: 3 * 60_000, first: 20_000, on: (a) => a.watch, run: chat },
    { id: "invites", title: "Invites and asks", every: 5 * 60_000, first: 30_000, on: (a) => a.watch || a.acceptInvites, run: invites },
    { id: "systems", title: "Systems", every: 15 * 60_000, first: 45_000, on: (a) => a.watch, run: systems },
    { id: "reviews", title: "Reviews, likes and plays", every: 30 * 60_000, first: 60_000, on: (a) => a.watch, run: reviews },
    { id: "games", title: "New games and updates", every: 2 * 3600_000, first: 3 * 60_000, on: (a) => a.watch, run: games },
    { id: "ci", title: "GitHub CI", every: 30 * 60_000, first: 90_000, on: (a) => a.watch, run: ci },
    { id: "playtests", title: "Daily play tests", every: 15 * 60_000, first: 120_000, on: (a) => a.playtests, run: playtests },
    { id: "update", title: "App updates", every: 3600_000, first: 2 * 60_000, on: (a) => a.updates, run: checkUpdate },
    { id: "cloud", title: "Cloud check-in", every: 5 * 60_000, first: 50_000, on: (a) => a.cloud.on, run: cloud },
  ];
  const live = new Map(jobs.map((j) => [j.id, { timer: null, running: false, nextRun: null }]));

  async function runJob(j, opts = {}) {
    const L = live.get(j.id);
    if (L.running) return;
    clearTimeout(L.timer);
    let again = j.every;
    if (opts.force || j.on(a0())) {
      L.running = true;
      const rec = st.jobs[j.id] = st.jobs[j.id] || {};
      rec.lastRun = new Date().toISOString();
      try {
        const out = await j.run(opts);
        const o = typeof out === "object" && out ? out : { note: out };
        rec.lastOk = rec.lastRun; rec.lastError = ""; rec.note = String(o.note || "");
        if (o.again) again = o.again;
      } catch (e) { rec.lastError = String((e && e.message) || e).slice(0, 300); console.error(`autopilot ${j.id}:`, rec.lastError); }
      L.running = false; save();
    }
    L.nextRun = Date.now() + again;
    L.timer = setTimeout(() => runJob(j), again);
  }
  for (const j of jobs) { const L = live.get(j.id); L.nextRun = Date.now() + j.first; L.timer = setTimeout(() => runJob(j), j.first); }

  function statusRows() {
    const a = a0();
    return jobs.map((j) => { const L = live.get(j.id), rec = st.jobs[j.id] || {}; return { id: j.id, title: j.title, every: j.every, on: j.on(a), running: L.running, nextRun: L.nextRun ? new Date(L.nextRun).toISOString() : null, ...rec }; });
  }

  return {
    status: statusRows,
    runNow(id) { const j = jobs.find((x) => x.id === id); if (!j) throw Object.assign(new Error("no such job"), { status: 400 }); if (live.get(id).running) return false; runJob(j, { force: true }); return true; },
    // every game the daily plays and the update watch cover, for the page
    async games() {
      const skip = new Set(autopilotSettings().playtestSkip.map((x) => x.toLowerCase()));
      return (await everyGame(await overview(), anyToken())).map((g) => {
        const address = gameAddr(g.address), k = address.toLowerCase(), m = (st.games[k] || {}).mark || "";
        return { name: g.name || address, address, watched: !!g.watched, builders: g.builders || [], updated: /^\d/.test(m) ? m : "", versions: /^v/.test(m) ? +m.slice(1) : 0, lastPlay: st.lastPlay[k] || 0, daily: !skip.has(k), queued: st.replay.some((x) => x.toLowerCase() === k), gone: ((st.games[k] || {}).misses || 0) >= 2 };
      });
    },
    // the job as its timer runs it (not forced), awaited: for tests
    async tick(id) { await runJob(jobs.find((x) => x.id === id)); return (st.jobs[id] || {}).note; },
    stop() { for (const L of live.values()) clearTimeout(L.timer); },
  };
}
