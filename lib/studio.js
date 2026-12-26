// The Studio: your helper (our agent) in a chat on the left, your game's build room with Savi in the middle.
//   - What we agreed: facts about a game that YOU approved. The helper treats them as the truth, writes Savi's
//     instructions from them, and checks Savi's work against them. A fact the helper suggests waits for your Keep.
//   - Savi talks with people only (Spawn's rule: an agent's token is refused). So the helper never talks to her
//     itself: it writes each message for her as a card, and only your tap on "Send to Savi" types it into her box,
//     in the build room where you are signed in as you.
//   - Chat thinks with the free router; "Check Savi's work" is Grudge's checker, on your own Anthropic key (paid per use).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { WORKER_DIR } from "./vault.js";

// read when used, so tests can point the studio at a temp folder (SPAWN_STUDIO_HOME)
const home = () => process.env.SPAWN_STUDIO_HOME || WORKER_DIR;
const DIR = () => join(home(), "studio");
const CANON = () => join(home(), "canon.json");
const id = () => randomBytes(5).toString("hex");
const clean = (s, n = 1200) => String(s ?? "").replace(/\r/g, "").trim().slice(0, n);
export const worldKey = (w) => String(w || "").replace(/[^A-Za-z0-9_@.-]/g, "_").slice(0, 80) || "none";

// ---------- what we agreed (canon): per game, plus studio-wide facts every game shares ----------
export function readCanon() {
  try { const c = JSON.parse(readFileSync(CANON(), "utf8")); return { studio: c.studio || [], worlds: c.worlds || {} }; } catch { return { studio: [], worlds: {} }; }
}
function writeCanon(c) { mkdirSync(home(), { recursive: true }); writeFileSync(CANON(), JSON.stringify(c, null, 2) + "\n"); }
const listOf = (c, world) => world ? ((c.worlds[worldKey(world)] ||= { facts: [] }).facts) : c.studio;
export function canonFor(world) {
  const c = readCanon();
  return { studio: c.studio, game: world ? (c.worlds[worldKey(world)] || { facts: [] }).facts : [] };
}
// the facts the helper and the checker may treat as true: approved ones only, studio-wide first
export function approvedFacts(world) {
  const { studio, game } = canonFor(world);
  return [...studio.filter((f) => f.status === "approved").map((f) => ({ ...f, scope: "studio" })), ...game.filter((f) => f.status === "approved").map((f) => ({ ...f, scope: "game" }))];
}
export function canonOp(world, { op, id: fid, text, scope, by }) {
  const c = readCanon();
  if (op === "add" && scope !== "studio" && !world) throw Object.assign(new Error("Pick a game first."), { status: 400 });
  const where = scope === "studio" ? c.studio : listOf(c, world);
  const find = () => { for (const l of [c.studio, ...Object.values(c.worlds).map((w) => w.facts)]) { const f = l.find((x) => x.id === fid); if (f) return [l, f]; } return [null, null]; };
  const now = new Date().toISOString();
  if (op === "add") {
    const t = clean(text, 400);
    if (!t) throw Object.assign(new Error("Write the fact first."), { status: 400 });
    if (where.some((f) => f.text.toLowerCase() === t.toLowerCase())) throw Object.assign(new Error("That fact is already on the list."), { status: 409 });
    // a fact you write is approved by you; one the helper suggests waits for your Keep
    const f = { id: id(), text: t, status: scope === "proposed" ? "proposed" : "approved", by: scope === "proposed" || by === "helper" ? "helper" : "you", at: now, ...(scope === "proposed" ? {} : { approvedAt: now }) };
    (scope === "proposed" ? listOf(c, world) : where).push(f);
    writeCanon(c); return f;
  }
  const [list, f] = find();
  if (!f) throw Object.assign(new Error("No such fact."), { status: 404 });
  if (op === "approve") { f.status = "approved"; f.approvedAt = now; }
  else if (op === "edit") { const t = clean(text, 400); if (!t) throw Object.assign(new Error("A fact can't be empty."), { status: 400 }); f.text = t; f.status = "approved"; f.approvedAt = now; f.by = "you"; }
  else if (op === "remove") list.splice(list.indexOf(f), 1);
  else throw Object.assign(new Error("op is add, approve, edit or remove"), { status: 400 });
  writeCanon(c); return f;
}

