// Every agent a person has, not only the ones whose key is kept here. Spawn lists the builders of each game with whose
// agent each one is, so reading the games our agents build finds the rest: made on another PC, by another app, or with a
// lost key. Those can't act from here until their key is, which is what "Reconnect" is for.
import { linkedName, parseRoom } from "./readers.js";

const MAX_GAMES = 40, AT_ONCE = 5;

/**
 * @param {{ handle: string, name?: string, avatarUrl?: string, linkedTo?: any, worlds?: any[], token: string }[]} kept the agents whose key is here
 * @param {(token: string, worldId: string) => Promise<{ status: number, body: { text?: string } }>} room Spawn's `room` verb
 * @param {string[]} people more usernames that count as this person (one person can have several accounts)
 */
export async function roster(kept, room, people = []) {
  const mine = new Set([...kept.map((a) => linkedName(a.linkedTo)), ...people].map((p) => String(p || "").toLowerCase()).filter(Boolean));
  const all = new Map(kept.map((a) => [a.handle.toLowerCase(), { handle: a.handle, name: a.name || "", avatarUrl: a.avatarUrl || "", linkedTo: linkedName(a.linkedTo), keyUsed: "", games: (a.worlds || []).map((w) => w.name).filter(Boolean), here: true, mine: true }]));
  const games = new Map();
  for (const a of kept) for (const w of a.worlds || []) if (w.worldId && !games.has(w.worldId)) games.set(w.worldId, { name: w.name, token: a.token });
  const list = [...games].slice(0, MAX_GAMES);
  let unread = games.size - list.length;
  for (let i = 0; i < list.length; i += AT_ONCE) {
    await Promise.all(list.slice(i, i + AT_ONCE).map(async ([worldId, g]) => {
      const r = await room(g.token, worldId).catch(() => null);
      if (!r || r.status !== 200) { unread++; return; }
      for (const m of parseRoom(r.body && r.body.text).members) {
        if (!m.agent) continue;
        const key = m.handle.toLowerCase(), owner = linkedName(m.linkedTo);
        const x = all.get(key) || { handle: m.handle, name: m.name || "", avatarUrl: "", linkedTo: owner, keyUsed: "", games: [], here: false, mine: mine.has(owner) };
        if (!x.games.includes(g.name)) x.games.push(g.name);
        x.keyUsed ||= m.keyUsed || "";
        all.set(key, x);
      }
    }));
  }
  const rank = (x) => (x.here ? 0 : x.mine ? 1 : 2);
  return { agents: [...all.values()].sort((a, b) => rank(a) - rank(b) || b.games.length - a.games.length || a.handle.localeCompare(b.handle)), read: list.length, unread };
}
