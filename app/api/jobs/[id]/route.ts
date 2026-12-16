import { getJob, toView } from "@/lib/jobs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    return Response.json({ error: "找不到这一集。" }, { status: 404 });
  }
  const job = getJob(id);
  if (!job) return Response.json({ error: "找不到这一集。它可能已经过期。" }, { status: 404 });
  return Response.json(toView(job), { headers: { "Cache-Control": "no-store" } });
}
