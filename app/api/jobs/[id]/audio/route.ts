import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { audioPathFor } from "@/lib/jobs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const audio = audioPathFor(id);
  if (!audio) {
    return Response.json({ error: "这集的声音还没好，或者已经不在了。" }, { status: 404 });
  }
  const info = await stat(audio.file);
  const mime = audio.ext === "mp3" ? "audio/mpeg" : "audio/wav";
  const download = new URL(request.url).searchParams.get("download") === "1";
  const filename = `${(audio.title || "炉边").replace(/[^\u4e00-\u9fffA-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "lubian"}.${audio.ext}`;
  const encoded = encodeURIComponent(filename);
  const headers: Record<string, string> = {
    "Content-Type": mime,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=3600",
  };
  if (download) {
    headers["Content-Disposition"] = `attachment; filename="lubian.${audio.ext}"; filename*=UTF-8''${encoded}`;
  }
  const range = request.headers.get("range");
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) return new Response(null, { status: 416 });
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Number(match[2]) : info.size - 1;
    if (start > end || start >= info.size) {
      return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${info.size}` } });
    }
    const stream = Readable.toWeb(createReadStream(audio.file, { start, end })) as ReadableStream;
    return new Response(stream, {
      status: 206,
      headers: {
        ...headers,
        "Content-Range": `bytes ${start}-${end}/${info.size}`,
        "Content-Length": String(end - start + 1),
      },
    });
  }
  const stream = Readable.toWeb(createReadStream(audio.file)) as ReadableStream;
  return new Response(stream, {
    headers: { ...headers, "Content-Length": String(info.size) },
  });
}
