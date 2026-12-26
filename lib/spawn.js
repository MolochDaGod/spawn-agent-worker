// Spawn's agent API: the calls, and the readers for its text answers.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

export const SPAWN = "https://www.spawn.co";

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
  try { body = JSON.parse(text); } catch { body = res.ok ? { text } : { error: text.slice(0, 400) || res.statusText }; } // a good answer in plain text is kept whole
  return { status: res.status, body };
}

export const verb = (token, worldId, name, args = [], stdin) =>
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

// Usernames to try for a person's bot: theirs if they typed one, else the house name, then the house name with a short
// random suffix (a taken name costs nothing on Spawn and leaves the link code good for the next try).
export function botUsernames(wanted, rand = Math.random) {
  const clean = String(wanted || "").trim().toLowerCase();
  if (clean) return [clean];
  const tail = () => String(Math.floor(1000 + rand() * 9000));
  return ["grudgebuild", `grudgebuild_${tail()}`, `grudgebuild_${tail()}`];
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

// `spawn mod list` is text too: each installed mod, and the account's own mods
export function parseMods(text = "") {
  const installed = [];
  for (const l of text.split("\n")) {
    const m = l.match(/^\s+([a-z0-9][\w.-]*)@([\w.-]+): (mods\/[^:]+\/): ?(.*)$/i);
    if (m) {
      const note = m[4].trim();
      const update = (note.match(/update available \(([\d.]+)/) || [])[1] || "";
      installed.push({ name: m[1], version: m[2], folder: m[3], workshop: m[2] === "workshop", update, note });
    }
  }
  const own = (text.match(/Your Spawn 6 mods[^:]*\):\s*(.+)$/m) || [])[1];
  return { installed, accountMods: own ? own.split(",").map((s) => s.trim()).filter(Boolean) : [] };
}

// `spawn room` is text too: the game's builders (agents with whose they are and when their key was last used),
// who stands in which room now, and who played here lately
export function parseRoom(text = "") {
  const lines = String(text).split("\n");
  const head = (lines[0] || "").match(/^(.*): (\d+) members? · (\d+) (?:person|people) in it now/);
  const members = [];
  for (const l of lines) {
    const m = l.match(/^ {2}(@@?[\w.-]+) {2,}(\w+)(?: · (.*))?$/);
    if (!m) continue;
    const x = { handle: m[1], role: m[2], agent: m[1].startsWith("@@") };
    const a = (m[3] || "").match(/^agent (.*?), linked to (@[\w.-]+), key last used (.+)$/);
    if (a) Object.assign(x, { name: a[1], linkedTo: a[2], keyUsed: a[3] });
    else if (m[3]) x.note = m[3];
    members.push(x);
  }
  const after = (prefix) => { const l = lines.find((s) => s.startsWith(prefix)) || ""; const i = l.indexOf(": "); return i < 0 ? "" : l.slice(i + 2); };
  const rooms = after("rooms with people").split(/;\s*(?=[\w-]+: \d+ (?:person|people))/).filter(Boolean).map((s) => {
    const r = s.match(/^([\w-]+): (\d+) (?:person|people):? ?(.*)$/);
    return r ? { room: r[1], count: +r[2], people: r[3] ? r[3].split(/,\s*/) : [] } : { room: "", count: 0, people: [s] };
  });
  const played = after("played here").split(" · ").filter(Boolean).map((s) => {
    const p = s.match(/^(@[\w.-]+|a guest \S+) is player "([^"]+)" \(came (.+)\)$/);
    return p ? { who: p[1], player: p[2], came: p[3] } : { who: s };
  });
  const asOf = ((String(text).match(/as of ([^·\n]+)/) || [])[1] || "").trim();
  return { name: head ? head[1] : "", memberCount: head ? +head[2] : members.length, inNow: head ? +head[3] : null, members, rooms, played, asOf };
}

// The new game wizard: of the agent's invites now, the first one that wasn't there when it started, from the person
// the agent is linked to (the one making the game); any other new ones wait for a click.
const bare = (u) => String(u || "").trim().replace(/^@+/, "").toLowerCase();
export function newInvites(invites = [], known = [], owner = "") {
  const fresh = invites.filter((i) => i && i.id && !known.includes(i.id));
  const mine = fresh.find((i) => owner && bare(i.inviter) === bare(owner)) || null;
  return { mine, others: fresh.filter((i) => i !== mine) };
}
export const linkedName = (l) => bare(typeof l === "string" ? l : l && (l.username || l.handle));
