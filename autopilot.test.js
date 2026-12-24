import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

// Every path the app answered before the server was split into modules (v2.6.1) is still answered.
const V261 = ["/api/profiles", "/api/me", "/api/overview", "/api/chat", "/api/here", "/api/room", "/api/agent/window", "/api/newgame/start", "/api/newgame/check", "/api/browser", "/api/browser/start", "/api/browser/stop", "/api/browser/open", "/api/browser/nav", "/api/browser/tab", "/api/browser/join", "/api/console", "/api/console/approve", "/api/console/stop", "/api/console/clear", "/api/open", "/api/play", "/api/comments", "/api/invites", "/api/invites/accept", "/api/asks", "/api/asks/decide", "/api/studio", "/api/studio/open", "/api/studio/say", "/api/studio/check", "/api/studio/savi", "/api/studio/card", "/api/canon", "/api/vault", "/api/agents/create", "/api/agents/bot", "/api/agents/create-batch", "/api/vault/spawn/add", "/api/vault/spawn/default", "/api/vault/spawn/remove", "/api/vault/spawn/revoke", "/api/vault/key/add", "/api/vault/key/remove", "/api/vault/connect", "/api/systems", "/api/systems/add", "/api/systems/remove", "/api/settings", "/api/fleet", "/api/ask", "/api/github", "/api/version", "/api/update/install", "/api/library/manifest", "/api/library/head", "/api/library/preview", "/api/library/send", "/api/library/upload", "/api/library/history", "/api/library/mods"];

test("every route of 2.6.1 is still there, each in one module", async () => {
  const { makeRoutes } = await import("./server.js");
  const routes = makeRoutes({ browser: {}, broadcast() {}, clients: new Set(), version: "test" });
  for (const p of V261) expect(routes.has(p)).toBe(true);
  for (const p of ["/api/service", "/api/service/quit", "/api/service/autostart", "/api/autopilot", "/api/autopilot/run", "/api/autopilot/cloud", "/api/activity", "/api/notify/test", "/api/notify/secret", "/api/playtests", "/api/playtests/run", "/api/playtests/file"]) expect(routes.has(p)).toBe(true);
}, 30_000);

test("Spawn's refusals read the same everywhere; game addresses however written", async () => {
  const { said, spawnFail, gameAddr } = await import("./lib/http.js");
  expect(said({ status: 409, body: { error: "username_taken" } })).toBe("username_taken");
  expect(said({ status: 500, body: {} }, "with no login link")).toBe("Spawn answered 500 with no login link");
  expect(spawnFail({ status: 200, body: {} }, "with no token").status).toBe(502);
  expect(spawnFail({ status: 403, body: { message: "no" } }).status).toBe(403);
  for (const a of ["@racalvin/grudge-lords", "/@racalvin/grudge-lords@dev", "https://www.spawn.co/@racalvin/grudge-lords/"]) expect(gameAddr(a)).toBe("@racalvin/grudge-lords");
  expect(gameAddr("racalvin")).toBe("");
});

test("chat worth telling: not ours, not the owner's, not taken back", async () => {
  const { newChatLines } = await import("./lib/watch.js");
  const lines = [
    { seq: 1, handle: "@@grokbuild", text: "pushed v12" },
    { seq: 2, handle: "@racalvin", text: "nice" },
    { seq: 3, handle: "@kaya", text: "the boost is weak" },
    { seq: 4, handle: "@kaya", text: "oops", retracted: true },
    { seq: 5, handle: "@Rookie", text: "  " },
    { seq: 6, handle: null, text: "🪙 survival received 250 gold" },
  ];
  expect(newChatLines(lines, { ours: new Set(["@@grokbuild"]), people: new Set(["@RACALVIN"]) }).map((l) => l.seq)).toEqual([3]);
});

test("likes and reviews: only rises, and a new game only sets the mark", async () => {
  const { countChanges } = await import("./lib/watch.js");
  const a = countChanges({}, [{ appId: "a", name: "A", likes: 5, reviews: 2, plays: 10 }]);
  expect(a.events).toEqual([]);
  const b = countChanges(a.next, [{ appId: "a", name: "A", address: "@x/a", likes: 7, reviews: 2, plays: 12 }, { appId: "b", name: "B", likes: 1, reviews: 0 }]);
  expect(b.events).toEqual([{ appId: "a", name: "A", address: "@x/a", kind: "likes", from: 5, to: 7 }]);
  expect(countChanges(b.next, [{ appId: "a", name: "A", likes: 6, reviews: 3 }]).events.map((e) => e.kind)).toEqual(["reviews"]);
});

