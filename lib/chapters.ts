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

export function chapterFile(options: {
  title: string;
  duration: number;
  chapters: { label: string; start: number; end?: number }[];
}): string {
  const clean = (value: string) => value.replace(/[\r\n=;#]/g, " ").trim().slice(0, 80);
  const marks = options.chapters.filter((chapter) => clean(chapter.label) && chapter.start >= 0);
  if (marks.length < 2 || options.duration <= 0) return "";
  const lines = [";FFMETADATA1", `title=${clean(options.title) || "炉边"}`, "artist=炉边"];
  marks.forEach((chapter, index) => {
    const start = Math.round(chapter.start * 1000);
    const next = marks[index + 1]?.start ?? options.duration;
    const end = Math.max(start + 200, Math.round((chapter.end ?? next) * 1000));
    lines.push("", "[CHAPTER]", "TIMEBASE=1/1000", `START=${start}`, `END=${end}`, `title=${clean(chapter.label)}`);
  });
  return `${lines.join("\n")}\n`;
}
