// The always-on service: one copy per Windows user, found again by later launches; started at sign-in (and every five
// minutes, which does nothing while it runs) by a Task Scheduler task of this user's; its log and its activity record.
import { redact, redactDeep } from "./redact.js";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { inspect } from "node:util";
import { spawn } from "node:child_process";
import { psEnv, WORKER_DIR } from "./vault.js";

export const TASK = "SpawnAgentWorker";
export const serviceFile = () => join(WORKER_DIR, "service.json");
export const logDir = () => join(WORKER_DIR, "logs");
const activityFile = () => join(WORKER_DIR, "activity.jsonl");

// ---------- one copy ----------
export function readLock(file = serviceFile()) {
  try { const l = JSON.parse(readFileSync(file, "utf8")); return l && l.port && l.key ? l : null; } catch { return null; }
}
// The copy that holds the lock, if it answers with its key; else null (none, or one that ended without clearing it)
export async function findLive({ file = serviceFile(), fetchImpl = fetch } = {}) {
  const l = readLock(file);
  if (!l) return null;
  try {
    const r = await fetchImpl(`http://127.0.0.1:${l.port}/api/ping?probe=1`, { headers: { "x-worker-key": l.key }, signal: AbortSignal.timeout(2000) });
    if (r.ok) return { ...l, url: `http://127.0.0.1:${l.port}/#k=${l.key}` };
  } catch {}
  return null;
}
// The lock holds this copy's window key: anything running as this Windows user could already read the vault, so the
// key only keeps web pages out, as before. The file is the user's own.
export function writeLock(info, file = serviceFile()) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(info, null, 2) + "\n", { mode: 0o600 });
}
export function clearLock(pid, file = serviceFile()) {
  const l = readLock(file);
  if (l && l.pid === pid) rmSync(file, { force: true });
}

// ---------- Start with Windows ----------
function ps(script, env = {}) {
  return new Promise((done) => {
    const enc = Buffer.from("$ErrorActionPreference = 'Stop'\n" + script, "utf16le").toString("base64");
    const c = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", enc], { windowsHide: true, env: { ...psEnv(), ...env } });
    let out = "", err = "";
    c.stdout.on("data", (d) => (out += d)); c.stderr.on("data", (d) => (err += d));
    const t = setTimeout(() => { try { c.kill(); } catch {} }, 30000);
    c.on("error", (e) => { clearTimeout(t); done({ ok: false, out: "", err: e.message }); });
    c.on("exit", (n) => { clearTimeout(t); done({ ok: n === 0, out: out.trim(), err: err.trim().split("\n")[0] }); });
  });
}

// Two triggers: at sign-in, and every 5 minutes from now on, indefinitely (a time trigger: a sign-in trigger's own
// repeat starts only at the next sign-in, so it wouldn't cover the time until then). The task doesn't start a second
// copy while its own is running, and a copy it starts while another holds the lock ends at once: so this only ever
// restarts a copy that has stopped.
export const REGISTER = `$me = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$a = New-ScheduledTaskAction -Execute $env:SAW_EXE -Argument '--background' -WorkingDirectory (Split-Path -Parent $env:SAW_EXE)
$logon = New-ScheduledTaskTrigger -AtLogOn -User $me
$every = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)
$s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
$p = New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $env:SAW_TASK -Action $a -Trigger @($logon, $every) -Settings $s -Principal $p -Description 'Spawn Agent Worker: starts at sign-in, and again within 5 minutes if it stops.' -Force | Out-Null
'registered'`;
export const UNREGISTER = `$t = Get-ScheduledTask -TaskName $env:SAW_TASK -ErrorAction SilentlyContinue
if ($t) { Unregister-ScheduledTask -TaskName $env:SAW_TASK -Confirm:$false }
'removed'`;
export const QUERY = `$t = Get-ScheduledTask -TaskName $env:SAW_TASK -ErrorAction SilentlyContinue
if (-not $t) { '{}' } else {
  $i = Get-ScheduledTaskInfo -TaskName $env:SAW_TASK
  $r = @($t.Triggers | Where-Object { $_.Repetition.Interval }) | Select-Object -First 1
  ConvertTo-Json -Compress @{ exe = [string]$t.Actions[0].Execute; args = [string]$t.Actions[0].Arguments; state = [string]$t.State
    every = [string]$r.Repetition.Interval; for = [string]$r.Repetition.Duration; next = [string]$i.NextRunTime
    triggers = @($t.Triggers | ForEach-Object { [string]$_.CimClass.CimClassName -replace '^MSFT_Task|Trigger$', '' }) -join ',' } }`;

