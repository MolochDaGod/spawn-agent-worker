// The library: the Grudge asset CDN, a world's Spawn store, mods, and what was sent where.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { SPAWN } from "./spawn.js";
import { WORKER_DIR } from "./vault.js";

export const CDN = "https://assets.grudge-studio.com";
const HISTORY = join(WORKER_DIR, "library.json");
const MAX = 64 * 1024 * 1024;
const TYPES = { glb: "model/gltf-binary", gltf: "model/gltf+json", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav", mp4: "video/mp4", json: "application/json", ttf: "font/ttf", otf: "font/otf", woff2: "font/woff2", zip: "application/zip", fbx: "application/octet-stream" };
export const extOf = (name) => (String(name).split("?")[0].match(/\.([a-z0-9]{1,6})$/i) || [])[1]?.toLowerCase() || "";

export async function manifest() {
  const r = await fetch(`${CDN}/manifest.json`, { signal: AbortSignal.timeout(10000) });
  return r.json();
}
export function cdnPath(input) {
  const s = String(input || "").trim();
  const p = s.startsWith(CDN) ? s.slice(CDN.length) : s;
  const clean = p.replace(/^\/+/, "");
  if (!clean || clean.includes("..") || /^[a-z]+:/i.test(clean)) throw new Error("give a path on assets.grudge-studio.com, like models/environment/tree.glb");
  return clean;
}
export async function head(input) {
  const path = cdnPath(input);
  const r = await fetch(`${CDN}/${path}`, { method: "HEAD", signal: AbortSignal.timeout(10000) });
  return { path, url: `${CDN}/${path}`, ok: r.ok, status: r.status, type: r.headers.get("content-type"), bytes: +(r.headers.get("content-length") || 0) };
}

// a file into a world's Spawn store under its content address: value.<sha256>.<ext>
export async function putToWorld(token, worldId, bytes, ext) {
  if (!ext || !TYPES[ext]) throw new Error(`Spawn's store takes models, pictures, sounds, video, fonts and zips; not .${ext || "?"}`);
  if (bytes.length > MAX) throw new Error("over 64 MB");
  const name = `value.${createHash("sha256").update(bytes).digest("hex")}.${ext}`;
  const r = await fetch(`${SPAWN}/api/sdk/v1/${encodeURIComponent(worldId)}/assets/${name}`, { method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": TYPES[ext] }, body: bytes });
  const text = await r.text();
  let body; try { body = JSON.parse(text); } catch { body = { text }; }
  if (!r.ok) throw new Error(body.error || body.message || `Spawn answered ${r.status}${r.status === 413 ? ": too big for one request" : ""}`);
  return { name, cdn: `cdn/${name}`, url: body.url || body.cdnUrl || body.href || null, existed: r.status === 200 && /exist/i.test(text), bytes: bytes.length };
}
export async function sendFromCdn(token, world, input) {
  const path = cdnPath(input);
  const r = await fetch(`${CDN}/${path}`, { signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error(`the CDN answered ${r.status} for ${path}`);
  const bytes = Buffer.from(await r.arrayBuffer());
  const out = await putToWorld(token, world.worldId, bytes, extOf(path));
  remember({ from: `${CDN}/${path}`, world: world.address, ...out });
  return out;
}
export async function uploadToWorld(token, world, filename, base64) {
  const bytes = Buffer.from(String(base64 || ""), "base64");
  if (!bytes.length) throw new Error("the file is empty");
  const out = await putToWorld(token, world.worldId, bytes, extOf(filename));
  remember({ from: `upload: ${filename}`, world: world.address, ...out });
  return out;
}
export function history() { try { return JSON.parse(readFileSync(HISTORY, "utf8")); } catch { return []; } }
function remember(row) {
  mkdirSync(WORKER_DIR, { recursive: true });
  const all = [{ at: new Date().toISOString(), ...row }, ...history()].slice(0, 500);
  writeFileSync(HISTORY, JSON.stringify(all, null, 2) + "\n");
}

// mods: `spawn mod list --world <address>`, run with the chosen agent's token
export function modList(token, address) {
  return new Promise((resolve) => {
    const p = spawn("spawn", ["mod", "list", "--world", address], { windowsHide: true, env: { ...process.env, SPAWN_TOKEN: token }, shell: process.platform === "win32" });
    let out = "", err = "";
    const timer = setTimeout(() => { p.kill(); resolve({ ok: false, text: "spawn mod list took too long" }); }, 90000);
    p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err += d));
    p.on("error", () => { clearTimeout(timer); resolve({ ok: false, text: "The Spawn client isn't installed: bun add -g https://www.spawn.co/agent/spawnco-client.tgz" }); });
    p.on("close", (code) => { clearTimeout(timer); resolve({ ok: code === 0, text: (out + (err ? "\n" + err : "")).trim() }); });
  });
}
