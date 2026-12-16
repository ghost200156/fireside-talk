import { rewriteJob, toView } from "@/lib/jobs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function blocked(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  return Boolean(site && site !== "same-origin" && site !== "none");
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (blocked(request)) return Response.json({ error: "只能从炉边这个页面改稿。" }, { status: 403 });
  const { id } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: "找不到这一集。" }, { status: 404 });
  let body: { index?: unknown; turns?: unknown };
  try {
    body = (await request.json()) as { index?: unknown; turns?: unknown };
  } catch {
    return Response.json({ error: "没有读到要改的那一句。" }, { status: 400 });
  }
  const index = Number(body.index);
  if (!Number.isInteger(index)) return Response.json({ error: "没有读到要改的那一句。" }, { status: 400 });
  const started = rewriteJob(id, index, body.turns);
  if (started.error || !started.job) return Response.json({ error: started.error || "现在不能改这一句。" }, { status: 409 });
  return Response.json({ id: started.job.id, job: toView(started.job) });
}
