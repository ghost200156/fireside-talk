import { estimateSpeechSeconds, fitToLength, speechBudget, tightenLine } from "../lib/speech.ts";
function check(c, m) { if (!c) throw new Error(m); }
const zh = ["我见过一个会，开了40分钟，白板六根箭，没人动。","我上周开组会，就因为没说清，被直接否了。","可邮件里说的否决理由，没贴到白板上。","所以大家又从零开始？","那会后，我直接改了流程——把邮件发在白板备注里。","但有人说过，决定太快，会漏掉没发言的人。","我见过一个项目，前半场说的方案，后半场全被压下去了。","那后来选了什么？","选了B，但没人说清楚为什么。","可B是第三轮才提的，之前被放过去三次。","所以不是没发言，是被礼貌地放过去了？","对。我那会直接问了——‘你当时说不，现在为啥改？’","但这样反而让会议更长，效率更低。","那有没有人说，对齐目标其实没用？","有。一个项目组，目标对齐后，没人说选了什么，最后谁都没责任。","所以对齐，不是让大家安心，是让所有人知道——我们到底没选什么。","我之前以为对齐是共识，现在觉得是边界。","那如果没人能复述选了什么，这场会就只是犹豫的合集。"];
const ids = ["lin","chen","zhou"];
const turns = zh.map((text, i) => ({ speaker: ids[i % 3], text }));
const before = estimateSpeechSeconds(turns, "zh");
const fit = fitToLength(turns, "zh", 60);
const after = estimateSpeechSeconds(fit.turns, "zh");
check(before > 70, "the sample is long: " + before);
check(after <= 60 * 1.12, "trimmed to about a minute: " + after);
check(fit.turns[0] === turns[0] && fit.turns.at(-1) === turns.at(-1), "opening and closing stay");
check(fit.turns.length >= 8, "still a conversation");
check(fitToLength(turns.slice(0, 10), "zh", 600).dropped === 0, "a short script is untouched");
const long = "That is the point. Cities are maps of what you can buy, and the second map is everything left over when you stop paying. It is also full of places nobody designed for strolling at all, like loading docks.";
const cut = tightenLine(long, "en");
check(cut.split(/\s+/).length <= 24 && cut.startsWith("That is the point."), "an English run-on keeps its first sentences: " + cut);
check(tightenLine("Short and fine.", "en") === "Short and fine.", "a short line is left alone");
check(speechBudget(60, 16, "zh") > 200 && speechBudget(60, 16, "zh") < 260, "a minute is about 230 characters");
console.log("speech checks ok", before.toFixed(1), "->", after.toFixed(1), "dropped", fit.dropped);
