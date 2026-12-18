import { expect, test } from "bun:test";
import { parseHere, botUsernames } from "./server.js";

const sample = `Grudge Lords  @racalvin/grudge-lords  published · live v2721 · editing v2721
  1 person in it now, in 1 room · 5 likes · 2 reviews
    @survival (2026-12-14 10:04, played v2721): “The games second installment, and community build active is live.”
    @rookie (2026-12-14 04:19, played v2684): “Man this is so peak! WWWW”
  last published 2026-12-14
numbers (through Dec 14, the last finished day)
  shelf views 509 · 5 likes
code that threw on players’ and makers’ devices since 2026-12-14T09:53Z (the newest rows; the day holds more), most page loads first:
  animpace.js:14: a motion or a clip is played on a body of another rig, and moves none of its bones · 2 page loads by players, 2 page loads by makers · windows chrome 156, windows edge 159 · newest at version 2722, 2026-12-15T03:56Z
  outcrop.js: the calls of a tick take 45 ms of the thread · 1 page load by players · windows edge 159 · newest at version 2722, 2026-12-14T16:51Z
page loads that did these since 2026-12-14T09:53Z: walked through a doorway to another game: none
as of 2026-12-15 04:03 UTC · source: game page`;

test("stats, reviews and errors", () => {
  const p = parseHere(sample);
  expect(p.stats).toEqual({ inNow: 1, rooms: 1, likes: 5, reviews: 2, live: "v2721" });
  expect(p.reviews.map((r) => r.by)).toEqual(["@survival", "@rookie"]);
  expect(p.reviews[1]).toEqual({ by: "@rookie", at: "2026-12-14 04:19", played: "v2684", text: "Man this is so peak! WWWW" });
  expect(p.errors.length).toBe(2);
  expect(p.errors[0].where).toBe("animpace.js:14");
  expect(p.errors[0].loads).toBe("2 page loads by players, 2 page loads by makers");
  expect(p.errors[0].newest).toContain("version 2722");
  expect(p.errors[1].where).toBe("outcrop.js");
  expect(p.errorsNote).toBe("");
  expect(p.numbers).toContain("shelf views 509");
  expect(p.numbers).not.toContain("code that threw");
});

test("no error report", () => {
  const p = parseHere("Game  x  published · live v1\n  0 people in it now · 0 likes · 0 reviews\nHow this game ran on devices could not be read just now. Ask again in a minute.");
  expect(p.stats.likes).toBe(0);
  expect(p.errors).toEqual([]);
  expect(p.errorsNote).toContain("could not be read");
});

import { findToken } from "./server.js";
test("finds a new agent's token wherever the answer puts it", () => {
  expect(findToken({ token: "sak_abcdefgh12345" })).toBe("sak_abcdefgh12345");
  expect(findToken({ ok: true, data: { agent: { handle: "@@x" }, sak: "sak_ZZZZ-yyyy_9999" } })).toBe("sak_ZZZZ-yyyy_9999");
  expect(findToken({ ok: false, error: "code_required" })).toBe("");
  expect(findToken({ note: "sak_ is your token prefix" })).toBe("");
});

import { parseMods } from "./server.js";
import { protect, unprotect, upsertEnv } from "./lib/vault.js";
import { pickText } from "./lib/systems.js";
import { cdnPath, extOf } from "./lib/library.js";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("reads spawn mod list", () => {
  const p = parseMods(`note: 14 commits landed
Installed mods:

  grudge-codex-7@workshop: mods/grudge-codex-7/: a workshop folder, not published: \`spawn mod publish grudge-codex-7\` makes 1.0.0
  grudge-heroes@1.0.0: mods/grudge-heroes/: update available (1.2.0: \`spawn mod install grudge-heroes@1.2.0\`), except 1 file edited here
  tidy@2.0.1: mods/tidy/: current

Your Spawn 6 mods (\`spawn mod info <name>\` lays one's files on the box to read): grudge-codex, spawn-poker-door, alecore`);
  expect(p.installed.map((m) => [m.name, m.version, m.workshop, m.update])).toEqual([["grudge-codex-7", "workshop", true, ""], ["grudge-heroes", "1.0.0", false, "1.2.0"], ["tidy", "2.0.1", false, ""]]);
  expect(p.accountMods).toEqual(["grudge-codex", "spawn-poker-door", "alecore"]);
});

