import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { member, scriptLabel, voiceLabel, voiceNote } from "./cast";
import { chapterTicks } from "./chapters";
import { ggufPath, prepareModels } from "./models";
import { overrun, shortfall } from "./plan";
import { rewriteLine, writeScript, type LongState } from "./script";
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
  resumed?: Array<"speak" | "write">;
  /** Finished stretches of a chaptered script that is still being written. Cleared once the draft is ready. */
  long?: LongState;
};

type Store = { jobs: Map<string, Job>; active: boolean; restored: boolean; timers: Map<string, ReturnType<typeof setTimeout>> };

const store: Store = ((globalThis as { __lubian?: Store }).__lubian ??= {
  jobs: new Map<string, Job>(),
  active: false,
  restored: false,
  timers: new Map(),
});
store.timers ??= new Map();

const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const KEEP_ERROR_MS = 2 * 60 * 60 * 1000;
let jobsDirCache: string | null = null;

/** Where each episode's state is written, so a restarted server can pick it up again. */
function jobsDir(): string {
  if (jobsDirCache) return jobsDirCache;
  for (const dir of [path.resolve(process.cwd(), "data", "jobs"), path.join(tmpdir(), "lubian-jobs")]) {
    try {
      mkdirSync(dir, { recursive: true });
      const probe = path.join(dir, ".write-probe");
      writeFileSync(probe, "ok");
      rmSync(probe, { force: true });
      jobsDirCache = dir;
      return dir;
    } catch {
      // try the next place
    }
  }
  jobsDirCache = path.join(tmpdir(), "lubian-jobs");
  return jobsDirCache;
}

function jobFile(id: string): string {
  return path.join(jobsDir(), `${id}.json`);
}

