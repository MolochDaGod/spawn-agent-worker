// Auto AI connection: one "think" that finds a working brain on its own. The person used to pick one service in a
// menu; when it was down (or had no key) every deck task and helper reply failed with "<brain> answered 502". Now
// "auto" walks the services in order, skips ones that can't run here (no key, Ollama not installed) or failed in the
// last few minutes, falls through to the next on any failure, and remembers the one that answered so the next step
// goes straight to it. Picking a service by name still works: that one is tried first, then the rest.
import { ask } from "./systems.js";
import { redact } from "./redact.js";

export const ORDER = ["gruda", "forge", "legion", "hermes", "ollama"];
export const NAMES = { gruda: "GRUDA router", forge: "Forge", legion: "Legion", hermes: "Hermes", ollama: "Ollama (this PC)" };
const NEEDS = { legion: "GRUDGE_AI_KEY", hermes: "HERMES_API_KEY" };
const COOLDOWN = 5 * 60 * 1000;

const health = new Map(); // brain -> { okAt, failAt, why, ms }
let sticky = null;        // the last brain that answered

export function brainStatus(keys = {}) {
  return ORDER.map((id) => {
    const h = health.get(id) || {};
    const key = NEEDS[id];
    return { id, name: NAMES[id], needs: key || null, keyReady: key ? !!keys[key] : true,
      okAt: h.okAt || null, failAt: h.failAt || null, why: h.why || "", ms: h.ms || null,
      cooling: !!(h.failAt && Date.now() - h.failAt < COOLDOWN && !(h.okAt > h.failAt)), current: sticky === id };
  });
}

// the order to try: the named brain (or the last one that answered), then the rest; keyless ones dropped
export function chain(prefer, keys = {}, now = Date.now()) {
  const first = prefer && prefer !== "auto" ? prefer : sticky;
  const list = [...new Set([first, ...ORDER].filter((b) => ORDER.includes(b)))].filter((b) => !NEEDS[b] || keys[NEEDS[b]]);
  const cool = (b) => { const h = health.get(b); return h && h.failAt && now - h.failAt < COOLDOWN && !(h.okAt > h.failAt); };
  // cooling brains are skipped until their five minutes are over. Two exceptions: the one the person picked by name, and
  // when nothing else is left (then trying them beats answering nothing)
  const named = prefer && prefer !== "auto" ? prefer : null;
  const ready = list.filter((b) => b === named || !cool(b));
  return ready.length ? ready : list;
}

const usable = (r) => r && r.status >= 200 && r.status < 300 && String(r.text || "").trim() && !/^no service /.test(r.text);

/**
 * @param {string} prompt
 * @param {{ prefer?: string, keys?: object, tier?: string, model?: string, accept?: (text: string) => boolean, ask?: Function }} opts
 *   accept: an answer that fails this (e.g. not parseable JSON) counts as a miss and the next brain is asked.
 * @returns {Promise<{ status: number, text: string, brain: string, model?: string, tried: { brain: string, why: string }[] }>}
 */
export async function think(prompt, opts = {}) {
  const { keys = {}, prefer, accept } = opts;
  const tried = [];
  prompt = redact(prompt, { named: false }); // a key or code someone pasted, or one in a game's log, never reaches an AI service
  for (const brain of chain(prefer, keys)) {
    const t0 = Date.now();
    let r = null, why = "";
    try { r = await (opts.ask || ask)(brain, prompt, keys, { tier: opts.tier || "balanced", model: opts.model }); }
    catch (e) { why = e.name === "TimeoutError" ? "no answer in time" : String(e.message || e).slice(0, 120); }
    if (!why && !usable(r)) why = r ? (r.status ? `answered ${r.status}` : String(r.text || "no answer").slice(0, 120)) : "no answer";
    if (!why && accept && !accept(r.text)) why = "answered, but not in the shape asked for";
    if (!why) {
      health.set(brain, { ...(health.get(brain) || {}), okAt: Date.now(), ms: Date.now() - t0, why: "" });
      sticky = brain;
      return { ...r, brain, tried };
    }
    health.set(brain, { ...(health.get(brain) || {}), failAt: Date.now(), why });
    if (sticky === brain) sticky = null;
    tried.push({ brain, why });
  }
  const err = new Error(tried.length
    ? `no AI answered: ${tried.map((t) => `${NAMES[t.brain]} ${t.why}`).join("; ")}`
    : "no AI service can run here: add GRUDGE_AI_KEY or HERMES_API_KEY, or start Ollama");
  err.tried = tried;
  throw err;
}

export function _reset() { health.clear(); sticky = null; }
