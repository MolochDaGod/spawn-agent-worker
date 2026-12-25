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
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "…REDACTED(private key)"],
];
// key=value pairs in addresses, query strings, env lines and JSON whose name says secret
const NAMED = /((?:[?&;]|\b)(?:access_?token|refresh_?token|id_?token|auth_?token|token|api_?key|apikey|x-api-key|secret|client_?secret|password|passwd|signature|cookie)["']?\s*[=:]\s*["']?)([^\s"'&;,}]{6,})/gi;

// named: also hide values by their name (token=, api_key:). Off for a game's own code as the deck reads it: a line like
// `token = "abc123def"` must come back as written, or an edit aimed at it can't find it. Real key formats are hidden always.
export function redact(text, { named = true } = {}) {
  if (text == null) return text;
  let s = String(text);
  for (const [re, to] of PATTERNS) s = s.replace(re, to);
  if (named) s = s.replace(NAMED, (m, name, val) => (/^(REDACTED|…|true|false|null|undefined)/i.test(val) ? m : `${name}REDACTED`));
  return s;
}

// a Debug row, with its text and address cleaned
export const redactRow = (r) => (r ? { ...r, text: redact(r.text), url: redact(r.url) } : r);
