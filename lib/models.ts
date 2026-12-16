import { createWriteStream } from "node:fs";
import { access, mkdir, rename, rm, stat } from "node:fs/promises";
import { request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { constants } from "node:fs";
import type { Lang } from "./types";

export const GGUF_NAME = "Qwen3-4B-Instruct-2507-Q4_K_M.gguf";
const GGUF_BYTES = 2_497_280_736;
const GGUF_URL =
  "https://huggingface.co/bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf";

const VOICES: Record<Lang, { folder: string; archive: string; url: string; label: string }> = {
  zh: {
    folder: "kokoro-multi-lang-v1_1",
    archive: "kokoro-multi-lang-v1_1.tar.bz2",
    url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-multi-lang-v1_1.tar.bz2",
    label: "中文声音模型 Kokoro",
  },
  en: {
    folder: "kokoro-en-v0_19",
    archive: "kokoro-en-v0_19.tar.bz2",
    url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-en-v0_19.tar.bz2",
    label: "英文声音模型 Kokoro",
  },
};

async function exists(file: string): Promise<boolean> {
  try {
    await access(file, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

async function canWrite(dir: string): Promise<boolean> {
  try {
    await mkdir(dir, { recursive: true });
    const probe = path.join(dir, ".write-probe");
    await import("node:fs/promises").then((fs) => fs.writeFile(probe, "ok"));
    await rm(probe, { force: true });
    return true;
  } catch {
    return false;
  }
}

export async function resolveModelDir(): Promise<string> {
  const preferred = process.env.LUBIAN_MODEL_DIR || path.join(process.cwd(), "models");
  if (await exists(path.join(preferred, GGUF_NAME))) return preferred;
  if (await canWrite(preferred)) return preferred;
  const fallback = path.join(tmpdir(), "lubian-models");
  await mkdir(fallback, { recursive: true });
  return fallback;
}

function downloadFile(url: string, dest: string, onRatio: (ratio: number) => void, redirects = 0): Promise<void> {
  return new Promise((resolve, reject) => {
    if (redirects > 6) {
      reject(new Error("下载跳转次数过多"));
      return;
    }
    const lib = url.startsWith("http://") ? httpRequest : httpsRequest;
    const req = lib(
      url,
      {
        headers: { "User-Agent": "lubian/1.0", Accept: "*/*" },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          const next = new URL(res.headers.location, url).toString();
          downloadFile(next, dest, onRatio, redirects + 1).then(resolve, reject);
          return;
        }
        if (status !== 200) {
          res.resume();
          reject(new Error(`下载失败（HTTP ${status}）`));
          return;
        }
        const total = Number(res.headers["content-length"] || 0);
        let got = 0;
        res.on("data", (chunk: Buffer) => {
          got += chunk.length;
          if (total > 0) onRatio(Math.min(1, got / total));
        });
        const file = createWriteStream(dest);
        res.pipe(file);
        file.on("finish", () => file.close(() => resolve()));
        file.on("error", reject);
        res.on("error", reject);
      },
    );
    req.setTimeout(30 * 60 * 1000, () => req.destroy(new Error("下载超时")));
    req.on("error", reject);
  });
}

async function fileSize(file: string): Promise<number> {
  try {
    const info = await stat(file);
    return info.size;
  } catch {
    return 0;
  }
}

async function extractTar(archive: string, dir: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn("tar", ["-xjf", archive, "-C", dir], { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || "解压声音模型失败"));
    });
  });
}

async function ensureGguf(dir: string, onProgress: (ratio: number, label: string) => void): Promise<void> {
  const target = path.join(dir, GGUF_NAME);
  if ((await fileSize(target)) === GGUF_BYTES) {
    onProgress(1, "文稿模型");
    return;
  }
  const partial = `${target}.part`;
  await rm(partial, { force: true });
  onProgress(0, "文稿模型 Qwen3");
  try {
    await downloadFile(GGUF_URL, partial, (ratio) => onProgress(ratio, "文稿模型 Qwen3"));
  } catch (error) {
    await rm(partial, { force: true });
    throw new Error(
      `开源文稿模型下载失败。炉边不使用付费接口。${error instanceof Error ? error.message : ""}`.trim(),
    );
  }
  const size = await fileSize(partial);
  if (size !== GGUF_BYTES) {
    await rm(partial, { force: true });
    throw new Error(`文稿模型不完整（${size} 字节）。请再试一次，下载中断不会静默跳过。`);
  }
  await rename(partial, target);
}

