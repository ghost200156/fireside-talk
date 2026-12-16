import { fetchArticle } from "@/lib/page";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function blocked(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  return Boolean(site && site !== "same-origin" && site !== "none");
}

export async function POST(request: Request) {
  if (blocked(request)) {
    return Response.json({ error: "只能从炉边这个页面取文章。" }, { status: 403 });
  }
  let body: { url?: unknown };
  try {
    body = (await request.json()) as { url?: unknown };
  } catch {
    return Response.json({ error: "没有读到链接。" }, { status: 400 });
  }
  if (typeof body.url !== "string" || !body.url.trim()) {
    return Response.json({ error: "先贴一个文章链接。也可以直接把正文贴进左边。" }, { status: 400 });
  }
  try {
    const article = await fetchArticle(body.url);
    return Response.json(article);
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "这个页面没有取回来。可以把正文贴进来。" },
      { status: 400 },
    );
  }
}
