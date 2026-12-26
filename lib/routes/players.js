// Players: pulse, who waits for an answer, what players say, client health, and a new player's first minute.
import { clientHealth, FIRST_MINUTE, FIRST_MINUTE_GLASSES, pulse, readPlayers, waiting } from "../players.js";
import { parseHere, spawnApi, verb } from "../spawn.js";
import { keepRun, notPlayed, parsePlay } from "../plays.js";
import { json, spawnFail } from "../http.js";
import { state } from "../state.js";

// every review, page by page (Spawn hands them out with a cursor); 40 pages is far past any game here
async function allComments(c, appId) {
  let summary = {}, cursor = "";
  const out = new Map();
  for (let i = 0; i < 40; i++) {
    const r = await spawnApi(`/api/games/${appId}/comments${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`, {}, c.T);
    if (r.status !== 200) throw spawnFail(r, "to the reviews"); // not "no reviews": the numbers would lie
    const d = (r.body && r.body.data) || {};
    if (!i) summary = d.summary || {};
    for (const x of d.comments || []) out.set(x.id, x);
    if (!d.nextCursor || d.nextCursor === cursor) break;
    cursor = d.nextCursor;
  }
  return { summary, comments: [...out.values()] };
}
async function report(c, worldId, devices = false) {
  const r = await verb(c.T, worldId, "here", devices ? ["--devices"] : []);
  if (r.status !== 200) throw spawnFail(r, "to the error report");
  const text = (r.body && (r.body.text || r.body.error)) || "";
  return { text, here: parseHere(text) };
}
async function gather(c, worldId, appId) {
  const [cm, h] = await Promise.all([appId ? allComments(c, appId) : { summary: {}, comments: [] }, report(c, worldId)]);
  return { ...cm, here: h.here };
}

export default ({ track = (f) => f() } = {}) => ({
  "/api/players/pulse": async (c) => {
    c.needAgent();
    const worldId = c.q.get("worldId"), appId = c.q.get("appId");
    const g = await gather(c, worldId, appId);
    return json({ ...pulse({ summary: g.summary, stats: g.here.stats, comments: g.comments, errors: g.here.errors }), waiting: waiting(g.comments).slice(0, 40) });
  },
  "/api/players/read": async (c) => {
    c.needAgent();
    const g = await gather(c, c.body.worldId, c.body.appId);
    if (!g.comments.length) return json({ themes: [], replies: {}, next: [], note: "No player reviews yet." });
    try { return json(await readPlayers({ game: c.body.game || "this game", comments: g.comments, keys: state.keys })); }
    catch (e) { return json({ error: e.message }, 502); }
  },
  "/api/players/client": async (c) => {
    c.needAgent();
    const { text, here } = await report(c, c.body.worldId, true);
    try { return json({ ...(await clientHealth({ game: c.body.game || "this game", devicesText: text, errors: here.errors, keys: state.keys })), report: text }); }
    catch (e) { return json({ error: e.message, report: text }, 502); }
  },
  // the same first minute on a desk and a phone, side by side (each run is kept with the game's play runs)
  "/api/players/first-minute": async (c) => {
    c.needAgent();
    const worldId = c.body.worldId;
    const runs = await track(() => Promise.all(FIRST_MINUTE_GLASSES.map(async ({ glass, name }) => {
      const args = ["--seconds", "60", ...(glass ? ["--glass", glass] : [])];
      const r = await verb(c.T, worldId, "play", args, FIRST_MINUTE);
      const b = r.body && typeof r.body === "object" ? r.body : { text: String(r.body || "") };
      const parsed = parsePlay(b.text || b.error || "");
      try { keepRun(worldId, { text: FIRST_MINUTE, seconds: 60, answer: b.text || b.error || "", parsed, pictures: b.pictures || [] }); } catch {}
      return { name, glass, status: r.status, notPlayed: notPlayed(r.status, b, parsed), parsed, pictures: b.pictures || [], text: b.text || b.error || "" };
    })));
    return json({ runs, script: FIRST_MINUTE });
  },
});
