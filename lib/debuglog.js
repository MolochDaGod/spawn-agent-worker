// Live debugging: what the game's page does in the smart browser (console, uncaught errors, failed and erroring
// requests), and what its scripts log on Spawn, as one stream of entries the Debug tab shows as they happen.
//   entry: { n, at, source: "page" | "spawn", level: "error" | "warn" | "info" | "log" | "debug", kind, text, url, line, col, tab }

import { redact, redactRow } from "./redact.js";

const LEVEL = { error: "error", assert: "error", warning: "warn", warn: "warn", info: "info", log: "log", debug: "debug", verbose: "debug", trace: "debug", dir: "log", table: "log" };
// cleaned before it is cut: a private key that lost its end would no longer be recognized
const short = (s, n = 2000) => { const t = redact(String(s ?? "").slice(0, 50000)); return t.length > n ? t.slice(0, n) + "…" : t; };

// one console argument as text: strings as they are, objects by their preview, errors by their description
export function argText(a) {
  if (!a) return "";
  if (a.type === "string") return a.value;
  if (a.unserializableValue) return a.unserializableValue;
  if ("value" in a && a.type !== "object") return String(a.value);
  if (a.subtype === "error" || a.subtype === "regexp" || a.subtype === "date") return a.description || a.className || "";
  if (a.preview && a.preview.properties) {
    const p = a.preview.properties.map((x) => (a.subtype === "array" ? "" : x.name + ": ") + (x.type === "string" ? JSON.stringify(x.value) : x.value)).join(", ");
    return a.subtype === "array" ? `[${p}${a.preview.overflow ? ", …" : ""}]` : `{${p}${a.preview.overflow ? ", …" : ""}}`;
  }
  return a.description || a.className || a.type || "";
}

const top = (st) => (st && st.callFrames && st.callFrames[0]) || null;

// a DevTools protocol event → an entry (or null for events that aren't worth showing)
export function fromCdp(method, p, tab = "") {
  switch (method) {
    case "Runtime.consoleAPICalled": {
      const f = top(p.stackTrace), first = p.args && p.args[0];
      const gpu = first && first.type === "string" && first.value.startsWith("[webgpu] ");
      return { source: "page", level: LEVEL[p.type] || "log", kind: gpu ? "webgpu" : "console", text: short((p.args || []).map(argText).join(" ")), url: f ? f.url : "", line: f ? f.lineNumber + 1 : null, col: f ? f.columnNumber + 1 : null, tab };
    }
    case "Runtime.exceptionThrown": {
      const d = p.exceptionDetails || {}, f = top(d.stackTrace);
      const text = (d.exception && (d.exception.description || d.exception.value)) || d.text || "Uncaught error";
      return { source: "page", level: "error", kind: "exception", text: short(text), url: d.url || (f && f.url) || "", line: d.lineNumber != null ? d.lineNumber + 1 : f ? f.lineNumber + 1 : null, col: d.columnNumber != null ? d.columnNumber + 1 : null, tab };
    }
    case "Log.entryAdded": {
      const e = p.entry || {};
      if (e.source === "console-api") return null; // already have it from Runtime.consoleAPICalled
      if (e.source === "network") return null;     // the same failure comes from Network.* with its address and status
      return { source: "page", level: LEVEL[e.level] || "log", kind: e.source || "browser", text: short(e.text), url: e.url || "", line: e.lineNumber != null ? e.lineNumber + 1 : null, col: null, tab };
    }
    case "Network.loadingFailed":
      if (p.canceled) return null;
      return { source: "page", level: "error", kind: "network", text: short(`${p.type || "request"} failed: ${p.errorText || "unknown"}${p.blockedReason ? ` (blocked: ${p.blockedReason})` : ""}`), url: p.__url || "", line: null, col: null, tab };
    case "Network.responseReceived": {
      const r = p.response || {};
      if (!(r.status >= 400)) return null;
      if (/\/favicon\.ico(\?|$)/.test(r.url || "")) return null; // the browser asks for it on its own; not the game's
      return { source: "page", level: r.status >= 500 ? "error" : "warn", kind: "network", text: `${r.status} ${r.statusText || ""} ${p.type || ""}`.trim(), url: r.url || "", line: null, col: null, tab };
    }
  }
  return null;
}

// Spawn's agent/logs body, whatever its shape (rows of objects or strings, under logs / rows / data or at the top)
export function fromSpawnLogs(body) {
  const rows = Array.isArray(body) ? body : body && (body.logs || body.rows || body.data || body.entries || body.lines) || [];
  return (Array.isArray(rows) ? rows : []).map((r) => redactRow((() => {
    if (typeof r === "string") { const m = r.match(/^\s*\[?(error|warn(?:ing)?|info|log|debug)\]?[:\s]/i); return { source: "spawn", level: m ? LEVEL[m[1].toLowerCase()] || "log" : /error|exception|threw/i.test(r) ? "error" : "log", kind: "script", text: short(r), url: "", line: null, col: null, at: null }; }
    const text = r.message ?? r.msg ?? r.text ?? r.line ?? JSON.stringify(r);
    const lvl = String(r.level || r.type || r.severity || (/error|exception/i.test(text) ? "error" : "log")).toLowerCase();
    const at = r.at || r.time || r.ts || r.timestamp || r.createdAt || null;
    return { source: "spawn", level: LEVEL[lvl] || (lvl.startsWith("err") ? "error" : "log"), kind: "script", text: short(text), url: r.file || r.script || r.url || "", line: r.line ?? null, col: r.col ?? r.column ?? null, at: at ? new Date(typeof at === "number" && at < 1e12 ? at * 1000 : at).getTime() || null : null };
  })()));
}

// a ring of the latest entries. n names a row; u is when it last changed (a repeat counts), so a window that asks for
// "everything after u" also gets the rows whose count went up.
export class DebugLog {
  constructor(max = 1000) { this.max = max; this.rows = []; this.n = 0; }
  add(e, at = Date.now()) {
    if (!e) return null;
    e = redactRow(e); // a page that logs a token shows REDACTED, in the window, to the AI and in copies
    const last = this.rows[this.rows.length - 1];
    // the same line again (a log in a render loop): count it instead of flooding the list
    if (last && ["text", "url", "level", "source", "kind", "line", "col", "tab", "page"].every((k) => (last[k] ?? null) === (e[k] ?? null)) && at - last.at < 60_000) { last.repeat = (last.repeat || 1) + 1; last.at = at; last.u = ++this.n; return last; }
    const n = ++this.n, row = { ...e, n, u: n, at: e.at || at };
    this.rows.push(row);
    if (this.rows.length > this.max) this.rows.splice(0, this.rows.length - this.max);
    return row;
  }
  since(n = 0, filter = {}) {
    return this.rows.filter((r) => r.u > n && (!filter.level || (filter.level === "error" ? r.level === "error" : filter.level === "warn" ? r.level === "error" || r.level === "warn" : true)) && (!filter.source || r.source === filter.source));
  }
  counts() { const c = { error: 0, warn: 0, total: this.rows.length }; for (const r of this.rows) if (r.level === "error") c.error++; else if (r.level === "warn") c.warn++; return c; }
  clear() { this.rows = []; }
}
