// The studio: your helper on the left, your build room with Savi in the middle. A game is named by its address
// (@owner/slug): yours may not be one our agent builds.
import { spawnApi } from "../spawn.js";
import { ask } from "../systems.js";
import { approvedFacts, canonFor, canonOp, checkPrompt, helperPrompt, makeCard, parseHelper, pushMessage, readConv, saviLook, saviSend, updateCard } from "../studio.js";
import { checkWork, claudeTrouble, MODEL as CHECK_MODEL } from "../claude.js";
import { fail, gameAddr, json } from "../http.js";
import { state } from "../state.js";

export default ({ browser }) => {
  const busy = new Set(); // games whose helper is answering or checking right now
  return {
    "/api/studio": async (c) => {
      const w = gameAddr(c.q.get("world")), p = c.p;
      return json({ world: w, canon: canonFor(w), messages: readConv(w).messages, browser: browser.status(), busy: busy.has(w),
        claude: { ready: !!(state.keys.ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY), model: CHECK_MODEL },
        helper: p ? { handle: p.me.handle, name: p.me.name || p.me.handle.replace(/^@+/, ""), avatarUrl: p.me.avatarUrl } : null });
    },
    "/api/studio/open": async (c) => {
      // Savi talks with people only, so the build room opens signed in as you (you sign in once, yourself)
      const w = gameAddr(c.body.world);
      if (!w) return json({ error: "Pick a game first." }, 400);
      await browser.start("you");
      await browser.open(`https://www.spawn.co/${w}@dev`);
      return json(browser.status());
    },
    "/api/studio/say": async (c) => {
      const w = gameAddr(c.body.world), text = String(c.body.text || "").trim(), p = c.p;
      if (!text) return json({ error: "Say something first." }, 400);
      if (busy.has(w)) return json({ error: "Your helper is still on the last one." }, 409);
      busy.add(w);
      try {
        const history = readConv(w).messages;
        const you = pushMessage(w, { role: "you", text: text.slice(0, 2000) });
        const look = browser.identity === "you" ? await saviLook(browser) : { text: "" };
        const name = p ? (p.me.name || p.me.handle.replace(/^@+/, "")) : "Helper";
        const brain = ["gruda", "forge", "ollama"].includes(c.body.brain) ? c.body.brain : "gruda";
        const r = await ask(brain, helperPrompt({ name, game: w, facts: approvedFacts(w), savi: look.text, history, text }), state.keys, { tier: "balanced" });
        const ok = r.status >= 200 && r.status < 300 && r.text;
        const { say, cards } = ok ? parseHelper(r.text) : { say: `I couldn't think just now (${brain} answered ${r.status || "nothing"}). Try again in a moment.`, cards: [] };
        const msg = pushMessage(w, { role: "helper", text: say, cards, brain, ...(ok ? {} : { error: true }) });
        return json({ you, msg });
      } finally { busy.delete(w); }
    },
    "/api/studio/check": async (c) => {
      const w = gameAddr(c.body.world), p = c.p;
      if (!w) return json({ error: "Pick a game first." }, 400);
      if (busy.has(w)) return json({ error: "Your helper is still on the last one." }, 409);
      busy.add(w);
      try {
        const look = browser.identity === "you" ? await saviLook(browser) : { text: "" };
        const shot = browser.session ? await browser.shot().catch(() => null) : null;
        if (!look.text && !shot) return json({ error: "Open your build room first, so I can see what Savi did." }, 400);
        const sent = readConv(w).messages.flatMap((m) => (m.cards || []).filter((x) => x.kind === "savi" && x.state === "sent").map((x) => x.text)).slice(-6);
        // the game's script log, when our agent builds this game (any standing reads it)
        let logs = "";
        const mine = p && (p.me.worlds || []).find((x) => gameAddr(x.address) === w);
        if (mine) { const r = await spawnApi(`/api/sdk/v1/${encodeURIComponent(mine.worldId)}/agent/logs`, {}, c.T).catch(() => null); if (r && r.status === 200) logs = JSON.stringify(r.body).slice(0, 4000); }
        let out;
        try { out = await checkWork({ key: state.keys.ANTHROPIC_API_KEY || "", prompt: checkPrompt({ game: w, facts: approvedFacts(w), savi: look.text, sent, logs }), screenshot: shot }); }
        catch (e) { return json({ error: claudeTrouble(e) }, 502); }
        const cards = [...out.toSavi.slice(0, 2).map((t) => makeCard("savi", t)), ...out.remember.slice(0, 2).map((t) => makeCard("remember", t))].filter((x) => x.text);
        const msg = pushMessage(w, { role: "check", text: out.summary, findings: out.findings.slice(0, 12), cards, model: out.model, usage: out.usage });
        return json({ msg });
      } finally { busy.delete(w); }
    },
    // only your tap on a card sends to Savi: the command deck has no tool for this
    "/api/studio/savi": async (c) => {
      const w = gameAddr(c.body.world);
      let text = "";
      updateCard(w, String(c.body.cardId), (x) => { if (x.kind !== "savi") throw fail(400, "That card isn't a message for Savi."); text = String(c.body.text ?? x.text).trim().slice(0, 1500); });
      if (!text) return json({ error: "The message is empty." }, 400);
      const r = await saviSend(browser, text);
      if (r.ok) updateCard(w, String(c.body.cardId), (x) => { x.text = text; x.state = "sent"; x.sentAt = Date.now(); });
      // not sent is an answer, not a failure: the window shows why, and offers the copy
      return json({ ...r, text });
    },
    "/api/studio/card": async (c) => {
      const w = gameAddr(c.body.world), cid = String(c.body.cardId);
      if (c.body.action === "dismiss") return json(updateCard(w, cid, (x) => { x.state = "dismissed"; }));
      if (c.body.action === "keep") {
        let t = ""; updateCard(w, cid, (x) => { if (x.kind !== "remember") throw fail(400, "Only a suggested fact can be kept."); t = String(c.body.text ?? x.text); });
        const f = canonOp(w, { op: "add", text: t, by: "helper" });
        return json({ card: updateCard(w, cid, (x) => { x.state = "kept"; x.text = f.text; x.factId = f.id; }), canon: canonFor(w) });
      }
      return json({ error: "action is keep or dismiss" }, 400);
    },
    "/api/canon": async (c) => {
      const w = gameAddr(c.body.world || c.q.get("world"));
      if (c.req.method !== "POST") return json(canonFor(w));
      const fact = canonOp(w, { op: c.body.op, id: c.body.id, text: c.body.text, scope: c.body.scope === "studio" ? "studio" : "game" });
      return json({ fact, canon: canonFor(w) });
    },
  };
};
