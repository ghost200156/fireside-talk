import { toShowNotes, toSrt, toVtt } from "../lib/notes.ts";

function check(condition, message) {
  if (!condition) throw new Error(message);
}

const turns = [
  { name: "林晚", text: "有效是对谁有效？", start: 0.2, end: 2.4 },
  { name: "周屿", text: "退出的人没有同意。", start: 2.7, end: 5.1 },
];

const vtt = toVtt(turns);
check(vtt.startsWith("WEBVTT"), "subtitles start as WebVTT");
check(vtt.includes("00:00:00.200 --> 00:00:02.400"), "a cue uses the spoken times");
check(vtt.includes("林晚：有效是对谁有效？"), "a cue names the speaker");

const srt = toSrt(turns);
check(srt.includes("00:00:02,700 --> 00:00:05,100"), "srt uses a comma before milliseconds");
check(srt.startsWith("1\n"), "srt starts at cue one");

const notes = toShowNotes({ title: "夜里读论文", turns, minutes: 1, ticks: [{ label: "先问有效", start: 2.7 }] });
check(notes.startsWith("# 夜里读论文"), "show notes lead with the title");
check(notes.includes("林晚、周屿"), "show notes name the table");
check(notes.includes("**周屿** 退出的人没有同意。"), "show notes keep each line");
check(notes.includes("- 00:02 先问有效"), "a chapter stamp is minutes and seconds");

console.log("notes checks ok");
