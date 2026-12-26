// The player side of a game: how players are doing, who is waiting for an answer, what they keep saying, how the game
// runs on their devices, and what a brand-new player sees in their first minute. Everything here reads Spawn's own
// numbers and reviews; replies still go out only when the person presses Post.
import { think } from "./brains.js";

const jsonOf = (t) => { const s = String(t || ""), i = s.indexOf("{"), j = s.lastIndexOf("}"); if (i < 0 || j <= i) return null; try { return JSON.parse(s.slice(i, j + 1)); } catch { return null; } };
const answered = (c) => (c.replies || []).some((r) => r.byMaker || r.byBuilder);
const isReview = (c) => !c.byMaker && !c.byBuilder && String(c.body || "").trim();

// reviews from players that no maker or builder has answered, oldest first (the ones waiting longest)
export function waiting(comments = []) {
  return comments.filter((c) => isReview(c) && !answered(c)).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
}

// sum "N page loads" across error rows
// Spawn counts players and makers apart ("2 page loads by players, 1 page load by makers"): only players' count here, so
// an error only its maker hit warns about nobody.
export const playerLoads = (e) => {
  const t = String(e.loads || ""), m = t.match(/(\d+)\s+page loads?\s+by players/i);
  if (m) return +m[1];
  if (/by makers/i.test(t)) return 0;
  const n = t.match(/(\d+)/); return n ? +n[1] : 1;
};

export function pulse({ summary = {}, stats = {}, comments = [], errors = [] }) {
  const reviews = comments.filter(isReview);
  const played = reviews.map((c) => c.playedSeconds).filter((n) => Number.isFinite(n));
  const short = played.filter((n) => n < 60).length;
  const love = summary.loves ?? reviews.filter((c) => c.verdict === 1).length;
  const hate = summary.hates ?? reviews.filter((c) => c.verdict === -1).length;
  const wait = waiting(comments);
  errors = errors.filter((e) => playerLoads(e) > 0);
  const errLoads = errors.reduce((n, e) => n + playerLoads(e), 0);
  const phoneErr = errors.filter((e) => /phone|mobile|android|iphone|ios/i.test(e.devices)).length;
  const median = played.length ? played.sort((a, b) => a - b)[Math.floor(played.length / 2)] : null;
  const flags = [];
  if (wait.length) flags.push({ level: wait.length > 3 ? "bad" : "warn", text: `${wait.length} player review${wait.length === 1 ? " waits" : "s wait"} for an answer`, go: "answer" });
  if (errLoads) flags.push({ level: "bad", text: `code threw on ${errLoads} player page load${errLoads === 1 ? "" : "s"}${phoneErr ? `, ${phoneErr} kind${phoneErr === 1 ? "" : "s"} on phones` : ""}`, go: "errors" });
  if (played.length >= 3 && short / played.length >= 0.4) flags.push({ level: "warn", text: `${Math.round((100 * short) / played.length)}% of reviewers left within a minute: look at the first minute`, go: "first" });
  if (love + hate >= 3 && hate > love) flags.push({ level: "warn", text: `more "needs work" (${hate}) than "love" (${love})`, go: "themes" });
  const oldVersion = stats.live ? reviews.filter((c) => c.playedVersion && c.playedVersion !== stats.live).length : 0;
  return {
    numbers: { plays: summary.playCount ?? null, likes: summary.likeCount ?? stats.likes ?? null, reviews: reviews.length, love, hate,
      inNow: stats.inNow ?? null, live: stats.live || "", medianPlayed: median, waiting: wait.length, errorLoads: errLoads, oldVersion },
    flags,
  };
}

