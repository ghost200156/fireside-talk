import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const BLOCKED_HOSTS = new Set(["localhost", "metadata.google.internal", "metadata.internal"]);

function ipBlocked(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower.startsWith("::ffff:")) return ipBlocked(lower.slice(7));
  if (lower.includes(":")) {
    if (lower === "::1" || lower === "::") return true;
    if (lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd")) return true;
    return false;
  }
  const parts = lower.split(".").map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export async function assertPublicHttpUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error("这个地址不是一个完整的链接。");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("只接受 http 或 https 链接。");
  }
  if (url.username || url.password) throw new Error("链接里不能带账号。");
  const host = url.hostname.replace(/\.+$/, "").toLowerCase();
  if (!host || BLOCKED_HOSTS.has(host) || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".localhost")) {
    throw new Error("这个地址指向本机或内网，炉边不会去取。");
  }
  if (isIP(host)) {
    if (ipBlocked(host)) throw new Error("这个地址指向内网，炉边不会去取。");
    return url;
  }
  let looked: { address: string }[];
  try {
    looked = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error("这个域名没有解析出来。");
  }
  if (!looked.length || looked.some((item) => ipBlocked(item.address))) {
    throw new Error("这个域名解析到了内网地址，炉边不会去取。");
  }
  return url;
}