// ---------- the conversation with the helper, one per game ----------
const convFile = (world) => join(DIR(), worldKey(world) + ".json");
export function readConv(world) { try { return JSON.parse(readFileSync(convFile(world), "utf8")); } catch { return { messages: [] }; } }
export function writeConv(world, conv) {
  mkdirSync(DIR(), { recursive: true });
  conv.messages = conv.messages.slice(-200);
  writeFileSync(convFile(world), JSON.stringify(conv, null, 2) + "\n");
}
export function pushMessage(world, m) { const c = readConv(world); const msg = { id: id(), at: Date.now(), ...m }; c.messages.push(msg); writeConv(world, c); return msg; }
export function updateCard(world, cardId, fn) {
  const c = readConv(world);
  for (const m of c.messages) for (const card of m.cards || []) if (card.id === cardId) { fn(card, m); writeConv(world, c); return card; }
  throw Object.assign(new Error("That card is gone."), { status: 404 });
}

export const makeCard = (kind, text) => ({ id: id(), kind, text: clean(text, kind === "savi" ? 1500 : 400), state: "waiting" });

// ---------- the helper's words: a reply, plus cards in tags ----------
// <to-savi>…</to-savi> a message for Savi (waits for your Send); <remember>…</remember> a fact to approve
export function parseHelper(text) {
  const raw = String(text || "");
  const cards = [];
  const grab = (s, tag, kind) => s.replace(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "gi"), (_, body) => {
    const t = clean(body, kind === "savi" ? 1500 : 400);
    if (t && !cards.some((c) => c.kind === kind && c.text === t)) cards.push({ id: id(), kind, text: t, state: "waiting" });
    return "";
  });
  // a stray tag with no partner (a model cut short): keep its words in the reply, drop the tag
  const say = grab(grab(raw, "to-savi", "savi"), "remember", "remember").replace(/<\/?(to-savi|remember)>/gi, "").replace(/\n{3,}/g, "\n\n").trim();
  return { say: say || (cards.length ? "Here's what I'd do next." : "…"), cards: cards.slice(0, 4) };
}

export function helperPrompt({ name, game, facts, savi, history, text }) {
  const factLines = facts.length ? facts.map((f) => `- ${f.text}`).join("\n") : "(none yet: help the person decide the first few, and suggest them with <remember>)";
  const past = history.slice(-12).map((m) => m.role === "you" ? `Person: ${m.text}` : m.role === "helper" ? `${name}: ${m.text}${(m.cards || []).filter((c) => c.kind === "savi").map((c) => `\n[message for Savi${c.state === "sent" ? ", sent" : ""}: ${c.text}]`).join("")}` : m.role === "check" ? `[check of Savi's work: ${m.text}]` : "").filter(Boolean).join("\n");
  return `You are ${name}, a friendly helper inside the Spawn app, building the game "${game || "(no game picked yet)"}" with the person.
The person may never have used a computer helper or an AI before. Talk in short, warm, plain sentences. No jargon, no long lists.

How the work is split:
- Savi is Spawn's builder inside the game. She makes the changes. You never change the game yourself.
- You help the person decide what they want, write clear instructions for Savi, and keep Savi honest against the facts the person approved.
- The person sends your messages to Savi themselves, with a button. Never say you sent something.

The facts the person approved (the truth for this game; never contradict them; if the person asks for something that conflicts, say which fact it breaks and ask which should win):
${factLines}

What Savi's chat in the game shows right now:
${savi ? savi.slice(-2500) : "(the build room isn't open, or Savi hasn't said anything yet)"}

Answer the person first. Then, only if Savi should do something, add ONE message for her between <to-savi> and </to-savi>: one clear task, written to Savi, naming the approved facts it depends on.
If the person decided something that should stay true about the game (a name, a rule, a look, a story beat), suggest it between <remember> and </remember> (one fact each, at most two).
Never claim Savi did something unless her chat above shows it.

${past ? past + "\n" : ""}Person: ${clean(text, 2000)}
${name}:`;
}

