// One person's account: their agents (keys sealed), the helper's chat, and Autopilot, which goes on with the window closed.
// Nothing public happens on its own: replies, chat lines and publishing wait here as cards until the person presses the button.
import { DurableObject } from "cloudflare:workers";
import { botUsernames, findToken, linkedName, parseHere, parseRoom } from "../../lib/readers.js";
import { roster } from "../../lib/roster.js";
import { parsePlay, notPlayed } from "../../lib/playtext.js";
import { pulse, readPlayers, waiting, FIRST_MINUTE } from "../../lib/players.js";
import { redact } from "../../lib/redact.js";
import { seal, unseal } from "./seal.js";
import { fail, isId, ok, said, spawn, verb } from "./spawn.js";
import { helper } from "./helper.js";

const HALF_HOUR = 30 * 60_000, DAY = 864e5, MAX_AGENTS = 30;
const AUTO = { on: true, invites: true, reviews: true, daily: true };
const clean = (s, n) => String(s ?? "").replace(/\r/g, "").trim().slice(0, n);

export class Account extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.cache = new Map(); }
  get(k, d) { return this.ctx.storage.get(k).then((v) => (v === undefined ? d : v)); }
  put(k, v) { return this.ctx.storage.put(k, v); }
  // read, change, write as one step: two things at once (two tabs, or Autopilot and a tap) never undo each other
  change(k, d, fn) { const run = (this.queue || Promise.resolve()).then(async () => { const v = await this.get(k, d), n = await fn(v); if (n !== undefined) await this.put(k, n); return n; }); this.queue = run.catch(() => {}); return run; }
  agentRows(fn) { return this.change("agents", [], fn); }

  // ---------- sessions and sign-ins ----------
  async open(acct, master) { await this.ctx.storage.put({ acct, master }); let e = await this.get("epoch"); if (!e) { e = 1; await this.put("epoch", e); } return e; }
  async knows(epoch) { return (await this.get("epoch")) === epoch; }
  async has(by) { return (await this.get("ids", [])).some((x) => x.by === by); }
  async signedIn(who) { const ids = (await this.get("ids", [])).filter((x) => x.by !== who.by); await this.put("ids", [...ids, { ...who, at: Date.now() }]); }
  async signOutEverywhere() { await this.put("epoch", (await this.get("epoch", 1)) + 1); }
  // agents added before signing in move to the signed-in account; an account someone signs in to keeps its own
  async handOver() { return (await this.get("ids", [])).length ? [] : this.agents(); }
  // kept as they are, without asking Spawn: these may be the only copies of the keys. Only then is the old account emptied.
  async adopt(agents) {
    const [acct, master] = [await this.get("acct"), await this.get("master")], rows = await Promise.all(agents.map(async ({ token, ...a }) => ({ ...a, sealed: await seal(master, acct, token) })));
    await this.agentRows((have) => [...have.filter((h) => !rows.some((r) => r.handle === h.handle)), ...rows]);
    if (rows.length && !(await this.get("def"))) await this.put("def", rows[0].handle);
    await this.wake();
  }
  async empty() { await this.ctx.storage.deleteAlarm(); await this.ctx.storage.deleteAll(); }

  // ---------- agents ----------
  async agents() {
    const [rows, acct, master] = [await this.get("agents", []), await this.get("acct"), await this.get("master")];
    return Promise.all(rows.map(async (a) => ({ ...a, token: await unseal(master, acct, a.sealed) })));
  }
  async keep(token, source) {
    const r = await spawn("/api/agent/v1/me", { token });
    if (r.status === 401) throw fail(401, "Spawn doesn't accept that key any more. Reconnect the agent instead.");
    const me = ok(r, "to who the agent is");
    if (!me.handle || (me.actorClass && me.actorClass !== "agent")) throw fail(400, "That key belongs to a person, not an agent.");
    const sealed = await seal(await this.get("master"), await this.get("acct"), token);
    const row = { handle: me.handle, name: me.name || "", avatarUrl: me.avatarUrl || "", linkedTo: linkedName(me.linkedTo), source: source || "", addedAt: Date.now(), broken: false, sealed,
      worlds: (me.worlds || []).map((w) => ({ name: w.name, address: String(w.address || "").replace(/^\/+/, ""), worldId: w.worldId, appId: w.appId, standing: w.standing })) };
    await this.agentRows((rows) => {
      const old = rows.find((a) => a.handle === me.handle);
      if (!old && rows.length >= MAX_AGENTS) throw fail(400, `An account holds up to ${MAX_AGENTS} agents.`);
      return old ? rows.map((a) => (a === old ? { ...row, source: source || old.source, addedAt: old.addedAt } : a)) : [...rows, row];
    });
    if (!(await this.get("def"))) await this.put("def", row.handle);
    await this.wake();
    return row;
  }
  // a key spent or made once goes in before anything else can fail: it's the only copy
  async keepNew(token, handle, name, source) {
    try { return await this.keep(token, source); }
    catch {
      const row = { handle, name, avatarUrl: "", linkedTo: "", source, addedAt: Date.now(), broken: false, worlds: [], sealed: await seal(await this.get("master"), await this.get("acct"), token) };
      await this.agentRows((rows) => [...rows.filter((a) => a.handle !== handle), row]); if (!(await this.get("def"))) await this.put("def", handle);
      await this.wake(); return row;
    }
  }
  async refresh() {
    const list = await this.agents();
    await Promise.all(list.map(async (a) => {
      try { await this.keep(a.token); }
      catch (e) { if (e.status === 401) await this.agentRows((rows) => rows.map((x) => (x.sealed === a.sealed ? { ...x, broken: true } : x))); }
    }));
  }
  async agent(handle) {
    const list = (await this.agents()).filter((a) => !a.broken), def = await this.get("def");
    const a = list.find((x) => x.handle === handle) || (handle ? null : list.find((x) => x.handle === def) || list[0]);
    if (!a) throw fail(400, list.length ? "That agent isn't connected here." : "Make an agent first. It takes one tap.");
    return a;
  }
  // an agent that builds the game, the default one first
  async builder(worldId) {
    const def = await this.get("def"), list = (await this.agents()).filter((a) => !a.broken).sort((a, b) => (b.handle === def) - (a.handle === def));
    for (const a of list) { const w = a.worlds.find((x) => x.worldId === worldId); if (w) return { a, w }; }
    throw fail(400, "None of your agents builds that game.");
  }
  async games() {
    const out = new Map();
    for (const a of await this.get("agents", [])) if (!a.broken) for (const w of a.worlds) { if (!w.worldId) continue; const g = out.get(w.worldId) || { ...w, agents: [] }; g.agents.push(a.handle); out.set(w.worldId, g); }
    return [...out.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  }

  // ---------- what happened, and what waits for a yes ----------
  async log(kind, text, more = {}) { await this.change("activity", [], (l) => [{ at: Date.now(), kind, text: redact(clean(text, 400)), ...more }, ...l].slice(0, 150)); }
  async addCard(card) {
    const c = { id: crypto.randomUUID(), at: Date.now(), ...card }; let added = true;
    await this.change("cards", [], (l) => { if (card.key && l.some((x) => x.key === card.key)) { added = false; return undefined; } return [c, ...l].slice(0, 60); });
    return added ? c : null;
  }

  async comments(token, appId, pages = 3) {
    let summary = {}, cursor = ""; const all = new Map();
    for (let i = 0; i < pages; i++) {
      const d = ok(await spawn(`/api/games/${appId}/comments${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`, { token }), "to the reviews").data || {};
      if (!i) summary = d.summary || {};
      for (const x of d.comments || []) all.set(x.id, x);
      if (!d.nextCursor || d.nextCursor === cursor) break;
      cursor = d.nextCursor;
    }
    return { summary, comments: [...all.values()] };
  }
  async report(token, worldId) { const r = await verb(token, worldId, "here"); return parseHere(String((r.status === 200 && r.body.text) || "")); }

  // ---------- every call from the page ----------
  async call(path, method, q, b) {
    const h = ROUTES[`${method} ${path}`];
    if (!h) return { status: 404, body: { error: "That isn't part of the app." } };
    if (Date.now() - (await this.get("seenAt", 0)) > 36e5) { await this.put("seenAt", Date.now()); await this.wake(); } // back after a while: Autopilot goes on
    try { return { status: 200, body: (await h.call(this, q, b || {})) ?? { ok: true } }; }
    catch (e) {
      if (e && e.status) return { status: e.status, body: { error: redact(e.message) } };
      console.error(JSON.stringify({ path, error: redact(String(e && e.message)).slice(0, 300) }));
      return { status: 502, body: { error: /no AI/.test(String(e && e.message)) ? "The free AI is busy right now. Try again in a minute." : "That didn't work. Try again." } };
    }
  }

  // ---------- Autopilot ----------
  async wake() { const s = { ...AUTO, ...(await this.get("auto", {})) }; if (s.on && !(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + 60_000); }
  async alarm() {
    const s = { ...AUTO, ...(await this.get("auto", {})) };
    if (!s.on || !(await this.get("agents", [])).length) return;
    if (Date.now() - (await this.get("seenAt", 0)) > 21 * DAY) { await this.log("pause", "Autopilot paused: you hadn't opened the app for three weeks. It goes on when you're back."); return; }
    await this.ctx.storage.setAlarm(Date.now() + HALF_HOUR); // set first: one bad round never ends the rest
    try { await this.round(s); } catch (e) { console.error(JSON.stringify({ at: "round", error: redact(String(e && e.message)).slice(0, 300) })); }
  }
  async round(s) {
    await this.refresh();
    const agents = (await this.agents()).filter((a) => !a.broken), found = [];
    if (s.invites) for (const a of agents) {
      // only from the person the agent belongs to; anyone else's invite waits for a yes
      const r = await spawn("/api/invites", { token: a.token });
      for (const i of (r.status === 200 && r.body.invites) || []) {
        if (!isId(i.id)) continue;
        if (a.linkedTo && linkedName(i.inviter) === a.linkedTo) {
          const y = await spawn(`/api/invites/${i.id}/accept`, { token: a.token, method: "POST", body: {} });
          if (y.status >= 200 && y.status < 300) { found.push(1); await this.log("invite", `${a.handle} joined ${i.appName || "your game"}`); await this.keep(a.token).catch(() => {}); }
        } else await this.addCard({ key: `invite:${i.id}`, kind: "invite", agent: a.handle, inviteId: i.id, title: `${i.appName || "A game"} invites ${a.handle}`, text: `From @${linkedName(i.inviter)}. Accepting makes your agent a builder there.` });
      }
    }
    const games = await this.games(), turn = (await this.get("turn", 0)) % Math.max(1, games.length), seen = await this.get("seen", {});
    const batch = [...games.slice(turn), ...games.slice(0, turn)].slice(0, 8);
    if (s.reviews) for (const g of batch) {
      if (!isId(g.appId)) continue;
      const { a } = await this.builder(g.worldId), c = await this.comments(a.token, g.appId, 1).catch(() => null);
      if (!c) continue;
      const open = waiting(c.comments), fresh = open.filter((x) => !(seen[g.appId] || []).includes(x.id)).slice(0, 5);
      if (!fresh.length) continue;
      const draft = await readPlayers({ game: g.name, comments: fresh, keys: {} }).catch(() => null);
      if (!draft) continue; // the AI was busy: the next round tries these again
      seen[g.appId] = [...fresh.map((x) => x.id), ...(seen[g.appId] || [])].slice(0, 300);
      await this.log("review", `${fresh.length} new review${fresh.length === 1 ? "" : "s"} on ${g.name}`, { game: g.worldId });
      for (const x of fresh) if (draft.replies[x.id]) await this.addCard({ key: `reply:${x.id}`, kind: "reply", worldId: g.worldId, appId: g.appId, parentId: x.id, title: `Reply on ${g.name}`, quote: `@${x.author?.username || "a player"}: ${clean(x.body, 300)}`, text: draft.replies[x.id] });
    }
    await this.put("seen", seen); await this.put("turn", turn + batch.length);
    const last = await this.get("playedAt", 0);
    if (s.daily && games.length && Date.now() - last > DAY) {
      await this.put("playedAt", Date.now());
      const n = await this.get("playTurn", 0), pick = [0, 1, 2].map((i) => games[(n + i) % games.length]).filter((g, i, l) => l.indexOf(g) === i);
      await this.put("playTurn", n + pick.length);
      for (const g of pick) await this.check(g.worldId).catch((e) => this.log("play", `${g.name}: ${e.message}`, { game: g.worldId }));
    }
  }
  // plays the game's first minute as Spawn's own test player
  async check(worldId) {
    const { a, w } = await this.builder(worldId), r = await verb(a.token, worldId, "play", ["--seconds", "60"], FIRST_MINUTE);
    const text = String(r.body.text || r.body.error || ""), p = parsePlay(text), not = notPlayed(r.status, r.body, p);
    const out = { at: Date.now(), name: w.name, ok: !not && p.ok, held: p.held, total: p.total, failed: p.failed.slice(0, 10), threw: p.threw.slice(0, 10), note: not || "" };
    await this.change("plays", {}, (all) => ({ ...all, [worldId]: out }));
    await this.log("play", not ? `${w.name} couldn't be played: ${not}` : p.ok ? `${w.name} plays fine: ${p.held ?? 0} of ${p.total ?? 0} checks held` : `${w.name} has a problem: ${[...p.failed, ...p.threw][0] || "a check failed"}`, { game: worldId, bad: !out.ok && !not });
    return out;
  }
}

const gameOf = async (self, worldId) => { if (!worldId) throw fail(400, "Pick a game first."); return self.builder(worldId); };
const code = (t) => (String(t || "").match(/sbk_[A-Za-z0-9_-]{8,}/) || [])[0];

const ROUTES = {
  async "GET /state"() {
    const rows = await this.get("agents", []), login = await this.env.DIRECTORY.get(this.env.DIRECTORY.idFromName("main")).loginAgent();
    return { agents: rows.map(({ sealed, ...a }) => ({ ...a, worlds: a.worlds.length })), def: await this.get("def", ""), signedIn: (await this.get("ids", [])).map(({ by, name }) => ({ by, name })), games: await this.games(), cards: await this.get("cards", []),
      activity: (await this.get("activity", [])).slice(0, 60), auto: { ...AUTO, ...(await this.get("auto", {})) }, nextAt: await this.ctx.storage.getAlarm(), plays: await this.get("plays", {}), chat: await this.get("chat", []), spawnLogin: !!login, grudgeLogin: this.env.GRUDGE_LOGIN === "on", loginAgent: login ? login.handle : "", studio: this.isStudio(rows) };
  },
  async "POST /refresh"() { await this.refresh(); },

  // ---------- agents ----------
  async "GET /agents/all"() { return roster(await this.agents(), (token, worldId) => verb(token, worldId, "room"), this.isStudio(await this.get("agents", [])) ? STUDIO : []); },
  async "POST /agents/make"(_q, b) {
    const name = clean(b.name, 60) || "GrudgeBuild", sbk = code(b.code), day = new Date().toISOString().slice(0, 10), made = await this.get("made", {});
    if (made.day === day && made.n >= 5) throw fail(429, "That's five new agents today. Try again tomorrow.");
    if (b.username && !/^[a-z0-9_]{1,30}$/.test(String(b.username).trim().toLowerCase())) throw fail(400, "A username is lowercase letters, digits and _, up to 30.");
    let r;
    for (const username of botUsernames(b.username)) {
      r = await spawn(sbk ? "/api/agent/v1/token" : "/api/agent/v1/signup", { method: "POST", body: sbk ? { invite: sbk, username, name } : { username, name } });
      const token = findToken(r.body);
      if (r.status < 300 && token) { await this.put("made", { day, n: (made.day === day ? made.n : 0) + 1 }); const a = await this.keepNew(token, `@@${username}`, name, sbk ? "link code" : "signed up here"); await this.log("agent", `${a.handle} is ready`); return { handle: a.handle }; }
      if (r.status !== 409) break;
    }
    throw fail(r.status >= 400 ? r.status : 502, r.status === 409 ? "That name is taken. Try another." : said(r, "with no agent"));
  },
  async "POST /agents/link"(_q, b) {
    const a = await this.agent(b.handle), c = code(b.code), to = clean(b.username, 41).replace(/^@+/, "");
    if (!c) throw fail(400, "Paste the agent prompt from your game's Code page on Spawn.");
    if (!/^[A-Za-z0-9_-]{2,40}$/.test(to)) throw fail(400, "Type your own Spawn username.");
    ok(await spawn("/api/agent/v1/link-request", { token: a.token, method: "POST", body: { toUsername: to, code: c } }), "to the link");
    await this.keep(a.token); await this.log("agent", `${a.handle} now belongs to @${to}`);
  },
  async "POST /agents/join"(_q, b) {
    const a = await this.agent(b.handle), c = code(b.code);
    if (!c) throw fail(400, "Paste the agent prompt from the game's Code page on Spawn.");
    const r = ok(await spawn("/api/agent/v1/token", { token: a.token, method: "POST", body: { invite: c } }), "to the invite"), t = findToken(r);
    await (t ? this.keepNew(t, a.handle, a.name, a.source) : this.keep(a.token)); await this.log("agent", `${a.handle} joined a game`);
  },
  async "POST /agents/reconnect"(_q, b) {
    const codes = [...new Set(String(b.text || "").match(/sbk_[A-Za-z0-9_-]{8,}/g) || [])].slice(0, 10);
    if (!codes.length) throw fail(400, "There's no reconnect code in that. It starts with sbk_.");
    const out = [];
    for (const c of codes) {
      const r = await spawn("/api/agent/v1/token", { method: "POST", body: { reconnect: c } }), t = findToken(r.body);
      if (r.status >= 300 || !t) { out.push({ ok: false, error: r.status === 0 || r.status >= 500 ? said(r) : "That code is used or too old. Press reconnect on Spawn again and paste the new message within ten minutes." }); continue; }
      const x = r.body.agent || r.body, a = await this.keepNew(t, x.handle || (x.username ? `@@${String(x.username).replace(/^@+/, "")}` : `reconnected-${Date.now()}`), x.name || "", "reconnected");
      await this.env.DIRECTORY.get(this.env.DIRECTORY.idFromName("main")).renewLogin(a.handle, t); // its old key just stopped working
      out.push({ ok: true, handle: a.handle }); await this.log("agent", `${a.handle} is connected again`);
    }
    return { results: out };
  },
  async "POST /agents/default"(_q, b) { await this.put("def", (await this.agent(b.handle)).handle); },
  async "POST /agents/forget"(_q, b) { const rows = await this.agentRows((l) => l.filter((a) => a.handle !== b.handle)); if ((await this.get("def")) === b.handle) await this.put("def", rows[0] ? rows[0].handle : ""); },

  // ---------- one game ----------
  async "GET /game"(q) {
    const { a, w } = await gameOf(this, q.worldId);
    const [c, here, room] = await Promise.all([isId(w.appId) ? this.comments(a.token, w.appId).catch(() => null) : null, this.report(a.token, w.worldId), verb(a.token, w.worldId, "room")]);
    const cm = c || { summary: {}, comments: [] };
    return { game: w, pulse: pulse({ summary: cm.summary, stats: here.stats, comments: cm.comments, errors: here.errors }), waiting: waiting(cm.comments).slice(0, 30).map(review), reviews: cm.comments.slice(0, 40).map(review), noReviews: !c, errors: here.errors.slice(0, 20), room: parseRoom(String((room.status === 200 && room.body.text) || "")), play: (await this.get("plays", {}))[w.worldId] || null };
  },
  async "POST /game/drafts"(_q, b) {
    const { a, w } = await gameOf(this, b.worldId), c = await this.comments(a.token, w.appId);
    if (!c.comments.length) return { themes: [], replies: {}, next: [] };
    const r = await readPlayers({ game: w.name, comments: c.comments, keys: {} });
    return { themes: r.themes, replies: r.replies, next: r.next };
  },
  async "POST /game/reply"(_q, b) {
    const { a, w } = await gameOf(this, b.worldId), text = clean(b.text, 500);
    if (!text || !isId(b.parentId)) throw fail(400, "Write the reply first.");
    ok(await spawn(`/api/games/${w.appId}/comments`, { token: a.token, method: "POST", body: { body: text, parentId: b.parentId } }), "to the reply");
    await this.log("reply", `${a.handle} answered a player on ${w.name}`, { game: w.worldId });
    await this.change("cards", [], (l) => l.filter((c) => c.parentId !== b.parentId));
  },
  async "GET /game/chat"(q) { const { a, w } = await gameOf(this, q.worldId); return ok(await spawn(`/api/agent/v1/chat/room?world=${encodeURIComponent(w.address)}&limit=50`, { token: a.token }), "to the chat"); },
  async "POST /game/chat"(_q, b) { const { a, w } = await gameOf(this, b.worldId), text = clean(b.text, 500); if (!text) throw fail(400, "Write something first."); ok(await spawn("/api/agent/v1/chat/room", { token: a.token, method: "POST", body: { world: w.address, text } }), "to the line"); },
  async "GET /game/savi"(q) { const { a, w } = await gameOf(this, q.worldId); return ok(await spawn(`/api/agent/v1/chat/savi?world=${encodeURIComponent(w.address)}`, { token: a.token }), "to Savi's chat"); },
  async "POST /game/check"(_q, b) { await gameOf(this, b.worldId); return this.check(b.worldId); },
  async "POST /game/new"(_q, b) {
    const a = await this.agent(b.handle), name = clean(b.name, 80);
    if (!name) throw fail(400, "Give the game a name.");
    const r = ok(await spawn("/api/agent/v1/games", { token: a.token, method: "POST", body: { name, idempotencyKey: crypto.randomUUID() } }), "to the new game");
    await this.keep(a.token); await this.log("game", `${a.handle} made ${name}`);
    return { playUrl: r.playUrl || "", worldId: r.worldId || "" };
  },
  async "POST /game/publish"(_q, b) {
    const { a, w } = await gameOf(this, b.worldId), words = clean(b.words, 2000);
    if (!words) throw fail(400, "Say what's in the game, or what changed.");
    // Spawn wants a description the first time and what changed after that. A published game says "live v…".
    const r = await verb(a.token, w.worldId, "here"), text = String((r.status === 200 && r.body.text) || "");
    if (!text) throw fail(502, "Spawn didn't say whether this game is out yet. Try again in a minute.");
    ok(await spawn(`/api/games/${w.appId}/publish`, { token: a.token, method: "POST", body: parseHere(text).stats.live ? { changelog: words } : { description: words }, ms: 120000 }), "to the publish");
    await this.log("publish", `${w.name} was published by ${a.handle}`, { game: w.worldId });
  },

  // ---------- cards, Autopilot, the helper ----------
  async "POST /card/yes"(_q, b) {
    let c; // taken off the list first, so a second tap or another tab can't send it twice; it comes back if Spawn says no
    await this.change("cards", [], (l) => { c = l.find((x) => x.id === b.id); return l.filter((x) => x.id !== b.id); });
    if (!c) throw fail(404, "That one is already done.");
    const text = b.text === undefined ? c.text : b.text, go = (r, more) => ROUTES[`POST ${r}`].call(this, {}, { worldId: c.worldId, ...more });
    try {
      if (c.kind === "reply") await go("/game/reply", { parentId: c.parentId, text });
      else if (c.kind === "say") await go("/game/chat", { text });
      else if (c.kind === "publish") await go("/game/publish", { words: text });
      else if (c.kind === "new") await go("/game/new", { name: text });
      else if (c.kind === "invite") { const a = await this.agent(c.agent); ok(await spawn(`/api/invites/${c.inviteId}/accept`, { token: a.token, method: "POST", body: {} }), "to the invite"); await this.keep(a.token); await this.log("invite", `${a.handle} accepted an invite`); }
    } catch (e) { await this.change("cards", [], (l) => [c, ...l]); throw e; }
  },
  async "POST /card/no"(_q, b) { await this.change("cards", [], (l) => l.filter((x) => x.id !== b.id)); },
  async "POST /auto"(_q, b) {
    const s = { ...AUTO, ...(await this.get("auto", {})) };
    for (const k of Object.keys(AUTO)) if (typeof b[k] === "boolean") s[k] = b[k];
    await this.put("auto", s); if (s.on) await this.wake(); else await this.ctx.storage.deleteAlarm();
    return s;
  },
  async "POST /auto/now"() {
    if (Date.now() - (await this.get("ranAt", 0)) < 5 * 60_000) throw fail(429, "It looked a moment ago. Try again in a few minutes.");
    await this.put("ranAt", Date.now()); await this.round({ ...AUTO, ...(await this.get("auto", {})), daily: false });
  },
  async "POST /helper"(_q, b) {
    const text = clean(b.text, 2000), hour = Math.floor(Date.now() / 36e5), used = await this.get("asked", {});
    if (!text) throw fail(400, "Say what you want first.");
    await this.agent(); // the free AI is for people with an agent
    if (used.hour === hour && used.n >= 40) throw fail(429, "That's 40 questions this hour. The free AI needs a break: try again in the next hour.");
    await this.put("asked", { hour, n: (used.hour === hour ? used.n : 0) + 1 });
    return helper(this, { text: redact(text), worldId: b.worldId || "" });
  },
  async "POST /helper/clear"() { await this.put("chat", []); },

  // Spawn ID sign-in needs one agent to receive the codes. Only Grudge Studio's own accounts can pick it: Spawn itself says
  // whose agent it is.
  async "POST /studio/login-agent"(_q, b) {
    const a = await this.agent(b.handle);
    if (!STUDIO.includes(a.linkedTo)) throw fail(403, "Only an agent linked to Grudge Studio can do that.");
    const me = ok(await spawn("/api/agent/v1/me", { token: a.token }));
    if (!STUDIO.includes(linkedName(me.linkedTo))) throw fail(403, "Only an agent linked to Grudge Studio can do that.");
    await this.env.DIRECTORY.get(this.env.DIRECTORY.idFromName("main")).setLoginAgent(a.handle, a.token);
  },
  async "GET /find"(q) { const m = String(q.link || "").match(/@{1,2}[\w.-]+\/[\w.-]+/); if (!m) throw fail(400, "Paste a game's link from Spawn."); const r = ok(await spawn(`/api/resolve-adventure?address=${encodeURIComponent(m[0])}`), "to that link"), x = r.result || {}; if (x.type !== "found") throw fail(404, "Spawn has no public game there."); return { name: x.appName, owner: x.username, appId: x.appId }; },
};
const STUDIO = ["racalvin", "survival", "molochdadev", "doperbud"];
Account.prototype.isStudio = (rows) => rows.some((a) => STUDIO.includes(a.linkedTo));
const review = (c) => ({ id: c.id, by: c.author?.username || "", at: c.createdAt, body: clean(c.body, 1000), verdict: c.verdict ?? null, played: c.playedSeconds ?? null, maker: !!(c.byMaker || c.byBuilder), replies: (c.replies || []).slice(0, 5).map((r) => ({ by: r.author?.username || "", body: clean(r.body, 500) })) });
