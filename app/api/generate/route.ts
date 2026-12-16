import { articleProblem, cleanArticle } from "@/lib/text";
import { isBusy, startJob, toView } from "@/lib/jobs";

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
  let body: { article?: unknown; speakers?: unknown };
  try {
    body = (await request.json()) as { article?: unknown; speakers?: unknown };
  } catch {
    return Response.json({ error: "没有读到文稿。" }, { status: 400 });
  }
  const article = cleanArticle(typeof body.article === "string" ? body.article : "");
  const problem = articleProblem(article);
  if (problem) return Response.json({ error: problem }, { status: 400 });
  const speakers = body.speakers === 3 ? 3 : body.speakers === 2 || body.speakers == null ? 2 : null;
  if (!speakers) return Response.json({ error: "人数只能是 2 或 3。" }, { status: 400 });
  if (isBusy()) {
    return Response.json({ error: "这一桌还在谈。等这一集结束，再开始下一集。" }, { status: 429 });
  }
  const started = startJob(article, speakers);
  if (started.error || !started.job) {
    return Response.json({ error: started.error || "这一桌还在谈。" }, { status: 429 });
  }
  return Response.json({ id: started.job.id, job: toView(started.job) });
}
