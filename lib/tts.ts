import { spawn } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { member } from "./cast";
import { chapterFile } from "./chapters";
import { levelFilter, loudnessGainDb, mixDialogue, parseEbur128, rms, type Clip } from "./mix";
import { voiceDir, zipvoicePaths } from "./models";
import { openAiVoices, remoteSpeech } from "./remote";
import { deliveryPace } from "./speech";
import { cleanSpeech, splitSpeech } from "./text";
import type { CastMember, EngineConfig, Lang, ScriptTurn, ViewTurn } from "./types";

type Voice = { sid: number; speed: number };

const ZIP_REFS = [
  { file: "news-female.wav", text: "各位村民, 大家新年好! 近期, 湖北省武汉市等多个地区" },
  { file: "news-female-2.wav", text: "本台消息, 中共中央国务院, 近日印发关于构建数据基础制度, 更好发挥数据要素作用的意见." },
];

type SherpaModule = {
  OfflineTts: new (config: unknown) => SherpaTts;
  GenerationConfig?: new (config: Record<string, unknown>) => unknown;
  readWave?: (filename: string) => { samples: Float32Array; sampleRate: number };
  writeWave?: (filename: string, audio: { samples: Float32Array; sampleRate: number }) => void;
};

type SherpaAudio = { samples: Float32Array; sampleRate: number };

