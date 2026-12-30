// Loaded on first use: a static import of the SDK breaks the local Vite dev/test runner (one of
// its dependencies is CommonJS). The production build bundles it normally.
type AnthropicModule = typeof import("@anthropic-ai/sdk");

/** Used when there's no API key, the request fails, or the reply isn't a single emoji. */
export const FALLBACK_EMOJI = "⭐";

const SYSTEM = `You choose the icon for an activity in a habit-tracking game. Players log activities they want to do more of (which earn points) or cut back on (which cost points).

Reply with exactly one emoji that a player would instantly recognise as that activity, and nothing else: no words, no punctuation, no explanation.`;

/** A single emoji: one grapheme with at least one pictographic code point. */
function asEmoji(text: string): string | null {
  const t = text.trim();
  const graphemes = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(t)];
  if (graphemes.length !== 1 || t.length > 16 || !/\p{Extended_Pictographic}/u.test(t)) return null;
  return t;
}

/** Ask Claude for the emoji that best shows a custom activity. Never throws. */
export async function pickEmoji(
  apiKey: string | undefined,
  a: { label: string; unit: string; firstPoints: number; afterPoints: number },
): Promise<string> {
  if (!apiKey) return FALLBACK_EMOJI;
  let Anthropic: AnthropicModule["default"];
  try {
    Anthropic = (await import("@anthropic-ai/sdk")).default;
  } catch (err) {
    console.warn("Could not load the Anthropic SDK", err);
    return FALLBACK_EMOJI;
  }
  const client = new Anthropic({ apiKey, timeout: 15_000, maxRetries: 1 });
  const kind =
    a.firstPoints > 0 && a.afterPoints < 0
      ? "in moderation: the first one each day earns points, more cost points"
      : a.firstPoints + a.afterPoints >= 0
        ? "something to do more of: it earns points"
        : "something to cut back on: it costs points";
  try {
    const response = await client.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 1024,
      output_config: { effort: "low" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      messages: [
        {
          role: "user",
          content: `Activity: ${a.label}\nLogged per: ${a.unit}\nKind: ${kind}`,
        },
      ],
    });
    if (response.stop_reason === "refusal") return FALLBACK_EMOJI;
    const text = response.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    return asEmoji(text) ?? FALLBACK_EMOJI;
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) console.warn("Emoji pick rate limited");
    else if (err instanceof Anthropic.APIError) console.warn(`Emoji pick failed: ${err.status} ${err.message}`);
    else console.warn("Emoji pick failed", err);
    return FALLBACK_EMOJI;
  }
}
