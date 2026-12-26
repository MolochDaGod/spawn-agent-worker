// The smart browser: a hidden Edge (or Chrome) the app drives over the DevTools protocol, shown live in the app.
//   You see it and use it from the Browser page (each frame is streamed to the window; clicks, keys and the wheel go
//   back), and the command deck's AI drives the same tabs with look / click / type.
//   Who it is: "guest" and "agent:<handle>" start from an empty profile that is deleted when the browser stops
//   (an agent signs in with a one-use Spawn login link); "you" keeps its profile on this PC, so you sign in once.
//   The debugging port is on 127.0.0.1, picked at random, and only accepts connections without a web page's Origin.
import { WATCH, gpuFlags, gpuReport, gpuSafe, lastGpu, setGpuSafe } from "./gpu.js";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { findPrivateBrowser } from "./window.js";
import { DebugLog, fromCdp } from "./debuglog.js";

export const VIEW = { width: 1280, height: 800 };
const FOLLOW = [{ type: "iframe", exclude: false }, { type: "worker", exclude: false }]; // what Debug listens to inside a page
const LIVE = new Set(); // profile folders of browsers this process has running

// Keys by name, for the AI and for keys the window sends: [key, code, Windows key code]
const KEYS = {
  Enter: ["Enter", "Enter", 13], Tab: ["Tab", "Tab", 9], Escape: ["Escape", "Escape", 27], Backspace: ["Backspace", "Backspace", 8],
  Delete: ["Delete", "Delete", 46], Space: [" ", "Space", 32], ArrowUp: ["ArrowUp", "ArrowUp", 38], ArrowDown: ["ArrowDown", "ArrowDown", 40],
  ArrowLeft: ["ArrowLeft", "ArrowLeft", 37], ArrowRight: ["ArrowRight", "ArrowRight", 39], PageUp: ["PageUp", "PageUp", 33],
  PageDown: ["PageDown", "PageDown", 34], Home: ["Home", "Home", 36], End: ["End", "End", 35],
};
export function keyInfo(name) {
  const n = String(name || "");
  const alias = { esc: "Escape", return: "Enter", up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight", space: "Space", " ": "Space" }[n.toLowerCase()] || n;
  if (KEYS[alias]) { const [key, code, keyCode] = KEYS[alias]; return { key, code, keyCode, text: key === "Enter" ? "\r" : key === " " ? " " : "" }; }
  if (/^[a-z]$/i.test(alias)) return { key: alias, code: "Key" + alias.toUpperCase(), keyCode: alias.toUpperCase().charCodeAt(0), text: alias };
  if (/^Key[A-Z]$/.test(alias)) return { key: alias[3].toLowerCase(), code: alias, keyCode: alias.charCodeAt(3), text: alias[3].toLowerCase() };
  if (/^[0-9]$/.test(alias)) return { key: alias, code: "Digit" + alias, keyCode: alias.charCodeAt(0), text: alias };
  return null;
}

// Runs in the page: what the AI reads (title, address, the visible things to press or fill, numbered, and the words)
export const SNAPSHOT = `(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); if (r.width < 3 || r.height < 3 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) return false; const s = getComputedStyle(el); return s.visibility !== "hidden" && s.display !== "none" && +s.opacity > 0.05; };
  const label = (el) => (el.getAttribute("aria-label") || el.innerText || el.value || el.placeholder || el.title || el.getAttribute("alt") || el.name || "").trim().replace(/\\s+/g, " ").slice(0, 70);
  document.querySelectorAll("[data-saw]").forEach((e) => e.removeAttribute("data-saw"));
  const sel = 'a[href], button, input:not([type=hidden]), textarea, select, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [role=textbox], [contenteditable=""], [contenteditable=true], [onclick]';
  const els = [...document.querySelectorAll(sel)].filter(vis).slice(0, 150);
  const a = document.activeElement;
  return { url: location.href, title: document.title, scrollY: Math.round(scrollY), height: document.documentElement.scrollHeight, view: innerHeight,
    focus: a && a !== document.body ? (a.tagName.toLowerCase() + (a.type ? ":" + a.type : "") + (a.isContentEditable ? ":editable" : "") + " " + JSON.stringify(label(a))) : "",
    els: els.map((el, i) => { el.setAttribute("data-saw", i + 1); const r = el.getBoundingClientRect();
      return { n: i + 1, tag: el.tagName.toLowerCase(), type: (el.getAttribute("type") || el.getAttribute("role") || "").toLowerCase(), label: label(el), x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; }),
    text: (document.body ? document.body.innerText : "").replace(/\\n{3,}/g, "\\n\\n").slice(0, 3000) };
})()`;

// The page as text for the AI
export function describe(s) {
  if (!s) return "No page.";
  const els = s.els.map((e) => `[${e.n}] ${e.tag}${e.type ? ":" + e.type : ""} "${e.label}"`).join("\n");
  return `Page: ${s.title} (${s.url})\nScrolled ${s.scrollY} of ${s.height}, window ${s.view} tall${s.focus ? `, focus in ${s.focus}` : ""}\nThings to press or fill:\n${els || "(none visible)"}\nWords on the page:\n${s.text}`;
}

const dataDir = () => join(process.env.LOCALAPPDATA || homedir(), "SpawnAgentWorker");

export class SmartBrowser {
  // passive: only listens (a play test). No script of ours goes into the page, and the driver that owns it follows its frames.
  constructor({ onFrame = () => {}, onState = () => {}, onPointer = () => {}, passive = false } = {}) {
    this.passive = passive; this.gen = 0; this.recovery = null; this.visiting = "";
    this.onFrame = onFrame; this.onState = onState; this.onPointer = onPointer;
    // live debugging: console, uncaught errors and failed requests of the page in the active tab
    this.debug = new DebugLog(1000); this.onDebug = null; this.reqUrls = new Map();
    this.child = null; this.ws = null; this.id = 0; this.pending = new Map();
    this.identity = null; this.profile = null; this.temp = false;
    this.targets = new Map(); this.frames = new Map(); this.active = null; this.session = null; this.casting = false; this.watchers = 0;
    this.last = null; // the last snapshot, for click / type by number
  }

  status() {
    const tabs = [...this.targets.values()].map((t) => ({ id: t.targetId, url: t.url, title: t.title, active: t.targetId === this.active }));
    const a = this.targets.get(this.active) || {};
    return { running: !!this.ws, identity: this.identity, url: a.url || "", title: a.title || "", tabs, view: VIEW };
  }
  emit() { try { this.onState(this.status()); } catch {} }

  send(method, params = {}, sessionId = this.session) {
    if (!this.ws) return Promise.reject(new Error("The browser isn't running: start it on the Browser page."));
    return new Promise((resolve, reject) => {
      const id = ++this.id;
      const t = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method} took too long`)); }, 30000);
      this.pending.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  // the next event of one kind (on one tab's session), or an error after ms
  once(method, session = null, ms = 10000) {
    if (!this.waiters) this.waiters = new Set();
    return new Promise((res, rej) => {
      const w = { method, session, done: (p) => { clearTimeout(t); res(p); } };
      const t = setTimeout(() => { this.waiters.delete(w); rej(new Error(`no ${method} in ${ms / 1000} s`)); }, ms);
      this.waiters.add(w);
    });
  }

  onMessage(raw) {
    const m = JSON.parse(raw);
    if (m.id && this.pending.has(m.id)) {
      const p = this.pending.get(m.id); this.pending.delete(m.id);
      return m.error ? p.reject(new Error(m.error.message || "the browser refused")) : p.resolve(m.result || {});
    }
    const prm = m.params || {};
    if (m.method && this.waiters && this.waiters.size) for (const w of [...this.waiters]) if (w.method === m.method && (!w.session || w.session === m.sessionId)) { this.waiters.delete(w); w.done(prm); }
    if (m.sessionId && (m.sessionId === this.session || this.frames.has(m.sessionId)) && /^(Runtime\.(consoleAPICalled|exceptionThrown)|Log\.entryAdded|Network\.(requestWillBeSent|loadingFailed|responseReceived|loadingFinished))$/.test(m.method)) this.onDebugEvent(m.method, prm, m.sessionId);
    // a cross-site frame inside the page in view (Spawn's game frame): listen to it too, and to the frames inside it
    if (m.method === "Target.attachedToTarget" && m.sessionId && !this.passive) {
      if (m.sessionId === this.session || this.frames.has(m.sessionId)) this.onFrameAttached(prm, m.sessionId);
      else this.send("Runtime.runIfWaitingForDebugger", {}, prm.sessionId).catch(() => {}); // a tab or frame no longer followed: its new frames start paused too, so let them run
    }
    if (m.method === "Target.detachedFromTarget" && prm.sessionId) this.frames.delete(prm.sessionId);
    if (m.method === "Target.targetCrashed") this.onPageCrash(prm.targetId, prm); // (Inspector.targetCrashed is the same crash again)
    switch (m.method) {
      case "Page.screencastFrame":
        if (m.sessionId === this.session) this.onFrame(prm.data, prm.metadata || {});
        this.send("Page.screencastFrameAck", { sessionId: prm.sessionId }, m.sessionId).catch(() => {});
        break;
      case "Target.targetCreated": case "Target.targetInfoChanged": {
        const t = prm.targetInfo;
        if (t.type !== "page") break;
        if (/^(edge|chrome):\/\//.test(t.url)) { // the browser's own pages (a sync prompt, a settings page) aren't the person's tabs
          this.targets.delete(t.targetId);
          this.send("Target.closeTarget", { targetId: t.targetId }, null).catch(() => {});
          if (t.targetId === this.active) { this.active = this.session = null; const next = [...this.targets.keys()].pop(); if (next) this.select(next).catch(() => {}); }
          this.emit(); break;
        }
        const isNew = !this.targets.has(t.targetId);
        this.targets.set(t.targetId, t);
        if (isNew && t.openerId && this.ws) this.select(t.targetId).catch(() => {}); // a page opened from a page: follow it
        this.emit(); break;
      }
      case "Target.targetDestroyed":
        if (this.targets.delete(prm.targetId) && prm.targetId === this.active) {
          this.active = null; this.session = null;
          const next = [...this.targets.keys()].pop();
          if (next) this.select(next).catch(() => {});
        }
        this.emit(); break;
    }
  }

  async start(identity = "guest") {
    if (this.ws && this.identity === identity) return this.status();
    await this.stop();
    const gen = ++this.gen; // which browser this is: work left over from an earlier one checks it
    // SAW_BROWSER_EXE: a Chromium to drive instead (development and tests; the app finds Edge or Chrome on Windows)
    const b = process.env.SAW_BROWSER_EXE ? { exe: process.env.SAW_BROWSER_EXE } : process.platform === "win32" ? findPrivateBrowser() : null;
    if (!b) throw Object.assign(new Error("No Edge or Chrome on this PC for the smart browser."), { status: 501 });
    this.cleanOld();
    this.temp = identity !== "you";
    this.profile = this.temp ? join(tmpdir(), `saw-browser-${randomBytes(6).toString("hex")}`) : join(dataDir(), "browser", "you");
    mkdirSync(this.profile, { recursive: true });
    rmSync(join(this.profile, "DevToolsActivePort"), { force: true });
    if (this.temp) LIVE.add(this.profile);
    // the agent and a guest have no one listening: their pages play no sound (a game's music from a hidden browser)
    this.child = spawn(b.exe, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${this.profile}`, ...(this.temp ? ["--mute-audio"] : []),
      "--no-first-run", "--no-default-browser-check", "--disable-sync", "--no-service-autorun", "--disable-features=msEdgeSyncConsent,msImplicitSignin,msSignInPrompt", ...gpuFlags(), `--window-size=${VIEW.width},${VIEW.height}`, "about:blank"], { stdio: "ignore", windowsHide: true });
    this.stopping = false;
    const child = this.child, lastUrl = () => { const t = this.targets.get(this.active); return t && /^https?:/.test(t.url) ? t.url : ""; };
    child.on("exit", (code) => {
      if (this.child !== child) return; // stopped or replaced already: the state here belongs to its successor
      const url = lastUrl(), wasIdentity = this.identity, crashed = !this.stopping;
      if (this.ws) { try { this.ws.close(); } catch {} }
      this.ws = null; this.child = null; this.targets.clear(); this.active = this.session = null;
      if (crashed) this.onCrash(code, wasIdentity, url, gen);
      this.emit();
    });
    let port, path;
    for (let i = 0; i < 150 && !port; i++) {
      await Bun.sleep(100);
      const f = join(this.profile, "DevToolsActivePort");
      if (existsSync(f)) { const [p, w] = readFileSync(f, "utf8").split("\n").map((s) => s.trim()); if (p && w) { port = p; path = w; } }
    }
    if (!port) { await this.stop(); throw new Error("The browser didn't start (no debugging port in 15 s)."); }
    this.ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
    await new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = () => rej(new Error("couldn't reach the browser")); });
    this.ws.onmessage = (e) => this.onMessage(e.data);
    this.ws.onclose = () => { this.ws = null; for (const p of this.pending.values()) p.reject(new Error("the browser closed")); this.pending.clear(); this.emit(); };
    this.identity = identity;
    await this.send("Target.setDiscoverTargets", { discover: true }, null);
    const { targetInfos } = await this.send("Target.getTargets", {}, null);
    for (const t of targetInfos.filter((t) => t.type === "page" && !/^(edge|chrome):\/\//.test(t.url))) this.targets.set(t.targetId, t);
    const first = [...this.targets.keys()][0] || (await this.send("Target.createTarget", { url: "about:blank" }, null)).targetId;
    await this.select(first);
    // the first time a browser runs, learn what WebGPU can do here (in a tab of its own; Systems and the deck show it)
    if (!lastGpu() && !this.passive) gpuReport(this).catch(() => {});
    return this.status();
  }

  // The browser closed without being asked: say so in Debug, and start it again (a guest or you, on the same page).
  // Twice in three minutes with the GPU on: the GPU (a driver) is the likely cause, so it restarts in software.
  onCrash(code, identity, url, gen = this.gen) {
    const now = Date.now();
    this.crashes = (this.crashes || []).filter((t) => now - t < 180_000).concat(now);
    this.debugNote(`The smart browser closed unexpectedly (exit code ${code ?? "?"}).`);
    if (this.crashes.length >= 2 && !gpuSafe() && process.env.SAW_GPU !== "off") {
      setGpuSafe(true, `the browser crashed ${this.crashes.length} times in 3 minutes`);
      this.debugNote("It crashed twice in three minutes with the graphics card on, so it now runs in software (slower, but steady). Update the graphics driver, then turn the GPU back on under Systems & AI.", "warn");
    }
    if (this.crashes.length > 3 || !identity || String(identity).startsWith("agent:")) {
      if (String(identity).startsWith("agent:")) this.debugNote("Join the game again to put the agent back (its sign-in ended with the browser).", "info");
      return;
    }
    // Stop, or a start by hand, in this second cancels it (stop() clears the timer; a newer browser has a newer number)
    clearTimeout(this.recovery);
    this.recovery = setTimeout(async () => {
      this.recovery = null;
      if (this.gen !== gen || this.ws) return;
      try {
        await this.start(identity);
        const mine = this.gen;
        if (url && mine === gen + 1) await this.open(url);
        if (this.gen === mine) this.debugNote(`Started again${url ? ` on ${url}` : ""}.`, "info");
      } catch (e) { this.debugNote(`Couldn't start it again: ${e.message}`, "warn"); }
    }, 1000);
  }
  // A tab's page crashed (out of memory, a GPU fault): note it, and reload the tab in view once a minute at most
  onPageCrash(targetId, p = {}) {
    const t = this.targets.get(targetId) || {};
    this.debugNote(`The page crashed${p.status ? ` (${p.status}${p.errorCode != null ? `, code ${p.errorCode}` : ""})` : ""}: ${t.url || "a tab"}.${targetId === this.active ? " Reloading it." : ""}`);
    if (targetId !== this.active || Date.now() - (this.lastReload || 0) < 60_000) return;
    this.lastReload = Date.now();
    const session = this.session; // the crashed tab's: by then another may be in view, or this one closed
    setTimeout(() => { if (this.active === targetId && this.session === session) this.send("Page.reload", { ignoreCache: false }, session).catch(() => {}); }, 1000);
  }
  // a crash is an error; what the browser does about it (started again, safe mode) is a note, not another crash
  debugNote(text, level = "error") { const row = this.debug.add({ source: "page", level, kind: level === "error" ? "crash" : "browser", text, url: "", line: null, col: null, tab: "" }); if (row && this.onDebug) { try { this.onDebug(row); } catch {} } }

  async stop() {
    this.stopping = true; clearTimeout(this.recovery); this.recovery = null; this.visiting = "";
    const child = this.child, profile = this.profile, temp = this.temp;
    if (this.ws) { try { await Promise.race([this.send("Browser.close", {}, null), Bun.sleep(1500)]); } catch {} }
    if (child) { try { child.kill(); } catch {} }
    this.ws = null; this.child = null; this.targets.clear(); this.active = this.session = null; this.identity = null; this.last = null;
    if (temp && profile) for (let i = 0; i < 10; i++) { try { rmSync(profile, { recursive: true, force: true }); break; } catch { await Bun.sleep(300); } }
    if (profile) LIVE.delete(profile);
    this.emit();
  }

  // profiles left by a browser that didn't stop cleanly. Several browsers run at once (the smart browser, a play test,
  // another copy of the app), so only a folder no browser has open goes: Windows won't rename a folder with a file open
  // in it, so a folder that can be renamed is free to delete.
  cleanOld() {
    try {
      for (const d of readdirSync(tmpdir())) {
        const dir = join(tmpdir(), d);
        if (!d.startsWith("saw-browser-") || LIVE.has(dir)) continue;
        const gone = join(tmpdir(), `saw-gone-${randomBytes(4).toString("hex")}`);
        try { renameSync(dir, gone); rmSync(gone, { recursive: true, force: true }); } catch {}
      }
      for (const d of readdirSync(tmpdir())) if (d.startsWith("saw-gone-")) { try { rmSync(join(tmpdir(), d), { recursive: true, force: true }); } catch {} }
    } catch {}
  }

  onDebugEvent(method, p, sid = this.session) {
    // a failed request names only its id: remember each request's address until it ends (bounded); ids are per session
    const key = sid + ":" + p.requestId;
    if (method === "Network.requestWillBeSent") { this.reqUrls.set(key, p.request && p.request.url); if (this.reqUrls.size > 500) this.reqUrls.delete(this.reqUrls.keys().next().value); return; }
    if (method === "Network.loadingFinished") { this.reqUrls.delete(key); return; }
    if (method === "Network.loadingFailed") { p = { ...p, __url: this.reqUrls.get(key) || "" }; this.reqUrls.delete(key); }
    const page = this.targets.get(this.active) || {}, a = this.frames.get(sid) || page, e = fromCdp(method, p, a.url || "");
    if (e) e.page = page.url || ""; // whose game this is: a frame's or worker's own address doesn't say
    const row = this.debug.add(e);
    if (row && this.onDebug) { try { this.onDebug(row); } catch {} }
  }

  async select(targetId) {
    const before = this.session;
    if (before && this.casting) await this.send("Page.stopScreencast").catch(() => {});
    const { sessionId } = await this.send("Target.attachToTarget", { targetId, flatten: true }, null);
    this.active = targetId; this.session = sessionId; this.last = null; this.frames.clear();
    if (before && before !== sessionId) this.send("Target.detachFromTarget", { sessionId: before }, null).catch(() => {}); // no longer listened to: nothing in it stays paused for us
    await this.send("Target.activateTarget", { targetId }, null).catch(() => {});
    await this.send("Page.enable");
    if (!this.passive) await this.send("Page.addScriptToEvaluateOnNewDocument", { source: WATCH }).catch(() => {}); // WebGPU errors → the debug stream
    await this.send("Runtime.enable");
    await this.send("Log.enable").catch(() => {});
    await this.send("Network.enable", { maxTotalBufferSize: 0, maxResourceBufferSize: 0 }).catch(() => {});
    await this.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, ...(this.passive ? {} : { filter: FOLLOW }) }).catch(() => {});
    await this.send("Emulation.setDeviceMetricsOverride", { width: VIEW.width, height: VIEW.height, deviceScaleFactor: 1, mobile: false });
    if (this.watchers > 0) await this.cast(true);
    this.emit();
  }

  // A worker gets a session of its own too (its console, errors and requests; no page scripts).
  // A frame of another site gets a session of its own: its console, errors, failed requests and WebGPU errors stream to
  // Debug like the page's, and frames inside it are followed the same way. (Spawn draws each game in such a frame.)
  // A new frame starts paused (waitForDebuggerOnStart): listening is switched on first, then it runs, so the files it asks
  // for and the errors it throws in its first moments are seen too. It always runs on, even if a step fails.
  async onFrameAttached(p, parent) {
    const info = p.targetInfo || {}, sid = p.sessionId;
    if (!sid) return;
    const on = (method, params = {}) => this.send(method, params, sid).catch(() => {});
    if (info.type !== "iframe" && info.type !== "worker") return on("Runtime.runIfWaitingForDebugger");
    this.frames.set(sid, { targetId: info.targetId, url: info.url || "", parent, type: info.type });
    if (this.frames.size > 48) this.frames.delete(this.frames.keys().next().value);
    if (info.type === "worker") return Promise.all([
      on("Network.enable", { maxTotalBufferSize: 0, maxResourceBufferSize: 0 }), on("Runtime.enable"), on("Log.enable"),
      on("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: FOLLOW }), on("Runtime.runIfWaitingForDebugger"),
    ]);
    // sent together, in order, without waiting: Chrome runs one session's commands in the order they come, and some of them
    // don't answer while the frame is paused, so awaiting each would hold the frame until it timed out
    await Promise.all([
      on("Network.enable", { maxTotalBufferSize: 0, maxResourceBufferSize: 0 }),
      on("Runtime.enable"),
      on("Log.enable"),
      on("Page.addScriptToEvaluateOnNewDocument", { source: WATCH }),
      on("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: FOLLOW }),
      on("Runtime.runIfWaitingForDebugger"),
    ]);
    on("Runtime.evaluate", { expression: WATCH }); // a frame that was already running: watch its WebGPU from now on
  }
  // An agent signed in and standing in a Spawn game room: a check or a guest play must not navigate it away (that would pull
  // the agent out of the room). Returns a sentence saying so, or "" when the tab is free to use.
  seatedAgent() {
    const st = this.status();
    if (!st.running || !String(st.identity || "").startsWith("agent:")) return "";
    const [, at, dev] = String(st.url || "").match(/^https:\/\/(?:www\.)?spawn\.co\/(@[\w.-]+\/[\w.-]+)(@dev\b)?/) || [];
    if (!at) return "";
    if (!dev && this.visiting && at.toLowerCase() === this.visiting) return ""; // there only to play or check the game: free to move on
    return `The smart browser is ${String(st.identity).slice(6)} in ${st.url.replace(/^https:\/\/(www\.)?spawn\.co\//, "")} right now: leave the room first (Browser page → Stop), or this would pull the agent out.`;
  }
  frameSessions() { return [...this.frames.entries()].filter(([, f]) => f.type !== "worker").map(([sessionId, f]) => ({ sessionId, ...f })); }
  // evaluate in the page in view, or in one of its frames' sessions
  async evalIn(sessionId, expression, { awaitPromise = false, timeout = 15000 } = {}) {
    const r = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise, timeout }, sessionId || this.session);
    return r && r.result ? r.result.value : undefined;
  }

  async cast(on) {
    this.casting = on;
    if (!this.session) return;
    if (on) await this.send("Page.startScreencast", { format: "jpeg", quality: 60, maxWidth: VIEW.width, maxHeight: VIEW.height, everyNthFrame: 1 }).catch(() => {});
    else await this.send("Page.stopScreencast").catch(() => {});
  }
  async watch(delta) {
    this.watchers = Math.max(0, this.watchers + delta);
    if (this.ws && (this.watchers > 0) !== this.casting) await this.cast(this.watchers > 0);
  }

  // ---- what the AI and the window do ----
  async open(url) {
    let u = String(url || "").trim();
    if (!/^[a-z]+:/i.test(u)) u = "https://" + u;
    if (!/^https?:\/\//i.test(u) && u !== "about:blank") throw Object.assign(new Error("only http and https pages open"), { status: 400 });
    if (!this.session) throw new Error("The browser isn't running: start it on the Browser page.");
    const r = await this.send("Page.navigate", { url: u });
    if (r.errorText) throw new Error(`couldn't open ${u}: ${r.errorText}`);
    await this.settle();
    return this.status();
  }
  async newTab(url = "about:blank") { const { targetId } = await this.send("Target.createTarget", { url: "about:blank" }, null); await this.select(targetId); if (url !== "about:blank") await this.open(url); return this.status(); }
  async closeTab(id) { await this.send("Target.closeTarget", { targetId: id || this.active }, null); return this.status(); }
  async history(step) {
    const h = await this.send("Page.getNavigationHistory");
    const e = h.entries[h.currentIndex + step];
    if (!e) return this.status();
    await this.send("Page.navigateToHistoryEntry", { entryId: e.id }); await this.settle(); return this.status();
  }
  async reload() { await this.send("Page.reload"); await this.settle(); return this.status(); }
  async settle(ms = 8000) {
    const t0 = Date.now();
    await Bun.sleep(300);
    while (Date.now() - t0 < ms) {
      const r = await this.send("Runtime.evaluate", { expression: "document.readyState", returnByValue: true }).catch(() => null);
      if (r && r.result && r.result.value === "complete") break;
      await Bun.sleep(250);
    }
    await Bun.sleep(400);
  }

  async snapshot() {
    const r = await this.send("Runtime.evaluate", { expression: SNAPSHOT, returnByValue: true });
    if (r.exceptionDetails) throw new Error("the page couldn't be read");
    this.last = r.result.value;
    return this.last;
  }
  async mouse(type, x, y, extra = {}) { await this.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: type === "mouseMoved" ? 0 : 1, ...extra }); }
  async clickAt(x, y) {
    x = Math.round(Math.min(Math.max(+x || 0, 0), VIEW.width - 1)); y = Math.round(Math.min(Math.max(+y || 0, 0), VIEW.height - 1));
    try { this.onPointer(x, y); } catch {}
    await this.mouse("mouseMoved", x, y, { button: "none" }); await this.mouse("mousePressed", x, y); await this.mouse("mouseReleased", x, y);
    await Bun.sleep(350);
    return { x, y };
  }
  // a numbered thing from the last look: scrolled into view, then pressed where it is now
  async where(n) {
    const r = await this.send("Runtime.evaluate", { returnByValue: true, expression: `(() => { const el = document.querySelector('[data-saw="${+n}"]'); if (!el) return null; el.scrollIntoView({ block: "center", inline: "center" }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, type: (el.getAttribute("type") || "").toLowerCase(), tag: el.tagName.toLowerCase() }; })()` });
    const v = r.result && r.result.value;
    if (!v) throw new Error(`nothing numbered ${n} on the page now: look again`);
    return v;
  }
  async clickN(n) { const v = await this.where(n); await this.clickAt(v.x, v.y); await this.settle(4000); return v; }
  async typeN(n, text) {
    const v = await this.where(n);
    if (v.type === "password") throw Object.assign(new Error("Passwords are typed by you, never by the AI."), { status: 403 });
    await this.clickAt(v.x, v.y);
    await this.send("Runtime.evaluate", { expression: `(() => { const el = document.querySelector('[data-saw="${+n}"]'); if (el && el.select) el.select(); else if (el && el.isContentEditable) document.execCommand("selectAll"); })()` });
    await this.send("Input.insertText", { text: String(text) });
    return v;
  }
  async typeText(text) { await this.send("Input.insertText", { text: String(text) }); }
  async key(name, { type = "press", modifiers = 0 } = {}) {
    const k = keyInfo(name);
    if (!k) throw new Error(`no key named ${name}`);
    const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.keyCode, nativeVirtualKeyCode: k.keyCode, modifiers };
    if (type !== "up") await this.send("Input.dispatchKeyEvent", { type: k.text && !modifiers ? "keyDown" : "rawKeyDown", ...base, ...(k.text && !modifiers ? { text: k.text, unmodifiedText: k.text } : {}) });
    if (type !== "down") await this.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
    if (type === "press") await Bun.sleep(250);
  }
  async wheel(dy, x = VIEW.width / 2, y = VIEW.height / 2) { await this.send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY: +dy || 0 }); await Bun.sleep(300); }
  // what you do in the view, as it happens: the mouse, the wheel, keys and pasted text (modifiers: Alt 1, Ctrl 2, Meta 4, Shift 8)
  async input(m) {
    if (!this.session) return;
    const x = Math.round(+m.x || 0), y = Math.round(+m.y || 0), mods = +m.mods || 0;
    if (m.kind === "mouse") {
      const type = { down: "mousePressed", up: "mouseReleased", move: "mouseMoved" }[m.type];
      if (!type) return;
      const button = type === "mouseMoved" ? (m.buttons ? "left" : "none") : m.button === 2 ? "right" : "left";
      await this.send("Input.dispatchMouseEvent", { type, x, y, modifiers: mods, button, buttons: +m.buttons || 0, clickCount: type === "mouseMoved" ? 0 : 1 });
    } else if (m.kind === "wheel") {
      await this.send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: +m.dx || 0, deltaY: +m.dy || 0, modifiers: mods });
    } else if (m.kind === "key") {
      const key = String(m.key || "");
      const text = !m.down || (mods & 6) ? "" : key === "Enter" ? "\r" : key.length === 1 ? key : "";
      await this.send("Input.dispatchKeyEvent", { type: m.down ? (text ? "keyDown" : "rawKeyDown") : "keyUp", key, code: String(m.code || ""),
        windowsVirtualKeyCode: +m.keyCode || 0, nativeVirtualKeyCode: +m.keyCode || 0, modifiers: mods, ...(text ? { text, unmodifiedText: text } : {}) });
    } else if (m.kind === "text") await this.send("Input.insertText", { text: String(m.text || "").slice(0, 10000) });
  }
  // where the keyboard goes now: what an Enter would act on
  async focus() {
    const r = await this.send("Runtime.evaluate", { returnByValue: true, expression: `(() => { const a = document.activeElement; if (!a || a === document.body) return null; return { tag: a.tagName.toLowerCase(), type: (a.getAttribute("type") || "").toLowerCase(), editable: !!a.isContentEditable, label: (a.getAttribute("aria-label") || a.placeholder || a.name || a.title || "").slice(0, 60), form: !!a.form }; })()` }).catch(() => null);
    return (r && r.result && r.result.value) || null;
  }
  async shot() { const r = await this.send("Page.captureScreenshot", { format: "jpeg", quality: 70 }); return r.data; }
}

