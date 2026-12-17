import { previewVoice } from "@/lib/cast";
import { getJob, isBusy } from "@/lib/jobs";
import { prepareModels } from "@/lib/models";
import { previewLine } from "@/lib/tts";
import type { Lang } from "@/lib/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function blocked(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  return Boolean(site && site !== "same-origin" && site !== "none");
}

export async function POST(request: Request) {
  if (blocked(request)) return Response.json({ error: "只能从炉边这个页面听一句。" }, { status: 403 });
  if (isBusy()) return Response.json({ error: "这一桌正在说话。等这一集结束，再听一句。" }, { status: 429 });
  type Body = { voice?: unknown; speed?: unknown; lang?: unknown; job?: unknown; speaker?: unknown; text?: unknown };
  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    body = {};
  }
  let lang: Lang = body.lang === "en" ? "en" : "zh";
  let voice = previewVoice(body.voice, body.speed, lang);
  let text = "";
  // A line from a draft is read in the voice that seat will really use.
  if (typeof body.job === "string") {
    const job = getJob(body.job);
    if (!job) return Response.json({ error: "这一集已经不在了。" }, { status: 404 });
    if (job.engine.voice.provider !== "kokoro") return Response.json({ error: "试听一句只支持默认的 Kokoro 声音。" }, { status: 400 });
    const person = job.cast.find((item) => item.id === body.speaker) ?? job.cast[0];
    lang = job.language;
    voice = lang === "en" ? person.en : person.zh;
    text = String(body.text ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 180);
    if (!text) return Response.json({ error: "这一句是空的。" }, { status: 400 });
  }
  try {
    const dir = await prepareModels({
      needScript: false,
      voice: "kokoro",
      lang,
      onProgress: () => undefined,
    });
    const wav = await previewLine({ modelDir: dir, lang, voice, text: text || undefined });
    return new Response(new Uint8Array(wav), {
      headers: {
        "content-type": "audio/wav",
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "这一句没有读出来。";
    return Response.json({ error: message }, { status: 500 });
  }
}
