// Secrets never leave as text: whatever the deck shows, sends to an AI or writes to a log, and every Debug row, goes
// through redact() first. A page, a command or an error can print a token by accident; this keeps it out of sight.

const PATTERNS = [
  [/\b(sak|sbk)_[A-Za-z0-9_-]{8,}/g, "$1_…REDACTED"],                       // Spawn agent keys and one-time codes
  [/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, "gh…REDACTED"], // GitHub
  [/\bsk-(ant-|proj-)?[A-Za-z0-9_-]{20,}/g, "sk-…REDACTED"],               // OpenAI / Anthropic style
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, "xox…REDACTED"],                    // Slack
  [/\bAKIA[0-9A-Z]{16}\b/g, "AKIA…REDACTED"],                               // AWS access key id
  [/\b\d{8,10}:AA[A-Za-z0-9_-]{30,}/g, "…REDACTED(telegram)"],              // Telegram bot token
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, "eyJ…REDACTED(jwt)"], // JWTs
  [/\b(Bearer|Basic|token)\s+[A-Za-z0-9._~+/=-]{16,}/gi, "$1 …REDACTED"],   // Authorization values
  // a key whose end was cut off hides everything after its header
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, "…REDACTED(private key)"],
];
// one whose start was cut off: the base64 lines before its footer
const PEM_TAIL = /(?:^|\n)(?:[A-Za-z0-9+/=]+\r?\n)*[A-Za-z0-9+/=]*-----END [A-Z ]*PRIVATE KEY-----/g;
// key=value pairs in addresses, query strings, env lines and JSON whose name says secret, with whatever comes before it
// or after it in the name (GRUDGE_AGENT_CHAT_SECRET, MY_API_KEY, AWS_SECRET_ACCESS_KEY, secretKey)
const NAMED = /((?<![A-Za-z0-9_-])[A-Za-z0-9_-]{0,60}?(?:token|secret|password|passwd|passphrase|api[_-]?key|access[_-]?key|private[_-]?key|signature|cookie|credential)(?:[_-]?(?:id|key|value|hash|b64|base64|access[_-]?key))*["']?\s*[=:]\s*["']?)([^\s"'&;,}]{6,})/gi;
const SECRET_NAME = /(?:token|secret|password|passwd|passphrase|api[_-]?key|access[_-]?key|private[_-]?key|signature|cookie|credential)(?:[_-]?(?:id|key|value|hash|b64|base64|access[_-]?key))*$/i;
const PLACEHOLDER = /^(…?REDACTED(\([\w ]+\))?|true|false|null|undefined)$/i; // the whole value, not how it starts

// named: also hide values by their name (token=, api_key:). Off for a game's own code as the deck reads it: a line like
// `token = "abc123def"` must come back as written, or an edit aimed at it can't find it. Real key formats are hidden always.
export function redact(text, { named = true } = {}) {
  if (text == null) return text;
  let s = String(text);
  for (const [re, to] of PATTERNS) s = s.replace(re, to);
  if (s.includes("PRIVATE KEY-----")) s = s.replace(PEM_TAIL, "\n…REDACTED(private key)");
  if (named) s = s.replace(NAMED, (m, name, val) => (PLACEHOLDER.test(val) ? m : `${name}REDACTED`));
  return s;
}

// every string in a value (a tool's arguments, an event), cleaned; one kept under a secret name ({ token: "…" }) is hidden whole
const byName = (k, x, opts) => (opts?.named !== false && typeof x === "string" && x.length >= 6 && SECRET_NAME.test(k) && !PLACEHOLDER.test(x) ? "REDACTED" : redactDeep(x, opts));
export function redactDeep(v, opts) {
  if (typeof v === "string") return redact(v, opts);
  if (Array.isArray(v)) return v.map((x) => redactDeep(x, opts));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [redact(k, opts), byName(k, x, opts)]));
  return v;
}

// a Debug row, with its text and every address in it cleaned
export const redactRow = (r) => (r ? { ...r, text: redact(r.text), url: redact(r.url), ...(r.tab ? { tab: redact(r.tab) } : {}), ...(r.page ? { page: redact(r.page) } : {}) } : r);
