// Signing the session cookie and sealing agent keys, with one random key the Directory makes for itself on first use.
const enc = new TextEncoder(), dec = new TextDecoder();
export const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
export const randomId = (n = 24) => b64(crypto.getRandomValues(new Uint8Array(n)));

const derive = async (master, what, algorithm, uses) => crypto.subtle.deriveKey(
  { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode(what) },
  await crypto.subtle.importKey("raw", unb64(master), "HKDF", false, ["deriveKey"]), algorithm, false, uses);

export async function signSession(master, { acct, epoch, days = 90 }) {
  const body = b64(enc.encode(JSON.stringify({ a: acct, v: epoch, e: Date.now() + days * 864e5 })));
  const key = await derive(master, "session", { name: "HMAC", hash: "SHA-256", length: 256 }, ["sign"]);
  return `${body}.${b64(await crypto.subtle.sign("HMAC", key, enc.encode(body)))}`;
}
export async function readSession(master, cookie) {
  const [body, mac] = String(cookie || "").split(".");
  if (!body || !mac) return null;
  try {
    const key = await derive(master, "session", { name: "HMAC", hash: "SHA-256", length: 256 }, ["verify"]);
    if (!(await crypto.subtle.verify("HMAC", key, unb64(mac), enc.encode(body)))) return null;
    const s = JSON.parse(dec.decode(unb64(body)));
    return s.e > Date.now() && typeof s.a === "string" ? { acct: s.a, epoch: s.v } : null;
  } catch { return null; }
}
// sealed to the account it belongs to: a copy moved to another account doesn't open
export async function seal(master, acct, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), key = await derive(master, "agent keys", { name: "AES-GCM", length: 256 }, ["encrypt"]);
  return `${b64(iv)}.${b64(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(acct) }, key, enc.encode(text)))}`;
}
export async function unseal(master, acct, sealed) {
  const [iv, data] = String(sealed).split("."), key = await derive(master, "agent keys", { name: "AES-GCM", length: 256 }, ["decrypt"]);
  return dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv), additionalData: enc.encode(acct) }, key, unb64(data)));
}
