// Twitch for the person's own channel: sign in with a code (no password and no client secret in this app), then the
// stream key, the title, past broadcasts, and clips cut from them. Twitch has no way for an app to upload a video file,
// so a Spawn Moment gets there by being streamed and then clipped (lib/broadcast.js, lib/routes/twitch.js).
//   https://dev.twitch.tv/docs/authentication/getting-tokens-oauth/#device-code-grant-flow
import { addKey, readSettings, readVault, removeKey, writeSettings } from "./vault.js";
import { state } from "./state.js";
import { fail } from "./http.js";

const ID = "https://id.twitch.tv/oauth2", HELIX = "https://api.twitch.tv/helix";
export const REFRESH = "TWITCH_REFRESH_TOKEN"; // its name in the vault
export const SCOPES = ["channel:read:stream_key", "channel:manage:broadcast", "channel:manage:clips"];
// Grudge Studio's own Twitch app goes here once it is registered; until then each person puts theirs in. Not a secret.
const OUR_CLIENT_ID = "";
export const clientId = () => (readSettings().twitch || {}).clientId || process.env.TWITCH_CLIENT_ID || OUR_CLIENT_ID;

let access = "", until = 0, who = null, login = null, refreshing = null, era = 0; // era: goes up at every sign-out
export const _reset = () => { era++; access = ""; until = 0; who = null; refreshing = null; if (login) login.off = true; login = null; };

