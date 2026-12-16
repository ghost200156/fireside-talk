import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { member } from "./cast";
import { mixDialogue, rms, type Clip } from "./mix";
import { voiceDir } from "./models";
import { cleanSpeech, splitSpeech } from "./text";
import type { Lang, ScriptTurn, SpeakerId, ViewTurn } from "./types";

type Voice = { sid: number; speed: number; name: string };

const VOICEBOOK: Record<Lang, Record<SpeakerId, Voice>> = {
  zh: {
    lin: { sid: 15, speed: 1, name: "zf_022" },
    zhou: { sid: 59, speed: 0.96, name: "zm_010" },
    chen: { sid: 45, speed: 1.04, name: "zf_078" },
  },
  en: {
    lin: { sid: 1, speed: 1, name: "af_bella" },
    zhou: { sid: 6, speed: 0.97, name: "am_michael" },
    chen: { sid: 7, speed: 1.03, name: "bf_emma" },
  },
};

type SherpaModule = {
  OfflineTts: new (config: unknown) => SherpaTts;
  GenerationConfig?: new (config: { sid: number; speed: number; silenceScale?: number }) => unknown;
  writeWave?: (filename: string, audio: { samples: Float32Array; sampleRate: number }) => void;
};

type SherpaTts = {
  generate: (input: unknown) => { samples: Float32Array; sampleRate: number };
  free?: () => void;
};

let cached: { key: string; tts: SherpaTts } | null = null;

async function loadSherpa(): Promise<SherpaModule> {
  const imported = (await import("sherpa-onnx-node")) as unknown as SherpaModule & { default?: SherpaModule };
  return imported.OfflineTts ? imported : (imported.default as SherpaModule);
}

function configFor(dir: string, lang: Lang) {
  const root = voiceDir(dir, lang);
  const lexiconRoot = voiceDir(dir, "zh");
  const kokoro = {
    model: path.join(root, "model.onnx"),
    voices: path.join(root, "voices.bin"),
    tokens: path.join(root, "tokens.txt"),
    lexicon:
      lang === "zh"
        ? [path.join(lexiconRoot, "lexicon-us-en.txt"), path.join(lexiconRoot, "lexicon-zh.txt")].join(",")
        : [path.join(lexiconRoot, "lexicon-us-en.txt"), path.join(lexiconRoot, "lexicon-gb-en.txt")].join(","),
  };
  return {
    model: {
      kokoro,
      debug: false,
      numThreads: 3,
      provider: "cpu",
    },
    maxNumSentences: 1,
  };
}

export async function releaseVoices(): Promise<void> {
  if (!cached) return;
  try {
    cached.tts.free?.();
  } catch {
    // Native handles are best-effort.
  }
  cached = null;
}

async function getTts(dir: string, lang: Lang): Promise<{ sherpa: SherpaModule; tts: SherpaTts }> {
  const key = `${dir}:${lang}`;
  const sherpa = await loadSherpa();
  if (!cached || cached.key !== key) {
    await releaseVoices();
    cached = { key, tts: new sherpa.OfflineTts(configFor(dir, lang)) };
  }
  return { sherpa, tts: cached.tts };
}

function speak(sherpa: SherpaModule, tts: SherpaTts, text: string, voice: Voice) {
  const speed = voice.speed;
  try {
    if (sherpa.GenerationConfig) {
      const generationConfig = new sherpa.GenerationConfig({
        sid: voice.sid,
        speed,
        silenceScale: 0.22,
      });
      return tts.generate({ text, generationConfig });
    }
  } catch (error) {
    console.log("[lubian] generation config fallback", error instanceof Error ? error.message : "unknown");
  }
  return tts.generate({ text, sid: voice.sid, speed });
}

function trimSilence(samples: Float32Array, sampleRate: number): Float32Array {
  const hop = Math.max(1, Math.floor(sampleRate * 0.02));
  const quiet = (from: number) => {
    const to = Math.min(samples.length, from + hop);
    let sum = 0;
    for (let index = from; index < to; index += 1) sum += samples[index] * samples[index];
    return Math.sqrt(sum / Math.max(1, to - from)) < 0.012;
  };
  let start = 0;
  let end = samples.length;
  while (start + hop < end && quiet(start)) start += hop;
  while (end - hop > start && quiet(end - hop)) end -= hop;
  const pad = Math.floor(sampleRate * 0.04);
  start = Math.max(0, start - pad);
  end = Math.min(samples.length, end + pad);
  if (end - start < sampleRate * 0.15) return samples;
  return samples.slice(start, end);
}

function joinPieces(pieces: Float32Array[], sampleRate: number): Float32Array {
  const gap = Math.floor(sampleRate * 0.14);
  const total = pieces.reduce((sum, piece) => sum + piece.length, 0) + gap * Math.max(0, pieces.length - 1);
  const merged = new Float32Array(total);
  let cursor = 0;
  pieces.forEach((piece, index) => {
    merged.set(piece, cursor);
    cursor += piece.length;
    if (index < pieces.length - 1) cursor += gap;
  });
  return merged;
}

const MAX_AUDIO_SECONDS = 12 * 60;

