// Everything our agents touch, in one answer: each account's numbers and games, every game the owners have (their
// public Spawn profiles) joined with the ones our agents build, and each game's plays, likes and reviews.
// The reviews watcher refreshes it every 30 minutes; the Overview and Games pages read that copy unless asked for fresh.
import { spawnApi } from "./spawn.js";
import { ownerGames } from "./owners.js";
import { ownersList, state } from "./state.js";

let cached = null; // { at, data }
export const OVERVIEW_TTL = 10 * 60_000;

export async function computeOverview({ fresh = false } = {}) {
  const accounts = [], games = new Map();
  await Promise.all([...state.profiles.values()].map(async (x) => {
    const [n, g] = await Promise.all([spawnApi("/api/agent/v1/me/numbers", {}, x.token), spawnApi("/api/agent/v1/games", {}, x.token)]);
    const d = n.body && n.body.data;
    accounts.push({ handle: x.me.handle, name: x.me.name, avatarUrl: x.me.avatarUrl, linkedTo: x.me.linkedTo, userId: x.me.userId,
      numbers: d ? { asOf: d.asOf, week: d.week, playingNow: d.playingNow, playingGames: d.playingGames, playsAllTime: d.playsAllTime, days: ((d.board && d.board.days) || []).slice(-28) } : null,
      games: (g.body.games || []).map((y) => y.name) });
    for (const y of g.body.games || []) {
      const e = games.get(y.appId) || { appId: y.appId, worldId: y.variantId, name: y.name, playUrl: y.playUrl, builders: [], token: x.token };
      e.builders.push(x.me.handle); games.set(y.appId, e);
    }
  }));
  const owners = ownersList(), ownerErrors = [], anyToken = ([...state.profiles.values()][0] || {}).token || "";
  for (const y of games.values()) { const m = /^\/@([^/]+)\/([^/?#]+)/.exec(y.playUrl || ""); if (m) { y.owner = m[1].toLowerCase(); y.address = `@${m[1]}/${m[2]}`; } }
  const owned = await Promise.all(owners.map((u) => ownerGames(u, { fresh }).catch((e) => { ownerErrors.push(`@${u}: ${e.message}`); return []; })));
  for (const og of owned.flat()) {
    const e = games.get(og.appId);
    if (e) { e.owner = og.owner; e.address = e.address || og.address; if (og.name) e.name = og.name; e.onProfile = og.onProfile; e.worldId = e.worldId || og.worldId; }
    else games.set(og.appId, { appId: og.appId, worldId: og.worldId, name: og.name, playUrl: og.playUrl, address: og.address, owner: og.owner, onProfile: og.onProfile, builders: [], token: anyToken });
  }
  const list = await Promise.all([...games.values()].map(async (y) => {
    const c = await spawnApi(`/api/games/${y.appId}/comments`, {}, y.token || anyToken);
    const s = (c.body && c.body.data && c.body.data.summary) || {};
    return { appId: y.appId, worldId: y.worldId, name: y.name, playUrl: y.playUrl, address: y.address || null, owner: y.owner || null, onProfile: y.onProfile !== false, builders: y.builders, plays: s.playCount, likes: s.likeCount, reviews: s.commentCount, loves: s.loves, needsWork: s.hates };
  }));
  list.sort((a, b) => (b.plays || 0) - (a.plays || 0));
  accounts.sort((a, b) => a.handle.localeCompare(b.handle));
  const data = { accounts, games: list, owners, ownerErrors, at: new Date().toISOString() };
  cached = { at: Date.now(), data };
  return data;
}

// The last overview if it is recent enough, else a new one
export async function overview({ fresh = false } = {}) {
  if (!fresh && cached && Date.now() - cached.at < OVERVIEW_TTL) return cached.data;
  return computeOverview({ fresh });
}
