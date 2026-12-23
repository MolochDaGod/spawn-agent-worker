// Live debugging: DevTools events and Spawn's script log become one stream of entries.
import { expect, test } from "bun:test";
import { argText, DebugLog, fromCdp, fromSpawnLogs } from "./lib/debuglog.js";

test("console calls keep their level, text and where they came from", () => {
  const e = fromCdp("Runtime.consoleAPICalled", { type: "warning", args: [{ type: "string", value: "low hp" }, { type: "number", value: 3 }],
    stackTrace: { callFrames: [{ url: "https://x/scripts/combat.js", lineNumber: 41, columnNumber: 9 }] } }, "https://www.spawn.co/@me/g");
  expect(e).toMatchObject({ source: "page", level: "warn", kind: "console", text: "low hp 3", url: "https://x/scripts/combat.js", line: 42, col: 10 });
});

test("an uncaught error is an error entry with its file and line", () => {
  const e = fromCdp("Runtime.exceptionThrown", { exceptionDetails: { text: "Uncaught", lineNumber: 226, columnNumber: 3, url: "https://x/chapter.js", exception: { description: "RangeError: Invalid array length\n    at build (chapter.js:227:4)" } } });
  expect(e).toMatchObject({ level: "error", kind: "exception", url: "https://x/chapter.js", line: 227 });
  expect(e.text).toContain("RangeError");
});

test("failed and erroring requests show; fine ones and cancelled ones don't", () => {
  expect(fromCdp("Network.loadingFailed", { errorText: "net::ERR_NAME_NOT_RESOLVED", type: "Image", __url: "https://cdn/x.png" })).toMatchObject({ level: "error", kind: "network", url: "https://cdn/x.png" });
  expect(fromCdp("Network.loadingFailed", { canceled: true })).toBe(null);
  expect(fromCdp("Network.responseReceived", { type: "Fetch", response: { status: 404, statusText: "Not Found", url: "https://cdn/m.glb" } })).toMatchObject({ level: "warn", text: "404 Not Found Fetch" });
  expect(fromCdp("Network.responseReceived", { response: { status: 200 } })).toBe(null);
  expect(fromCdp("Log.entryAdded", { entry: { source: "console-api", level: "info", text: "dup" } })).toBe(null);
  expect(fromCdp("Log.entryAdded", { entry: { source: "network", level: "error", text: "Failed to load resource" } })).toBe(null);
  expect(fromCdp("Network.responseReceived", { response: { status: 404, url: "https://x/favicon.ico" } })).toBe(null);
  expect(fromCdp("Log.entryAdded", { entry: { source: "violation", level: "verbose", text: "long task" } })).toMatchObject({ level: "debug", kind: "violation" });
});

test("objects and arrays read as short previews", () => {
  expect(argText({ type: "object", preview: { properties: [{ name: "hp", type: "number", value: "3" }, { name: "name", type: "string", value: "orc" }] } })).toBe('{hp: 3, name: "orc"}');
  expect(argText({ type: "object", subtype: "array", preview: { properties: [{ name: "0", type: "number", value: "1" }], overflow: true } })).toBe("[1, …]");
});

test("Spawn's script log reads in any of its shapes", () => {
  const a = fromSpawnLogs({ logs: [{ level: "error", message: "having() of undefined", at: 1798000000, file: "offices.js", line: 125 }, "[warn] slow tick"] });
  expect(a[0]).toMatchObject({ source: "spawn", level: "error", url: "offices.js", line: 125 });
  expect(a[0].at).toBe(1798000000000);
  expect(a[1].level).toBe("warn");
  expect(fromSpawnLogs(["Error: boom"])[0].level).toBe("error");
  expect(fromSpawnLogs(null)).toEqual([]);
});

test("the log numbers entries, folds a repeating line into a count, and keeps the latest", () => {
  const log = new DebugLog(3);
  const e = { source: "page", level: "log", text: "tick", url: "" };
  log.add(e, 1000); log.add(e, 1100); log.add(e, 1200);
  expect(log.rows).toHaveLength(1);
  expect(log.rows[0].repeat).toBe(3);
  for (const t of ["a", "b", "c", "d"]) log.add({ ...e, text: t });
  expect(log.rows.map((r) => r.text)).toEqual(["b", "c", "d"]);
  expect(log.since(log.rows[0].n).map((r) => r.text)).toEqual(["c", "d"]);
  log.add({ ...e, level: "error", text: "x" });
  expect(log.since(0, { level: "error" }).map((r) => r.text)).toEqual(["x"]);
  expect(log.counts().error).toBe(1);
});
