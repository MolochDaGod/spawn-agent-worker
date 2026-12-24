// Systems & AI, settings, the Telegram fleet, asking a free service, and GitHub.
import { resolve } from "node:path";
import { ask, check, fleet } from "../systems.js";
import { think } from "../brains.js";
import { deps } from "../deps.js";
import { lastGpu } from "../gpu.js";
import { gitKind } from "../code.js";
import { readSettings, writeSettings } from "../vault.js";
import * as github from "../github.js";
import { json } from "../http.js";
import { state, systemsList } from "../state.js";

// every system's health, with gh's sign-in as one more row
export async function systemsHealth() {
  const rows = await Promise.all(systemsList().map(async (s) => ({ ...s, keyReady: s.keyEnv ? !!state.keys[s.keyEnv] : null, ...(await check(s, state.keys)) })));
  rows.push({ id: "github", name: "GitHub (gh sign-in)", group: "Studio", local: true, ...(await github.signedIn()) });
  // this PC's tools: optional, so a missing one is a hint, not an outage
  for (const d of await deps()) rows.push({ id: `dep-${d.id}`, name: d.name, group: "This PC", local: true, optional: true, ok: d.ok, status: d.ok ? 200 : 0,
    detail: d.ok ? d.version : `not installed: ${d.why}`, why: d.ok ? "" : d.winget ? `Ask the command deck: install ${d.id}  (winget install ${d.winget})` : "Install App Installer from the Microsoft Store." });
  const g = lastGpu();
  rows.push(g ? { id: "dep-webgpu", name: "WebGPU (graphics)", group: "This PC", local: true, ok: g.ok, status: g.ok ? 200 : 0, detail: g.line + (g.driver ? ` · driver ${g.driver}` : ""), why: g.fix, safe: !!g.safe }
    : { id: "dep-webgpu", name: "WebGPU (graphics)", group: "This PC", local: true, optional: true, ok: false, status: 0, detail: "not checked yet", why: "Systems → Check GPU, or ask the deck: gpu_check" });
  rows.push({ id: "dep-code", name: "Game code tools", group: "This PC", local: true, ok: true, status: 200, detail: `on ${gitKind()}` });
  return rows;
}

export default () => ({
  "/api/systems": async () => json(await systemsHealth()),
  "/api/systems/add": async (c) => {
    const name = String(c.body.name || "").trim(), u = String(c.body.url || "").trim();
    if (!name || !/^https?:\/\/[^\s]+$/.test(u)) return json({ error: "a name and an http(s) health address" }, 400);
    const s = readSettings(); s.systems = [...(s.systems || []), { id: "c" + Date.now().toString(36), name, url: u, group: String(c.body.group || "Ours").slice(0, 24) }]; writeSettings(s);
    return json({ ok: true });
  },
  "/api/systems/remove": async (c) => { const s = readSettings(); s.systems = (s.systems || []).filter((x) => x.id !== c.body.id); writeSettings(s); return json({ ok: true }); },
  "/api/settings": async (c) => {
    if (c.req.method === "POST") {
      const s = readSettings();
      if (c.body.fleetDir) s.fleetDir = String(c.body.fleetDir);
      if (c.body.owners !== undefined) {
        const names = (Array.isArray(c.body.owners) ? c.body.owners : String(c.body.owners).split(/[\s,]+/)).map((u) => String(u).trim().replace(/^@+/, "").toLowerCase()).filter(Boolean);
        const bad = names.find((u) => !/^[a-z0-9_-]{1,40}$/.test(u));
        if (bad) return json({ error: `not a Spawn username: ${bad}` }, 400);
        s.owners = [...new Set(names)].slice(0, 20);
      }
      writeSettings(s); return json(s);
    }
    return json(readSettings());
  },
  "/api/fleet": async () => json(await fleet(resolve(readSettings().fleetDir))),
  "/api/ask": async (c) => {
    const prompt = String(c.body.prompt || "").trim();
    if (!prompt) return json({ error: "ask something" }, 400);
    const t0 = Date.now();
    const service = String(c.body.service || "auto");
    if (service === "auto") {
      try { const r = await think(prompt.slice(0, 4000), { keys: state.keys, model: c.body.model }); return json({ ...r, service: r.brain, ms: Date.now() - t0 }); }
      catch (e) { return json({ status: 0, text: e.message, ms: Date.now() - t0 }); }
    }
    const r = await ask(service, prompt.slice(0, 4000), state.keys, { role: c.body.role, model: c.body.model });
    return json({ ...r, ms: Date.now() - t0 });
  },
  "/api/github": async () => json(await github.overview()),
});
