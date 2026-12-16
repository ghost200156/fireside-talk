import { assertPublicHttpUrl } from "./net";

const MAX_BYTES = 1_500_000;

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code: string) => {
      const n = Number(code);
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => {
      const n = Number.parseInt(code, 16);
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : "";
    });
}

function stripNoise(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
    .replace(/<header[\s\S]*?<\/header>/gi, " ")
    .replace(/<aside[\s\S]*?<\/aside>/gi, " ")
    .replace(/<form[\s\S]*?<\/form>/gi, " ");
}

function toText(html: string): string {
  return decodeEntities(
    stripNoise(html)
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|h1|h2|h3|h4|li|tr|blockquote|section)>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function largest(html: string, pattern: RegExp): string {
  const found = html.match(pattern) ?? [];
  return found.sort((a, b) => b.length - a.length)[0] ?? "";
}

function paragraphs(html: string): string {
  const parts: string[] = [];
  const re = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    const text = toText(match[1]);
    if (text.length >= 30) parts.push(text);
  }
  return parts.join("\n\n");
}

function pickBody(html: string): string {
  const article = largest(html, /<article\b[\s\S]*?<\/article>/gi);
  if (toText(article).length >= 80) return article;
  const wiki = html.match(/<div[^>]+id=["']mw-content-text["'][^>]*>[\s\S]*?<\/div>\s*<div[^>]+id=["']mw-data-after-content["']/i)?.[0] ?? "";
  if (toText(wiki).length >= 80) return wiki;
  const main = largest(html, /<main\b[\s\S]*?<\/main>/gi);
  if (toText(main).length >= 80) return main;
  const body = html.match(/<body\b[\s\S]*?<\/body>/i)?.[0] ?? html;
  return body;
}

function readTitle(html: string): string {
  const og = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1];
  const titled = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "";
  return decodeEntities(og || titled)
    .replace(/\s+/g, " ")
    .replace(/\s*[-|–—].{0,24}(维基百科|Wikipedia).*$/i, "")
    .trim()
    .slice(0, 80);
}

async function pull(url: URL, hops = 0): Promise<{ type: string; body: Buffer }> {
  if (hops > 4) throw new Error("这个链接跳转太多次了。可以把正文贴进来。");
  const checked = await assertPublicHttpUrl(url.toString());
  let response: Response;
  try {
    response = await fetch(checked, {
      redirect: "manual",
      signal: AbortSignal.timeout(12_000),
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; Lubian/1.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,text/plain;q=0.9",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/abort|timeout/i.test(message)) throw new Error("页面太久没有打开。可以把正文贴进来。");
    throw new Error("页面没有打开。可以把正文贴进来。");
  }
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get("location");
    if (!location) throw new Error("页面跳转没有目标。可以把正文贴进来。");
    return pull(new URL(location, checked), hops + 1);
  }
  if (!response.ok) {
    const reason =
      response.status === 429
        ? "这个网站拒绝了炉边（HTTP 429），多半是访问太频繁。"
        : response.status === 403
          ? "这个网站拒绝了炉边（HTTP 403）。"
          : `页面没有打开（HTTP ${response.status}）。`;
    throw new Error(`${reason} 可以把正文直接贴进左边。`);
  }
  const length = Number(response.headers.get("content-length") || 0);
  if (length > MAX_BYTES) throw new Error("这个页面太大了。请把正文贴进来。");
  const body = Buffer.from(await response.arrayBuffer());
  if (body.length > MAX_BYTES) throw new Error("这个页面太大了。请把正文贴进来。");
  if (body.length < 40) throw new Error("这个页面几乎是空的。可以把正文贴进来。");
  return { type: response.headers.get("content-type") || "", body };
}

export async function fetchArticle(raw: string): Promise<{ title: string; text: string }> {
  const url = await assertPublicHttpUrl(raw);
  const pulled = await pull(url);
  const type = pulled.type.toLowerCase();
  if (type && !type.includes("text/html") && !type.includes("text/plain") && !type.includes("application/xhtml")) {
    throw new Error("这个链接不是一篇网页文章。可以把正文贴进来。");
  }
  const charset = /charset=["']?([^;"'\s]+)/i.exec(type)?.[1]?.toLowerCase();
  let html: string;
  try {
    html = charset && charset !== "utf-8" && charset !== "utf8" ? new TextDecoder(charset).decode(pulled.body) : pulled.body.toString("utf8");
  } catch {
    html = pulled.body.toString("utf8");
  }
  if (!type.includes("text/plain") && /<html|<body|<article|<p\b/i.test(html)) {
    const region = pickBody(html);
    const fromParagraphs = paragraphs(region);
    const text = fromParagraphs.length >= 200 ? fromParagraphs : toText(region);
    if (text.length < 40) throw new Error("这个页面几乎没有正文。可以换一个链接，或把文字贴进来。");
    return { title: readTitle(html), text: text.slice(0, 12000) };
  }
  const text = html.replace(/\u0000/g, "").trim();
  if (text.length < 40) throw new Error("这个页面几乎没有正文。可以换一个链接，或把文字贴进来。");
  return { title: "", text: text.slice(0, 12000) };
}
