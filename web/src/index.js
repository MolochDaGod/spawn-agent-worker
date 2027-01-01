// Spawn Agent Worker in the browser: spawn.grudge-studio.com. The page is static; /api/* runs here. Each account is its own
// Durable Object, which holds its agents' keys sealed and does the work, window open or not.
import { Account } from "./account.js";
import { Directory } from "./directory.js";
import { randomId, readSession, signSession } from "./seal.js";
export { Account, Directory };

const COOKIE = "__Host-saw";
const json = (body, status = 200, headers = {}) => Response.json(body, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers } });
const cookieOf = (req) => (req.headers.get("Cookie") || "").split(/;\s*/).find((c) => c.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1) || "";
const setCookie = (v, age = 90 * 86400) => ({ "Set-Cookie": `${COOKIE}=${v}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Lax` });

async function api(req, env) {
  const url = new URL(req.url), path = url.pathname.slice(4), post = req.method === "POST";
  if (!post && req.method !== "GET") return json({ error: "Not allowed." }, 405);
  // only this site's own page: another site can't send the header without asking first, and gets no answer to that
  if (req.headers.get("X-App") !== "spawn" || (post && req.headers.get("Origin") !== url.origin)) return json({ error: "Open the app at spawn.grudge-studio.com." }, 403);
  const { success } = await env.LIMIT.limit({ key: req.headers.get("CF-Connecting-IP") || "none" });
  if (!success) return json({ error: "That's a lot of requests. Wait a minute, then try again." }, 429);
  if (Number(req.headers.get("Content-Length") || 0) > 200_000) return json({ error: "That's too long." }, 413);
  const body = post ? await req.json().catch(() => ({})) : {};

  const dir = env.DIRECTORY.get(env.DIRECTORY.idFromName("main")), master = await dir.master();
  let session = await readSession(master, cookieOf(req)), headers = {};
  const account = (acct) => env.ACCOUNT.get(env.ACCOUNT.idFromName(acct));
  if (session && !(await account(session.acct).knows(session.epoch))) session = null; // signed out everywhere
  const openAs = async (acct) => { session = { acct, epoch: await account(acct).open(acct, master) }; headers = setCookie(await signSession(master, session)); };

  if (path === "/state" && !session) return json({ agents: [], games: [], cards: [], chat: [], activity: [], plays: {}, signedIn: [], spawnLogin: !!(await dir.loginAgent()), grudgeLogin: env.GRUDGE_LOGIN === "on" });
  if (path === "/logout") { if (body.everywhere && session) await account(session.acct).signOutEverywhere(); return json({ ok: true }, 200, setCookie("", 0)); }

  // ---------- sign-in: it opens the account this sign-in already has, and brings along agents added before signing in ----------
  const signIn = async (alias, who) => {
    const before = session && session.acct;
    // someone else signing in on a shared computer gets their own account, not the one that is open
    const acct = await dir.claim(alias, before && !(await account(before).has(who.by)) ? before : null);
    await openAs(acct);
    if (before && before !== acct) { const came = await account(before).handOver(); if (came.length) { await account(acct).adopt(came); await account(before).empty(); } }
    await account(acct).signedIn(who);
    return json({ ok: true, who }, 200, headers);
  };
  if (path === "/login/grudge" && post) {
    if (env.GRUDGE_LOGIN !== "on") return json({ error: "Grudge ID sign-in isn't switched on here yet." }, 503);
    const token = String(body.token || "");
    if (token.length < 20 || token.length > 4000) return json({ error: "That sign-in didn't come through. Try again." }, 400);
    const r = await fetch(`${env.GRUDGE_ID}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` }, redirect: "manual", signal: AbortSignal.timeout(15000) }).catch(() => null);
    const d = r && r.ok ? await r.json().catch(() => null) : null, u = d && (d.user || d), id = u && (u.grudgeId || u.id || u.userId);
    if (!id) return json({ error: r && r.status === 401 ? "That sign-in has run out. Try again." : "Grudge ID isn't answering right now. Your agents still work without it." }, 502);
    return signIn(`grudge:${id}`, { by: "Grudge ID", name: String(u.displayName || u.username || id).slice(0, 60) });
  }
  if (path === "/login/spawn/start" && post) {
    const s = await dir.startSpawn();
    if (s.off) return json({ error: "Spawn ID sign-in isn't switched on yet." }, 503);
    return s.busy ? json({ error: "Too many sign-ins are open. Try again in a few minutes." }, 503) : json(s);
  }
  if (path === "/login/spawn/check" && post) {
    const s = await dir.checkSpawn(body.secret);
    return s.status === "done" ? signIn(`spawn:${s.who.userId}`, { by: "Spawn ID", name: "@" + s.who.username, spawn: s.who.username }) : json(s);
  }

  if (path === "/agents/make" && post && !(await dir.mayMake(req.headers.get("CF-Connecting-IP") || "none"))) return json({ error: "That's a lot of new agents from here today. Try again tomorrow." }, 429);
  if (!session) await openAs(randomId()); // the first thing someone does opens an account for this browser
  const r = await account(session.acct).call(path, req.method, Object.fromEntries(url.searchParams), body);
  return json(r.body, r.status, headers);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    try { return await api(req, env); }
    catch (e) { console.error(JSON.stringify({ at: url.pathname, error: String(e && e.message).slice(0, 300) })); return json({ error: "Something went wrong here. Try again." }, 500); }
  },
};
