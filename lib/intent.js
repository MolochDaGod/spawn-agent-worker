// Plain English for the everyday things: "join varkath", "make a new game", "create an agent called scout", "reconnect
// my agent", "watch spawn.co/@a/b", "check the gpu", "install blender". A request it recognizes runs the right tool at
// once (risky ones still ask), or asks for what's missing; anything else goes to the AI as before.
//   understand(text, { worlds, watched, handle, agents }) → { tool, args } | { say } | null

const norm = (s) => String(s || "").toLowerCase().replace(/[’']/g, "").replace(/\s+/g, " ").trim();
const bare = (s) => norm(s).replace(/^https?:\/\/(www\.)?spawn\.co\//, "").replace(/^\/+/, "").replace(/@dev$/, "").replace(/[-_]+/g, " ");
const LINK = /(?:https?:\/\/)?(?:www\.)?spawn\.co\/(@[\w.-]+\/[\w.-]+?)(?:@dev)?(?=[\s/?#)]|$)|(?:^|\s)(@[\w.-]+\/[\w.-]+?)(?:@dev)?(?=[\s?#)]|$)/i;
const CODE = /sbk_[A-Za-z0-9_-]{8,}/;
const PAGES = ["studio", "overview", "games", "browser", "chat", "rooms", "reviews", "audits", "play", "library", "agents", "invites", "keys", "autopilot", "systems", "github", "debug", "players"];
const INSTALLABLE = ["git", "gh", "node", "ollama", "python", "ffmpeg", "blender"];
const ALIAS = { "github cli": "gh", nodejs: "node", "node.js": "node", py: "python" };

export function linkIn(text) { const m = String(text || "").match(LINK); return m ? (m[1] || m[2]) : ""; }

// a game the request names: one an agent builds (by address, slug or name), or a watched one, or a link
export function findGame(words, { worlds = [], watched = [] } = {}) {
  const link = linkIn(words);
  // a link names one game exactly: its whole address must match, so @bob/arena never opens @alice/arena
  if (link) {
    const same = (x) => String(x.address || "").replace(/^\/+/, "").replace(/@dev$/, "").toLowerCase() === link.toLowerCase();
    const w = worlds.find(same), g = w ? null : watched.find(same);
    return w ? { kind: "built", address: w.address, name: w.name, worldId: w.worldId } : g ? { kind: "watched", address: g.address, name: g.name } : { kind: "link", address: link };
  }
  const k = bare(words).replace(/\b(the|game|my|our|build room|room|please|now|as a player|to play)\b/g, " ").replace(/\s+/g, " ").trim();
  if (!k) return null;
  const keys = (x) => [x.address, x.name, String(x.address || "").split("/")[1]].filter(Boolean).map(bare);
  const pick = (list) => list.find((x) => keys(x).some((y) => y === k)) || list.find((x) => keys(x).some((y) => y.includes(k) || (k.length > 3 && k.includes(y))));
  const w = pick(worlds);
  if (w) return { kind: "built", address: w.address, name: w.name, worldId: w.worldId };
  const g = pick(watched);
  if (g) return { kind: "watched", address: g.address, name: g.name };
  return { kind: "unknown", words: k };
}

// the game itself is what's being made: "make a new game", "create a racing game", "new game"; not "create a shader for this
// game" or "make the game faster"
const NEW_GAME = /^(?:please |can you |could you |lets |i want to |id like to |help me )*(?:(?:make|create|start|build)\s+(?:me\s+|us\s+)?(?:(?:an?|another)\s+(?:(?!(?:this|that|the|my|our|for|in|to|of|on|and|with)\b)[\w-]+\s+){0,3}|(?:brand[- ])?new\s+(?:spawn\s+)?)|(?:a\s+)?(?:brand[- ])?new\s+(?:spawn\s+)?)game\b(?!\s+(?:mode|menu|over|state|loop|object|screen|system|mechanic|asset)s?\b)/;
export function understand(text, ctx = {}) {
  const raw = String(text || "").trim(), t = norm(raw);
  if (!t || t.startsWith("/")) return null;
  const handle = ctx.handle || "the agent", code = (raw.match(CODE) || [])[0] || "";

  // what can you do
  if (/^(help|what can you do|what do you do|commands)\??$/.test(t)) return { say: HELP(handle) };

  // reconnect an agent: Spawn's reconnect message, or "reconnect" with a code
  if (/\breconnect\b/.test(t)) {
    if (code) return { tool: "reconnect_agent", args: { text: raw } };
    return { say: `To reconnect an agent: on Spawn, open the agent and press **reconnect**, then paste the message it gives you (or just its sbk_… code) here within 10 minutes. The new key goes straight into the app's vault; nobody sees it.` };
  }

  // a new agent
  if (/\b(create|make|add|new|set ?up|get)\b.*\b(agent|bot)\b/.test(t) && !/\binvite\b/.test(t)) {
    const user = (t.match(/\b(?:called|named|username|user|handle)\s+@*([a-z0-9_]{1,30})\b/) || [])[1] || "";
    const name = (raw.match(/\b(?:display name|name it)\s+"?([^"\n]{1,40})"?/i) || [])[1] || "";
    if (code && user) return { tool: "create_agent", args: { code, username: user, ...(name ? { name } : {}) } };
    return { say: `To make a new agent: on spawn.co go to your profile → **Agents** → **New agent** and copy its agent prompt. Paste it here with the username you want, e.g. "create an agent called scout sbk_…". The link code works once, for 10 minutes.${code && !user ? "\nI have the code: which username should the agent get (lowercase letters, digits, _)?" : ""}` };
  }

  // a code from an invite prompt: an agent we keep joins that game
  if (code && /\b(join|invite|add|builder|build|editor)\b/.test(t)) return { tool: "agent_join", args: { code, handle } };

  // a new game
  if (NEW_GAME.test(t) && !findGameNamed(t, ctx)) return { tool: "new_game", args: {} };

  // watch a game by link, or stop
  if (/\b(stop watching|unwatch|forget|remove)\b/.test(t) && (linkIn(raw) || /\bwatch/.test(t))) {
    const g = findGame(raw.replace(/\b(stop watching|unwatch|forget|remove)\b/i, ""), ctx);
    if (g && g.address) return { tool: "unwatch_game", args: { game: g.address } };
  }
  if (/\b(watch|follow|track|add|keep an eye on|monitor|debug)\b/.test(t) && linkIn(raw)) return { tool: "watch_game", args: { url: linkIn(raw) } };

  // join / open / play a game
  const jm = t.match(/^(?:please |can you |go )?(join|enter|go (?:in)?to|open|switch to|play|playtest|test|load)\s+(.+)$/);
  if (jm) {
    const verb = jm[1], rest = jm[2], asPlayer = /\b(as a player|play room|players room|to play)\b/.test(rest) || /^(play|playtest|test)$/.test(verb);
    const page = PAGES.find((p) => new RegExp(`^(the )?${p}( page| tab)?$`).test(rest));
    if (page) return { tool: "show", args: { page } };
    const g = findGame(raw.slice(raw.toLowerCase().indexOf(rest.split(" ")[0])), ctx);
    if (g && g.kind === "built") {
      if (/^(playtest|test)$/.test(verb)) return { tool: "first_minute", args: { game: g.address } };
      if (/^(open|switch to|load)$/.test(verb)) return { tool: "pick_game", args: { game: g.address } };
      return { tool: "join", args: { game: g.address, room: asPlayer ? "play" : "dev" } };
    }
    if (g && (g.kind === "watched" || g.kind === "link")) return g.kind === "link" ? { tool: "watch_game", args: { url: g.address } } : { tool: "pick_game", args: { game: g.address } };
    if (g && g.kind === "unknown" && /^(join|enter|go (?:in)?to)$/.test(verb)) return { say: `${handle} doesn't build "${g.words}"${(ctx.worlds || []).length ? ` (it builds ${ctx.worlds.map((w) => w.address).join(", ")})` : ""}. To build it, the game's owner invites ${handle} from the game's build room (the person-plus button); it then waits on Agents → Join games. To just play and debug it, paste its link: "watch spawn.co/@owner/game".` };
  }

  // a health check on a game: "health check varkath", "check grudge lords", "is varkath ok", "scan @a/b"
  const hm = t.match(/^(?:run a |do a )?(?:health ?check(?: on| of| for)?|check(?: on)?|diagnose|scan|test the health of|how is|is)\s+(.+?)(?:\s+(?:ok|okay|healthy|working|running|broken))?\??$/);
  if (hm && !/\b(gpu|webgpu|graphics|invites?|systems?|deps|tools|github)\b/.test(hm[1])) {
    const g = findGame(hm[1], ctx);
    if (g && g.kind !== "unknown") return { tool: "game_health", args: { game: g.address } };
  }
  if (/\b(use|turn|switch|put|enable)\b.*\b(gpu|graphics card)\b.*\b(again|back on|on)\b/.test(t)) return { tool: "gpu_on", args: {} };
  if (/\b(gpu|webgpu|graphics card|graphics)\b/.test(t) && /\b(check|test|what|how|is|my|status)\b/.test(t)) return { tool: "gpu_check", args: { fresh: /\b(again|fresh|recheck|now)\b/.test(t) } };

  const im = t.match(/\binstall\s+([a-z.\s]+?)\s*$/);
  if (im) { const w = ALIAS[im[1].trim()] || im[1].trim().split(" ")[0]; if (INSTALLABLE.includes(w)) return { tool: "install", args: { tool: w } }; }

  if (/\b(accept|take|any|show|check)\b.*\binvites?\b/.test(t)) return { tool: "invites", args: {} };
  const sm = t.match(/^(?:show|open|go to)(?: me)?(?: the)? (\w+)(?: page| tab)?$/);
  if (sm && PAGES.includes(sm[1])) return { tool: "show", args: { page: sm[1] } };
  return null;
}

function findGameNamed(t, ctx) {
  const g = findGame(t.replace(/\b(make|create|start|new|build|a|game|for|in|the|fix|update)\b/g, " "), ctx);
  return g && g.kind === "built" && /\b(build|fix|update)\b/.test(t) ? g : null;
}

const HELP = (h) => `Ask in plain words. For example:
- "join project varkath" / "join grudge-lords as a player": ${h} goes into the game's room
- "open grudge lords": switch the app to that game
- "make a new game": the new-game wizard (you make it on Spawn, the agent joins as builder)
- "create an agent called scout sbk_…": a new Spawn agent from your agent prompt
- "reconnect" + Spawn's reconnect message: a lost key, replaced in the vault
- "join sbk_…" (an invite prompt): ${h} becomes a builder of that game
- "watch spawn.co/@friend/game": add any game to the Game menu and stream its errors on Debug
- "health check varkath" / "is grudge lords ok?": plays it and lists load time, missing files, errors, frame rate, each with a fix
- "playtest grudge lords", "check the gpu", "use the gpu again", "install blender", "any invites?"
Anything else ("fix the RangeError in chapter.js", "why is the game black?") goes to the AI, which picks the tools.`;
