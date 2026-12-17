import { previewVoice } from "../lib/cast.ts";
import { chapterBudget, chapterPlan, keepWriting, parseMinutes, planFor, shortfall, usesChapters, overrun } from "../lib/plan.ts";
import { deliveryPace, estimateSpeechSeconds } from "../lib/speech.ts";
import { articleTitle, normalizeTurns, readTitle, sameOpening, tidyLine, titleFromArticle, windowExcerpt } from "../lib/text.ts";

function check(condition, message) {
  if (!condition) throw new Error(message);
}

check(parseMinutes("30") === 30, "30 stays 30");
check(parseMinutes(15) === 15, "15 stays 15");
check(parseMinutes(99) === 45, "custom length caps at 45");
check(parseMinutes("no") === 1, "bad length falls back to 1");
check(usesChapters(12) && usesChapters(15) && usesChapters(30) && !usesChapters(8), "chapters start at 12 minutes");

const halfHour = chapterBudget(30);
check(halfHour.parts >= 8 && halfHour.parts <= 14, "a half hour is several stretches");
check(halfHour.stopAt === 30 * 60, "a half hour keeps writing until the target");
check(halfHour.warnBelow === 27 * 60, "a half hour warns below 27 minutes");
check(keepWriting(0, halfHour.parts, 0, halfHour.stopAt, 0, 1000), "the first stretch is written");
check(!keepWriting(3, halfHour.parts, halfHour.stopAt, halfHour.stopAt, 0, 1000), "writing stops once the budget is reached");
check(keepWriting(halfHour.parts, halfHour.parts, 20 * 60, halfHour.stopAt, 0, 1000), "a short half hour may add a stretch");
check(!keepWriting(16, halfHour.parts, 20 * 60, halfHour.stopAt, 0, 1000), "extra stretches stop at sixteen");
check(!keepWriting(halfHour.parts, halfHour.parts, 20 * 60, halfHour.stopAt, 1000, 1000), "a deadline blocks another stretch");
check(halfHour.deadlineMs >= 95 * 60 * 1000, "a half hour has time to write the extra stretches");
check(halfHour.deadlineMs < 120 * 60 * 1000, "a half hour does not wait forever");
check(chapterBudget(15).deadlineMs < halfHour.deadlineMs, "a shorter episode gets less writing time");
check(chapterPlan(30).minTurns >= 16 && chapterPlan(30).maxTurns >= 22, "a half-hour stretch can hold the character budget");
check(chapterPlan(15).maxTurns < chapterPlan(30).maxTurns, "a 15 minute stretch is smaller");

const quarter = chapterBudget(15);
check(quarter.parts >= 4 && quarter.parts < halfHour.parts, "15 minutes uses fewer stretches");

check(planFor(1).minTurns === 16 && planFor(1).maxTurns === 22, "a one minute episode can hold about twenty lines");
check(planFor(8).maxTurns === 36, "an 8 minute plan is one sitting");
check(planFor(20).minutes === 20 && planFor(20).maxTurns <= 40, "an unlisted length still has a plan");

check(shortfall(10 * 60, 30).includes("没有达到 30 分钟"), "a short half hour is named");
check(shortfall(10 * 60, 30).includes("没有用静音"), "silence is not used to fill time");
check(shortfall(28 * 60, 30) === "", "a long enough episode is not warned");
check(shortfall(24 * 60, 30).includes("没有达到 30 分钟"), "twenty four minutes of a half hour is still named");
check(shortfall(40, 1).includes("没有达到 1 分钟"), "a one minute episode of 40 seconds is named as short");
check(shortfall(54.5, 1) === "", "a one minute episode of 54.5 seconds is close enough");
check(shortfall(50, 1).includes("没有达到 1 分钟"), "a one minute episode under 51 seconds is named as short");

