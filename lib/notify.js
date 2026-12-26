// Alerts on Telegram, through the studio's own bot (@grudagamebot on Railway): POST <bot>/telegram/notify with the bot's
import { redact } from "./redact.js";
// GRUDGE_AGENT_CHAT_SECRET. Lines are gathered for a few seconds and sent at most once a minute, so a busy hour is a few
// messages, not dozens. A send that fails is tried again later, three times, then dropped and noted in the activity log.

export const escapeHtml = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));

// one line of a message: the bold part and the rest, both escaped (the bot sends with parse_mode HTML)
export const line = (head, rest = "") => `<b>${escapeHtml(head)}</b>${rest ? " " + escapeHtml(rest) : ""}`;

export const LIMIT = 3900; // Telegram allows 4096 characters

export async function telegramSend({ url, secret, userId, text }, fetchImpl = fetch) {
  text = String(text).split(/(<\/?b>)/).map((t) => (/^<\/?b>$/.test(t) ? t : redact(t))).join(""); // an alert never carries a token; its tags stay whole
  const base = String(url || "").trim().replace(/\/+$/, "");
  // settings not finished: 400 (the person fixes them), unlike the bot failing (502)
  const unset = (m) => Object.assign(new Error(m), { status: 400 });
  if (!/^https:\/\/[^\s/]+/.test(base)) throw unset("The bot's address isn't set (https://…).");
  if (!/^\d{3,15}$/.test(String(userId || ""))) throw unset("Your Telegram user id isn't set (digits).");
  if (!secret) throw unset("GRUDGE_AGENT_CHAT_SECRET isn't in the vault.");
  const r = await fetchImpl(`${base}/telegram/notify`, {
    method: "POST", headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
    body: JSON.stringify({ telegramUserId: String(userId), text: String(text).slice(0, LIMIT) }), signal: AbortSignal.timeout(15000),
  });
  const b = await r.json().catch(() => ({}));
  if (!r.ok || b.ok === false) throw new Error(r.status === 401 ? "The bot refused the secret (401): GRUDGE_AGENT_CHAT_SECRET here and on Railway differ." : `The bot answered ${r.status}${b.error ? ": " + b.error : ""}`);
  return true;
}

// A queue that sends lines in batches: the first line of a quiet spell waits `gather` ms for the rest of its burst,
// and batches are at least `every` ms apart. send(text) is the sender; onDrop(lines, error) hears about a dropped batch.
export function makeNotifier({ send, every = 60_000, gather = 3000, now = Date.now, later = setTimeout, cancel = clearTimeout, onDrop = () => {}, onSent = () => {} }) {
  const q = [];
  let last = -Infinity, timer = null, failures = 0, lastError = "", sentAt = null;
  const schedule = () => {
    if (timer || !q.length) return;
    const backoff = failures ? Math.min(every * 2 ** failures, 15 * 60_000) : every;
    timer = later(flush, Math.max(gather, last + backoff - now()));
  };
  async function flush() {
    if (timer) { cancel(timer); timer = null; }
    if (!q.length) return;
    const lines = [];
    let size = 0;
    while (q.length && size + q[0].length + 1 < LIMIT - 40) { size += q[0].length + 1; lines.push(q.shift()); }
    if (!lines.length) lines.push(q.shift().slice(0, LIMIT - 40)); // one line longer than a message
    const text = lines.join("\n") + (q.length ? `\n… ${q.length} more in the next message` : "");
    last = now();
    try { await send(text); failures = 0; lastError = ""; sentAt = new Date().toISOString(); onSent(lines.length); }
    catch (e) {
      failures++; lastError = String((e && e.message) || e);
      if (failures <= 3) q.unshift(...lines); else { failures = 0; onDrop(lines, e); }
    }
    schedule();
  }
  return { push(l) { if (l) { q.push(String(l)); schedule(); } }, flush, pending: () => q.length, status: () => ({ pending: q.length, failures, lastError, sentAt }) };
}
