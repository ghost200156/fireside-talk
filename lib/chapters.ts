import type { ChapterMark } from "./types";

export type ChapterTick = { label: string; start: number; turn: number };

function tidy(label: string): string {
  return label.replace(/\s+/g, " ").trim().slice(0, 22);
}

export function chapterTicks(
  turns: { text: string; start: number; end: number }[],
  marks: ChapterMark[] = [],
): ChapterTick[] {
  const timed = turns.some((turn) => turn.end > turn.start);
  if (!timed || turns.length < 8) return [];
  const authored = marks
    .filter((mark) => mark.turn >= 0 && mark.turn < turns.length && tidy(mark.label))
    .map((mark) => ({ label: tidy(mark.label), start: turns[mark.turn].start, turn: mark.turn }));
  if (authored.length > 1) return authored;
  const parts = turns.length >= 40 ? Math.min(6, Math.max(3, Math.round(turns[turns.length - 1].end / 300))) : 3;
  const size = Math.ceil(turns.length / parts);
  const ticks: ChapterTick[] = [];
  for (let index = 0; index < turns.length; index += size) {
    const label = tidy(turns[index].text);
    if (label) ticks.push({ label, start: turns[index].start, turn: index });
  }
  return ticks;
}