const turns = Array.from({ length: 10 }, () => ({ text: "字".repeat(38) }));
const seconds = estimateSpeechSeconds(turns, "zh");
check(seconds > 75 && seconds < 100, `Chinese rate was ${seconds}`);
const measured = Array.from({ length: 171 }, (_, index) => ({
  text: "字".repeat(38 + (index < 6549 - 171 * 38 ? 1 : 0)),
}));
const measuredEstimate = estimateSpeechSeconds(measured, "zh");
check(Math.abs(measuredEstimate - 1473.5) < 20, `measured half hour estimated ${measuredEstimate}`);
check(previewVoice("low-slow", 1, "zh").sid === 74, "a low voice previews the low Chinese timbre");
check(previewVoice("high-fast", 1, "en").sid === 1, "an English preview uses the English timbre");
check(previewVoice("missing", 0.9, "zh").speed < previewVoice("high-fast", 1.08, "zh").speed, "preview speed follows the seat");
const english = estimateSpeechSeconds([{ text: "one two three four five" }, { text: "six seven eight" }], "en");
check(english > 2 && english < 6, `English rate was ${english}`);

const source = "甲".repeat(100) + "乙".repeat(100) + "丙".repeat(100);
check(windowExcerpt(source, 0, 3, 50).startsWith("甲"), "the first stretch reads the opening");
check(windowExcerpt(source, 2, 3, 50).includes("丙"), "the last stretch reads the ending");
check(!windowExcerpt(source, 0, 3, 50).includes("丙"), "the opening stretch does not skip to the end");
check(tidyLine("还是只是物业觉得热闹？” }, {") === "还是只是物业觉得热闹？", "json debris is cut off a spoken line");
check(tidyLine("说‘提升’。") === "说‘提升’。", "a normal line stays");
check(!tidyLine("线 { 站着 }").includes("{"), "braces are not spoken");
const kept = normalizeTurns({ turns: [{ speaker: "lin", text: "真选了什么？" }, { speaker: "zhou", text: true }, { speaker: "zhou", text: "true" }, { speaker: "lin", text: "true。" }, { speaker: "zhou", text: "True." }] }, 2);
check(kept.length === 1 && kept[0].text.includes("真选了什么"), "a boolean or the word true is not a spoken line");
const overlap = normalizeTurns(
  {
    turns: [
      { speaker: "lin", text: "白板上六个箭头，一个都没指向决定。" },
      { speaker: "zhou", text: "没人。" },
      { speaker: "lin", text: "谁来背书？" },
    ],
  },
  2,
);
check(overlap[1].barge === true, "a short reaction overlaps the previous line");
check(overlap[2].barge === false, "a short question stays on its own");
check(deliveryPace(1, "谁？", "beat") < 1, "a question slows slightly");
check(deliveryPace(1, "没人。", "tight") > 1, "a short line is a little faster");
check(
  deliveryPace(1, "这是一句比较长的收束。", "beat", 1, 2) < deliveryPace(1, "这是开场的一小句。", "beat", 0, 2),
  "the last clause of a line lands slower",
);

check(
  articleTitle('<meta property="og:title" content="夜里的桌子">') === "夜里的桌子",
  "og title with property first",
);
check(
  articleTitle('<meta content="Do Things that Don&#39;t Scale" property="og:title">') === "Do Things that Don't Scale",
  "og title with content first",
);
check(articleTitle("<title>播客 - 维基百科，自由的百科全书</title>") === "播客", "wikipedia suffix is dropped");
check(articleTitle("<title></title><p>没有标题</p>") === "", "missing title stays empty");

check(titleFromArticle("在研究生的夜里，论文常常是一个人的事。台灯把桌子切开。") === "在研究生的夜里", "a long opening becomes a short title");
check(readTitle({ title: "" }, titleFromArticle("夜里读论文。")) === "夜里读论文", "an empty model title uses the article");
check(readTitle({ title: "炉边这一集" }, "夜里读论文") === "夜里读论文", "the placeholder title is not kept");
check(readTitle({ title: "谁把退出当成同意" }, "夜里读论文") === "谁把退出当成同意", "a real model title is kept");
check(sameOpening("先别急着说已经懂了这件事的含义，后面再说。", "先别急着说已经懂了这件事的含义，换个例子。"), "shared openings count as repeats");
check(!sameOpening("不是。", "不是这个意思。"), "a short reaction is not treated as a repeat");
check(!sameOpening("我听着有点沉。", "可是名单还在。"), "different openings both stay");

console.log("duration checks ok");

check(overrun(88.4, 1).includes("1 分 28 秒"), "a one-minute episode that ran 88 s is called long");
check(overrun(71.5, 1) === "", "71 s is within a one-minute episode");
check(overrun(200, 3) === "", "3 minutes allows some slack");
check(overrun(1200, 15) === "", "long episodes are not checked");
console.log("overrun checks ok");
