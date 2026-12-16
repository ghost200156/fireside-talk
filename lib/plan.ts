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
  { minutes: 1, label: "1 分钟", minTurns: 10, maxTurns: 14, maxTokens: 1100, line: "short" },
  { minutes: 3, label: "3 分钟", minTurns: 14, maxTurns: 18, maxTokens: 1700, line: "mid" },
  { minutes: 5, label: "5 分钟", minTurns: 20, maxTurns: 26, maxTokens: 2400, line: "mid" },
  { minutes: 8, label: "8 分钟", minTurns: 28, maxTurns: 36, maxTokens: 3200, line: "long" },
  { minutes: 15, label: "15 分钟", minTurns: 8, maxTurns: 12, maxTokens: 1600, line: "long" },
  { minutes: 30, label: "30 分钟", minTurns: 10, maxTurns: 14, maxTokens: 2000, line: "long" },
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
  return part < Math.min(14, parts + 2) && estimateSeconds < stopAt * 0.9;
}

export function chapterBudget(minutes: number) {
  const parts = Math.min(14, Math.max(4, Math.ceil(minutes / 2.4)));
  return {
    parts,
    stopAt: minutes * 60 * 0.92,
    closeAt: minutes * 60 * 0.78,
    warnBelow: minutes * 60 * 0.8,
    deadlineMs: Math.min(75, 14 + minutes * 1.7) * 60 * 1000,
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
  const ratio = shortRatio(minutes);
  if (!Number.isFinite(actualSeconds) || actualSeconds >= target * ratio) return "";
  const whole = Math.max(1, Math.round(actualSeconds));
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  const shown = mins > 0 ? `${mins} 分 ${String(secs).padStart(2, "0")} 秒` : `${whole} 秒`;
  return `这一集实际大约 ${shown}，没有达到 ${minutes} 分钟。炉边没有用静音把时长凑满。`;
}

export function parseSeats(value: unknown): SeatCount | null {
  const n = Number(value);
  if (n === 2 || n === 3 || n === 4 || n === 5 || n === 6) return n;
  return null;
}