// A smart browser whose app is gone: the app was ended hard (Task Manager, a crash), so its exit hook never ran and the
// hidden Edge kept going, sound and all, still standing in whatever room it had open. Each app start ends those whose
// parent (the app that started them) no longer runs; a browser of another copy of the app that is still open is left.
export function sweepOrphans({ dryRun = false } = {}) {
  if (process.platform !== "win32" || process.env.SPAWN_WORKER_NO_SWEEP) return Promise.resolve([]);
  const ps = `$dry = $${dryRun ? "true" : "false"}; $all = Get-CimInstance Win32_Process; $alive = @{}; foreach ($p in $all) { $alive[[int]$p.ProcessId] = $p.Name }
$out = foreach ($p in $all) {
  if ($p.Name -notin 'msedge.exe','chrome.exe') { continue }
  $c = [string]$p.CommandLine
  if ($c -match '--type=' -or $c -notmatch '--headless') { continue }
  if ($c -notmatch 'saw-browser-|SpawnAgentWorker\\browser\\you') { continue }
  $parent = $alive[[int]$p.ParentProcessId]
  if ($parent -and $parent -match '^(SpawnAgentWorker|bun)\.exe$') { continue }
  if (-not $dry) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }; [int]$p.ProcessId
}
($out -join ',')`;
  return new Promise((done) => {
    // -EncodedCommand: Windows PowerShell runs a script piped on stdin one line at a time, which breaks the loop
    const enc = Buffer.from(ps, "utf16le").toString("base64");
    const c = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", enc], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    let o = ""; c.stdout.on("data", (d) => (o += d));
    c.on("exit", () => done(o.trim() ? o.trim().split(",").map(Number).filter(Boolean) : []));
    c.on("error", () => done([]));
  });
}

