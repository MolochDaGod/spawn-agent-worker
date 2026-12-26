// The smart browser: start it as a guest, the agent or you; open, go back and forward, tabs; join a game as the agent.
import { json } from "../http.js";
import { loginLink } from "./game.js";

export default ({ browser }) => ({
  "/api/browser": async () => json(browser.status()),
  "/api/browser/start": async (c) => {
    const as = c.body.as === "you" ? "you" : c.body.as === "agent" ? (c.needAgent(), `agent:${c.p.me.handle}`) : "guest";
    return json(await browser.start(as));
  },
  "/api/browser/stop": async () => { await browser.stop(); return json(browser.status()); },
  "/api/browser/open": async (c) => json(await browser.open(c.body.url)),
  "/api/browser/nav": async (c) => json(c.body.go === "back" ? await browser.history(-1) : c.body.go === "forward" ? await browser.history(1) : await browser.reload()),
  "/api/browser/tab": async (c) => json(c.body.id === "new" ? await browser.newTab(c.body.url) : c.body.close ? await browser.closeTab(c.body.close) : (await browser.select(c.body.id), browser.status())),
  // the smart browser signs in as the agent (a one-use login link) and opens the game's room
  "/api/browser/join": async (c) => {
    const { url } = await loginLink(c, c.body.worldId, c.body.room);
    await browser.start(`agent:${c.p.me.handle}`);
    browser.visiting = ""; // it stands in the room now: checks and plays leave it there
    await browser.open(url);
    return json(browser.status());
  },
});