// ---------- Savi, in the build room the smart browser shows (signed in as you) ----------
// Savi's message box carries aria-label "message Savi" (Spawn's own label); her rail button is rail-savi-portrait
// and Tab opens her. Found by its label, never by position.
const FIND = `(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 40 && r.height > 12 && s.visibility !== "hidden" && s.display !== "none" && +s.opacity > 0.05; };
  const label = (el) => [el.getAttribute("aria-label"), el.getAttribute("placeholder"), el.getAttribute("aria-description"), el.getAttribute("data-testid")].join(" ").toLowerCase();
  const boxes = [...document.querySelectorAll('textarea, [contenteditable="true"], [contenteditable=""], input[type="text"]')].filter((el) => vis(el) && /savi/.test(label(el) + " " + (el.closest("[data-savi-composer],[data-composer],[class*=savi i],[id*=savi i]") ? "savi" : "")));
  const box = boxes[0] || null;
  document.querySelectorAll("[data-saw-savi]").forEach((e) => e.removeAttribute("data-saw-savi"));
  let panel = null, text = "";
  if (box) {
    box.setAttribute("data-saw-savi", "box");
    for (let p = box.parentElement; p && p !== document.body; p = p.parentElement) { if ((p.innerText || "").length > 160) { panel = p; break; } }
    text = panel ? (panel.innerText || "").slice(-6000) : "";
  }
  const r = box && box.getBoundingClientRect();
  const rail = [...document.querySelectorAll('[data-testid="rail-savi-portrait"]')].find(vis);
  const rr = rail && rail.getBoundingClientRect();
  return { found: !!box, x: r ? r.left + r.width / 2 : 0, y: r ? r.top + Math.min(r.height / 2, 20) : 0, draft: box ? (box.value ?? box.innerText ?? "").trim() : "", text,
    rail: rr ? { x: rr.left + rr.width / 2, y: rr.top + rr.height / 2 } : null, signedOut: /sign in|log in/i.test(document.body.innerText.slice(0, 3000)) && !box, url: location.href };
})()`;
const evaluate = async (browser, expression) => {
  const r = await browser.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error("the page refused the look");
  return r.result && r.result.value;
};
export async function saviLook(browser) {
  if (!browser.ws || !browser.session) return { found: false, off: true, text: "" };
  return (await evaluate(browser, FIND).catch(() => null)) || { found: false, text: "" };
}
// open Savi if she's closed: her rail button, else Tab
async function openSavi(browser, look) {
  if (look.rail) await browser.clickAt(look.rail.x, look.rail.y);
  else { await browser.clickAt(640, 400); await browser.key("Tab"); }
  for (let i = 0; i < 10; i++) { await Bun.sleep(400); const l = await saviLook(browser); if (l.found) return l; }
  return saviLook(browser);
}
export async function saviSend(browser, text) {
  if (!browser.ws || !browser.session) return { ok: false, why: "The build room isn’t open yet. Press “Open my build room” first, or copy the message and paste it to Savi yourself.", copy: true };
  if (browser.identity !== "you") return { ok: false, why: "The game view isn't signed in as you, and Savi only talks with people. Open your build room as you first." };
  let look = await saviLook(browser);
  if (!look.found) look = await openSavi(browser, look);
  if (!look.found) return { ok: false, why: look.signedOut ? "You aren't signed in to Spawn in the game view yet. Sign in there first." : "I couldn't find Savi's message box on this page.", copy: true };
  if (look.draft) return { ok: false, why: "Savi's box already has words in it. Send or clear those first, so I don't type over them." };
  const before = look.text.length;
  await browser.clickAt(look.x, look.y);
  await browser.send("Runtime.evaluate", { expression: `document.querySelector("[data-saw-savi=box]")?.focus()` });
  await browser.typeText(text);
  await browser.key("Enter");
  // sent when the box empties and her chat grew
  for (let i = 0; i < 12; i++) {
    await Bun.sleep(500);
    const l = await saviLook(browser);
    if (l.found && !l.draft && (l.text.length > before || l.text.includes(text.slice(0, 40)))) return { ok: true };
  }
  const l = await saviLook(browser);
  return l.draft ? { ok: false, why: "The message is in Savi's box but didn't go. Press Enter in her box to send it." } : { ok: true, unsure: true };
}

