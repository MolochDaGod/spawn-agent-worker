import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { roster } from "./lib/roster.js";
import { keyFiles } from "./lib/state.js";

const room = (members) => ({ status: 200, body: { text: `Game: ${members.length} members · 0 people in it now\n${members.map(([h, n, who]) => `  ${h}  editor${n ? ` · agent ${n}, linked to @${who}, key last used 2 days ago` : ""}`).join("\n")}` } });
const kept = { handle: "@@grokbuild", name: "GrudgeBuild", linkedTo: { username: "racalvin" }, token: "t1", worlds: [{ worldId: "w1", name: "Lords" }, { worldId: "w2", name: "Rush" }, { worldId: "w3", name: "Down" }] };

test("finds the person's other agents through their games, and keeps other people's apart", async () => {
  const rooms = { w1: room([["@@grokbuild", "GrudgeBuild", "racalvin"], ["@@claude_racalvin", "Claude", "racalvin"], ["@racalvin", "", ""]]), w2: room([["@@claude_racalvin", "Claude", "racalvin"], ["@@ale_grudge", "ALE", "Survival"], ["@@friend_bot", "Bot", "friend"]]) };
  const r = await roster([kept], async (_t, w) => { if (!rooms[w]) throw new Error("no answer"); return rooms[w]; }, ["racalvin", "survival"]);
  expect(r.agents.map((a) => [a.handle, a.here, a.mine, a.games])).toEqual([
    ["@@grokbuild", true, true, ["Lords", "Rush", "Down"]],
    ["@@claude_racalvin", false, true, ["Lords", "Rush"]],
    ["@@ale_grudge", false, true, ["Rush"]],
    ["@@friend_bot", false, false, ["Rush"]],
  ]);
  expect([r.read, r.unread]).toEqual([3, 1]);
  expect(JSON.stringify(r)).not.toContain("t1"); // no key reaches the page
});

test("no agents is an empty list, not an error", async () => { expect(await roster([], async () => room([]))).toEqual({ agents: [], read: 0, unread: 0 }); });

test("reads the keys Spawn's own tools keep, and nothing else in the folder", () => {
  const dir = mkdtempSync(join(tmpdir(), "spawn-"));
  writeFileSync(join(dir, "token"), "sak_aaaaaaaaaaaa\n"); writeFileSync(join(dir, "token-claude"), "sak_bbbbbbbbbbbb"); writeFileSync(join(dir, "SPAWN_TOKEN"), "sak_aaaaaaaaaaaa");
  writeFileSync(join(dir, "token-empty"), "not a key"); writeFileSync(join(dir, "askpass.cmd"), "sak_cccccccccccc");
  expect(keyFiles(dir).sort()).toEqual(["sak_aaaaaaaaaaaa", "sak_bbbbbbbbbbbb"]);
  expect(keyFiles(join(dir, "missing"))).toEqual([]);
});
