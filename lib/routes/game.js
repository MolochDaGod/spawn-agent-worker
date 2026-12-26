// One game: its rooms' chat, `spawn here` and `spawn room`, reviews and moments, plays, invites and asks, and an agent
// standing in its room.
import { linkedName, newInvites, parseHere, parseRoom, spawnApi, verb } from "../spawn.js";
import { openAgentWindow } from "../window.js";
import { fail, isId, json, spawnFail } from "../http.js";
import { keepRun, listPlays, notPlayed, parsePlay, removePlay, savePlay } from "../plays.js";

// A one-use Spawn login link (five minutes) that signs whoever opens it in as the agent, straight into the game's build
// room (or its players' room). The link goes to a private window or the smart browser, never to the page.
export async function loginLink(c, worldId, room) {
  const w = c.worldOf(worldId), addr = String(w.address || "").replace(/^\/+/, "");
  if (!/^@[\w.-]+\/[\w.-]+$/.test(addr)) throw fail(400, `no address for ${w.name}`);
  const r = await spawnApi("/api/agent/v1/login-link", { method: "POST", body: JSON.stringify({ next: `/${addr}${room === "play" ? "" : "@dev"}` }) }, c.T);
  if (r.status >= 300 || !r.body.url) throw spawnFail(r, "with no login link");
  return { w, addr, url: r.body.url };
}

