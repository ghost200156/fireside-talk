import type { Minutes, SeatCount } from "./types";

export type LineShape = "short" | "mid" | "long";

export type DurationPlan = {
  minutes: Minutes;
  label: string;
  minTurns: number;
  maxTurns: number;
  maxTokens: number;
  line: LineShape;
};

export const PLANS: DurationPlan[] = [
  { minutes: 1, label: "1 分钟", minTurns: 16, maxTurns: 22, maxTokens: 1700, line: "short" },
  { minutes: 3, label: "3 分钟", minTurns: 14, maxTurns: 18, maxTokens: 1700, line: "mid" },
  { minutes: 5, label: "5 分钟", minTurns: 20, maxTurns: 26, maxTokens: 2400, line: "mid" },
  { minutes: 8, label: "8 分钟", minTurns: 28, maxTurns: 36, maxTokens: 3200, line: "long" },
  { minutes: 15, label: "15 分钟", minTurns: 8, maxTurns: 12, maxTokens: 1600, line: "long" },
  { minutes: 30, label: "30 分钟", minTurns: 16, maxTurns: 24, maxTokens: 2800, line: "long" },
];

export function usesChapters(minutes: number): boolean {
  return minutes >= 12;
}

export function keepWriting(
  part: number,
  parts: number,
  estimateSeconds: number,
  stopAt: number,
  now: number,
  deadline: number,
): boolean {
  if (now >= deadline || estimateSeconds >= stopAt) return false;
  if (part < parts) return true;
  return part < Math.min(16, parts + 4);
}

export function chapterPlan(minutes: number): Pick<DurationPlan, "minTurns" | "maxTurns" | "maxTokens"> {
  if (minutes >= 24) return { minTurns: 16, maxTurns: 24, maxTokens: 2800 };
  return { minTurns: 8, maxTurns: 12, maxTokens: 1600 };
}

export function chapterBudget(minutes: number) {
  const parts = Math.min(14, Math.max(4, Math.ceil(minutes / 2.4)));
  // On this 4-core CPU a 30-minute script used 13 stretches and about 69 minutes,
  // then a 65-minute clock stopped it at an estimated 1490 seconds (162 turns).
  // Stretches stayed short because each one could hold only 14 lines.
  return {
    parts,
    stopAt: minutes * 60,
    closeAt: minutes * 60 * 0.88,
    warnBelow: minutes * 60 * 0.9,
    deadlineMs: Math.min(110, 24 + minutes * 2.8) * 60 * 1000,
  };
}

export function planFor(minutes: Minutes): DurationPlan {
  const found = PLANS.find((item) => item.minutes === minutes);
  if (found) return found;
  const line: LineShape = minutes <= 2 ? "short" : minutes <= 8 ? "mid" : "long";
  const turns = Math.round(8 + minutes * 3);
  return {
    minutes,
    label: `${minutes} 分钟`,
    minTurns: Math.min(34, Math.max(8, turns - 4)),
    maxTurns: Math.min(40, Math.max(12, turns)),
    maxTokens: Math.min(3200, 800 + minutes * 260),
    line,
  };
}

export function parseMinutes(value: unknown): Minutes {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return 1;
  return Math.min(45, Math.max(1, n));
}

export function shortRatio(minutes: number): number {
  return usesChapters(minutes) ? 0.9 : 0.55;
}

export function shortfall(actualSeconds: number, minutes: Minutes): string {
  const target = minutes * 60;
  // Short episodes: warn under 0.85 of the target, mirroring the too-long warning. (shortRatio stays for the draft estimate.)
  const ratio = usesChapters(minutes) ? shortRatio(minutes) : 0.85;
  if (!Number.isFinite(actualSeconds) || actualSeconds >= target * ratio) return "";
  const whole = Math.max(1, Math.round(actualSeconds));
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  const shown = mins > 0 ? `${mins} 分 ${String(secs).padStart(2, "0")} 秒` : `${whole} 秒`;
  return `这一集实际大约 ${shown}，没有达到 ${minutes} 分钟。炉边没有用静音把时长凑满。`;
}

/** A short episode that ran well past its target. Long episodes are written in stretches and are not checked here. */
export function overrun(actualSeconds: number, minutes: Minutes): string {
  const target = minutes * 60;
  if (usesChapters(minutes) || !Number.isFinite(actualSeconds) || actualSeconds <= target * 1.35 + 5) return "";
  const whole = Math.round(actualSeconds);
  const shown = whole >= 60 ? `${Math.floor(whole / 60)} 分 ${String(whole % 60).padStart(2, "0")} 秒` : `${whole} 秒`;
  return `这一集实际大约 ${shown}，比目标 ${minutes} 分钟长了不少。可以在改稿时删掉几句，再出一次声。`;
}

export function parseSeats(value: unknown): SeatCount | null {
  const n = Number(value);
  if (n === 2 || n === 3 || n === 4 || n === 5 || n === 6) return n;
  return null;
}
