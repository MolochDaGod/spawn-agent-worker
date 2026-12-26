import { readSettings, writeSettings } from "./vault.js";
// WebGPU and the graphics card: Spawn games draw with WebGPU, so the smart browser starts with the GPU on (hardware
// WebGPU, never throttled when hidden), every page reports WebGPU errors and lost devices into the debug stream, and
// the app can say what this PC's GPU can do (and what to fix when it falls back to software).

// Chromium switches for the hidden browser. Headless Chromium otherwise may draw in software (SwiftShader) and slows
// a page it thinks nobody sees: a game's frames, timers and WebGPU work stall.
export function gpuFlags(platform = process.platform, env = process.env, safe = gpuSafe()) {
  const keepRunning = ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"];
  if (env.SAW_GPU === "off" || safe) return [...keepRunning, "--disable-gpu"]; // a broken driver: software, still never throttled
  const flags = ["--enable-gpu", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu", "--enable-gpu-rasterization", "--enable-zero-copy", ...keepRunning];
  if (platform === "win32") flags.push("--use-angle=d3d11");
  else if (platform === "linux") flags.push("--use-angle=vulkan", "--enable-features=Vulkan", "--disable-vulkan-surface");
  return flags;
}

// Safe mode: after the browser crashed twice in three minutes with the GPU on, it starts in software until the person
// turns the GPU back on (Systems & AI → WebGPU, or the deck's gpu_check). Kept in settings.json, so it survives restarts.
export function gpuSafe() { try { return !!readSettings().gpuSafe; } catch { return false; } }
export function setGpuSafe(on, why = "") {
  const s = readSettings();
  if (on) s.gpuSafe = { at: new Date().toISOString(), why: String(why).slice(0, 200) }; else delete s.gpuSafe;
  writeSettings(s); last = null;
  return !!on;
}
export const gpuSafeInfo = () => { try { return readSettings().gpuSafe || null; } catch { return null; } };

// Runs in every page before its own scripts: a WebGPU error the game doesn't catch, or a lost device, goes to the
// console as "[webgpu] …", which the debug stream already carries (with the game's file and line when there is one).
export const GPU_WATCH = `(() => {
  if (!self.GPUAdapter || self.__sawGpuWatch) return; self.__sawGpuWatch = true;
  const req = GPUAdapter.prototype.requestDevice;
  GPUAdapter.prototype.requestDevice = async function (...a) {
    let dev;
    try { dev = await req.apply(this, a); } catch (e) { console.error("[webgpu] requestDevice failed: " + (e && e.message || e)); throw e; }
    dev.addEventListener("uncapturederror", (ev) => { const e = ev.error || {}; console.error("[webgpu] " + (e.constructor && e.constructor.name || "GPUError") + ": " + (e.message || "")); });
    dev.lost.then((i) => { if (i && i.reason !== "destroyed") console.error("[webgpu] device lost (" + (i.reason || "unknown") + "): " + (i.message || "")); });
    return dev;
  };
  if (navigator.gpu) { const ra = navigator.gpu.requestAdapter.bind(navigator.gpu);
    navigator.gpu.requestAdapter = async (...a) => { const ad = await ra(...a); if (!ad) console.error("[webgpu] no adapter: the page gets no WebGPU (driver, blocklist or software-only GPU)"); return ad; }; }
})();`;

// Also in every page: count what the game really draws, so the health check can tell a blank canvas from a running game,
// and 10 drawn frames a second from a page that merely refreshes 60 times. A gap of 3 ms between draws starts a new frame.
export const DRAW_WATCH = `(() => {
  if (self.__sawDraw) return; const d = self.__sawDraw = { draws: 0, frames: 0, t: 0, worker: false };
  const hit = () => { const t = performance.now(); if (t - d.t > 3) d.frames++; d.t = t; d.draws++; };
  const wrap = (C, names) => { if (!C) return; for (const n of names) { const f = C.prototype[n]; if (typeof f === "function") C.prototype[n] = function (...a) { if (!this.__sawOwn) hit(); return f.apply(this, a); }; } };
  const gl = ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced", "drawRangeElements"];
  wrap(self.WebGLRenderingContext, gl); wrap(self.WebGL2RenderingContext, gl);
  wrap(self.GPUQueue, ["submit"]);
  wrap(self.CanvasRenderingContext2D, ["drawImage", "putImageData", "fillRect", "fill", "stroke", "strokeRect", "fillText"]);
  if (self.HTMLCanvasElement && HTMLCanvasElement.prototype.transferControlToOffscreen) { const f = HTMLCanvasElement.prototype.transferControlToOffscreen; HTMLCanvasElement.prototype.transferControlToOffscreen = function (...a) { d.worker = true; const c = this; let left = 300; const see = () => { if (d.draws || !left--) return; if (c.isConnected) try { const t = document.createElement("canvas"); t.width = t.height = 16; const x = t.getContext("2d", { willReadFrequently: true }); x.__sawOwn = true; x.drawImage(c, 0, 0, 16, 16); if (x.getImageData(0, 0, 16, 16).data.some((v) => v)) { d.workerDrew = true; return; } } catch {} setTimeout(see, 500); }; setTimeout(see, 500); return f.apply(this, a); }; }
})();`;
export const WATCH = GPU_WATCH + "\n" + DRAW_WATCH;

// Evaluated in a blank page (awaitPromise): what WebGPU and WebGL see on this PC.
export const GPU_PROBE = `(async () => {
  const out = { webgpu: !!navigator.gpu, adapter: null, webgl: null };
  try {
    const ad = navigator.gpu && await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (ad) {
      const i = ad.info || (ad.requestAdapterInfo ? await ad.requestAdapterInfo() : {}) || {};
      const L = ad.limits || {};
      out.adapter = { vendor: i.vendor || "", architecture: i.architecture || "", device: i.device || "", description: i.description || "",
        fallback: !!(ad.isFallbackAdapter || i.isFallbackAdapter), features: [...ad.features].sort(),
        limits: { maxTextureDimension2D: L.maxTextureDimension2D, maxBufferSize: L.maxBufferSize, maxStorageBufferBindingSize: L.maxStorageBufferBindingSize,
          maxComputeWorkgroupStorageSize: L.maxComputeWorkgroupStorageSize, maxComputeInvocationsPerWorkgroup: L.maxComputeInvocationsPerWorkgroup, maxBindGroups: L.maxBindGroups } };
    }
  } catch (e) { out.error = String(e && e.message || e); }
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (gl) { const x = gl.getExtension("WEBGL_debug_renderer_info"); out.webgl = { renderer: x ? gl.getParameter(x.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER), vendor: x ? gl.getParameter(x.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR) }; }
  } catch {}
  return out;
})()`;

const SOFTWARE = /swiftshader|llvmpipe|software|basic render|microsoft basic/i;
const FEATURES_GAMES_USE = ["texture-compression-bc", "float32-filterable", "shader-f16", "timestamp-query", "indirect-first-instance", "rg11b10ufloat-renderable"];

// probe (from GPU_PROBE), sys (SystemInfo.getInfo, may be null), browser (Browser.getVersion product, "Edg/131.0…")
// → { level: "hardware" | "software" | "none", ok, line, fix, gpu, features, missing, limits, browser }
export function summarize(probe = {}, sys = null, browser = "") {
  const a = probe.adapter, dev = (sys && sys.gpu && sys.gpu.devices && sys.gpu.devices[0]) || {};
  const status = (sys && sys.gpu && sys.gpu.featureStatus) || {};
  const major = +((String(browser).match(/\/(\d+)\./) || [])[1] || 0);
  const name = (a && (a.description || [a.vendor, a.architecture].filter(Boolean).join(" "))) || (probe.webgl && probe.webgl.renderer) || dev.deviceString || "unknown GPU";
  const software = !a ? false : a.fallback || SOFTWARE.test(name) || SOFTWARE.test((probe.webgl && probe.webgl.renderer) || "");
  const level = !a ? "none" : software ? "software" : "hardware";
  const features = (a && a.features) || [];
  const missing = FEATURES_GAMES_USE.filter((f) => !features.includes(f));
  let fix = "";
  if (major && major < 113) fix = `The browser is ${major}; WebGPU needs 113 or newer: winget upgrade Microsoft.Edge (or Google.Chrome).`;
  else if (level === "none") fix = `No WebGPU adapter${status.webgpu ? ` (browser says webgpu: ${status.webgpu})` : ""}. Update the graphics driver (Windows Update → Optional updates, or NVIDIA App / AMD Adrenalin / Intel Driver & Support Assistant), then restart the app.`;
  else if (level === "software") fix = "WebGPU runs in software (slow): update the graphics driver, and in Windows Settings → Display → Graphics set the browser to High performance.";
  const gb = (n) => (n ? `${Math.round(n / 2 ** 20)} MB` : "?");
  const line = level === "hardware"
    ? `WebGPU on ${name}${a.architecture && !name.includes(a.architecture) ? ` (${a.architecture})` : ""} · ${features.length} features · buffers up to ${gb(a.limits && a.limits.maxBufferSize)}`
    : level === "software" ? `WebGPU in software only (${name})` : "no WebGPU";
  return { level, ok: level === "hardware", line, fix, gpu: name, driver: dev.driverVersion || "", features, missing, limits: (a && a.limits) || {}, browser, webgl: probe.webgl || null, status };
}

const PROBE_URL = "https://www.spawn.co/__spawn-agent-worker/gpu-probe";
let last = null;
export const lastGpu = () => last;

// probe through a running SmartBrowser (a blank tab of its own, closed after): cached 10 minutes
export async function gpuReport(browser, fresh = false) {
  if (!fresh && last && Date.now() - last.at < 600_000) return last;
  const started = !browser.status().running;
  if (started) await browser.start("guest");
  let tab = null;
  try {
    const ver = await browser.send("Browser.getVersion", {}, null).catch(() => ({}));
    const sys = await browser.send("SystemInfo.getInfo", {}, null).catch(() => null);
    tab = (await browser.send("Target.createTarget", { url: "about:blank", background: true }, null)).targetId;
    const { sessionId } = await browser.send("Target.attachToTarget", { targetId: tab, flatten: true }, null);
    // WebGPU exists only in a secure page: about:blank and data: aren't one. The tab asks for an https address the
    // browser answers itself (intercepted, never sent), so the probe sees what a game on Spawn sees.
    await browser.send("Fetch.enable", { patterns: [{ urlPattern: PROBE_URL }] }, sessionId);
    const paused = browser.once("Fetch.requestPaused", sessionId, 10000);
    const nav = browser.send("Page.navigate", { url: PROBE_URL }, sessionId); // answers once the page has its response
    const ev = await paused;
    await browser.send("Fetch.fulfillRequest", { requestId: ev.requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "text/html" }], body: btoa("<!doctype html><title>gpu</title>") }, sessionId);
    await nav;
    for (let i = 0; i < 50; i++) { const s = await browser.send("Runtime.evaluate", { expression: "document.readyState+'|'+location.href", returnByValue: true }, sessionId); if (/^complete\|https/.test(s.result.value)) break; await Bun.sleep(100); }
    const r = await browser.send("Runtime.evaluate", { expression: GPU_PROBE, awaitPromise: true, returnByValue: true, timeout: 15000 }, sessionId);
    const safe = gpuSafeInfo(), rep = summarize((r.result && r.result.value) || {}, sys, ver.product || "");
    if (safe) { rep.ok = false; rep.safe = safe; rep.line = `GPU off (safe mode since ${safe.at.slice(0, 16).replace("T", " ")}: ${safe.why || "the browser crashed"})`; rep.fix = "Update the graphics driver, then turn the GPU back on (Systems & AI → WebGPU → Use the GPU again, or tell the deck: use the gpu again)."; }
    last = { at: Date.now(), ...rep };
    return last;
  } finally {
    if (tab) await browser.send("Target.closeTarget", { targetId: tab }, null).catch(() => {});
    if (started) await browser.stop().catch(() => {});
  }
}
