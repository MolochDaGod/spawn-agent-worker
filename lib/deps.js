// What the agent works with on this PC, and installing what's missing the right way (winget, in a terminal), not by
// browsing to download pages. Git is baked into the exe, so a missing git costs speed, not the code tools.
import { execFile } from "node:child_process";
import { BUILTIN, check } from "./systems.js";
import { gitKind } from "./code.js";
import { state } from "./state.js";
import { lastGpu } from "./gpu.js";

// winget ids for what the app can use; each is optional
export const DEPS = [
  { id: "git", name: "Git", cmd: "git", args: ["--version"], winget: "Git.Git", why: "faster clones and pushes for big games (the built-in git works without it)" },
  { id: "gh", name: "GitHub CLI", cmd: "gh", args: ["--version"], winget: "GitHub.cli", why: "GitHub PRs, CI and private updates" },
  { id: "node", name: "Node.js", cmd: "node", args: ["--version"], winget: "OpenJS.NodeJS.LTS", why: "running the Telegram fleet" },
  { id: "ollama", name: "Ollama", cmd: "ollama", args: ["--version"], winget: "Ollama.Ollama", why: "a free AI on this PC when the online ones are down" },
  { id: "python", name: "Python", cmd: "python", args: ["--version"], winget: "Python.Python.3.12", why: "asset scripts: icons, sprite sheets, texture and model clean-up" },
  { id: "ffmpeg", name: "FFmpeg", cmd: "ffmpeg", args: ["-version"], winget: "Gyan.FFmpeg", why: "converting game audio and video (ogg, mp3, webm) and recording play tests" },
  { id: "blender", name: "Blender", cmd: "blender", args: ["--version"], winget: "BlenderFoundation.Blender", why: "fixing and compressing 3D models (GLB skeletons, scale, Draco) for WebGPU games" },
  { id: "winget", name: "winget", cmd: "winget", args: ["--version"], winget: null, why: "installing the rest (comes with Windows' App Installer)" },
];

// never blocks the server: each tool is asked at once, in parallel, and one that hangs counts as missing after 8 s
export const probe = (d) => new Promise((done) => {
  execFile(d.cmd, d.args, { encoding: "utf8", windowsHide: true, timeout: 8000 }, (err, out, errOut) => {
    done(err ? { ...d, ok: false, version: "" } : { ...d, ok: true, version: String(out || errOut).split("\n")[0].trim().slice(0, 80) });
  });
});
let cache = null;
// cached a minute: the Systems page, Autopilot and the deck can all ask without starting five programs each time
export async function deps(fresh = false) {
  if (!fresh && cache && Date.now() - cache.at < 60_000) return cache.rows;
  const rows = await Promise.all(DEPS.map(probe));
  cache = { at: Date.now(), rows };
  return rows;
}

// the line a fresh copy (or the Systems page) shows: can the agent think, see its games, and change code?
export async function selfCheck() {
  const ai = BUILTIN.filter((s) => s.group === "Free AI" && s.ask);
  const up = (await Promise.all(ai.map(async (s) => ({ s, r: await check(s, state.keys) })))).filter((x) => x.r.ok).map((x) => x.s.name.split(" ·")[0]);
  const d = await deps(), have = (id) => d.find((x) => x.id === id)?.ok;
  const agents = state.profiles.size;
  const missing = d.filter((x) => !x.ok && x.winget).map((x) => x.name);
  const ok = up.length > 0 && agents > 0;
  const line = [
    `${agents} agent${agents === 1 ? "" : "s"}`,
    up.length ? `AI up: ${up.join(", ")}` : "no AI answering (check Systems & AI)",
    `code tools on ${gitKind()}`,
    lastGpu() ? lastGpu().line : "",
    have("gh") ? "gh signed in or present" : "",
    missing.length ? `optional to install: ${missing.join(", ")} (Systems & AI, or ask the deck)` : "",
  ].filter(Boolean).join(" · ");
  return { ok, line, deps: d, aiUp: up, gpu: lastGpu() };
}
