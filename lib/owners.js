// Every game a person owns on Spawn. Spawn's API has no "a person's games" door for an agent, so this reads the
// person's public profile page (the same page anyone signed out sees) for its game list and game addresses, then
// asks Spawn's public lookup (/api/resolve-adventure) for each game's ids. No sign-in, no cookies.
import { SPAWN } from "./spawn.js";

const TTL = 5 * 60_000;
const cache = new Map(); // username -> { at, games }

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

async function resolve(address) {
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
  const { names, slugs } = parseProfile(await r.text(), username);
  const found = (await Promise.all(slugs.map((s) => resolve(`@${username}/${s}`).catch(() => null)))).filter((g) => g && g.owner === username);
  const byApp = new Map(found.map((g) => [g.appId, { ...g, address: `@${username}/${g.slug}`, playUrl: `/@${username}/${g.slug}` }]));
  for (const [appId, name] of names) if (!byApp.has(appId)) byApp.set(appId, { appId, name, owner: username, worldId: null, address: null, playUrl: `/@${username}` });
  for (const [appId, name] of names) byApp.get(appId).name = name; // the profile's own name for the game
  const games = [...byApp.values()].map((g) => ({ ...g, onProfile: names.has(g.appId) }));
  cache.set(username, { at: Date.now(), games });
  return games;
}
