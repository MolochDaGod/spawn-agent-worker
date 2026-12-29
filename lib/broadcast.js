// Sending video to Twitch with FFmpeg, one broadcast at a time: either the screen or tab the person picked (the window
// records it and sends it here in pieces), or a reel of Spawn Moments played one after another.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fail } from "./http.js";
import { redact } from "./redact.js";

export const QUALITY = { "720p30": [1280, 720, 30, 3000], "720p60": [1280, 720, 60, 4500], "1080p60": [1920, 1080, 60, 6000] };
export const PAD = 2;    // seconds a moment's first and last picture is held, so a clip never cuts into its neighbour
export const LEAD = 15;  // seconds of plain picture before the first moment, while Twitch notices the stream
const BACKLOG = 48 * 1024 * 1024;
const CLIP_MAX = 60; // Twitch's longest clip

let now = null; // the broadcast under way
export const broadcasting = () => now && { kind: now.kind, test: now.test, since: now.since, seconds: now.seconds, line: now.line, ending: now.ending };
export const stop = () => { if (!now) return; now.ending = true; const c = now.child; if (now.kind === "screen") { try { c.stdin.end(); } catch {} } else { try { c.stdin.write("q"); } catch {} } const t = setTimeout(() => { try { c.kill(); } catch {} }, 8000); t.unref?.(); };
export const kill = () => { try { now && now.child.kill(); } catch {} };

// the picture fitted into the frame (black bars, never stretched), a key picture every 2 s as Twitch asks
const fit = (w, h, fps) => `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps},format=yuv420p`;
const encode = (fps, kbps) => ["-c:v", "libx264", "-preset", "veryfast", "-profile:v", "high", "-b:v", `${kbps}k`, "-maxrate", `${kbps}k`, "-bufsize", `${kbps * 2}k`, "-g", String(fps * 2), "-keyint_min", String(fps * 2), "-sc_threshold", "0", "-bf", "2", "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2"];
const SILENCE = ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"];
const START = ["-hide_banner", "-loglevel", "warning", "-nostats"];

export function screenArgs({ url, quality = "720p30", audio }) {
  const [w, h, fps, kbps] = QUALITY[quality] || QUALITY["720p30"];
  return [...START, "-progress", "pipe:1", "-fflags", "+genpts", "-thread_queue_size", "1024", "-i", "pipe:0", ...(audio ? [] : SILENCE),
    "-map", "0:v:0", "-map", audio ? "0:a:0" : "1:a:0", "-vf", fit(w, h, fps), ...(audio ? ["-af", "aresample=async=1000"] : []), ...encode(fps, kbps), "-tune", "zerolatency", "-shortest", "-f", "flv", url];
}
// each piece of a reel is made with the same settings, so they join without encoding again
export const pieceArgs = (file, seconds, out) => [...START, "-y", "-i", file, ...SILENCE,
  "-filter_complex", `[0:v:0]${fit(1280, 720, 30)},tpad=start_mode=clone:start_duration=${PAD}:stop_mode=clone:stop_duration=${PAD + 2}[v];[0:a:0]aresample=48000,adelay=${PAD * 1000}:all=1,apad[a]`,
  "-map", "[v]", "-map", "[a]", "-t", String(seconds + PAD * 2), ...encode(30, 4500), "-f", "mpegts", out];
export const silentPieceArgs = (file, seconds, out) => { const a = pieceArgs(file, seconds, out); a[a.indexOf("-filter_complex") + 1] = a[a.indexOf("-filter_complex") + 1].replace(/;.*$/, ""); a[a.lastIndexOf("-map") + 1] = "1:a:0"; return a; };
export const leadArgs = (out) => [...START, "-y", "-f", "lavfi", "-i", "color=c=0x0b0d12:s=1280x720:r=30", ...SILENCE, "-map", "0:v:0", "-map", "1:a:0", "-t", String(LEAD), "-vf", "format=yuv420p,setsar=1", ...encode(30, 4500), "-f", "mpegts", out];
// where each moment sits in the broadcast, and the clip that covers it with a second to spare on both sides; one longer
// than a clip can be is cut into parts that overlap by a second
export function plan(list) {
  let at = LEAD;
  return list.flatMap((m) => {
    const start = at + PAD, from = start - 1, end = start + m.seconds + 1, span = end - from; at += m.seconds + PAD * 2;
    const n = span <= CLIP_MAX ? 1 : Math.ceil(span / (CLIP_MAX - 2)), each = Math.ceil(span / n);
    return Array.from({ length: n }, (_, i) => { const a = from + i * each, b = i === n - 1 ? end : a + each + 1; return { ...m, title: n > 1 ? `${m.title} (${i + 1}/${n})` : m.title, start, clipEnd: b, clipSeconds: b - a }; });
  });
}

