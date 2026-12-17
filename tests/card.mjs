import { quotable, wrapText } from "../lib/card.ts";
function check(c, m) { if (!c) throw new Error(m); }
const measure = (text) => text.length * 10;
const zh = wrapText(measure, "我见过一个会，开了40分钟，白板六根箭，没人动。", 100, 2);
check(zh.length === 2 && zh[1].endsWith("…"), "Chinese wraps by character and ends with an ellipsis: " + JSON.stringify(zh));
const en = wrapText(measure, "Places where you do not have to buy anything at all", 200, 3);
check(en.every((line) => !/^\s|\s$/.test(line)) && en[0].split(" ").length > 1, "English wraps by word: " + JSON.stringify(en));
check(!en.join(" ").includes("…") || en.length === 3, "no ellipsis when it fits");
const t = (text, name = "A") => ({ speaker: "lin", name, seal: "", ink: "", tint: "", text, start: 0, end: 1, barge: false });
const q = quotable([t("开场一句，直接进话题，讲一个场景出来。"), t("那后来选了什么？"), t("选了B，但没人说清楚为什么，三轮之后才提出来。"), t("对。")]);
check(q.text.startsWith("选了B"), "a statement with a detail is quoted: " + q.text);
console.log("card checks ok");
