// Saved plays: the scripts a person keeps for each game, so a review can be run again, and the reading of Spawn's
// answer to a play (checks, logs, what the script returned, what threw) for the Play page.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WORKER_DIR } from "./vault.js";
import { fail, isId } from "./http.js";

// read when used, so a test (or a second copy) that sets SPAWN_WORKER_DIR later still gets its own folder
const dirOf = (worldId) => {
  if (!isId(worldId)) throw fail(400, "worldId is required");
  return join(process.env.SPAWN_WORKER_DIR || WORKER_DIR, "plays", worldId);
};
export const slugOf = (name) => String(name || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

export function listPlays(worldId) {
  const dir = dirOf(worldId);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => {
    try { return JSON.parse(readFileSync(join(dir, f), "utf8")); } catch { return null; }
  }).filter(Boolean).sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
}

export function savePlay(worldId, { name, text, seconds, glass }) {
  const slug = slugOf(name);
  if (!slug) throw fail(400, "Give the play a name.");
  if (!String(text || "").trim()) throw fail(400, "The play has no script.");
  if (String(text).length > 200_000) throw fail(413, "The script is over 200 KB.");
  const dir = dirOf(worldId);
  mkdirSync(dir, { recursive: true });
  const row = { slug, name: String(name).trim().slice(0, 80), text: String(text), seconds: +seconds || undefined, glass: glass || undefined, savedAt: new Date().toISOString() };
  writeFileSync(join(dir, slug + ".json"), JSON.stringify(row, null, 2));
  return row;
}

export function removePlay(worldId, slug) {
  const s = slugOf(slug);
  if (!s) throw fail(400, "Which play?");
  rmSync(join(dirOf(worldId), s + ".json"), { force: true });
}

// Every run is kept: its script, Spawn's answer read into parts, and its pictures, under the game's folder, newest
// last. Runs over the newest 40 for a game are removed.
export function keepRun(worldId, { text, seconds, room, answer, parsed, pictures = [] }) {
  const runs = join(dirOf(worldId), "runs"), id = new Date().toISOString().replace(/[:.]/g, "-");
  const dir = join(runs, id);
  mkdirSync(dir, { recursive: true });
  const files = pictures.map((p, i) => {
    const ext = /png/.test(p.mediaType || "") ? "png" : "jpg", f = `picture-${i + 1}.${ext}`;
    writeFileSync(join(dir, f), Buffer.from(p.base64 || "", "base64"));
    return f;
  });
  writeFileSync(join(dir, "play.js"), String(text || ""));
  writeFileSync(join(dir, "answer.txt"), String(answer || ""));
  writeFileSync(join(dir, "run.json"), JSON.stringify({ id, worldId, seconds, room: !!room, at: new Date().toISOString(), parsed, pictures: files }, null, 2));
  const all = readdirSync(runs).sort();
  for (const old of all.slice(0, Math.max(0, all.length - 40))) rmSync(join(runs, old), { recursive: true, force: true });
  return { id, dir };
}

export { notPlayed, parsePlay } from "./playtext.js";
