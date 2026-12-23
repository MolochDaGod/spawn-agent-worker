// Bug reports a person can act on. Spawn's error report says "chapter.js:227: RangeError …" and stops; this finds that
// line in the game's code, asks the AI what's wrong, and comes back with: the bug in plain words with the code around
// it, an exact fix (checked to apply), advice the game's builder can follow (or paste to Savi), and a play-test guard
// that fails if the bug comes back.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { files } from "./code.js";
import { think } from "./brains.js";

// "scripts/chapter.js:227:14", "chapter.js:227", "at foo (https://…/chapter.js?v=3:227:9)" → { file, line }
export function locate(...texts) {
  for (const t of texts) {
    const m = String(t || "").match(/([A-Za-z0-9_./-]+\.(?:m?js|ts|tsx|jsx|json))(?:\?[^\s:)]*)?:(\d+)(?::\d+)?/);
    if (m) return { file: m[1].replace(/^\/+/, "").replace(/^[^/]*\.[a-z]{2,}\//i, ""), line: +m[2] };
  }
  return null;
}

// the game file an error names: exact path, else the shortest path ending in the same name
export function findFile(dir, name) {
  const all = files(dir), want = String(name || "").replace(/^\/+/, "");
  if (all.includes(want)) return want;
  const base = want.split("/").pop();
  return all.filter((f) => f === base || f.endsWith("/" + want) || f.endsWith("/" + base)).sort((a, b) => a.length - b.length)[0] || null;
}

export function excerpt(dir, path, line, around = 15) {
  const lines = readFileSync(join(dir, path), "utf8").split("\n");
  const a = Math.max(1, line - around), b = Math.min(lines.length, line + around);
  return { from: a, to: b, line, text: lines.slice(a - 1, b).map((l, i) => `${String(a + i).padStart(5)}${a + i === line ? " >" : "  "} ${l}`).join("\n") };
}

export function bugPrompt({ game, error, path, ex, logs }) {
  return `You are a senior game programmer helping the builder of the Spawn game ${game} (a browser game; Spawn hot-reloads
pushed code). One error is breaking it for players. Explain it and fix it for real.

Error: ${error.where}: ${error.what}
Seen: ${[error.loads, error.devices, error.newest].filter(Boolean).join(" · ")}
${path ? `Code, ${path} (the > marks line ${ex.line}):\n${ex.text}` : "The file it names isn't in the game's code (it may be Spawn's own code, or a file built at run time)."}
${logs ? `Recent script log:\n${logs.slice(0, 1500)}` : ""}

Reply with ONE JSON object, nothing else:
{"title": "<the bug in under 10 words>",
 "cause": "<what goes wrong and why, 1-3 sentences, naming the variable or call>",
 "fix": ${path ? `{"path": "${path}", "find": "<exact text copied from the code above, WITHOUT the line numbers, 1-6 lines, unique>", "replace": "<the corrected text>", "why": "<one sentence>"}` : "null"},
 "builder": "<advice for the game's builder: how to avoid this class of bug in this game, 2-4 short concrete points>",
 "savi": "<a message the builder can paste to Savi to make the same fix, 1-3 sentences, naming file and line>",
 "guard": "<a Spawn play-test script that fails if the bug comes back: use await clock.wait(n), check(name, bool), await look(name); 3-8 lines>",
 "tool": "<one tool or check worth adding to the game or its pipeline so this is caught earlier (e.g. a guard function, an asset validator, a play test); one sentence>"}
Rules: the fix must be the smallest change that removes the error without hiding it (no empty try/catch). If you can't
see enough code to fix it, set fix to null and say in cause what else to read.`;
}

const jsonOf = (t) => { const s = String(t || ""), i = s.indexOf("{"), j = s.lastIndexOf("}"); if (i < 0 || j <= i) return null; try { return JSON.parse(s.slice(i, j + 1)); } catch { return null; } };

// the AI's fix only counts if its "find" is in the file exactly once
export function checkFix(dir, fix) {
  if (!fix || !fix.path || !fix.find) return { ok: false, why: "no fix proposed" };
  const full = join(dir, fix.path);
  if (!existsSync(full)) return { ok: false, why: `${fix.path} isn't in the game` };
  const n = readFileSync(full, "utf8").split(fix.find).length - 1;
  return n === 1 ? { ok: true } : { ok: false, why: n ? `the text to change is there ${n} times` : "the text to change isn't in the file as written" };
}

export async function explain({ game, error, dir, logs, keys, ask }) {
  const loc = locate(error.where, error.what);
  const path = dir && loc ? findFile(dir, loc.file) : null;
  const ex = path ? excerpt(dir, path, loc.line) : null;
  const r = await think(bugPrompt({ game, error, path, ex, logs }), { keys, tier: "balanced", accept: (t) => !!jsonOf(t), ask });
  const out = jsonOf(r.text) || {};
  let fix = out.fix && typeof out.fix === "object" ? { path: path || out.fix.path, find: String(out.fix.find || ""), replace: String(out.fix.replace ?? ""), why: String(out.fix.why || "") } : null;
  const fixCheck = dir && fix ? checkFix(dir, fix) : { ok: false, why: dir ? "no fix proposed" : "the agent doesn't build this game, so its code isn't on this PC" };
  return {
    title: String(out.title || error.what || "Error").slice(0, 120), cause: String(out.cause || ""), where: loc, path, excerpt: ex,
    fix, fixOk: fixCheck.ok, fixWhy: fixCheck.ok ? "" : fixCheck.why,
    builder: String(out.builder || ""), savi: String(out.savi || ""), guard: String(out.guard || ""), tool: String(out.tool || ""),
    by: r.brain, model: r.model || "",
  };
}
