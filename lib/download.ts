import { createWriteStream } from "node:fs";
import { stat } from "node:fs/promises";
import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import tls from "node:tls";

/** The proxy that HTTPS_PROXY / HTTP_PROXY ask for, unless NO_PROXY or a local host says to go direct. Only http(s) proxies. */
export function proxyFor(target: URL, env: Record<string, string | undefined> = process.env): URL | null {
  const host = target.hostname.toLowerCase();
  if (host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1") return null;
  const skip = (env.NO_PROXY || env.no_proxy || "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  for (const rule of skip) {
    if (rule === "*") return null;
    const bare = rule.replace(/^\*?\./, "");
    if (host === bare || host.endsWith("." + bare)) return null;
  }
  const raw =
    target.protocol === "https:"
      ? env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || env.ALL_PROXY || env.all_proxy
      : env.HTTP_PROXY || env.http_proxy || env.ALL_PROXY || env.all_proxy;
  if (!raw) return null;
  try {
    const proxy = new URL(raw.includes("://") ? raw : `http://${raw}`);
    return proxy.protocol === "http:" || proxy.protocol === "https:" ? proxy : null;
  } catch {
    return null;
  }
}

function proxyAuth(proxy: URL): Record<string, string> {
  if (!proxy.username) return {};
  const token = Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString("base64");
  return { "Proxy-Authorization": `Basic ${token}` };
}

const IDLE_MS = 90_000;

function open(target: URL, headers: Record<string, string>): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const proxy = proxyFor(target);
    const fail = (error: Error) => reject(error);
    if (!proxy) {
      const lib = target.protocol === "http:" ? http : https;
      const req = lib.get(target, { headers }, resolve);
      req.setTimeout(IDLE_MS, () => req.destroy(new Error("下载超时")));
      req.on("error", fail);
      return;
    }
    const proxyPort = Number(proxy.port || (proxy.protocol === "https:" ? 443 : 80));
    if (target.protocol === "http:") {
      const req = http.get(
        { host: proxy.hostname, port: proxyPort, path: target.href, headers: { ...headers, Host: target.host, ...proxyAuth(proxy) } },
        resolve,
      );
      req.setTimeout(IDLE_MS, () => req.destroy(new Error("下载超时")));
      req.on("error", fail);
      return;
    }
    const authority = `${target.hostname}:${target.port || 443}`;
    const connect = http.request({
      host: proxy.hostname,
      port: proxyPort,
      method: "CONNECT",
      path: authority,
      headers: { Host: authority, ...proxyAuth(proxy) },
    });
    connect.setTimeout(IDLE_MS, () => connect.destroy(new Error("代理连接超时")));
    connect.on("error", (error) => fail(new Error(`代理 ${proxy.host} 连不上：${error.message}`)));
    connect.on("connect", (res, socket) => {
      connect.setTimeout(0);
      if (res.statusCode !== 200) {
        socket.destroy();
        fail(new Error(`代理拒绝了连接（HTTP ${res.statusCode}）`));
        return;
      }
      // Spell the request out: handing https.get a URL object here made GitHub answer 301 to the same address forever.
      const req = https.get(
        {
          host: target.hostname,
          port: Number(target.port || 443),
          path: `${target.pathname}${target.search}`,
          servername: target.hostname,
          headers: { ...headers, Host: target.host },
          createConnection: () => tls.connect({ socket, servername: target.hostname }),
        } as https.RequestOptions,
        resolve,
      );
      req.setTimeout(IDLE_MS, () => req.destroy(new Error("下载超时")));
      req.on("error", fail);
    });
    connect.end();
  });
}

async function sizeOf(file: string): Promise<number> {
  try {
    return (await stat(file)).size;
  } catch {
    return 0;
  }
}

async function fetchOnce(url: string, dest: string, onRatio: (ratio: number) => void, resume: boolean): Promise<void> {
  let target = new URL(url);
  const from = resume ? await sizeOf(dest) : 0;
  for (let hop = 0; hop <= 8; hop += 1) {
    const headers: Record<string, string> = { "User-Agent": "lubian/1.0", Accept: "*/*" };
    if (from > 0) headers.Range = `bytes=${from}-`;
    const res = await open(target, headers);
    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.resume();
      target = new URL(res.headers.location, target);
      continue;
    }
    if (status === 416 && from > 0) {
      res.resume();
      onRatio(1);
      return;
    }
    if (status !== 200 && status !== 206) {
      res.resume();
      throw new Error(`下载失败（HTTP ${status}）`);
    }
    const append = status === 206 && from > 0;
    const base = append ? from : 0;
    const total = base + Number(res.headers["content-length"] || 0);
    let got = base;
    await new Promise<void>((resolve, reject) => {
      const file = createWriteStream(dest, { flags: append ? "a" : "w" });
      res.on("data", (chunk: Buffer) => {
        got += chunk.length;
        if (total > base) onRatio(Math.min(1, got / total));
      });
      res.on("error", reject);
      res.on("aborted", () => reject(new Error("下载中断")));
      file.on("error", reject);
      file.on("finish", () => file.close(() => resolve()));
      res.pipe(file);
    });
    if (total > base && got < total) throw new Error("下载中断");
    return;
  }
  throw new Error("下载跳转次数过多");
}

/**
 * Downloads a file, honoring HTTPS_PROXY / HTTP_PROXY / NO_PROXY.
 * A broken connection is retried from where it stopped (HTTP Range), up to four tries.
 */
export async function downloadFile(
  url: string,
  dest: string,
  onRatio: (ratio: number) => void,
  options: { resume?: boolean; tries?: number } = {},
): Promise<void> {
  const tries = options.tries ?? 4;
  let last: unknown = null;
  for (let attempt = 0; attempt < tries; attempt += 1) {
    try {
      await fetchOnce(url, dest, onRatio, Boolean(options.resume) || attempt > 0);
      return;
    } catch (error) {
      last = error;
      if (error instanceof Error && /HTTP 4\d\d/.test(error.message)) break;
      await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
    }
  }
  throw last instanceof Error ? last : new Error("下载失败");
}

/** Hugging Face base address. Set LUBIAN_HF_ENDPOINT or HF_ENDPOINT to use a mirror. */
export function hfBase(env: Record<string, string | undefined> = process.env): string {
  const raw = (env.LUBIAN_HF_ENDPOINT || env.HF_ENDPOINT || "https://huggingface.co").trim();
  return /^https?:\/\//.test(raw) ? raw.replace(/\/+$/, "") : "https://huggingface.co";
}
