// The command deck: one task at a time, its steps streamed to every window, and the Approve cards it waits on.
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { runTask } from "../console.js";
import { ask } from "../systems.js";
import { readSettings } from "../vault.js";
import { json } from "../http.js";
import { state } from "../state.js";

export default function deckRoutes(svc) {
  const { browser, broadcast } = svc;
  const log = [];   // the last events, for a window that opens (or reloads) mid-task
  let task = null;  // the one task running: { id, abort, approvals }
  const deck = (ev) => { const e = { ...ev, task: task && task.id, at: Date.now() }; log.push(e); if (log.length > 300) log.shift(); broadcast({ t: "console", ev: e }); };
  svc.deckBusy = () => !!task;

  return {
    "/api/console": async (c) => {
      if (c.req.method !== "POST") return json({ events: log, running: !!task });
      const text = String(c.body.text || "").trim();
      if (!text) return json({ error: "say what to do" }, 400);
      if (task) return json({ error: "A task is running: stop it first." }, 409);
      c.needAgent();
      const handle = c.p.me.handle, mode = c.body.mode === "agent" ? "agent" : "admin", body = c.body;
      const brain = ["gruda", "forge", "legion", "hermes", "ollama"].includes(body.brain) ? body.brain : "gruda";
      const t = task = { id: randomBytes(5).toString("hex"), abort: new AbortController(), approvals: new Map() };
      let meCache = null;
      const ctx = {
        mode, world: body.world || null, stepMode: !!body.stepMode, browser,
        handle: () => handle,
        app: (method, path, b) => svc.selfFetch(method, path, b, handle),
        me: async () => meCache || (meCache = (await ctx.app("GET", "/api/me")).body),
        think: async (prompt) => {
          const r = await ask(brain, prompt, state.keys, { tier: "balanced", model: body.model });
          if (r.status >= 400) throw new Error(`${brain} answered ${r.status}: ${String(r.text).slice(0, 200)}`);
          return r;
        },
        approve: (card) => new Promise((done) => {
          const id = randomBytes(5).toString("hex");
          t.approvals.set(id, done);
          t.abort.signal.addEventListener("abort", () => done(false), { once: true });
          deck({ kind: "approve", id, ...card, as: card.tool === "click" || card.tool === "key" ? browser.status().identity : handle });
          // nobody has the window open: say so where the person is (the Approve itself stays in the window)
          if (svc.onApproval) svc.onApproval({ tool: card.tool, text: card.text, as: handle });
        }),
        ui: (x) => broadcast({ t: "ui", ...x }),
        fleetDir: () => resolve(readSettings().fleetDir),
      };
      deck({ kind: "start", text, mode, brain, as: handle });
      runTask(text, ctx, deck, t.abort.signal)
        .catch((e) => deck({ kind: "say", text: `Something broke: ${e.message || e}`, error: true }))
        .finally(() => { if (task === t) task = null; deck({ kind: "end" }); });
      return json({ ok: true, id: t.id });
    },
    "/api/console/approve": async (c) => {
      const r = task && task.approvals.get(String(c.body.id));
      if (!r) return json({ error: "nothing is waiting on that" }, 404);
      task.approvals.delete(String(c.body.id)); r(!!c.body.yes);
      deck({ kind: "answered", id: String(c.body.id), yes: !!c.body.yes });
      return json({ ok: true });
    },
    "/api/console/stop": async () => { if (task) { task.abort.abort(); deck({ kind: "say", text: "Stopping…" }); } return json({ ok: true }); },
    "/api/console/clear": async () => { if (!task) log.length = 0; return json({ ok: true }); },
  };
}
