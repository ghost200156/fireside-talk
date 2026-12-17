import { chapterTicks } from "../lib/chapters.ts";

function check(condition, message) {
  if (!condition) throw new Error(message);
}

const turns = Array.from({ length: 12 }, (_, index) => ({
  text: `第${index + 1}句，把这件事说具体一点。`,
  start: index * 8,
  end: index * 8 + 7,
}));

const derived = chapterTicks(turns);
check(derived.length === 3, "a short episode is split into three chapters");
check(derived[0].start === 0 && derived[1].turn === 4, "derived chapters land on later lines");

const authored = chapterTicks(turns, [
  { label: "先问有效是对谁", turn: 0 },
  { label: "退出的人不是同意", turn: 6 },
]);
check(authored.length === 2 && authored[1].start === 48 && authored[1].label === "退出的人不是同意", "authored chapters use their own names and times");
check(chapterTicks(turns.map((turn) => ({ ...turn, start: 0, end: 0 }))).length === 0, "a draft without timing has no chapters");

console.log("chapter checks ok");
