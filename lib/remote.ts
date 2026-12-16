import { spawn } from "node:child_process";
import { assertPublicHttpUrl } from "./net";

function safeMessage(body: string, key: string): string {
  const clipped = body.replace(/\s+/g, " ").slice(0, 180);
  return key ? clipped.split(key).join("") : clipped;
}

function chatUrl(endpoint: string): string {
  const base = endpoint.replace(/\/+$/, "");
  if (/\/chat\/completions$/i.test(base)) return base;
  return `${base}/chat/completions`;
}

function speechUrl(endpoint: string): string {
  const base = endpoint.replace(/\/+$/, "");
  if (/\/audio\/speech$/i.test(base)) return base;
  return `${base}/audio/speech`;
}

async function postJson(url: string, key: string, payload: unknown): Promise<Response> {
  const checked = await assertPublicHttpUrl(url);
  let response: Response;
  try {
    response = await fetch(checked, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(180_000),
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        Accept: "application/json, audio/wav, audio/mpeg, */*",
      },
      body: JSON.stringify(payload),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/abort|timeout/i.test(message)) throw new Error("接口太久没有回应。");
    throw new Error("接口没有连上。");
  }
  if (response.status >= 300 && response.status < 400) {
    throw new Error("接口把请求转到了别处，炉边没有跟着走。");
  }
  return response;
}

export async function remoteComplete(options: {
  endpoint: string;
  apiKey: string;
  model: string;
  system: string;
  user: string;
}): Promise<string> {
  const url = chatUrl(options.endpoint);
  const messages = [
    { role: "system", content: options.system },
    { role: "user", content: options.user },
  ];
  let response = await postJson(url, options.apiKey, {
    model: options.model,
    temperature: 0.7,
    messages,
    response_format: { type: "json_object" },
  });
  if (response.status === 400) {
    response = await postJson(url, options.apiKey, {
      model: options.model,
      temperature: 0.7,
      messages,
    });
  }
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`文稿接口没有成功（HTTP ${response.status}）。${safeMessage(body, options.apiKey)}`.trim());
  }
  let parsed: { choices?: { message?: { content?: unknown } }[] };
  try {
    parsed = JSON.parse(body) as { choices?: { message?: { content?: unknown } }[] };
  } catch {
    throw new Error("文稿接口返回的不是 JSON。");
  }
  const content = parsed.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) throw new Error("文稿接口没有写出对谈。");
  return content;
}

function decodeWav(buffer: Buffer): { samples: Float32Array; sampleRate: number } | null {
  if (buffer.length < 44 || buffer.toString("ascii", 0, 4) !== "RIFF") return null;
  const sampleRate = buffer.readUInt32LE(24);
  const bits = buffer.readUInt16LE(34);
  const dataAt = buffer.indexOf("data");
  if (dataAt < 0 || !sampleRate) return null;
  const size = buffer.readUInt32LE(dataAt + 4);
  const start = dataAt + 8;
  const pcm = buffer.subarray(start, Math.min(buffer.length, start + size));
  if (bits === 16) {
    const samples = new Float32Array(Math.floor(pcm.length / 2));
    for (let index = 0; index < samples.length; index += 1) {
      samples[index] = pcm.readInt16LE(index * 2) / 32768;
    }
    return { samples, sampleRate };
  }
  if (bits === 32) {
    const samples = new Float32Array(Math.floor(pcm.length / 4));
    for (let index = 0; index < samples.length; index += 1) samples[index] = pcm.readFloatLE(index * 4);
    return { samples, sampleRate };
  }
  return null;
}

function decodeWithFfmpeg(buffer: Buffer): Promise<{ samples: Float32Array; sampleRate: number } | null> {
  return new Promise((resolve) => {
    const child = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-f", "f32le", "-ac", "1", "-ar", "24000", "pipe:1"], {
      stdio: ["pipe", "pipe", "ignore"],
    });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("error", () => resolve(null));
    child.on("close", (code) => {
      if (code !== 0) {
        resolve(null);
        return;
      }
      const bytes = Buffer.concat(chunks);
      const samples = new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4));
      resolve({ samples: Float32Array.from(samples), sampleRate: 24000 });
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(buffer);
  });
}

export async function remoteSpeech(options: {
  endpoint: string;
  apiKey: string;
  model: string;
  voice: string;
  text: string;
}): Promise<{ samples: Float32Array; sampleRate: number }> {
  const response = await postJson(speechUrl(options.endpoint), options.apiKey, {
    model: options.model,
    voice: options.voice || "alloy",
    input: options.text,
    response_format: "wav",
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`语音接口没有成功（HTTP ${response.status}）。${safeMessage(body, options.apiKey)}`.trim());
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  const wav = decodeWav(buffer) ?? (await decodeWithFfmpeg(buffer));
  if (!wav || wav.samples.length < 100) throw new Error("语音接口没有返回可用的音频。");
  return wav;
}

export async function probeEndpoint(endpoint: string, apiKey: string): Promise<void> {
  const base = endpoint
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/chat\/completions$/i, "")
    .replace(/\/audio\/speech$/i, "");
  const url = await assertPublicHttpUrl(`${base}/models`);
  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(12_000),
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/abort|timeout/i.test(message)) throw new Error("接口太久没有回应。");
    if (/内网|本机|拒绝|地址/.test(message)) throw error;
    throw new Error("接口没有连上。");
  }
  if (response.status >= 300 && response.status < 400) throw new Error("接口把请求转到了别处，炉边没有跟着走。");
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`没有连上（HTTP ${response.status}）。${safeMessage(body, apiKey)}`.trim());
  }
}

export function openAiVoices(spec: string, fallback: string[]): string[] {
  const parts = spec
    .split(/[,，]/)
    .map((item) => item.trim())
    .filter(Boolean);
  return parts.length ? parts : fallback;
}