const clean = (text, url) => redact(String(text).split(url).join("Twitch").replace(/live_\d+_\w+/g, "…stream key")); // FFmpeg repeats the address, key and all
export function runFfmpeg(args, { secret = "", signal } = {}) {
  return new Promise((done, no) => {
    const c = spawn("ffmpeg", args, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"], ...(signal ? { signal } : {}) }); let err = "";
    c.stderr.on("data", (d) => { err = (err + d).slice(-3000); });
    c.on("error", (e) => no(e.code === "ENOENT" ? fail(400, "FFmpeg isn't on this PC. Install it under Autopilot → Systems & AI, then restart the app.") : e));
    c.on("close", (code) => (code === 0 ? done() : no(fail(502, `FFmpeg stopped: ${clean(err.trim().split("\n").pop() || `code ${code}`, secret || "\0")}`))));
  });
}

// Starts sending; the promise in `over` settles when it ends: { ok, seconds, why }.
export function send({ kind, args, url, test = false, firstPieceMs = 20000 }) {
  if (now) throw fail(409, "A broadcast is already running. Stop it first.");
  const child = spawn("ffmpeg", args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  const b = (now = { id: randomUUID(), kind, test, child, fed: false, since: Date.now(), seconds: 0, line: "", ending: false, over: null });
  let err = "", why = "";
  // the window that records can close before its first piece: then nothing would ever come, and nothing would end it
  if (kind === "screen") { const t = setTimeout(() => { if (now === b && !b.fed) { b.why = "No picture came from the window, so the stream was ended."; try { child.kill("SIGKILL"); } catch {} } }, firstPieceMs); t.unref?.(); }
  child.stdin.on("error", () => {}); // it ended while a piece was on its way
  child.stdout.on("data", (d) => { const m = [...String(d).matchAll(/out_time_(?:us|ms)=(\d+)/g)].pop(); if (m) b.seconds = Math.round(Number(m[1]) / 1e6); });
  child.stderr.on("data", (d) => { err = (err + d).slice(-4000); b.line = clean(err.trim().split("\n").pop() || "", url).slice(0, 300); });
  b.over = new Promise((done) => {
    child.on("error", (e) => { why = e.code === "ENOENT" ? "FFmpeg isn't on this PC. Install it under Autopilot → Systems & AI, then restart the app." : e.message; if (child.pid === undefined) { now = null; done({ ok: false, seconds: 0, why }); } });
    child.on("close", (code) => { if (now === b) now = null; const ok = b.seconds > 0 && (code === 0 || b.ending); done({ ok, seconds: b.seconds, why: ok ? "" : b.why || why || clean(err.trim().split("\n").pop() || `FFmpeg stopped (code ${code})`, url) }); });
  });
  return b;
}
// that recording's window is gone (a later one's broadcast is left alone)
export const lost = (id) => { if (now && now.id === id) stop(); };
// a piece of the recording from the window that started this broadcast
export function feed(id, data) {
  if (!now || now.id !== id || now.ending) return false;
  now.fed = true;
  if (now.child.stdin.writableLength > BACKLOG) { now.why = "The connection can't keep up with this quality. Pick a lower one and start again."; kill(); return false; }
  now.child.stdin.write(data);
  return true;
}

// Downloads the moments, makes them one shape, and answers what to play. dir is the caller's to remove.
export async function makeReel(list, say = () => {}, signal) {
  const dir = mkdtempSync(join(tmpdir(), "saw-reel-"));
  try {
    const files = [join(dir, "lead.ts")];
    say("Getting ready…"); await runFfmpeg(leadArgs(files[0]), { signal });
    for (const [i, m] of list.entries()) {
      say(`Preparing ${i + 1} of ${list.length}: ${m.title}`);
      const r = await fetch(m.full, { signal: AbortSignal.any([AbortSignal.timeout(180000), ...(signal ? [signal] : [])]) });
      if (!r.ok) throw fail(502, `Spawn didn't give the film of "${m.title}" (${r.status}).`);
      const src = join(dir, `${i}.mp4`), out = join(dir, `${i}.ts`);
      writeFileSync(src, Buffer.from(await r.arrayBuffer()));
      await runFfmpeg(pieceArgs(src, m.seconds, out), { signal }).catch((e) => { if (e.status === 400 || signal?.aborted) throw e; return runFfmpeg(silentPieceArgs(src, m.seconds, out), { signal }); }); // a film with no sound
      files.push(out);
    }
    writeFileSync(join(dir, "list.txt"), files.map((f) => `file '${f.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`).join("\n") + "\n");
    return { dir, listFile: join(dir, "list.txt"), plan: plan(list) };
  } catch (e) { rmSync(dir, { recursive: true, force: true }); throw e; }
}
export const reelArgs = (listFile, url) => [...START, "-progress", "pipe:1", "-re", "-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", "-f", "flv", url];
