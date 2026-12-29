// Every game a person owns on Spawn. Spawn's API has no "a person's games" door for an agent, so this reads the
// person's public profile page (the same page anyone signed out sees) for its game list and game addresses. A profile
// shows a dozen games at most, so Spawn's public site index (sitemap.xml) adds the older ones. Then it asks Spawn's public lookup (/api/resolve-adventure) for each game's ids. No sign-in, no cookies.
import { SPAWN } from "./spawn.js";

const TTL = 5 * 60_000;
const cache = new Map(); // username -> { at, games }
const INDEX_TTL = 6 * 3600_000; // the index is 4 MB and changes slowly
let index = new Map(), indexAt = 0, indexing = null; // username -> [slug]
// Studio games that neither the profile nor the index lists; Spawn's lookup still finds them.
const UNLISTED = { survival: ["nexus-nemesis-season-1", "pirate-7"] };

export function parseIndex(xml) {
  const by = new Map();
  for (const [, user, slug] of String(xml || "").matchAll(/<loc>https:\/\/www\.spawn\.co\/@([a-z0-9_-]{1,40})\/([a-z0-9][a-z0-9-]{0,80})<\/loc>/g)) by.has(user) ? by.get(user).push(slug) : by.set(user, [slug]);
  return by;
}
// The last good index stays when Spawn doesn't answer; it is tried again after ten minutes.
async function siteIndex() {
  if (Date.now() < indexAt) return index;
  return (indexing ||= (async () => {
    try {
      const r = await fetch(`${SPAWN}/sitemap.xml`, { signal: AbortSignal.timeout(60000) });
      const by = r.ok ? parseIndex(await r.text()) : new Map();
      if (by.size) index = by;
      indexAt = Date.now() + (by.size ? INDEX_TTL : 10 * 60_000);
    } catch { indexAt = Date.now() + 10 * 60_000; }
    return index;
  })().finally(() => { indexing = null; }));
}

const ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const unquote = (s) => { try { return JSON.parse(`"${s}"`); } catch { return s; } };

// The profile page's embedded data: a "games" list of { appId, name } and links /@user/<slug> to each game.
export function parseProfile(html, username) {
  const text = String(html || "").replace(/\\"/g, '"');
  const names = new Map();
  const list = new RegExp(`"games":\\[((?:\\{"appId":"${ID}","name":"(?:[^"\\\\]|\\\\.)*"\\},?)*)\\]`).exec(text);
  if (list) for (const g of list[1].matchAll(new RegExp(`\\{"appId":"(${ID})","name":"((?:[^"\\\\]|\\\\.)*)"\\}`, "g"))) names.set(g[1], unquote(g[2]));
  const user = String(username).toLowerCase().replace(/[^a-z0-9_-]/g, "");
  const slugs = [...new Set([...text.matchAll(new RegExp(`/@${user}/([a-z0-9][a-z0-9-]{0,80})(?=["'?#/\\\\<\\s])`, "g"))].map((m) => m[1]))];
  return { names, slugs };
}

export async function resolve(address) {
  const r = await fetch(`${SPAWN}/api/resolve-adventure?address=${encodeURIComponent(address)}`, { signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({}));
  const x = j.result || {};
  return x.type === "found" ? { appId: x.appId, worldId: x.worldId, name: x.appName, owner: x.username, slug: x.adventureName } : null;
}

export async function ownerGames(username, { fresh = false } = {}) {
  username = String(username || "").trim().replace(/^@+/, "").toLowerCase();
  if (!/^[a-z0-9_-]{1,40}$/.test(username)) throw Object.assign(new Error(`not a Spawn username: ${username}`), { status: 400 });
  const hit = cache.get(username);
  if (!fresh && hit && Date.now() - hit.at < TTL) return hit.games;
  const r = await fetch(`${SPAWN}/@${username}`, { headers: { "User-Agent": "Mozilla/5.0 (Spawn Agent Worker)" }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`@${username}'s profile answered ${r.status}`);
  const { names, slugs: shown } = parseProfile(await r.text(), username);
  const slugs = [...new Set([...shown, ...((await siteIndex()).get(username) || []), ...(UNLISTED[username] || [])])];
  const found = (await Promise.all(slugs.map((s) => resolve(`@${username}/${s}`).catch(() => null)))).filter((g) => g && g.owner === username);
  const byApp = new Map(found.map((g) => [g.appId, { ...g, address: `@${username}/${g.slug}`, playUrl: `/@${username}/${g.slug}` }]));
  for (const [appId, name] of names) if (!byApp.has(appId)) byApp.set(appId, { appId, name, owner: username, worldId: null, address: null, playUrl: `/@${username}` });
  for (const [appId, name] of names) byApp.get(appId).name = name; // the profile's own name for the game
  const games = [...byApp.values()].map((g) => ({ ...g, onProfile: names.has(g.appId) }));
  cache.set(username, { at: Date.now(), games });
  return games;
}
