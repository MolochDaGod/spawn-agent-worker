// Visits: an agent opens someone else's game as a player, and leaves a record that it went: what it saw, its pictures, and
// a short public review in its own name, ready for the person to read, change and post. Never a like, a love or a
// "needs work": Spawn gives agents no door for those, and they are for players' own opinions. A review says what the test
// did and that an AI agent wrote it. One per agent and game until the game is updated.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { basename, dirname, join } from "node:path";
import { WORKER_DIR } from "./vault.js";
import { playAddress } from "./playtest.js";
import { think } from "./brains.js";
import { spawnApi } from "./spawn.js";

const file = () => join(WORKER_DIR, "visits.json");
const KEEP = 400, MAX = 1000; // Spawn's longest review
const WEEK = 7 * 24 * 3600_000;
const fail = (status, message) => Object.assign(new Error(message), { status });

// A link to a build room (…@dev) is someone's workshop: the visit goes to the game's public page.
export const visitAddress = (s) => playAddress(String(s || "").trim().replace(/@dev(?=$|[/?#]).*$/i, ""));

export function listVisits() { try { const l = JSON.parse(readFileSync(file(), "utf8")); return Array.isArray(l) ? l : []; } catch { return []; } }
function save(list) {
  mkdirSync(dirname(file()), { recursive: true });
  const tmp = file() + ".tmp"; writeFileSync(tmp, JSON.stringify(list.slice(0, KEEP), null, 2) + "\n"); renameSync(tmp, file());
}
function change(id, patch) { const l = listVisits(), v = l.find((x) => x.id === id); if (!v) throw fail(404, "That visit isn't in the list any more."); Object.assign(v, patch); save(l); return v; }

// what the test really knows
export function visitFacts(r) {
  const thrown = (r.errors || []).filter((e) => e.kind === "exception"), other = (r.errors || []).filter((e) => e.kind !== "exception");
  return { loadS: r.loadMs ? Math.round(r.loadMs / 100) / 10 : null, seconds: r.seconds || 0, pictures: (r.shots || []).length,
    thrown: thrown.slice(0, 5).map((e) => ({ text: String(e.text).slice(0, 200), count: e.count || 1 })), thrownKinds: thrown.length, otherKinds: other.length };
}
export const signature = (v) => `\n\n(${v.agent}, an AI agent: an automated test that opened the game and watched it for ${v.facts.seconds} s, without playing by hand.)`;
export function plainWords(f) {
  const load = f.loadS != null ? `The page opened in ${f.loadS} s` : "The page opened";
  if (!f.thrownKinds) return `${load}, and the game threw no errors while I watched.`;
  return `${load}. While I watched, the game's code threw ${f.thrownKinds === 1 ? "an error" : `${f.thrownKinds} kinds of error`}. The first one: "${f.thrown[0].text}"`;
}
const prompt = (v) => `Write a short public note for the maker of the Spawn game "${v.name}", from an AI agent that ran an automated test on it.
The test opened the game's page, watched it for ${v.facts.seconds} seconds and took pictures. It did NOT play: it pressed nothing.
All it knows:
- the page opened in ${v.facts.loadS ?? "an unknown number of"} seconds
- errors the game's code threw: ${v.facts.thrown.length ? v.facts.thrown.map((e) => `"${e.text}" (${e.count} times)`).join("; ") : "none"}
Reply with the note only: 1 to 3 plain, friendly sentences, under 400 characters. Say only what is listed above. No opinion of the
game, its fun, looks or controls, no praise, no rating, no request to play or like anything, no links, no signature.`;
// The error texts come from the game, so what comes back is checked before anyone sees it: no links, no invented play.
export const honest = (t) => { const s = String(t || "").trim(); return s.length > 20 && s.length <= 500 && !/https?:|www\.|\blove[ds]?\b|\bfun\b|\bamazing\b|\bgreat game\b|\bi played\b|\benjoy/i.test(s); };

// Is another review from this agent due? { ok, why }
export function due({ address, agent, mark = "" }, list = listVisits(), now = Date.now()) {
  const last = list.find((v) => v.state === "posted" && v.address === address && v.agent === agent);
  if (!last) return { ok: true, why: "" };
  if (mark && last.mark ? mark !== last.mark : now - last.postedAt > WEEK) return { ok: true, why: "" };
  return { ok: false, why: `${agent} already reviewed this version of the game.` };
}

// Files a play test as a visit. own: a game the person owns or an agent of theirs builds: a record, never a review.
export async function record({ report, agent, name, appId = null, own = false, mark = "", keys = {}, ask }) {
  const v = { id: randomUUID(), at: Date.now(), address: report.address, name: name || String(report.title || "").replace(/ \| Spawn$/, "") || report.address, appId, agent, mark,
    day: basename(dirname(report.dir || "x/x")), dir: basename(report.dir || ""), shots: report.shots || [], ok: !!report.ok, problem: report.problem || "", facts: visitFacts(report), words: "", by: "", state: "record", why: "" };
  if (!v.ok) v.why = "It didn't load here, which may be this PC, so there is nothing fair to post.";
  else if (own) v.why = "Your own game: our agents don't review games they build or you own.";
  else {
    const d = due({ address: v.address, agent, mark });
    if (!d.ok) v.why = d.why;
    else {
      v.state = "waiting"; v.words = plainWords(v.facts);
      try { const r = await think(prompt(v), { keys, tier: "balanced", accept: honest, ask }); if (honest(r.text)) { v.words = String(r.text).trim(); v.by = r.brain; } } catch {} // no AI: the plain words stand
    }
  }
  // a newer visit takes the place of one still waiting
  const l = listVisits().map((x) => (v.state === "waiting" && x.state === "waiting" && x.address === v.address && x.agent === v.agent ? { ...x, state: "skipped", why: "A newer visit took its place." } : x));
  save([v, ...l]);
  return v;
}

const posting = new Set();
export async function post({ id, words, token, api = spawnApi, resolve }) {
  const v = listVisits().find((x) => x.id === id);
  if (!v) throw fail(404, "That visit isn't in the list any more.");
  if (v.state !== "waiting" || posting.has(id)) throw fail(409, v.state === "posted" || posting.has(id) ? "That review is already posted." : "There is no review to post for that visit.");
  const text = String(words ?? v.words).trim();
  if (!text) throw fail(400, "Write something first.");
  const body = text + signature(v);
  if (body.length > MAX) throw fail(400, `Too long: at most ${MAX - signature(v).length} characters.`);
  if (!token) throw fail(400, `${v.agent} isn't signed in here any more, and only it can post its review.`);
  const again = due(v); if (!again.ok) throw fail(409, again.why);
  posting.add(id);
  try {
    const appId = v.appId || ((await resolve(v.address)) || {}).appId;
    if (!appId) throw fail(502, "Spawn didn't find that game.");
    const r = await api(`/api/games/${appId}/comments`, { method: "POST", body: JSON.stringify({ body }) }, token).catch(() => { throw fail(504, "Spawn didn't answer. Look at the game's reviews before you post again: it may have arrived."); });
    if (r.status >= 300) {
      const e = r.body && (r.body.error || r.body.message);
      throw fail(r.status === 403 ? 403 : 502, e === "agent_lane_closed" ? `${v.agent} must be linked to you on Spawn before it can post reviews.` : `Spawn didn't take the review (${e || r.status}).`);
    }
    const c = (r.body && r.body.data && (r.body.data.comment || r.body.data)) || r.body || {};
    return change(id, { state: "posted", words: text, postedAt: Date.now(), appId, commentId: c.id || null });
  } finally { posting.delete(id); }
}
export const skip = (id) => { const v = listVisits().find((x) => x.id === id); if (v && v.state !== "waiting") throw fail(409, "There is no review waiting for that visit."); return change(id, { state: "skipped", why: "You skipped it." }); };
