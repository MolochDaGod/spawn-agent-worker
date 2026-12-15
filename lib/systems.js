// Our systems: the free AI services, Grudge services and the Telegram agent fleet, their health, and asking them.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const BUILTIN = [
  { id: "legion", name: "Legion · GRUDA brain", group: "Free AI", url: "https://ai.grudge-studio.com/v1/health", keyEnv: "GRUDGE_AI_KEY", ask: "legion" },
  { id: "forge", name: "Forge free-ai", group: "Free AI", url: "https://forge.grudge-studio.com/api/free-ai/status", ask: "forge" },
  { id: "hermes", name: "Hermes executor (VPS)", group: "Free AI", url: "https://hermes-agent.0umigil.cserverhost.cloud/api/health", keyEnv: "HERMES_API_KEY", ask: "hermes" },
  { id: "ollama", name: "Ollama on this PC", group: "Free AI", url: "http://127.0.0.1:11434/api/tags", ask: "ollama", optional: true },
  { id: "catsot", name: "Grok builder worker", group: "Free AI", url: "https://grok-builder-agent.grudge.workers.dev/health" },
  { id: "n8n", name: "n8n workflows (VPS)", group: "Free AI", url: "https://n8n.0umigil.cserverhost.cloud/healthz" },
  { id: "gruda-router", name: "GRUDA AI router", group: "Grudge", url: "https://grudge-api-production-0d46.up.railway.app/api/ai/models", ask: "gruda" },
  { id: "grudge-api", name: "Grudge API", group: "Grudge", url: "https://api.grudge-studio.com/api/health" },
  { id: "cdn", name: "Grudge asset CDN", group: "Grudge", url: "https://assets.grudge-studio.com/" },
  { id: "spawn", name: "Spawn", group: "Spawn", url: "https://www.spawn.co/llms.txt" },
];

export async function check(sys, keys = {}) {
  const t0 = Date.now();
  const headers = {};
  if (sys.keyEnv && keys[sys.keyEnv]) headers.Authorization = `Bearer ${keys[sys.keyEnv]}`;
  try {
    const r = await fetch(sys.url, { headers, signal: AbortSignal.timeout(6000) });
    const text = (await r.text()).slice(0, 300);
    return { ok: r.ok, status: r.status, ms: Date.now() - t0, detail: r.ok ? summary(text) : text.replace(/\s+/g, " ").slice(0, 140) };
  } catch (e) {
    return { ok: false, status: 0, ms: Date.now() - t0, detail: e.name === "TimeoutError" ? "no answer in 6 s" : String(e.message || e).slice(0, 140) };
  }
}
function summary(text) {
  try { const j = JSON.parse(text); return ["status", "service", "version", "ok", "model"].filter((k) => j[k] != null).map((k) => `${k} ${j[k]}`).join(" · ") || "answers"; }
  catch { return "answers"; }
}

// the Telegram agent fleet (grudge-agent-bot/fleet): each agent, which env names it has (never values), and health
export async function fleet(dir) {
  const agentsDir = join(dir, "agents");
  if (!existsSync(agentsDir)) return { dir, found: existsSync(dir), agents: [], shared: [] };
  const names = (file) => existsSync(file) ? readFileSync(file, "utf8").split(/\r?\n/).map((l) => (l.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*\S/) || [])[1]).filter(Boolean) : [];
  const agents = await Promise.all(readdirSync(agentsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(agentsDir, d.name, "agent.json")))
    .map(async (d) => {
      const a = JSON.parse(readFileSync(join(agentsDir, d.name, "agent.json"), "utf8"));
      let health = "down";
      try { const r = await fetch(`http://127.0.0.1:${a.port}/health`, { signal: AbortSignal.timeout(1500) }); const j = await r.json(); health = r.ok && j.ok ? "up" : `answers ${r.status}`; } catch {}
      return { ...a, env: names(join(agentsDir, d.name, ".env")), health };
    }));
  return { dir, found: true, agents: agents.sort((a, b) => a.port - b.port), shared: names(join(dir, "shared.env")), pool: names(join(dir, "pool.env")).length };
}

// ask a free service one question, with the vault's key where it needs one
export async function ask(service, prompt, keys = {}, opts = {}) {
  const messages = [{ role: "user", content: prompt }];
  const post = async (url, body, headers = {}, ms = 90000) => {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
    const text = await r.text();
    return { status: r.status, text: pickText(text) };
  };
  switch (service) {
    case "gruda": return post("https://grudge-api-production-0d46.up.railway.app/api/ai/chat", { messages, page: "spawn-agent-worker", tier: opts.tier || "cheap", maxTokens: 800 });
    case "forge": return post("https://forge.grudge-studio.com/api/free-ai/chat?provider=grudge-ai", { messages, max_tokens: 800, page: "spawn-agent-worker" });
    case "legion": {
      if (!keys.GRUDGE_AI_KEY) return { status: 0, text: "Legion needs GRUDGE_AI_KEY: add it under Agents & keys." };
      const role = String(opts.role || "companion").replace(/[^a-z0-9_-]/gi, "") || "companion";
      return post(`https://ai.grudge-studio.com/v1/agents/${role}/chat`, { messages, page: "spawn-agent-worker", max_tokens: 800 }, { Authorization: `Bearer ${keys.GRUDGE_AI_KEY}` });
    }
    case "hermes": {
      if (!keys.HERMES_API_KEY) return { status: 0, text: "Hermes needs HERMES_API_KEY: add it under Agents & keys." };
      return post("https://hermes-agent.0umigil.cserverhost.cloud/api/chat", { message: prompt, model: "auto" }, { Authorization: `Bearer ${keys.HERMES_API_KEY}`, "x-internal-key": keys.HERMES_API_KEY });
    }
    case "ollama": return post("http://127.0.0.1:11434/api/chat", { model: opts.model || "qwen2.5:3b", messages, stream: false });
    default: return { status: 0, text: `no service ${service}` };
  }
}
// the words of an answer, whichever shape the service sends
export function pickText(raw) {
  try {
    const j = JSON.parse(raw);
    const t = j.text ?? j.reply ?? j.answer ?? j.response ?? j.output ?? j.message?.content ?? j.choices?.[0]?.message?.content ?? j.data?.text ?? j.result;
    return typeof t === "string" ? t : JSON.stringify(j, null, 2).slice(0, 4000);
  } catch { return raw.slice(0, 4000); }
}