test("a system is down after two failed checks in a row, and back on the first good one", async () => {
  const { systemTransitions } = await import("./lib/watch.js");
  let s = systemTransitions({}, [{ id: "cdn", name: "CDN", ok: false, status: 503 }]);
  expect(s.events).toEqual([]);
  s = systemTransitions(s.next, [{ id: "cdn", name: "CDN", ok: false, status: 503 }]);
  expect(s.events).toEqual([{ id: "cdn", name: "CDN", kind: "down", detail: "HTTP 503" }]);
  s = systemTransitions(s.next, [{ id: "cdn", name: "CDN", ok: false }]);
  expect(s.events).toEqual([]); // still down: said once
  s = systemTransitions(s.next, [{ id: "cdn", name: "CDN", ok: true }]);
  expect(s.events).toEqual([{ id: "cdn", name: "CDN", kind: "back" }]);
  // one failed check between good ones is no alert
  expect(systemTransitions(systemTransitions({}, [{ id: "x", name: "X", ok: false }]).next, [{ id: "x", name: "X", ok: true }]).events).toEqual([]);
});

test("CI: each newly failing run once, and the first good run after", async () => {
  const { ciTransitions } = await import("./lib/watch.js");
  const run = (id, conclusion, status = "completed") => ({ repo: "o/r", id, name: "build", branch: "main", url: "u", status, conclusion });
  let c = ciTransitions({}, [run(1, "failure")]);
  expect(c.events).toEqual([]); // the first look only sets the mark
  c = ciTransitions(c.next, [run(2, "failure")]);
  expect(c.events.map((e) => e.kind)).toEqual(["failed"]);
  expect(ciTransitions(c.next, [run(2, "failure")]).events).toEqual([]);
  expect(ciTransitions(c.next, [run(3, null, "in_progress")]).events).toEqual([]);
  c = ciTransitions(c.next, [run(4, "success")]);
  expect(c.events.map((e) => e.kind)).toEqual(["fixed"]);
  expect(ciTransitions(c.next, [run(5, "success")]).events).toEqual([]);
});

test("invites: the linked person's are accepted when that's on; others wait; each once", async () => {
  const { invitePlan } = await import("./lib/watch.js");
  const inv = [{ id: "1", inviter: "@racalvin", appName: "A" }, { id: "2", inviter: "stranger", appName: "B" }, { id: "3", inviter: "RACALVIN", appName: "C" }];
  const p = invitePlan(inv, ["3"], "racalvin", true);
  expect(p.accept.map((i) => i.id)).toEqual(["1"]);
  expect(p.report.map((i) => i.id)).toEqual(["2"]);
  expect(p.ids).toEqual(["1", "2", "3"]);
  expect(invitePlan(inv, [], "racalvin", false).accept).toEqual([]);
  expect(invitePlan(inv, [], "", true).accept).toEqual([]);
});

test("Telegram lines are escaped, gathered, and at most one message a minute", async () => {
  const { escapeHtml, line, makeNotifier, telegramSend } = await import("./lib/notify.js");
  expect(escapeHtml("<b>a & b</b>")).toBe("&lt;b&gt;a &amp; b&lt;/b&gt;");
  expect(line("Grudge <Lords>:", "1 < 2")).toBe("<b>Grudge &lt;Lords&gt;:</b> 1 &lt; 2");
  let t = 0; const timers = [], sent = [];
  const n = makeNotifier({ send: async (text) => { sent.push(text); }, now: () => t, later: (fn, ms) => { timers.push({ fn, at: t + ms }); return timers.length; }, cancel: () => {} });
  n.push("one"); n.push("two");
  expect(timers.length).toBe(1);
  expect(timers[0].at).toBe(3000); // waits a few seconds for the rest of the burst
  t = 3000; await timers[0].fn();
  expect(sent).toEqual(["one\ntwo"]);
  n.push("three");
  expect(timers[1].at).toBe(63_000); // a minute after the last message (sent at 3 s)
  t = 63_000; await timers[1].fn();
  expect(sent[1]).toBe("three");
  // a failing send is kept and tried again later, with backoff
  let fail = true; const sent2 = [], t2 = [];
  const m = makeNotifier({ send: async (x) => { if (fail) throw new Error("down"); sent2.push(x); }, now: () => 0, later: (fn, ms) => { t2.push({ fn, ms }); return 1; }, cancel: () => {} });
  m.push("x"); await t2[0].fn();
  expect(m.status().failures).toBe(1); expect(m.pending()).toBe(1); expect(t2[1].ms).toBe(120_000);
  fail = false; await t2[1].fn();
  expect(sent2).toEqual(["x"]);
  // the sender refuses to run without its settings, and never puts the secret in the address
  await expect(telegramSend({ url: "", userId: "1", secret: "s", text: "x" })).rejects.toThrow("address");
  expect(await telegramSend({ url: "https://b.example", userId: "12345", secret: "", text: "x" }).catch((e) => e.status)).toBe(400);
  let seen = null;
  await telegramSend({ url: "https://bot.example/", userId: "12345", secret: "s3cret", text: "hi" }, async (u, init) => { seen = { u, init }; return new Response('{"ok":true}'); });
  expect(seen.u).toBe("https://bot.example/telegram/notify");
  expect(seen.init.headers.Authorization).toBe("Bearer s3cret");
  expect(JSON.parse(seen.init.body)).toEqual({ telegramUserId: "12345", text: "hi" });
});