function saveNow(job: Job) {
  const timer = store.timers.get(job.id);
  if (timer) clearTimeout(timer);
  store.timers.delete(job.id);
  if (!store.jobs.has(job.id)) return;
  try {
    // Keys never touch the disk. The article stays only until the episode is done (a draft can still be rewritten).
    const copy = {
      ...job,
      engine: { script: { ...job.engine.script, apiKey: "" }, voice: { ...job.engine.voice, apiKey: "" } },
    };
    const file = jobFile(job.id);
    const temp = `${file}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify(copy));
    renameSync(temp, file);
  } catch (error) {
    console.log(`[lubian] could not save id=${job.id} ${error instanceof Error ? error.message : ""}`);
  }
}

function saveSoon(job: Job) {
  if (store.timers.has(job.id)) return;
  store.timers.set(
    job.id,
    setTimeout(() => saveNow(job), 2000),
  );
}

function forget(id: string) {
  store.jobs.delete(id);
  const timer = store.timers.get(id);
  if (timer) clearTimeout(timer);
  store.timers.delete(id);
  rmSync(jobFile(id), { force: true });
}

const RESTART_NOTE = "服务重启过。";

/** A job that was mid-way when the process stopped: keep whatever words it had, never pretend it finished. */
export function recoverJob(job: Job): Job {
  if (job.status === "done") {
    let present = false;
    try {
      present = Boolean(job.audioPath) && statSync(job.audioPath).size > 1000;
    } catch {
      present = false;
    }
    if (present) return job;
    if (job.script.length) {
      return {
        ...job,
        status: "draft",
        stage: "改稿",
        detail: `${RESTART_NOTE}音频文件不在了，稿子还在，可以再让他们开口。`,
        audioExt: null,
        audioPath: "",
        duration: 0,
        peaks: [],
        turns: previewTurns(job.script, job.cast),
        progress: 0.5,
      };
    }
    return { ...job, status: "error", stage: "停住了", detail: "音频文件不在了。", error: "音频文件不在了。" };
  }
  if (job.status !== "running" && job.status !== "queued") return job;
  const keyNote = job.engine.script.provider === "openai" || job.engine.voice.provider === "openai" ? "密钥不会存盘，用自己的接口时要回到设置里重新填。" : "";
  if (job.script.length) {
    const message = `${RESTART_NOTE}${job.stage === "出声" ? "出声停在了一半。" : ""}稿子还在，可以接着改，也可以直接让他们开口。${keyNote}`;
    return {
      ...job,
      status: "draft",
      stage: "改稿",
      detail: message,
      error: "",
      progress: 0.5,
      speakingIndex: null,
      turns: previewTurns(job.script, job.cast),
      audioExt: job.audioExt && job.audioPath ? job.audioExt : null,
    };
  }
  const partial: ScriptTurn[] = job.turns
    .filter((turn) => turn.text.trim())
    .map((turn) => ({
      speaker: turn.speaker,
      text: turn.text,
      pause: /[?？]/.test(turn.text) ? "think" : turn.text.length <= 12 ? "tight" : "beat",
      barge: Boolean(turn.barge),
    }));
  if (partial.length >= 4) {
    const warning = `${RESTART_NOTE}稿子写到一半停了，留下 ${partial.length} 句，比目标时长短。可以改完直接出声，也可以用同样的设置重新开一场。`;
    return {
      ...job,
      status: "draft",
      stage: "改稿",
      detail: warning + keyNote,
      warning: [job.warning, warning].filter(Boolean).join(" "),
      script: partial,
      turns: previewTurns(partial, job.cast),
      progress: 0.5,
      speakingIndex: null,
      chapters: job.chapters.filter((mark) => mark.turn < partial.length),
    };
  }
  const message = `${RESTART_NOTE}这一集还在写稿，没能留下能用的句子。可以用同样的设置再开一次。`;
  return { ...job, status: "error", stage: "停住了", detail: message, error: message, speakingIndex: null };
}

type Resume = { id: string; kind: "speak" | "write"; at: number };

/** What an interrupted job can safely do again by itself. Jobs that used your own API keys cannot: keys are never saved. */
export function resumeKind(saved: Pick<Job, "status" | "stage" | "script" | "minutes" | "article" | "engine" | "resumed" | "long">): Resume["kind"] | null {
  if (saved.status !== "running" && saved.status !== "queued") return null;
  const done = saved.resumed ?? [];
  const ownVoice = saved.engine?.voice?.provider === "openai";
  const ownScript = saved.engine?.script?.provider === "openai";
  // Each step is retried by itself at most once, so a job that keeps crashing the server cannot loop.
  if (saved.script?.length) return saved.stage === "出声" && !ownVoice && !done.includes("speak") ? "speak" : null;
  // A chaptered script carries on from its last finished stretch; a short one is simply written again.
  const carryOn = Boolean(saved.long && saved.long.outline?.length >= 4);
  if ((saved.minutes < 12 || carryOn) && saved.article && !ownScript && !ownVoice && !done.includes("write")) return "write";
  return null;
}

function resume(item: Resume) {
  const job = store.jobs.get(item.id);
  if (!job || store.active) return;
  job.resumed = [...(job.resumed ?? []), item.kind];
  if (item.kind === "speak") {
    if (job.status !== "draft") return;
    const started = speakJob(job.id, undefined);
    if (started.error) {
      saveNow(job);
      return;
    }
    console.log(`[lubian] resumed speaking id=${job.id}`);
    return;
  }
  const carry = job.long && job.long.outline.length >= 4 ? job.long : null;
  // A chaptered job with finished stretches was turned into a partial draft by recoverJob; it is picked up again here.
  if (job.status !== "error" && !(carry && job.status === "draft")) return;
  const done = carry ? carry.part : 0;
  Object.assign(job, {
    status: "queued",
    stage: "准备",
    detail: carry && done > 0 ? `服务重启过。前 ${done} 段已经写好，正在从第 ${done + 1} 段接着写…` : "服务重启过。正在用同样的设置从头写这一集…",
    progress: 0.02,
    error: "",
    warning: "",
    script: [],
    turns: carry ? previewTurns(carry.turns, job.cast) : [],
    chapters: [],
    title: carry?.title ?? "",
  });
  store.active = true;
  saveNow(job);
  console.log(`[lubian] resumed writing id=${job.id}`);
  void run(job);
}

function restore() {
  if (store.restored) return;
  store.restored = true;
  let names: string[] = [];
  try {
    names = readdirSync(jobsDir()).filter((name) => /^[0-9a-f-]{36}\.json$/i.test(name));
  } catch {
    return;
  }
  const now = Date.now();
  const candidates: Resume[] = [];
  for (const name of names) {
    const file = path.join(jobsDir(), name);
    try {
      const saved = JSON.parse(readFileSync(file, "utf8")) as Job;
      if (!saved?.id || store.jobs.has(saved.id)) continue;
      const age = now - Number(saved.createdAt || 0);
      if (age > KEEP_MS || (saved.status === "error" && age > KEEP_ERROR_MS)) {
        if (saved.audioPath) rmSync(saved.audioPath, { force: true });
        rmSync(file, { force: true });
        continue;
      }
      saved.chapters ??= [];
      saved.turns ??= [];
      saved.script ??= [];
      const kind = resumeKind(saved);
      if (kind) candidates.push({ id: saved.id, kind, at: Number(saved.createdAt) || 0 });
      const job = recoverJob(saved);
      store.jobs.set(job.id, job);
      if (job !== saved) saveNow(job);
    } catch {
      // a half-written file is skipped, not fatal
    }
  }
  if (names.length) console.log(`[lubian] restored ${store.jobs.size} episode(s) from ${jobsDir()}`);
  // Only the newest interrupted episode is picked up again, once. Older ones stay as honest drafts.
  const next = candidates.sort((a, b) => b.at - a.at)[0];
  if (next) setTimeout(() => resume(next), 1500);
}

/** Called at server start (instrumentation.ts) so an interrupted episode resumes without waiting for a visitor. */
export function warmUp() {
  restore();
}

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
    tone: job.tone,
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
    canHear: job.engine.voice.provider === "kokoro",
    voiceNote: voiceNote(job.engine.voice.provider, job.language),
    note: job.note,
    warning: job.warning,
    error: job.error,
  };
}

export function getJob(id: string): Job | undefined {
  restore();
  return store.jobs.get(id);
}

export function isBusy(): boolean {
  return store.active;
}

function patch(job: Job, partial: Partial<Job>) {
  Object.assign(job, partial);
  if (partial.status) saveNow(job);
  else saveSoon(job);
}

function releaseSecrets(job: Job) {
  job.article = "";
  job.engine.script.apiKey = "";
  job.engine.voice.apiKey = "";
  saveNow(job);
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
  const now = Date.now();
  for (const [id, job] of store.jobs) {
    if (job.status === "running" || job.status === "queued") continue;
    const limit = job.status === "error" ? KEEP_ERROR_MS : KEEP_MS;
    if (now - job.createdAt > limit) {
      if (job.audioPath) await rm(job.audioPath, { force: true });
      forget(id);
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
      resume: job.long,
      onState: (state) => {
        job.long = state;
        saveNow(job);
      },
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
    job.long = undefined;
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
    const lengthNote = shortfall(spoken.duration, job.minutes) || overrun(spoken.duration, job.minutes);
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
  restore();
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
  restore();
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
  restore();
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
  saveNow(job);
  store.active = true;
  void run(job);
  return { job };
}

export function audioPathFor(id: string): { file: string; ext: "mp3" | "wav"; title: string } | null {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  restore();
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
