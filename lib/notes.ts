type Line = { name: string; text: string; start: number; end: number };

function clock(seconds: number, comma = false): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);
  const secs = Math.floor((ms % 60_000) / 1000);
  const milli = ms % 1000;
  const tail = String(milli).padStart(3, "0");
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}${comma ? "," : "."}${tail}`;
}

function cues(turns: Line[]): { start: number; end: number; text: string }[] {
  const timed = turns.some((turn) => turn.end > turn.start);
  return turns.map((turn, index) => {
    const start = timed ? turn.start : index * 3;
    const end = timed ? Math.max(turn.end, start + 0.2) : start + 2.6;
    return { start, end, text: `${turn.name}：${turn.text}` };
  });
}

export function toVtt(turns: Line[]): string {
  const body = cues(turns)
    .map((cue, index) => `${index + 1}\n${clock(cue.start)} --> ${clock(cue.end)}\n${cue.text}`)
    .join("\n\n");
  return `WEBVTT\n\n${body}\n`;
}

export function toSrt(turns: Line[]): string {
  return cues(turns)
    .map((cue, index) => `${index + 1}\n${clock(cue.start, true)} --> ${clock(cue.end, true)}\n${cue.text}`)
    .join("\n\n")
    .concat("\n");
}

export function toShowNotes(options: {
  title: string;
  turns: Line[];
  ticks?: { label: string; start: number }[];
  minutes?: number;
}): string {
  const names = [...new Set(options.turns.map((turn) => turn.name))].join("、");
  const ticks = options.ticks || [];
  const sections = ticks.length
    ? ticks.map((tick) => {
        const total = Math.max(0, Math.floor(tick.start));
        const stamp = `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
        return `- ${stamp} ${tick.label}`;
      }).join("\n")
    : "- 这一集没有分段。";
  const lines = options.turns.map((turn) => `**${turn.name}** ${turn.text}`).join("\n\n");
  return `# ${options.title || "炉边"}\n\n${names || "炉边"}。目标大约 ${options.minutes || "若干"} 分钟。声音是合成的。\n\n## 分段\n\n${sections}\n\n## 对谈\n\n${lines}\n`;
}
