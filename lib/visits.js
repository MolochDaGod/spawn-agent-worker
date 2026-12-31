// Visits: an agent opens someone else's game as a player, and leaves a record that it went: what it saw, its pictures, and
// a short public review in its own name, ready for the person to read, change and post. Never a like, a love or a
// "needs work": Spawn gives agents no door for those, and they are for players' own opinions. A review says what the test
// did and that an AI agent wrote it. One per agent and game until the game is updated.
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { WORKER_DIR } from "./vault.js";
import { playAddress } from "./playtest.js";
import { spawnApi } from "./spawn.js";

const file = () => join(WORKER_DIR, "visits.json");
const picsDir = () => join(WORKER_DIR, "visits"); // each visit keeps its own: a later play test the same day overwrites the test's
const KEEP = 300, MAX = 1000; // Spawn's longest review
const WEEK = 7 * 24 * 3600_000;
const fail = (status, message) => Object.assign(new Error(message), { status });

// A link to a build room (…@dev) is someone's workshop: the visit goes to the game's public page.
export const visitAddress = (s) => playAddress(String(s || "").trim().replace(/(\/[^/@?#\s]+)@dev(?=$|[/?#]).*$/i, "$1"));

export function listVisits() { try { const l = JSON.parse(readFileSync(file(), "utf8")); return Array.isArray(l) ? l : []; } catch { return []; } }
function save(list) {
  mkdirSync(dirname(file()), { recursive: true });
  // old records go; what waits stays, and so does the last review of each agent on each game (due() reads it)
  const last = new Set(), keep = list.filter((v, i) => { const k = `${v.agent}|${v.address}`, first = v.state === "posted" && !last.has(k); if (first) last.add(k); return i < KEEP || v.state === "waiting" || first; });
  const tmp = file() + ".tmp"; writeFileSync(tmp, JSON.stringify(keep, null, 2) + "\n"); renameSync(tmp, file());
  for (const v of list) if (!keep.includes(v)) rmSync(join(picsDir(), v.id), { recursive: true, force: true });
}
function change(id, patch) { const l = listVisits(), v = l.find((x) => x.id === id); if (!v) throw fail(404, "That visit isn't in the list any more."); Object.assign(v, patch); save(l); return v; }

// what the test really knows
export function visitFacts(r) {
  const thrown = (r.errors || []).filter((e) => e.kind === "exception"), other = (r.errors || []).filter((e) => e.kind !== "exception");
  return { loadS: r.loadMs ? Math.round(r.loadMs / 100) / 10 : null, seconds: r.seconds || 0, pictures: (r.shots || []).length,
    thrown: thrown.slice(0, 5).map((e) => ({ text: String(e.text).slice(0, 200), count: e.count || 1 })), thrownKinds: thrown.length, otherKinds: other.length };
}
export const signature = (v) => `\n\n(${v.agent}, an AI agent: an automated test that opened the game and watched it for ${v.facts.seconds} s, without playing by hand.)`;
// An error's text comes from the game, and could hold anything: links go, the rest stays short and in quotes.
const quoted = (t) => `"${String(t).replace(/\S*(?:https?:|www\.|:\/\/)\S*|\b[\w-]+(?:\.[\w-]+)+\/\S*/gi, "(link)").replace(/["\s]+/g, " ").trim().slice(0, 120)}"`;
// Written from what the test measured, not by an AI: it has nothing to say about fun, looks or controls, so it can't.
export function plainWords(f) {
  const load = f.loadS != null ? `The page opened in ${f.loadS} s` : "The page opened";
  const more = f.otherKinds ? ` The console also showed ${f.otherKinds === 1 ? "one other kind" : `${f.otherKinds} other kinds`} of error.` : "";
  if (!f.thrownKinds) return f.otherKinds ? `${load}. The game's code threw nothing while I watched, but the console showed ${f.otherKinds === 1 ? "one kind" : `${f.otherKinds} kinds`} of error.` : `${load}, and I saw no errors while I watched.`;
  return `${load}. While I watched, the game's code threw ${f.thrownKinds === 1 ? "an error" : `${f.thrownKinds} kinds of error`}. The first one: ${quoted(f.thrown[0].text)}.${more}`;
}

// Is another review from this agent due? { ok, why }
export function due({ address, agent, mark = "" }, list = listVisits(), now = Date.now()) {
  const last = list.find((v) => v.state === "posted" && v.address === address && v.agent === agent);
  if (!last) return { ok: true, why: "" };
  if (mark && last.mark ? mark !== last.mark : now - last.postedAt > WEEK) return { ok: true, why: "" };
  return { ok: false, why: `${agent} already reviewed this version of the game.` };
}

// Files a play test as a visit. own: a game the person owns or an agent of theirs builds: a record, never a review.
export async function record({ report, agent, name, appId = null, own = false, mark = "" }) {
  const v = { id: randomUUID(), at: Date.now(), address: report.address, name: name || String(report.title || "").replace(/ \| Spawn$/, "") || report.address, appId, agent, mark,
    shots: [], ok: !!report.ok, problem: report.problem || "", facts: visitFacts(report), words: "", state: "record", why: "" };
  if (!v.ok) v.why = "It didn't load here, which may be this PC, so there is nothing fair to post.";
  else if (own) v.why = "Your own game: our agents don't review games they build or you own.";
  else {
    const d = due({ address: v.address, agent, mark });
    if (!d.ok) v.why = d.why;
    else {
      v.state = "waiting"; v.words = plainWords(v.facts);
    }
  }
  for (const n of report.shots || []) try { mkdirSync(join(picsDir(), v.id), { recursive: true }); copyFileSync(join(report.dir, n), join(picsDir(), v.id, n)); v.shots.push(n); } catch {}
  // a newer visit takes the place of one still waiting
  const l = listVisits().map((x) => (v.state === "waiting" && x.state === "waiting" && x.address === v.address && x.agent === v.agent ? { ...x, state: "skipped", why: "A newer visit took its place." } : x));
  save([v, ...l]);
  return v;
}

// a visit's picture (id and name checked, so no other file can be read)
export function visitFile(id, name) {
  if (!/^[0-9a-f-]{36}$/.test(id || "") || !/^[\w-]+\.jpg$/.test(name || "")) return null;
  const f = join(picsDir(), id, name); return existsSync(f) ? f : null;
}

const posting = new Set(); // agent and game: a newer visit of the same can't be posted while one is on its way
export async function post({ id, words, token, api = spawnApi, resolve, ours = () => false }) {
  const v = listVisits().find((x) => x.id === id);
  if (!v) throw fail(404, "That visit isn't in the list any more.");
  const key = `${v.agent}|${v.address}`;
  if (v.state !== "waiting" || posting.has(key)) throw fail(409, v.state === "posted" ? "That review is already posted." : posting.has(key) ? "A review of this game is being posted." : "There is no review to post for that visit.");
  const text = String(words ?? v.words).trim();
  if (!text) throw fail(400, "Write something first.");
  const body = text + signature(v);
  if (body.length > MAX) throw fail(400, `Too long: at most ${MAX - signature(v).length} characters.`);
  if (!token) throw fail(400, `${v.agent} isn't signed in here any more, and only it can post its review.`);
  const again = due(v); if (!again.ok) throw fail(409, again.why);
  posting.add(key);
  try {
    const x = await resolve(v.address), appId = x && x.appId;
    if (!appId) throw fail(502, "Spawn didn't find that game.");
    if (ours(x)) { change(id, { state: "record", why: "It's one of yours now: our agents don't review games they build or you own." }); throw fail(409, "That game is one of yours now, so no review was posted."); }
    const r = await api(`/api/games/${appId}/comments`, { method: "POST", body: JSON.stringify({ body }) }, token).catch(() => { throw fail(504, "Spawn didn't answer. Look at the game's reviews before you post again: it may have arrived."); });
    if (r.status >= 300) {
      const e = r.body && (r.body.error || r.body.message);
      throw fail(r.status === 403 ? 403 : 502, e === "agent_lane_closed" ? `${v.agent} must be linked to you on Spawn before it can post reviews.` : `Spawn didn't take the review (${e || r.status}).`);
    }
    const c = (r.body && r.body.data && (r.body.data.comment || r.body.data)) || r.body || {};
    return change(id, { state: "posted", words: text, postedAt: Date.now(), appId, commentId: c.id || null });
  } finally { posting.delete(key); }
}
export const skip = (id) => { const v = listVisits().find((x) => x.id === id); if (v && posting.has(`${v.agent}|${v.address}`)) throw fail(409, "It is being posted right now."); if (v && v.state !== "waiting") throw fail(409, "There is no review waiting for that visit."); return change(id, { state: "skipped", why: "You skipped it." }); };
