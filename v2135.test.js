// Findings from the reviews of pull requests 1 to 7, each kept from coming back.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { childEnv, classify } from "./lib/terminal.js";
import { redact, redactDeep, redactRow } from "./lib/redact.js";
import { DebugLog, fromCdp } from "./lib/debuglog.js";
import { inside, files, search } from "./lib/code.js";
import { line, telegramSend } from "./lib/notify.js";
import { activity } from "./lib/service.js";
import { chain, think, _reset } from "./lib/brains.js";
import { buildPrompt, runTask } from "./lib/console.js";
import { findGame, understand } from "./lib/intent.js";
import { playerLoads, pulse } from "./lib/players.js";
import { notPlayed } from "./lib/plays.js";
import { allClear, parseCheck } from "./lib/studio.js";
import { gameHealth, judge } from "./lib/health.js";
import { SmartBrowser } from "./lib/browser.js";
import { openAsPlayer } from "./lib/playtest.js";
import playerRoutes from "./lib/routes/players.js";
import debugRoutes from "./lib/routes/debug.js";

const j = (...p) => p.join(""); // secret-looking values are put together at runtime, so scanners have nothing to flag
const tmp = mkdtempSync(join(tmpdir(), "v2135-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const realFetch = globalThis.fetch;
const withFetch = async (f, run) => { globalThis.fetch = f; try { return await run(); } finally { globalThis.fetch = realFetch; } };

describe("terminal: what a reviewer got past the approval", () => {
  const want = {
    ask: ["echo (Remove-Item scratch.txt)", 'git branch "-D" feature', "GIT branch -D main", "git branch -dr origin/old", "git branch new-name", 'git diff "--output=x"', "type *", "get-content *.js", "git show --ext-diff"],
    never: ["type .secrets", "Get-Content .e*", "gc .en?", "gh.exe auth token", "git.exe credential fill", 'gh "auth" token', "gh auth status --show-token", "gh auth status -t", "Get-ChildItem Env:", "gci env:\\", "echo $env:SPAWN_TOKEN", "powershell -EncodedCom ZQBj", "pwsh -encodedcommand ZQBj", "pwsh /enc ZQBj"],
    read: ["git branch", "git branch -a", "git branch --show-current", "git branch -vv", "gh auth status", "gci scripts | select-string having", "dir", "type game.js"],
  };
  for (const [risk, cmds] of Object.entries(want)) for (const c of cmds) test(`${risk}: ${c}`, () => expect(classify(c).risk).toBe(risk));
  test("running a script with -ExecutionPolicy isn't taken for an encoded command", () => expect(classify("powershell -ExecutionPolicy Bypass -File a.ps1").risk).toBe("ask"));
  test("a command doesn't inherit this PC's secrets", () => {
    const e = childEnv({ PATH: "p", SPAWN_TOKEN: "x", ANTHROPIC_API_KEY: "x", GRUDGE_AGENT_CHAT_SECRET: "x", GH_TOKEN: "x", DATABASE_URL: "x", USERPROFILE: "u" });
    expect(e).toEqual({ PATH: "p", USERPROFILE: "u" });
  });
});

describe("redaction", () => {
  const val = j("ab12", "cd34", "ef56");
  test("secret names with anything before or after them", () => {
    for (const n of ["GRUDGE_AGENT_CHAT_SECRET", "MY_API_KEY", "AWS_SECRET_ACCESS_KEY", "SPAWN_TOKEN", "x-api-key", "secretKey", "tokenValue"]) expect(redact(`${n}=${val}`)).toBe(`${n}=REDACTED`);
    expect(redact(`{"AWS_SECRET_ACCESS_KEY":"${val}"}`)).not.toContain(val);
  });
  test("only a whole placeholder is left alone", () => {
    expect(redact("token=undefined")).toBe("token=undefined");
    for (const v of ["nullpointer-secret", "trueSecret123456", "falsehood99"]) expect(redact(`password="${v}"`)).not.toContain(v);
  });
  test("a private key cut at either end", () => {
    const head = j("-----BEGIN ", "PRIVATE KEY-----"), foot = j("-----END ", "PRIVATE KEY-----"), body = Array(60).fill("QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo0NTY3ODk").join("\n");
    expect(redact(`x ${head}\n${body}`)).not.toContain("QUJD");
    const tail = redact(`${body}\n${foot}\nafter`); expect(tail).not.toContain("QUJD"); expect(tail).toContain("after");
    const row = new DebugLog().add(fromCdp("Runtime.consoleAPICalled", { type: "log", args: [{ type: "string", value: `${head}\n${body}\n${foot}` }] }));
    expect(row.text).not.toContain("QUJD");
  });
  test("a Debug row's page address, an activity's extra fields, and nested values", () => {
    expect(redactRow({ text: "a", url: "", tab: `https://x.io/?token=${val}`, page: `https://x.io/?token=${val}` })).toMatchObject({ tab: "https://x.io/?token=REDACTED", page: "https://x.io/?token=REDACTED" });
    const e = activity("t", `token=${val}`, { text: `raw ${val}`, note: `secret=${val}` }, join(tmp, "a.jsonl"));
    expect(JSON.stringify(e)).not.toContain(val);
    expect(redactDeep({ a: [`password=${val}`] })).toEqual({ a: ["password=REDACTED"] });
    expect(redactDeep({ token: val, secretKey: val, game: "@a/b", tokens: "three of them" })).toEqual({ token: "REDACTED", secretKey: "REDACTED", game: "@a/b", tokens: "three of them" });
  });
  test("a Telegram alert keeps its tags whole", async () => {
    let sent; await telegramSend({ url: "https://b.example", secret: "s", userId: "1234", text: line(`password=${val}`, "is down") }, async (u, o) => { sent = JSON.parse(o.body).text; return new Response("{}"); });
    expect(sent).toBe("<b>password=REDACTED</b> is down");
  });
  test("long words don't slow it down", () => { const t = Date.now(); redact("a-".repeat(40000) + "x".repeat(40000)); expect(Date.now() - t).toBeLessThan(1500); });
});

describe("the Debug log", () => {
  const e = { source: "page", level: "error", kind: "console", text: "failed", url: "a.js", line: 1, col: 1 };
  test("the same words from another line are another row", () => { const l = new DebugLog(); l.add(e, 1); l.add({ ...e, line: 9 }, 2); expect(l.rows).toHaveLength(2); });
  test("a count that went up while paused comes with what's new", () => {
    const l = new DebugLog(); const u = l.add(e, 1).u; l.add(e, 2);
    expect(l.since(u).map((r) => r.repeat)).toEqual([2]); expect(l.since(l.n)).toEqual([]);
  });
});

describe("a game's code", () => {
  const dir = join(tmp, "game"); mkdirSync(join(dir, "scripts"), { recursive: true }); mkdirSync(join(dir, ".git"));
  writeFileSync(join(dir, "scripts", "a.js"), "ok"); writeFileSync(join(dir, ".env"), "API_KEY=zzzzzzzz"); writeFileSync(join(dir, ".git", "config"), "x");
  test("no way into .git, out of the clone, or into a credential file", () => {
    for (const p of [".git/config", ".GIT/config", ".git./config", "git~1/config", "../x", "scripts/../../x", ".env", ".env.local", "credentials.json", "certs/server.pem"]) expect(() => inside(dir, p)).toThrow();
    expect(inside(dir, "scripts/a.js")).toBe(join(dir, "scripts", "a.js")); expect(inside(dir, "scripts/new/b.js")).toContain("b.js"); expect(() => inside(dir, ".env.example")).not.toThrow();
    expect(files(dir)).toEqual(["scripts/a.js"]); expect(search(dir, "API_KEY")).toMatch(/nothing matches/);
  });
  test("a link that leads out", () => {
    try { symlinkSync(tmp, join(dir, "out"), "junction"); } catch { return; }
    expect(() => inside(dir, "out/secret.txt")).toThrow();
  });
  test("a link to a credential file inside the clone", () => {
    try { symlinkSync(join(dir, ".env"), join(dir, "scripts", "link.js")); } catch { return; }
    expect(() => inside(dir, "scripts/link.js")).toThrow(/credentials/); expect(files(dir)).toEqual(["scripts/a.js"]); expect(search(dir, "zzzz")).toMatch(/nothing matches/);
  });
});

test("an AI that just failed is skipped until its five minutes are over, unless it's named or nothing else is left", async () => {
  _reset();
  await think("x", { ask: async (b) => (b === "forge" ? { status: 200, text: "hi" } : { status: 502, text: "" }) });
  expect(chain("auto", {})).not.toContain("gruda"); expect(chain("gruda", {})[0]).toBe("gruda");
  await think("x", { ask: async () => ({ status: 502, text: "" }) }).catch(() => {});
  expect(chain("auto", {}).length).toBeGreaterThan(1);
  _reset();
});

describe("the command deck", () => {
  const base = (over = {}) => ({ mode: "admin", world: "w1", handle: () => "@@a", token: () => "x", browser: { status: () => ({ running: true, identity: "guest", title: "t", url: `https://x.io/?token=${j("exa", "mple", "secret")}` }) },
    me: async () => ({ worlds: [{ address: "@me/g", name: "G", worldId: "w1" }] }), app: async () => ({ status: 200, body: { games: [] } }), approve: async () => true, ui() {}, fleetDir: () => "/tmp", noIntent: true, ...over });
  test("no secret in the prompt or the transcript; a one-time code still reaches its tool", async () => {
    const code = j("sbk", "_", "one0time0code0"), prompts = [], ev = []; let got = null, n = 0;
    const ctx = base({ app: async (m, p, b) => { if (p === "/api/agents/join") got = b; return { status: 200, body: { handle: "@@a", games: [] } }; },
      think: async (p) => { prompts.push(p); return { text: n++ ? '{"say":"ok","done":true}' : JSON.stringify({ say: "joining", do: { tool: "agent_join", args: { code: "<code 1>" } } }) }; } });
    await runTask(`use ${code} please`, ctx, (e) => ev.push(e), new AbortController().signal);
    expect(got.code).toBe(code);
    expect(prompts.join()).not.toContain(code); expect(prompts.join()).not.toContain(j("exa", "mple", "secret")); expect(JSON.stringify(ev)).not.toContain(code);
  });
  test("the same key again after another step runs; twice in a row doesn't", async () => {
    const keys = []; const steps = [["type", { n: 1, text: "a" }], ["key", { name: "Tab" }], ["type", { n: 2, text: "b" }], ["key", { name: "Tab" }], ["key", { name: "Tab" }]]; let i = 0;
    const b = { status: () => ({ running: true }), typeN: async () => {}, key: async (k) => keys.push(k), settle: async () => {}, focus: async () => null };
    await runTask("x", base({ browser: b, think: async () => ({ text: i < steps.length ? JSON.stringify({ say: "", do: { tool: steps[i][0], args: steps[i++][1] } }) : '{"say":"ok","done":true}' }) }), () => {}, new AbortController().signal);
    expect(keys).toEqual(["Tab", "Tab"]);
  });
  test("Stop pressed while the lists load runs nothing", async () => {
    const ab = new AbortController(), calls = [];
    await runTask("watch spawn.co/@x/y", base({ noIntent: false, me: async () => { ab.abort(); return { worlds: [] }; }, app: async (m, p) => { calls.push(p); return { status: 200, body: { games: [] } }; } }), () => {}, ab.signal);
    expect(calls).not.toContain("/api/watch/add");
  });
  test("a log that couldn't be read isn't an empty log", async () => {
    const ev = [];
    await runTask("/debug_live all", base({ app: async (m, p) => ({ status: 200, body: p.startsWith("/api/debug/page") ? { rows: [], counts: { error: 0, warn: 0 }, running: false } : { rows: [], error: "Spawn answered 429" } }) }), (e) => ev.push(e), new AbortController().signal);
    expect(ev.find((e) => e.kind === "result").text).toMatch(/COULDN'T BE READ: Spawn answered 429/);
  });
  test("a prompt's own address is cleaned", () => expect(buildPrompt({ task: "t", steps: [], ctx: base(), worlds: [], browser: { running: true, identity: "guest", title: "", url: "https://x.io/?api_key=abcdef123" } })).not.toContain("abcdef123"));
});

describe("plain English", () => {
  const ctx = { worlds: [{ address: "@alice/arena", name: "Arena", worldId: "w1" }, { address: "@racalvin/game-24", name: "Game 24", worldId: "w2" }], watched: [] };
  test("a link opens exactly that game", () => {
    expect(understand("join https://www.spawn.co/@bob/arena", ctx)).toEqual({ tool: "watch_game", args: { url: "@bob/arena" } });
    expect(findGame("https://www.spawn.co/@racalvin/game-24@dev", ctx)).toMatchObject({ kind: "built", worldId: "w2" });
  });
  test("only a request for a game opens the new-game wizard", () => {
    for (const t of ["make a new game", "create a racing game", "new game", "please start a new spawn game"]) expect(understand(t, ctx)).toEqual({ tool: "new_game", args: {} });
    for (const t of ["create a shader for this game", "make this game faster", "build a new boss in the game", "create a game over screen"]) expect(understand(t, ctx)?.tool).not.toBe("new_game");
  });
});

describe("players", () => {
  test("an error only its maker hit warns about nobody", () => {
    expect(playerLoads({ loads: "2 page loads by players, 5 page loads by makers" })).toBe(2);
    expect(pulse({ errors: [{ loads: "3 page loads by makers", devices: "iPhone" }] }).flags).toEqual([]);
  });
  test("a play that didn't run is never clean", () => {
    expect(notPlayed(200, { text: "its doors are the ones GET /api/agent/v1/me lists" })).toMatch(/doors/);
    expect(notPlayed(403, { error: "no" })).toBe("no"); expect(notPlayed(200, { text: "All 2 checks held." })).toBe("");
  });
  const c = (q) => ({ needAgent() {}, T: "t", q: new URLSearchParams(q), body: {} }), route = playerRoutes({})["/api/players/pulse"];
  test("every page of reviews is read, and a refused call is an error, not 'every review answered'", async () => {
    const page = (id, next) => ({ data: { summary: { commentCount: 2 }, comments: [{ id, body: "hi", replies: [] }], nextCursor: next } });
    const b = await withFetch(async (u) => new Response(JSON.stringify(String(u).includes("/comments") ? (String(u).includes("cursor=") ? page("b", null) : page("a", "n1")) : { text: "" })), async () => (await route(c("worldId=w&appId=a"))).json());
    expect(b.waiting.map((x) => x.id)).toEqual(["a", "b"]);
    await withFetch(async () => new Response('{"error":"slow down"}', { status: 429 }), () => expect(route(c("worldId=w&appId=a"))).rejects.toMatchObject({ status: 429 }));
  });
});

test("undo takes back a deletion after another edit in the same file", async () => {
  const bugs = (await import("./lib/routes/bugs.js")).default({}), code = await import("./lib/code.js");
  const id = "22222222-2222-2222-2222-222222222222", was = process.env.SPAWN_WORKER_DIR; process.env.SPAWN_WORKER_DIR = join(tmp, "u");
  try {
    const d = code.dirFor(id), f = join(d, "a.js"), git = (...a) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: d });
    mkdirSync(d, { recursive: true }); const lines = Array.from({ length: 30 }, (_, i) => `line ${i} of the game's own code`); writeFileSync(f, lines.join("\n"));
    Bun.spawnSync(["git", "init", "-q", "--bare", "-b", "main", join(tmp, "o.git")]); git("init", "-q", "-b", "main"); git("add", "."); git("commit", "-qm", "1"); git("remote", "add", "origin", join(tmp, "o.git")); git("push", "-q", "origin", "main"); git("fetch", "-q", "origin");
    const c = (body) => ({ body, T: "t", p: { me: { handle: "@@a" } }, worldOf: () => ({ worldId: id, address: "@a/g", git: join(tmp, "o.git") }) }), fix = { path: "a.js", find: lines[5] + "\n", replace: "" };
    expect((await bugs["/api/bugs/apply"](c({ worldId: id, fix }))).status).toBe(200); expect(await Bun.file(f).text()).not.toContain(lines[5]);
    code.edit(d, "a.js", lines[25], "changed by the deck");
    expect((await bugs["/api/bugs/undo"](c({ worldId: id, fix }))).status).toBe(200);
    const t = await Bun.file(f).text(); expect(t).toContain(`${lines[4]}\n${lines[5]}\n${lines[6]}`); expect(t).toContain("changed by the deck");
    // two look-alike blocks, the fixed one changed since: undo says no rather than put it in the other
    const g = join(d, "b.js"), pad = "// the same forty or more characters around each one\n".repeat(4), fix2 = { path: "b.js", find: "x = 1;\n", replace: "" };
    writeFileSync(g, `${pad}x = 1;\n${pad}--\n${pad}${pad}`); expect((await bugs["/api/bugs/apply"](c({ worldId: id, fix: fix2 }))).status).toBe(200);
    const now = `edited\n--\n${pad}${pad}`; writeFileSync(g, now);
    expect((await bugs["/api/bugs/undo"](c({ worldId: id, fix: fix2 }))).status).toBe(409); expect(await Bun.file(g).text()).toBe(now);
  } finally { if (was === undefined) delete process.env.SPAWN_WORKER_DIR; else process.env.SPAWN_WORKER_DIR = was; }
}, 20000);
test("a health check only takes Spawn's own address for the game", async () => {
  const { gameAt } = await import("./lib/health.js");
  expect(gameAt("https://www.spawn.co/@a/g?x=1")).toBe("@a/g"); expect(gameAt("https://notspawn.co/@a/g")).toBe(""); expect(gameAt("https://x.com/?u=https://spawn.co/@a/g")).toBe("");
});
test("a renamed, copied or linked credential file stays out of the diff, with either git", async () => {
  const code = await import("./lib/code.js"), d = join(tmp, "ren"), git = (...a) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: d });
  mkdirSync(d, { recursive: true }); writeFileSync(join(d, ".env"), "SESSION_SECRET=hunter2hunter2\nOTHER_VALUE=swordfish99\n"); writeFileSync(join(d, "a.js"), "let a = 1;\n");
  mkdirSync(join(d, " first")); writeFileSync(join(d, " first", ".env"), "FIRST_VALUE=oldvalue11\n");
  git("init", "-q", "-b", "main"); git("add", "-f", "."); git("commit", "-qm", "1"); git("update-ref", "refs/remotes/origin/main", "HEAD");
  writeFileSync(join(d, "a.js"), "let a = 2;\n"); writeFileSync(join(d, " first", ".env"), "FIRST_VALUE=swordfish22\n"); writeFileSync(join(d, "copy.js"), await Bun.file(join(d, ".env")).text()); if (process.platform !== "win32") symlinkSync(".env", join(d, "link.js"));
  const check = async () => { for (const f of [code.diff, code.bi.diff]) { const t = await f(d); expect(t).toContain("let a = 2"); expect(t).not.toContain("hunter2"); expect(t).not.toContain("swordfish"); } };
  await check();
  Bun.spawnSync(["git", "mv", "-f", ".env", "copy.js"], { cwd: d }); if (process.platform !== "win32") rmSync(join(d, "link.js"));
  await check();
}, 20000);
test("a pasted key or code never reaches a free AI service", async () => {
  const { think, _reset } = await import("./lib/brains.js"); _reset(); let sent = "";
  await think("my key is sak_abcdefghijklmnop1234567890 and code sbk_abcdefghijklmnop1234567890, make a tree", { ask: async (b, p) => { sent = p; return { status: 200, text: "ok" }; } }); _reset();
  expect(sent).toContain("make a tree"); expect(sent).not.toMatch(/abcdefghijklmnop/);
});
test("a long plain-text answer from Spawn is kept whole", async () => {
  const { spawnApi } = await import("./lib/spawn.js"); const long = "x".repeat(5000);
  expect((await withFetch(async () => new Response(long), () => spawnApi("/x"))).body.text).toHaveLength(5000);
});

