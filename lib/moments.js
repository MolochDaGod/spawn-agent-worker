// Spawn Moments: the short films players make in a game. Spawn has no list of them for apps, so they are read from its
// public pages: a person's page (@name) shows theirs, and each has a page of its own (/moments/<id>).
import { fail } from "./http.js";

const FILM = /^https:\/\/spawnfile\.io\/[\w/.-]+\.mp4$/;
const ID = /^[a-z0-9]{6,12}-[a-f0-9]{16,40}$/;

// the { … } that starts at i, read to its own closing brace (braces inside strings don't count)
function objectAt(t, i) {
  let depth = 0, str = false;
  for (let k = i; k < t.length && k < i + 20000; k++) {
    const ch = t[k];
    if (str) { if (ch === "\\") k++; else if (ch === '"') str = false; continue; }
    if (ch === '"') str = true; else if (ch === "{") depth++; else if (ch === "}" && --depth === 0) return t.slice(i, k + 1);
  }
  return "";
}
// The page carries its data as pieces of JSON text inside scripts. They are joined first: one moment can span two.
export function parseMoments(html) {
  let data = "";
  for (const m of String(html).matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) { try { data += JSON.parse(m[1]); } catch {} }
  const out = new Map();
  for (const m of data.matchAll(/\{"id":"([a-z0-9]{6,12}-[a-f0-9]{16,40})"/g)) {
    if (out.has(m[1])) continue;
    let o; try { o = JSON.parse(objectAt(data, m.index)); } catch { continue; }
    const film = o.film || {};
    if (film.is !== "ready" || !FILM.test(film.full || "") || !(o.seconds > 0)) continue;
    const s = (x) => (typeof x === "string" ? x.trim() : "");
    out.set(o.id, { id: o.id, game: s(o.name), title: s(o.called) || s(o.title) || `A moment in ${s(o.name) || "Spawn"}`, seconds: Math.min(120, o.seconds), full: film.full, web: FILM.test(film.web || "") ? film.web : film.full, page: `https://www.spawn.co/moments/${o.id}` });
  }
  return [...out.values()];
}

// "@name", a link to a person's page, or a link to one moment
export function whatToRead(s) {
  const t = String(s || "").trim().replace(/^https?:\/\/(www\.)?spawn\.co/i, "").replace(/[?#].*$/, "").replace(/\/+$/, "");
  const m = t.match(/^\/?moments\/([^/]+)$/);
  if (m && ID.test(m[1])) return { path: `/moments/${m[1]}`, id: m[1] };
  const p = t.match(/^\/?@?([\w.-]{1,40})$/);
  if (p && p[1] !== "moments") return { path: `/@${p[1].toLowerCase()}` };
  throw fail(400, "Give a Spawn name (@racalvin) or a link to a moment.");
}
export async function moments(from) {
  const w = whatToRead(from);
  const r = await fetch(`https://www.spawn.co${w.path}`, { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw fail(r.status === 404 ? 404 : 502, r.status === 404 ? "Spawn has no such page." : `Spawn answered ${r.status}`);
  const all = parseMoments(await r.text());
  return w.id ? all.filter((m) => m.id === w.id) : all; // a moment's own page shows other people's below it
}
