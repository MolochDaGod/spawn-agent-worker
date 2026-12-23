// The player side: who waits for an answer, the pulse's warnings, and reading reviews into themes with replies.
import { expect, test } from "bun:test";
import { clientHealth, FIRST_MINUTE, pulse, readPlayers, waiting } from "./lib/players.js";

const c = (id, body, extra = {}) => ({ id, body, author: { username: "p" + id }, createdAt: `2026-12-0${id}T10:00:00Z`, replies: [], ...extra });
const comments = [
  c("1", "Controls feel floaty on phone", { verdict: -1, playedSeconds: 40 }),
  c("2", "Love the art!", { verdict: 1, playedSeconds: 900, replies: [{ byBuilder: true, body: "thanks" }] }),
  c("3", "Got stuck at the gate, can't jump", { verdict: -1, playedSeconds: 30 }),
  c("4", "Moment from my run", { byMaker: true }),
  c("5", "black screen on my iphone", { verdict: -1, playedSeconds: 10 }),
];

test("waiting: player reviews with no builder or maker reply, oldest first", () => {
  expect(waiting(comments).map((x) => x.id)).toEqual(["1", "3", "5"]);
});

test("the pulse flags what players feel: unanswered, errors on phones, early quits, more needs-work than love", () => {
  const p = pulse({ summary: { playCount: 120, likeCount: 9 }, stats: { inNow: 2, live: "v12" }, comments,
    errors: [{ where: "chapter.js:227", what: "RangeError", loads: "6 page loads", devices: "iPhone Safari" }] });
  expect(p.numbers).toMatchObject({ plays: 120, likes: 9, reviews: 4, waiting: 3, errorLoads: 6, love: 1, hate: 3 });
  const text = p.flags.map((f) => f.text).join(" | ");
  expect(text).toMatch(/3 player reviews wait/);
  expect(text).toMatch(/6 player page loads, 1 kind on phones/);
  expect(text).toMatch(/left within a minute/);
  expect(text).toMatch(/more "needs work"/);
});

test("reading reviews keeps replies only for reviews still waiting", async () => {
  const answer = JSON.stringify({
    themes: [{ name: "Phone controls", kind: "controls", ids: ["1", "5"], say: "phones struggle", do: "add a touch joystick" }],
    replies: { "1": "Thanks! A touch joystick is coming.", "2": "should be dropped: already answered", "9": "unknown id" },
    next: ["touch joystick", "fix the gate jump", "iPhone black screen"],
  });
  const r = await readPlayers({ game: "@me/g", comments, keys: {}, ask: async () => ({ status: 200, text: answer }) });
  expect(Object.keys(r.replies)).toEqual(["1"]);
  expect(r.themes[0]).toMatchObject({ name: "Phone controls", count: 2 });
  expect(r.next).toHaveLength(3);
});

test("client health returns findings the deck can act on", async () => {
  const answer = JSON.stringify({ summary: "phones wait", findings: [{ issue: "phones wait 9 s", who: "iPhone", evidence: "p50 9 s", fix: "smaller textures", effort: "small", task: "resize textures over 2k" }] });
  const r = await clientHealth({ game: "g", devicesText: "iPhone 9 s", errors: [], keys: {}, ask: async () => ({ status: 200, text: answer }) });
  expect(r.findings[0].task).toBe("resize textures over 2k");
});

test("the first-minute play checks the player is in, and looks at 3, 15 and 45 seconds", () => {
  expect(FIRST_MINUTE.match(/await look\(/g)).toHaveLength(3);
  expect(FIRST_MINUTE).toContain("check(");
});
