// Games watched by link: any game on Spawn, built by our agents or not (a friend's, one waiting on an invite). They sit
// in the Game menu under "Watching"; picking one plays its public page in the smart browser so Debug streams its console.
import { readSettings, writeSettings } from "../vault.js";
import { gameAddr, json } from "../http.js";
import { gameHealth } from "../health.js";
import { openAsPlayer, REFUSED_VISIT } from "../playtest.js";

const pretty = (address) => String(address.split("/")[1] || address).replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
export const watchedList = () => (readSettings().watched || []).filter((g) => g && gameAddr(g.address));

export function addWatched(link, name = "") {
  const address = gameAddr(link);
  if (!address) throw Object.assign(new Error("That isn't a Spawn game link (spawn.co/@owner/game)."), { status: 400 });
  const s = readSettings(), list = (s.watched || []).filter((g) => g.address.toLowerCase() !== address.toLowerCase());
  const g = { address, name: String(name || "").trim().slice(0, 60) || pretty(address), url: `https://www.spawn.co/${address}`, at: Date.now() };
  s.watched = [g, ...list].slice(0, 30);
  writeSettings(s);
  return g;
}

export function removeWatched(link) {
  const address = gameAddr(link) || String(link || "");
  const s = readSettings(), before = (s.watched || []).length;
  s.watched = (s.watched || []).filter((g) => g.address.toLowerCase() !== address.toLowerCase());
  writeSettings(s);
  return before !== s.watched.length;
}

let healthBusy = false;
const as = (c) => (c.T ? { handle: c.p.me.handle, token: c.T } : null); // Spawn turns automated guests away: visit as the agent
export default ({ browser, track = (f) => f() }) => ({
  "/api/watch": async () => json({ games: watchedList() }),
  "/api/watch/add": async (c) => json(addWatched(c.body.link || c.body.url || c.body.address, c.body.name)),
  "/api/watch/remove": async (c) => json({ removed: removeWatched(c.body.address || c.body.link) }),
  // a game's health check, as a player: any game by address or link (one the agent builds, a watched one, any other)
  "/api/health/run": async (c) => {
    const address = gameAddr(c.body.address || c.body.link);
    if (!address) return json({ error: "That isn't a Spawn game link." }, 400);
    if (healthBusy) return json({ error: "A health check is already running." }, 409);
    healthBusy = true;
    try { return json(await track(() => gameHealth(browser, `https://www.spawn.co/${address}`, { agent: as(c), waitS: Math.min(120, Math.max(15, +c.body.waitS || 60)) }))); }
    catch (e) { if (e.status === 409) return json({ error: e.message }, 409); throw e; }
    finally { healthBusy = false; }
  },
  // play a watched game (or any game link) as a player, so Debug streams it
  "/api/watch/play": async (c) => {
    const address = gameAddr(c.body.address || c.body.link);
    if (!address) return json({ error: "That isn't a Spawn game link." }, 400);
    const s = await openAsPlayer(browser, { address, agent: as(c) });
    return json({ address, title: s.title, url: s.url, identity: browser.status().identity, ...(s.refused ? { refused: true, note: REFUSED_VISIT } : {}) });
  },
});
