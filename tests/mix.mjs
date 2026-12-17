import { gapSeconds, levelClip, levelFilter, loudnessGainDb, mixDialogue, parseEbur128, rms } from "../lib/mix.ts";

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function tone(amplitude, length = 4800) {
  const samples = new Float32Array(length);
  for (let index = 0; index < length; index += 1) samples[index] = Math.sin(index / 7) * amplitude;
  return samples;
}

const quiet = levelClip(tone(0.055 * Math.SQRT2));
const loud = levelClip(tone(0.14 * Math.SQRT2));
const quietLevel = rms(quiet);
const loudLevel = rms(loud);
check(quietLevel > 0.07 && quietLevel < 0.12, `quiet clip landed at ${quietLevel}`);
check(loudLevel > 0.07 && loudLevel < 0.12, `loud clip landed at ${loudLevel}`);
check(Math.abs(quietLevel - loudLevel) < 0.02, `levels still differ by ${Math.abs(quietLevel - loudLevel)}`);

const gaps = [0, 1, 2, 3, 4, 5].map((index) => gapSeconds("beat", index));
check(Math.max(...gaps) - Math.min(...gaps) > 0.04, "beat gaps are not a single fixed length");
check(gapSeconds("tight", 3) < gapSeconds("beat", 3), "a tight reaction is closer than a normal turn");
check(gapSeconds("think", 3) > gapSeconds("beat", 3), "a thinking pause is longer");

const mixed = mixDialogue([
  { samples: tone(0.04), sampleRate: 24000, pause: "beat", barge: false },
  { samples: tone(0.22, 2400), sampleRate: 24000, pause: "tight", barge: true },
]);
check(mixed.spans[1].start < mixed.spans[0].end, "a short overlap starts before the previous line ends");
check(rms(mixed.samples) > 0.02, "the mix is not silent");

check(loudnessGainDb(-23.5) === 5.5, "a quiet episode is lifted to -18 LUFS");
check(loudnessGainDb(-40) === 9, "the lift stops at 9 dB");
check(loudnessGainDb(-8) === -6, "a loud episode is turned down, at most 6 dB");
check(loudnessGainDb(-80) === 0, "silence is left alone");
check(levelFilter(5.5).startsWith("volume=5.5dB,alimiter=limit=0.841"), "the limiter sits at -1.5 dBFS");
const parsed = parseEbur128("t: 1 I: -30 LUFS\n  Summary:\n\n  Integrated loudness:\n    I:         -23.5 LUFS\n    Threshold: -33.7 LUFS\n\n  True peak:\n    Peak:       -2.6 dBFS");
check(parsed && parsed.integrated === -23.5 && parsed.peak === -2.6, "the summary, not a running line, is read");
check(gapSeconds("beat", 2, 1) > gapSeconds("beat", 2, 0) && gapSeconds("beat", 2, -1) < gapSeconds("beat", 2, 0), "a change of speaker leaves a little more room, the same speaker a little less");
const alt = (speaker) => ({ samples: tone(0.1, 4800), sampleRate: 24000, pause: "beat", barge: false, speaker });
const swapped = mixDialogue([alt("a"), alt("b"), alt("a"), alt("b")]);
const same = mixDialogue([alt("a"), alt("a"), alt("a"), alt("a")]);
check(swapped.duration > same.duration + 0.2, "alternating speakers take a little longer than one speaker");
console.log("mix checks ok");
