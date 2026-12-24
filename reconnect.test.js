// Reconnect: Spawn's one-time code becomes a fresh key in the vault, found even inside Spawn's whole message.
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tmp = mkdtempSync(join(tmpdir(), "saw-rec-"));
process.env.SPAWN_WORKER_DIR = tmp;
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const calls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url), body = init.body ? JSON.parse(init.body) : null;
  calls.push({ u, body, auth: (init.headers || {}).Authorization || "" });
  const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json" } });
  if (u.endsWith("/api/agent/v1/token")) return body.reconnect === "sbk_goodcode123456" ? J({ ok: true, token: "sak_freshkey_abcdefgh", handle: "@@claude_racalvin" }) : J({ error: "That code expired." }, 410);
  if (u.endsWith("/api/agent/v1/me")) return J({ handle: "@@claude_racalvin", name: "Claude", worlds: [] });
  return J({}, 404);
};
afterAll(() => { globalThis.fetch = realFetch; });

const { default: vaultRoutes } = await import("./lib/routes/vault.js");
const { WORKER_DIR } = await import("./lib/vault.js"); // another test file may have set the folder first
const routes = vaultRoutes();
const call = async (text) => (await routes["/api/vault/spawn/reconnect"]({ body: { text } })).json();

test("a code inside Spawn's whole message is claimed, and the key goes to the vault, not the answer", async () => {
  const r = await call("You are @@claude_racalvin on Spawn… run spawn login --reconnect sbk_goodcode123456 — it claims at POST …");
  expect(r.results).toEqual([{ code: "sbk_good…", ok: true, handle: "@@claude_racalvin" }]);
  expect(JSON.stringify(r)).not.toContain("sak_");
  expect(calls.find((c) => c.u.endsWith("/token")).body).toEqual({ reconnect: "sbk_goodcode123456" });
  expect(calls.find((c) => c.u.endsWith("/me")).auth).toBe("Bearer sak_freshkey_abcdefgh");
  const vault = readFileSync(join(WORKER_DIR, "vault.json"), "utf8");
  expect(vault).toContain("@@claude_racalvin");
  expect(vault).not.toContain("sak_freshkey_abcdefgh"); // kept protected, not in plain text
});

test("an expired code says why; text without a code is refused", async () => {
  const r = await call("sbk_expired99999999");
  expect(r.results[0]).toMatchObject({ ok: false, error: expect.stringMatching(/expired/i) });
  const none = await routes["/api/vault/spawn/reconnect"]({ body: { text: "hello" } });
  expect(none.status).toBe(400);
});
