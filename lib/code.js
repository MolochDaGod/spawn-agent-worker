// A game's code, for the command deck to change it itself instead of asking Savi. Spawn makes code live by a git push
// to main at https://git.spawn.co/@owner/game.git (an agent the owner let build is an editor there). Each game gets a
// clone under ~/.spawn/worker/code/<worldId>; the deck reads, searches and edits files in it, shows the diff, and a
// push (behind the person's Approve) is what reaches players. The token goes to git as a header for each call, never
// into the remote URL, .git/config or a log. Git is baked in: with git installed on the PC the app uses it (faster on
// big games); without it, the built-in git (isomorphic-git, compiled into the exe) does the same five things.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync, lstatSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import fs from "node:fs";
import igit from "isomorphic-git";
import ihttp from "isomorphic-git/http/node";
import { createTwoFilesPatch } from "diff";
import { WORKER_DIR } from "./vault.js";

let sysGit = null; // is git on this PC (asked once)
export function hasGit() {
  if (sysGit === null) { const r = spawnSync("git", ["--version"], { encoding: "utf8", windowsHide: true }); sysGit = !r.error && r.status === 0; }
  return sysGit && process.env.SAW_BUILTIN_GIT !== "1";
}
export const gitKind = () => (hasGit() ? "git on this PC" : "built-in git");

const root = () => join(process.env.SPAWN_WORKER_DIR || WORKER_DIR, "code");
export const dirFor = (worldId) => join(root(), String(worldId).replace(/[^a-zA-Z0-9_-]/g, "_"));
export const gitUrl = (w) => w.git || w.gitUrl || w.repo || `https://git.spawn.co/${String(w.address).replace(/^\/+/, "").replace(/@dev$/, "")}.git`;

const SKIP = /(^|\/)(\.git|node_modules|dist|build|\.cache)(\/|$)/;
// files that hold credentials: the code tools don't open, list, search or show them (what they read goes to an AI)
const SECRET_FILE = /(^|\/)(\.env(\.(?!example$|sample$|template$)[^/]*)?|\.npmrc|\.netrc|\.pgpass|\.git-credentials|\.secrets(\/.*)?|credentials?(\.(json|ya?ml|toml))?|service[-_]?account[^/]*\.json|id_(rsa|ed25519|ecdsa)[^/]*|[^/]*\.(pem|key|p12|pfx))$/i;
const TEXT = /\.(js|mjs|cjs|ts|tsx|jsx|json|ya?ml|md|txt|html|css|glsl|wgsl|vert|frag|toml|csv|svg)$/i;