test("vault values round-trip through Windows protection", () => {
  const secrets = ["sak_example_token_123", "gsk_another=value/+"];
  const blobs = protect(secrets);
  expect(blobs.length).toBe(2);
  expect(blobs.join("")).not.toContain("sak_example");
  expect(unprotect(blobs)).toEqual(secrets);
}, 30000); // two Windows PowerShell starts: over 5 s on a cold CI machine

test("upsertEnv replaces or adds one line and refuses bad input", () => {
  const f = join(mkdtempSync(join(tmpdir(), "saw-")), ".env");
  writeFileSync(f, "# keep me\nBOT_TOKEN=1:a\nOTHER=x\n");
  upsertEnv(f, "BOT_TOKEN", "2:b");
  upsertEnv(f, "SPAWN_TOKEN", "sak_x");
  expect(readFileSync(f, "utf8")).toBe("# keep me\nBOT_TOKEN=2:b\nOTHER=x\nSPAWN_TOKEN=sak_x\n");
  expect(() => upsertEnv(f, "bad name", "v")).toThrow();
  expect(() => upsertEnv(f, "OK", "two\nlines")).toThrow();
});

test("answers and CDN paths", () => {
  expect(pickText('{"text":"hi"}')).toBe("hi");
  expect(pickText('{"choices":[{"message":{"content":"yo"}}]}')).toBe("yo");
  expect(pickText("plain words")).toBe("plain words");
  expect(cdnPath("https://assets.grudge-studio.com/models/a/b.glb")).toBe("models/a/b.glb");
  expect(cdnPath("/icons/x.png")).toBe("icons/x.png");
  expect(() => cdnPath("../etc/passwd")).toThrow();
  expect(() => cdnPath("https://evil.example/x.glb")).toThrow();
  expect(extOf("models/tree.GLB?v=2")).toBe("glb");
});

test("release versions and SHA256SUMS lines", async () => {
  const { newer, parseVersion, sumFor } = await import("./lib/update.js");
  expect(parseVersion("v2.1.0")).toEqual([2, 1, 0]);
  expect(parseVersion("2.1")).toBe(null);
  expect(newer("v2.10.0", "2.9.9")).toBe(true);
  expect(newer("v2.1.0", "2.1.0")).toBe(false);
  expect(newer("v2.0.9", "2.1.0")).toBe(false);
  expect(newer("nightly", "2.1.0")).toBe(false);
  const sums = `${"a".repeat(64)}  README.md\r\n${"B".repeat(64)} *SpawnAgentWorker.exe\n`;
  expect(sumFor(sums, "SpawnAgentWorker.exe")).toBe("b".repeat(64));
  expect(sumFor(sums, "other.exe")).toBe(null);
});