test("one copy: a lock that answers is live, one that doesn't is stale", async () => {
  const { findLive, writeLock, readLock, clearLock } = await import("./lib/service.js");
  const file = join(mkdtempSync(join(tmpdir(), "saw-lock-")), "service.json");
  expect(await findLive({ file })).toBe(null);
  writeLock({ pid: 4242, port: 59999, key: "k1", version: "x" }, file);
  const answering = async (u, init) => new Response("{}", { status: u.includes(":59999/api/ping?probe=1") && init.headers["x-worker-key"] === "k1" ? 200 : 403 });
  expect((await findLive({ file, fetchImpl: answering })).url).toBe("http://127.0.0.1:59999/#k=k1");
  expect(await findLive({ file, fetchImpl: async () => { throw new Error("refused"); } })).toBe(null);
  clearLock(1, file); expect(readLock(file).pid).toBe(4242); // only its own copy clears it
  clearLock(4242, file); expect(readLock(file)).toBe(null);
  writeFileSync(file, "not json"); expect(readLock(file)).toBe(null);
});

test("Start with Windows: at sign-in, every 5 minutes from now on, never a second copy, no time limit", async () => {
  const { REGISTER, needsRemake } = await import("./lib/service.js");
  expect(REGISTER).toContain("-AtLogOn");
  // the repeat is its own time trigger: a sign-in trigger's repeat would start only at the next sign-in
  expect(REGISTER).toContain("New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)");
  expect(REGISTER).toContain("-Trigger @($logon, $every)");
  expect(REGISTER).not.toContain("$t.Repetition =");
  const exe = "C:\\Users\\x\\AppData\\Local\\Programs\\SpawnAgentWorker\\SpawnAgentWorker.exe";
  expect(needsRemake({ registered: true, exe, triggers: "Logon" }, exe)).toBe(true); // made by 2.7.0 / 2.7.1
  expect(needsRemake({ registered: true, exe, triggers: "Logon,Time" }, exe)).toBe(false);
  expect(needsRemake({ registered: true, exe: "D:\\other\\SpawnAgentWorker.exe", triggers: "Logon" }, exe)).toBe(false); // another copy's task
  expect(needsRemake({ registered: false }, exe)).toBe(false); // switched off: stays off
  expect(REGISTER).toContain("-MultipleInstances IgnoreNew");
  expect(REGISTER).toContain("-ExecutionTimeLimit ([TimeSpan]::Zero)");
  expect(REGISTER).toContain("'--background'");
  expect(REGISTER).toContain("-RunLevel Limited");
});

test("play tests: public game pages only", async () => {
  const { playAddress, tally } = await import("./lib/playtest.js");
  expect(playAddress("https://www.spawn.co/@badgerblunts/sea-to-sky")).toBe("@badgerblunts/sea-to-sky");
  expect(playAddress("/@racalvin/Grudge-Lords")).toBe("@racalvin/grudge-lords");
  for (const bad of ["@racalvin/grudge-lords@dev", "https://www.spawn.co/@a/b?join=xyz", "https://evil.example/@a/b", "racalvin", "@a/b/c"]) expect(() => playAddress(bad)).toThrow();
  const t = tally([{ kind: "exception", where: "worker", text: "x" }, { kind: "exception", where: "worker", text: "x" }, { kind: "console", where: "page", text: "y" }]);
  expect(t.map((e) => [e.text, e.count])).toEqual([["x", 2], ["y", 1]]);
});

