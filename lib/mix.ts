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

export function gapSeconds(pause: Pause, index: number): number {
  const jitter = ((index * 37) % 11) * 0.016;
  if (pause === "tight") return 0.05 + jitter * 0.4;
  if (pause === "think") return 0.34 + jitter;
  return 0.14 + jitter * 0.75;
}

export function levelClip(samples: Float32Array, target = 0.09): Float32Array {
  const level = rms(samples);
  if (level < 0.008) return samples;
  const gain = Math.min(1.7, Math.max(0.62, target / level));
  if (Math.abs(gain - 1) < 0.05) return samples;
  return Float32Array.from(samples, (sample) => sample * gain);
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
    const samples = levelClip(Float32Array.from(clip.samples));
    fade(samples, sampleRate, 12, 28);
    let start = cursor;
    if (clip.barge && placed.length) {
      const previous = placed[placed.length - 1];
      const previousEnd = previous.start + previous.clip.length;
      const overlap = Math.floor(sampleRate * 0.18);
      start = Math.max(previous.start, previousEnd - overlap);
      for (let at = start; at < previousEnd; at += 1) {
        const into = (at - start) / Math.max(1, previousEnd - start);
        previous.clip[at - previous.start] *= 1 - into * 0.55;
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