export default ({ track = (f) => f() } = {}) => ({
  "/api/chat": async (c) => {
    c.needAgent();
    if (c.req.method === "POST") {
      const { world, room, text } = c.body;
      if (!world || !text || !String(text).trim()) return json({ error: "world and text are required" }, 400);
      const r = await spawnApi("/api/agent/v1/chat/room", { method: "POST", body: JSON.stringify(room ? { world, room, text } : { world, text }) }, c.T);
      return json(r.body, r.status);
    }
    const s = new URLSearchParams({ world: c.q.get("world") || "" });
    if (c.q.get("room")) s.set("room", c.q.get("room"));
    if (c.q.get("since")) s.set("since", c.q.get("since"));
    const r = await spawnApi(`/api/agent/v1/chat/room?${s}`, {}, c.T);
    return json(r.body, r.status);
  },
  "/api/here": async (c) => { c.needAgent(); const r = await verb(c.T, c.q.get("worldId"), "here", c.q.get("devices") ? ["--devices"] : []); return json({ ...r.body, parsed: parseHere(r.body.text) }, r.status); },
  "/api/room": async (c) => { c.needAgent(); const r = await verb(c.T, c.q.get("worldId"), "room"); return json({ ...r.body, parsed: parseRoom(r.body.text) }, r.status); },

  // the agent stands in a game's room, in the agent's own private window
  "/api/agent/window": async (c) => {
    if (c.req.method !== "POST") return json({ error: "POST" }, 405);
    const { w, addr, url } = await loginLink(c, c.body.worldId, c.body.room);
    return json({ ok: true, handle: c.p.me.handle, game: w.name, address: addr, room: c.body.room === "play" ? "players' room" : "build room", browser: openAgentWindow(c.p.me.handle, url) });
  },

  // a new game with an agent: the person makes the game and invites the agent on Spawn; the app watches the agent's
  // invites and accepts the new one from that person (starting the wizard is their consent to that one)
  "/api/newgame/start": async (c) => {
    c.needAgent();
    const r = await spawnApi("/api/invites", {}, c.T);
    if (r.status !== 200) return json(r.body, r.status);
    return json({ handle: c.p.me.handle, owner: linkedName(c.p.me.linkedTo), known: (r.body.invites || []).map((i) => i.id) });
  },
  "/api/newgame/check": async (c) => {
    c.needAgent();
    const owner = linkedName(c.p.me.linkedTo), known = Array.isArray(c.body.known) ? c.body.known.map(String) : [];
    const r = await spawnApi("/api/invites", {}, c.T);
    if (r.status !== 200) return json(r.body, r.status);
    const { mine, others } = newInvites(r.body.invites || [], known, owner);
    const row = (i) => ({ id: i.id, appId: i.appId, appName: i.appName, inviter: i.inviter });
    if (!mine) return json({ waiting: true, owner, others: others.map(row) });
    const a = await spawnApi(`/api/invites/${mine.id}/accept`, { method: "POST", body: "{}" }, c.T);
    if (a.status >= 300) throw spawnFail(a, "to the accept");
    const m = await spawnApi("/api/agent/v1/me", {}, c.T);
    if (m.status === 200) c.p.me = m.body;
    const w = (c.p.me.worlds || []).find((x) => x.appId === mine.appId) || {};
    return json({ accepted: true, ...row(mine), standing: a.body.standing, worldId: w.worldId || null, address: w.address || null, others: others.map(row) });
  },

  "/api/play": async (c) => {
    c.needAgent();
    const { worldId, text, room, seconds, glass } = c.body;
    if (!worldId || !text || !String(text).trim()) return json({ error: "worldId and the play's text are required" }, 400);
    const args = [];
    if (room) args.push("--room", "dev");
    if (seconds) args.push("--seconds", String(Math.min(Math.max(+seconds || 30, 5), 120)));
    if (glass) args.push("--glass", String(glass));
    const r = await track(() => verb(c.T, worldId, "play", args, String(text)));
    const b = r.body && typeof r.body === "object" ? r.body : { text: String(r.body || "") };
    const parsed = parsePlay(b.text || b.error || "");
    let kept = null;
    try { kept = keepRun(worldId, { text, seconds, room, answer: b.text || b.error || "", parsed, pictures: b.pictures || [] }); } catch (e) { console.error("keeping the play run:", e.message); }
    return json({ ...b, parsed, kept, notPlayed: notPlayed(r.status, b, parsed) }, r.status);
  },
  // The plays kept for each game: GET lists them; POST saves { name, text, seconds, glass }; DELETE ?slug= removes one.
  "/api/plays": async (c) => {
    const worldId = c.q.get("worldId") || c.body.worldId;
    if (c.req.method === "POST") return json(savePlay(worldId, c.body));
    if (c.req.method === "DELETE") { removePlay(worldId, c.q.get("slug")); return json({ ok: true }); }
    return json({ plays: listPlays(worldId) });
  },
  "/api/comments": async (c) => {
    c.needAgent();
    const appId = c.q.get("appId");
    if (!isId(appId)) return json({ error: "appId is required" }, 400);
    if (c.req.method === "POST") {
      // a reply under a review, or a moment (a note with a picture); never a verdict: our agents don't rate our games
      const text = String(c.body.body || "").trim(), max = c.body.parentId ? 500 : 1000;
      if (!text) return json({ error: "write something first" }, 400);
      if (text.length > max) return json({ error: `at most ${max} characters` }, 400);
      const out = { body: text };
      if (c.body.parentId) { if (!isId(c.body.parentId)) return json({ error: "bad parentId" }, 400); out.parentId = c.body.parentId; }
      if (c.body.screenshotDataUrl) {
        if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(c.body.screenshotDataUrl)) return json({ error: "the picture must be a jpeg, png or webp data URL" }, 400);
        if (c.body.screenshotDataUrl.length > 4_000_000) return json({ error: "the picture is too large" }, 400);
        out.screenshotDataUrl = c.body.screenshotDataUrl;
      }
      const r = await spawnApi(`/api/games/${appId}/comments`, { method: "POST", body: JSON.stringify(out) }, c.T);
      return json(r.body, r.status);
    }
    const r = await spawnApi(`/api/games/${appId}/comments${c.q.get("cursor") ? "?cursor=" + encodeURIComponent(c.q.get("cursor")) : ""}`, {}, c.T);
    return json(r.body, r.status);
  },
  "/api/invites": async (c) => { c.needAgent(); const r = await spawnApi("/api/invites", {}, c.T); return json(r.body, r.status); },
  "/api/invites/accept": async (c) => {
    c.needAgent();
    if (!isId(c.body.id)) return json({ error: "bad invite id" }, 400);
    const r = await spawnApi(`/api/invites/${c.body.id}/accept`, { method: "POST", body: "{}" }, c.T);
    return json(r.body, r.status);
  },
  "/api/asks": async (c) => {
    c.needAgent();
    const r = await spawnApi("/api/notifications", {}, c.T);
    const rows = r.body.rows || [];
    return json({ asks: rows.filter((x) => x.decide && !x.decision), recent: rows.filter((x) => !x.decide).slice(0, 30) }, r.status);
  },
  "/api/asks/decide": async (c) => {
    c.needAgent();
    if (!isId(c.body.id) || !["yes", "no"].includes(c.body.choice)) return json({ error: "id and choice (yes or no) are required" }, 400);
    const r = await spawnApi(`/api/notifications/${c.body.id}/decide`, { method: "POST", body: JSON.stringify({ choice: c.body.choice }) }, c.T);
    return json(r.body, r.status);
  },
});