test("the page never asks with the browser's own dialogs", async () => {
  const ui = await Bun.file(new URL("./ui.html", import.meta.url)).text();
  const code = ui.replace(/\/\/.*$/gm, "");
  expect(code).not.toMatch(/\b(confirm|prompt|alert)\(/);
});

test("six places in the sidebar; every page is a tab of exactly one, and every link reaches a page", async () => {
  const ui = await Bun.file(new URL("./ui.html", import.meta.url)).text();
  const block = (name) => ui.slice(ui.indexOf(`const ${name} = {`), ui.indexOf("\n};", ui.indexOf(`const ${name} = {`)));
  const pages = [...block("PAGES").matchAll(/^\s*(\w+): \[|, (\w+): \[/gm)].map((m) => m[1] || m[2]);
  const groups = Object.fromEntries([...block("GROUPS").matchAll(/(\w+): \{ title: "[^"]+", tabs: \[([^\]]+)\]/g)].map((m) => [m[1], m[2].match(/"(\w+)"/g).map((x) => x.slice(1, -1))]));
  const sections = [...ui.matchAll(/<section id="p-(\w+)"/g)].map((m) => m[1]);
  const nav = [...ui.matchAll(/<button data-p="(\w+)"/g)].map((m) => m[1]);
  expect(nav).toEqual(Object.keys(groups));
  expect(nav.length).toBe(6);
  const tabs = Object.values(groups).flat();
  expect(tabs.sort()).toEqual([...pages].sort()); // each page in one group, once
  expect([...sections].sort()).toEqual([...pages].sort());
  for (const m of ui.matchAll(/show\("(\w+)"\)/g)) expect(pages.includes(m[1]) || m[1] in groups).toBe(true);
  const { TOOLS } = await import("./lib/console.js");
  const deck = TOOLS.find((t) => t.name === "show").args.match(/"page": "([^"]+)"/)[1].split("|");
  for (const p of deck) expect(pages).toContain(p);
});

test("a person's games from their profile page", async () => {
  const { parseProfile } = await import("./lib/owners.js");
  const page = String.raw`<script>self.__next_f.push([1,"{\"ownerId\":\"x\",\"games\":[{\"appId\":\"88ee41ca-909c-4adf-a1e9-0a5af3505ce6\",\"name\":\"Grudge Lords\"},{\"appId\":\"a27d3ad2-42e3-425b-99c9-a5b78059342a\",\"name\":\"Grudge \\u0026 Co\"}],\"board\":[]}"])</script><a href="/@racalvin/grudge-lords">x</a><a href="/@racalvin/grudge-warlords?x=1">y</a><a href="/@someone/else">z</a>`;
  const { names, slugs } = parseProfile(page, "racalvin");
  expect(names.get("88ee41ca-909c-4adf-a1e9-0a5af3505ce6")).toBe("Grudge Lords");
  expect(names.size).toBe(2);
  expect(slugs.sort()).toEqual(["grudge-lords", "grudge-warlords"]);
  expect(parseProfile("<html></html>", "racalvin").names.size).toBe(0);
});

test("the update swap runs on its own, after the launcher has ended", async () => {
  const { SWAP, startSwap } = await import("./lib/update.js");
  const { psEnv } = await import("./lib/vault.js");
  const { existsSync, mkdirSync } = await import("node:fs");
  const dir = join(mkdtempSync(join(tmpdir(), "swap-test-")), "a folder with spaces");
  mkdirSync(dir);
  const ps1 = join(dir, "swap.ps1"), from = join(dir, "new.bin"), to = join(dir, "old.bin");
  writeFileSync(ps1, SWAP); writeFileSync(from, "new version"); writeFileSync(to, "old version");
  const env = { ...psEnv(), SWAP_PID: "999999", SWAP_NEW: from, SWAP_TARGET: to, SWAP_NO_START: "1" };
  expect(await startSwap(ps1, env)).toBe(true); // the launcher is gone; the swap itself keeps going
  for (let i = 0; i < 100 && !existsSync(join(dir, "swap.log")); i++) await Bun.sleep(200);
  expect(readFileSync(join(dir, "swap.log"), "utf8").trim()).toBe("copied: True");
  expect(readFileSync(to, "utf8")).toBe("new version");
}, 60000);

test("reads spawn room: builders, agents, rooms, who played", async () => {
  const { parseRoom } = await import("./lib/spawn.js");
  const r = parseRoom(`Grudge Lords: 4 members · 2 people in it now
  @racalvin  creator
  @@grokbuild  editor · agent Grok Build, linked to @racalvin, key last used 2026-12-15 18:38 UTC
  @moaz  editor
  @@spawngruda  editor · agent SpawnGruda, linked to @racalvin, key last used 2026-12-15 18:06 UTC
rooms with people: dev: 2 people: @racalvin (creator), @survival (editor)
played here, in no room now, those with an account first: @doperbud is player "172f65ecbc02a39d" (came 2026-12-15 10:09 UTC) · a guest pa_541679 is player "1541679c186e68e4" (came 2026-12-15 11:22 UTC)
invite or remove a builder: @racalvin does it in the rail's people, Invite: "Add someone by @name", then "Let build" on their row

as of 2026-12-15 18:41 UTC · source: room presence`);
  expect(r.name).toBe("Grudge Lords");
  expect([r.memberCount, r.inNow]).toEqual([4, 2]);
  expect(r.members.map((m) => [m.handle, m.role, m.agent])).toEqual([["@racalvin", "creator", false], ["@@grokbuild", "editor", true], ["@moaz", "editor", false], ["@@spawngruda", "editor", true]]);
  expect(r.members[3]).toMatchObject({ name: "SpawnGruda", linkedTo: "@racalvin", keyUsed: "2026-12-15 18:06 UTC" });
  expect(r.rooms).toEqual([{ room: "dev", count: 2, people: ["@racalvin (creator)", "@survival (editor)"] }]);
  expect(r.played).toEqual([{ who: "@doperbud", player: "172f65ecbc02a39d", came: "2026-12-15 10:09 UTC" }, { who: "a guest pa_541679", player: "1541679c186e68e4", came: "2026-12-15 11:22 UTC" }]);
  expect(r.asOf).toBe("2026-12-15 18:41 UTC");
  expect(parseRoom("New Game: 1 member · 0 people in it now\n  @racalvin  creator").rooms).toEqual([]);
});

test("the new game wizard accepts only a new invite from the agent's person", async () => {
  const { newInvites, linkedName } = await import("./lib/spawn.js");
  const old = { id: "a", inviter: "racalvin", appName: "Old" }, theirs = { id: "b", inviter: "Racalvin", appName: "New" }, other = { id: "c", inviter: "stranger", appName: "Elsewhere" };
  expect(newInvites([old, theirs, other], ["a"], "@racalvin")).toEqual({ mine: theirs, others: [other] });
  expect(newInvites([old, other], ["a"], "racalvin")).toEqual({ mine: null, others: [other] });
  expect(newInvites([theirs], [], "").mine).toBe(null);
  expect(linkedName({ username: "@Racalvin" })).toBe("racalvin");
  expect(linkedName("survival")).toBe("survival");
  expect(linkedName(null)).toBe("");
});

test("an agent's window is private, in a profile of its own; links open only over https", async () => {
  const { agentWindowArgs, findPrivateBrowser, openInBrowser } = await import("./lib/window.js");
  const edge = { exe: "msedge.exe", name: "Edge InPrivate", flag: "--inprivate" };
  const { dir, args } = agentWindowArgs(edge, "@@grokbuild", "https://www.spawn.co/x", "C:/base");
  expect(dir.replace(/\\/g, "/")).toBe("C:/base/agent-windows/grokbuild");
  expect(args[0]).toBe("--inprivate");
  expect(args).toContain(`--user-data-dir=${dir}`);
  expect(args.at(-1)).toBe("https://www.spawn.co/x");
  expect(findPrivateBrowser(() => false)).toBe(null);
  expect(findPrivateBrowser((f) => /chrome\.exe$/.test(f)).flag).toBe("--incognito");
  expect(() => openInBrowser("http://example.com")).toThrow("only https");
  expect(() => openInBrowser("file:///C:/Windows")).toThrow("only https");
  expect(() => openInBrowser("not a link")).toThrow("not a link");
});

test("the deck reads the AI's step from whatever it sends", async () => {
  const { parseReply, parseSlash } = await import("./lib/console.js");
  expect(parseReply('Sure! {"say": "Opening it", "do": {"tool": "open", "args": {"url": "spawn.co"}}} hope that helps')).toEqual({ say: "Opening it", do: { tool: "open", args: { url: "spawn.co" } }, done: false });
  expect(parseReply('```json\n{"say": "All up.", "done": true}\n```')).toEqual({ say: "All up.", do: null, done: true });
  expect(parseReply('{"say": "a } in text", "do": {"tool": "key", "name": "Enter"}}').do).toEqual({ tool: "key", args: { name: "Enter" } });
  expect(parseReply('{"tool": "systems"}').do).toEqual({ tool: "systems", args: {} });
  expect(parseReply("I can't do JSON today")).toBe(null);
  expect(parseReply('{"unrelated": 1}')).toBe(null);
  expect(parseSlash("/open spawn.co/@racalvin")).toEqual({ tool: "open", args: { url: "spawn.co/@racalvin" } });
  expect(parseSlash('/say {"text": "hi", "room": "main"}')).toEqual({ tool: "say", args: { text: "hi", room: "main" } });
  expect(parseSlash("/help")).toEqual({ help: true });
  expect(parseSlash("/nope").error).toContain("no tool");
  expect(parseSlash("hello")).toBe(null);
});

test("the deck's tools: admin tools stay with the admin, public steps ask", async () => {
  const { toolsFor, TOOLS, RISKY, buildPrompt } = await import("./lib/console.js");
  const agentTools = toolsFor("agent").map((t) => t.name);
  expect(agentTools).not.toContain("fleet_up");
  expect(agentTools).not.toContain("add_system");
  expect(toolsFor("admin").map((t) => t.name)).toContain("fleet_up");
  for (const n of ["say", "reply", "accept_invite", "answer_ask", "send_file", "fleet_up", "fleet_down", "remove_system"]) expect(TOOLS.find((t) => t.name === n).risk).toBe("ask");
  expect(TOOLS.map((t) => t.name).some((n) => /revoke|publish|like|rate|key_add|token/.test(n))).toBe(false);
  for (const w of ["Post", "Send", "Publish", "Let build", "Sign out", "Accept"]) expect(RISKY.test(w)).toBe(true);
  for (const w of ["Explore", "Search games", "Play", "Next"]) expect(RISKY.test(w)).toBe(false);
  const ctx = { mode: "agent", handle: () => "@@x", world: "w1" };
  const p = buildPrompt({ task: "check", steps: [], ctx, worlds: [{ address: "@a/b", worldId: "w1" }], browser: { running: false } });
  expect(p).toContain("@a/b (the one open in the app)");
  expect(p).not.toContain("fleet_up");
});

test("a task runs step by step, waits for Approve, and stops on a decline", async () => {
  const { runTask } = await import("./lib/console.js");
  const replies = [
    '{"say": "Checking systems", "do": {"tool": "systems", "args": {}}}',
    '{"say": "Saying hi", "do": {"tool": "say", "args": {"game": "b", "text": "hi all"}}}',
    '{"say": "You declined, so I stopped.", "done": true}',
  ];
  const events = [], prompts = [], calls = [];
  const ctx = {
    mode: "admin", world: "w1", handle: () => "@@x", browser: { status: () => ({ running: false }) },
    me: async () => ({ handle: "@@x", worlds: [{ address: "@a/b", name: "b", worldId: "w1", appId: "a1" }] }),
    app: async (m, path, body) => { calls.push([m, path, body]); return path === "/api/systems" ? { status: 200, body: [{ ok: true, name: "Spawn" }, { ok: false, name: "Hermes", why: "needs a key" }] } : { status: 200, body: {} }; },
    think: async (prompt) => { prompts.push(prompt); return { text: replies.shift() }; },
    approve: async (card) => { events.push({ kind: "asked", text: card.text }); return false; },
  };
  await runTask("say hi in b's room", ctx, (e) => events.push(e), new AbortController().signal);
  expect(events.find((e) => e.kind === "result" && e.tool === "systems").text).toContain("DOWN Hermes · needs a key");
  expect(events.find((e) => e.kind === "asked").text).toContain("“hi all”");
  expect(calls.some(([, path]) => path === "/api/chat")).toBe(false); // declined: never said
  expect(prompts[2]).toContain("The person declined this step");
  expect(events.at(-1)).toEqual({ kind: "done" });
});

test("browser keys by name", async () => {
  const { keyInfo, describe } = await import("./lib/browser.js");
  expect(keyInfo("Enter")).toMatchObject({ key: "Enter", keyCode: 13, text: "\r" });
  expect(keyInfo("esc").key).toBe("Escape");
  expect(keyInfo("w")).toMatchObject({ code: "KeyW", keyCode: 87, text: "w" });
  expect(keyInfo("KeyD").key).toBe("d");
  expect(keyInfo("F13")).toBe(null);
  expect(describe({ title: "T", url: "u", scrollY: 0, height: 10, view: 10, focus: "", els: [{ n: 1, tag: "a", type: "", label: "Explore" }], text: "hi" })).toContain('[1] a "Explore"');
});

test("bot usernames: the house name first, then free variants; a typed name alone", () => {
  const seq = [0, 0.5];
  let i = 0;
  const names = botUsernames("", () => seq[i++ % seq.length]);
  expect(names[0]).toBe("grudgebuild");
  expect(names[1]).toBe("grudgebuild_1000");
  expect(names[2]).toBe("grudgebuild_5500");
  expect(names.every((n) => /^[a-z0-9_]{1,30}$/.test(n))).toBe(true);
  expect(botUsernames("  My_Bot ")).toEqual(["my_bot"]);
});
