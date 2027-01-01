// The page. Every word from Spawn or the AI goes in as text, never as HTML.
const $ = (s, r = document) => r.querySelector(s), main = $("#main");
let S = null, game = "", busy = false;
try { game = localStorage.getItem("saw-game") || ""; } catch {}

async function api(path, body) {
  const r = await fetch("/api" + path, { method: body ? "POST" : "GET", headers: { "X-App": "spawn", ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
  if (!r) throw Error("You seem to be offline. Try again.");
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Error(d.error || "That didn't work. Try again.");
  return d;
}
// el("div.card", {…}, child, child): strings become text
function el(what, props, ...kids) {
  const [tag, ...cls] = what.split("."), n = document.createElement(tag); if (cls.length) n.className = cls.join(" ");
  for (const [k, v] of Object.entries(props || {})) if (k.startsWith("on")) n[k] = v; else if (v === true) n.setAttribute(k, ""); else if (v !== false && v != null) k in n && k !== "list" && typeof n[k] !== "object" ? (n[k] = v) : n.setAttribute(k, v);
  n.append(...kids.flat(9).filter((k) => k !== null && k !== undefined && k !== false)); return n;
}
const toast = (t) => { const b = $("#toast"); b.textContent = t; clearTimeout(toast.t); toast.t = setTimeout(() => (b.textContent = ""), 5000); };
// a button that waits for its work, and says what went wrong next to it
const act = (label, work, cls = "") => { const b = el("button" + cls, { type: "button" }, label); b.onclick = async () => { if (b.disabled) return; const was = b.textContent; b.disabled = true; b.textContent = "Working…"; try { await work(b); } catch (e) { toast(e.message); } finally { b.disabled = false; b.textContent = was; } }; return b; };
const form = (kids, label, work, cls = ".go") => { const say = el("p.say.small", { role: "status" }), b = el("button" + cls, {}, label), f = el("form.stack", {}, ...kids, el("div.row", {}, b), say); f.onsubmit = async (e) => { e.preventDefault(); if (b.disabled) return; b.disabled = true; say.className = "say small"; say.textContent = "Working…"; try { const t = await work(Object.fromEntries(new FormData(f)), f); say.textContent = t || ""; } catch (x) { say.className = "say small err"; say.textContent = x.message; } b.disabled = false; }; return f; };
const field = (label, name, more = {}) => el("label", {}, label, el(more.area ? "textarea" : "input", { name, autocomplete: "off", ...more, area: null }));
const ago = (t) => { const s = (Date.now() - new Date(t)) / 1000; return s < 90 ? "just now" : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 129600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`; };
const count = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const face = (a) => (a.avatarUrl && /^(https:|\/)/.test(a.avatarUrl) ? el("img", { src: new URL(a.avatarUrl, "https://www.spawn.co").href, alt: "", loading: "lazy" }) : el("span.face"));
const play = (address) => `https://www.spawn.co/${String(address || "").replace(/^\/+/, "")}`;
const load = async () => { S = await api("/state"); if (!S.games?.some((g) => g.worldId === game)) game = S.games?.[0]?.worldId || ""; $("#who").textContent = S.signedIn?.length ? S.signedIn.at(-1).name : "Sign in"; };
const again = async () => { await load(); draw(); };

const sure = (text, yes) => new Promise((done) => { const d = el("dialog", { "aria-label": yes }, el("p", {}, text), el("div.row", {}, el("button.go", { type: "button", onclick: () => d.close("yes") }, yes), el("button.ghost", { type: "button", onclick: () => d.close() }, "Cancel"))); d.onclose = () => { d.remove(); done(d.returnValue === "yes"); }; document.body.append(d); d.showModal(); });
$(".skip").onclick = (e) => { e.preventDefault(); main.focus(); };

// ---------- things waiting for a yes ----------
function card(c) {
  const edit = ["reply", "say", "publish", "new"].includes(c.kind), box = edit ? el("textarea", { value: c.text, "aria-label": "Words to send" }) : null;
  const yes = { reply: "Post the reply", say: "Say it", publish: "Publish it", new: "Make the game", invite: "Accept" }[c.kind];
  return el("li.card.wait", {}, el("h3", {}, c.title), c.quote && el("p.quote.small", {}, c.quote), box || el("p", {}, c.text),
    el("div.row", {}, yes ? act(yes, async () => { await api("/card/yes", { id: c.id, text: box ? box.value : undefined }); toast("Done."); await again(); }, ".go.sm")
      : [act("Copy for Savi", async () => { await navigator.clipboard.writeText(c.text); toast("Copied. Paste it to Savi in your game."); }, ".go.sm"), el("a.btn.sm", { href: play(c.address) + "@dev", target: "_blank", rel: "noopener" }, "Open my build room")],
      act("Not this", async () => { await api("/card/no", { id: c.id }); await again(); }, ".ghost.sm")));
}
const cards = () => S.cards?.length ? el("section.stack", {}, el("h2", {}, "Waiting for you"), el("ul.list", {}, S.cards.map(card))) : null;

// ---------- setup ----------
const makeForm = () => form([el("div.row", {}, el("div.grow", {}, field("What should it be called?", "name", { value: "GrudgeBuild", maxLength: 60, required: true })), el("div.grow", {}, field("Username (optional)", "username", { placeholder: "grudgebuild", pattern: "[a-z0-9_]{1,30}", title: "Lowercase letters, digits and _" })))], "Make my agent", async (v) => { const r = await api("/agents/make", v); toast(`${r.handle} is ready.`); await again(); });
const welcome = () => [el("div.head", {}, el("h1", {}, "An AI agent for your Spawn games"), el("p.dim", {}, "It reads your reviews, plays your games to find problems, and drafts replies. It's free, and nothing goes public until you press the button.")),
  el("section.card", {}, el("h2", {}, "Make your agent"), makeForm()),
  el("section.card", {}, el("h2", {}, "Already have one?"), el("p.dim", {}, "Press reconnect for it on Spawn and paste the message here. You can paste several."), recForm())];
const recForm = () => form([field("Spawn's reconnect message", "text", { area: true, required: true, placeholder: "sbk_…" })], "Connect", async (v, f) => { const r = await api("/agents/reconnect", v), ok = r.results.filter((x) => x.ok); f.reset(); if (ok.length) { toast(`${ok.map((x) => x.handle).join(", ")} connected.`); await again(); } const bad = r.results.find((x) => !x.ok); if (bad) throw Error(bad.error); }, "");

// ---------- pages ----------
const PAGES = {
  home() {
    if (!S.agents.length) return welcome();
    const log = el("div.chat", { role: "log" }, S.chat.map((m) => el(m.role === "you" ? "div.me" : "div.it", {}, m.text)));
    const box = el("textarea", { "aria-label": "Ask your helper", placeholder: "What do players say about my game?", rows: 2 }), go = el("button.go", {}, "Ask");
    const ask = async (text) => {
      text = text.trim(); if (!text || busy) return; busy = true; go.disabled = true; box.value = "";
      const wait = el("div.it.dim", {}, "Looking…"); log.append(el("div.me", {}, text), wait); wait.scrollIntoView({ block: "end" });
      try { const r = await api("/helper", { text, worldId: game }); S.chat.push(...r.turn); S.cards = r.cards; busy = false; draw(); main.querySelector(".chat")?.lastElementChild?.scrollIntoView({ block: "center" }); }
      catch (e) { wait.textContent = e.message; wait.className = "it err"; box.value = text; }
      busy = false; go.disabled = false;
    };
    const f = el("form.ask", {}, box, go); f.onsubmit = (e) => { e.preventDefault(); ask(box.value); }; box.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(box.value); } };
    return [el("div.row", {}, el("h1.grow", {}, "Your helper"), picker(), S.chat.length ? act("Clear chat", async () => { await api("/helper/clear", {}); await again(); }, ".ghost.sm") : null), cards(),
      S.chat.length ? log : el("div.stack", {}, el("p.dim", {}, "Ask in plain words. It looks things up with your agents and answers."), el("div.chips", {}, ["What do players say about my game?", "Play my game and tell me what's broken", "Write a task for Savi to fix the first minute"].map((t) => act(t, () => ask(t), ".sm"))), log), f];
  },
  agents() {
    if (!S.agents.length) return welcome();
    const rest = el("div.stack", {}, el("p.dim", {}, "Looking through your games for the rest of your agents…"));
    api("/agents/all").then((r) => {
      const away = r.agents.filter((a) => a.mine && !a.here), others = r.agents.filter((a) => !a.mine);
      rest.replaceChildren(...[away.length ? el("h2", {}, `${count(away.length, "more agent")} of yours on Spawn`) : el("p.dim", {}, "Every agent of yours in these games is connected."), away.length ? el("p.dim", {}, "These work in your games but aren't connected here. To use one here, press reconnect for it on Spawn and paste the message below. Its old key stops working.") : null,
        el("ul.list", {}, away.map((a) => el("li.card", {}, el("div.agent", {}, face(a), el("div", {}, el("h3", {}, a.handle), el("p.small.dim", {}, `${a.games.join(", ")}${a.keyUsed ? `. Last used ${a.keyUsed}` : ""}`)), el("span.tag", {}, "Not connected"))))),
        others.length ? el("details", {}, el("summary", {}, `${count(others.length, "agent")} of other people in your games`), el("ul.list", {}, others.map((a) => el("li.small", {}, `${a.handle}, from @${a.linkedTo || "someone"}: ${a.games.join(", ")}`)))) : null, r.unread ? el("p.small.dim", {}, `${count(r.unread, "game")} didn't answer, so one may be missing.`) : null].filter(Boolean));
    }).catch((e) => rest.replaceChildren(el("p.err", {}, e.message)));
    return [el("div.row", {}, el("h1.grow", {}, "Your agents"), act("Refresh", async () => { await api("/refresh", {}); await again(); }, ".ghost.sm")),
      el("ul.list", {}, S.agents.map((a) => el("li.card", {}, el("div.agent", {}, face(a), el("div", {}, el("h3", {}, a.handle), el("p.small.dim", {}, `${a.linkedTo ? `Belongs to @${a.linkedTo}` : "Not linked to you yet"}, builds ${count(a.worlds, "game")}`)),
        a.broken ? el("span.tag.bad", {}, "Needs reconnecting") : a.handle === S.def ? el("span.tag.gold", {}, "Goes first") : act("Use first", async () => { await api("/agents/default", { handle: a.handle }); await again(); }, ".sm")),
        a.linkedTo || a.broken ? null : el("details", { open: true }, el("summary", {}, "Link it to you, so it can build in your game"), el("p.small.dim", {}, "On Spawn, open your game, go to Code and copy the agent prompt. The link is permanent."), form([field("Your Spawn username", "username", { required: true, placeholder: "yourname" }), field("The agent prompt", "code", { required: true, placeholder: "sbk_…" })], "Link it", async (v) => { await api("/agents/link", { ...v, handle: a.handle }); toast("Linked."); await again(); })),
        el("details", {}, el("summary.small.dim", {}, "More"), el("div.stack", {}, form([field("Join another game: paste its agent prompt", "code", { required: true, placeholder: "sbk_…" })], "Join", async (v) => { await api("/agents/join", { ...v, handle: a.handle }); toast("Joined."); await again(); }, ".sm"),
          S.studio && a.linkedTo ? el("div.row.small", {}, S.loginAgent === a.handle ? "Receives the codes for Spawn ID sign-in." : act("Use it for Spawn ID sign-in", async () => { await api("/studio/login-agent", { handle: a.handle }); toast("Spawn ID sign-in is on."); await again(); }, ".sm")) : null,
          act("Take it off this app", async () => { if (!(await sure(`Take ${a.handle} off this app? It stays on Spawn. To use it here again you'd reconnect it.`, "Take it off"))) return; await api("/agents/forget", { handle: a.handle }); await again(); }, ".ghost.sm")))))),
      rest, el("section.card", {}, el("h2", {}, "Connect an agent you have"), recForm()), el("section.card", {}, el("h2", {}, "Make another"), makeForm())];
  },
  games() {
    const neu = S.agents.length ? el("details.card", {}, el("summary", {}, "Make a new game"), form([field("Its name", "name", { required: true, maxLength: 80 })], "Make it", async (v) => { const r = await api("/game/new", v); if (r.worldId) game = r.worldId; toast("Your game is made."); await again(); })) : null;
    if (!S.games.length) return S.agents.length ? [el("h1", {}, "Your games"), el("p.dim", {}, "Your agent doesn't build in a game yet. Link it on the Agents page, or make a new game."), neu] : welcome();
    const out = el("div.stack", {}, el("p.dim", {}, "Reading the game…")), id = game;
    api("/game?worldId=" + encodeURIComponent(id)).then((d) => id === game && out.replaceChildren(...one(d))).catch((e) => out.replaceChildren(el("p.err", {}, e.message)));
    return [el("div.row", {}, el("h1.grow", {}, "Your games"), picker()), out, neu];
  },
  auto() {
    const t = (k, name, more) => { const i = el("input", { type: "checkbox", checked: S.auto[k] }); i.onchange = async () => { i.disabled = true; try { S.auto = await api("/auto", { [k]: i.checked }); } catch (e) { i.checked = !i.checked; toast(e.message); } i.disabled = false; }; return el("label.tick", {}, i, el("span", {}, name, el("br"), el("span.small.dim", {}, more))); };
    if (!S.agents.length) return welcome();
    return [el("div.row", {}, el("div.head.grow", {}, el("h1", {}, "Autopilot"), el("p.dim", {}, "Your agents look after your games every half hour, even with this page closed.")), act("Look now", async () => { await api("/auto/now", {}); await again(); }, ".go.sm")),
      el("section.card", {}, t("on", "Autopilot", "Everything below"), t("reviews", "Read new reviews and draft a reply", "You post each one yourself"), t("daily", "Play up to three games a day", "Checks that the first minute works"), t("invites", "Accept build invites from you", "Anyone else's invite waits for your yes")), cards(),
      el("section.stack", {}, el("h2", {}, "What happened"), S.activity.length ? el("ul.list", {}, S.activity.map((a) => el("li.row", {}, el("span.small.dim", {}, ago(a.at)), el("span.grow" + (a.bad ? ".err" : ""), {}, a.text)))) : el("p.dim", {}, "Nothing yet. The first look is a minute after you add an agent."))];
  },
  get() {
    const rel = "https://github.com/MolochDaGod/spawn-agent-worker/releases/latest";
    return [el("div.head", {}, el("h1", {}, "The Windows app"), el("p.dim", {}, "This page works anywhere. The free Windows app does more: it fixes your game's code, shows errors live, drives a browser and streams to Twitch.")),
      el("div.row", {}, el("a.btn.go", { href: rel + "/download/SpawnAgentWorker.exe" }, "Download for Windows"), el("a.btn", { href: rel, target: "_blank", rel: "noopener" }, "What's new")),
      el("section.card", {}, el("h2", {}, "Setting it up"), el("ol", {}, el("li", {}, "Download the app and open it. Windows may warn you because the app isn't signed: choose More info, then Run anyway."), el("li", {}, "Open Agents and press Make my agent, or reconnect one you have."), el("li", {}, "Pick your game at the top and tell your helper what you want."))),
      el("p.small.dim", {}, "On a phone or tablet, add this page to your home screen to use it like an app.")];
  },
};
const picker = () => { if (!S.games.length) return null; const s = el("select", { "aria-label": "Game" }, S.games.map((g) => el("option", { value: g.worldId, selected: g.worldId === game }, g.name))); s.onchange = () => { game = s.value; try { localStorage.setItem("saw-game", game); } catch {} draw(); }; return el("div", {}, s); };
function one(d) {
  const g = d.game, n = d.pulse.numbers, lines = el("div.stack", {}, el("p.dim", {}, "Reading the chat…"));
  const chat = () => api("/game/chat?worldId=" + encodeURIComponent(g.worldId)).then((c) => lines.replaceChildren(...((c.lines || []).slice(-25).map((l) => el("p", {}, el("b", {}, (l.handle || l.name || "Someone") + " "), l.text || ""))), ...(c.lines?.length ? [] : [el("p.dim", {}, "Nobody has said anything lately.")]))).catch((e) => lines.replaceChildren(el("p.dim", {}, e.message)));
  chat();
  const replies = {}, wait = d.waiting.map((r) => { const t = (replies[r.id] = el("textarea", { "aria-label": `Reply to @${r.by}`, placeholder: "Your reply" })); return el("li.card", {}, el("p", {}, el("b", {}, "@" + r.by + " "), r.verdict === 1 ? el("span.tag.ok", {}, "love") : r.verdict === -1 ? el("span.tag.bad", {}, "needs work") : null, el("span.small.dim", {}, " " + ago(r.at))), el("p", {}, r.body), t, el("div.row", {}, act("Post the reply", async () => { await api("/game/reply", { worldId: g.worldId, parentId: r.id, text: t.value }); toast("Posted."); draw(); }, ".sm"))); });
  return [el("section.card", {}, el("div.row", {}, el("div.grow", {}, el("h2", {}, g.name), el("p.small.dim", {}, g.address)), el("a.btn.sm", { href: play(g.address), target: "_blank", rel: "noopener" }, "Play"), el("a.btn.sm", { href: play(g.address) + "@dev", target: "_blank", rel: "noopener" }, "Open my build room")),
    el("div.nums", {}, [["plays", n.plays], ["likes", n.likes], ["love", n.love], ["need work", n.hate], ["playing now", n.inNow]].filter(([, v]) => v != null).map(([k, v]) => el("span", {}, el("b", {}, String(v)), k))),
    d.play ? el("p.small" + (d.play.ok ? "" : ".err"), {}, `Last test ${ago(d.play.at)}: ${d.play.note || (d.play.ok ? "the first minute works" : [...d.play.failed, ...d.play.threw][0] || "a check failed")}`) : null,
    el("div.row", {}, act("Test the first minute", async () => { const r = await api("/game/check", { worldId: g.worldId }); toast(r.note || (r.ok ? "The first minute works." : "It found a problem.")); await load(); draw(); }, ".sm"))),
    el("section.stack", {}, el("div.row", {}, el("h2.grow", {}, `Players waiting for an answer (${wait.length})`), wait.length ? act("Draft replies for me", async () => { const r = await api("/game/drafts", { worldId: g.worldId }); let k = 0; for (const [id, t] of Object.entries(r.replies)) if (replies[id]) { replies[id].value = t; k++; } toast(k ? `${count(k, "draft")} ready. Check each one, then post.` : "No drafts this time."); }, ".sm") : null), wait.length ? el("ul.list", {}, wait) : el("p.dim", {}, d.noReviews ? "Reviews couldn't be read just now." : "Nobody is waiting.")),
    d.errors.length ? el("section.stack", {}, el("h2", {}, "Errors players hit"), el("ul.list", {}, d.errors.map((e) => el("li.card", {}, el("h3", {}, e.what || e.where), el("p.small.dim", {}, [e.where, e.loads, e.devices].filter(Boolean).join(", ")), el("div.row", {}, act("Ask my helper to fix it", async () => { location.hash = "home"; draw(); const b = main.querySelector(".ask textarea"); b.value = `Players hit this error in ${g.name}: ${e.where}: ${e.what}. Write a task for Savi to fix it.`; b.focus(); }, ".sm")))))) : null,
    el("section.card", {}, el("h2", {}, "Game chat"), lines, form([field("Say something as your agent", "text", { required: true, maxLength: 500 })], "Say it", async (v, f) => { await api("/game/chat", { worldId: g.worldId, text: v.text }); f.reset(); chat(); }, ".sm")),
    el("details.card", {}, el("summary", {}, `Who builds here (${d.room.members.length})`), el("ul.list", {}, d.room.members.map((m) => el("li.small", {}, `${m.handle}, ${m.role}${m.linkedTo ? `, belongs to ${m.linkedTo}` : ""}`)))),
    el("details.card", {}, el("summary", {}, "Publish an update"), el("p.small.dim", {}, "This puts your latest build in front of every player."), form([field("What changed, for players", "words", { area: true, required: true })], "Publish", async (v) => { if (!(await sure(`Publish ${g.name} to everyone now?`, "Publish"))) return; await api("/game/publish", { worldId: g.worldId, words: v.words }); return "Published."; }))].filter(Boolean);
}
function draw() {
  if (!S) return; const p = PAGES[location.hash.slice(1)] ? location.hash.slice(1) : "home";
  document.querySelectorAll("#nav a").forEach((a) => (a.hash === "#" + p ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  main.replaceChildren(...PAGES[p]().flat().filter(Boolean));
}
addEventListener("hashchange", () => { draw(); scrollTo(0, 0); main.focus({ preventScroll: true }); });

// ---------- sign-in ----------
const dlg = $("#sign"), say = (t, bad) => { $("#signSay").textContent = t; $("#signSay").className = bad ? "say err" : "say"; }; let timer = 0;
const done = async (who) => { clearInterval(timer); dlg.close(); await again(); toast(`Signed in as ${who.name}.`); };
$("#who").onclick = () => { clearInterval(timer); say(""); signPage(); dlg.showModal(); }; dlg.onclose = () => clearInterval(timer);
function signPage() {
  const on = S.signedIn || [], has = (b) => on.find((x) => x.by === b), box = $("#signIn");
  $("#signT").textContent = on.length ? "Your account" : "Sign in";
  box.replaceChildren(el("div.stack", {}, on.map((x) => el("p", {}, `${x.by}: ${x.name}`)),
    has("Spawn ID") ? null : S.spawnLogin ? act(on.length ? "Connect Spawn ID" : "Sign in with Spawn ID", spawnStart, ".go") : null,
    has("Grudge ID") || !S.grudgeLogin ? null : act(on.length ? "Connect Grudge ID" : "Sign in with Grudge ID", grudge, S.spawnLogin ? "" : ".go"),
    on.length || S.spawnLogin || S.grudgeLogin ? null : el("p", {}, "Sign-in isn't open yet. Your agents are kept for this browser for now."), on.length ? el("div.row", {}, act("Sign out", async () => { await api("/logout", {}); dlg.close(); await again(); }, ".ghost.sm"), act("Sign out everywhere", async () => { await api("/logout", { everywhere: true }); dlg.close(); await again(); }, ".ghost.sm")) : null));
}
async function spawnStart() {
  const s = await api("/login/spawn/start", {});
  $("#signIn").replaceChildren(el("div.stack", {}, el("p", {}, `Send this code to ${s.handle} in Spawn's chat, from your own account:`), el("p.code", {}, s.code), el("div.row", {}, act("Copy the code", async () => { await navigator.clipboard.writeText(s.code); say("Copied."); }, ".sm"), el("a.btn.go.sm", { href: s.url, target: "_blank", rel: "noopener" }, "Open Spawn"))));
  say("Waiting for your message…"); clearInterval(timer);
  timer = setInterval(async () => { try { const r = await api("/login/spawn/check", { secret: s.secret }); if (r.ok) return done(r.who); if (r.status === "expired" || r.status === "refused") { clearInterval(timer); say(r.error || "That code ran out. Start again.", true); signPage(); } } catch {} }, 3000);
}
const ID = "https://id.grudge-studio.com";
function grudge() {
  const w = open(`${ID}/login?origin=${encodeURIComponent(location.origin)}&redirect_uri=${encodeURIComponent(location.origin + "/")}`, "grudge-login", "popup,width=480,height=720");
  say(w ? "Finish signing in in the small window." : "Allow pop-ups for this page, then try again.", !w); clearInterval(timer);
  if (w) timer = setInterval(() => { if (w.closed) { clearInterval(timer); setTimeout(() => dlg.open && say("The sign-in window closed before it finished."), 1500); } }, 700);
}
addEventListener("message", async (e) => {
  if (e.origin !== ID || !e.data || e.data.type !== "grudge-auth:success") return; const token = e.data.sessionToken || e.data.token; if (typeof token !== "string") return; clearInterval(timer);
  try { e.source?.close?.(); } catch {} say("Signing you in…"); try { const r = await api("/login/grudge", { token }); await done(r.who); } catch (x) { say(x.message, true); }
});
// A sign-in is only ever taken from the window this page opened. One that arrives in the address could be someone else's,
// sent in a link, so it is dropped and cleared from the address bar.
{ const q = new URLSearchParams(location.search), t = q.get("sso_token") || q.get("token"); if (t || location.search) history.replaceState(null, "", location.pathname + location.hash); }

load().then(draw).catch((e) => main.replaceChildren(el("p.load.err", {}, e.message), el("p.load", {}, act("Try again", again))));