// every git call: the header carries the token (Bearer first; Spawn's git also takes it as Basic for the handle)
// async: a clone or push can take a minute, and the app's server (window, chat, Autopilot) keeps answering meanwhile
export function git(dir, args, auth) {
  const head = auth ? ["-c", `http.extraHeader=Authorization: ${auth}`] : [];
  return new Promise((done) => {
    let out = "", raw = "", over = false;
    const c = spawn("git", [...head, "-c", "core.autocrlf=false", "-c", "credential.helper=", ...args],
      { cwd: dir, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
    const t = setTimeout(() => { over = true; try { c.kill(); } catch {} }, 120000);
    c.stdout.setEncoding("utf8"); c.stdout.on("data", (d) => { out += d; raw += d; }); c.stderr.on("data", (d) => (out += d));
    c.on("error", (e) => { clearTimeout(t); done({ ok: false, out: e.code === "ENOENT" ? "git isn't installed on this PC (winget install Git.Git)." : String(e.message) }); });
    c.on("close", (code) => { clearTimeout(t); done({ ok: code === 0 && !over, raw, out: (out.replace(/(Bearer|Basic) [A-Za-z0-9+/=_.-]+/g, "$1 ***").trim() + (over ? "\n(git stopped after 2 minutes)" : "")).trim() }); });
  });
}
const auths = (token, handle) => [`Bearer ${token}`, `Basic ${Buffer.from(`${String(handle || "agent").replace(/^@+/, "")}:${token}`).toString("base64")}`];
async function withAuth(dir, args, token, handle) {
  let last;
  for (const a of auths(token, handle)) { last = await git(dir, args, a); if (last.ok || !/401|403|auth|denied|could not read Username/i.test(last.out)) return last; }
  return last;
}

// clone, or bring an existing clone up to main (keeps local edits: rebase on top, stop on a conflict)
export async function pull(w, token, handle) {
  if (!hasGit()) return bi.pull(w, token, handle);
  const dir = dirFor(w.worldId);
  if (!existsSync(join(dir, ".git"))) {
    mkdirSync(dirname(dir), { recursive: true });
    const r = await withAuth(dirname(dir), ["clone", "--depth", "50", gitUrl(w), dir], token, handle);
    if (!r.ok) return { ok: false, dir, out: `Couldn't clone ${gitUrl(w)}: ${r.out.slice(0, 400)}` };
    await git(dir, ["config", "user.name", String(handle || "agent").replace(/^@+/, "")]);
    await git(dir, ["config", "user.email", `${String(handle || "agent").replace(/^@+/, "")}@agents.spawn.co`]);
    return { ok: true, dir, out: `cloned ${w.address} (${files(dir).length} files)` };
  }
  const dirty = (await git(dir, ["status", "--porcelain"])).out;
  const r = await withAuth(dir, ["pull", "--rebase", "--autostash", "origin", "main"], token, handle);
  return { ok: r.ok, dir, out: r.ok ? `up to date with main${dirty ? " (your unpushed edits kept on top)" : ""}` : `pull stopped: ${r.out.slice(0, 400)}` };
}

// a path inside the clone, or an error: no ../, no other drive, no .git however Windows would spell it (.GIT, ".git.",
// git~1), no link that leads out, no credential file
const outside = (rel) => !rel || rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel);
const isGit = (part) => /^(\.git|git~\d+)$/i.test(part.replace(/[. ]+$/, "").replace(/:.*$/, ""));
export function inside(dir, p) {
  const full = resolve(dir, String(p || "").replace(/^\/+/, ""));
  const rel = relative(dir, full), no = () => { throw new Error(`${p} isn't a file in the game`); };
  if (outside(rel) || rel.split(/[\\/]/).some(isGit)) no();
  let at = full; // the nearest part that exists, with links followed, must still be in the clone
  while (!existsSync(at) && dirname(at) !== at) at = dirname(at);
  let real = "";
  if (existsSync(dir)) { real = relative(realpathSync(dir), realpathSync(at)); if (real && (outside(real) || real.split(/[\\/]/).some(isGit))) no(); }
  // by its own name, and by the name of what a link points to
  if ([rel, real].some((x) => SECRET_FILE.test(x.split(sep).join("/")))) throw new Error(`${p} holds credentials: the deck doesn't open it. Open it yourself.`);
  return full;
}

export function files(dir, under = "") {
  const out = [];
  const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) {
    const f = join(d, e.name), rel = relative(dir, f).split(sep).join("/");
    if (SKIP.test(rel) || SECRET_FILE.test(rel) || e.isSymbolicLink()) continue; // a link isn't listed or searched: it may lead to a credential file
    if (e.isDirectory()) walk(f); else out.push(rel);
  } };
  const start = under ? inside(dir, under) : dir;
  if (existsSync(start)) statSync(start).isDirectory() ? walk(start) : out.push(relative(dir, start).split(sep).join("/"));
  return out.sort();
}

export function read(dir, p, from = 1, count = 200) {
  const text = readFileSync(inside(dir, p), "utf8");
  const lines = text.split("\n"), a = Math.max(1, +from || 1), b = Math.min(lines.length, a + Math.max(1, Math.min(400, +count || 200)) - 1);
  return `${p} lines ${a}-${b} of ${lines.length}\n` + lines.slice(a - 1, b).map((l, i) => `${String(a + i).padStart(5)}  ${l}`).join("\n");
}

