// Twitch: signing in, reading Moments off Spawn's pages, the clip plan, and what FFmpeg really sends.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseMoments, whatToRead } from "./lib/moments.js";
import * as cast from "./lib/broadcast.js";
import * as twitch from "./lib/twitch.js";
import { state } from "./lib/state.js";

const realFetch = globalThis.fetch, was = { ...state.keys };
beforeEach(() => { globalThis.fetch = realFetch; });
afterAll(() => { globalThis.fetch = realFetch; state.keys = was; });

const film = (h) => `https://spawnfile.io/dev/moment-films/${h}.mp4`;
const page = (rows) => { const t = JSON.stringify(rows), k = Math.floor(t.length / 2); return `<script>self.__next_f.push([1,${JSON.stringify(t.slice(0, k))}])</script><script>self.__next_f.push([1,${JSON.stringify(t.slice(k))}])</script>`; };
const row = (o) => ({ id: "my6vl1ko-c7cc0c47429f1b799cf525ea", name: "Pre", title: "", called: "Which {cover} \"1\"?", seconds: 12, film: { is: "ready", full: film("aa"), web: film("aa-web") }, ...o });

describe("moments", () => {
  test("are read from a page whose data is cut in the middle of one", () => {
    const l = parseMoments(page([row(), row({ id: "mxvcwwa5-07ebc6d8bcc5b74c25d7a0df", called: "", title: "T", film: { is: "making" } })]));
    expect(l).toHaveLength(1); expect(l[0]).toMatchObject({ title: 'Which {cover} "1"?', game: "Pre", seconds: 12, full: film("aa") });
  });
  test("a film anywhere but Spawn's own store is left out", () => {
    expect(parseMoments(page([row({ film: { is: "ready", full: "https://evil.example/x.mp4" } }), ]))).toHaveLength(0);
    expect(parseMoments(page([row({ film: { is: "ready", full: "file:///etc/passwd" } })]))).toHaveLength(0);
  });
  test("names and links", () => {
    expect(whatToRead("@Racalvin").path).toBe("/@racalvin"); expect(whatToRead("https://www.spawn.co/@racalvin?x=1").path).toBe("/@racalvin");
    expect(whatToRead("https://www.spawn.co/moments/my6vl1ko-c7cc0c47429f1b799cf525ea").id).toBe("my6vl1ko-c7cc0c47429f1b799cf525ea");
    for (const bad of ["", "https://evil.example/@a", "@a/../../api", "moments"]) expect(() => whatToRead(bad)).toThrow();
  });
});

describe("sign-in", () => {
  const dir = mkdtempSync(join(tmpdir(), "saw-tw-"));
  test("a refresh token is used once, and two calls at once share it", async () => {
    // the vault's folder is fixed when the app starts, so this runs in a copy of its own
    const code = `
      const { state } = await import("${process.cwd().replace(/\\/g, "/")}/lib/state.js"), tw = await import("${process.cwd().replace(/\\/g, "/")}/lib/twitch.js"), v = await import("${process.cwd().replace(/\\/g, "/")}/lib/vault.js");
      tw.setClientId("abcdefghij0123456789abcdefghij");
      let n = 0, spent = []; state.keys[tw.REFRESH] = "r0";
      globalThis.fetch = async (u, o) => { u = String(u);
        if (u.includes("/token")) { const r = o.body.get("refresh_token"); if (o.body.has("client_secret")) throw new Error("secret"); spent.push(r); await new Promise((d) => setTimeout(d, 30)); return Response.json({ access_token: "a" + ++n, refresh_token: "r" + n, expires_in: 14000 }); }
        return Response.json({ data: [{ id: "7", login: "me", display_name: "Me" }] }); };
      await Promise.all([tw.me(), tw.liveNow().catch(() => {})]);
      const kept = v.openVault().keys.map((k) => k.value);
      globalThis.fetch = async (u) => String(u).includes("/token") ? Response.json({ message: "Invalid refresh token" }, { status: 400 }) : Response.json({ message: "invalid" }, { status: 401 });
      const e = await tw.liveNow().catch((e) => e.message);
      console.log(JSON.stringify({ spent, kept, e, left: v.readVault().keys.length, raw: JSON.stringify(v.readVault()).includes('"r1"') }));`;
    const r = Bun.spawnSync([process.execPath, "-e", code], { env: { ...process.env, SPAWN_WORKER_DIR: dir } });
    const o = JSON.parse(r.stdout.toString().trim().split("\n").pop() || JSON.stringify({ err: r.stderr.toString() }));
    expect(o).toEqual({ spent: ["r0"], kept: ["r1"], e: "Twitch signed this app out. Press Connect Twitch again.", left: 0, raw: false });
    rmSync(dir, { recursive: true, force: true });
  }, 60000);
  test("a sign-out while Twitch is still answering isn't undone by the late answer", async () => {
    const dir2 = mkdtempSync(join(tmpdir(), "saw-tw2-")), L = `${process.cwd().replace(/\\/g, "/")}/lib/`;
    const code = `
      const { state } = await import("${L}state.js"), tw = await import("${L}twitch.js"), v = await import("${L}vault.js"); let gone = [];
      tw.setClientId("abcdefghij0123456789abcdefghij"); state.keys[tw.REFRESH] = "r0";
      globalThis.fetch = async (u, o) => { u = String(u); if (u.includes("/revoke")) { gone.push(o.body.get("token")); return Response.json({}); } await new Promise((d) => setTimeout(d, 60)); return Response.json({ access_token: "a1", refresh_token: "r1", expires_in: 14000 }); };
      const p = tw.me().catch((e) => e.message); await Bun.sleep(10); await tw.signOut(); const said = await p; await Bun.sleep(20);
      console.log(JSON.stringify({ said, kept: v.readVault().keys.length, mem: !!state.keys[tw.REFRESH], gone }));`;
    const r = Bun.spawnSync([process.execPath, "-e", code], { env: { ...process.env, SPAWN_WORKER_DIR: dir2 } });
    expect(JSON.parse(r.stdout.toString().trim().split("\n").pop())).toEqual({ said: "Twitch was disconnected.", kept: 0, mem: false, gone: ["a1"] });
    rmSync(dir2, { recursive: true, force: true });
  }, 60000);
  test("a client secret or other text isn't taken for a Client ID", () => { expect(() => twitch.setClientId("not an id!")).toThrow(/Client ID/); });
});

