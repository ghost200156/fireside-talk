import { previewVoice } from "@/lib/cast";
import { isBusy } from "@/lib/jobs";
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
  let body: { voice?: unknown; speed?: unknown; lang?: unknown };
  try {
    body = (await request.json()) as { voice?: unknown; speed?: unknown; lang?: unknown };
  } catch {
    body = {};
  }
  const lang: Lang = body.lang === "en" ? "en" : "zh";
  const voice = previewVoice(body.voice, body.speed, lang);
  try {
    const dir = await prepareModels({
      needScript: false,
      voice: "kokoro",
      lang,
      onProgress: () => undefined,
    });
    const wav = await previewLine({ modelDir: dir, lang, voice });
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
