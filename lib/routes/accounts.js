// Accounts: the agents this app can act as, the default one's profile, and the overview of everything they touch.
import { spawnApi } from "../spawn.js";
import { json } from "../http.js";
import { defaultHandle, publicMe, state } from "../state.js";
import { overview } from "../overview.js";

export default () => ({
  "/api/profiles": async () => {
    const d = defaultHandle();
    return json([...state.profiles.values()].map((x) => ({ handle: x.me.handle, name: x.me.name, avatarUrl: x.me.avatarUrl, linkedTo: x.me.linkedTo, games: (x.me.worlds || []).length, source: x.source, isDefault: x.me.handle === d })));
  },
  "/api/me": async (c) => {
    c.needAgent();
    const r = await spawnApi("/api/agent/v1/me", {}, c.T);
    if (r.status !== 200) return json(r.body, r.status);
    c.p.me = r.body;
    return json(publicMe(r.body));
  },
  "/api/overview": async (c) => json(await overview({ fresh: c.q.get("fresh") === "1" })),
});
