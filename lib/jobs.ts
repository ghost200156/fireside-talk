import { randomUUID } from "node:crypto";
import { rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { castFor, member, scriptLabel, voiceLabel, voiceNote } from "./cast";
import { ggufPath, prepareModels } from "./models";
import { writeScript } from "./script";
import { cleanArticle, detectLanguage } from "./text";
import { releaseVoices, synthesizeDialogue, writeEpisode } from "./tts";
import type { EngineConfig, JobView, Lang, Minutes, SeatCount, ViewTurn } from "./types";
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
  title: string;
  language: Lang;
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

function previewTurns(turns: ScriptTurn[]): ViewTurn[] {
  return turns.map((turn) => {
    const person = member(turn.speaker);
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
    cast: castFor(job.speakers),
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
  const language = detectLanguage(article);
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
      minutes: job.minutes,
      engine: job.engine,
      onProgress: (progress) => {
        patch(job, {
          stage: "对谈",
          detail: progress.detail,
          progress: progress.progress,
          title: progress.title ?? job.title,
          turns: progress.turns ? previewTurns(progress.turns) : job.turns,
          note: progress.note ?? job.note,
          language: job.language,
        });
      },
    });
    patch(job, {
      title: script.title,
      language: script.language,
      note: script.note,
      warning: script.warning,
      engineVoice: voiceLabel(script.language, job.engine.voice.provider),
      turns: previewTurns(script.turns),
      stage: "出声",
      detail: "对谈稿好了。先把文稿模型让开，再请声音模型。",
      progress: 0.48,
    });
    const voiceDirReady = await prepareModels({
      needScript: false,
      voice: job.engine.voice.provider === "openai" ? "none" : job.engine.voice.provider === "zipvoice" && script.language === "en" ? "kokoro" : voiceKind,
      lang: script.language,
      onProgress: (ratio, label) => {
        patch(job, {
          stage: "出声",
          detail: ratio >= 1 ? "声音模型已经在本地。" : `正在准备${label}… ${Math.round(ratio * 100)}%`,
          progress: 0.48 + ratio * 0.04,
        });
      },
    });
    const spoken = await synthesizeDialogue({
      modelDir: voiceDirReady,
      lang: script.language,
      turns: script.turns,
      engine: job.engine.voice,
      onLine: (index, total, name) => {
        patch(job, {
          stage: "出声",
          speakingIndex: index - 1,
          detail: `正在合成 ${name} 的声音 · ${index}/${total}`,
          progress: 0.52 + (index / total) * 0.38,
        });
      },
    });
    patch(job, { stage: "混音", detail: "在把停顿和接话拼成一集…", progress: 0.93, speakingIndex: null });
    const episode = await writeEpisode({
      id: job.id,
      samples: spoken.samples,
      sampleRate: spoken.sampleRate,
      title: script.title,
      lang: script.language,
    });
    const info = await stat(episode.file);
    if (info.size < 1000) throw new Error("音频文件是空的。");
    const target = job.minutes * 60;
    const lengthNote =
      spoken.duration < target * 0.45
        ? `这一集大约 ${Math.max(1, Math.round(spoken.duration))} 秒，比目标的 ${job.minutes} 分钟短。本地小模型有时写不满。`
        : "";
    patch(job, {
      status: "done",
      stage: "完成",
      detail: episode.ext === "mp3" ? "可以听，也可以下载。" : "可以听，也可以下载。这一集是 WAV，因为本机没有 mp3 编码器。",
      progress: 1,
      turns: spoken.turns,
      duration: spoken.duration,
      peaks: spoken.peaks,
      audioExt: episode.ext,
      audioPath: episode.file,
      warning: [script.warning, spoken.warning, lengthNote].filter(Boolean).join(" "),
      speakingIndex: null,
    });
    console.log(
      `[lubian] done id=${job.id} turns=${spoken.turns.length} seconds=${spoken.duration.toFixed(1)} bytes=${info.size} ext=${episode.ext}`,
    );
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
  } finally {
    store.active = false;
    job.article = "";
    job.engine.script.apiKey = "";
    job.engine.voice.apiKey = "";
  }
}

export function startJob(article: string, speakers: SeatCount, minutes: Minutes, engine: EngineConfig): { job: Job; error?: string } {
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
    title: "",
    language,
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
