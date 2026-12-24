// Live debugging: the page's console, errors and failed requests (from the smart browser, pushed to the window as
// they happen), and the game's script log on Spawn (polled while the Debug tab is open).
import { fromSpawnLogs } from "../debuglog.js";
import { spawnApi } from "../spawn.js";
import { json } from "../http.js";
import { gpuReport, setGpuSafe } from "../gpu.js";

export default ({ browser }) => ({
  "/api/debug/page": async (c) => {
    const since = +(c.q.get("since") || 0);
    const s = browser.status();
    return json({ rows: browser.debug.since(since), counts: browser.debug.counts(), running: s.running, url: s.url, title: s.title });
  },
  // what WebGPU sees on this PC (cached 10 min; ?fresh=1 checks again)
  "/api/gpu": async (c) => json(await gpuReport(browser, c.q.get("fresh") === "1")),
  // safe mode off: the browser uses the graphics card again (a running guest browser restarts on it now)
  "/api/gpu/safe": async (c) => {
    setGpuSafe(!!c.body.on, c.body.on ? "turned on by hand" : "");
    const st = browser.status(), restart = st.running && !String(st.identity).startsWith("agent:");
    if (restart) { const id = st.identity, url = st.url; await browser.stop(); await browser.start(id); if (/^https:/.test(url || "")) await browser.open(url).catch(() => {}); }
    return json({ safe: !!c.body.on, restarted: restart, report: await gpuReport(browser, true).catch(() => null) });
  },
  "/api/debug/clear": async () => { browser.debug.clear(); return json({ ok: true }); },
  // the game's script log on Spawn, newest last; rows carry their own time when Spawn gives one
  "/api/debug/spawn": async (c) => {
    const w = c.worldOf(String(c.q.get("worldId") || ""));
    const r = await spawnApi(`/api/sdk/v1/${encodeURIComponent(w.worldId)}/agent/logs`, {}, c.T);
    if (r.status !== 200) return json({ rows: [], error: `Spawn answered ${r.status}` }, 200);
    return json({ rows: fromSpawnLogs(r.body).slice(-400) });
  },
  // play the game in the smart browser so its console streams here: as a guest player (not seated in the build room)
  "/api/debug/open": async (c) => {
    const url = String(c.body.url || "");
    if (!/^https:\/\/(www\.)?spawn\.co\//.test(url)) return json({ error: "Only spawn.co game pages open here." }, 400);
    if (!browser.status().running) await browser.start("guest");
    browser.debug.clear();
    return json(await browser.open(url));
  },
});
