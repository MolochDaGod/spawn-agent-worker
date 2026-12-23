// Updates from the app's own GitHub releases: straight from GitHub when the repository is public, through gh's sign-in
// when it is private. A release carries SpawnAgentWorker.exe and SHA256SUMS.txt; the exe is installed only when its
// SHA-256 matches.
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

// Waits for this process to end, puts the new exe in its place, and starts it again (a new window opens). Run without
// -Run it only starts itself again through Start-Process and returns: a PowerShell spawned detached has no console and
// exits at once without running its script (2.1.0 and 2.2.0 downloaded updates but never installed them).
// The swap's inputs come in the environment (SWAP_PID, SWAP_NEW, SWAP_TARGET, and SWAP_ARGS: --background when the
// service updated itself with no window open), so no path needs quoting.
export const SWAP = `param([switch]$Run)
if (-not $Run) {
  Start-Process -FilePath powershell -WindowStyle Hidden -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'), '-Run')
  exit 0
}
$log = Join-Path $PSScriptRoot 'swap.log'
try { Wait-Process -Id ([int]$env:SWAP_PID) -Timeout 30 -ErrorAction SilentlyContinue } catch {}
$copied = $false
for ($i = 0; $i -lt 20; $i++) { try { Copy-Item -LiteralPath $env:SWAP_NEW -Destination $env:SWAP_TARGET -Force -ErrorAction Stop; $copied = $true; break } catch { Start-Sleep -Milliseconds 500 } }
Set-Content -LiteralPath $log -Value "copied: $copied"
# shortcuts made before 2.13 show Edge's icon: point them at the exe's own (the gold helmet badge)
try {
  $sh = New-Object -ComObject WScript.Shell
  foreach ($d in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) {
    $p = Join-Path $d 'Spawn Agent Worker.lnk'
    if (Test-Path -LiteralPath $p) { $l = $sh.CreateShortcut($p); if ($l.IconLocation -notlike ($env:SWAP_TARGET + '*')) { $l.IconLocation = $env:SWAP_TARGET + ',0'; $l.Save() } }
  }
} catch {}
if (-not $env:SWAP_NO_START) { if ($env:SWAP_ARGS) { Start-Process -FilePath $env:SWAP_TARGET -ArgumentList $env:SWAP_ARGS } else { Start-Process -FilePath $env:SWAP_TARGET } }
`;

// Starts swap.ps1's first half and waits for it: true once the swap runs on its own, else what went wrong.
export function startSwap(ps1, env) {
  return new Promise((resolve) => {
    const c = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ps1], { stdio: "ignore", windowsHide: true, env });
    const t = setTimeout(() => { try { c.kill(); } catch {} resolve("it took over 30 s"); }, 30000);
    c.on("error", (e) => { clearTimeout(t); resolve(e.message); });
    c.on("exit", (n) => { clearTimeout(t); resolve(n === 0 ? true : `exit ${n}`); });
  });
}

export async function install(tag, { args = [] } = {}) {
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
  const env = { ...psEnv(), SWAP_PID: String(process.pid), SWAP_NEW: exe, SWAP_TARGET: process.execPath, ...(args.length ? { SWAP_ARGS: args.join(" ") } : {}) };
  const started = await startSwap(ps1, env);
  if (started !== true) throw new Error(`Couldn't start the installer (${started}); nothing was installed. The checked download is in ${dir}.`);
  return { tag, sha256: got };
}