async function ensureVoice(dir: string, lang: Lang, onProgress: (ratio: number, label: string) => void): Promise<void> {
  const voice = VOICES[lang];
  const marker = path.join(dir, voice.folder, "model.onnx");
  if (await exists(marker)) {
    onProgress(1, voice.label);
    return;
  }
  const archive = path.join(dir, voice.archive);
  onProgress(0, voice.label);
  try {
    await downloadFile(voice.url, archive, (ratio) => onProgress(ratio, voice.label));
    await extractTar(archive, dir);
  } catch (error) {
    throw new Error(
      `开源声音模型下载失败。炉边不使用付费接口。${error instanceof Error ? error.message : ""}`.trim(),
    );
  } finally {
    await rm(archive, { force: true });
  }
  if (!(await exists(marker))) {
    throw new Error("声音模型解压后找不到 model.onnx。");
  }
}

const ZIP_FOLDER = "sherpa-onnx-zipvoice-distill-int8-zh-en-emilia";
const ZIP_URL = "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-zipvoice-distill-int8-zh-en-emilia.tar.bz2";
const VOCOS_URL = "https://github.com/k2-fsa/sherpa-onnx/releases/download/vocoder-models/vocos_24khz.onnx";
const LEXICON_EN_URL = "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/lexicon-en-us.txt";

export function zipvoicePaths(dir: string) {
  const root = path.join(dir, ZIP_FOLDER);
  return {
    root,
    tokens: path.join(root, "tokens.txt"),
    encoder: path.join(root, "encoder.int8.onnx"),
    decoder: path.join(root, "decoder.int8.onnx"),
    lexiconZh: path.join(root, "lexicon.txt"),
    lexiconEn: path.join(dir, "lexicon-en-us.txt"),
    vocoder: path.join(dir, "vocos_24khz.onnx"),
  };
}

async function ensureZipvoice(dir: string, onProgress: (ratio: number, label: string) => void): Promise<void> {
  const files = zipvoicePaths(dir);
  if (!(await exists(files.encoder))) {
    const archive = path.join(dir, `${ZIP_FOLDER}.tar.bz2`);
    onProgress(0, "中文声音模型 ZipVoice");
    try {
      await downloadFile(ZIP_URL, archive, (ratio) => onProgress(ratio, "中文声音模型 ZipVoice"));
      await extractTar(archive, dir);
    } catch (error) {
      throw new Error(`ZipVoice 下载失败。炉边不使用付费接口。${error instanceof Error ? error.message : ""}`.trim());
    } finally {
      await rm(archive, { force: true });
    }
  }
  if ((await fileSize(files.vocoder)) < 40_000_000) {
    onProgress(0, "ZipVoice 声码器");
    await downloadFile(VOCOS_URL, files.vocoder, (ratio) => onProgress(ratio, "ZipVoice 声码器"));
  }
  if ((await fileSize(files.lexiconEn)) < 1000) {
    onProgress(0, "ZipVoice 英文词表");
    await downloadFile(LEXICON_EN_URL, files.lexiconEn, (ratio) => onProgress(ratio, "ZipVoice 英文词表"));
  }
  if (!(await exists(files.encoder)) || !(await exists(files.tokens)) || !(await exists(files.lexiconZh))) {
    throw new Error("ZipVoice 解压后不完整。可以在设置里改回 Kokoro。");
  }
  onProgress(1, "ZipVoice");
}

export async function prepareModels(options: {
  needScript: boolean;
  voice: "kokoro" | "zipvoice" | "none";
  lang: Lang;
  onProgress: (ratio: number, label: string) => void;
}): Promise<string> {
  const dir = await resolveModelDir();
  await mkdir(dir, { recursive: true });
  if (options.needScript) await ensureGguf(dir, options.onProgress);
  if (options.voice === "zipvoice" && options.lang === "zh") {
    await ensureZipvoice(dir, options.onProgress);
    return dir;
  }
  if (options.voice === "kokoro" || options.voice === "zipvoice") {
    await ensureVoice(dir, "zh", options.onProgress);
    if (options.lang === "en") await ensureVoice(dir, "en", options.onProgress);
  }
  return dir;
}

export async function ensureModels(
  lang: Lang,
  onProgress: (ratio: number, label: string) => void,
): Promise<string> {
  return prepareModels({ needScript: true, voice: "kokoro", lang, onProgress });
}

export function ggufPath(dir: string): string {
  return path.join(dir, GGUF_NAME);
}

export function voiceDir(dir: string, lang: Lang): string {
  return path.join(dir, VOICES[lang].folder);
}
