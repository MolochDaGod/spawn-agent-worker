// Updates from the app's own GitHub releases, through gh's sign-in (the repository can stay private). A release
// carries SpawnAgentWorker.exe and SHA256SUMS.txt; the exe is installed only when its SHA-256 matches.
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { spawn } from "node:child_process";
import { gh } from "./github.js";
import { psEnv } from "./vault.js";

export const REPO = process.env.SPAWN_WORKER_REPO || "MolochDaGod/spawn-agent-worker";
export const ASSET = "SpawnAgentWorker.exe";
export const SUMS = "SHA256SUMS.txt";

export const parseVersion = (v) => { const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v || "").trim()); return m ? m.slice(1).map(Number) : null; };
export function newer(a, b) { // is version a newer than version b
  const x = parseVersion(a), y = parseVersion(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}
export function sumFor(text, name) { // sha256sum format: "<64 hex>  <name>" (or " *<name>")
  for (const line of String(text || "").split(/\r?\n/)) {
    const m = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line.trim());
    if (m && m[2].trim() === name) return m[1].toLowerCase();
  }
  return null;
}
export const compiled = () => basename(process.execPath).toLowerCase() === ASSET.toLowerCase();

export async function latest(current) {
  const base = { version: current, repo: REPO, repoUrl: `https://github.com/${REPO}`, compiled: compiled() };
  const r = await gh(["api", `repos/${REPO}/releases/latest`], 15000);
  if (!r.ok) return { ...base, error: /Not Found|404/.test(r.err) ? "No release on GitHub yet." : r.err };
  const j = JSON.parse(r.out);
  return {
    ...base, latest: j.tag_name, name: j.name, url: j.html_url, at: j.published_at, notes: String(j.body || "").slice(0, 4000),
    newer: newer(j.tag_name, current), ready: (j.assets || []).some((a) => a.name === ASSET) && (j.assets || []).some((a) => a.name === SUMS),
  };
}

// Waits for this process to end, puts the new exe in its place, and starts it again (a new window opens).
const SWAP = `param([int]$ProcId, [string]$New, [string]$Target)
try { Wait-Process -Id $ProcId -Timeout 30 -ErrorAction SilentlyContinue } catch {}
for ($i = 0; $i -lt 20; $i++) { try { Copy-Item -LiteralPath $New -Destination $Target -Force -ErrorAction Stop; break } catch { Start-Sleep -Milliseconds 500 } }
Start-Process -FilePath $Target
`;

export async function install(tag) {
  if (!compiled()) throw Object.assign(new Error("This copy runs from source: update it with git pull (then bun run build)."), { status: 400 });
  if (!parseVersion(tag)) throw Object.assign(new Error("not a release tag"), { status: 400 });
  const dir = mkdtempSync(join(tmpdir(), "spawn-worker-update-"));
  const r = await gh(["release", "download", tag, "-R", REPO, "-p", ASSET, "-p", SUMS, "-D", dir, "--clobber"], 300000);
  if (!r.ok) throw new Error(`download: ${r.err}`);
  const exe = join(dir, ASSET);
  const want = sumFor(readFileSync(join(dir, SUMS), "utf8"), ASSET);
  const got = createHash("sha256").update(readFileSync(exe)).digest("hex");
  if (!want || want !== got) throw new Error(`The download's SHA-256 (${got.slice(0, 12)}…) doesn't match the release's ${SUMS}; nothing was installed.`);
  const ps1 = join(dir, "swap.ps1");
  writeFileSync(ps1, SWAP);
  spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", ps1, "-ProcId", String(process.pid), "-New", exe, "-Target", process.execPath],
    { detached: true, stdio: "ignore", windowsHide: true, env: psEnv() }).unref();
  return { tag, sha256: got };
}
