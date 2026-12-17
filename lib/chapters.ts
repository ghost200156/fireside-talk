import type { ChapterMark } from "./types";

export type ChapterTick = { label: string; start: number; turn: number };

function tidy(label: string): string {
  return label.replace(/\s+/g, " ").trim().slice(0, 22);
}

/** How much a line carries: short reactions score low. */
function substance(text: string): number {
  const bare = text.replace(/[\s\p{P}]/gu, "");
  const units = /[\u4e00-\u9fff]/.test(bare) ? bare.length : text.split(/\s+/).filter(Boolean).length * 2;
  return Math.min(units, 12);
}

/** The first clause of a line, without trailing punctuation, short enough for a chapter list. */
export function headline(text: string): string {
  const clean = text.replace(/[「」『』“”"'‘’]/g, "").replace(/\s+/g, " ").trim();
  const clauses = clean.split(/(?<=[，。！？；：,.!?;:])\s*/).map((part) => part.replace(/[，。！？；：,.!?;:…]+$/, "").trim());
  const first = clauses.find((part) => substance(part) >= 6) ?? clauses[0] ?? "";
  const label = tidy(first);
  return label.length < first.length ? label.replace(/[\s，,、]+\S{0,1}$/, "") + "…" : label;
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
  let floor = -1;
  for (let boundary = 0; boundary < turns.length; boundary += size) {
    // A chapter should open on a line that says something, not on "没人。" or "Right."
    let pick = -1;
    let best = -1;
    for (let index = Math.max(floor + 1, boundary - 1); index <= Math.min(turns.length - 1, boundary + 2); index += 1) {
      const weight = substance(turns[index].text) * 10 - Math.abs(index - boundary);
      if (weight > best) {
        best = weight;
        pick = index;
      }
    }
    if (pick < 0) continue;
    const at = boundary === 0 ? 0 : pick;
    const label = headline(turns[pick].text);
    if (label) ticks.push({ label, start: turns[at].start, turn: at });
    floor = Math.max(at, pick);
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
