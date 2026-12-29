// The app itself: links out, its releases and updates, the always-on service (Start with Windows, Quit), Autopilot's
// settings and jobs, the activity log, Telegram alerts, what Grudge Ops sees, and play tests as a player.
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { openInBrowser } from "../window.js";
import * as update from "../update.js";
import { addKey, psEnv } from "../vault.js";
import { activity, autostart, autostartState, readActivity } from "../service.js";
import { autopilotSettings, cloudCall, cloudSummary, saveAutopilot } from "../watch.js";
import { listReports, playAddress, playing, playOnce, reportFile } from "../playtest.js";
import { json } from "../http.js";
import { state } from "../state.js";

const SECRET = "GRUDGE_AGENT_CHAT_SECRET";

export default (svc) => ({
  "/api/open": async (c) => { if (c.req.method !== "POST") return json({ error: "POST" }, 405); return json({ ok: true, url: openInBrowser(c.body.url) }); },

  // ---------- releases ----------
  "/api/version": async () => json(await update.latest(svc.version)),
  "/api/update/install": async (c) => {
    if (c.req.method !== "POST") return json({ error: "POST" }, 405);
    const r = await update.install(String(c.body.tag || ""), { args: svc.relaunchArgs() });
    setTimeout(() => svc.quit("update"), 700); // the swap script waits for this process, then starts the new exe
    return json({ ok: true, ...r });
  },

  // ---------- the service ----------
  "/api/service": async () => json({
    version: svc.version, mode: svc.mode, pid: process.pid, startedAt: svc.startedAt, compiled: update.compiled(),
    windows: svc.clients.size, autopilot: !!svc.autopilot, autostart: await autostartState(), alerts: svc.notifyStatus(),
  }),
  "/api/service/quit": async (c) => {
    if (c.req.method !== "POST") return json({ error: "POST" }, 405);
    setTimeout(() => svc.quit("quit from the window"), 300);
    return json({ ok: true });
  },
  "/api/service/autostart": async (c) => {
    if (c.req.method !== "POST") return json({ error: "POST" }, 405);
    const r = await autostart(!!c.body.on);
    if (!r.ok) return json({ error: r.error }, 400);
    activity("autostart", c.body.on ? "Start with Windows turned on" : "Start with Windows turned off");
    return json(r);
  },

  // ---------- autopilot ----------
  "/api/autopilot": async (c) => {
    if (c.req.method === "POST") saveAutopilot(c.body);
    return json({ settings: autopilotSettings(), jobs: svc.autopilot ? svc.autopilot.status() : [], running: !!svc.autopilot, secretSaved: !!state.keys[SECRET], playing: playing() });
  },
  "/api/autopilot/games": async () => json({ games: svc.autopilot ? await svc.autopilot.games() : [], running: !!svc.autopilot }),
  "/api/autopilot/run": async (c) => {
    if (!svc.autopilot) return json({ error: "Autopilot runs in the always-on copy of the app, not in this one." }, 409);
    return json({ started: svc.autopilot.runNow(String(c.body.id || "")) });
  },
  // what Grudge Ops (the studio's agent on Cloudflare) sees: read here with the vault's secret, which never reaches the page
  "/api/autopilot/cloud": async () => {
    const a = autopilotSettings(), secret = state.keys[SECRET] || "";
    if (!secret) return json({ url: a.cloud.url, on: a.cloud.on, secretSaved: false });
    try { return json({ url: a.cloud.url, on: a.cloud.on, secretSaved: true, ...cloudSummary(await cloudCall("/v1/report", { url: a.cloud.url, secret })) }); }
    catch (e) { return json({ url: a.cloud.url, on: a.cloud.on, secretSaved: true, error: e.message }); }
  },
  "/api/activity": async (c) => json(readActivity(Math.min(+c.q.get("limit") || 200, 1000))),

  // ---------- Telegram ----------
  "/api/notify/test": async (c) => {
    if (c.req.method !== "POST") return json({ error: "POST" }, 405);
    await svc.sendTest();
    activity("alert", "Test message sent to Telegram");
    return json({ ok: true });
  },
  // A new secret for the bot: kept in the vault and put on the clipboard, never sent to the page. The person pastes it
  // into the bot's Railway variables (GRUDGE_AGENT_CHAT_SECRET) themselves.
  "/api/notify/secret": async (c) => {
    if (c.req.method !== "POST") return json({ error: "POST" }, 405);
    const value = randomBytes(32).toString("hex");
    const e = addKey({ name: "Grudge agent bot chat secret", envName: SECRET, service: "grudge-agent-bot", value, note: "Telegram alerts: the same value as the bot's Railway variable" });
    state.keys[SECRET] = value; state.keyRows = state.keyRows.filter((k) => k.envName !== SECRET).concat(e);
    let copied = false;
    if (process.platform === "win32") {
      const r = spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", "Set-Clipboard -Value ([Console]::In.ReadToEnd())"], { input: value, encoding: "utf8", windowsHide: true, env: psEnv() });
      copied = r.status === 0;
    }
    activity("secret", `A new ${SECRET} was made and kept in the vault${copied ? " (copied to the clipboard)" : ""}`);
    return json({ ok: true, copied });
  },

  // ---------- play tests as a player ----------
  "/api/playtests": async () => json({ reports: listReports(), playing: playing() }),
  "/api/playtests/run": async (c) => {
    if (c.req.method !== "POST") return json({ error: "POST" }, 405);
    const address = playAddress(c.body.address);
    if (playing()) return json({ error: `A play test of ${playing().address} is running.` }, 409);
    c.needAgent(); // Spawn turns automated guests away: the play test signs in as this agent
    const seconds = Math.min(Math.max(+c.body.seconds || 45, 15), 120), agent = { handle: c.p.me.handle, token: c.T };
    playOnce({ address, agent, seconds })
      .then((r) => { activity("playtest", `Played ${address} as ${agent.handle}: ${r.ok ? "loaded" : r.problem}, ${r.errors.length} kinds of error`, { game: address }); svc.broadcast({ t: "playtest", report: r }); })
      .catch((e) => svc.broadcast({ t: "playtest", error: e.message, address }));
    return json({ started: true, address, seconds });
  },
  "/api/playtests/file": async (c) => {
    const f = reportFile(c.q.get("day"), c.q.get("dir"), c.q.get("name"));
    if (!f) return json({ error: "no such picture" }, 404);
    return new Response(Bun.file(f), { headers: { "Cache-Control": "no-store" } });
  },
});
