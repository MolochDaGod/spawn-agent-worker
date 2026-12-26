// Live debugging: the page's console, errors and failed requests (from the smart browser, pushed to the window as
// they happen), and the game's script log on Spawn (polled while the Debug tab is open).
import { fromSpawnLogs } from "../debuglog.js";
import { redactRow } from "../redact.js";
import { openAsPlayer, REFUSED_VISIT } from "../playtest.js";
import { parseHere, spawnApi, verb } from "../spawn.js";
import { gameAddr, json, said } from "../http.js";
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
  "/api/debug/clear": async () => { const upTo = browser.debug.n; browser.debug.clear(); return json({ ok: true, upTo }); },
  // the game's script log on Spawn, newest last; rows carry their own time when Spawn gives one
  "/api/debug/spawn": async (c) => {
    const w = c.worldOf(String(c.q.get("worldId") || ""));
    const r = await spawnApi(`/api/sdk/v1/${encodeURIComponent(w.worldId)}/agent/logs`, {}, c.T);
    // a Spawn 7 game has no script-log door: its build's error report (what threw, where, how often) stands in, as rows
    if (r.status !== 200 && /spawn7/i.test(JSON.stringify(r.body || ""))) {
      const h = await verb(c.T, w.worldId, "here", []).catch((e) => ({ status: 0, body: { error: e.message } }));
      // a report that couldn't be fetched or read is said, never shown as a clean game
      if (!(h.status >= 200 && h.status < 300)) return json({ rows: [], spawn7: true, error: `the error report couldn't be read: ${said(h)}` });
      const p = parseHere((h.body && (h.body.text || h.body.error)) || ""), errs = p.errors;
      if (p.errorsNote) return json({ rows: [], spawn7: true, error: p.errorsNote });
      const rows = errs.slice(0, 40).map((e) => redactRow({ source: "spawn", level: "error", kind: "report", text: `${e.where}: ${e.what} (${e.loads}; ${e.newest})`, url: "", line: null, col: null, at: Date.parse((String(e.newest).match(/\d{4}-\d\d-\d\dT[\d:]+Z/) || [])[0] || "") || null }));
      return json({ rows, spawn7: true, note: "A Spawn 7 game: Spawn keeps no script log for it, so this is its build's error report." });
    }
    if (r.status !== 200) return json({ rows: [], error: `Spawn answered ${r.status}` }, 200);
    return json({ rows: fromSpawnLogs(r.body).slice(-400) });
  },
  // play the game's public page in the smart browser so its console streams here (not seated in the build room): signed in
  // as the agent picked, because Spawn turns automated guests away
  "/api/debug/open": async (c) => {
    const address = gameAddr(String(c.body.url || "").split("?")[0]);
    if (!address) return json({ error: "Only spawn.co game pages open here." }, 400);
    const s = await openAsPlayer(browser, { address, agent: c.T ? { handle: c.p.me.handle, token: c.T } : null });
    return json({ ...s, ...(s.refused ? { note: REFUSED_VISIT } : {}) });
  },
});
