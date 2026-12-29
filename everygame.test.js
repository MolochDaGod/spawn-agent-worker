// Every game: the owners' accounts, the games followed by link, what changed on Spawn, and the daily run over all of them.
import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gameChanges, lookAt, pageMark } from "./lib/everygame.js";
import { parseIndex } from "./lib/owners.js";
import { STUDIO, withStudio } from "./lib/state.js";

const g = (address, there, mark = "") => ({ name: address, address, there, mark });

test("one studio account brings in the others; anyone else's stay as they are", () => {
  expect(withStudio(["survival"]).sort()).toEqual([...STUDIO].sort());
  expect(withStudio(["kaya"])).toEqual(["kaya"]); expect(withStudio([])).toEqual([]);
});

test("a page's update time, or its version count while it isn't posted", () => {
  expect(pageMark('x{\\"dateModified\\":\\"2026-12-28T16:06:11.392077+00:00\\"}')).toBe("2026-12-28T16:06:11.392077+00:00");
  expect(pageMark('<meta name="description" content="Five crews. 7,016 versions over 2 months.">')).toBe("v7016");
  expect(pageMark("<html>")).toBe("");
});

test("new, updated, gone and back; a silent Spawn changes nothing", () => {
  let r = gameChanges({}, [g("@a/one", true, "1"), g("@a/two", true, "1")]); expect(r.events).toEqual([]); // the first look only sets marks
  r = gameChanges(r.next, [g("@a/one", true, "2"), g("@a/two", null), g("@a/new", true, "1")]);
  expect(r.events.map((e) => [e.kind, e.address])).toEqual([["updated", "@a/one"], ["new", "@a/new"]]);
  r = gameChanges(r.next, [g("@a/two", false)]); expect(r.events).toEqual([]);
  r = gameChanges(r.next, [g("@a/two", false)]); expect(r.events.map((e) => e.kind)).toEqual(["gone"]);
  r = gameChanges(r.next, [g("@a/two", false)]); expect(r.events).toEqual([]); // told once
  r = gameChanges(r.next, [g("@a/two", true, "1")]); expect(r.events.map((e) => e.kind)).toEqual(["back"]);
  r = gameChanges(r.next, [g("@a/one", true, "")]); expect(r.next["@a/one"].mark).toBe("2"); // a page without a time keeps the old one
});

test("the site index gives every listed game of a person, older ones too", () => {
  const by = parseIndex("<url><loc>https://www.spawn.co/@a/one</loc></url><url><loc>https://www.spawn.co/@a/two-2</loc></url><url><loc>https://www.spawn.co/@b/x</loc></url><url><loc>https://www.spawn.co/about</loc></url>");
  expect(by.get("a")).toEqual(["one", "two-2"]); expect(by.size).toBe(2);
});

test("a game no longer followed says nothing while it's there, and is told when it's gone", () => {
  let r = gameChanges({}, [g("@a/one", true, "1")]);
  r = gameChanges(r.next, [{ ...g("@a/one", true, "9"), unlisted: true }]); expect(r.events).toEqual([]);
  for (const n of [0, 1]) { r = gameChanges(r.next, [{ ...g("@a/one", false), unlisted: true }]); expect(r.events.length).toBe(n); }
});

test("Spawn not answering isn't a missing game", async () => {
  expect((await lookAt("@a/b", { fetchImpl: async () => { throw new Error("offline"); } })).there).toBe(null);
  expect((await lookAt("@a/b", { fetchImpl: async () => Response.json({ ok: false }, { status: 500 }) })).there).toBe(null);
  expect((await lookAt("@a/b", { fetchImpl: async () => Response.json({ result: { type: "missing" } }) })).there).toBe(false);
});

