// Library & mods: files from the Grudge CDN or this PC into a game's Spawn store, and the game's mods.
import * as library from "../library.js";
import { parseMods } from "../spawn.js";
import { json } from "../http.js";

export default () => ({
  "/api/library/manifest": async () => json(await library.manifest()),
  "/api/library/head": async (c) => json(await library.head(c.q.get("path"))),
  "/api/library/preview": async (c) => {
    const path = library.cdnPath(c.q.get("path"));
    const r = await fetch(`${library.CDN}/${path}`, { signal: AbortSignal.timeout(20000) });
    const type = r.headers.get("content-type") || "";
    if (!r.ok || !/^image\//.test(type)) return json({ error: "no picture there" }, 404);
    const buf = await r.arrayBuffer();
    if (buf.byteLength > 8 * 1024 * 1024) return json({ error: "too big to preview" }, 413);
    return new Response(buf, { headers: { "Content-Type": type, "Cache-Control": "no-store" } });
  },
  "/api/library/send": async (c) => { const w = c.worldOf(c.body.worldId); return json(await library.sendFromCdn(c.T, w, c.body.path)); },
  "/api/library/upload": async (c) => { const w = c.worldOf(c.body.worldId); return json(await library.uploadToWorld(c.T, w, String(c.body.filename || ""), c.body.base64)); },
  "/api/library/history": async () => json(library.history()),
  "/api/library/mods": async (c) => { const w = c.worldOf(c.q.get("worldId")); const r = await library.modList(c.T, w.address); return json({ ...r, parsed: parseMods(r.text) }); },
});
