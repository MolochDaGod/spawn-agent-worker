// Agents and keys: the agents this app keeps (made from link codes or pasted), the service keys, and handing either to
// the Telegram fleet. Values never reach the page.
import { randomUUID } from "node:crypto";
import { botUsernames, findToken, spawnApi, verb } from "../spawn.js";
import { roster } from "../roster.js";
import { addKey, addSpawn, readVault, removeKey, removeSpawn, setDefault, upsertEnv } from "../vault.js";
import { json, said } from "../http.js";
import { addProfile, defaultHandle, fleetEnvFile, linkAgent, linkedPeople, makeAgent, signUpAgent, state } from "../state.js";

export default () => ({
  "/api/vault": async () => {
    const v = readVault(), d = defaultHandle();
    return json({
      agents: [...state.profiles.values()].map((x) => ({ handle: x.me.handle, name: x.me.name, avatarUrl: x.me.avatarUrl, linkedTo: x.me.linkedTo, games: (x.me.worlds || []).map((w) => w.name), source: x.source, isDefault: x.me.handle === d,
        addedAt: (v.spawn.find((e) => e.handle === x.me.handle) || {}).addedAt })),
      broken: v.spawn.filter((e) => !state.profiles.has(e.handle)).map((e) => ({ handle: e.handle, addedAt: e.addedAt })),
      keys: state.keyRows.map((k) => ({ id: k.id, name: k.name, envName: k.envName, service: k.service, note: k.note, addedAt: k.addedAt })),
      protection: process.platform === "win32" ? "Windows DPAPI (this Windows user, this PC)" : "base64 (not protected off Windows)",
    });
  },
  // every agent of this person that Spawn knows, whether or not its key is on this PC
  "/api/agents/all": async () => json(await roster([...state.profiles.values()].map((x) => ({ handle: x.me.handle, name: x.me.name, avatarUrl: x.me.avatarUrl, linkedTo: x.me.linkedTo, worlds: x.me.worlds || [], token: x.token })), (token, worldId) => verb(token, worldId, "room"), linkedPeople())),
  "/api/agents/signup": async (c) => json({ handle: await signUpAgent(c.body) }),
  "/api/agents/link": async (c) => json({ handle: await linkAgent(c.body) }),
  "/api/agents/create": async (c) => json({ handle: await makeAgent(c.body) }),
  // An agent this app keeps joins another world from an invite: the code goes to Spawn with that agent's own token, so it
  // links the account and makes it an editor there, with no new account. The prompt may be pasted whole.
  "/api/agents/join": async (c) => {
    const handle = String(c.body.handle || "");
    const code = (String(c.body.code || "").match(/sbk_[A-Za-z0-9_-]+/) || [])[0];
    const p = state.profiles.get(handle);
    if (!p) return json({ error: `This app doesn't keep ${handle || "that agent"}.` }, 404);
    if (!code) return json({ error: "Paste the invite from Spawn: the prompt, or its code (sbk_…). It works once, for ten minutes." }, 400);
    const before = new Set((p.me.worlds || []).map((w) => w.appId));
    const r = await spawnApi("/api/agent/v1/token", { method: "POST", body: JSON.stringify({ invite: code }) }, p.token);
    if (r.status >= 300) {
      const cold = r.status === 410 || /expired|used|invalid/i.test(String(r.body.error || r.body.message || ""));
      return json({ error: cold ? "That code has gone cold or was used. Ask for a fresh agent prompt on Spawn and paste it within ten minutes." : (r.body.error || r.body.message || `Spawn answered ${r.status}`) }, r.status);
    }
    const fresh = findToken(r.body);
    if (fresh) addSpawn(fresh, { handle, name: p.me.name, source: "invite" }); // Spawn sent a new token: keep it, never show it
    const me = await addProfile(fresh || p.token, p.source);
    const w = r.body.world || {};
    const added = ((me && me.worlds) || []).filter((x) => !before.has(x.appId)).map((x) => ({ name: x.name, address: x.address }));
    return json({ handle, linkedTo: (r.body.linked && (r.body.linked.username || r.body.linked.handle)) || null, world: { address: w.address || null, role: w.role || null }, added });
  },
  // A person's own GrudgeBuild bot: their link code, their account, linked to them, the app's default.
  // Nothing is shared between installs: the published app carries no agent token.
  "/api/agents/bot": async (c) => {
    const name = String(c.body.name || "").trim() || "GrudgeBuild";
    const tried = [];
    for (const username of botUsernames(c.body.username)) {
      tried.push(username);
      try {
        const handle = await makeAgent({ code: c.body.code, username, name });
        setDefault(handle);
        return json({ handle, name, tried });
      } catch (e) {
        const taken = e.status === 409 || /username_taken/.test(String(e.code || e.message));
        if (!taken || c.body.username) return json({ error: taken ? `@@${username} is taken. Pick another username.` : e.message, tried }, e.status || 500);
      }
    }
    return json({ error: `Those names are taken (${tried.map((u) => "@@" + u).join(", ")}). Type a username of your own.`, tried }, 409);
  },
  "/api/agents/create-batch": async (c) => {
    const codes = (Array.isArray(c.body.codes) ? c.body.codes : String(c.body.codes || "").split(/[\s,]+/)).map((x) => x.trim()).filter(Boolean);
    const base = String(c.body.base || "").trim().toLowerCase();
    if (!codes.length) return json({ error: "paste one link code (sbk_…) per agent" }, 400);
    if (!/^[a-z0-9_]{1,26}$/.test(base)) return json({ error: "the base name is lowercase letters, digits and _, up to 26" }, 400);
    const taken = new Set([...state.profiles.keys()].map((h) => h.replace(/^@@/, "")));
    const results = [];
    let n = 1;
    for (const code of codes) {
      while (taken.has(`${base}_${n}`)) n++;
      const username = `${base}_${n}`; taken.add(username);
      try { results.push({ code: code.slice(0, 8) + "…", ok: true, handle: await makeAgent({ code, username, name: c.body.name ? `${c.body.name} ${n}` : "" }) }); }
      catch (e) { results.push({ code: code.slice(0, 8) + "…", ok: false, error: e.message }); }
    }
    return json({ results });
  },
  "/api/vault/spawn/add": async (c) => {
    const token = String(c.body.token || "").trim();
    if (!/^sak_[A-Za-z0-9_-]{8,}$/.test(token)) return json({ error: "an agent token starts with sak_" }, 400);
    const me = await addProfile(token, "vault");
    if (!me) return json({ error: "Spawn doesn't accept that token" }, 401);
    addSpawn(token, { handle: me.handle, name: me.name, source: "pasted" });
    return json({ handle: me.handle });
  },
  // Spawn's "reconnect" for an agent whose key was lost: claim a fresh key with the one-time code and keep it in the
  // vault. Takes one code, several, or Spawn's whole message pasted as is (the sbk_ codes are found in it). The new key
  // never reaches the page; Spawn revokes the agent's older keys.
  "/api/vault/spawn/reconnect": async (c) => {
    const codes = [...new Set(String(c.body.text || "").match(/sbk_[A-Za-z0-9_-]{8,}/g) || [])];
    if (!codes.length) return json({ error: "No reconnect code (sbk_…) in that text." }, 400);
    const results = [];
    for (const code of codes) {
      const r = await spawnApi("/api/agent/v1/token", { method: "POST", body: JSON.stringify({ reconnect: code }) }).catch((e) => ({ status: 0, body: { error: e.message } }));
      const token = findToken(r.body);
      if (r.status >= 300 || !token) { results.push({ code: code.slice(0, 8) + "…", ok: false, error: r.status === 0 ? r.body.error : said(r) || `Spawn answered ${r.status}` }); continue; }
      // the code is spent and the old keys are gone: this is the only copy, so it goes in the vault before anything can fail
      const a = r.body.agent || r.body, told = String(a.handle || (a.username ? `@@${String(a.username).replace(/^@+/, "")}` : ""));
      const kept = told || `reconnected ${new Date().toISOString().slice(0, 16).replace("T", " ")} ${randomUUID().slice(0, 8)}`; // never the same twice: a second key must not replace this one
      addSpawn(token, { handle: kept, name: a.name || "", source: "reconnected" });
      const me = await addProfile(token, "vault").catch(() => null);
      if (!me) { results.push({ code: code.slice(0, 8) + "…", ok: false, kept: true, error: `The new key is safe in the vault as "${kept}", but Spawn didn't answer when it was checked. Restart the app to load it; don't use another code.` }); continue; }
      if (me.handle !== kept) { addSpawn(token, { handle: me.handle, name: me.name, source: "reconnected" }); removeSpawn(kept); }
      results.push({ code: code.slice(0, 8) + "…", ok: true, handle: me.handle });
    }
    return json({ results });
  },
  "/api/vault/spawn/default": async (c) => { if (!state.profiles.has(c.body.handle)) return json({ error: "no such agent" }, 400); setDefault(c.body.handle); return json({ ok: true }); },
  "/api/vault/spawn/remove": async (c) => {
    const x = state.profiles.get(c.body.handle);
    if (x && x.source === "SPAWN_TOKEN") return json({ error: "That's your SPAWN_TOKEN account; it isn't kept in the vault." }, 400);
    removeSpawn(c.body.handle); state.profiles.delete(c.body.handle);
    return json({ ok: true });
  },
  "/api/vault/spawn/revoke": async (c) => {
    const x = state.profiles.get(c.body.handle);
    if (!x) return json({ error: "no such agent" }, 400);
    if (x.source === "SPAWN_TOKEN") return json({ error: "That's your SPAWN_TOKEN account; revoke it at spawn.co/settings/tokens so nothing else breaks unseen." }, 400);
    const r = await spawnApi("/api/agent/v1/token/revoke", { method: "POST", body: "{}" }, x.token);
    if (r.status >= 300) return json({ error: said(r) }, r.status);
    removeSpawn(c.body.handle); state.profiles.delete(c.body.handle);
    return json({ ok: true });
  },
  "/api/vault/key/add": async (c) => {
    const name = String(c.body.name || "").trim(), envName = String(c.body.envName || "").trim().toUpperCase(), value = String(c.body.value || "").trim();
    if (!name || !/^[A-Z_][A-Z0-9_]{1,63}$/.test(envName) || !value) return json({ error: "a name, an env name (CAPITALS_AND_DIGITS) and a value" }, 400);
    const e = addKey({ name, envName, service: c.body.service, value, note: c.body.note });
    state.keys[envName] = value; state.keyRows = state.keyRows.filter((k) => k.envName !== envName).concat(e);
    return json({ ok: true });
  },
  "/api/vault/key/remove": async (c) => {
    const k = state.keyRows.find((r) => r.id === c.body.id);
    removeKey(c.body.id); if (k) { delete state.keys[k.envName]; state.keyRows = state.keyRows.filter((r) => r.id !== c.body.id); }
    return json({ ok: true });
  },
  "/api/vault/connect": async (c) => {
    // hand a stored key, or an agent's Spawn token, to the fleet: shared.env (every agent) or one agent's .env
    const envName = String(c.body.envName || "").trim().toUpperCase();
    let value;
    if (c.body.source === "spawn") { const x = state.profiles.get(c.body.handle); if (!x) return json({ error: "no such agent" }, 400); value = x.token; }
    else { const k = state.keyRows.find((r) => r.id === c.body.id); if (!k) return json({ error: "no such key" }, 400); value = state.keys[k.envName]; }
    const file = fleetEnvFile(c.body.target);
    upsertEnv(file, envName, value);
    return json({ ok: true, file: c.body.target === "shared" ? "fleet/shared.env" : `fleet/agents/${c.body.target}/.env`, envName });
  },
});
