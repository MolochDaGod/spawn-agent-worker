import { expect, test } from "bun:test";
import { parseHere } from "./server.js";

const sample = `Grudge Lords  @racalvin/grudge-lords  published · live v2721 · editing v2721
  1 person in it now, in 1 room · 5 likes · 2 reviews
    @survival (2026-12-14 10:04, played v2721): “The games second installment, and community build active is live.”
    @rookie (2026-12-14 04:19, played v2684): “Man this is so peak! WWWW”
  last published 2026-12-14
numbers (through Dec 14, the last finished day)
  shelf views 509 · 5 likes
code that threw on players’ and makers’ devices since 2026-12-14T09:53Z (the newest rows; the day holds more), most page loads first:
  animpace.js:14: a motion or a clip is played on a body of another rig, and moves none of its bones · 2 page loads by players, 2 page loads by makers · windows chrome 156, windows edge 159 · newest at version 2722, 2026-12-15T03:56Z
  outcrop.js: the calls of a tick take 45 ms of the thread · 1 page load by players · windows edge 159 · newest at version 2722, 2026-12-14T16:51Z
page loads that did these since 2026-12-14T09:53Z: walked through a doorway to another game: none
as of 2026-12-15 04:03 UTC · source: game page`;

test("stats, reviews and errors", () => {
  const p = parseHere(sample);
  expect(p.stats).toEqual({ inNow: 1, rooms: 1, likes: 5, reviews: 2, live: "v2721" });
  expect(p.reviews.map((r) => r.by)).toEqual(["@survival", "@rookie"]);
  expect(p.reviews[1]).toEqual({ by: "@rookie", at: "2026-12-14 04:19", played: "v2684", text: "Man this is so peak! WWWW" });
  expect(p.errors.length).toBe(2);
  expect(p.errors[0].where).toBe("animpace.js:14");
  expect(p.errors[0].loads).toBe("2 page loads by players, 2 page loads by makers");
  expect(p.errors[0].newest).toContain("version 2722");
  expect(p.errors[1].where).toBe("outcrop.js");
  expect(p.errorsNote).toBe("");
  expect(p.numbers).toContain("shelf views 509");
  expect(p.numbers).not.toContain("code that threw");
});

test("no error report", () => {
  const p = parseHere("Game  x  published · live v1\n  0 people in it now · 0 likes · 0 reviews\nHow this game ran on devices could not be read just now. Ask again in a minute.");
  expect(p.stats.likes).toBe(0);
  expect(p.errors).toEqual([]);
  expect(p.errorsNote).toContain("could not be read");
});

import { findToken } from "./server.js";
test("finds a new agent's token wherever the answer puts it", () => {
  expect(findToken({ token: "sak_abcdefgh12345" })).toBe("sak_abcdefgh12345");
  expect(findToken({ ok: true, data: { agent: { handle: "@@x" }, sak: "sak_ZZZZ-yyyy_9999" } })).toBe("sak_ZZZZ-yyyy_9999");
  expect(findToken({ ok: false, error: "code_required" })).toBe("");
  expect(findToken({ note: "sak_ is your token prefix" })).toBe("");
});
