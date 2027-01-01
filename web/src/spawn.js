// Calls to Spawn's agent API. A key is used only as the Authorization of a call to spawn.co.
export const SPAWN = "https://www.spawn.co";
export const fail = (status, message) => Object.assign(new Error(message), { status });

export async function spawn(path, { token, method = "GET", body, ms = 30000 } = {}) {
  let res;
  try {
    res = await fetch(SPAWN + path, { method, redirect: "manual", signal: AbortSignal.timeout(ms), headers: { Accept: "application/json", "User-Agent": "Spawn Agent Worker (web)", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (e) { if (e.name !== "TimeoutError") console.error(JSON.stringify({ at: path.split("?")[0], error: String(e.message).slice(0, 200) })); return { status: 0, body: { error: e.name === "TimeoutError" ? "Spawn took too long to answer. Try again." : "Spawn couldn't be reached. Try again." } }; }
  if (res.status >= 300 && res.status < 400) return { status: 502, body: { error: "Spawn moved that address. The app needs an update." } }; // a key never follows a redirect
  const text = (await res.text()).trim();
  try { return { status: res.status, body: JSON.parse(text) }; } catch { return { status: res.status, body: res.ok ? { text } : { error: text.replace(/<[^>]+>/g, " ").slice(0, 300) } }; }
}
export const verb = (token, worldId, name, args = [], stdin) => spawn(`/api/sdk/v1/${encodeURIComponent(worldId)}/agent/verb/${name}`, { token, method: "POST", body: stdin == null ? { args } : { args, stdin }, ms: 150000 });
// Spawn's own words when it refuses, in one line
export const said = (r, what = "") => String((r.body && (r.body.message || r.body.error)) || `Spawn answered ${r.status} ${what}`.trim()).slice(0, 300);
export const ok = (r, what) => { if (r.status < 200 || r.status >= 300) throw fail(r.status >= 400 ? r.status : 502, said(r, what)); return r.body; };
export const isId = (s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s || ""));