export async function synthesizeDialogue(options: {
  modelDir: string;
  lang: Lang;
  turns: ScriptTurn[];
  onLine: (index: number, total: number, name: string) => void;
}): Promise<{ turns: ViewTurn[]; samples: Float32Array; sampleRate: number; peaks: number[]; duration: number; warning: string }> {
  const { sherpa, tts } = await getTts(options.modelDir, options.lang);
  const clips: Clip[] = [];
  const kept: ScriptTurn[] = [];
  let warning = "";
  let voiced = 0;
  for (let index = 0; index < options.turns.length; index += 1) {
    if (voiced > MAX_AUDIO_SECONDS) {
      warning = "声音已经接近 12 分钟，后面的话这一集先不说了。";
      break;
    }
    const turn = options.turns[index];
    const person = member(turn.speaker);
    options.onLine(index + 1, options.turns.length, person.name);
    const pieces = splitSpeech(cleanSpeech(turn.text, options.lang), options.lang).filter(Boolean);
    if (!pieces.length) continue;
    const voice = VOICEBOOK[options.lang][turn.speaker];
    const spoken: Float32Array[] = [];
    let sampleRate = 24000;
    for (const piece of pieces) {
      let audio;
      try {
        audio = speak(sherpa, tts, piece, voice);
      } catch (error) {
        const simpler = piece.replace(/[^\u4e00-\u9fffa-zA-Z0-9，。！？、,.!? ]/g, "");
        try {
          audio = speak(sherpa, tts, simpler || piece, voice);
        } catch {
          throw new Error(
            `「${person.name}」这句话没有合成成功：${piece.slice(0, 28)}。${error instanceof Error ? error.message : ""}`.trim(),
          );
        }
      }
      const samples = Float32Array.from(audio.samples);
      sampleRate = audio.sampleRate || sampleRate;
      if (rms(samples) < 0.008 || samples.length < sampleRate * 0.15) {
        throw new Error(`「${person.name}」的声音几乎是空的：${piece.slice(0, 28)}。已停下来，没有悄悄跳过。`);
      }
      spoken.push(samples);
      voiced += samples.length / sampleRate;
    }
    clips.push({
      samples: trimSilence(joinPieces(spoken, sampleRate), sampleRate),
      sampleRate,
      pause: turn.pause,
      barge: turn.barge,
    });
    kept.push(turn);
  }
  if (!clips.length) throw new Error("没有合成出任何声音。");
  const mixed = mixDialogue(clips);
  if (rms(mixed.samples) < 0.01) throw new Error("混音结果几乎是静音。");
  const turns: ViewTurn[] = kept.map((turn, index) => {
    const person = member(turn.speaker);
    const span = mixed.spans[index];
    return {
      speaker: turn.speaker,
      name: person.name,
      seal: person.seal,
      ink: person.ink,
      tint: person.tint,
      text: turn.text,
      start: span?.start ?? 0,
      end: span?.end ?? 0,
      barge: turn.barge,
    };
  });
  return {
    turns,
    samples: mixed.samples,
    sampleRate: mixed.sampleRate,
    peaks: mixed.peaks,
    duration: mixed.duration,
    warning,
  };
}

function encodeWav(samples: Float32Array, sampleRate: number): Buffer {
  const pcm = Buffer.alloc(samples.length * 2);
  for (let index = 0; index < samples.length; index += 1) {
    const value = Math.max(-1, Math.min(1, samples[index]));
    pcm.writeInt16LE(value < 0 ? value * 0x8000 : value * 0x7fff, index * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function encodeMp3(samples: Float32Array, sampleRate: number, title: string, comment: string): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const child = spawn(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "f32le",
        "-ar",
        String(sampleRate),
        "-ac",
        "1",
        "-i",
        "pipe:0",
        "-codec:a",
        "libmp3lame",
        "-b:a",
        "80k",
        "-metadata",
        "artist=炉边",
        "-metadata",
        `title=${title.replace(/[\r\n=]/g, " ").slice(0, 80)}`,
        "-metadata",
        `comment=${comment.replace(/[\r\n]/g, " ").slice(0, 240)}`,
        "-f",
        "mp3",
        "pipe:1",
      ],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk) => chunks.push(chunk as Buffer));
    child.on("error", () => resolve(null));
    child.on("close", (code) => {
      if (code === 0 && chunks.length) resolve(Buffer.concat(chunks));
      else resolve(null);
    });
    const payload = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
    child.stdin.end(payload);
  });
}

export async function resolveAudioDir(): Promise<string> {
  const preferred = path.join(process.cwd(), "data", "audio");
  try {
    await mkdir(preferred, { recursive: true });
    const probe = path.join(preferred, ".write-probe");
    await writeFile(probe, "ok");
    await rm(probe, { force: true });
    return preferred;
  } catch {
    const fallback = path.join(tmpdir(), "lubian-audio");
    await mkdir(fallback, { recursive: true });
    return fallback;
  }
}

export async function writeEpisode(options: {
  id: string;
  samples: Float32Array;
  sampleRate: number;
  title: string;
  lang: Lang;
}): Promise<{ file: string; ext: "mp3" | "wav" }> {
  const dir = await resolveAudioDir();
  const comment =
    options.lang === "zh"
      ? "Speech synthesized locally with open-source Kokoro 82M v1.1. Not a recording of a real person. Dialogue by Qwen3-4B-Instruct-2507."
      : "Speech synthesized locally with open-source Kokoro 82M v0.19. Not a recording of a real person. Dialogue by Qwen3-4B-Instruct-2507.";
  const mp3 = await encodeMp3(options.samples, options.sampleRate, options.title || "炉边", comment);
  if (mp3 && mp3.length > 1000) {
    const file = path.join(dir, `${options.id}.mp3`);
    await writeFile(file, mp3);
    return { file, ext: "mp3" };
  }
  const file = path.join(dir, `${options.id}.wav`);
  await writeFile(file, encodeWav(options.samples, options.sampleRate));
  return { file, ext: "wav" };
}
