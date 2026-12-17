import { chapterFile, chapterTicks, headline } from "../lib/chapters.ts";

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

const file = chapterFile({
  title: "夜里读论文",
  duration: 12,
  chapters: [
    { label: "先问有效", start: 0 },
    { label: "退出不是同意", start: 6.2 },
  ],
});
check(file.startsWith(";FFMETADATA1"), "chapter metadata is an ffmpeg file");
check(file.includes("START=6200") && file.includes("title=退出不是同意"), "a later chapter keeps its time and name");
check(chapterFile({ title: "短", duration: 4, chapters: [{ label: "只有一段", start: 0 }] }) === "", "one chapter is not written into the file");

const reactive = ["有没有人记得上周被否的方案？", "我记得。", "那方案在邮件里被退回过。", "所以白板上的箭头没指向任何事？", "没人。", "可是没人说清楚为什么放过去，这才是问题。", "对。", "嗯。", "没有。", "如果没人能复述，那决定就是模糊的。", "那为什么有人觉得这样好？", "因为快。"].map((text, index) => ({ text, start: index * 5, end: index * 5 + 4 }));
const picked = chapterTicks(reactive);
check(picked.length === 3, "still three chapters");
check(picked.every((tick) => tick.label.length >= 6), "no chapter is named after a one-word reaction: " + picked.map((tick) => tick.label).join(" / "));
check(picked[0].start === 0, "the first chapter starts at the top");
check(picked[1].turn > picked[0].turn && picked[2].turn > picked[1].turn, "chapters stay in order");
check(headline("可是，财务组后来在群里说，他们想再看一次。") === "财务组后来在群里说", "a chapter name skips a leading filler clause");
check(headline("Right.") === "Right", "a tiny line still gives a name");

console.log("chapter checks ok");

{
  const long = headline("沉默不发言者常被忽略，真正被遗漏的是已表达却没被接住的意见");
  check(long === "沉默不发言者常被忽略", "an outline beat is cut at its first clause: " + long);
  console.log("chapter beat checks ok");
}
