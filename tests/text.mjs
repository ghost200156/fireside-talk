import { varyOpeners, validateTurns } from "../lib/text.ts";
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
console.log("text checks ok");
