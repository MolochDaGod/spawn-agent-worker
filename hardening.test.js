import { describe, expect, test } from "bun:test";
import { classify } from "./lib/terminal.js";
import { redact, redactRow } from "./lib/redact.js";
import { judge, healthText } from "./lib/health.js";
import { gpuFlags } from "./lib/gpu.js";
import { understand } from "./lib/intent.js";
import { DebugLog } from "./lib/debuglog.js";

describe("the terminal never runs a hidden change or prints a secret on its own", () => {
  const want = {
    read: ["git status", "git log --oneline -5", "gci scripts | select-string having", "git status && git diff", "git branch", "git remote -v", "get-process", "gh auth status"],
    ask: ["echo hi > a.txt", "type a.txt >> b.txt", "git branch -D main", "gci | where-object { rm $_ }", "echo $(Remove-Item x)", "dir & del x", "git diff --output=x", "git remote add x y", "echo `rm x`", "npm install", "get-content a.txt -OutVariable x", "git status\nrm -r x"],
    never: ["gh auth token", "type .env", "get-content C:\\Users\\me\\.grudge-secrets\\keys.txt", "powershell -enc ZQBjAGgAbwA=", "cat ~/.ssh/id_rsa", "git credential fill", "type .npmrc", "cmdkey /list"],
  };
  for (const [risk, cmds] of Object.entries(want)) for (const c of cmds) test(`${risk}: ${JSON.stringify(c)}`, () => expect(classify(c).risk).toBe(risk));
});

// Every token-shaped value below is made up AND assembled at runtime: no secret-looking string sits in the source, so secret
// scanners (GitGuardian) have nothing to flag. j() joins the pieces.
const j = (...p) => p.join("");
const FAKE = {
  sak: j("sak", "_", "abcdefghijklmnop"), sbk: j("sbk", "_", "demo0demo0demo0d"), gh: j("gh", "p_", "abcdefghijklmnopqrstuvwxyz0123"),
  bearer: j("Bea", "rer ", "abcdefghijklm", "nopqrstuvwxyz"), jwt: [j("ey", "JhbGciOiJIUzI1NiJ9"), j("ey", "JzdWIiOiIxMjM0NTY3ODkwIn0"), "abcdefghijkl"].join("."),
  tg: j("123456789", ":AA", "abcdefghijklmnopqrstuvwxyz0123456789"),
};
describe("secrets are redacted everywhere text leaves", () => {
  test("keys, codes, tokens and named values", () => {
    const s = redact(`${FAKE.sak} ${FAKE.sbk} ${FAKE.gh} Authorization: ${FAKE.bearer} https://x.io/a?token=supersecret123&page=2 api_key="abc123456789" ${FAKE.jwt} ${FAKE.tg}`);
    for (const leaked of ["abcdefghijklmnop", "demo0demo0demo0d", j("gh", "p_abcdef"), "supersecret123", "abc123456789", j("ey", "JzdWIi"), j("AA", "abcdefghij")]) expect(s).not.toContain(leaked);
    expect(s).toContain("page=2");
  });
  test("ordinary text stays as it is", () => {
    for (const t of ["TypeError: Cannot read properties of null (reading 'having')", "key: ArrowUp pressed", "404 Not Found /textures/rock.ktx2", "token count: 5"]) expect(redact(t)).toBe(t);
  });
  test("a Debug row never keeps a token, in its text or its address", () => {
    const log = new DebugLog();
    const row = log.add({ source: "page", level: "error", kind: "network", text: `401 with ${FAKE.bearer}`, url: j("https://api.x.io/v1?access", "_token=", "zzzzzzzzzzzz") });
    expect(row.text).not.toContain("abcdefghijklmnop"); expect(row.url).not.toContain("zzzzzzzzzzzz");
    expect(redactRow(null)).toBe(null);
  });
});

describe("GPU safe mode", () => {
  test("safe mode turns the GPU off but keeps a hidden page running", () => {
    const f = gpuFlags("win32", {}, true);
    expect(f).toContain("--disable-gpu"); expect(f).not.toContain("--enable-unsafe-webgpu"); expect(f).toContain("--disable-renderer-backgrounding");
    expect(gpuFlags("win32", {}, false)).toContain("--enable-unsafe-webgpu");
  });
  test("plain words turn it back on", () => {
    expect(understand("use the gpu again", {})).toEqual({ tool: "gpu_on", args: {} });
    expect(understand("turn the graphics card back on", {})).toEqual({ tool: "gpu_on", args: {} });
  });
});

describe("the game health check", () => {
  const base = { url: "https://www.spawn.co/@a/b", waitedS: 60, loadedMs: 4000, slow: false, crossFrame: false, missing: [], errors: [], gpuErrors: [], crashes: [], warnings: 0, sampleS: 5, sample: { fps: 60, worstFrameMs: 20, longTasks: 0, longMs: 0, heapMB: 200, hidden: false } };
  test("a healthy game has no problems", () => expect(judge(base)).toEqual([]));
  test("each problem names its fix", () => {
    const p = judge({ ...base, loadedMs: null, slow: true, missing: ["https://www.spawn.co/a.glb"], gpuErrors: ["[webgpu] GPUValidationError: Buffer usages must not be 0."], errors: ["RangeError at chapter.js:227"], crashes: ["The page crashed"], sample: null });
    const text = p.map((x) => x.text).join(" | ");
    expect(text).toMatch(/never drew.*taking longer than usual/); expect(text).toMatch(/1 file missing/); expect(text).toMatch(/WebGPU error: GPUValidationError/); expect(text).toMatch(/RangeError/); expect(text).toMatch(/crashed once/);
    expect(p.every((x) => x.fix)).toBe(true);
  });
  test("slow, choppy, stalling and heavy are told apart", () => {
    const t = judge({ ...base, loadedMs: 24000, sample: { fps: 14, worstFrameMs: 250, longTasks: 9, longMs: 1600, heapMB: 1500, hidden: false } }).map((x) => x.level + ":" + x.text.split(":")[0]);
    expect(t).toEqual(["bad:Very slow to start", "bad:Choppy", "warn:Stalls", "warn:Heavy on memory"]);
  });
  test("the text report reads plainly", () => {
    const r = { ...base, line: "drew in 4.0 s · ~60 fps", problems: judge({ ...base, missing: ["https://www.spawn.co/x.png"] }) };
    expect(healthText(r)).toMatch(/^@a\/b: drew in 4.0 s/); expect(healthText(r)).toMatch(/fix: /);
  });
  test("plain words ask for it", () => {
    const ctx = { worlds: [{ address: "@racalvin/grudge-lords", name: "Grudge Lords", worldId: "w1" }], watched: [{ address: "@delirious/project-varkath", name: "Project Varkath" }] };
    expect(understand("health check varkath", ctx)).toEqual({ tool: "game_health", args: { game: "@delirious/project-varkath" } });
    expect(understand("is grudge lords ok?", ctx)).toEqual({ tool: "game_health", args: { game: "@racalvin/grudge-lords" } });
    expect(understand("check the gpu", ctx).tool).toBe("gpu_check");
    expect(understand("check spawn.co/@x/y", ctx)).toEqual({ tool: "game_health", args: { game: "@x/y" } });
  });
});
