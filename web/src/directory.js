// One for the whole site: the key everything is sealed with, which sign-in belongs to which account, and the Spawn ID
// sign-in. Spawn has no sign-in for other sites, so a player proves who they are by sending a one-time code to our agent
// in Spawn's own chat; Spawn then says which account sent it.
import { DurableObject } from "cloudflare:workers";
import { b64, randomId, seal, unseal } from "./seal.js";
import { ok, spawn } from "./spawn.js";

const TTL = 10 * 60_000, LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O or 1/I/L: codes get typed by hand
const NAME = /^[A-Za-z0-9_-]{2,40}$/;

export class Directory extends DurableObject {
  async master() {
    let m = await this.ctx.storage.get("master");
    if (!m) { m = b64(crypto.getRandomValues(new Uint8Array(32))); await this.ctx.storage.put("master", m); }
    return m;
  }
  // the account a sign-in opens. A new sign-in joins the account already open in this browser, unless it has one.
  async claim(alias, current) {
    const had = await this.ctx.storage.get(`alias:${alias}`);
    if (had) return had;
    const acct = current || randomId();
    await this.ctx.storage.put(`alias:${alias}`, acct);
    return acct;
  }

  // new agents from one address in a day, so nobody makes them by the hundred. The address is kept only as a hash, for a day.
  async mayMake(ip) {
    const day = new Date().toISOString().slice(0, 10), h = b64(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${await this.master()}:${ip}`))).slice(0, 22);
    if ((await this.ctx.storage.get("day")) !== day) { const old = [...(await this.ctx.storage.list({ prefix: "made:" })).keys()]; for (let i = 0; i < old.length; i += 128) await this.ctx.storage.delete(old.slice(i, i + 128)); await this.ctx.storage.put("day", day); }
    const n = (await this.ctx.storage.get(`made:${h}`)) || 0;
    if (n >= 8) return false;
    await this.ctx.storage.put(`made:${h}`, n + 1); return true;
  }

  // ---------- Spawn ID ----------
  async loginAgent() { return (await this.ctx.storage.get("login")) || null; }
  async setLoginAgent(handle, token) { await this.ctx.storage.put("login", { handle, sealed: await seal(await this.master(), "login", token) }); }
  async renewLogin(handle, token) { const l = await this.loginAgent(); if (l && l.handle === handle) await this.setLoginAgent(handle, token); }
  async loginToken() { const l = await this.loginAgent(); return l ? unseal(await this.master(), "login", l.sealed) : ""; }

  async startSpawn() {
    const l = await this.loginAgent();
    if (!l) return { off: true };
    const open = await this.ctx.storage.list({ prefix: "code:" });
    for (const [k, p] of open) if (Date.now() - p.at > TTL) { await this.ctx.storage.delete(k); open.delete(k); }
    if (open.size >= 2000) return { busy: true };
    if (!l.opened) { ok(await spawn("/api/social/me", { token: await this.loginToken(), method: "PATCH", body: { messagesFrom: "anyone" } }), "to opening its messages"); await this.ctx.storage.put("login", { ...l, opened: true }); }
    const secret = randomId(32), code = [...crypto.getRandomValues(new Uint8Array(8))].map((n) => LETTERS[n % LETTERS.length]).join("");
    await this.ctx.storage.put(`code:${secret}`, { code, at: Date.now() });
    return { secret, code, handle: l.handle, url: `https://www.spawn.co/${l.handle}` };
  }
  async checkSpawn(secret) {
    const key = `code:${String(secret || "")}`;
    let p = await this.ctx.storage.get(key);
    if (!p || Date.now() - p.at > TTL) return { status: "expired" };
    if (!p.who && !p.problem) { await this.readInbox(); p = await this.ctx.storage.get(key); }
    if (!p) return { status: "expired" };
    if (!p.who && !p.problem) return { status: "waiting" };
    await this.ctx.storage.delete(key); // a finished sign-in is read once
    return p.problem ? { status: "refused", error: p.problem } : { status: "done", who: p.who };
  }
  // every waiting browser shares one read of the inbox
  readInbox() {
    if (this.reading) return this.reading;
    if (Date.now() - (this.readAt || 0) < 2500) return Promise.resolve();
    this.readAt = Date.now();
    return (this.reading = this.inbox().finally(() => { this.reading = null; }));
  }
  async inbox() {
    const open = [...(await this.ctx.storage.list({ prefix: "code:" }))].filter(([, p]) => !p.who && !p.problem && Date.now() - p.at < TTL);
    if (!open.length) return;
    const token = await this.loginToken(), since = Math.min(...open.map(([, p]) => p.at)) - 15000;
    const box = ok(await spawn(`/api/agent/v1/chat/inbox?limit=50&since=${since}`, { token }), "to reading messages");
    for (const t of box.threads || []) {
      if (t.kind !== "dm") continue;
      for (const line of [...(t.lines || []), ...(t.last ? [t.last] : [])]) {
        if (!line || line.retracted || !line.who) continue;
        const text = String(line.text || "").toUpperCase();
        const hit = open.find(([, p]) => !p.who && !p.problem && Number(line.at || 0) >= p.at - 15000 && new RegExp(`(^|[^A-Z0-9])${p.code}([^A-Z0-9]|$)`).test(text));
        if (!hit) continue;
        if (String(line.handle || "").startsWith("@@")) hit[1].problem = "That code came from an agent. Send it from your own Spawn account.";
        else {
          const r = ok(await spawn(`/api/social/who?persona=${encodeURIComponent(line.who)}`, { token }), "to who sent it");
          const x = (r.people || []).find((q) => q && q.persona === line.who);
          if (!x || !x.userId || !NAME.test(String(x.username || ""))) continue;
          hit[1].who = { userId: String(x.userId), username: String(x.username) };
        }
        await this.ctx.storage.put(hit[0], hit[1]);
      }
    }
  }
}
