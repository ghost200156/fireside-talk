import { gapSeconds, levelClip, mixDialogue, rms } from "../lib/mix.ts";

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

console.log("mix checks ok");
