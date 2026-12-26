// A game's health check: open it as a player in the smart browser and measure what a player gets. How long until the
// game draws, what files are missing, what throws, WebGPU errors, crashes, the frame rate, long stalls and memory.
// Each problem comes with what to fix, so the deck (or Savi) can act on it.

import { openAsPlayer, REFUSED_VISIT, wasRefused } from "./playtest.js";

// Runs in the page: the biggest game surface (a canvas, in this page or a same-origin frame; a big cross-origin frame
// counts but can't be looked into), and whether a "still loading" card is up.
export const LOOK = `(() => {
  const vw = innerWidth * innerHeight || 1, core = self.__core && self.__core.edges, out = { hasCore: !!core, drew: !!(core && core.drew), whole: core ? +core.whole || 0 : 0, best: 0, painted: false, where: "", crossFrame: 0, slow: /taking longer than usual|still loading|loading\\u2026|loading\\.\\.\\./i.test(document.body ? document.body.innerText.slice(0, 4000) : "") };
  const walk = (win, path, depth) => {
    let doc; try { doc = win.document; } catch { return; }
    if (!doc) return;
    for (const c of doc.querySelectorAll("canvas")) { const r = c.getBoundingClientRect(), a = (r.width * r.height) / vw; if (a > out.best && getComputedStyle(c).visibility !== "hidden") { out.best = a; out.where = path; const d = win.__sawDraw; out.painted = !!(d && (d.draws > 0 || d.workerDrew)); } }
    if (depth > 3) return;
    [...doc.querySelectorAll("iframe")].forEach((f, i) => {
      const r = f.getBoundingClientRect(), a = (r.width * r.height) / vw;
      let same = false; try { same = !!f.contentWindow.document; } catch {}
      if (same) walk(f.contentWindow, path + "/" + i, depth + 1); else if (a > 0.25) out.crossFrame = Math.max(out.crossFrame, a);
    });
  };
  walk(window, "", 0);
  return out;
})()`;

// Runs in the page: in the frame holding the game canvas (path from LOOK), count frames, long tasks and memory for s seconds
export const SAMPLE = (path, s) => `(async () => {
  let win = window;
  for (const i of ${JSON.stringify(path)}.split("/").filter(Boolean)) { try { win = win.document.querySelectorAll("iframe")[+i].contentWindow; } catch { break; } }
  const d = win.__sawDraw, drawn0 = d ? d.frames : 0;
  let frames = 0, worst = 0, last = performance.now(), long = 0, longMs = 0, obs = null;
  try { obs = new win.PerformanceObserver((l) => { for (const e of l.getEntries()) { long++; longMs += e.duration; } }); obs.observe({ type: "longtask", buffered: false }); } catch {}
  await new Promise((done) => { const end = performance.now() + ${s} * 1000; const tick = (t) => { frames++; worst = Math.max(worst, t - last); last = t; if (t < end) win.requestAnimationFrame(tick); else done(); }; win.requestAnimationFrame(tick); setTimeout(done, ${s} * 1000 + 3000); });
  try { obs && obs.disconnect(); } catch {}
  const mem = win.performance && win.performance.memory ? Math.round(win.performance.memory.usedJSHeapSize / 1048576) : null;
  // frames the game drew, when it draws on this thread; else how often the page refreshed
  // (none at all: a still screen, or a game that stopped; still says so)
  const counted = !!(d && !d.worker && d.draws), made = counted ? d.frames - drawn0 : 0, drawn = counted ? (frames ? Math.min(made, frames) : made) : frames;
  return { fps: Math.round(drawn / ${s}), still: counted && made === 0, refresh: Math.round(frames / ${s}), worstFrameMs: Math.round(worst), longTasks: long, longMs: Math.round(longMs), heapMB: mem, hidden: win.document.hidden };
})()`;

const uniq = (a) => [...new Set(a)];
// Spawn's own site calls (sign-in, sessions, social, telemetry, the site's scripts): not files the game asked for
export const PLATFORM = /^https?:\/\/(www\.)?spawn\.co\/(api|db|_next|_vercel|core\/_\/(said|seen|version|formed))(\/|\?|$)/i;
const shortUrl = (u) => String(u || "").replace(/^https?:\/\/(www\.)?/, "").split("?")[0].slice(-90);

const PAGE_START = `performance.timeOrigin + ((performance.getEntriesByType("navigation")[0] || {}).fetchStart || 0)`;

