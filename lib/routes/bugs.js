// Bugs: explain one error with the game's code, apply the fix on this PC, push it live (the person's click is the OK).
import { explain } from "../bugs.js";
import * as code from "../code.js";
import { spawnApi } from "../spawn.js";
import { json } from "../http.js";
import { state } from "../state.js";

import { readFileSync, writeFileSync } from "node:fs";

const applied = new Map(); // "<worldId>|<path>" -> [{ find, replace, before, after }]: what each card changed, so Undo takes back only that
export default ({ track = (f) => f() } = {}) => {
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
      try {
        const file = code.inside(p.dir, f.path), before = readFileSync(file, "utf8");
        code.edit(p.dir, f.path, f.find, f.replace);
        const k = `${w.worldId}|${f.path}`; applied.set(k, [...(applied.get(k) || []), { find: f.find, replace: f.replace, before, after: readFileSync(file, "utf8") }].slice(-20));
      } catch (e) { return json({ error: e.message }, 409); }
      return json({ ok: true, diff: await code.diff(p.dir) });
    },
    "/api/bugs/push": async (c) => {
      const w = c.worldOf(String(c.body.worldId || ""));
      const r = await track(() => code.push(code.dirFor(w.worldId), String(c.body.message || "fix a bug players hit"), c.T, c.p.me.handle));
      return r.ok ? json({ ok: true, text: r.out }) : json({ error: r.out }, 502);
    },
    // takes back this one fix; other fixes and the deck's edits in the same clone stay (code_reset drops everything)
    "/api/bugs/undo": async (c) => {
      const w = c.worldOf(String(c.body.worldId || "")), f = c.body.fix || {}, dir = code.dirFor(w.worldId), k = `${w.worldId}|${f.path}`;
      if (!f.path) return json({ error: "Which fix?" }, 400);
      const list = applied.get(k) || [], i = list.findLastIndex((x) => x.find === f.find && x.replace === f.replace);
      try {
        const file = code.inside(dir, f.path);
        if (i >= 0 && readFileSync(file, "utf8") === list[i].after) writeFileSync(file, list[i].before); // nothing touched the file since
        else { // it changed since: turn just this piece back, found by the lines around it (a deletion left no text of its own)
          // the place must be the only one like it, both right after the fix and now: otherwise it could land in a look-alike
          let near = f.replace, back = f.find;
          if (i >= 0) {
            const { before, after, find, replace } = list[i], p = before.indexOf(find), now = readFileSync(file, "utf8");
            const cut = (t, from, to) => t.slice(Math.max(0, from), to), once = (t, x) => x && t.split(x).length === 2;
            const n = [120, 40, 0].find((n) => { const x = cut(after, p - n, p + replace.length + n); return once(after, x) && once(now, x); });
            if (n === undefined) throw new Error("the lines around it changed since");
            near = cut(after, p - n, p + replace.length + n); back = cut(before, p - n, p + find.length + n);
          }
          code.edit(dir, f.path, near, back);
        }
      } catch (e) { return json({ error: `This fix can't be taken back on its own (${e.message}). The deck's code_reset drops every unpushed change.` }, 409); }
      if (i >= 0) applied.set(k, list.filter((_, n) => n !== i));
      return json({ ok: true, text: `undone in ${f.path}` });
    },
  };
};
