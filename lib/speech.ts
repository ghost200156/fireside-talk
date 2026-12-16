import type { Lang } from "./types";

export function estimateSpeechSeconds(turns: { text: string }[], lang: Lang): number {
  if (lang === "en") {
    const words = turns.reduce((sum, turn) => sum + turn.text.trim().split(/\s+/).filter(Boolean).length, 0);
    return words / 2.35 + turns.length * 0.3;
  }
  const chars = turns.reduce((sum, turn) => sum + turn.text.replace(/\s/g, "").length, 0);
  return chars / 3.8 + turns.length * 0.3;
}
