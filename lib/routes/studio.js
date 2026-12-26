// The studio: your helper on the left, your build room with Savi in the middle. A game is named by its address
// (@owner/slug): yours may not be one our agent builds.
import { spawnApi } from "../spawn.js";
import { ask } from "../systems.js";
import { NAMES, think } from "../brains.js";
import { allClear, approvedFacts, canonFor, canonOp, checkPrompt, freeCheckPrompt, helperPrompt, makeCard, parseCheck, parseHelper, pushMessage, readConv, saviLook, saviSend, updateCard } from "../studio.js";
import { checkWork, claudeTrouble, DEEP_MODEL, MODEL as CHECK_MODEL } from "../claude.js";
import { fail, gameAddr, json } from "../http.js";
import { state } from "../state.js";

const keyReady = () => !!(state.keys.ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY);
// the free pass: the router's cheap tier, then Ollama on this PC; the first answer that parses as a check
async function freeCheck(prompt) {
  for (const brain of ["gruda", "forge", "ollama"]) {
    const r = await ask(brain, prompt, state.keys, { tier: "cheap" }).catch(() => null);
    const out = r && r.status >= 200 && r.status < 300 ? parseCheck(r.text) : null;
    if (out) return { ...out, model: `free: ${brain}${r.model ? ` (${r.model})` : ""}`, free: true };
  }
  return null;
}

export default ({ browser }) => {
  const busy = new Set(); // games whose helper is answering or checking right now
  return {
    "/api/studio": async (c) => {
      const w = gameAddr(c.q.get("world")), p = c.p;
      return json({ world: w, canon: canonFor(w), messages: readConv(w).messages, browser: browser.status(), busy: busy.has(w),
        claude: { ready: keyReady(), model: CHECK_MODEL, deepModel: DEEP_MODEL },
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
        // auto: the first AI service that answers (the one that answered last goes first)
        const prefer = ["auto", "gruda", "forge", "ollama", "legion", "hermes"].includes(c.body.brain) ? c.body.brain : "auto";
        let r, brain = prefer;
        try { r = await think(helperPrompt({ name, game: w, facts: approvedFacts(w), savi: look.text, history, text }), { prefer, keys: state.keys, tier: "balanced" }); brain = r.brain; }
        catch (e) { r = { status: 0, text: "", why: e.message }; }
        const ok = r.status >= 200 && r.status < 300 && r.text;
        const { say, cards } = ok ? parseHelper(r.text) : { say: `I couldn't think just now (${r.why || "no AI answered"}). Try again in a moment.`, cards: [] };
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
        // auto: free pass first, the paid checker only when it isn't a clean all-clear (with a key, or whatever sign-in the SDK finds on this PC); deep: Opus at once; free: never paid
        const mode = ["auto", "deep", "free"].includes(c.body.mode) ? c.body.mode : "auto";
        const args = { game: w, facts: approvedFacts(w), savi: look.text, sent, logs };
        let out = null;
        if (mode !== "deep" && look.text) out = await freeCheck(freeCheckPrompt(args));
        const paid = mode === "deep" || (mode === "auto" && !allClear(out));
        if (paid) {
          try { out = await checkWork({ key: state.keys.ANTHROPIC_API_KEY || "", prompt: checkPrompt(args), screenshot: shot, deep: mode === "deep" }); }
          catch (e) { if (!out) return json({ error: claudeTrouble(e) }, 502); out.note = `The paid checker couldn't run (${claudeTrouble(e)}), so this is the free pass only.`; }
        }
        if (!out) return json({ error: look.text ? "The free checkers (GRUDA router, Ollama) didn't answer, and there's no Anthropic key for the paid one." : "I can't read Savi's chat, and a free check needs it. Open your build room, or add an Anthropic key for a check from the screenshot." }, 502);
        const cards = [...out.toSavi.slice(0, 2).map((t) => makeCard("savi", t)), ...out.remember.slice(0, 2).map((t) => makeCard("remember", t))].filter((x) => x.text);
        const msg = pushMessage(w, { role: "check", text: out.summary, findings: out.findings.slice(0, 12), cards, model: out.model, usage: out.usage, free: !!out.free, ...(out.note ? { note: out.note } : {}) });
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
