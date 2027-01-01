// Spawn's answer to a play, read into parts. Unknown lines stay in `other`, so nothing it says is lost.
export function parsePlay(text = "") {
  const out = { held: null, failed: [], total: null, logs: [], threw: [], returned: null, clock: null, pictures: [], notes: [], other: [], sounds: 0 };
  for (const raw of String(text).split(/\r?\n/)) {
    const l = raw.trimEnd();
    if (!l.trim()) continue;
    let m;
    if ((m = l.match(/^All (\d+) checks? held\.?$/))) { out.total = +m[1]; out.held = +m[1]; }
    else if ((m = l.match(/^(\d+) of (\d+) checks? FAILED\.?$/))) { out.total = +m[2]; out.held = +m[2] - +m[1]; }
    else if ((m = l.match(/^FAILED: (.*)$/))) out.failed.push(m[1]);
    else if ((m = l.match(/^It returned (.*)$/))) { try { out.returned = JSON.parse(m[1]); } catch { out.returned = m[1]; } }
    else if ((m = l.match(/^It played ([\d.]+) s of the game's clock/))) out.clock = +m[1];
    else if ((m = l.match(/^log: eye: a sound began/))) out.sounds++;
    else if ((m = l.match(/^log \(line (\d+) of the play\): (.*)$/))) out.logs.push({ line: +m[1], text: m[2] });
    else if ((m = l.match(/^log: (.*)$/))) out.logs.push({ line: null, text: m[1] });
    else if ((m = l.match(/^picture (\d+): (.*)$/))) out.pictures.push(m[2]);
    else if (/threw|did not read|Nothing ran|stopped/i.test(l)) out.threw.push(l);
    else if (/^(It began|No picture|Your eye heard|On this page|Pictures, in order)/.test(l)) out.notes.push(l);
    else out.other.push(l);
  }
  out.ok = out.threw.length === 0 && out.failed.length === 0;
  return out;
}

// did a play run at all? Spawn can refuse one, or say it isn't offered for this game: that answer has no failed checks,
// and must never read as a clean run. Returns "" when it ran, else what Spawn said.
export function notPlayed(status, body = {}, parsed = parsePlay(body.text || body.error || "")) {
  const text = String(body.text || body.error || "").trim();
  if (status >= 300 || status === 0) return text.split("\n")[0].slice(0, 200) || `Spawn answered ${status}`;
  const ran = parsed.total != null || parsed.clock != null || parsed.failed.length || parsed.threw.length || (body.pictures || []).length || /^(held|FAILED)\b/m.test(text);
  return ran ? "" : text.split("\n")[0].slice(0, 200) || "Spawn's answer had no result";
}