test("each clip covers its whole moment and none of the next", () => {
  const p = cast.plan([{ seconds: 12 }, { seconds: 30 }, { seconds: 6 }]);
  expect(p[0].start).toBe(cast.LEAD + cast.PAD);
  for (const [i, m] of p.entries()) {
    expect(m.clipEnd - m.clipSeconds).toBeLessThan(m.start); expect(m.clipEnd).toBeGreaterThan(m.start + m.seconds);
    if (p[i + 1]) expect(m.clipEnd).toBeLessThan(p[i + 1].start - 1);
  }
});

test("a moment longer than a clip can be is cut into parts that leave nothing out", () => {
  for (const seconds of [58, 59, 90, 119.5]) {
    const p = cast.plan([{ title: "M", seconds }]), start = cast.LEAD + cast.PAD;
    expect(p.length).toBe(seconds <= 58 ? 1 : seconds > 114 ? 3 : 2);
    expect(p[0].clipEnd - p[0].clipSeconds).toBeLessThanOrEqual(start - 1); expect(p.at(-1).clipEnd).toBeGreaterThanOrEqual(start + seconds);
    for (const [i, m] of p.entries()) { expect(m.clipSeconds).toBeLessThanOrEqual(60); expect(m.clipSeconds).toBeGreaterThanOrEqual(5); if (i) expect(m.clipEnd - m.clipSeconds).toBeLessThan(p[i - 1].clipEnd); }
  }
});

