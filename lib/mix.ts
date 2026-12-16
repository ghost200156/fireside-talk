import type { Pause } from "./types";

export type Clip = {
  samples: Float32Array;
  sampleRate: number;
  pause: Pause;
  barge: boolean;
};

export type MixResult = {
  samples: Float32Array;
  sampleRate: number;
  spans: { start: number; end: number }[];
  peaks: number[];
  duration: number;
};

function gapSeconds(pause: Pause, index: number): number {
  const jitter = ((index * 37) % 7) * 0.012;
  if (pause === "tight") return 0.1 + jitter;
  if (pause === "think") return 0.46 + jitter;
  return 0.26 + jitter;
}

function fade(samples: Float32Array, sampleRate: number, inMs: number, outMs: number) {
  const fadeIn = Math.min(samples.length, Math.floor((sampleRate * inMs) / 1000));
  const fadeOut = Math.min(samples.length, Math.floor((sampleRate * outMs) / 1000));
  for (let index = 0; index < fadeIn; index += 1) samples[index] *= index / fadeIn;
  for (let index = 0; index < fadeOut; index += 1) {
    const at = samples.length - 1 - index;
    samples[at] *= index / fadeOut;
  }
}

export function mixDialogue(clips: Clip[]): MixResult {
  const sampleRate = clips[0]?.sampleRate || 24000;
  const placed: { start: number; clip: Float32Array }[] = [];
  const spans: { start: number; end: number }[] = [];
  let cursor = Math.floor(sampleRate * 0.18);
  clips.forEach((clip, index) => {
    const samples = Float32Array.from(clip.samples);
    fade(samples, sampleRate, 12, 28);
    let start = cursor;
    if (clip.barge && placed.length) {
      const overlap = Math.floor(sampleRate * 0.12);
      start = Math.max(0, cursor - overlap);
      const previous = placed[placed.length - 1];
      const previousEnd = previous.start + previous.clip.length;
      const duckFrom = Math.max(previous.start, start);
      for (let at = duckFrom; at < previousEnd; at += 1) {
        const into = (at - duckFrom) / Math.max(1, previousEnd - duckFrom);
        previous.clip[at - previous.start] *= 1 - into * 0.85;
      }
    }
    placed.push({ start, clip: samples });
    const end = start + samples.length;
    spans.push({ start: start / sampleRate, end: end / sampleRate });
    const gap = Math.floor(sampleRate * gapSeconds(clip.pause, index));
    cursor = end + gap;
  });
  const total = Math.max(cursor + Math.floor(sampleRate * 0.35), 1);
  const mixed = new Float32Array(total);
  for (const item of placed) {
    for (let index = 0; index < item.clip.length; index += 1) {
      mixed[item.start + index] += item.clip[index];
    }
  }
  let peak = 0;
  for (let index = 0; index < mixed.length; index += 1) peak = Math.max(peak, Math.abs(mixed[index]));
  const gain = peak > 0.94 ? 0.94 / peak : 1;
  if (gain !== 1) {
    for (let index = 0; index < mixed.length; index += 1) mixed[index] *= gain;
  }
  return {
    samples: mixed,
    sampleRate,
    spans,
    peaks: waveformPeaks(mixed, Math.min(240, Math.max(72, Math.round(mixed.length / sampleRate / 6)))),
    duration: mixed.length / sampleRate,
  };
}

export function waveformPeaks(samples: Float32Array, bars: number): number[] {
  const size = Math.max(1, Math.floor(samples.length / bars));
  const peaks: number[] = [];
  for (let bar = 0; bar < bars; bar += 1) {
    let max = 0;
    const start = bar * size;
    const end = Math.min(samples.length, start + size);
    for (let index = start; index < end; index += 8) max = Math.max(max, Math.abs(samples[index] || 0));
    peaks.push(max);
  }
  const top = Math.max(...peaks, 0.001);
  return peaks.map((value) => Math.round((value / top) * 1000) / 1000);
}

export function rms(samples: Float32Array): number {
  if (!samples.length) return 0;
  let sum = 0;
  const step = Math.max(1, Math.floor(samples.length / 8000));
  let count = 0;
  for (let index = 0; index < samples.length; index += step) {
    sum += samples[index] * samples[index];
    count += 1;
  }
  return Math.sqrt(sum / Math.max(1, count));
}
