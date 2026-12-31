// Visits: an agent tests someone else's game as a player, then its review waits here for the person to post it.
import * as visits from "../visits.js";
import { playing, playOnce } from "../playtest.js";
import { lookAt } from "../everygame.js";
import { resolve } from "../owners.js";
import { isOurs, state } from "../state.js";
import { activity } from "../service.js";
import { json } from "../http.js";

const isPost = (c) => { if (c.req.method !== "POST") throw Object.assign(new Error("POST"), { status: 405 }); };
let running = ""; // the game an agent is visiting right now

export default (svc) => ({
  "/api/visits": async () => json({ visits: visits.listVisits().filter((v, i) => i < 60 || v.state === "waiting"), running }),
  "/api/visits/run": async (c) => {
    isPost(c);
    const address = visits.visitAddress(c.body.address);
    if (playing()) return json({ error: `A play test of ${playing().address} is running.` }, 409);
    c.needAgent();
    const agent = { handle: c.p.me.handle, token: c.T }, x = await resolve(address);
    if (!x) return json({ error: "Spawn doesn't know that game. Check the address." }, 404);
    running = address;
    (svc.track || ((f) => f()))(async () => {
      const report = await playOnce({ address, agent, seconds: 45 }), { mark } = await lookAt(address);
      const v = await visits.record({ report, agent: agent.handle, name: x.name, appId: x.appId, own: isOurs(x), mark });
      running = "";
      activity("visit", `${agent.handle} visited ${v.name}: ${v.ok ? (v.state === "waiting" ? "its review waits for you" : v.why) : v.problem}`, { game: address });
      svc.broadcast({ t: "visit", visit: v });
    }).catch((e) => { running = ""; svc.broadcast({ t: "visit", error: e.message, address }); });
    return json({ started: true, address });
  },
  "/api/visits/post": async (c) => {
    isPost(c);
    const v = visits.listVisits().find((x) => x.id === c.body.id), p = v && state.profiles.get(v.agent); // only the agent that went signs it
    const done = await visits.post({ id: c.body.id, words: c.body.words, token: p && p.token, resolve, ours: isOurs });
    activity("visit", `${done.agent}'s review of ${done.name} was posted`, { game: done.address });
    return json({ visit: done });
  },
  "/api/visits/file": async (c) => {
    const f = visits.visitFile(c.q.get("id"), c.q.get("name"));
    return f ? new Response(Bun.file(f), { headers: { "Cache-Control": "no-store" } }) : json({ error: "no such picture" }, 404);
  },
  "/api/visits/skip": async (c) => { isPost(c); return json({ visit: visits.skip(c.body.id) }); },
});
