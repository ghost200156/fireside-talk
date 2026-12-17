import { tidyLine, splitReactions, varyOpeners, validateTurns, inventedAnecdotes } from "../lib/text.ts";
function check(c, m) { if (!c) throw new Error(m); }
const t = (speaker, text) => ({ speaker, text, pause: "beat", barge: false });
const en = [t("lin","So the map is about silence?"), t("zhou","Not silence. Places you do not have to buy anything."), t("lin","So a schoolyard open after dark counts too?"), t("zhou","Exactly. That is where the map lives, no sales at all."), t("lin","So a river path that turns into a cafe is off it?"), t("zhou","Exactly. The shift to commerce cuts it off for good.")];
const out = varyOpeners(en);
check(out[0].text === en[0].text, "first So stays");
check(out[2].text === "A schoolyard open after dark counts too?", "repeated So is dropped: " + out[2].text);
check(out[5].text.startsWith("The shift"), "repeated Exactly is dropped: " + out[5].text);
check(varyOpeners([t("lin","So?"), t("zhou","So what.")])[1].text === "So what.", "a short reaction is kept whole");
const zh = varyOpeners([t("lin","所以不是没发言，是被礼貌地放过去了？"), t("chen","对，我那会直接问了。"), t("lin","所以对齐，不是让大家安心，是让所有人知道边界。")]);
check(zh[2].text.startsWith("对齐"), "Chinese repeat dropped: " + zh[2].text);
const qa = Array.from({ length: 12 }, (_, i) => t(i % 2 ? "zhou" : "lin", i % 3 === 2 ? "Yes, because the park is fenced off at night now." : "But what if it is closed?"));
qa.push(t("lin","Hold on."), t("zhou","Fair."));
check(validateTurns(qa, 2, "en") === "pingpong", "a Q&A ping-pong is caught: " + validateTurns(qa, 2, "en"));
check(validateTurns(qa, 2, "en", "interview") !== "pingpong", "an interview may be led by questions");
{
  const lines = [t("lin","What if a city's quiet spots are its most honest places?"), t("zhou","Not quite. A library entrance is passive, but it is still a place people visit."), t("lin","Hold on—what if the silence is just empty space?"), t("zhou","Right. Short."), t("lin","对。可是图书馆门口那块台阶，其实一直有人坐着看书。")];
  const split = splitReactions(lines);
  check(split.length === 8, "three reactions become their own beats: " + split.length);
  check(split[1].text === "Not quite." && split[1].speaker === "zhou" && split[1].pause === "tight", "reaction kept by its speaker");
  check(split[2].text.startsWith("A library"), "rest follows");
  check(split[3].text === "Hold on." && split[4].text.startsWith("What if"), "a dash cut-off becomes a reaction");
  check(split[5].text === "Right. Short.", "a short line is left whole");
  check(split[6].text === "对。" && split[7].text.startsWith("可是"), "Chinese reaction split");
  check(splitReactions([lines[1]])[0] === lines[1], "the opening line is never split");
}
check(tidyLine("No—because the mind *starts* a sentence, **really**.") === "No—because the mind starts a sentence, really.", "markdown emphasis is dropped");
check(tidyLine("2 * 3 = 6") === "2 * 3 = 6", "a lone asterisk stays");
console.log("text checks ok");

const paper = "台灯把桌子切成一块很小的亮，PDF 翻到第三页。我自己试过把一段读给朋友听。读到「用户因此更满意」的时候，她只问了一句：满意的人，是不是本来就会留下的那些人？";
const flagged = inventedAnecdotes([{ text: "但政策类文章，我读了三遍才懂。" }, { text: "我那天读完，问了三个问题。" }, { text: "我试过读给朋友听，她问：退出的算不算？" }, { text: "对，我翻到第三页就卡住了。" }], paper);
check(flagged.length === 2 && flagged[0].includes("三遍") && flagged[1].includes("三个问题"), "invented first-person counts are flagged, retold article moments are not: " + JSON.stringify(flagged));
const meet = "我旁边的人低声说，这个方案上周就被否过。没有人接。";
check(inventedAnecdotes([{ text: "我上周在会上，说要等大家点头才走。" }], meet).length === 1, "an invented deed after a known time word is flagged");
check(inventedAnecdotes([{ text: "上周的方案，被否了。" }], meet).length === 0, "a line without a personal claim is not flagged");
