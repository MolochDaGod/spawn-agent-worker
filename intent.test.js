import { describe, expect, test } from "bun:test";
import { findGame, linkIn, understand } from "./lib/intent.js";

const ctx = {
  handle: "@@grokbuild",
  worlds: [{ address: "@racalvin/grudge-lords", name: "Grudge Lords", worldId: "w1" }, { address: "@racalvin/game-24", name: "Mass Producer", worldId: "w2" }],
  watched: [{ address: "@delirious/project-varkath", name: "Project Varkath" }],
};
const code = ["sbk", "demo0demo0demo0demo"].join("_"); // made up, assembled at runtime

describe("plain requests become one tool", () => {
  test("join a game the agent builds: build room, or as a player", () => {
    expect(understand("join grudge lords", ctx)).toEqual({ tool: "join", args: { game: "@racalvin/grudge-lords", room: "dev" } });
    expect(understand("join grudge-lords as a player", ctx)).toEqual({ tool: "join", args: { game: "@racalvin/grudge-lords", room: "play" } });
    expect(understand("join mass producer", ctx).args.game).toBe("@racalvin/game-24");
  });
  test("a watched game, or any link, is played as a guest", () => {
    expect(understand("join project varkath", ctx)).toEqual({ tool: "pick_game", args: { game: "@delirious/project-varkath" } });
    expect(understand("join https://www.spawn.co/@someone/cool-game@dev", ctx)).toEqual({ tool: "watch_game", args: { url: "@someone/cool-game" } });
    expect(understand("watch spawn.co/@friend/arena", ctx)).toEqual({ tool: "watch_game", args: { url: "@friend/arena" } });
    expect(understand("stop watching @delirious/project-varkath", ctx)).toEqual({ tool: "unwatch_game", args: { game: "@delirious/project-varkath" } });
  });
  test("an unknown game says how to get invited", () => {
    const r = understand("join dragon farm", ctx);
    expect(r.say).toMatch(/doesn't build "dragon farm"/); expect(r.say).toMatch(/invites @@grokbuild/);
  });
  test("open switches the app; playtest runs the first minute; pages show", () => {
    expect(understand("open grudge lords", ctx)).toEqual({ tool: "pick_game", args: { game: "@racalvin/grudge-lords" } });
    expect(understand("playtest grudge lords", ctx)).toEqual({ tool: "first_minute", args: { game: "@racalvin/grudge-lords" } });
    expect(understand("open the debug tab", ctx)).toEqual({ tool: "show", args: { page: "debug" } });
    expect(understand("show me the systems page", ctx)).toEqual({ tool: "show", args: { page: "systems" } });
  });
  test("new game, new agent, reconnect, invite code", () => {
    expect(understand("make a new game", ctx)).toEqual({ tool: "new_game", args: {} });
    expect(understand("I want to create a game", ctx).tool).toBe("new_game");
    expect(understand(`create an agent called scout ${code}`, ctx)).toEqual({ tool: "create_agent", args: { code, username: "scout" } });
    expect(understand("make a new agent", ctx).say).toMatch(/New agent/);
    expect(understand(`create an agent ${code}`, ctx).say).toMatch(/which username/);
    expect(understand(`You are @@spawngruda on Spawn ... spawn login --reconnect ${code} ...`, ctx)).toEqual({ tool: "reconnect_agent", args: { text: `You are @@spawngruda on Spawn ... spawn login --reconnect ${code} ...` } });
    expect(understand("reconnect my agent", ctx).say).toMatch(/press \*\*reconnect\*\*/);
    expect(understand(`join this game ${code}`, ctx)).toEqual({ tool: "agent_join", args: { code, handle: "@@grokbuild" } });
  });
  test("PC things", () => {
    expect(understand("check the gpu", ctx)).toEqual({ tool: "gpu_check", args: { fresh: false } });
    expect(understand("is webgpu working now", ctx).args.fresh).toBe(true);
    expect(understand("install blender", ctx)).toEqual({ tool: "install", args: { tool: "blender" } });
    expect(understand("install github cli", ctx)).toEqual({ tool: "install", args: { tool: "gh" } });
    expect(understand("any invites?", ctx)).toEqual({ tool: "invites", args: {} });
  });
  test("everything else goes to the AI; slash commands stay slash", () => {
    expect(understand("fix the RangeError in chapter.js line 227", ctx)).toBe(null);
    expect(understand("why is the game black?", ctx)).toBe(null);
    expect(understand("/join grudge-lords", ctx)).toBe(null);
    expect(understand("help", ctx).say).toMatch(/plain words/);
  });
});

test("links and names", () => {
  expect(linkIn("see https://www.spawn.co/@delirious/project-varkath@dev please")).toBe("@delirious/project-varkath");
  expect(findGame("the varkath game", ctx).kind).toBe("watched");
});
