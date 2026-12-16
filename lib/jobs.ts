import { randomUUID } from "node:crypto";
import { rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { castFor, SCRIPT_ENGINE, voiceLabel } from "./cast";
import { ensureModels, ggufPath } from "./models";
import { writeScript } from "./script";
import { cleanArticle, detectLanguage } from "./text";
import { releaseVoices, synthesizeDialogue, writeEpisode } from "./tts";
import type { JobView, Lang, ViewTurn } from "./types";
import type { ScriptTurn } from "./types";

type Job = {
  id: string;
  status: JobView["status"];
  stage: string;
  detail: string;
  progress: number;
  speakers: 2 | 3;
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
    const person = castFor(3).find((item) => item.id === turn.speaker) ?? castFor(3)[0];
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
    title: job.title,
    language: job.language,
    cast: castFor(job.speakers),
    turns: job.turns,
    speakingIndex: job.speakingIndex,
    duration: job.duration,
    peaks: job.peaks,
    audioExt: job.audioExt,
    engineScript: SCRIPT_ENGINE,
    engineVoice: job.engineVoice,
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
  patch(job, { language, engineVoice: voiceLabel(language) });
  try {
    patch(job, { status: "running", stage: "准备", detail: "正在看文稿有多长…", progress: 0.03 });
    const dir = await ensureModels(language, (ratio, label) => {
      patch(job, {
        stage: "准备",
        detail: `正在下载${label}（只此一次，不收费）… ${Math.round(ratio * 100)}%`,
        progress: 0.04 + ratio * 0.1,
      });
    });
    if (Date.now() - started > 12 * 60 * 1000) {
      throw new Error("准备模型太久了，已经停下来。可以再试一次。");
    }
    await releaseVoices();
    const script = await writeScript({
      modelPath: ggufPath(dir),
      article,
      speakers: job.speakers,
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
      engineVoice: voiceLabel(script.language),
      turns: previewTurns(script.turns),
      stage: "出声",
      detail: "对谈稿好了。先把文稿模型让开，再请声音模型。",
      progress: 0.48,
    });
    const voiceDirReady = await ensureModels(script.language, (ratio, label) => {
      patch(job, {
        stage: "出声",
        detail: ratio >= 1 ? "声音模型已经在本地。" : `正在下载${label}… ${Math.round(ratio * 100)}%`,
        progress: 0.48 + ratio * 0.04,
      });
    });
    const spoken = await synthesizeDialogue({
      modelDir: voiceDirReady,
      lang: script.language,
      turns: script.turns,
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
      warning: [script.warning, spoken.warning].filter(Boolean).join(" "),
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
  }
}

export function startJob(article: string, speakers: 2 | 3): { job: Job; error?: string } {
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
    title: "",
    language,
    turns: [],
    speakingIndex: null,
    duration: 0,
    peaks: [],
    audioExt: null,
    audioPath: "",
    engineVoice: voiceLabel(language),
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