const has = Bun.which("ffmpeg") && Bun.which("ffprobe");
describe.skipIf(!has)("with FFmpeg", () => {
  const d = mkdtempSync(join(tmpdir(), "saw-ff-")), out = join(d, "out.flv"), probe = (f) => JSON.parse(Bun.spawnSync(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", f]).stdout.toString());
  afterAll(() => rmSync(d, { recursive: true, force: true }));
  test("a reel joins an upright film with sound and a wide one without", async () => {
    const a = join(d, "a.mp4"), b = join(d, "b.mp4");
    Bun.spawnSync(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc=s=720x1280:r=24:d=3", "-f", "lavfi", "-i", "sine=d=3", "-pix_fmt", "yuv420p", "-shortest", a]);
    Bun.spawnSync(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc=s=1920x1080:r=30:d=2", "-pix_fmt", "yuv420p", b]);
    globalThis.fetch = async (u) => new Response(readFileSync(String(u).includes("aa") ? a : b));
    const r = await cast.makeReel([{ title: "A", seconds: 3, full: film("aa") }, { title: "B", seconds: 2, full: film("bb") }]);
    try {
      await cast.runFfmpeg(cast.reelArgs(r.listFile, out).filter((x) => x !== "-re" && x !== "-progress" && x !== "pipe:1"));
      const p = probe(out), v = p.streams.find((s) => s.codec_type === "video"), s = p.streams.find((s) => s.codec_type === "audio");
      expect([v.codec_name, v.width, v.height, s.codec_name, s.sample_rate]).toEqual(["h264", 1280, 720, "aac", "48000"]);
      expect(Math.abs(Number(p.format.duration) - (cast.LEAD + 5 + cast.PAD * 4))).toBeLessThan(0.7);
    } finally { rmSync(r.dir, { recursive: true, force: true }); }
  }, 120000);
  const args = (o) => ["-hide_banner", "-loglevel", "warning", "-y", "-i", "pipe:0", "-f", "flv", o];
  test("only its own window feeds or ends a broadcast; one that never sends anything is ended", async () => {
    const b = cast.send({ kind: "screen", url: "x", args: args(join(d, "n.flv")), firstPieceMs: 700 });
    expect(cast.feed("another", new Uint8Array(4))).toBe(false); cast.lost("another"); expect(cast.broadcasting().ending).toBe(false);
    const r = await b.over; expect(r).toMatchObject({ ok: false, why: "No picture came from the window, so the stream was ended." }); expect(cast.broadcasting()).toBeNull();
    const c = cast.send({ kind: "screen", url: "x", args: args(join(d, "n.flv")) }); cast.lost(c.id); expect((await c.over).ok).toBe(false); expect(cast.broadcasting()).toBeNull();
  }, 30000);
  test("Stop ends the preparation at once, and a start still waiting on Twitch never goes out", async () => {
    const routes = (await import("./lib/routes/twitch.js")).default({ broadcast() {} }), call = (p, body = {}) => routes[p]({ req: { method: "POST" }, body, q: new URLSearchParams() });
    const tw = await import("./lib/twitch.js"); let sent = 0, release; const gate = new Promise((ok) => (release = ok)); state.keys[tw.REFRESH] = "r"; tw._reset();
    const { spyOn } = await import("bun:test"); const v = await import("./lib/vault.js"), k = spyOn(v, "addKey").mockImplementation((o) => ({ id: "t", ...o, value: undefined })), s = spyOn(cast, "send").mockImplementation(() => { sent++; throw new Error("sent"); });
    try {
      globalThis.fetch = async (u) => { u = String(u);
        if (u.includes("/token")) return Response.json({ access_token: "a", refresh_token: "r", expires_in: 9999 });
        if (u.includes("/streams/key")) { await gate; return Response.json({ data: [{ stream_key: "live_1_a" }] }); }
        if (u.includes("twitch.tv")) return Response.json({ data: [{ id: "7", login: "m", display_name: "M" }], ingests: [] });
        if (u.includes("spawnfile")) return new Promise(() => {}); // a film that never comes
        return new Response(page([row()])); };
      const live = call("/api/twitch/live", { test: true }).catch((e) => e.message); await Bun.sleep(300); await call("/api/twitch/stop"); release(); expect(await live).toMatch(/Stopped before it started/);
      globalThis.fetch = ((was) => async (u, o) => String(u).includes("spawnfile") ? new Promise((_, no) => o.signal.addEventListener("abort", () => no(new Error("aborted")))) : was(u, o))(globalThis.fetch);
      await call("/api/twitch/reel", { from: "@a", ids: [row().id], test: true }); await Bun.sleep(1500); await call("/api/twitch/reel/stop"); await Bun.sleep(400);
      const now = await (await routes["/api/twitch"]({ q: new URLSearchParams() })).json(); expect(now.reel.state).toBe("stopped"); expect(now.busy).toBe(false); expect(sent).toBe(0);
    } finally { k.mockRestore(); s.mockRestore(); }
  }, 30000);
  test("one broadcast at a time; the key never shows in what the app says", async () => {
    const url = "rtmp://127.0.0.1:1/app/live_123_abcDEF";
    const b = cast.send({ kind: "screen", url, args: ["-hide_banner", "-loglevel", "warning", "-f", "lavfi", "-i", "color=d=1", "-f", "flv", url] });
    expect(() => cast.send({ kind: "screen", url, args: [] })).toThrow(/already/);
    const r = await b.over; expect(r.ok).toBe(false); expect(r.why.length).toBeGreaterThan(3); expect(r.why).not.toContain("live_123"); expect(cast.broadcasting()).toBeNull();
  }, 30000);
});
