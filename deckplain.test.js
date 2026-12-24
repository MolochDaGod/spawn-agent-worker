import { expect, test } from "bun:test";
import { runTask } from "./lib/console.js";

function fakeCtx(calls, ui) {
  const worlds = [{ address: "@racalvin/grudge-lords", name: "Grudge Lords", worldId: "w1" }];
  return { mode: "admin", world: "w1", stepMode: false, browser: { status: () => ({ running: false }) },
    handle: () => "@@grokbuild", token: () => "x", me: async () => ({ handle: "@@grokbuild", worlds, linkedTo: { username: "racalvin" } }),
    app: async (m, path, body) => { calls.push([m, path, body]);
      if (path === "/api/watch") return { status: 200, body: { games: [] } };
      if (path === "/api/watch/add") return { status: 200, body: { address: "@delirious/project-varkath" } };
      if (path === "/api/watch/play") return { status: 200, body: { title: "Project Varkath | Spawn" } };
      if (path === "/api/browser/join") return { status: 200, body: { title: "Grudge Lords", identity: "agent:@@grokbuild" } };
      return { status: 404, body: { error: "no" } }; },
    think: async () => { throw new Error("the AI must not be asked for a plain request"); },
    approve: async () => true, ui: (x) => ui.push(x), fleetDir: () => "/tmp" };
}
const run = async (text) => { const calls = [], ui = [], ev = []; await runTask(text, fakeCtx(calls, ui), (e) => ev.push(e), new AbortController().signal); return { calls, ui, ev }; };

test("'join grudge lords' joins without the AI", async () => {
  const r = await run("join grudge lords");
  expect(r.calls.some(([, p, b]) => p === "/api/browser/join" && b.worldId === "w1" && b.room === "dev")).toBe(true);
  expect(r.ev.at(-1).kind).toBe("done");
});
test("'watch' a link adds it, plays it as a guest and shows Debug", async () => {
  const r = await run("watch https://www.spawn.co/@delirious/project-varkath@dev");
  expect(r.calls.map((c) => c[1])).toEqual(expect.arrayContaining(["/api/watch/add", "/api/watch/play"]));
  expect(r.ui).toEqual(expect.arrayContaining([{ watch: true }, { show: "debug" }]));
});
test("'make a new game' opens the wizard", async () => {
  const r = await run("make a new game");
  expect(r.ui).toContainEqual({ open: "newgame" });
  expect(r.ev.some((e) => e.kind === "say" && /invite @@grokbuild/.test(e.text))).toBe(true);
});
