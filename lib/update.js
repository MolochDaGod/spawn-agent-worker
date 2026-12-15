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

// The latest release: GitHub's public API first (anyone, no sign-in, when the repository is public), then gh's
// sign-in (a private repository).
async function latestRelease() {
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: "application/vnd.github+json", "User-Agent": "SpawnAgentWorker" }, signal: AbortSignal.timeout(10000) });
    if (r.ok) return { release: await r.json(), via: "public" };
  } catch {}
  const r = await gh(["api", `repos/${REPO}/releases/latest`], 15000);
  if (!r.ok) return { error: /Not Found|404/.test(r.err) ? "No release on GitHub yet (or this repository is private and gh isn't signed in to it)." : r.err };
  return { release: JSON.parse(r.out), via: "gh" };
}

export async function latest(current) {
  const base = { version: current, repo: REPO, repoUrl: `https://github.com/${REPO}`, compiled: compiled() };
  const got = await latestRelease();
  if (got.error) return { ...base, error: got.error };
  const j = got.release;
  return {
    via: got.via,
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
  const rel = await latestRelease();
  const assets = rel.release && rel.release.tag_name === tag && rel.via === "public" ? rel.release.assets || [] : [];
  const url = (name) => (assets.find((a) => a.name === name) || {}).browser_download_url;
  if (url(ASSET) && url(SUMS)) {
    for (const name of [ASSET, SUMS]) {
      const r = await fetch(url(name), { headers: { "User-Agent": "SpawnAgentWorker" }, signal: AbortSignal.timeout(300000) });
      if (!r.ok) throw new Error(`download ${name}: HTTP ${r.status}`);
      writeFileSync(join(dir, name), Buffer.from(await r.arrayBuffer()));
    }
  } else {
    const r = await gh(["release", "download", tag, "-R", REPO, "-p", ASSET, "-p", SUMS, "-D", dir, "--clobber"], 300000);
    if (!r.ok) throw new Error(`download: ${r.err}`);
  }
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
