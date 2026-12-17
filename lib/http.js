// What every route shares: answers, errors with a status, ids and game addresses.

export const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

// An error the route answers with its own status (anything else answers 502)
export const fail = (status, message) => Object.assign(new Error(message), { status });

export const isId = (s) => /^[0-9a-f-]{36}$/i.test(String(s || ""));

// What Spawn said when it refused, or "Spawn answered 404 <what>"
export function said(r, what = "") {
  const b = (r && r.body) || {};
  return b.verdict || b.error || b.message || `Spawn answered ${r ? r.status : "nothing"}${what ? " " + what : ""}`;
}
export const spawnFail = (r, what) => fail(r && r.status >= 300 ? r.status : 502, said(r, what));

// A game's address, however it's written (a link, /@a/b, @a/b@dev): "@owner/slug", or "" if it isn't one
export function gameAddr(s) {
  const m = String(s || "").trim().replace(/^https?:\/\/(www\.)?spawn\.co/i, "").replace(/^\/+/, "").match(/^(@[\w.-]+\/[\w.-]+?)(@dev)?\/?$/);
  return m ? m[1] : "";
}
