import { probeEndpoint } from "@/lib/remote";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function blocked(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  return Boolean(site && site !== "same-origin" && site !== "none");
}

export async function POST(request: Request) {
  if (blocked(request)) return Response.json({ error: "只能从炉边这个页面试连接。" }, { status: 403 });
  let body: { endpoint?: unknown; apiKey?: unknown };
  try {
    body = (await request.json()) as { endpoint?: unknown; apiKey?: unknown };
  } catch {
    return Response.json({ error: "没有读到要试的地址。" }, { status: 400 });
  }
  const endpoint = typeof body.endpoint === "string" ? body.endpoint.trim() : "";
  const apiKey = typeof body.apiKey === "string" ? body.apiKey : "";
  if (!endpoint) return Response.json({ error: "先填写接口地址。密钥只在这一次试连时用，不会保存。" }, { status: 400 });
  try {
    await probeEndpoint(endpoint, apiKey);
    return Response.json({ ok: true, detail: "地址有回应。密钥没有留在服务器上。真正生成时才会再发一次。" });
  } catch (error) {
    const message = error instanceof Error ? error.message : "没有连上。";
    return Response.json({ error: apiKey ? message.split(apiKey).join("") : message }, { status: 400 });
  }
}
