import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

// every file the studio writes goes to a temp folder, never the real ~/.spawn/worker
const TMP = mkdtempSync(join(tmpdir(), "saw-studio-"));
process.env.SPAWN_STUDIO_HOME = TMP;
afterAll(() => { delete process.env.SPAWN_STUDIO_HOME; rmSync(TMP, { recursive: true, force: true }); });
const S = await import("./lib/studio.js");
const W = "@racalvin/game-demo";

test("the helper's reply splits into words and cards", () => {
  const r = S.parseHelper("Sounds fun!\n<to-savi>Make the arena rain at night.</to-savi>\n<remember>Sasa wears a pink hoodie.</remember><remember>Sasa wears a pink hoodie.</remember>");
  expect(r.say).toBe("Sounds fun!");
  expect(r.cards.map((c) => [c.kind, c.text, c.state])).toEqual([["savi", "Make the arena rain at night.", "waiting"], ["remember", "Sasa wears a pink hoodie.", "waiting"]]);
  expect(S.parseHelper("Hello <to-savi>cut short")).toEqual({ say: "Hello cut short", cards: [] });
  expect(S.parseHelper("<to-savi>Only a card</to-savi>").say.length).toBeGreaterThan(0);
  expect(S.parseHelper("<to-savi>a</to-savi><to-savi>b</to-savi><to-savi>c</to-savi><remember>d</remember><remember>e</remember>").cards.length).toBeLessThanOrEqual(4);
});

test("what we agreed: you add, change and remove; a suggestion waits for your yes", () => {
  const a = S.canonOp(W, { op: "add", text: "The hero is a girl named Sasa" });
  expect([a.status, a.by]).toEqual(["approved", "you"]);
  expect(() => S.canonOp(W, { op: "add", text: "the hero is a girl named sasa" })).toThrow("already on the list");
  const s = S.canonOp(null, { op: "add", text: "Every game is family friendly", scope: "studio" });
  const p = S.canonOp(W, { op: "add", text: "The pup can dash", scope: "proposed" });
  expect([p.status, p.by]).toEqual(["proposed", "helper"]);
  // only approved facts reach the helper and the checker, studio-wide first
  expect(S.approvedFacts(W).map((f) => [f.text, f.scope])).toEqual([["Every game is family friendly", "studio"], ["The hero is a girl named Sasa", "game"]]);
  S.canonOp(W, { op: "approve", id: p.id });
  expect(S.approvedFacts(W).length).toBe(3);
  expect(S.canonOp(W, { op: "edit", id: a.id, text: "The hero is Sasa, a girl in a pink hoodie" }).text).toBe("The hero is Sasa, a girl in a pink hoodie");
  S.canonOp(W, { op: "remove", id: s.id });
  expect(S.canonFor(W).studio).toEqual([]);
  expect(() => S.canonOp("", { op: "add", text: "no game" })).toThrow("Pick a game first");
  const k = S.canonOp(W, { op: "add", text: "Kept from a card", by: "helper" });
  expect([k.status, k.by]).toEqual(["approved", "helper"]);
});

test("the conversation keeps cards, and only the named card changes", () => {
  const m = S.pushMessage(W, { role: "helper", text: "Here's a message for Savi.", cards: [S.makeCard("savi", "Add a night sky."), S.makeCard("remember", "Nights are purple.")] });
  const [savi, rem] = m.cards;
  S.updateCard(W, savi.id, (c) => { c.state = "sent"; });
  const after = S.readConv(W).messages.at(-1).cards;
  expect(after.map((c) => c.state)).toEqual(["sent", "waiting"]);
  expect(after[1].id).toBe(rem.id);
  expect(() => S.updateCard(W, "nope", () => {})).toThrow("That card is gone");
});

test("the helper's prompt carries the approved facts and Savi's chat, and asks for cards", () => {
  const t = S.helperPrompt({ name: "GrudgeBuild", game: W, facts: S.approvedFacts(W), savi: "Savi: I added rain.", history: [{ role: "you", text: "hi" }], text: "make it rain" });
  expect(t).toContain("The hero is Sasa");
  expect(t).toContain("Savi: I added rain.");
  expect(t).toContain("<to-savi>");
  expect(t.trim().endsWith("GrudgeBuild:")).toBe(true);
});

test("the free pass: a free model's answer reads as a check, and only a clean one clears", () => {
  const ok = '{"summary":"All good.","findings":[{"verdict":"matches","what":"Rain at night","fact":"It rains at night"}],"toSavi":[],"remember":[]}';
  expect(S.parseCheck(ok).findings).toEqual([{ verdict: "matches", what: "Rain at night", fact: "It rains at night" }]);
  expect(S.allClear(S.parseCheck(ok))).toBe(true);
  // fenced, with chatter around it
  expect(S.allClear(S.parseCheck("Sure!\n```json\n" + ok + "\n```\nHope that helps"))).toBe(true);
  // a conflict, an unclear, or a message for Savi sends it on to the paid checker
  expect(S.allClear(S.parseCheck(ok.replace('"matches"', '"conflicts"')))).toBe(false);
  expect(S.allClear(S.parseCheck(ok.replace('"matches"', '"unclear"')))).toBe(false);
  expect(S.allClear(S.parseCheck(ok.replace('"toSavi":[]', '"toSavi":["Put the rain back"]')))).toBe(false);
  // nothing checked is not a clean bill
  expect(S.allClear(S.parseCheck('{"summary":"Fine","findings":[],"toSavi":[],"remember":[]}'))).toBe(false);
  // not a check at all
  expect(S.parseCheck("I think it looks fine")).toBeNull();
  expect(S.parseCheck('{"findings":[]}')).toBeNull();
  expect(S.allClear(null)).toBe(false);
  // bad verdicts are dropped, not trusted
  expect(S.parseCheck(ok.replace('"matches"', '"great"')).findings).toEqual([]);
  // the free prompt asks for JSON and doesn't promise a screenshot
  const p = S.freeCheckPrompt({ game: W, facts: [{ text: "It rains at night" }], savi: "done", sent: [], logs: "" });
  expect(p).toContain('"verdict"');
  expect(p).not.toContain("The screenshot is the build room right now.");
});
