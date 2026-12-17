import { resolveCast } from "@/lib/cast";
import { readEngine } from "@/lib/engine";
import { isBusy, startJob, toView } from "@/lib/jobs";
import { assertPublicHttpUrl } from "@/lib/net";
import { parseMinutes, parseSeats } from "@/lib/plan";
import { articleProblem, cleanArticle } from "@/lib/text";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function blocked(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  return Boolean(site && site !== "same-origin" && site !== "none");
}

export async function POST(request: Request) {
  if (blocked(request)) {
    return Response.json({ error: "只能从炉边这个页面开始生成。" }, { status: 403 });
  }
  const length = Number(request.headers.get("content-length") || 0);
  if (length > 500_000) {
    return Response.json({ error: "文稿太大了。" }, { status: 413 });
  }
  let body: { article?: unknown; speakers?: unknown; minutes?: unknown; engine?: unknown; cast?: unknown; host?: unknown; tone?: unknown; output?: unknown };
  try {
    body = (await request.json()) as { article?: unknown; speakers?: unknown; minutes?: unknown; engine?: unknown; cast?: unknown; host?: unknown; tone?: unknown; output?: unknown };
  } catch {
    return Response.json({ error: "没有读到文稿。" }, { status: 400 });
  }
  const article = cleanArticle(typeof body.article === "string" ? body.article : "");
  const problem = articleProblem(article);
  if (problem) return Response.json({ error: problem }, { status: 400 });
  const speakers = parseSeats(body.speakers ?? 2);
  if (!speakers) return Response.json({ error: "人数只能是 2 到 6。" }, { status: 400 });
  const minutes = parseMinutes(body.minutes ?? 1);
  let engine;
  try {
    engine = readEngine(body.engine);
    if (engine.script.provider === "openai") await assertPublicHttpUrl(engine.script.endpoint);
    if (engine.voice.provider === "openai") await assertPublicHttpUrl(engine.voice.endpoint);
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "模型设置没有读懂。" }, { status: 400 });
  }
  if (isBusy()) {
    return Response.json({ error: "这一桌还在谈。等这一集结束，再开始下一集。" }, { status: 429 });
  }
  const tone = body.tone === "debate" || body.tone === "interview" || body.tone === "teach" || body.tone === "chat" ? body.tone : "chat";
  const output = body.output === "zh" || body.output === "en" ? body.output : "auto";
  const started = startJob(article, speakers, minutes, engine, resolveCast(speakers, body.cast), body.host === true, tone, output);
  if (started.error || !started.job) {
    return Response.json({ error: started.error || "这一桌还在谈。" }, { status: 429 });
  }
  return Response.json({ id: started.job.id, job: toView(started.job) });
}