export async function autostart(on, { exe = process.execPath, task = TASK } = {}) {
  if (process.platform !== "win32") return { ok: false, error: "Start with Windows is for Windows." };
  if (on && !/SpawnAgentWorker\.exe$/i.test(exe)) return { ok: false, error: "This copy runs from source: install the app (install.ps1) for Start with Windows." };
  const r = await ps(on ? REGISTER : UNREGISTER, { SAW_EXE: exe, SAW_TASK: task });
  stateCache.delete(task);
  return r.ok ? { ok: true, ...(await autostartState({ task })) } : { ok: false, error: r.err || r.out };
}
// asking Windows takes a few seconds: the answer is kept for a minute (a change made here clears it)
const stateCache = new Map();
export async function autostartState({ task = TASK, fresh = false } = {}) {
  if (process.platform !== "win32") return { registered: false };
  const c = stateCache.get(task);
  if (!fresh && c && Date.now() - c.at < 60_000) return c.value;
  const r = await ps(QUERY, { SAW_TASK: task });
  let value;
  try { const j = JSON.parse(r.out || "{}"); value = j.exe ? { registered: true, ...j } : { registered: false }; } catch { value = { registered: false, error: r.err }; }
  stateCache.set(task, { at: Date.now(), value });
  return value;
}
// A task made by 2.7.0 or 2.7.1 repeats only from the next sign-in: it lacks the time trigger. Remade, same exe.
export const needsRemake = (st, exe) => !!(st && st.registered && String(st.exe || "").toLowerCase() === String(exe || "").toLowerCase() && !/\bTime\b/.test(st.triggers || ""));
export async function ensureAutostart({ exe = process.execPath, task = TASK } = {}) {
  if (process.platform !== "win32" || !/SpawnAgentWorker\.exe$/i.test(exe)) return { changed: false };
  const st = await autostartState({ task, fresh: true });
  if (!needsRemake(st, exe)) return { changed: false };
  const r = await autostart(true, { exe, task });
  return { changed: r.ok, error: r.ok ? "" : r.error };
}

// ---------- log and activity ----------
const day = (d = new Date()) => d.toLocaleDateString("sv"); // YYYY-MM-DD, local
export function pruneLogs(dir = logDir(), keepDays = 14, now = Date.now()) {
  try {
    for (const f of readdirSync(dir)) if (/^service-\d{4}-\d\d-\d\d\.log$/.test(f) && now - statSync(join(dir, f)).mtimeMs > keepDays * 86400_000) rmSync(join(dir, f), { force: true });
  } catch {}
}
// Everything the service prints also goes to logs/service-<day>.log (14 days kept)
export function startLog(dir = logDir()) {
  mkdirSync(dir, { recursive: true });
  pruneLogs(dir);
  for (const k of ["log", "warn", "error"]) {
    const orig = console[k].bind(console);
    console[k] = (...a) => {
      orig(...a);
      try { appendFileSync(join(dir, `service-${day()}.log`), `${new Date().toISOString()} ${k === "log" ? "" : k.toUpperCase() + " "}${a.map((x) => (typeof x === "string" ? x : inspect(x, { depth: 3 }))).join(" ")}\n`); } catch {}
    };
  }
}

// What the service did on its own, and every alert it sent: one JSON line each, never a token or a key
export function activity(kind, text, extra = {}, file = activityFile()) {
  const e = { ...redactDeep(extra), at: new Date().toISOString(), kind, text: redact(String(text)).slice(0, 600) };
  try {
    mkdirSync(dirname(file), { recursive: true });
    if (existsSync(file) && statSync(file).size > 1_000_000) renameSync(file, file.replace(/\.jsonl$/, ".1.jsonl"));
    appendFileSync(file, JSON.stringify(e) + "\n");
  } catch {}
  return e;
}
export function readActivity(limit = 200, file = activityFile()) {
  try {
    return readFileSync(file, "utf8").trim().split("\n").slice(-limit).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).reverse();
  } catch { return []; }
}
