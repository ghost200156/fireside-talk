import { speakJob, toView } from "@/lib/jobs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function blocked(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  return Boolean(site && site !== "same-origin" && site !== "none");
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (blocked(request)) return Response.json({ error: "只能从炉边这个页面出声。" }, { status: 403 });
  const { id } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: "找不到这一集。" }, { status: 404 });
  let body: { turns?: unknown } = {};
  try {
    body = (await request.json()) as { turns?: unknown };
  } catch {
    body = {};
  }
  const started = speakJob(id, body.turns);
  if (started.error || !started.job) return Response.json({ error: started.error || "现在不能出声。" }, { status: 409 });
  return Response.json({ id: started.job.id, job: toView(started.job) });
}
