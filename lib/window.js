// Windows outside the app: links in the person's own browser, and an agent's own private browser window.
//   A Spawn login link signs whoever opens it in as the agent. Opened in the person's own browser it would replace
//   their sign-in, so it only ever opens in a private window with a profile folder of its own per agent: each agent's
//   sign-in lives in its own window, several agents can stand in rooms at once, and nothing stays when it closes.
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";

const roots = () => [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);

export function findEdge(exists = existsSync) {
  for (const d of roots()) { const exe = join(d, "Microsoft", "Edge", "Application", "msedge.exe"); if (exists(exe)) return exe; }
  return null;
}
export function findPrivateBrowser(exists = existsSync) {
  const edge = findEdge(exists);
  if (edge) return { exe: edge, name: "Edge InPrivate", flag: "--inprivate" };
  for (const d of roots()) { const exe = join(d, "Google", "Chrome", "Application", "chrome.exe"); if (exists(exe)) return { exe, name: "Chrome Incognito", flag: "--incognito" }; }
  return null;
}

export function agentWindowArgs(browser, handle, url, base) {
  const dir = join(base, "agent-windows", String(handle || "").replace(/[^a-z0-9_-]/gi, "") || "agent");
  return { dir, args: [browser.flag, `--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", "--new-window", url] };
}

// Opens a Spawn login link as the agent; returns the browser's name. The link itself never reaches the page.
export function openAgentWindow(handle, url) {
  if (!/^https:\/\/www\.spawn\.co\//.test(url)) throw Object.assign(new Error("Spawn didn't send a login link"), { status: 502 });
  const b = process.platform === "win32" ? findPrivateBrowser() : null;
  if (!b) throw Object.assign(new Error("No Edge or Chrome on this PC for a private window. An agent's sign-in never opens in your own browser, where it would replace yours."), { status: 501 });
  const { dir, args } = agentWindowArgs(b, handle, url, join(process.env.LOCALAPPDATA || homedir(), "SpawnAgentWorker"));
  mkdirSync(dir, { recursive: true });
  spawn(b.exe, args, { detached: true, stdio: "ignore", windowsHide: false }).unref();
  return b.name;
}

// A link from the page, in the person's default browser (signed in as them), not in the app's own window.
export function openInBrowser(url) {
  let u;
  try { u = new URL(String(url)); } catch { throw Object.assign(new Error("not a link"), { status: 400 }); }
  if (u.protocol !== "https:") throw Object.assign(new Error("only https links open"), { status: 400 });
  if (process.platform !== "win32") throw Object.assign(new Error("opens on Windows only"), { status: 501 });
  spawn("rundll32", ["url.dll,FileProtocolHandler", u.href], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  return u.href;
}

// The app's own window onto a running service: Edge's app mode (its own window, its own profile), or the default
// browser where there is no Edge.
export function openAppWindow(appUrl) {
  if (process.platform !== "win32") { console.log(`open: ${appUrl}`); return "none"; }
  const edge = findEdge();
  if (edge) {
    const profile = join(process.env.LOCALAPPDATA || homedir(), "SpawnAgentWorker", "edge-profile");
    spawn(edge, [`--app=${appUrl}`, `--user-data-dir=${profile}`, "--window-size=1320,880", "--no-first-run"], { detached: true, stdio: "ignore", windowsHide: false }).unref();
    return "Edge";
  }
  spawn("cmd", ["/c", "start", '""', appUrl], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  return "default browser";
}
