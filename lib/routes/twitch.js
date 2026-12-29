// Twitch: connect the channel, go live with a game, and turn Spawn Moments into Twitch clips. Only the person's own taps
// start a broadcast: the command deck and Autopilot have no tool for it.
import { rmSync } from "node:fs";
import * as twitch from "../twitch.js";
import * as cast from "../broadcast.js";
import { moments } from "../moments.js";
import { fail, json } from "../http.js";
import { ownersList } from "../state.js";

const MAX = 20; // moments in one reel
const wait = (ms) => new Promise((d) => setTimeout(d, ms));

export default (svc) => {
  let busy = false, reel = null; // the last reel: { state, line, test, items: [{ title, url, clip, error }] }
  const tell = () => svc.broadcast({ t: "twitch", live: cast.broadcasting(), reel });
  const post = (c) => { if (c.req.method !== "POST") throw fail(405, "POST"); };
  const start = (b) => { tell(); const beat = setInterval(tell, 2000); b.over.finally(() => { clearInterval(beat); tell(); }); return b; };
  svc.onMedia = (data) => cast.feed(data);
  svc.onMediaClose = () => { const n = cast.broadcasting(); if (n && n.kind === "screen") cast.stop(); }; // the window that records is gone

  async function clips(streamId) {
    if (!streamId) throw fail(502, "Twitch never showed the stream as live, so there is nothing to clip. Try again in a few minutes.");
    let vod = null;
    for (let i = 0; i < 20 && !vod; i++) { reel.line = "Waiting for Twitch to save the broadcast…"; tell(); vod = await twitch.pastBroadcast(streamId).catch(() => null); if (!vod) await wait(svc.twitchWait || 15000); }
    if (!vod) throw fail(404, "Twitch saved no past broadcast, so nothing could be clipped. Turn on Store past broadcasts (Twitch: Creator Dashboard → Settings → Stream), then run the reel again.");
    reel.vod = `https://www.twitch.tv/videos/${encodeURIComponent(vod.id)}`;
    for (const [i, m] of reel.items.entries()) {
      reel.line = `Making clip ${i + 1} of ${reel.items.length}`; tell();
      for (let k = 0; k < 4 && !m.clip; k++) {
        try { const c = await twitch.clipFrom(vod.id, { title: m.title, end: m.clipEnd, seconds: m.clipSeconds }); m.clip = c.url; m.error = ""; }
        catch (e) { m.error = e.message; if (e.status === 401 || e.status === 403) throw e; await wait(svc.twitchWait || 15000); } // the end of a broadcast can take a minute to be there
      }
    }
  }

  return {
    "/api/twitch": async () => json({ ...(await twitch.status()), live: cast.broadcasting(), reel, busy, qualities: Object.keys(cast.QUALITY), owners: ownersList() }),
    "/api/twitch/client": async (c) => { post(c); twitch.setClientId(c.body.clientId); return json(await twitch.status()); },
    "/api/twitch/connect": async (c) => { post(c); return json(await twitch.startLogin()); },
    "/api/twitch/disconnect": async (c) => { post(c); if (cast.broadcasting() || busy) throw fail(409, "Stop the broadcast first."); await twitch.signOut(); return json({ ok: true }); },
    "/api/twitch/moments": async (c) => json({ moments: await moments(c.q.get("from")) }),
    // the window has the person's picture ready: FFmpeg starts, then the pieces come over the WebSocket
    "/api/twitch/live": async (c) => {
      post(c);
      if (busy || cast.broadcasting()) throw fail(409, "A broadcast is already running. Stop it first.");
      busy = true;
      try {
        const test = c.body.test !== false;
        await cast.runFfmpeg(["-version"]);
        if (!test) await twitch.setTitle(c.body.title);
        const url = await twitch.ingestUrl(test);
        const b = start(cast.send({ kind: "screen", test, url, args: cast.screenArgs({ url, quality: c.body.quality, audio: !!c.body.audio }) }));
        b.over.then((r) => { svc.broadcast({ t: "twitch-over", ...r, test }); });
        return json({ ok: true, live: cast.broadcasting() });
      } finally { busy = false; }
    },
    "/api/twitch/stop": async (c) => { post(c); cast.stop(); return json({ ok: true }); },
    "/api/twitch/reel": async (c) => {
      post(c);
      if (busy || cast.broadcasting()) throw fail(409, "A broadcast is already running. Stop it first.");
      const want = (Array.isArray(c.body.ids) ? c.body.ids : []).map(String).slice(0, MAX), test = c.body.test !== false;
      if (!want.length) throw fail(400, "Pick at least one moment.");
      busy = true;
      let list;
      try {
        const all = await moments(c.body.from); // read again here: the films come from Spawn's page, never from the request
        list = want.map((id) => all.find((m) => m.id === id)).filter(Boolean);
        if (!list.length) throw fail(404, "Those moments aren't on Spawn any more.");
        await twitch.me();
      } catch (e) { busy = false; throw e; }
      reel = { state: "preparing", line: "Getting ready…", test, vod: "", items: list.map((m) => ({ id: m.id, title: m.title, page: m.page, clip: "", error: "" })) };
      (async () => {
        let made = null;
        try {
          made = await cast.makeReel(list, (l) => { reel.line = l; tell(); });
          reel.items = made.plan.map((m) => ({ id: m.id, title: m.title, page: m.page, clipEnd: m.clipEnd, clipSeconds: m.clipSeconds, clip: "", error: "" }));
          if (reel.cancelled) throw fail(499, "Stopped.");
          if (!test) await twitch.setTitle(c.body.title);
          const url = await twitch.ingestUrl(test);
          const b = start(cast.send({ kind: "reel", test, url, args: cast.reelArgs(made.listFile, url) }));
          reel.state = "live"; reel.line = test ? "Testing: nobody can see this." : "Live on your channel."; tell();
          // which stream this is: Twitch lists it some seconds after it starts, and only while it is live
          let streamId = "", going = true; b.over.then(() => { going = false; });
          if (!test) while (going && !streamId) { await Promise.race([wait(svc.twitchWait || 5000), b.over]); const s = await twitch.liveNow().catch(() => null); if (s && Date.parse(s.started_at) > b.since - 60_000) streamId = s.id; }
          const r = await b.over;
          if (!r.ok) throw fail(502, r.why);
          if (reel.cancelled) throw fail(499, "Stopped before the end, so no clips were made.");
          if (test) { reel.state = "done"; reel.line = `The test worked: ${r.seconds} s sent, and nobody saw it. Untick Test to do it for real.`; return; }
          reel.state = "clipping"; await clips(streamId);
          const n = reel.items.filter((m) => m.clip).length;
          reel.state = "done"; reel.line = `${n} of ${reel.items.length} clip${reel.items.length === 1 ? "" : "s"} made on your channel.`;
        } catch (e) { reel.state = e.status === 499 ? "stopped" : "failed"; reel.line = e.message; }
        finally { busy = false; if (made) rmSync(made.dir, { recursive: true, force: true }); tell(); }
      })();
      return json({ ok: true, reel });
    },
    "/api/twitch/reel/stop": async (c) => { post(c); if (reel) reel.cancelled = true; cast.stop(); return json({ ok: true }); },
  };
};
