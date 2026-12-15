// The vault: agent tokens and service keys kept on this PC with Windows DPAPI (CurrentUser scope), so only this
// Windows user on this machine can read them back. Values move to and from PowerShell on stdin, never as arguments.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";

export const WORKER_DIR = process.env.SPAWN_WORKER_DIR || join(homedir(), ".spawn", "worker");
const VAULT = join(WORKER_DIR, "vault.json");
const SETTINGS = join(WORKER_DIR, "settings.json");

// Windows PowerShell 5.1 runs the DPAPI calls. Started from a PowerShell 7 terminal, this process carries pwsh's
// PSModulePath, and 5.1 then can't load its own security module; without the variable it uses its defaults.
export const psEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== "psmodulepath"));
function ps(script, input) {
  const r = spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { input, encoding: "utf8", windowsHide: true, maxBuffer: 32 * 1024 * 1024, env: psEnv() });
  if (r.status !== 0) throw new Error(((r.stderr || "") + "").trim().split("\n")[0] || "PowerShell failed");
  return r.stdout.trim();
}
const asList = (out) => { const j = JSON.parse(out || "[]"); return Array.isArray(j) ? j : [j]; };
// One answer per value or an error: a value PowerShell couldn't handle must never just go missing.
const each = (out, n, what) => { const l = asList(out); if (l.length !== n) throw new Error(`Windows protection ${what} ${l.length} of ${n} values`); return l; };
const STRICT = "$ErrorActionPreference = 'Stop'; ";

export function protect(values) {
  if (!values.length) return [];
  if (process.platform !== "win32") return values.map((v) => "b64:" + Buffer.from(v).toString("base64"));
  return each(ps(STRICT + "$v = [Console]::In.ReadToEnd() | ConvertFrom-Json; ConvertTo-Json -Compress -InputObject @($v | ForEach-Object { ConvertTo-SecureString -String $_ -AsPlainText -Force | ConvertFrom-SecureString })", JSON.stringify(values)), values.length, "protected");
}
export function unprotect(blobs) {
  if (!blobs.length) return [];
  if (blobs.every((b) => b.startsWith("b64:"))) return blobs.map((b) => Buffer.from(b.slice(4), "base64").toString());
  return each(ps(STRICT + "$v = [Console]::In.ReadToEnd() | ConvertFrom-Json; ConvertTo-Json -Compress -InputObject @($v | ForEach-Object { $s = ConvertTo-SecureString $_; [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)) })", JSON.stringify(blobs)), blobs.length, "read back");
}

const empty = () => ({ version: 1, spawn: [], keys: [], defaultAgent: "" });
export function readVault() {
  if (!existsSync(VAULT)) return empty();
  try { return { ...empty(), ...JSON.parse(readFileSync(VAULT, "utf8")) }; } catch { return empty(); }
}
export function writeVault(v) {
  mkdirSync(WORKER_DIR, { recursive: true });
  writeFileSync(VAULT, JSON.stringify(v, null, 2) + "\n", { mode: 0o600 });
}
// every secret in the vault, read back in one call: { spawn: [{entry, token}], keys: [{entry, value}] }
export function openVault() {
  const v = readVault();
  const all = [...v.spawn.map((e) => e.protected), ...v.keys.map((e) => e.protected)];
  const plain = unprotect(all);
  return { vault: v, spawn: v.spawn.map((e, i) => ({ entry: e, token: plain[i] })), keys: v.keys.map((e, i) => ({ entry: e, value: plain[v.spawn.length + i] })) };
}
export function addSpawn(token, info) {
  const v = readVault();
  const [p] = protect([token]);
  const existing = v.spawn.findIndex((e) => e.handle === info.handle);
  const entry = { id: existing >= 0 ? v.spawn[existing].id : randomUUID(), handle: info.handle, name: info.name || "", source: info.source || "added", addedAt: new Date().toISOString(), protected: p };
  if (existing >= 0) v.spawn[existing] = entry; else v.spawn.push(entry);
  writeVault(v);
  return entry;
}
export function removeSpawn(handle) { const v = readVault(); v.spawn = v.spawn.filter((e) => e.handle !== handle); if (v.defaultAgent === handle) v.defaultAgent = ""; writeVault(v); }
export function setDefault(handle) { const v = readVault(); v.defaultAgent = handle; writeVault(v); }
export function addKey({ name, envName, service, value, note }) {
  const v = readVault();
  const [p] = protect([value]);
  const entry = { id: randomUUID(), name, envName, service: service || "", note: note || "", addedAt: new Date().toISOString(), protected: p };
  v.keys = v.keys.filter((k) => k.envName !== envName).concat(entry); // one value per env name
  writeVault(v);
  return entry;
}
export function removeKey(id) { const v = readVault(); v.keys = v.keys.filter((k) => k.id !== id); writeVault(v); }

export function readSettings() {
  const d = { fleetDir: "F:/GitHub/grudge-agent-bot/fleet", systems: [] };
  try { return { ...d, ...JSON.parse(readFileSync(SETTINGS, "utf8")) }; } catch { return d; }
}
export function writeSettings(s) { mkdirSync(WORKER_DIR, { recursive: true }); writeFileSync(SETTINGS, JSON.stringify(s, null, 2) + "\n"); }

// put KEY=value into an env file: replace the line if it is there, add it if not; the file stays owner-only
export function upsertEnv(file, key, value) {
  if (!/^[A-Z_][A-Z0-9_]*$/.test(key)) throw new Error("an env name is capitals, digits and _");
  if (/[\r\n]/.test(value)) throw new Error("a value can't span lines");
  const lines = existsSync(file) ? readFileSync(file, "utf8").split(/\r?\n/) : [];
  const i = lines.findIndex((l) => new RegExp(`^\\s*${key}\\s*=`).test(l));
  if (i >= 0) lines[i] = `${key}=${value}`; else { if (lines.length && lines[lines.length - 1] === "") lines.pop(); lines.push(`${key}=${value}`, ""); }
  writeFileSync(file, lines.join("\n"), { mode: 0o600 });
}