// the real Autopilot with stand-ins for Spawn, the browser and the clock's hour, in a process of its own
const HERE = process.cwd().replace(/\\/g, "/");
const script = `
  import { mock } from "bun:test"; import { writeFileSync } from "node:fs";
  const { stopAfter, marks } = JSON.parse(process.env.CASE), L = "${HERE}/lib/";
  const played = [], said = [];
  const real = { ...(await import(L + "playtest.js")) };
  mock.module(L + "playtest.js", () => ({ ...real, playing: () => null, playOnce: async ({ address }) => { played.push(address); if (played.length === stopAfter) { console.log(JSON.stringify({ played, said })); process.exit(0); } if (address === "@survival/bad") throw new Error("no page"); return { ok: true, errors: [], dir: "" }; } }));
  mock.module(L + "overview.js", () => { const d = async () => ({ games: [{ appId: "1", name: "One", address: "@racalvin/one", builders: [] }, { appId: "2", name: "Bad", address: "@survival/bad", builders: [] }, { appId: "3", name: "No link", address: null, builders: [] }] }); return { overview: d, computeOverview: d }; });
  globalThis.fetch = async (u) => { u = new URL(String(u)); if (u.pathname === "/api/resolve-adventure") { const [o, s] = u.searchParams.get("address").slice(1).split("/"); return Response.json({ result: { type: "found", appId: "app-" + s, worldId: "w", appName: s, username: o, adventureName: s } }); } return u.pathname.startsWith("/@") ? new Response('"dateModified":"' + (marks[u.pathname.slice(1)] || "2026-01-01T00:00:00.000") + '"') : Response.json({ data: { summary: {}, comments: [] } }); };
  const { state } = await import(L + "state.js"), { startAutopilot, saveAutopilot } = await import(L + "watch.js"), { readSettings } = await import(L + "vault.js");
  state.profiles.set("@@a", { token: "t", source: "x", me: { handle: "@@a", linkedTo: "racalvin", worlds: [] } });
  saveAutopilot({ playtestHour: 0 });
  const ap = startAutopilot({ version: "t", emit: (e) => said.push(e.kind + " " + (e.game || "")), broadcast() {}, busy: () => false });
  const run = async (id) => { ap.runNow(id); do await Bun.sleep(20); while (ap.status().find((j) => j.id === id).running); const r = ap.status().find((j) => j.id === id); if (r.lastError) said.push("ERROR " + r.lastError); return r.note; };
  const notes = []; for (const id of process.env.JOBS.split(",")) { if (id === "tick") { notes.push(await ap.tick("playtests")); } else notes.push(await run(id)); }
  console.log(JSON.stringify({ played, said, notes, owners: readSettings().owners })); process.exit(0);`;
const run = (dir, jobs, o = {}) => {
  const r = Bun.spawnSync([process.execPath, "-e", script], { cwd: HERE, env: { ...process.env, SPAWN_WORKER_DIR: dir, SPAWN_TOKEN: "", JOBS: jobs, CASE: JSON.stringify({ stopAfter: 0, marks: {}, ...o }) } });
  try { return JSON.parse(r.stdout.toString().trim().split("\n").pop()); } catch { throw new Error(r.stderr.toString() + r.stdout.toString()); }
};
const home = () => { const d = mkdtempSync(join(tmpdir(), "saw-every-")); writeFileSync(join(d, "settings.json"), JSON.stringify({ owners: ["racalvin", "survival"], watched: [{ address: "@delirious/project-varkath", name: "Varkath" }] })); return d; };

test("the daily run plays the owners' games and the ones followed by link, and goes on after a restart", () => {
  const d = home();
  const a = run(d, "tick", { stopAfter: 2 }); // the app dies while the second game plays
  expect(a.played).toEqual(["@racalvin/one", "@survival/bad"]);
  const b = run(d, "tick"); expect(b.played).toEqual(["@delirious/project-varkath"]); expect(b.owners).toEqual(["racalvin", "survival", "molochdadev"]);
  expect(b.said).toContain("playtests "); expect(run(d, "tick").played).toEqual([]); // once a day
}, 60000);

test("a game updated since is played again, but not twice within six hours", () => {
  const d = home(), later = { marks: { "@racalvin/one": "2026-02-02T00:00:00.000" } };
  run(d, "tick,games"); // everything played today, marks set
  const st = join(d, "watch.json"), ago = () => { const s = JSON.parse(readFileSync(st, "utf8")); s.lastPlay["@racalvin/one"] -= 7 * 3600_000; writeFileSync(st, JSON.stringify(s)); };
  const a = run(d, "games,tick", later); expect(a.said).toContain("game-updated @racalvin/one"); expect(a.played).toEqual([]);
  ago(); expect(run(d, "tick", later).played).toEqual(["@racalvin/one"]); expect(run(d, "tick", later).played).toEqual([]);
}, 60000);
