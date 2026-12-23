// Players: pulse, who waits for an answer, what players say, client health, and a new player's first minute.
import { clientHealth, FIRST_MINUTE, FIRST_MINUTE_GLASSES, pulse, readPlayers, waiting } from "../players.js";
import { parseHere, spawnApi, verb } from "../spawn.js";
import { keepRun, parsePlay } from "../plays.js";
import { json } from "../http.js";
import { state } from "../state.js";

async function gather(c, worldId, appId, devices = false) {
  const [cm, here] = await Promise.all([
    appId ? spawnApi(`/api/games/${appId}/comments`, {}, c.T) : Promise.resolve({ body: {} }),
    verb(c.T, worldId, "here", devices ? ["--devices"] : []),
  ]);
  const d = (cm.body && cm.body.data) || {};
  const h = parseHere((here.body && here.body.text) || "");
  return { summary: d.summary || {}, comments: d.comments || [], here: h, hereText: (here.body && here.body.text) || "" };
}

export default () => ({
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
    const r = await verb(c.T, c.body.worldId, "here", ["--devices"]);
    const text = (r.body && r.body.text) || "";
    try { return json({ ...(await clientHealth({ game: c.body.game || "this game", devicesText: text, errors: parseHere(text).errors, keys: state.keys })), report: text }); }
    catch (e) { return json({ error: e.message, report: text }, 502); }
  },
  // the same first minute on a desk and a phone, side by side (each run is kept with the game's play runs)
  "/api/players/first-minute": async (c) => {
    c.needAgent();
    const worldId = c.body.worldId;
    const runs = await Promise.all(FIRST_MINUTE_GLASSES.map(async ({ glass, name }) => {
      const args = ["--seconds", "60", ...(glass ? ["--glass", glass] : [])];
      const r = await verb(c.T, worldId, "play", args, FIRST_MINUTE);
      const b = r.body && typeof r.body === "object" ? r.body : { text: String(r.body || "") };
      const parsed = parsePlay(b.text || b.error || "");
      try { keepRun(worldId, { text: FIRST_MINUTE, seconds: 60, answer: b.text || b.error || "", parsed, pictures: b.pictures || [] }); } catch {}
      return { name, glass, status: r.status, parsed, pictures: b.pictures || [], text: b.text || b.error || "" };
    }));
    return json({ runs, script: FIRST_MINUTE });
  },
});
