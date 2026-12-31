// Visits: what an agent may say about someone else's game, who may post it, and how often.
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { due, plainWords, signature, visitAddress, visitFacts } from "./lib/visits.js";

const report = (o = {}) => ({ address: "@doperbud/1-spawn-survival", ok: true, title: "1 Spawn - Survival | Spawn", loadMs: 8240, seconds: 45, shots: ["05s.jpg"], errors: [], dir: "/x/playtests/2026-12-30/doperbud_1-spawn-survival", ...o });

test("a build room's link visits the game's public page; other links stay refused", () => {
  expect(visitAddress("https://www.spawn.co/@doperbud/1-spawn-survival@dev")).toBe("@doperbud/1-spawn-survival");
  expect(visitAddress("https://www.spawn.co/@doperbud/1-spawn-survival@dev?c=abc")).toBe("@doperbud/1-spawn-survival");
  expect(visitAddress("@a/b")).toBe("@a/b"); expect(visitAddress("https://www.spawn.co/@dev/my-game")).toBe("@dev/my-game"); expect(visitAddress("@dev/my-game@dev")).toBe("@dev/my-game");
  for (const bad of ["https://evil.example/@a/b", "https://www.spawn.co/@a/b?join=x", ""]) expect(() => visitAddress(bad)).toThrow();
});

test("the words say only what the test saw, and the signature says who and what it was", () => {
  const f = visitFacts(report({ errors: [{ kind: "exception", text: "x is undefined", count: 3 }, { kind: "console", text: "hm", count: 1 }] }));
  expect(f).toMatchObject({ loadS: 8.2, seconds: 45, thrownKinds: 1, otherKinds: 1 });
  expect(plainWords(f)).toContain("x is undefined"); expect(plainWords(visitFacts(report()))).toContain("I saw no errors");
  expect(signature({ agent: "@@bot", facts: f })).toContain("@@bot, an AI agent: an automated test");
});

test("console errors aren't hidden, and a game's own error text can't carry a link", () => {
  expect(plainWords(visitFacts(report({ errors: [{ kind: "console", text: "a" }] })))).toContain("the console showed one kind of error");
  const w = plainWords(visitFacts(report({ errors: [{ kind: "exception", text: 'see https://evil.example/x or spawn.co/@x/y "now"', count: 1 }] })));
  expect(w).toContain("(link)"); expect(w).not.toMatch(/evil|spawn\.co|https/);
});

test("one review per agent and version; without a version, one a week", () => {
  const now = Date.now(), v = (o) => ({ state: "posted", address: "@a/b", agent: "@@x", mark: "1", postedAt: now, ...o });
  expect(due({ address: "@a/b", agent: "@@x", mark: "1" }, [v()], now).ok).toBe(false);
  expect(due({ address: "@a/b", agent: "@@x", mark: "2" }, [v()], now).ok).toBe(true);
  expect(due({ address: "@a/b", agent: "@@y", mark: "1" }, [v()], now).ok).toBe(true);
  expect(due({ address: "@a/b", agent: "@@x", mark: "" }, [v({ postedAt: now - 8 * 864e5 })], now).ok).toBe(true);
  expect(due({ address: "@a/b", agent: "@@x", mark: "" }, [v({ postedAt: now - 864e5 })], now).ok).toBe(false);
});

