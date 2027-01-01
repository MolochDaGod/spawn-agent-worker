// Spawn's agent API: the calls, and the readers for its text answers.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

export const SPAWN = "https://www.spawn.co";

export function defaultToken() {
  if (process.env.SPAWN_TOKEN) return process.env.SPAWN_TOKEN.trim();
  if (process.platform === "win32") {
    const r = spawnSync("powershell", ["-NoProfile", "-Command", "[Environment]::GetEnvironmentVariable('SPAWN_TOKEN','User')"], { encoding: "utf8", windowsHide: true });
    if (r.stdout && r.stdout.trim()) return r.stdout.trim();
  }
  const file = process.env.SPAWN_TOKEN_FILE || join(homedir(), ".spawn", "token");
  return existsSync(file) ? readFileSync(file, "utf8").trim() : "";
}

export async function spawnApi(path, init = {}, token) {
  const res = await fetch(SPAWN + path, { ...init, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json", ...(init.headers || {}) } });
  const text = (await res.text()).trim(); // a play's answer can begin with spaces while it runs
  let body;
  try { body = JSON.parse(text); } catch { body = res.ok ? { text } : { error: text.slice(0, 400) || res.statusText }; } // a good answer in plain text is kept whole
  return { status: res.status, body };
}

export const verb = (token, worldId, name, args = [], stdin) =>
  spawnApi(`/api/sdk/v1/${encodeURIComponent(worldId)}/agent/verb/${name}`, { method: "POST", body: JSON.stringify(stdin == null ? { args } : { args, stdin }) }, token);
export * from "./readers.js";
