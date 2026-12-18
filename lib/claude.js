// Grudge's checker, for the Studio's "Check Savi's work" (runs on Anthropic's API): the person's own Anthropic key (vault: ANTHROPIC_API_KEY), or else
// whatever the SDK finds on this PC (the ANTHROPIC_API_KEY variable, or an `ant auth login` sign-in). Paid per use, so the route runs a free pass
// first (lib/studio.js freeCheckPrompt / parseCheck) and comes here only when that pass isn't a clean all-clear. An ordinary check runs on
// MODEL (Sonnet, half Opus's price per token); "Deep check" asks for DEEP_MODEL.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

export const MODEL = "claude-sonnet-5-5";
export const DEEP_MODEL = "claude-opus-5-5";

export const CheckResult = z.object({
  summary: z.string(),
  findings: z.array(z.object({
    verdict: z.enum(["matches", "conflicts", "unclear"]),
    what: z.string(),
    fact: z.string(),
  })),
  toSavi: z.array(z.string()),
  remember: z.array(z.string()),
});

const client = (key) => (key ? new Anthropic({ apiKey: key }) : new Anthropic());

// plain words for what went wrong, never the key
export function claudeTrouble(e) {
  if (e instanceof Anthropic.AuthenticationError) return "Anthropic refused the checker's key. Check the ANTHROPIC_API_KEY under Agents → Keys & fleet.";
  if (e instanceof Anthropic.PermissionDeniedError) return "That Anthropic key can't use this model.";
  if (e instanceof Anthropic.RateLimitError) return "The checker is busy for this key right now. Try the check again in a minute.";
  if (e instanceof Anthropic.BadRequestError) return /credit balance/i.test(e.message) ? "The Anthropic account behind this key has no credits left (Billing in the Anthropic Console)." : `The checker didn't accept this check: ${e.message.slice(0, 200)}`;
  if (e instanceof Anthropic.APIConnectionError) return "Couldn't reach the checker. Is this PC online?";
  if (e instanceof Anthropic.APIError) return `The checker answered ${e.status}: ${String(e.message).slice(0, 200)}`;
  if (/api.?key|credentials|authentication/i.test(String(e && e.message))) return "The checker has no key yet. Add one under Agents → Keys & fleet, named ANTHROPIC_API_KEY, to turn on checks.";
  return String((e && e.message) || e).slice(0, 300);
}

export async function checkWork({ key, prompt, screenshot, deep = false }) {
  const content = [];
  if (screenshot) content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: screenshot } });
  content.push({ type: "text", text: prompt });
  const msg = await client(key).beta.messages.parse({
    model: deep ? DEEP_MODEL : MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default", // a declined request re-runs on Anthropic's fallback model inside the same call
    output_config: { effort: "high", format: betaZodOutputFormat(CheckResult) },
    messages: [{ role: "user", content }],
  });
  if (msg.stop_reason === "refusal") throw new Error("The checker declined to check this one.");
  if (!msg.parsed_output) throw new Error("The checker's answer didn't come back in the expected shape. Try again.");
  const u = msg.usage || {};
  return { ...msg.parsed_output, model: msg.model, usage: { input: u.input_tokens || 0, output: u.output_tokens || 0 } };
}