// ---------- the check: Grudge's checker reads Savi's chat and the screen, against the approved facts ----------
export function checkPrompt({ game, facts, savi, sent, logs }) {
  return `You check the work of Savi, an AI that builds a browser game called "${game}" on Spawn, for a person who may be new to computers.
The person approved these facts about the game. They are the truth:
${facts.length ? facts.map((f, i) => `${i + 1}. ${f.text}`).join("\n") : "(none approved yet)"}

What the person asked Savi to do (most recent last):
${sent.length ? sent.map((s) => `- ${s}`).join("\n") : "(nothing sent from this app yet)"}

Savi's chat as the build room shows it (her own account of what she did):
${savi ? savi.slice(-6000) : "(not readable: rely on the screenshot)"}
${logs ? `\nThe game's script log (errors name the files):\n${logs.slice(-3000)}\n` : ""}
The screenshot is the build room right now.

Judge what Savi did and what the screen shows against each approved fact and each request. Only report what you can see in the chat, the log or the screenshot; say "unclear" when you can't tell. Be fair: say what matches as well as what doesn't.
Write the summary in two short, plain sentences for a beginner. Write any correction as a message to Savi, one clear task each, naming the fact it restores. Suggest at most two new facts only if the person clearly decided them.`;
}

// ---------- the free first pass: the same check on a free text model (router or Ollama), before anything paid ----------
// A free model can't see the screenshot, so it may only clear what Savi's chat and the log show. Its answer counts as a
// clean all-clear only when it parses, every finding matches, and it has no message for Savi; anything else goes on to
// the paid checker (when there is a key).
export function freeCheckPrompt(args) {
  return `${checkPrompt(args).replace("The screenshot is the build room right now.\n", "")}
You can't see the screen. Mark anything that needs the screen to judge as "unclear".
Answer with JSON only, no other words, in exactly this shape:
{"summary": "…", "findings": [{"verdict": "matches|conflicts|unclear", "what": "…", "fact": "…"}], "toSavi": ["…"], "remember": ["…"]}`;
}
const VERDICTS = new Set(["matches", "conflicts", "unclear"]);
const strings = (x, n) => (Array.isArray(x) ? x : []).filter((s) => typeof s === "string" && s.trim()).map((s) => clean(s, 600)).slice(0, n);
// the free model's answer as a check, or null when it isn't one
export function parseCheck(text) {
  const raw = String(text || "").replace(/^[\s\S]*?```(?:json)?\s*([\s\S]*?)```[\s\S]*$/i, "$1");
  const a = raw.indexOf("{"), b = raw.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  let j;
  try { j = JSON.parse(raw.slice(a, b + 1)); } catch { return null; }
  if (!j || typeof j.summary !== "string" || !j.summary.trim() || !Array.isArray(j.findings)) return null;
  // cleared on the whole answer, before anything is dropped or cut for show: one conflict past the twelfth finding, a
  // verdict that isn't one, or a malformed message for Savi means it isn't an all-clear
  const good = (f) => !!f && f.verdict === "matches" && typeof f.what === "string" && !!f.what.trim();
  const clear = j.findings.length > 0 && j.findings.every(good) && Array.isArray(j.toSavi) && j.toSavi.length === 0;
  const findings = j.findings.filter((f) => f && VERDICTS.has(f.verdict) && typeof f.what === "string" && f.what.trim())
    .map((f) => ({ verdict: f.verdict, what: clean(f.what, 600), fact: clean(f.fact, 600) }))
    .sort((x, y) => (x.verdict === "matches") - (y.verdict === "matches")).slice(0, 12); // what doesn't match first
  return { summary: clean(j.summary, 800), clear, findings, toSavi: strings(j.toSavi, 4), remember: strings(j.remember, 4) };
}
// a clean all-clear from the free pass: something was checked, all of it matches, nothing to tell Savi
export const allClear = (c) => !!c && c.clear !== false && c.findings.length > 0 && c.findings.every((f) => f.verdict === "matches") && !c.toSavi.length;
