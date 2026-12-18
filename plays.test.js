import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
process.env.SPAWN_WORKER_DIR = mkdtempSync(join(tmpdir(), "saw-plays-"));
const { parsePlay, listPlays, savePlay, removePlay, slugOf } = await import("./lib/plays.js");
const W = crypto.randomUUID();   // a world no one has, so a run can never touch real plays

test("a play that held reads as held, with its logs and what it returned", () => {
  const p = parsePlay(`It began from your last save, with nothing of the creator's room.
All 13 checks held.
It returned {"turnDegrees":-46,"walk":{"meters":5.66}}
log: eye: a sound began: cdn/x.mp3
log (line 119 of the play): the avatar's own arms are the hands here
It played 21.5 s of the game's clock.
picture 1: C:\\tmp\\play-1.jpg`);
  expect(p).toMatchObject({ total: 13, held: 13, failed: [], ok: true, clock: 21.5, sounds: 1 });
  expect(p.returned.walk.meters).toBe(5.66);
  expect(p.logs).toEqual([{ line: 119, text: "the avatar's own arms are the hands here" }]);
  expect(p.pictures).toHaveLength(1);
});

test("failed checks and lines that threw are listed", () => {
  const p = parsePlay(`1 of 3 checks FAILED.
FAILED: player and dummy here (at 2.5 s)
It returned "listed"
Your play did not read: everything is not defined (line 2). Nothing ran.`);
  expect(p).toMatchObject({ total: 3, held: 2, ok: false, returned: "listed" });
  expect(p.failed).toEqual(["player and dummy here (at 2.5 s)"]);
  expect(p.threw).toHaveLength(1);
});

test("plays are saved per game, newest first, and removed by name", async () => {
  expect(listPlays(W)).toEqual([]);
  savePlay(W, { name: "Gun bench", text: "check('a', true)", seconds: 60 });
  await Bun.sleep(5);
  savePlay(W, { name: "Animations: look", text: "await look('x')" });
  expect(listPlays(W).map((p) => p.slug)).toEqual(["animations-look", "gun-bench"]);
  savePlay(W, { name: "Gun bench", text: "check('b', true)" });
  expect(listPlays(W).find((p) => p.slug === "gun-bench").text).toBe("check('b', true)");
  removePlay(W, "gun-bench");
  expect(listPlays(W).map((p) => p.slug)).toEqual(["animations-look"]);
});

test("a play needs a game, a name and a script", () => {
  expect(() => savePlay("../etc", { name: "x", text: "y" })).toThrow();
  expect(() => savePlay(W, { name: "  ", text: "y" })).toThrow();
  expect(() => savePlay(W, { name: "x", text: " " })).toThrow();
  expect(slugOf("../../Evil Name!")).toBe("evil-name");
});