test("play-test pictures are read only from a report's own folder", async () => {
  const { reportFile } = await import("./lib/playtest.js");
  for (const [d, dir, n] of [["2026-12-17", "..", "x.jpg"], ["../..", "a", "x.jpg"], ["2026-12-17", "a", "../../vault.json"], ["2026-12-17", "a", "report.json"]]) expect(reportFile(d, dir, n)).toBe(null);
});

test("the play-test driver keeps no copies and runs no script in the game", async () => {
  const src = readFileSync(new URL("./lib/playtest.js", import.meta.url), "utf8").replace(/\/\/.*$/gm, "");
  expect(src).not.toMatch(/getResponseBody|shaderSource|createShaderModule|addScriptToEvaluateOnNewDocument|Runtime\.evaluate/);
});

test("autopilot settings: on by default, checked when changed", async () => {
  const { autopilotSettings } = await import("./lib/watch.js");
  const a = autopilotSettings({});
  expect([a.watch, a.acceptInvites, a.playtests, a.updates, a.playtestHour, a.telegram.on]).toEqual([true, true, true, true, 4, true]);
  expect(autopilotSettings({ autopilot: { updates: false, telegram: { url: "https://b" } } }).telegram).toEqual({ on: true, url: "https://b", userId: "" });
});

test("a play test signs in through Spawn's login link to the public page, and keeps no copy of the link", async () => {
  const { playOnce, signInLink } = await import("./lib/playtest.js");
  let asked = null;
  const url = await signInLink("tok", "@racalvin/grudge-lords", async (path, init, token) => { asked = { path, body: JSON.parse(init.body), token }; return { status: 200, body: { url: "https://www.spawn.co/login/one-time-x" } }; });
  expect(asked).toEqual({ path: "/api/agent/v1/login-link", body: { next: "/@racalvin/grudge-lords" }, token: "tok" });
  expect(url).toBe("https://www.spawn.co/login/one-time-x");
  await expect(signInLink("tok", "@a/b", async () => ({ status: 401, body: { error: "unauthorized" } }))).rejects.toThrow("unauthorized");

  // a stand-in browser: Spawn refuses the session (as it does an automated guest)
  const opened = [];
  class FakeBrowser {
    async start(who) { this.who = who; }
    async send() { return {}; }
    async open(u) { opened.push(u); this.onMessage(JSON.stringify({ method: "Log.entryAdded", params: { entry: { level: "error", source: "network", text: "Failed to load resource: the server responded with a status of 403 ()", url: "https://www.spawn.co/api/session/grant" } } })); this.onMessage(JSON.stringify({ method: "Log.entryAdded", params: { entry: { level: "error", source: "security", text: "Blocked script execution", url: "https://wall.spawn.co/w/x#expected-spawn-loads-this-frame-early-and-runs-no-script-in-it" } } })); }
    onMessage() {}
    status() { return { title: "Grudge Lords | Spawn" }; }
    async shot() { return Buffer.from("jpg").toString("base64"); }
    async stop() {}
  }
  const out = mkdtempSync(join(tmpdir(), "saw-pt-"));
  const r = await playOnce({ address: "@racalvin/grudge-lords", agent: { handle: "@@grokbuild", token: "tok" }, seconds: 1, shotsAt: [0], out, Browser: FakeBrowser, link: async () => "https://www.spawn.co/login/one-time-x" });
  expect(opened).toEqual(["https://www.spawn.co/login/one-time-x"]);
  expect(r.as).toBe("@@grokbuild");
  expect(r.ok).toBe(false);
  expect(r.problem).toContain("didn't let @@grokbuild in");
  expect(r.errors.length).toBe(1); // Spawn's own expected frame message isn't counted
  const saved = readFileSync(join(out, "report.json"), "utf8");
  expect(saved).not.toContain("one-time");
  expect(saved).toContain('"url": "https://www.spawn.co/@racalvin/grudge-lords"');
});