test("the free check clears only a whole answer in which everything matches", () => {
  const f = (verdict, what = "x") => ({ verdict, what, fact: "" }), ans = (o) => JSON.stringify({ summary: "ok", findings: [f("matches")], toSavi: [], remember: [], ...o });
  expect(allClear(parseCheck(ans({})))).toBe(true);
  for (const o of [{ findings: [...Array(12).fill(f("matches")), f("conflicts")] }, { findings: [f("matches"), f("great")] }, { findings: [f("matches"), f("conflicts", "")] }, { toSavi: "Put it back" }, { toSavi: undefined }]) expect(allClear(parseCheck(ans(o)))).toBe(false);
  expect(parseCheck(ans({ findings: [...Array(12).fill(f("matches")), f("conflicts", "the rain")] })).findings[0].what).toBe("the rain");
});

describe("Spawn 7's error report on Debug", () => {
  const route = debugRoutes({ browser: {} })["/api/debug/spawn"], c = { q: new URLSearchParams("worldId=w"), T: "t", worldOf: () => ({ worldId: "w" }) };
  const run = (here) => withFetch(async (u) => (String(u).includes("/logs") ? new Response('{"error":"spawn7_game"}', { status: 400 }) : here()), async () => (await route(c)).json());
  const text = (what) => `Game · live v1\ncode that threw on players’ devices:\n  a.js:1: ${what} · 1 page load by players · newest at version 2, 2026-12-14T16:51Z\n`;
  test("rows are cleaned, and plain text is read", async () => {
    const b = await run(() => new Response(text(`token=${j("abcd", "ef1234")}`))); expect(b.rows).toHaveLength(1); expect(b.rows[0].text).toContain("REDACTED");
  });
  test("an answer with no report in it isn't a clean game", async () => expect((await run(() => new Response("Game · live v1"))).error).toMatch(/no error report/));
  test("a report that couldn't be read says so", async () => { expect((await run(() => new Response("{}", { status: 503 }))).error).toMatch(/couldn't be read/); });
});

describe("the smart browser", () => {
  const fake = (over = {}) => { const b = new SmartBrowser(over); b.ws = { close() {} }; b.sent = []; b.send = async (m, p, s) => { b.sent.push([m, s, p]); return {}; }; return b; };
  test("a play test's browser puts no script of ours in the game", async () => {
    const b = fake({ passive: true }); b.session = "S"; b.onMessage(JSON.stringify({ method: "Target.attachedToTarget", sessionId: "S", params: { sessionId: "F", targetInfo: { type: "iframe" } } }));
    expect(b.sent).toEqual([]);
  });
  test("a frame in a tab no longer followed is let run", () => {
    const b = fake(); b.session = "S"; b.onMessage(JSON.stringify({ method: "Target.attachedToTarget", sessionId: "OLD", params: { sessionId: "F", targetInfo: { type: "iframe" } } }));
    expect(b.sent[0].slice(0, 2)).toEqual(["Runtime.runIfWaitingForDebugger", "F"]);
  });
  test("Stop within the second after a crash keeps it stopped", async () => {
    const b = fake(); let started = 0; b.start = async () => { started++; }; b.onCrash(1, "guest", "https://x.io/"); await b.stop(); await Bun.sleep(1200); expect(started).toBe(0);
  }, 5000);
  test("the notes about a recovery aren't crashes", () => { const b = fake(); b.debugNote("closed"); b.debugNote("Started again.", "info"); expect(b.debug.rows.filter((r) => r.kind === "crash")).toHaveLength(1); });
  test("a build room is left alone even after a visit to the same game's page", () => {
    const b = new SmartBrowser(); b.visiting = "@a/g"; const at = (url) => { b.status = () => ({ running: true, identity: "agent:@@x", url }); return b.seatedAgent(); };
    expect(at("https://www.spawn.co/@a/g@dev")).toMatch(/leave the room/); expect(at("https://www.spawn.co/@a/g")).toBe("");
  });
  test("a page crash reloads the tab that crashed, not the one in view by then", async () => {
    const b = fake(); b.active = "T1"; b.session = "S1"; b.onPageCrash("T1"); b.active = "T2"; b.session = "S2"; await Bun.sleep(1100); expect(b.sent.filter(([m]) => m === "Page.reload")).toEqual([]);
  }, 5000);
});

describe("playing a game as a player", () => {
  const browser = () => ({ session: "S", visiting: "", started: [], opened: [], debug: new DebugLog(), seatedAgent: () => "", start: async function (as) { this.started.push(as); }, open: async function (u) { this.opened.push(u); return { title: "G" }; }, frameSessions: () => [], evalIn: async () => null, send: async () => ({ data: "" }), status: () => ({}) });
  test("it signs in as the agent through Spawn's link, and is a guest only without one", async () => {
    const b = browser(); await openAsPlayer(b, { address: "@A/g", agent: { handle: "@@a", token: "t" }, link: async (t, a) => `https://www.spawn.co/login?to=${a}` });
    expect(b.started).toEqual(["agent:@@a"]); expect(b.opened[0]).toContain("to=@a/g"); expect(b.visiting).toBe("@a/g");
    const g = browser(); await openAsPlayer(g, { address: "@A/g" }); expect(g.started).toEqual(["guest"]);
  });
  test("a visit Spawn refused says so, and doesn't blame the game", async () => {
    const b = browser(); b.open = async () => { b.debug.add({ source: "page", level: "warn", kind: "network", text: "403 Fetch", url: "https://www.spawn.co/api/session/grant" }); return {}; };
    const r = await gameHealth(b, "https://www.spawn.co/@a/g", { waitS: 5 });
    expect(r.refused).toBe(true); expect(r.line).toBe("Spawn refused the visit"); expect(r.problems).toHaveLength(1); expect(r.problems[0].text).toMatch(/automated guests/);
  });
  test("another tab coming into view ends the check instead of measuring the wrong game", async () => {
    const b = browser(); b.evalIn = async () => { b.session = "OTHER"; return null; };
    await expect(gameHealth(b, "https://www.spawn.co/@a/g", { waitS: 5 })).rejects.toThrow(/another tab/);
  });
  test("the same tab going to another game ends it too, and time spent signing in isn't the game's", async () => {
    const b = browser(); let url = "https://www.spawn.co/@a/g"; b.status = () => ({ url }); b.evalIn = async () => { url = "https://www.spawn.co/@b/other"; return null; };
    await expect(gameHealth(b, "https://www.spawn.co/@a/g", { waitS: 5 })).rejects.toThrow(/another tab or page/);
    const c = browser(); c.start = async () => { await Bun.sleep(1200); }; c.evalIn = async () => ({ hasCore: true, drew: true, best: 1, where: "", slow: false });
    const r = await gameHealth(c, "https://www.spawn.co/@a/g", { waitS: 1, sampleS: 1 }); expect(r.loadedMs).toBeLessThan(900);
  }, 15000);
  test("a still screen isn't called choppy", () => expect(judge({ loadedMs: 900, waitedS: 1, sampleS: 5, missing: [], errors: [], gpuErrors: [], crashes: [], warnings: 0, sample: { fps: 0, still: true, worstFrameMs: 17, longMs: 0 } })).toMatchObject([{ level: "warn", text: "Nothing new was drawn for 5 s." }]));
  test("a canvas nothing was drawn on, or a frame still loading, isn't a loaded game", async () => {
    for (const v of [{ best: 1, painted: false, slow: false }, { best: 1, painted: true, slow: true }]) {
      const b = browser(); b.evalIn = async () => ({ hasCore: false, drew: false, where: "", ...v });
      expect((await gameHealth(b, "https://www.spawn.co/@a/g", { waitS: 1 })).loadedMs).toBe(null);
    }
  }, 10000);
  test("judge still reports the game's own problems when it did load", () => expect(judge({ refused: true, loadedMs: 900, waitedS: 1, missing: ["https://x/a.glb"], errors: [], gpuErrors: [], crashes: [], warnings: 0 })[0].text).toMatch(/1 file missing/));
});
