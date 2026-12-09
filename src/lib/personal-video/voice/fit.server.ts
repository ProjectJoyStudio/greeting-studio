// Server-only helper: a greeting that would take longer to speak than the
// video allows is quietly shortened, keeping its meaning and every name.

import { safeWordLimitForSpeech } from "../video-setup";

/** Words that comfortably fit into the time left for speech. */
function wordBudget(budgetSeconds: number): number {
  return safeWordLimitForSpeech(budgetSeconds);
}

function trimWords(text: string, words: number): string {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= words) return text.trim();
  return `${parts
    .slice(0, words)
    .join(" ")
    .replace(/[,;:—-]$/, "")}.`;
}

export async function shortenToBudget(
  text: string,
  budgetSeconds: number,
  language: string,
): Promise<string> {
  const clean = text.trim();
  const words = wordBudget(budgetSeconds);
  if (!clean || clean.split(/\s+/).length <= words) return clean;

  // The engine comes from Admin → Generators. Any failure falls back to a
  // plain cut, exactly as before, so the film is never blocked by this step.
  try {
    const { completeText } = await import("@/lib/ai/text-engine.server");
    const out = await completeText(
      {
        functionId: "personal_video.greeting_shorten",
        system:
          "You shorten spoken greetings for Project Joy. Keep the meaning, the warmth and every name. " +
          `Answer with the greeting only, in the same language as the input (${language}), ` +
          `using at most ${words} words.`,
        user: clean,
      },
      ["gemini_25_flash", "replicate_gemini_25_flash", "rw_gemini_3_flash", "rw_gemini_31_flash_lite"],
    );
    return trimWords(out && out.length > 1 ? out : clean, words);
  } catch (err) {
    // As a queued job the request waits for a writing engine instead of the plain cut.
    const { isQueueSignal } = await import("@/lib/admin/generators/failover");
    if (isQueueSignal(err)) throw err;
    return trimWords(clean, words);
  }
}