type SherpaTts = {
  generate: (input: unknown) => SherpaAudio;
  generateAsync?: (input: unknown) => Promise<SherpaAudio>;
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

function zipConfig(dir: string) {
  const files = zipvoicePaths(dir);
  return {
    model: {
      zipvoice: {
        tokens: files.tokens,
        encoder: files.encoder,
        decoder: files.decoder,
        vocoder: files.vocoder,
        lexicon: `${files.lexiconZh},${files.lexiconEn}`,
      },
      debug: false,
      numThreads: 3,
      provider: "cpu",
    },
    maxNumSentences: 1,
  };
}

async function getTts(dir: string, kind: "kokoro" | "zipvoice", lang: Lang): Promise<{ sherpa: SherpaModule; tts: SherpaTts }> {
  const key = `${dir}:${kind}:${kind === "kokoro" ? lang : "zh"}`;
  const sherpa = await loadSherpa();
  if (!cached || cached.key !== key) {
    await releaseVoices();
    cached = { key, tts: new sherpa.OfflineTts(kind === "zipvoice" ? zipConfig(dir) : configFor(dir, lang)) };
  }
  return { sherpa, tts: cached.tts };
}

/** Runs synthesis off the main thread when the addon can, so the page keeps getting progress while a line is spoken. */
async function render(tts: SherpaTts, input: unknown): Promise<SherpaAudio> {
  if (typeof tts.generateAsync === "function") return tts.generateAsync(input);
  await new Promise((resolve) => setImmediate(resolve));
  return tts.generate(input);
}

async function speak(sherpa: SherpaModule, tts: SherpaTts, text: string, voice: Voice, silenceScale = 0.2): Promise<SherpaAudio> {
  const speed = voice.speed;
  try {
    if (sherpa.GenerationConfig) {
      const generationConfig = new sherpa.GenerationConfig({
        sid: voice.sid,
        speed,
        silenceScale,
      });
      return await render(tts, { text, generationConfig });
    }
  } catch (error) {
    console.log("[lubian] generation config fallback", error instanceof Error ? error.message : "unknown");
  }
  return render(tts, { text, sid: voice.sid, speed });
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

const MAX_AUDIO_SECONDS = 46 * 60;

async function speakZip(
  sherpa: SherpaModule,
  tts: SherpaTts,
  dir: string,
  text: string,
  voice: Voice,
  speakerIndex: number,
): Promise<{ samples: Float32Array; sampleRate: number }> {
  const files = zipvoicePaths(dir);
  const ref = ZIP_REFS[speakerIndex % ZIP_REFS.length];
  if (!sherpa.readWave || !sherpa.GenerationConfig) throw new Error("当前的声音运行时读不了 ZipVoice。");
  const wave = sherpa.readWave(path.join(files.root, "test_wavs", ref.file));
  const generationConfig = new sherpa.GenerationConfig({
    numSteps: 4,
    speed: voice.speed,
    referenceAudio: wave.samples,
    referenceSampleRate: wave.sampleRate,
    referenceText: ref.text,
  });
  const audio = await render(tts, { text, sid: 0, speed: voice.speed, generationConfig });
  return { samples: Float32Array.from(audio.samples), sampleRate: audio.sampleRate || 24000 };
}

async function speakRemote(engine: EngineConfig["voice"], text: string, voiceName: string): Promise<{ samples: Float32Array; sampleRate: number }> {
  return remoteSpeech({
    endpoint: engine.endpoint,
    apiKey: engine.apiKey,
    model: engine.model,
    voice: voiceName,
    text,
  });
}

export async function synthesizeDialogue(options: {
  modelDir: string;
  lang: Lang;
  turns: ScriptTurn[];
  cast?: CastMember[];
  engine: EngineConfig["voice"];
  onLine: (index: number, total: number, name: string) => void;
}): Promise<{ turns: ViewTurn[]; samples: Float32Array; sampleRate: number; peaks: number[]; duration: number; warning: string }> {
  const useZip = options.engine.provider === "zipvoice" && options.lang === "zh";
  const useRemote = options.engine.provider === "openai";
  const local = useRemote ? null : await getTts(options.modelDir, useZip ? "zipvoice" : "kokoro", options.lang);
  const remoteNames = openAiVoices(
    options.engine.voice,
    options.turns.map((turn) => member(turn.speaker).openaiVoice),
  );
  const clips: Clip[] = [];
  const kept: ScriptTurn[] = [];
  let warning = useZip ? "" : options.engine.provider === "zipvoice" && options.lang === "en" ? "ZipVoice 的英文会丢词，这一集英文改用了 Kokoro。" : "";
  let voiced = 0;
  for (let index = 0; index < options.turns.length; index += 1) {
    if (voiced > MAX_AUDIO_SECONDS) {
      warning = "声音已经接近 46 分钟，后面的话这一集先不说了。这不是把时长偷偷截短。";
      break;
    }
    const turn = options.turns[index];
    const person = options.cast?.find((item) => item.id === turn.speaker) ?? member(turn.speaker);
    options.onLine(index + 1, options.turns.length, person.name);
    const pieces = splitSpeech(cleanSpeech(turn.text, options.lang), options.lang).filter(Boolean);
    if (!pieces.length) continue;
    const voice: Voice = options.lang === "zh" ? person.zh : person.en;
    const silence = turn.pause === "think" ? 0.28 : turn.pause === "tight" ? 0.16 : 0.2;
    const spoken: Float32Array[] = [];
    let sampleRate = 24000;
    for (let pieceIndex = 0; pieceIndex < pieces.length; pieceIndex += 1) {
      const piece = pieces[pieceIndex];
      const paced: Voice = {
        sid: voice.sid,
        speed: deliveryPace(voice.speed, piece, turn.pause, pieceIndex, pieces.length),
      };
      let audio: { samples: Float32Array; sampleRate: number };
      try {
        if (useRemote) {
          audio = await speakRemote(options.engine, piece, remoteNames[index % remoteNames.length] || person.openaiVoice);
        } else if (useZip && local) {
          audio = await speakZip(
            local.sherpa,
            local.tts,
            options.modelDir,
            piece,
            paced,
            Math.max(0, (options.cast ?? []).findIndex((item) => item.id === person.id)),
          );
        } else if (local) {
          const generated = await speak(local.sherpa, local.tts, piece, paced, silence);
          audio = { samples: Float32Array.from(generated.samples), sampleRate: generated.sampleRate || 24000 };
        } else {
          throw new Error("没有可用的声音模型。");
        }
      } catch (error) {
        if (useRemote || useZip) {
          throw new Error(
            `「${person.name}」这句话没有合成成功：${piece.slice(0, 28)}。${error instanceof Error ? error.message : ""}`.trim(),
          );
        }
        const simpler = piece.replace(/[^\u4e00-\u9fffa-zA-Z0-9，。！？、,.!?' ]/g, "");
        try {
          const generated = await speak(local!.sherpa, local!.tts, simpler || piece, paced, silence);
          audio = { samples: Float32Array.from(generated.samples), sampleRate: generated.sampleRate || 24000 };
        } catch {
          throw new Error(
            `「${person.name}」这句话没有合成成功：${piece.slice(0, 28)}。${error instanceof Error ? error.message : ""}`.trim(),
          );
        }
      }
      const samples = audio.samples;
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
      speaker: turn.speaker,
    });
    kept.push(turn);
  }
  if (!clips.length) throw new Error("没有合成出任何声音。");
  const mixed = mixDialogue(clips);
  if (rms(mixed.samples) < 0.01) throw new Error("混音结果几乎是静音。");
  const turns: ViewTurn[] = kept.map((turn, index) => {
    const person = options.cast?.find((item) => item.id === turn.speaker) ?? member(turn.speaker);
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

/** Integrated loudness of the mixed episode, measured by ffmpeg's EBU R128 meter. Null when ffmpeg is missing. */
function measureLoudness(samples: Float32Array, sampleRate: number): Promise<{ integrated: number; peak: number } | null> {
  return new Promise((resolve) => {
    const child = spawn("ffmpeg", ["-hide_banner", "-nostats", "-f", "f32le", "-ar", String(sampleRate), "-ac", "1", "-i", "pipe:0", "-af", "ebur128=peak=sample", "-f", "null", "-"], {
      stdio: ["pipe", "ignore", "pipe"],
    });
    let log = "";
    child.stderr.on("data", (chunk) => {
      log += String(chunk);
      if (log.length > 400_000) log = log.slice(-20_000);
    });
    child.on("error", () => resolve(null));
    child.on("close", () => resolve(parseEbur128(log)));
    child.stdin.on("error", () => undefined);
    child.stdin.end(Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength));
  });
}

function encodeMp3(samples: Float32Array, sampleRate: number, title: string, comment: string, meta = "", filter = ""): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const args = [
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
    ];
    let metaPath = "";
    if (meta) {
      metaPath = path.join(tmpdir(), `lubian-${process.pid}-chapters.txt`);
      writeFileSync(metaPath, meta);
      args.push("-i", metaPath, "-map_metadata", "1");
    }
    if (filter) args.push("-af", filter, "-ar", String(sampleRate));
    args.push(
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
    );
    const child = spawn("ffmpeg", args, { stdio: ["pipe", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk) => chunks.push(chunk as Buffer));
    let settled = false;
    const finish = (buffer: Buffer | null) => {
      if (settled) return;
      settled = true;
      if (metaPath) rmSync(metaPath, { force: true });
      resolve(buffer);
    };
    child.on("error", () => {
      if (meta) void encodeMp3(samples, sampleRate, title, comment, "", filter).then(finish);
      else finish(null);
    });
    child.on("close", (code) => {
      if (code === 0 && chunks.length) finish(Buffer.concat(chunks));
      else if (meta) void encodeMp3(samples, sampleRate, title, comment, "", filter).then(finish);
      else finish(null);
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
  chapters?: { label: string; start: number; end?: number }[];
}): Promise<{ file: string; ext: "mp3" | "wav" }> {
  const dir = await resolveAudioDir();
  const comment =
    options.lang === "zh"
      ? "Speech synthesized locally with open-source Kokoro 82M v1.1. Not a recording of a real person. Dialogue by Qwen3-4B-Instruct-2507."
      : "Speech synthesized locally with open-source Kokoro 82M v0.19. Not a recording of a real person. Dialogue by Qwen3-4B-Instruct-2507.";
  const meta = chapterFile({
    title: options.title || "炉边",
    duration: options.samples.length / options.sampleRate,
    chapters: options.chapters || [],
  });
  const loudness = await measureLoudness(options.samples, options.sampleRate);
  const gain = loudness ? loudnessGainDb(loudness.integrated) : 0;
  if (loudness) console.log(`[lubian] loudness id=${options.id} measured=${loudness.integrated} LUFS peak=${loudness.peak} gain=${gain} dB`);
  const mp3 = await encodeMp3(options.samples, options.sampleRate, options.title || "炉边", comment, meta, gain ? levelFilter(gain) : "");
  if (mp3 && mp3.length > 1000) {
    const file = path.join(dir, `${options.id}.mp3`);
    await writeFile(file, mp3);
    return { file, ext: "mp3" };
  }
  const file = path.join(dir, `${options.id}.wav`);
  await writeFile(file, encodeWav(options.samples, options.sampleRate));
  return { file, ext: "wav" };
}

const PREVIEW_LINE = {
  zh: "不是，有效是模糊的。",
  en: "Not quite. The point is still open.",
} as const;

export async function previewLine(options: {
  modelDir: string;
  lang: Lang;
  voice: { sid: number; speed: number };
  /** A line from the draft, to hear it before the whole episode is voiced. */
  text?: string;
}): Promise<Buffer> {
  const { sherpa, tts } = await getTts(options.modelDir, "kokoro", options.lang);
  const line = options.text ? cleanSpeech(options.text.slice(0, 180), options.lang) : "";
  const audio = await speak(sherpa, tts, line || PREVIEW_LINE[options.lang], options.voice, 0.2);
  const sampleRate = audio.sampleRate || 24000;
  const samples = trimSilence(Float32Array.from(audio.samples), sampleRate);
  return encodeWav(samples, sampleRate);
}
