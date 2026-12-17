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

// Two English Kokoro episodes on 2026-12-17: 194 words in 54.6 s of speech and 131 words in 38.8 s, about 3.45 words a second.
// The old figure (2.35) made a one-minute English script come out at 45 seconds once the length check trimmed it.
const EN_WORDS_PER_SECOND = 3.45;

export function estimateSpeechSeconds(turns: { text: string }[], lang: Lang): number {
  if (lang === "en") {
    const words = turns.reduce((sum, turn) => sum + turn.text.trim().split(/\s+/).filter(Boolean).length, 0);
    return words / EN_WORDS_PER_SECOND + turns.length * 0.35;
  }
  const chars = turns.reduce((sum, turn) => sum + turn.text.replace(/\s/g, "").length, 0);
  return chars / ZH_CHARS_PER_SECOND + turns.length * 0.3;
}

/** About how many characters (zh) or words (en) fit in a target length, after the small gap each line costs. */
export function speechBudget(targetSeconds: number, turns: number, lang: Lang): number {
  const talk = Math.max(10, targetSeconds - turns * (lang === "en" ? 0.35 : 0.3));
  return Math.round(lang === "en" ? talk * EN_WORDS_PER_SECOND : talk * ZH_CHARS_PER_SECOND);
}

function measure(text: string, lang: Lang): number {
  return lang === "en" ? text.trim().split(/\s+/).filter(Boolean).length : text.replace(/\s/g, "").length;
}

/** Cuts a line that runs on to its first sentences, so one speaker does not lecture. */
export function tightenLine(text: string, lang: Lang): string {
  const limit = lang === "en" ? 30 : 56;
  const keep = lang === "en" ? 24 : 44;
  if (measure(text, lang) <= limit) return text;
  const sentences = text.match(lang === "en" ? /[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g : /[^。！？!?]+[。！？!?]+[」』”’]*|[^。！？!?]+$/g) || [text];
  let out = "";
  for (const sentence of sentences) {
    if (out && measure(out + sentence, lang) > keep) break;
    out += sentence;
  }
  return out.trim() || text;
}

/**
 * Keeps a short episode near its target: tightens run-on lines, then drops whole exchanges from the middle
 * (never the first three lines or the last four) until the estimate is within 12% of the target.
 */
export function fitToLength<T extends { text: string; speaker: string }>(
  turns: T[],
  lang: Lang,
  targetSeconds: number,
  minTurns = 8,
): { turns: T[]; dropped: number; tightened: number } {
  let tightened = 0;
  let out = turns.map((turn) => {
    const text = tightenLine(turn.text, lang);
    if (text !== turn.text) tightened += 1;
    return text === turn.text ? turn : { ...turn, text };
  });
  let dropped = 0;
  const limit = targetSeconds * 1.12;
  while (estimateSpeechSeconds(out, lang) > limit && out.length - 2 >= Math.max(minTurns, 8)) {
    let best = -1;
    let bestWeight = -1;
    for (let index = 3; index + 1 < out.length - 4; index += 1) {
      const before = out[index - 1]?.speaker;
      const after = out[index + 2]?.speaker;
      const weight = measure(out[index].text, lang) + measure(out[index + 1].text, lang) + (before !== after ? 1000 : 0);
      if (weight > bestWeight) {
        bestWeight = weight;
        best = index;
      }
    }
    if (best < 0) break;
    out = [...out.slice(0, best), ...out.slice(best + 2)];
    dropped += 2;
  }
  return { turns: out, dropped, tightened };
}
