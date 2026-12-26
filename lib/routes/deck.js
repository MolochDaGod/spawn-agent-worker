// The command deck: one task at a time, its steps streamed to every window, and the Approve cards it waits on.
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { runTask, parseSlash } from "../console.js";
import { understand } from "../intent.js";
import { redact } from "../redact.js";
import { brainStatus, NAMES, think } from "../brains.js";
import { parseReply } from "../console.js";
import { spawnApi } from "../spawn.js";
import { readSettings } from "../vault.js";
import { json } from "../http.js";
import { state } from "../state.js";

export default function deckRoutes(svc) {
  const { browser, broadcast } = svc;
  const log = [];   // the last events, for a window that opens (or reloads) mid-task
  let task = null;  // the one task running: { id, abort, approvals }
  const deck = (ev) => { const e = { ...ev, task: task && task.id, at: Date.now() }; log.push(e); if (log.length > 300) log.shift(); broadcast({ t: "console", ev: e }); };
  svc.deckBusy = () => !!task;
  // what works with no agent loaded: getting one (or getting its lost key back), and this PC's own checks
  const NO_AGENT = new Set(["reconnect_agent", "create_agent", "deps", "install", "gpu_check", "gpu_on", "systems", "show"]);
  const needsAgent = (text) => { const s = parseSlash(text), it = s || understand(text, {}); return !(it && (it.help || NO_AGENT.has(it.tool) || (it.say && /\b(reconnect|agents?|bot|help|what can you do|commands)\b/i.test(text)))); };

  return {
    "/api/console": async (c) => {
      if (c.req.method !== "POST") return json({ events: log, running: !!task });
      const text = String(c.body.text || "").trim();
      if (!text) return json({ error: "say what to do" }, 400);
      if (task) return json({ error: "A task is running: stop it first." }, 409);
      if (needsAgent(text)) c.needAgent();
      const handle = c.p ? c.p.me.handle : "no agent yet", mode = c.body.mode === "agent" ? "agent" : "admin", body = c.body;
      // "auto" (the default) finds a working AI by itself; a named one is tried first, then the rest
      const brain = ["auto", "gruda", "forge", "legion", "hermes", "ollama"].includes(body.brain) ? body.brain : "auto";
      const token = c.T;
      const t = task = { id: randomBytes(5).toString("hex"), abort: new AbortController(), approvals: new Map() };
      let meCache = null;
      const ctx = {
        mode, world: body.world || null, stepMode: !!body.stepMode, browser,
        handle: () => handle,
        token: () => token,
        app: (method, path, b) => svc.selfFetch(method, path, b, handle),
        me: async () => meCache || (meCache = (await ctx.app("GET", "/api/me")).body),
        think: async (prompt) => {
          // an answer that isn't a step counts as a miss, so a model that rambles hands over to the next one
          const r = await think(prompt, { prefer: brain, keys: state.keys, tier: "balanced", model: body.model, accept: (t) => !!parseReply(t) });
          if (r.tried.length) deck({ kind: "brain", brain: r.brain, name: NAMES[r.brain], skipped: r.tried.map((x) => `${NAMES[x.brain]}: ${x.why}`) });
          return { ...r, model: r.model ? `${NAMES[r.brain]} · ${r.model}` : NAMES[r.brain] };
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
      deck({ kind: "start", text: redact(text), mode, brain, as: handle });
      runTask(text, ctx, deck, t.abort.signal)
        .catch((e) => deck({ kind: "say", text: `Something broke: ${e.message || e}`, error: true }))
        .finally(() => { if (task === t) task = null; deck({ kind: "end" }); });
      return json({ ok: true, id: t.id });
    },
    // which AI services can think right now, and which one answered last (the deck's status chip)
    "/api/brains": async () => json({ brains: brainStatus(state.keys) }),
    // the game's script log, for the deck's logs tool
    "/api/code/logs": async (c) => {
      const w = c.worldOf(String(c.q.get("worldId") || ""));
      const r = await spawnApi(`/api/sdk/v1/${encodeURIComponent(w.worldId)}/agent/logs`, {}, c.T);
      return json(r.body, r.status);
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
