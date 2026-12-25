import { describe, expect, test } from "bun:test";
import { PLATFORM, judge } from "./lib/health.js";
import { holdIsStuck, UPDATE_STUCK } from "./lib/watch.js";
import { runTask } from "./lib/console.js";

describe("health check: Spawn's own calls aren't the game's missing files", () => {
  test("sign-in, sessions, site scripts and telemetry are Spawn's", () => {
    for (const u of ["https://www.spawn.co/api/session/grant", "https://www.spawn.co/api/phoenix/people", "https://spawn.co/db/rest/v1/x?y=1", "https://www.spawn.co/_next/static/a.js", "https://www.spawn.co/core/_/said?k=1", "https://www.spawn.co/core/_/version"]) expect(PLATFORM.test(u)).toBe(true);
  });
  test("the game's own files are", () => {
    for (const u of ["https://www.spawn.co/core/_/file/abc/657d/%75i-scenes/%69ndex.json", "https://www.spawn.co/core/_/cdn/bc7/value.x.png.ktx2", "https://cdn.grudge-studio.com/models/a.glb"]) expect(PLATFORM.test(u)).toBe(false);
  });
  test("a game seen inside its frame isn't reported as unreadable", () => {
    const m = { url: "u", waitedS: 3, loadedMs: 2800, slow: false, crossFrame: false, missing: [], errors: [], gpuErrors: [], crashes: [], warnings: 0, sampleS: 3, sample: { fps: 60, worstFrameMs: 17, longTasks: 0, longMs: 0, heapMB: 1, hidden: false } };
    expect(judge(m)).toEqual([]);
  });
});

describe("an update can't be held back for ever", () => {
  const seen = 1_000_000;
  test("a running task holds it for up to an hour", () => {
    expect(holdIsStuck(true, seen, seen + UPDATE_STUCK - 1)).toBe(false);
    expect(holdIsStuck(true, seen, seen + UPDATE_STUCK)).toBe(true);
    expect(holdIsStuck(false, seen, seen + 10 * UPDATE_STUCK)).toBe(false);
  });
});

test("the logs tool falls back to the error report on a Spawn 7 game", async () => {
  const calls = [], ev = [];
  const ctx = { mode: "admin", world: "w1", handle: () => "@@grokbuild", token: () => "x", browser: { status: () => ({ running: false }) },
    me: async () => ({ handle: "@@grokbuild", worlds: [{ address: "@delirious/project-varkath", name: "Project Varkath", worldId: "w1" }] }),
    app: async (m, p) => { calls.push(p);
      if (p.startsWith("/api/code/logs")) return { status: 400, body: { error: "spawn7_game" } };
      if (p.startsWith("/api/here")) return { status: 200, body: { parsed: { errors: [{ where: "mind.js", what: "the tick takes 39 ms", loads: "1 page load", newest: "version 3103" }] } } };
      if (p === "/api/watch") return { status: 200, body: { games: [] } };
      return { status: 404, body: {} }; },
    think: async () => { throw new Error("no AI for a slash command"); }, approve: async () => true, ui: () => {}, fleetDir: () => "/tmp" };
  await runTask("/logs @delirious/project-varkath", ctx, (e) => ev.push(e), new AbortController().signal);
  const out = ev.find((e) => e.kind === "result").text;
  expect(out).toMatch(/Spawn 7 game/); expect(out).toMatch(/mind\.js: the tick takes 39 ms/);
});

describe("v2.13.4 corrections", () => {
  test("a game's code keeps name = value lines, real keys still hide", async () => {
    const { redact } = await import("./lib/redact.js");
    const j = (...p) => p.join("");
    const line = 'const token = "abc123def456", api_key = "zzzz9999"';
    expect(redact(line, { named: false })).toBe(line);
    expect(redact(line)).not.toContain("abc123def456");
    expect(redact(`k = "${j("sak_", "abcdefghijkl")}"`, { named: false })).not.toContain("abcdefghijkl");
  });
  test("a seated agent isn't pulled out of its room by a check or a guest play", async () => {
    const { SmartBrowser } = await import("./lib/browser.js");
    const b = new SmartBrowser({ onState() {}, onFrame() {} });
    b.status = () => ({ running: true, identity: "agent:@@grokbuild", url: "https://www.spawn.co/@delirious/project-varkath@dev" });
    expect(b.seatedAgent()).toMatch(/@@grokbuild in @delirious\/project-varkath@dev/);
    b.status = () => ({ running: true, identity: "guest", url: "https://www.spawn.co/@delirious/project-varkath" });
    expect(b.seatedAgent()).toBe("");
    b.status = () => ({ running: true, identity: "agent:@@grokbuild", url: "https://www.spawn.co/" });
    expect(b.seatedAgent()).toBe("");
    const { gameHealth } = await import("./lib/health.js");
    b.status = () => ({ running: true, identity: "agent:@@grokbuild", url: "https://www.spawn.co/@racalvin/grudge-lords@dev" });
    await expect(gameHealth(b, "https://www.spawn.co/@x/y")).rejects.toThrow(/pull the agent out/);
  });
});
