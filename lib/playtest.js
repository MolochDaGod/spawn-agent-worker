// Play tests as an ordinary player: a hidden, muted browser of its own (a temporary profile that is deleted afterwards)
// signs in as one of our agents through Spawn's own login link (Spawn turns automated guests away and asks them to
// sign in), opens a game's public page, waits, takes pictures, and writes down what the game and its frames and
// workers report as errors. It only listens: no script of ours runs in the game, nothing is typed into chat, nothing
// is liked or posted, and no copy of the game's files is kept. Public addresses only: never a build room (@dev) and
// never an invite (?join=).
import { mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { SmartBrowser } from "./browser.js";
import { WORKER_DIR } from "./vault.js";
import { spawnApi } from "./spawn.js";

export const SPAWN_PAGE = "https://www.spawn.co";
export const reportsDir = () => join(WORKER_DIR, "playtests");

// "@owner/slug" from a link or an address, or an error saying why not
export function playAddress(s) {
  const raw = String(s || "").trim();
  if (/[?&#]join=|\?/.test(raw)) throw Object.assign(new Error("Only a game's public page: no ?join= or other links."), { status: 400 });
  if (/\/[^/@\s]+@dev\b/i.test(raw)) throw Object.assign(new Error("Only a game's public page: a build room (@dev) isn't a player's place."), { status: 400 });
  const path = raw.replace(/^https?:\/\/(www\.)?spawn\.co/i, "");
  if (/^https?:/i.test(path)) throw Object.assign(new Error("Only games on spawn.co."), { status: 400 });
  const m = path.replace(/^\/+/, "").match(/^(@[\w.-]+\/[\w.-]+?)\/?$/);
  if (!m) throw Object.assign(new Error(`Not a game address: ${raw.slice(0, 80)}`), { status: 400 });
  return m[1].toLowerCase();
}

// the errors, each once with how many times it came
export function tally(list) {
  const m = new Map();
  for (const e of list) { const k = `${e.kind}|${e.where}|${e.text}`; const x = m.get(k); if (x) x.count++; else m.set(k, { ...e, count: 1 }); }
  return [...m.values()].sort((a, b) => b.count - a.count).slice(0, 50);
}
// Spawn's own frames say this about themselves: not a fault of the game
const EXPECTED = /expected-spawn-loads-this-frame-early/;
// Spawn refused the visit its session (a guest from an automated browser, or a sign-in that didn't take)
const REFUSED = /session\/grant/;
const slugDir = (addr) => addr.replace(/^@/, "").replace(/[^\w.-]+/g, "_");
const today = () => new Date().toLocaleDateString("sv");

let running = null; // one play test at a time: { address, since }
let current = null; // its browser, so the app can end it when it quits
export const playing = () => running;
export function killPlaying() { try { if (current && current.child) current.child.kill(); } catch {} }

// a one-time sign-in link for the agent that lands on the game's public page (it is opened, never kept or written down)
export async function signInLink(token, addr, api = spawnApi) {
  const r = await api("/api/agent/v1/login-link", { method: "POST", body: JSON.stringify({ next: `/${addr}` }) }, token);
  if (r.status >= 300 || !r.body || !r.body.url) throw Object.assign(new Error(`Spawn gave no sign-in link (${(r.body && (r.body.error || r.body.message)) || r.status})`), { status: 502 });
  return r.body.url;
}

// Open a game's public page in the smart browser as a player. Spawn turns a guest from an automated browser away and asks
// it to sign in, so with an agent the browser signs in as it through Spawn's one-use link; without one it stays a guest
// (and Spawn's own site may refuse it: REFUSED_VISIT below). An agent standing in a room is never pulled out.
export const REFUSED_VISIT = "Spawn refused this visit: it turns automated guests away. Pick an agent, so the app can sign in as it.";
export const wasRefused = (rows) => rows.some((r) => r.kind === "network" && /^40[13]\b/.test(r.text) && REFUSED.test(r.url || ""));
export async function openAsPlayer(browser, { address, agent = null, link = signInLink, onOpen = () => {} }) {
  const addr = playAddress(address), seated = browser.seatedAgent();
  if (seated) throw Object.assign(new Error(seated), { status: 409 });
  const url = agent ? await link(agent.token, addr) : `${SPAWN_PAGE}/${addr}`;
  await browser.start(agent ? `agent:${agent.handle}` : "guest"); // (returns at once when that's who it is already)
  browser.visiting = addr;
  browser.debug.clear();
  onOpen(); // the game's own time starts here, not while the browser starts and signs in
  const s = await browser.open(url);
  return { ...s, address: addr, refused: wasRefused(browser.debug.rows) };
}

export async function playOnce({ address, agent = null, seconds = 45, shotsAt = [5, 20, 40], out = join(reportsDir(), today(), slugDir(playAddress(address))), Browser = SmartBrowser, link = signInLink } = {}) {
  const addr = playAddress(address);
  if (running) throw Object.assign(new Error(`A play test of ${running.address} is running.`), { status: 409 });
  running = { address: addr, since: new Date().toISOString() };
  mkdirSync(out, { recursive: true });
  const b = current = new Browser({ passive: true }); // it only listens: nothing of ours runs in the game
  const errors = [], frames = new Map(); // sessionId -> { type, url }
  const at = () => Math.round((Date.now() - t0) / 100) / 10;
  let t0 = Date.now();
  const report = { address: addr, url: `${SPAWN_PAGE}/${addr}`, at: new Date().toISOString(), seconds, as: agent ? agent.handle : "guest", loadMs: null, title: "", shots: [], errors: [], frames: 0, ok: false, problem: "" };

  // what every frame and worker of the game says, as it says it
  const base = b.onMessage.bind(b);
  b.onMessage = (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return base(raw); }
    const p = m.params || {}, where = (frames.get(m.sessionId) || { type: "page" }).type;
    try {
      if (m.method === "Target.attachedToTarget") attach(p);
      else if (m.method === "Target.detachedFromTarget") frames.delete(p.sessionId);
      else if (m.method === "Runtime.consoleAPICalled" && p.type === "error") errors.push({ kind: "console", where, t: at(), text: (p.args || []).map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 400) });
      else if (m.method === "Runtime.exceptionThrown") { const d = p.exceptionDetails || {}; errors.push({ kind: "exception", where, t: at(), text: String((d.exception && d.exception.description) || d.text || "").split("\n").slice(0, 3).join(" ").slice(0, 400) }); }
      else if (m.method === "Log.entryAdded" && p.entry && p.entry.level === "error" && !EXPECTED.test(`${p.entry.text} ${p.entry.url || ""}`)) errors.push({ kind: p.entry.source || "log", where, t: at(), text: String(p.entry.text || "").slice(0, 300) + (p.entry.url ? ` (${String(p.entry.url).split("?")[0].slice(0, 120)})` : "") });
    } catch {}
    return base(raw);
  };
  async function attach(p) {
    const sid = p.sessionId, t = p.targetInfo || {};
    frames.set(sid, { type: t.type, url: t.url });
    const send = (method, params = {}) => b.send(method, params, sid).catch(() => {});
    // together, without waiting for each: some don't answer while the frame is paused
    await Promise.all([send("Runtime.enable"), ...(t.type === "iframe" || t.type === "page" ? [send("Log.enable")] : []),
      send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }), send("Runtime.runIfWaitingForDebugger")]);
  }

  try {
    const first = agent ? await link(agent.token, addr) : report.url;
    await b.start(agent ? `agent:${agent.handle}` : "guest");
    await b.send("Log.enable").catch(() => {});
    await b.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    t0 = Date.now();
    await b.open(first);
    report.loadMs = Date.now() - t0;
    report.title = b.status().title || "";
    for (const s of shotsAt.filter((x) => x <= seconds)) {
      const wait = t0 + s * 1000 - Date.now();
      if (wait > 0) await Bun.sleep(wait);
      const data = await b.shot().catch(() => null);
      if (data) { const f = `${String(s).padStart(2, "0")}s.jpg`; writeFileSync(join(out, f), Buffer.from(data, "base64")); report.shots.push(f); }
      // right after a sign-in the tab may still be titled with its address: keep the game's own title once it has one
      const t = b.status().title || "";
      if (t && !/^(https?:\/\/)?[\w.-]+\.\w+\//.test(t)) report.title = t;
    }
    const left = t0 + seconds * 1000 - Date.now();
    if (left > 0) await Bun.sleep(left);
    const refused = errors.some((e) => e.kind === "network" && REFUSED.test(e.text) && /\b40[13]\b/.test(e.text));
    report.ok = !!report.title && report.shots.length > 0 && !refused;
    if (refused) report.problem = agent ? `Spawn didn't let ${agent.handle} in (its session was refused)` : "Spawn turns automated guests away: a play test signs in as an agent";
    else if (!report.ok) report.problem = report.title ? "no picture came back" : "the page didn't load";
  } catch (e) {
    report.problem = String((e && e.message) || e).slice(0, 300);
  } finally {
    report.frames = frames.size;
    report.errors = tally(errors);
    await b.stop().catch(() => {});
    running = null; current = null;
    writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2) + "\n");
  }
  return { ...report, dir: out };
}

// Saved reports, newest day first: [{ day, address, ok, problem, errors, loadMs, shots }]
export function listReports(limitDays = 14) {
  const root = reportsDir();
  if (!existsSync(root)) return [];
  const out = [];
  for (const d of readdirSync(root).filter((x) => /^\d{4}-\d\d-\d\d$/.test(x)).sort().reverse().slice(0, limitDays)) {
    for (const g of readdirSync(join(root, d))) {
      try {
        const r = JSON.parse(readFileSync(join(root, d, g, "report.json"), "utf8"));
        out.push({ day: d, dir: g, address: r.address, at: r.at, ok: r.ok, problem: r.problem, loadMs: r.loadMs, title: r.title, shots: r.shots, errors: r.errors, play: r.play || null });
      } catch {}
    }
  }
  return out;
}
// a picture from a report, by its day, folder and name (each checked, so no other file can be read)
export function reportFile(day, dir, name) {
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || !/^[\w.-]+$/.test(dir) || !/^[\w.-]+\.(jpg|png)$/.test(name) || dir.includes("..")) return null;
  const f = join(reportsDir(), day, dir, name);
  return existsSync(f) ? f : null;
}
