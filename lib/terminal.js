// The deck's terminal: real commands in PowerShell (pwsh when installed) instead of the AI opening web pages to install
// things. Commands that only look run on their own; anything that changes the PC waits for the person's Approve; a few
// can't run at all. No profile, no prompt for input, a time limit, output cut to what's useful.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { WORKER_DIR } from "./vault.js";

const WIN = process.platform === "win32";
let shellCache = null;
export function shell() {
  if (shellCache) return shellCache;
  if (!WIN) return (shellCache = { cmd: "bash", args: (c) => ["-lc", c], name: "bash" });
  const pwsh = !spawnSync("pwsh", ["-v"], { windowsHide: true }).error;
  const exe = pwsh ? "pwsh" : "powershell";
  return (shellCache = { cmd: exe, name: pwsh ? "PowerShell 7" : "Windows PowerShell",
    args: (c) => ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", `$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; ${c}`] });
}

// only looks: runs without asking (each part of a pipeline / chain must look)
const LOOK = [
  /^(git)\s+(status|log|diff|show|branch|remote -v|rev-parse|ls-files|blame)\b/i,
  /^gh\s+(pr|issue|run|repo|release)\s+(list|view|status|checks)\b/i, /^gh\s+(auth status|api\s+[^-]*$)/i,
  /^(winget)\s+(list|search|show|--version)\b/i, /^(ollama)\s+(list|ps|show|--version)\b/i,
  /^(node|bun|npm|git|gh|pwsh|python|ollama)\s+(-v|--version|version)$/i,
  /^(dir|ls|pwd|whoami|hostname|where(\.exe)?|which|type|cat|echo)\b/i,
  /^(get-childitem|gci|get-content|gc|get-location|get-command|gcm|get-process|gps|get-service|test-path|resolve-path|get-item|select-string|measure-object|sort-object|select-object|format-table|ft|format-list|fl|out-string|where-object)\b/i,
  /^(npm)\s+(ls|list|view|outdated)\b/i, /^(bun)\s+(pm ls|outdated)\b/i,
];
// never, even with an OK: wiping disks or the system, credentials, turning protection off
// looks that can change things with one flag: these ask
const SNEAKY = [
  /^git\s+branch\b.*\s(-d|-D|-m|-M|-c|-C|-f|--delete|--move|--copy|--force|--set-upstream-to|-u|--edit-description)\b/,
  /^git\s+(log|diff|show)\b.*\s--output\b/i,
  /^git\s+remote\b(?!\s+-v\s*$)/i,
  /\s-(outfile|outvariable)\b/i,
];
const NEVER = [
  /\b(format(-volume)?|diskpart|bcdedit|cipher\s+\/w|vssadmin\s+delete)\b/i,
  /\brm\s+-[a-z]*r[a-z]*f?\s+(\/|~|[a-z]:\\?)\s*$/i,
  // a recursive delete aimed at a drive root, home or Windows, whichever order the arguments come in
  /^(?=[^|;]*\b(remove-item|rm|ri|del|rmdir|rd)\b)(?=[^|;]*-r(ecurse)?\b|[^|;]*\/s\b)(?=[^|;]*(\s|^)([a-z]:\\?|~[\\/]?|\$home|\$env:(userprofile|systemroot|windir))(\s|$|[;|]))/i,
  /\b(reg(\.exe)?\s+delete|set-mppreference|disable-?windowsdefender|netsh\s+advfirewall\s+set)\b/i,
  /\b(shutdown|stop-computer|restart-computer)\b/i,
  /(\.ssh|credentials?|vault\.json|\.spawn[\\/]token|sak_[a-z0-9])/i,
  // anything that would print a secret into the deck (and so to the AI and the log)
  /(\.env\b|\.grudge-secrets|[\\/]\.secrets\b|id_(rsa|ed25519|ecdsa)|\.npmrc|\.git-credentials|\.netrc|\.pgpass|\.aws[\\/]|\.azure[\\/]|\.kube[\\/]config)/i,
  /\bgh\s+auth\s+token\b|\bgit\s+credential\b|\bget-credential\b|\bconvertfrom-securestring\b|\bcmdkey\b|\bvaultcmd\b|\bnpm\s+token\b/i,
  // a hidden command can't be checked
  /\b(powershell|pwsh)(\.exe)?\b[^|;]*\s-(e|ec|en|enc|encodedcommand)\s/i,
  /\b(invoke-expression|iex)\b.*\b(iwr|irm|invoke-webrequest|invoke-restmethod|curl|wget)\b/i,
  /\b(curl|wget|iwr|irm)\b[^|]*\|\s*(sh|bash|iex|pwsh|powershell)\b/i,
];
export function classify(command) {
  const c = String(command || "").trim();
  if (!c) return { risk: "never", why: "say the command" };
  if (NEVER.some((r) => r.test(c))) return { risk: "never", why: "That command could wipe data, expose keys or turn off protection, so the deck never runs it. Run it yourself if you mean it." };
  // a command that only looks may run at once; anything that could also change something asks. Writing to a file
  // (> >>), script blocks and subexpressions ({ } $( ) backticks), the call/background operator (&) and more than one
  // line can hide a change inside a command that starts like a look.
  if (/[`{}<>]|\$\(|@\(|\r|\n/.test(c.replace(/&&/g, "")) || /(^|[^&])&([^&]|$)/.test(c)) return { risk: "ask" };
  const parts = c.split(/\s*(?:\|\||&&|;|\|)\s*/).filter(Boolean);
  if (parts.some((p) => SNEAKY.some((r) => r.test(p)))) return { risk: "ask" };
  return parts.every((p) => LOOK.some((r) => r.test(p))) ? { risk: "read" } : { risk: "ask" };
}

const strip = (s) => String(s).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\r(?!\n)/g, "\n");
export function run(command, { cwd, ms = 120000 } = {}) {
  const sh = shell();
  const dir = cwd && existsSync(cwd) ? cwd : WORKER_DIR;
  return new Promise((done) => {
    let out = "", killed = false;
    const c = spawn(sh.cmd, sh.args(String(command)), { cwd: existsSync(dir) ? dir : undefined, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1", CI: "1" } });
    const t = setTimeout(() => { killed = true; try { c.kill(); } catch {} }, ms);
    const add = (d) => { out += d; if (out.length > 200000) out = out.slice(-100000); };
    c.stdout.on("data", add); c.stderr.on("data", add);
    c.on("error", (e) => { clearTimeout(t); done({ code: -1, out: `${sh.name} couldn't start: ${e.message}` }); });
    c.on("close", (code) => {
      clearTimeout(t);
      const text = strip(out).trim();
      const tail = text.length > 3500 ? `…${text.slice(-3500)}` : text;
      done({ code, shell: sh.name, out: `${tail || "(no output)"}\n(exit ${killed ? `stopped after ${Math.round(ms / 1000)} s` : code})` });
    });
  });
}

// installing a known tool the standard way; winget asks Windows itself for elevation where a package needs it
export const wingetInstall = (id) => `winget install --id ${id} --exact --silent --accept-package-agreements --accept-source-agreements --disable-interactivity`;