// what the measurements mean, as problems with fixes (also used by tests)
export function judge(m) {
  const P = [];
  const add = (level, text, fix) => P.push({ level, text, fix });
  if (m.refused && m.loadedMs == null) { add("bad", REFUSED_VISIT, "This says nothing about the game. Choose an agent in the Agent menu and check again."); return P; }
  if (m.crashes.length) add("bad", `The page crashed ${m.crashes.length === 1 ? "once" : `${m.crashes.length} times`} while playing.`, "Usually memory or the GPU: look for huge textures or models, buffers made every frame, or a loop that keeps adding objects.");
  if (m.loadedMs == null) add("bad", m.crossFrame ? `The game frame came up but its inside can't be checked (another site), after ${m.waitedS} s.` : `The game never drew: no game picture after ${m.waitedS} s${m.slow ? ' (Spawn showed "taking longer than usual")' : ""}.`, "Open Debug for the first error, and check that the main script loads and starts the renderer; a missing file or an error at start stops everything.");
  else if (m.loadedMs > 20000) add("bad", `Very slow to start: ${Math.round(m.loadedMs / 1000)} s before the game drew.`, "Load less before the first frame: show a start screen first, load big models and textures after, compress them (KTX2/Basis textures, Draco or Meshopt models).");
  else if (m.loadedMs > 10000) add("warn", `Slow to start: ${Math.round(m.loadedMs / 1000)} s before the game drew.`, "Load big models and textures after the first frame, and compress them.");
  if (m.missing.length) add("bad", `${m.missing.length} file${m.missing.length === 1 ? "" : "s"} missing or refused: ${m.missing.slice(0, 6).map(shortUrl).join(", ")}${m.missing.length > 6 ? ", …" : ""}.`, "Fix the paths or upload the files (the game's store, or the Grudge CDN); a missing model or texture shows as nothing or breaks the scene.");
  if (m.gpuErrors.length) add("bad", `${m.gpuErrors.length} WebGPU error${m.gpuErrors.length === 1 ? "" : "s"}: ${m.gpuErrors[0].replace(/^\[webgpu\]\s*/, "").split("\n")[0].slice(0, 160)}`, "A buffer, texture or shader the game made is invalid: the message names the call. Check sizes, usages and that destroyed resources aren't used again.");
  if (m.errors.length) add("bad", `${m.errors.length} error${m.errors.length === 1 ? "" : "s"} thrown; first: ${m.errors[0].slice(0, 180)}`, "Explain & fix on Debug, or tell the deck: explain the first error.");
  if (m.sample) {
    const s = m.sample;
    if (s.hidden) add("warn", "The page counted as hidden, so the frame rate below may be throttled.", "");
    if (s.still) add("warn", `Nothing new was drawn for ${m.sampleS} s.`, "Fine for a screen that waits for the player (a menu, a card table). If the game should be moving, its loop has stopped: look for an error in Debug.");
    else if (s.fps < 20) add("bad", `Choppy: about ${s.fps} frames a second (the worst frame took ${s.worstFrameMs} ms).`, "Find the slow part: fewer draw calls (merge or instance meshes), smaller shadows and textures, less work per frame in scripts.");
    else if (s.fps < 45) add("warn", `Not smooth: about ${s.fps} frames a second.`, "Merge or instance meshes, lower shadow map size, avoid making objects every frame.");
    if (s.longMs > 800) add("warn", `Stalls: ${s.longTasks} long pauses adding to ${s.longMs} ms in ${m.sampleS} s.`, "Spread heavy work over frames or move it to a worker; avoid big JSON parses and asset decoding on the main thread while playing.");
    if (s.heapMB != null && s.heapMB > 1200) add("warn", `Heavy on memory: ${s.heapMB} MB of script memory.`, "Free what isn't used (dispose geometries, textures and materials), and don't keep every loaded level.");
  }
  if (m.warnings > 25) add("warn", `${m.warnings} warnings in the console.`, "Usually harmless, but a flood slows the game: fix or silence the repeating ones.");
  return P;
}

// the game a page address is for: only Spawn's own site counts, not one that ends like it or names it in a query
export const gameAt = (u) => (String(u || "").match(/^https:\/\/(?:www\.)?spawn\.co\/(@[\w.-]+\/[\w.-]+)/i) || [])[1]?.toLowerCase() || "";