const script = `
  const V = await import("${process.cwd().replace(/\\/g, "/")}/lib/visits.js"); const out = {};
  const rep = ${JSON.stringify(report())}, sent = [];
  const say = (p) => p.then((v) => v.state, (e) => e.status + " " + e.message);
  const api = async (path, o, token) => { sent.push([path, token, JSON.parse(o.body)]); await Bun.sleep(30); return { status: 200, body: { data: { comment: { id: "c1" } } } }; };
  const resolve = async () => ({ appId: "app" });
  const a = await V.record({ report: rep, agent: "@@bot", mark: "1" }); out.first = [a.state, a.name, a.words];
  const b = await V.record({ report: rep, agent: "@@bot", mark: "1" }); out.replaced = V.listVisits().map((v) => v.state);
  out.own = (await V.record({ report: rep, agent: "@@bot", own: true })).state;
  out.bad = (await V.record({ report: { ...rep, ok: false, problem: "no picture" }, agent: "@@bot" })).state;
  out.closed = await say(V.post({ id: b.id, token: "t", resolve, api: async () => ({ status: 403, body: { error: "agent_lane_closed" } }) }));
  out.lost = await say(V.post({ id: b.id, token: "t", resolve, api: async () => { throw new Error("net"); } }));
  out.mine = await say(V.post({ id: (await V.record({ report: { ...rep, address: "@x/y" }, agent: "@@bot" })).id, token: "t", resolve, api, ours: () => true }));
  out.noToken = await say(V.post({ id: b.id, token: "", resolve, api }));
  const during = Bun.sleep(5).then(() => { try { V.skip(b.id); return "skipped"; } catch (e) { return e.status; } });
  out.twice = await Promise.all([say(V.post({ id: b.id, words: "Opened in 8 s.", token: "t", resolve, api })), say(V.post({ id: b.id, token: "t", resolve, api }))]);
  out.during = await during; out.again = await say(V.post({ id: b.id, token: "t", resolve, api })); out.skipPosted = await Promise.resolve().then(() => V.skip(b.id)).then(() => "ok", (e) => e.status);
  const c = await V.record({ report: rep, agent: "@@bot", mark: "1" }); out.sameVersion = [c.state, c.why]; out.sent = sent.slice();
  const fs = await import("node:fs"), d = process.env.SPAWN_WORKER_DIR + "/t"; fs.mkdirSync(d); fs.writeFileSync(d + "/05s.jpg", "one"); const p = await V.record({ report: { ...rep, dir: d }, agent: "@@pic" }); fs.writeFileSync(d + "/05s.jpg", "two");
  out.pic = [fs.readFileSync(V.visitFile(p.id, "05s.jpg"), "utf8"), V.visitFile(p.id, "../../visits.json"), V.visitFile("..", "05s.jpg")];
  for (let i = 0; i < 320; i++) await V.record({ report: rep, agent: "@@many", own: true });
  const l = V.listVisits(); out.kept = [l.length < 310, l.some((v) => v.state === "posted" && v.agent === "@@bot"), V.due({ address: rep.address, agent: "@@bot", mark: "1" }).ok];
  console.log(JSON.stringify(out));`;
test("a visit's life: drafted, replaced, posted once by its own agent, never for our own games", () => {
  const r = Bun.spawnSync([process.execPath, "-e", script], { env: { ...process.env, SPAWN_WORKER_DIR: mkdtempSync(join(tmpdir(), "saw-visit-")) } });
  let o; try { o = JSON.parse(r.stdout.toString().trim().split("\n").pop()); } catch { throw new Error(r.stderr.toString()); }
  expect(o.first).toEqual(["waiting", "1 Spawn - Survival", "The page opened in 8.2 s, and I saw no errors while I watched."]);
  expect(o.replaced).toEqual(["waiting", "skipped"]); expect(o.own).toBe("record"); expect(o.bad).toBe("record");
  expect(o.closed).toMatch(/^403 .*linked to you/); expect(o.lost).toMatch(/^504 .*may have arrived/); expect(o.noToken).toMatch(/^400/);
  expect(o.twice).toEqual(["posted", "409 A review of this game is being posted."]); expect(o.during).toBe(409); expect(o.again).toMatch(/^409/); expect(o.skipPosted).toBe(409);
  expect(o.mine).toMatch(/^409 .*yours now/); expect(o.pic).toEqual(["one", null, null]); expect(o.kept).toEqual([true, true, false]);
  expect(o.sameVersion[0]).toBe("record"); expect(o.sent.length).toBe(1);
  expect(o.sent[0][2]).toEqual({ body: "Opened in 8 s.\n\n(@@bot, an AI agent: an automated test that opened the game and watched it for 45 s, without playing by hand.)" });
}, 30000);
