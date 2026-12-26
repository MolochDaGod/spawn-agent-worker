// The deck's terminal: real commands in PowerShell (pwsh when installed) instead of the AI opening web pages to install
// things. Commands that only look run on their own; anything that changes the PC waits for the person's Approve; a few
// can't run at all. No profile, no prompt for input, a time limit, output cut to what's useful.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { WORKER_DIR } from "./vault.js";
import { redact } from "./redact.js";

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
  /^(git)\s+(status|log|diff|show|remote -v|rev-parse|ls-files|blame)\b/i,
  // git branch only lists with these options; any other option or a name creates, moves or deletes
  /^git\s+branch(\s+(-a|-r|-v|-vv|-l|--all|--remotes|--list|--show-current|--verbose))*\s*$/i,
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
  /^git\s+(log|diff|show)\b.*\s--(output|ext-diff|textconv)\b/i,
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
  /(\.env\b|\.grudge-secrets|(^|[\s\\/=,])\.secrets\b|id_(rsa|ed25519|ecdsa)|\.npmrc|\.git-credentials|\.netrc|\.pgpass|\.aws[\\/]|\.azure[\\/]|\.kube[\\/]config)/i,
  /\bgh(\.exe)?\s[^|;]*\bauth\s+token\b|\bgit(\.exe)?\s[^|;]*\bcredential\b|\bget-credential\b|\bconvertfrom-securestring\b|\bcmdkey\b|\bvaultcmd\b|\bnpm(\.cmd)?\s+token\b/i,
  /\bgh(\.exe)?\s[^|;]*\bauth\s+status\b[^|;]*\s(--show-token|-t)\b/i,
  // the environment holds keys: listing it, or printing a secret-named variable
  /(^|[\s,=])(env|(microsoft\.powershell\.core\\)?environment:):([\\/*\s,]|$)/i,
  /\benv:[\\/]?\w*(token|secret|passw|api_?key|_key\b|credential|cookie)/i,
  // a hidden command can't be checked
  /\b(powershell|pwsh)(\.exe)?\b[^|;]*\s[-/](ec|e(n(c(o(d(e(d(c(o(m(m(a(n(d)?)?)?)?)?)?)?)?)?)?)?)?)?)([\s:]|$)/i,
  /\b(invoke-expression|iex)\b.*\b(iwr|irm|invoke-webrequest|invoke-restmethod|curl|wget)\b/i,
  /\b(curl|wget|iwr|irm)\b[^|]*\|\s*(sh|bash|iex|pwsh|powershell)\b/i,
];
// a wildcard that would open a secret file (Get-Content .e* reads .env)
const SECRET_NAMES = [".env", ".env.local", ".npmrc", ".netrc", ".git-credentials", ".pgpass", ".secrets", ".grudge-secrets", "id_rsa", "id_ed25519", "id_ecdsa"];
const READS_FILES = /^(type|cat|get-content|gc|select-string)\b/i;
const globs = (part) => part.split(/[\s,=]+/).slice(1).filter((w) => /[*?[]/.test(w));
const opensSecret = (w) => {
  const base = w.split(/[\\/]/).pop();
  if (!/^(\.|id)/i.test(base)) return false; // * and *.js are asked about, below
  try { const re = new RegExp("^" + base.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$", "i"); return SECRET_NAMES.some((n) => re.test(n)); } catch { return true; }
};
export function classify(command) {
  const raw = String(command || "").trim();
  // the shell drops quotes and carets around a word before the program sees it, so the rules look at it without them
  const c = raw.replace(/["'^]/g, "");
  if (!c) return { risk: "never", why: "say the command" };
  const parts = c.split(/\s*(?:\|\||&&|;|\|)\s*/).filter(Boolean);
  if (NEVER.some((r) => r.test(raw) || r.test(c)) || parts.some((p) => READS_FILES.test(p) && globs(p).some(opensSecret))) return { risk: "never", why: "That command could wipe data, expose keys or turn off protection, so the deck never runs it. Run it yourself if you mean it." };
  // a command that only looks may run at once; anything that could also change something asks. Writing to a file
  // (> >>), script blocks and expressions ({ } ( ) backticks), the call/background operator (&) and more than one
  // line can hide a change inside a command that starts like a look.
  if (/[`{}<>()]|\r|\n/.test(raw) || /(^|[^&])&([^&]|$)/.test(c)) return { risk: "ask" };
  if (parts.some((p) => SNEAKY.some((r) => r.test(p)) || (READS_FILES.test(p) && globs(p).length))) return { risk: "ask" };
  return parts.every((p) => LOOK.some((r) => r.test(p))) ? { risk: "read" } : { risk: "ask" };
}

const strip = (s) => String(s).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\r(?!\n)/g, "\n");
// what a command inherits: this PC's environment without the secrets in it, so none can be printed into the deck
const SECRET_ENV = /token|secret|passw|passphrase|credential|cookie|api_?key|_key$|_pat$|(database|redis|mongo\w*)_ur[il]$/i;
export const childEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([k]) => !SECRET_ENV.test(k)));
export function run(command, { cwd, ms = 120000 } = {}) {
  const sh = shell();
  const dir = cwd && existsSync(cwd) ? cwd : WORKER_DIR;
  return new Promise((done) => {
    let out = "", killed = false;
    const c = spawn(sh.cmd, sh.args(String(command)), { cwd: existsSync(dir) ? dir : undefined, windowsHide: true, env: { ...childEnv(), GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1", CI: "1" } });
    const t = setTimeout(() => { killed = true; try { c.kill(); } catch {} }, ms);
    const add = (d) => { out += d; if (out.length > 200000) out = out.slice(-100000); };
    c.stdout.on("data", add); c.stderr.on("data", add);
    c.on("error", (e) => { clearTimeout(t); done({ code: -1, out: `${sh.name} couldn't start: ${e.message}` }); });
    c.on("close", (code) => {
      clearTimeout(t);
      const text = redact(strip(out).trim()); // before the cut: half a private key wouldn't be recognized
      const tail = text.length > 3500 ? `…${text.slice(-3500)}` : text;
      done({ code, shell: sh.name, out: `${tail || "(no output)"}\n(exit ${killed ? `stopped after ${Math.round(ms / 1000)} s` : code})` });
    });
  });
}

// installing a known tool the standard way; winget asks Windows itself for elevation where a package needs it
export const wingetInstall = (id) => `winget install --id ${id} --exact --silent --accept-package-agreements --accept-source-agreements --disable-interactivity`;