const form = async (path, fields) => {
  const r = await fetch(`${ID}/${path}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields), signal: AbortSignal.timeout(20000) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const said = (r) => String((r.body && (r.body.message || r.body.error)) || `Twitch answered ${r.status}`);

export function setClientId(id) {
  id = String(id || "").trim();
  if (id && !/^[a-z0-9]{20,40}$/.test(id)) throw fail(400, "That isn't a Twitch Client ID: it is about 30 lowercase letters and digits. (Don't paste the client secret; this app never needs it.)");
  if (id !== clientId()) forget(); // a sign-in belongs to the app it was made with
  const s = readSettings(); writeSettings({ ...s, twitch: { ...(s.twitch || {}), clientId: id } });
}

function keep(b) {
  if (!b.access_token || !b.refresh_token) throw fail(502, "Twitch answered without a sign-in. Try again.");
  // a refresh token works once: the new one is kept before anything else can fail
  const e = addKey({ name: "Twitch sign-in", envName: REFRESH, service: "twitch", value: b.refresh_token });
  state.keys[REFRESH] = b.refresh_token; state.keyRows = state.keyRows.filter((k) => k.envName !== REFRESH).concat(e);
  access = b.access_token; until = Date.now() + (Number(b.expires_in) || 3600) * 1000 - 60_000;
}
function forget() {
  for (const k of readVault().keys.filter((k) => k.envName === REFRESH)) removeKey(k.id);
  delete state.keys[REFRESH]; state.keyRows = state.keyRows.filter((k) => k.envName !== REFRESH);
  _reset();
}

// Shows a code to type at twitch.tv/activate, and waits for the person's OK there.
export async function startLogin() {
  const client_id = clientId();
  if (!client_id) throw fail(400, "Add your Twitch Client ID first.");
  if (login) login.off = true;
  const r = await form("device", { client_id, scopes: SCOPES.join(" ") });
  if (r.status !== 200 || !r.body.device_code) throw fail(502, /client/i.test(said(r)) ? `Twitch doesn't accept that Client ID (${said(r)}). The app's client type must be Public.` : said(r));
  const me = (login = { code: r.body.user_code, url: r.body.verification_uri, until: Date.now() + (r.body.expires_in || 1800) * 1000, error: "", off: false });
  (async () => {
    let gap = Math.max(1, r.body.interval || 5) * 1000;
    while (!me.off && Date.now() < me.until) {
      await new Promise((d) => setTimeout(d, gap));
      if (me.off) return;
      const t = await form("token", { client_id, scopes: SCOPES.join(" "), device_code: r.body.device_code, grant_type: "urn:ietf:params:oauth:grant-type:device_code" }).catch(() => null);
      if (!t || me.off) continue;
      if (t.status === 200) { try { keep(t.body); who = null; login = null; } catch (e) { me.error = e.message; } return; }
      if (/slow_down/i.test(said(t))) gap += 5000;
      else if (!/authorization_pending/i.test(said(t))) { me.error = said(t); return; }
    }
    if (!me.off) me.error = "The code ran out. Press Connect Twitch again.";
  })();
  return { code: me.code, url: me.url };
}

async function token() {
  if (access && Date.now() < until) return access;
  if (!state.keys[REFRESH]) throw fail(401, "Connect Twitch first.");
  // one refresh at a time: a second one would spend a token that is already used
  refreshing ||= (async () => {
    const mine = era, client_id = clientId();
    const r = await form("token", { client_id, grant_type: "refresh_token", refresh_token: state.keys[REFRESH] });
    if (mine !== era) { // signed out (or another app picked) meanwhile: the late answer is not kept
      if (r.body.access_token) form("revoke", { client_id, token: r.body.access_token }).catch(() => {});
      throw fail(401, "Twitch was disconnected.");
    }
    if (r.status === 400 || r.status === 401) { forget(); throw fail(401, "Twitch signed this app out. Press Connect Twitch again."); }
    if (r.status !== 200) throw fail(502, said(r));
    keep(r.body);
    return access;
  })();
  const p = refreshing;
  try { return await p; } finally { if (refreshing === p) refreshing = null; }
}

export async function helix(method, path, query = {}, body) {
  const go = async () => {
    const r = await fetch(`${HELIX}/${path}?${new URLSearchParams(query)}`, { method, headers: { Authorization: `Bearer ${await token()}`, "Client-Id": clientId(), ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20000) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  let r = await go();
  if (r.status === 401 && !/scope/i.test(said(r))) { access = ""; r = await go(); }
  if (r.status >= 300) throw fail(r.status, said(r));
  return r.body;
}

export async function me() {
  if (who) return who;
  const u = (await helix("GET", "users")).data?.[0];
  if (!u) throw fail(502, "Twitch didn't say whose channel this is.");
  return (who = { id: u.id, login: u.login, name: u.display_name, type: u.broadcaster_type || "" });
}
export async function status() {
  const base = { clientId: clientId(), signedIn: !!state.keys[REFRESH], login: login && { code: login.code, url: login.url, error: login.error } };
  if (!base.signedIn) return base;
  try {
    const u = await me(), ch = (await helix("GET", "channels", { broadcaster_id: u.id })).data?.[0] || {};
    return { ...base, me: u, title: ch.title || "", game: ch.game_name || "" };
  } catch (e) { return { ...base, signedIn: !!state.keys[REFRESH], error: e.message }; }
}
export async function signOut() {
  const t = access, client_id = clientId();
  if (t) await form("revoke", { client_id, token: t }).catch(() => {});
  forget();
}

export async function setTitle(title) {
  title = String(title || "").trim().slice(0, 140);
  if (title) await helix("PATCH", "channels", { broadcaster_id: (await me()).id }, { title });
}
// where to send the video. The key never leaves the server, and test sends are never shown to viewers.
export async function ingestUrl(test) {
  const key = (await helix("GET", "streams/key", { broadcaster_id: (await me()).id })).data?.[0]?.stream_key;
  if (!key) throw fail(502, "Twitch gave no stream key for this channel.");
  let to = "rtmps://ingest.global-contribute.live-video.net/app/{stream_key}";
  try {
    const l = (await (await fetch("https://ingest.twitch.tv/ingests", { signal: AbortSignal.timeout(8000) })).json()).ingests || [];
    const best = l.filter((x) => /^rtmps:\/\/[\w.-]+\.live-video\.net[:/]/.test(x.url_template_secure || "")).sort((a, b) => a.priority - b.priority)[0];
    if (best) to = best.url_template_secure;
  } catch {}
  return to.replace("{stream_key}", key) + (test ? "?bandwidthtest=true" : "");
}
export const liveNow = async () => (await helix("GET", "streams", { user_id: (await me()).id })).data?.[0] || null;
export const pastBroadcast = async (streamId) => ((await helix("GET", "videos", { user_id: (await me()).id, type: "archive", first: "5" })).data || []).find((v) => String(v.stream_id) === String(streamId)) || null;
// end: where the clip ends in the broadcast, in seconds (Twitch counts a clip back from its end)
export async function clipFrom(vodId, { title, end, seconds }) {
  const id = (await me()).id, duration = Math.min(60, Math.max(5, seconds));
  const c = (await helix("POST", "videos/clips", { editor_id: id, broadcaster_id: id, vod_id: vodId, vod_offset: String(Math.ceil(Math.max(end, duration))), duration: duration.toFixed(1), title: String(title).slice(0, 100) })).data?.[0];
  if (!c) throw fail(502, "Twitch made no clip.");
  return { id: c.id, url: `https://clips.twitch.tv/${encodeURIComponent(c.id)}`, edit: /^https:\/\/([\w-]+\.)?twitch\.tv\//.test(c.edit_url || "") ? c.edit_url : "" };
}