test("Spawn's scripted play: a game it isn't offered for is not a pass", async () => {
  const { playResult } = await import("./lib/watch.js");
  expect(playResult({ text: "This game runs on today’s engine: its doors are the ones GET /api/agent/v1/me lists." })).toEqual({ offered: false, note: "This game runs on today’s engine: its doors are the ones GET /api/agent/v1/me lists." });
  expect(playResult({ exit: 0, text: "held the game started\nheld arrived\nFAILED walked forward" })).toEqual({ offered: true, exit: 0, held: 2, failed: 1 });
});

test("counts read as words", async () => {
  const { plural } = await import("./lib/watch.js");
  expect([plural(1, "repository"), plural(8, "repository"), plural(2, "play"), plural(3, "game")]).toEqual(["1 repository", "8 repositories", "2 plays", "3 games"]);
});

test("cloud check-in: on by default, sends no tokens, keys or game data", async () => {
  const { autopilotSettings, checkinBody, CLOUD_URL } = await import("./lib/watch.js");
  expect(autopilotSettings({}).cloud).toEqual({ on: true, url: CLOUD_URL });
  expect(autopilotSettings({ autopilot: { cloud: { on: false } } }).cloud).toEqual({ on: false, url: CLOUD_URL });
  const body = checkinBody({
    device: "DESKTOP-GRUDGE", version: "2.8.0", startedAt: "2026-12-18T00:00:00.000Z", now: Date.parse("2026-12-18T01:00:00.000Z"),
    jobs: [{ id: "chat", lastRun: "t1", lastError: "", note: "27 games watched", token: "secret-token" }, { id: "ci", lastRun: "t2", lastError: "x".repeat(400) }, { id: "update" }],
  });
  expect(body).toEqual({
    device: "DESKTOP-GRUDGE", version: "2.8.0", uptimeSec: 3600,
    jobs: [{ id: "chat", lastRun: "t1", ok: true, lastError: null }, { id: "ci", lastRun: "t2", ok: false, lastError: "x".repeat(200) }, { id: "update", lastRun: null, ok: null, lastError: null }],
  });
  expect(JSON.stringify(body)).not.toContain("secret-token");
  expect(JSON.stringify(body)).not.toContain("27 games");
});

test("cloud calls carry the bot's secret, and say plainly what went wrong", async () => {
  const { cloudCall } = await import("./lib/watch.js");
  let seen;
  const ok = async (url, init) => { seen = { url, init }; return Response.json({ ok: true }); };
  await cloudCall("/v1/heartbeat", { url: "https://ops.test/", secret: "s3", method: "POST", body: { device: "pc" }, fetchImpl: ok });
  expect(seen.url).toBe("https://ops.test/v1/heartbeat");
  expect(seen.init.headers.Authorization).toBe("Bearer s3");
  expect(JSON.parse(seen.init.body)).toEqual({ device: "pc" });
  await expect(cloudCall("/v1/report", { secret: "" })).rejects.toThrow("isn't in the vault");
  await expect(cloudCall("/v1/report", { secret: "x", fetchImpl: async () => new Response("{}", { status: 401 }) })).rejects.toThrow("refused the secret");
  await expect(cloudCall("/v1/report", { secret: "x", fetchImpl: async () => new Response("{}", { status: 503 }) })).rejects.toThrow("wrangler secret put");
});

test("cloud watch shows down hosts, open incidents and the last check-in from Grudge Ops' report", async () => {
  const { cloudSummary } = await import("./lib/watch.js");
  const s = cloudSummary({
    now: "n", config: { telegram: true, cloudflareToken: false, triage: false },
    hosts: { list: [{ id: "a.grudge-studio.com", down: 1, status: 525, error: null, since: "t" }, { id: "b.grudge-studio.com", down: 0, status: 200 }] },
    incidents: { open: [{ kind: "worker", subject: "grudge-discord-tickets", opened_at: "t", triage: "No scheduled() handler." }] },
    saw: { last: { at: "t", device: "PC", version: "2.8.0", jobs: [] } },
    workers: { failing: ["grudge-discord-tickets"] },
  });
  expect(s.hosts).toEqual({ total: 2, down: 1, downList: [{ id: "a.grudge-studio.com", status: 525, error: null, since: "t" }] });
  expect(s.incidents[0]).toEqual({ kind: "worker", subject: "grudge-discord-tickets", openedAt: "t", triage: "No scheduled() handler." });
  expect(s.lastCheckin).toEqual({ at: "t", device: "PC", version: "2.8.0" });
  expect(s.agent).toEqual({ telegram: true, cloudflareToken: false, triage: false });
  expect(cloudSummary({}).hosts.total).toBe(0);
});
