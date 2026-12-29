// Every game the daily plays, the review watch and the update watch cover: the owners' and the agents' (the overview), and
// the ones followed by link. And what a game's public page says about it: is it there, and when was it last updated.
import { SPAWN, spawnApi } from "./spawn.js";
import { resolve } from "./owners.js";
import { gameAddr } from "./http.js";
import { watchedList } from "./routes/watch.js";

export async function everyGame(data, token = "") {
  const games = data.games.filter((g) => g.address), have = new Set(games.map((g) => gameAddr(g.address).toLowerCase()));
  const more = await Promise.all(watchedList().filter((g) => !have.has(gameAddr(g.address).toLowerCase())).map(async (g) => {
    const x = await resolve(g.address).catch(() => null);
    const c = x ? await spawnApi(`/api/games/${x.appId}/comments`, {}, token).catch(() => null) : null, s = (c && c.body && c.body.data && c.body.data.summary) || {};
    return { appId: x ? x.appId : null, worldId: x ? x.worldId : null, name: (x && x.name) || g.name, address: g.address, owner: x ? x.owner : null, builders: [], watched: true, plays: s.playCount, likes: s.likeCount, reviews: s.commentCount };
  }));
  return [...games, ...more];
}

// The page of a posted game says when it last changed; one not posted for everyone yet only counts its versions.
export function pageMark(html) {
  const t = String(html || "").replace(/\\"/g, '"');
  const d = /"dateModified":"(\d{4}-\d\d-\d\dT[^"]{5,30})"/.exec(t);
  if (d) return d[1];
  const v = /<meta name="description" content="[^"]*?([\d,]+) versions? over /.exec(t);
  return v ? `v${v[1].replace(/,/g, "")}` : "";
}
// { there: true | false | null (Spawn didn't say), mark }
export async function lookAt(address, { fetchImpl = fetch } = {}) {
  try {
    const r = await fetchImpl(`${SPAWN}/api/resolve-adventure?address=${encodeURIComponent(address)}`, { signal: AbortSignal.timeout(15000) });
    const type = ((await r.json()).result || {}).type;
    if (!r.ok || !type) return { there: null, mark: "" };
    if (type !== "found") return { there: false, mark: "" };
    const p = await fetchImpl(`${SPAWN}/${address}`, { headers: { "User-Agent": "Mozilla/5.0 (Spawn Agent Worker)" }, signal: AbortSignal.timeout(30000) });
    return { there: true, mark: p.ok ? pageMark(await p.text()) : "" };
  } catch { return { there: null, mark: "" }; }
}
// What changed since the last look. The very first look only sets the marks. A game counts as gone after two looks in a
// row; one Spawn didn't answer for keeps what was known.
export function gameChanges(prev, rows) {
  const first = !prev || !Object.keys(prev).length, next = { ...(prev || {}) }, events = [];
  for (const g of rows) {
    const k = g.address.toLowerCase(), was = next[k];
    if (g.there == null || (g.unlisted && g.there)) continue; // unlisted: no longer followed, looked at only to see if it's gone
    if (!g.there) {
      if (!was) continue;
      const misses = (was.misses || 0) + 1; next[k] = { ...was, misses };
      if (misses === 2) events.push({ kind: "gone", ...g });
      continue;
    }
    next[k] = { name: g.name, mark: g.mark || (was && was.mark) || "", misses: 0 };
    if (!was) { if (!first) events.push({ kind: "new", ...g }); }
    else if ((was.misses || 0) >= 2) events.push({ kind: "back", ...g });
    else if (g.mark && was.mark && g.mark !== was.mark && /^v/.test(g.mark) === /^v/.test(was.mark)) events.push({ kind: "updated", ...g });
  }
  return { next, events };
}