export function search(dir, pattern, under = "") {
  let re; try { re = new RegExp(pattern, "i"); } catch { re = new RegExp(String(pattern).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"); }
  const hits = [];
  for (const f of files(dir, under)) {
    if (!TEXT.test(f)) continue;
    const lines = readFileSync(join(dir, f), "utf8").split("\n");
    lines.forEach((l, i) => { if (hits.length < 60 && re.test(l)) hits.push(`${f}:${i + 1}: ${l.trim().slice(0, 200)}`); });
    if (hits.length >= 60) break;
  }
  return hits.join("\n") || `nothing matches /${pattern}/`;
}

// replace one exact piece of text; it must be there exactly once, so the edit lands where the AI meant
export function edit(dir, p, find, replace) {
  const full = inside(dir, p);
  const text = readFileSync(full, "utf8");
  const n = find ? text.split(find).length - 1 : 0;
  if (!find) throw new Error("say the exact text to replace (find)");
  if (n === 0) throw new Error(`that text isn't in ${p}: read the file again and copy it exactly`);
  if (n > 1) throw new Error(`that text is in ${p} ${n} times: include more lines around it so it's there once`);
  writeFileSync(full, text.replace(find, () => String(replace ?? "")));
  return `edited ${p}`;
}

export function write(dir, p, content) {
  const full = inside(dir, p);
  mkdirSync(dirname(full), { recursive: true });
  const had = existsSync(full);
  writeFileSync(full, String(content ?? ""));
  return `${had ? "rewrote" : "created"} ${p}`;
}

export async function diff(dir) {
  if (!hasGit()) return bi.diff(dir);
  await git(dir, ["add", "-A", "-N"]);
  // against main as Spawn has it, so a commit whose push failed shows too: it goes out with the next push
  const base = (await git(dir, ["merge-base", "origin/main", "HEAD"])).out.match(/^[0-9a-f]{40,}$/)?.[0] || "HEAD";
  const st = (await git(dir, ["-c", "core.quotepath=false", "diff", "--name-status", base])).out;
  if (!st) return "no changes since main";
  // a credential file is named here, its lines aren't shown (-z: names exactly as they are, whatever letters they use)
  // and neither are those of a file it was renamed or copied to
  const names = (await git(dir, ["diff", "--name-status", "-M30%", "-C30%", "--find-copies-harder", "-z", base])).raw.split("\0"), secret = new Set();
  for (let i = 0; i < names.length - 1;) { const n = /^[RC]/.test(names[i]) ? 2 : 1, fs2 = names.slice(i + 1, i + 1 + n); if (fs2.some((x) => SECRET_FILE.test(x))) fs2.forEach((x) => secret.add(x)); i += 1 + n; }
  const hide = [...secret].filter(Boolean).map((x) => `:(exclude,literal)${x}`);
  return `${st}\n\n${(await git(dir, ["diff", "--stat", base])).out}\n\n${(await git(dir, ["diff", "--no-renames", base, "--", ".", ...hide])).out.slice(0, 6000)}`;
}

// commit everything and push to main: this is what makes it live for players
export async function push(dir, message, token, handle) {
  if (!hasGit()) return bi.push(dir, message, token, handle);
  if ((await git(dir, ["status", "--porcelain"])).out) {
    await git(dir, ["add", "-A"]);
    const c = await git(dir, ["commit", "-q", "-m", String(message || "agent edit").slice(0, 300)]);
    if (!c.ok) return { ok: false, out: c.out };
  } else if (!+(await git(dir, ["rev-list", "--count", "origin/main..HEAD"])).out) return { ok: false, out: "nothing to push: no changes" };
  // (a clean clone with a commit ahead of main: an earlier push didn't get through, so that commit goes now)
  let r = await withAuth(dir, ["push", "origin", "HEAD:main"], token, handle);
  if (!r.ok && /rejected|fetch first|non-fast-forward/i.test(r.out)) {
    const p = await withAuth(dir, ["pull", "--rebase", "origin", "main"], token, handle);
    if (!p.ok) return { ok: false, out: `main moved and the rebase stopped: ${p.out.slice(0, 300)}` };
    r = await withAuth(dir, ["push", "origin", "HEAD:main"], token, handle);
  }
  return { ok: r.ok, out: r.ok ? `pushed ${(await git(dir, ["rev-parse", "--short", "HEAD"])).out} to main: live in open rooms now` : r.out.slice(0, 500) };
}

// throw away unpushed edits (back to main)
export async function reset(dir) {
  if (!hasGit()) return bi.reset(dir);
  await git(dir, ["reset", "-q", "--hard", "origin/main"]);
  await git(dir, ["clean", "-qfd"]);
  return "back to main; unpushed edits dropped";
}

// ---------- the built-in git (no git on the PC) ----------
const who = (handle) => String(handle || "agent").replace(/^@+/, "");
const opts = (dir, token, handle) => ({
  fs, http: ihttp, dir,
  headers: token ? { Authorization: `Bearer ${token}` } : {},
  onAuth: () => (token ? { username: who(handle), password: token } : { cancel: true }),
  author: { name: who(handle), email: `${who(handle)}@agents.spawn.co` },
});
// commits here that main on Spawn doesn't have (a push that failed after its commit)
const oidOf = (dir, ref) => igit.resolveRef({ fs, dir, ref }).catch(() => null);
const ahead = async (dir) => { const a = await oidOf(dir, "HEAD"), b = await oidOf(dir, "refs/remotes/origin/main"); return !!a && a !== b && !(b && await igit.isDescendent({ fs, dir, oid: b, ancestor: a, depth: -1 }).catch(() => false)); };
const clean = (e) => String((e && e.message) || e).replace(/(Bearer|Basic) [A-Za-z0-9+/=_.-]+/g, "$1 ***").slice(0, 400);
// [file, head, workdir, stage]: 1 1 1 unchanged; anything else is a change
const changed = async (dir, ref = "HEAD") => (await igit.statusMatrix({ fs, dir, ref })).filter(([f, h, w2, st]) => !SKIP.test(f) && !(h === 1 && w2 === 1 && st === 1));

export const bi = {
  async pull(w, token, handle) {
    const dir = dirFor(w.worldId), o = opts(dir, token, handle);
    try {
      if (!existsSync(join(dir, ".git"))) {
        mkdirSync(dir, { recursive: true });
        await igit.clone({ ...o, url: gitUrl(w), ref: "main", singleBranch: true, depth: 50 });
        return { ok: true, dir, out: `cloned ${w.address} with the built-in git (${files(dir).length} files)` };
      }
      if ((await changed(dir)).length) {
        await igit.fetch({ ...o, ref: "main", singleBranch: true });
        return { ok: true, dir, out: "fetched main; your unpushed edits are kept (code_push brings them together, or code_reset drops them)" };
      }
      await igit.pull({ ...o, ref: "main", singleBranch: true, fastForward: true });
      return { ok: true, dir, out: "up to date with main" };
    } catch (e) { return { ok: false, dir, out: `Couldn't reach ${gitUrl(w)}: ${clean(e)}` }; }
  },
  async diff(dir) {
    // against main as Spawn has it, so a commit whose push failed shows too
    let head = await igit.resolveRef({ fs, dir, ref: "HEAD" });
    if (await ahead(dir)) { const m = await igit.findMergeBase({ fs, dir, oids: [head, await oidOf(dir, "refs/remotes/origin/main")].filter(Boolean) }).catch(() => []); if (m[0]) head = m[0]; }
    const rows = await changed(dir, head);
    if (!rows.length) return "no changes since main";
    const parts = [], old = async (f) => new TextDecoder().decode((await igit.readBlob({ fs, dir, oid: head, filepath: f })).blob);
    // the lines of the game's credential files, so a renamed copy of one isn't shown either
    const lines = (t) => t.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length >= 8 && !l.startsWith("#")), secret = new Set();
    for (const f of await igit.listFiles({ fs, dir, ref: head })) if (SECRET_FILE.test(f)) lines(await old(f)).forEach((l) => secret.add(l));
    for (const [f, h, w2] of rows) {
      if (SECRET_FILE.test(f)) { parts.push(`(${f} holds credentials: not shown)`); continue; }
      if (w2 !== 0 && lstatSync(join(dir, f)).isSymbolicLink()) { parts.push(`(${f} is a link: what it leads to isn't shown)`); continue; }
      const before = h === 1 ? await old(f) : "", after = w2 === 0 ? "" : readFileSync(join(dir, f), "utf8");
      if (secret.size && lines(before + "\n" + after).some((l) => secret.has(l))) { parts.push(`(${f} has lines from a credential file: not shown)`); continue; }
      parts.push(createTwoFilesPatch(`a/${f}`, `b/${f}`, before, after, "", "", { context: 3 }));
    }
    return `${rows.map(([f, h, w2]) => `${h === 0 ? "A" : w2 === 0 ? "D" : "M"} ${f}`).join("\n")}\n\n${parts.join("\n").slice(0, 6000)}`;
  },
  async push(dir, message, token, handle) {
    const o = opts(dir, token, handle);
    const rows = await changed(dir);
    if (!rows.length && !(await ahead(dir))) return { ok: false, out: "nothing to push: no changes" };
    try {
      for (const [f, , w2] of rows) w2 === 0 ? await igit.remove({ fs, dir, filepath: f }) : await igit.add({ fs, dir, filepath: f });
      if (rows.length) await igit.commit({ ...o, message: String(message || "agent edit").slice(0, 300) });
      const send = () => igit.push({ ...o, remote: "origin", ref: "main", remoteRef: "main" });
      let r;
      try { r = await send(); }
      catch (e) {
        if (!/not a simple fast-forward|rejected/i.test(clean(e))) throw e;
        // someone pushed meanwhile: bring their work in, then push once more
        await igit.fetch({ ...o, ref: "main", singleBranch: true });
        try { await igit.merge({ ...o, ours: "main", theirs: "refs/remotes/origin/main", message: "Merge main" }); }
        catch (m) { return { ok: false, out: `main moved and the two changes don't fit together (${clean(m).slice(0, 160)}): code_reset, code_pull, then make the edit again` }; }
        await igit.checkout({ fs, dir, ref: "main", force: true });
        r = await send();
      }
      const oid = await oidOf(dir, "HEAD");
      if (r && r.ok === false) return { ok: false, out: `push refused: ${JSON.stringify(r.refs || r).slice(0, 300)}` };
      return { ok: true, out: `pushed ${oid.slice(0, 7)} to main with the built-in git: live in open rooms now` };
    } catch (e) {
      return { ok: false, out: `${clean(e)} (your change is kept here: push again to send it)` };
    }
  },
  async reset(dir) {
    for (const [f, h] of await changed(dir)) if (h === 0) fs.rmSync(join(dir, f), { force: true });
    // to main as Spawn has it, not the local branch: a commit whose push failed goes too, with the files it added
    const theirs = await oidOf(dir, "refs/remotes/origin/main");
    if (theirs && theirs !== await oidOf(dir, "HEAD")) {
      const keep = new Set(await igit.listFiles({ fs, dir, ref: theirs }));
      for (const f of await igit.listFiles({ fs, dir, ref: "HEAD" })) if (!keep.has(f)) fs.rmSync(join(dir, f), { force: true });
      await igit.writeRef({ fs, dir, ref: "refs/heads/main", value: theirs, force: true });
    }
    await igit.checkout({ fs, dir, ref: "main", force: true });
    return "back to main; unpushed edits dropped";
  },
};
