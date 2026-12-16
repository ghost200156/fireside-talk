import type { Lang, Pause } from "./types";

export function deliveryPace(base: number, text: string, pause: Pause, pieceIndex = 0, pieceCount = 1): number {
  let speed = base;
  const question = /[?？]/.test(text);
  if (pause === "think" || question) speed *= 0.96;
  else if (pause === "tight" || text.trim().length <= 10) speed *= 1.05;
  if (pieceCount > 1 && pieceIndex === pieceCount - 1) speed *= 0.97;
  return Math.round(Math.min(1.14, Math.max(0.84, speed)) * 100) / 100;
}

// Measured from one Chinese Kokoro episode on this machine:
// 6549 characters, 171 turns, mixed audio 1473.5 seconds.
// Dividing by 3.8 predicted about 29.6 minutes, so a half-hour script stopped early and the file was 24:34.
const ZH_CHARS_PER_SECOND = 4.6;

export function estimateSpeechSeconds(turns: { text: string }[], lang: Lang): number {
  if (lang === "en") {
    const words = turns.reduce((sum, turn) => sum + turn.text.trim().split(/\s+/).filter(Boolean).length, 0);
    return words / 2.35 + turns.length * 0.3;
  }
  const chars = turns.reduce((sum, turn) => sum + turn.text.replace(/\s/g, "").length, 0);
  return chars / ZH_CHARS_PER_SECOND + turns.length * 0.3;
}