export function themesPrompt(game, comments) {
  const rows = comments.filter(isReview).slice(0, 80).map((c) => `[${c.id}] @${c.author?.username || "?"}${c.verdict === 1 ? " (love)" : c.verdict === -1 ? " (needs work)" : ""}${Number.isFinite(c.playedSeconds) ? `, played ${Math.round(c.playedSeconds / 60)} min` : ""}${answered(c) ? ", answered" : ""}: ${String(c.body).slice(0, 400)}`);
  return `You help the builder of the Spawn game ${game} listen to players. These are the players' reviews:

${rows.join("\n") || "(none)"}

Group them into themes and reply with ONE JSON object, nothing else:
{"themes": [{"name": "<3-6 words>", "kind": "bug|controls|confusing|difficulty|request|performance|praise",
   "ids": ["<review ids in this theme>"], "say": "<what these players are telling us, one sentence, in their terms>",
   "do": "<the concrete change to make in the game, one sentence: name the system or screen>"}],
 "replies": {"<id of each UNANSWERED review>": "<a warm, specific public reply from the builder, 1-2 sentences, under 300 characters; thank them, answer their point, say what changes if something will; never promise a date>"},
 "next": ["<the three most valuable changes for players, most valuable first>"]}
Rules: order themes by how many players they affect, then by how much they hurt. Only reply to unanswered reviews.`;
}

export async function readPlayers({ game, comments, keys, ask }) {
  const r = await think(themesPrompt(game, comments), { keys, tier: "balanced", accept: (t) => !!jsonOf(t)?.themes, ask });
  const out = jsonOf(r.text) || {};
  const open = new Set(waiting(comments).map((c) => c.id));
  const replies = {};
  for (const [id, text] of Object.entries(out.replies || {})) if (open.has(id) && text) replies[id] = String(text).slice(0, 500);
  return {
    themes: (out.themes || []).map((t) => ({ name: String(t.name || ""), kind: String(t.kind || ""), ids: (t.ids || []).map(String), count: (t.ids || []).length, say: String(t.say || ""), do: String(t.do || "") })),
    replies, next: (out.next || []).map(String).slice(0, 3), by: r.brain,
  };
}

export function clientPrompt(game, devicesText, errors) {
  return `You are a web game performance engineer. This is Spawn's report of how ${game} runs on players' devices
(browsers, devices, page loads, where the start waited) and the code that threw:

${String(devicesText || "(no device report)").slice(0, 5000)}

Errors: ${errors.map((e) => `${e.where}: ${e.what} (${e.loads}${e.devices ? ", " + e.devices : ""})`).join("\n") || "none"}

Reply with ONE JSON object, nothing else:
{"summary": "<how the game runs for players, one sentence>",
 "findings": [{"issue": "<what players feel, e.g. 'phones wait 9 s on a black screen'>", "who": "<which players/devices>",
   "evidence": "<the numbers from the report>", "fix": "<the concrete client-side change: name the asset, loader or system>",
   "effort": "small|medium|large", "task": "<a one-line instruction for an AI coding agent to make this fix in the game's code>"}]}
Rules: only findings the report supports; most players affected first; at most 6.`;
}

export async function clientHealth({ game, devicesText, errors, keys, ask }) {
  const r = await think(clientPrompt(game, devicesText, errors), { keys, tier: "balanced", accept: (t) => !!jsonOf(t)?.findings, ask });
  const out = jsonOf(r.text) || {};
  return { summary: String(out.summary || ""), findings: (out.findings || []).slice(0, 6).map((f) => ({ issue: String(f.issue || ""), who: String(f.who || ""), evidence: String(f.evidence || ""), fix: String(f.fix || ""), effort: String(f.effort || ""), task: String(f.task || "") })), by: r.brain };
}

// what a brand-new player gets: in the game, moving, no errors, on a desk and on a phone
export const FIRST_MINUTE = `// a new player's first minute
await clock.wait(3);
check("in the game within 3 s", !!having("player").find((t) => t.player === me));
await look("3 seconds in");
await clock.wait(12);
await look("15 seconds in");
await clock.wait(30);
check("still in the game after 45 s", !!having("player").find((t) => t.player === me));
await look("45 seconds in");`;
export const FIRST_MINUTE_GLASSES = [{ glass: "", name: "Desk" }, { glass: "phone", name: "Phone" }];
