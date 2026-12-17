import { randomUUID } from "node:crypto";
import { rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { member, scriptLabel, voiceLabel, voiceNote } from "./cast";
import { chapterTicks } from "./chapters";
import { ggufPath, prepareModels } from "./models";
import { shortfall } from "./plan";
import { rewriteLine, writeScript } from "./script";
import { cleanArticle, detectLanguage } from "./text";
import { releaseVoices, synthesizeDialogue, writeEpisode } from "./tts";
import type { CastMember, ChapterMark, EngineConfig, JobView, Lang, Minutes, Pause, SeatCount, SpeakerId, ViewTurn } from "./types";
import type { ScriptTurn } from "./types";

type Job = {
  id: string;
  status: JobView["status"];
  stage: string;
  detail: string;
  progress: number;
  speakers: SeatCount;
  minutes: Minutes;
  engine: EngineConfig;
  cast: CastMember[];
  host: boolean;
  tone: string;
  output: "auto" | Lang;
  script: ScriptTurn[];
  title: string;
  language: Lang;
  chapters: ChapterMark[];
  turns: ViewTurn[];
  speakingIndex: number | null;
  duration: number;
  peaks: number[];
  audioExt: "mp3" | "wav" | null;
  audioPath: string;
  engineVoice: string;
  note: string;
  warning: string;
  error: string;
  article: string;
  createdAt: number;
};

type Store = { jobs: Map<string, Job>; active: boolean };

const store: Store = ((globalThis as { __lubian?: Store }).__lubian ??= {
  jobs: new Map<string, Job>(),
  active: false,
});

function previewTurns(turns: ScriptTurn[], cast: CastMember[]): ViewTurn[] {
  return turns.map((turn) => {
    const person = cast.find((item) => item.id === turn.speaker) ?? member(turn.speaker);
    return {
      speaker: turn.speaker,
      name: person.name,
      seal: person.seal,
      ink: person.ink,
      tint: person.tint,
      text: turn.text,
      start: 0,
      end: 0,
      barge: turn.barge,
    };
  });
}

export function toView(job: Job): JobView {
  return {
    id: job.id,
    status: job.status,
    stage: job.stage,
    detail: job.detail,
    progress: job.progress,
    speakers: job.speakers,
    minutes: job.minutes,
    title: job.title,
    language: job.language,
    chapters: job.chapters,
    cast: job.cast,
    turns: job.turns,
    speakingIndex: job.speakingIndex,
    duration: job.duration,
    peaks: job.peaks,
    audioExt: job.audioExt,
    engineScript: scriptLabel(job.engine.script.provider, job.engine.script.model),
    engineVoice: job.engineVoice,
    voiceNote: voiceNote(job.engine.voice.provider, job.language),
    note: job.note,
    warning: job.warning,
    error: job.error,
  };
}

export function getJob(id: string): Job | undefined {
  return store.jobs.get(id);
}

export function isBusy(): boolean {
  return store.active;
}

function patch(job: Job, partial: Partial<Job>) {
  Object.assign(job, partial);
}

function releaseSecrets(job: Job) {
  job.article = "";
  job.engine.script.apiKey = "";
  job.engine.voice.apiKey = "";
}

function readTurns(raw: unknown, cast: CastMember[]): ScriptTurn[] | null {
  if (!Array.isArray(raw)) return null;
  const allowed = new Set(cast.map((person) => person.id));
  const turns: ScriptTurn[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as { speaker?: unknown; text?: unknown };
    const speaker = String(row.speaker ?? "") as SpeakerId;
    const text = String(row.text ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 180);
    if (!allowed.has(speaker) || text.length < 1) continue;
    const pause: Pause = /[?？]/.test(text) ? "think" : text.length <= 12 ? "tight" : "beat";
    turns.push({ speaker, text, pause, barge: false });
  }
  if (turns.length < 4 || turns.length > 220) return null;
  return turns;
}

async function sweep() {
  const cutoff = Date.now() - 2 * 60 * 60 * 1000;
  for (const [id, job] of store.jobs) {
    if (job.createdAt < cutoff && job.status !== "running") {
      if (job.audioPath) await rm(job.audioPath, { force: true });
      store.jobs.delete(id);
    }
  }
}

async function run(job: Job) {
  const started = Date.now();
  const article = cleanArticle(job.article);
  const language = job.output === "zh" || job.output === "en" ? job.output : detectLanguage(article);
  const voiceKind =
    job.engine.voice.provider === "openai" ? "none" : job.engine.voice.provider === "zipvoice" ? "zipvoice" : "kokoro";
  patch(job, { language, engineVoice: voiceLabel(language, job.engine.voice.provider) });
  try {
    patch(job, { status: "running", stage: "准备", detail: "正在看文稿有多长…", progress: 0.03 });
    const dir = await prepareModels({
      needScript: job.engine.script.provider === "local",
      voice: voiceKind,
      lang: language,
      onProgress: (ratio, label) => {
        patch(job, {
          stage: "准备",
          detail: ratio >= 1 ? `${label}已经在本地。` : `正在准备${label}（开源，不收费）… ${Math.round(ratio * 100)}%`,
          progress: 0.04 + ratio * 0.1,
        });
      },
    });
    if (Date.now() - started > 12 * 60 * 1000) {
      throw new Error("准备模型太久了，已经停下来。可以再试一次。");
    }
    await releaseVoices();
    const script = await writeScript({
      modelPath: job.engine.script.provider === "local" ? ggufPath(dir) : null,
      article,
      speakers: job.speakers,
      cast: job.cast,
      host: job.host,
      language,
      tone: job.tone,
      minutes: job.minutes,
      engine: job.engine,
      onProgress: (progress) => {
        patch(job, {
          stage: "对谈",
          detail: progress.detail,
          progress: progress.progress,
          title: progress.title ?? job.title,
          turns: progress.turns ? previewTurns(progress.turns, job.cast) : job.turns,
          note: progress.note ?? job.note,
          language: job.language,
        });
      },
    });
    patch(job, {
      title: script.title,
      language: script.language,
      chapters: script.chapters,
      note: [script.note, job.host ? `${job.cast[0]?.name || "第一位"}负责开场，收束时再把谈过的一点说回来。` : ""].filter(Boolean).join(" "),
      warning: script.warning,
      script: script.turns,
      engineVoice: voiceLabel(script.language, job.engine.voice.provider),
      turns: previewTurns(script.turns, job.cast),
      status: "draft",
      stage: "改稿",
      detail:
        job.minutes >= 12
          ? `${job.minutes} 分钟的稿子是分段写好的。可以改句子，再让他们开口。出声会按真实时长再量一次。`
          : "稿子写好了。可以改一句，也可以直接让他们开口。",
      progress: 0.5,
      speakingIndex: null,
    });
    console.log(`[lubian] draft id=${job.id} turns=${script.turns.length} minutes=${job.minutes}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失败了。";
    console.log(`[lubian] error id=${job.id} ${message}`);
    patch(job, {
      status: "error",
      stage: "停住了",
      detail: message,
      error: message,
      progress: job.progress,
    });
    releaseSecrets(job);
  } finally {
    store.active = false;
  }
}

async function speak(job: Job) {
  const voiceKind = job.engine.voice.provider === "openai" ? "none" : job.engine.voice.provider === "zipvoice" ? "zipvoice" : "kokoro";
  try {
    patch(job, {
      status: "running",
      stage: "出声",
      detail: "稿子定了。先把文稿模型让开，再请声音模型。",
      progress: 0.52,
      error: "",
    });
    await releaseVoices();
    const voiceDirReady = await prepareModels({
      needScript: false,
      voice: job.engine.voice.provider === "openai" ? "none" : job.engine.voice.provider === "zipvoice" && job.language === "en" ? "kokoro" : voiceKind,
      lang: job.language,
      onProgress: (ratio, label) => {
        patch(job, {
          stage: "出声",
          detail: ratio >= 1 ? "声音模型已经在本地。" : `正在准备${label}… ${Math.round(ratio * 100)}%`,
          progress: 0.52 + ratio * 0.04,
        });
      },
    });
    const spoken = await synthesizeDialogue({
      modelDir: voiceDirReady,
      lang: job.language,
      turns: job.script,
      cast: job.cast,
      engine: job.engine.voice,
      onLine: (index, total, name) => {
        patch(job, {
          stage: "出声",
          speakingIndex: index - 1,
          detail: `正在合成 ${name} 的声音 · ${index}/${total}`,
          progress: 0.56 + (index / total) * 0.34,
        });
      },
    });
    patch(job, { stage: "出声", detail: "在把停顿和接话拼成一集…", progress: 0.93, speakingIndex: null });
    if (job.audioPath) await rm(job.audioPath, { force: true });
    const episode = await writeEpisode({
      id: job.id,
      samples: spoken.samples,
      sampleRate: spoken.sampleRate,
      chapters: chapterTicks(spoken.turns, job.chapters),
      title: job.title,
      lang: job.language,
    });
    const info = await stat(episode.file);
    if (info.size < 1000) throw new Error("音频文件是空的。");
    const lengthNote = shortfall(spoken.duration, job.minutes);
    patch(job, {
      status: "done",
      stage: "完成",
      detail: lengthNote
        ? `${lengthNote} 声音可以听，也可以下载。`
        : episode.ext === "mp3"
          ? "可以听，也可以下载。"
          : "可以听，也可以下载。这一集是 WAV，因为本机没有 mp3 编码器。",
      progress: 1,
      turns: spoken.turns,
      duration: spoken.duration,
      peaks: spoken.peaks,
      audioExt: episode.ext,
      audioPath: episode.file,
      warning: [job.warning, spoken.warning, lengthNote].filter(Boolean).join(" "),
      speakingIndex: null,
    });
    console.log(`[lubian] done id=${job.id} turns=${spoken.turns.length} seconds=${spoken.duration.toFixed(1)} bytes=${info.size} ext=${episode.ext}`);
    releaseSecrets(job);
  } catch (error) {
    const message = error instanceof Error ? error.message : "出声失败了。";
    console.log(`[lubian] error id=${job.id} ${message}`);
    patch(job, {
      status: "draft",
      stage: "改稿",
      detail: message,
      error: message,
      progress: 0.5,
      speakingIndex: null,
    });
  } finally {
    store.active = false;
  }
}

export function speakJob(id: string, rawTurns: unknown): { job?: Job; error?: string } {
  if (store.active) return { error: "这一桌还在谈。等这一集结束，再开始下一集。" };
  const job = store.jobs.get(id);
  if (!job || (job.status !== "draft" && job.status !== "done")) return { error: "稿子还没写好，或者这一集已经不在了。" };
  const script = readTurns(rawTurns, job.cast) ?? job.script;
  if (!script?.length) return { error: "没有可以开口的句子。" };
  job.script = script;
  job.turns = previewTurns(script, job.cast);
  job.audioExt = null;
  job.duration = 0;
  job.peaks = [];
  store.active = true;
  void speak(job);
  return { job };
}

export function rewriteJob(id: string, index: number, rawTurns: unknown): { job?: Job; error?: string } {
  if (store.active) return { error: "这一桌还在谈。等这一集结束，再开始下一集。" };
  const job = store.jobs.get(id);
  if (!job || job.status !== "draft") return { error: "现在不能改这一句。稿子写好之后再重写。" };
  const script = readTurns(rawTurns, job.cast) ?? job.script;
  if (!script || index < 0 || index >= script.length) return { error: "没有这一句。" };
  job.script = script;
  store.active = true;
  patch(job, { status: "running", stage: "对谈", detail: `正在重写 ${job.cast.find((person) => person.id === script[index].speaker)?.name || ""} 的这句…`, progress: 0.42 });
  void (async () => {
    try {
      const text = await rewriteLine({
        modelPath: job.engine.script.provider === "local" ? ggufPath(await prepareModels({ needScript: true, voice: "none", lang: job.language, onProgress: () => undefined })) : null,
        engine: job.engine,
        article: job.article,
        cast: job.cast,
        turns: job.script,
        index,
      });
      job.script[index] = { ...job.script[index], text };
      patch(job, {
        status: "draft",
        stage: "改稿",
        turns: previewTurns(job.script, job.cast),
        detail: "这一句换过了。可以再改，也可以让他们开口。",
        progress: 0.5,
        error: "",
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "这一句没有重写出来。";
      patch(job, {
        status: "draft",
        stage: "改稿",
        turns: previewTurns(job.script, job.cast),
        detail: message,
        error: message,
        progress: 0.5,
      });
    } finally {
      store.active = false;
    }
  })();
  return { job };
}

export function startJob(
  article: string,
  speakers: SeatCount,
  minutes: Minutes,
  engine: EngineConfig,
  cast: CastMember[],
  host = false,
  tone = "chat",
  output: "auto" | Lang = "auto",
): { job: Job; error?: string } {
  if (store.active) {
    return { job: [...store.jobs.values()].find((item) => item.status === "running") as Job, error: "这一桌还在谈。等这一集结束，再开始下一集。" };
  }
  void sweep();
  const language = detectLanguage(article);
  const job: Job = {
    id: randomUUID(),
    status: "queued",
    stage: "准备",
    detail: "正在坐下…",
    progress: 0.02,
    speakers,
    minutes,
    engine,
    cast,
    host,
    tone,
    output,
    script: [],
    title: "",
    language,
    chapters: [],
    turns: [],
    speakingIndex: null,
    duration: 0,
    peaks: [],
    audioExt: null,
    audioPath: "",
    engineVoice: voiceLabel(language, engine.voice.provider),
    note: "",
    warning: "",
    error: "",
    article,
    createdAt: Date.now(),
  };
  store.jobs.set(job.id, job);
  store.active = true;
  void run(job);
  return { job };
}

export function audioPathFor(id: string): { file: string; ext: "mp3" | "wav"; title: string } | null {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const job = store.jobs.get(id);
  if (!job?.audioPath || job.status !== "done") return null;
  const ext = job.audioExt;
  if (!ext) return null;
  const name = `${id}.${ext}`;
  const allowed = [
    path.resolve(process.cwd(), "data", "audio", name),
    path.resolve(tmpdir(), "lubian-audio", name),
  ];
  const actual = path.resolve(job.audioPath);
  if (!allowed.includes(actual)) return null;
  return { file: actual, ext, title: job.title || "炉边" };
}
