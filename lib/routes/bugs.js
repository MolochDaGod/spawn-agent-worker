// Bugs: explain one error with the game's code, apply the fix on this PC, push it live (the person's click is the OK).
import { explain } from "../bugs.js";
import * as code from "../code.js";
import { spawnApi } from "../spawn.js";
import { json } from "../http.js";
import { state } from "../state.js";

export default () => {
  const ours = (c, worldId) => { try { return c.worldOf(String(worldId || "")); } catch { return null; } };
  return {
    "/api/bugs/explain": async (c) => {
      const e = c.body.error || {};
      if (!e.where && !e.what) return json({ error: "Which error?" }, 400);
      const error = { where: String(e.where || ""), what: String(e.what || ""), loads: String(e.loads || ""), devices: String(e.devices || ""), newest: String(e.newest || "") };
      // the code is on this PC only for games our agent builds (it can push there); otherwise advice without code
      const w = ours(c, c.body.worldId);
      let dir = null, logs = "", note = "";
      if (w) {
        const p = await code.pull(w, c.T, c.p.me.handle);
        if (p.ok) dir = p.dir; else note = p.out;
        const r = await spawnApi(`/api/sdk/v1/${encodeURIComponent(w.worldId)}/agent/logs`, {}, c.T).catch(() => null);
        if (r && r.status === 200) logs = JSON.stringify(r.body);
      }
      try {
        const out = await explain({ game: c.body.game || (w && w.address) || "this game", error, dir, logs, keys: state.keys });
        return json({ ...out, canPush: !!dir, note });
      } catch (err) { return json({ error: err.message }, 502); }
    },
    "/api/bugs/apply": async (c) => {
      const w = c.worldOf(String(c.body.worldId || "")), f = c.body.fix || {};
      const p = await code.pull(w, c.T, c.p.me.handle);
      if (!p.ok) return json({ error: p.out }, 502);
      try { code.edit(p.dir, f.path, f.find, f.replace); } catch (e) { return json({ error: e.message }, 409); }
      return json({ ok: true, diff: await code.diff(p.dir) });
    },
    "/api/bugs/push": async (c) => {
      const w = c.worldOf(String(c.body.worldId || ""));
      const r = await code.push(code.dirFor(w.worldId), String(c.body.message || "fix a bug players hit"), c.T, c.p.me.handle);
      return r.ok ? json({ ok: true, text: r.out }) : json({ error: r.out }, 502);
    },
    "/api/bugs/undo": async (c) => {
      const w = c.worldOf(String(c.body.worldId || ""));
      return json({ ok: true, text: await code.reset(code.dirFor(w.worldId)) });
    },
  };
};