// browser: a SmartBrowser. url: the game page (https://www.spawn.co/@owner/game). Returns the report.
export async function gameHealth(browser, url, { waitS = 60, sampleS = 5, shot = true, agent = null, open = openAsPlayer } = {}) {
  const n0 = browser.debug.n;
  let t0 = Date.now();
  await open(browser, { address: url, agent, onOpen: () => { t0 = Date.now(); } });
  // the tab this check opened: if another comes into view meanwhile, its numbers aren't this game's
  const mine = gameAt(url); let arrived = false; // the sign-in passes through other addresses first
  const tab = browser.session, still = () => {
    const at = gameAt(browser.status().url); if (at && at === mine) arrived = true;
    if (browser.session !== tab || (mine && at !== mine && (at || arrived))) throw Object.assign(new Error("The smart browser went to another tab or page during the health check, so it stopped. Run it again."), { status: 409 });
  };
  let look = null, loadedMs = null, gameSession = null;
  // the page, then each cross-site frame (Spawn's game frame has a session of its own): drawn when Spawn says the game drew
  // (__core.edges.drew) or a canvas covers a quarter of its view and has been drawn to, and no "still loading" card is up on the page
  const lookAll = async () => {
    const top = await browser.evalIn(tab, LOOK).catch(() => null);
    const seen = [{ session: null, v: top }];
    for (const f of (browser.frameSessions ? browser.frameSessions() : [])) seen.push({ session: f.sessionId, v: await browser.evalIn(f.sessionId, LOOK).catch(() => null) });
    const spawnSays = seen.some((x) => x.v && x.v.hasCore); // Spawn's engine is here: only its own first-draw mark counts
    const ok = seen.filter((x) => x.v && !x.v.slow && (spawnSays ? x.v.drew : x.v.best >= 0.25 && x.v.painted)); // a canvas alone proves nothing: something must have been drawn
    const pick = ok.sort((a, b) => (b.v.drew - a.v.drew) || (b.v.best - a.v.best))[0] || null;
    return { top, pick, framesSeen: seen.length - 1 };
  };
  let framesSeen = 0, clocked = false;
  while (Date.now() - t0 < waitS * 1000) {
    still();
    // the game's time starts when its own page was asked for: signing in and the way there don't count against it
    if (!clocked && (arrived || !mine)) { clocked = true; const at = await browser.evalIn(tab, PAGE_START).catch(() => null); if (at > t0 && at <= Date.now()) t0 = at; }
    if (wasRefused(browser.debug.since(n0))) break; // Spawn said no: waiting won't change it
    const r = await lookAll(); look = r.top; framesSeen = r.framesSeen;
    if (r.pick && !(look && look.slow)) { loadedMs = Date.now() - t0; gameSession = r.pick.session; look = { ...r.pick.v, slow: !!(look && look.slow), crossFrame: look ? look.crossFrame : 0 }; break; }
    await Bun.sleep(1000);
  }
  let sample = null;
  if (loadedMs != null) {
    await Bun.sleep(1500); // let the first frames settle
    still();
    sample = await browser.evalIn(gameSession || tab, SAMPLE(look.where, sampleS), { awaitPromise: true, timeout: (sampleS + 8) * 1000 }).catch(() => null);
  }
  still();
  const rows = browser.debug.since(n0);
  const pick = (f) => uniq(rows.filter(f).map((r) => r.text));
  const m = {
    url, waitedS: Math.round((Date.now() - t0) / 1000), loadedMs, slow: !!(look && look.slow), crossFrame: !!(look && look.crossFrame) && loadedMs == null && !framesSeen,
    refused: wasRefused(rows), as: agent ? agent.handle : "guest", inFrame: !!gameSession, drewSignal: !!(look && look.drew),
    // the game's files: not Spawn's own sign-in, session and site calls (a guest is refused some of those by design)
    missing: uniq(rows.filter((r) => r.kind === "network" && (r.level === "error" || /^4\d\d/.test(r.text)) && r.url && !PLATFORM.test(r.url)).map((r) => r.url)),
    errors: pick((r) => r.level === "error" && (r.kind === "exception" || r.kind === "console")),
    gpuErrors: pick((r) => r.kind === "webgpu"),
    crashes: pick((r) => r.kind === "crash"),
    warnings: rows.filter((r) => r.level === "warn").length,
    sample, sampleS,
  };
  const problems = judge(m);
  let image = null;
  if (shot) image = await browser.send("Page.captureScreenshot", { format: "jpeg", quality: 60 }, tab).then((r) => "data:image/jpeg;base64," + r.data).catch(() => null);
  still(); // the picture too is this game's
  const line = loadedMs == null ? (m.refused ? "Spawn refused the visit" : "didn't draw") : `drew in ${(loadedMs / 1000).toFixed(1)} s${sample ? ` · ~${sample.fps} fps${sample.heapMB != null ? ` · ${sample.heapMB} MB` : ""}` : ""}`;
  return { ...m, problems, ok: !problems.some((p) => p.level === "bad"), line, image, at: Date.now() };
}

// the report as text, for the deck and for a message to Savi
export function healthText(r) {
  const n = (k, one, many = one + "s") => `${k} ${k === 1 ? one : many}`;
  const head = `${r.url.replace(/^https?:\/\/(www\.)?spawn\.co\//, "")}: ${r.line}; ${n(r.missing.length, "missing file")}, ${n(r.errors.length, "error")}, ${n(r.gpuErrors.length, "WebGPU error")}${r.crashes.length ? `, ${n(r.crashes.length, "crash", "crashes")}` : ""}.`;
  return [head, ...(r.problems.length ? r.problems.map((p, i) => `${i + 1}. ${p.level === "bad" ? "[problem]" : "[watch]"} ${p.text}${p.fix ? `\n   fix: ${p.fix}` : ""}`) : ["No problems found."])].join("\n");
}
