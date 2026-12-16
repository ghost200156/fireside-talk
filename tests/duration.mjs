import { chapterBudget, parseMinutes, planFor, shortfall, usesChapters } from "../lib/plan.ts";
import { estimateSpeechSeconds } from "../lib/speech.ts";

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
check(halfHour.stopAt >= 26 * 60 && halfHour.stopAt < 30 * 60, "writing stops just short of padding");
check(halfHour.warnBelow === 24 * 60, "a half hour warns below 24 minutes");

const quarter = chapterBudget(15);
check(quarter.parts >= 4 && quarter.parts < halfHour.parts, "15 minutes uses fewer stretches");

check(planFor(8).maxTurns === 36, "an 8 minute plan is one sitting");
check(planFor(20).minutes === 20 && planFor(20).maxTurns <= 40, "an unlisted length still has a plan");

check(shortfall(10 * 60, 30).includes("没有达到 30 分钟"), "a short half hour is named");
check(shortfall(10 * 60, 30).includes("没有用静音"), "silence is not used to fill time");
check(shortfall(28 * 60, 30) === "", "a long enough episode is not warned");
check(shortfall(40, 1) === "", "a one minute episode can be a little short");

const turns = Array.from({ length: 10 }, () => ({ text: "字".repeat(38) }));
const seconds = estimateSpeechSeconds(turns, "zh");
check(seconds > 90 && seconds < 130, `Chinese rate was ${seconds}`);
const english = estimateSpeechSeconds([{ text: "one two three four five" }, { text: "six seven eight" }], "en");
check(english > 2 && english < 6, `English rate was ${english}`);

console.log("duration checks ok");
