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
];

export function planFor(minutes: Minutes): DurationPlan {
  return PLANS.find((item) => item.minutes === minutes) ?? PLANS[0];
}

export function parseMinutes(value: unknown): Minutes {
  const n = Number(value);
  if (n === 1 || n === 3 || n === 5 || n === 8) return n;
  return 1;
}

export function parseSeats(value: unknown): SeatCount | null {
  const n = Number(value);
  if (n === 2 || n === 3 || n === 4 || n === 5 || n === 6) return n;
  return null;
}
