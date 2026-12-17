import type { Lang, Pause, ScriptTurn, SeatCount, SpeakerId } from "./types";

const MIN_CHARS = 40;
const MAX_CHARS = 12000;

export function cleanArticle(raw: string): string {
  return raw
    .replace(/\r\n/g, "\n")
    .replace(/\u0000/g, "")
    .replace(/```[a-z]*\n?/gi, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function articleProblem(article: string): string | null {
  const text = article.trim();
  if (!text) return "先放一篇文章。";
  if (text.length < MIN_CHARS) return "再多给一点。太短的话，他们还没坐下就谈完了。";
  if (text.length > MAX_CHARS) {
    return `这篇有 ${text.length} 字，炉边收到 ${MAX_CHARS} 字。请先删短一点，长文会抽要点再谈，但再长就会装不进模型。`;
  }
  return null;
}

export function detectLanguage(text: string): Lang {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  if (cjk === 0 && latin === 0) return "zh";
  return cjk >= latin * 0.4 ? "zh" : "en";
}

export function splitChunks(text: string, size: number): string[] {
  const parts = text.split(/\n+/);
  const chunks: string[] = [];
  let current = "";
  const push = () => {
    const trimmed = current.trim();
    if (trimmed) chunks.push(trimmed);
    current = "";
  };
  for (const part of parts) {
    if (part.length > size) {
      push();
      for (let index = 0; index < part.length; index += size) {
        chunks.push(part.slice(index, index + size));
      }
      continue;
    }
    if (current && current.length + part.length + 1 > size) push();
    current = current ? `${current}\n${part}` : part;
  }
  push();
  return chunks.length ? chunks : [text.trim()];
}

export function selectPoints(points: string[]): string[] {
  const clean = points.map((point) => point.trim()).filter((point) => point.length >= 4);
  if (clean.length <= 8) return clean;
  const indexes = [0, 1, 2, Math.floor(clean.length / 2), clean.length - 3, clean.length - 2, clean.length - 1];
  const unique = [...new Set(indexes.filter((index) => index >= 0 && index < clean.length))];
  return unique.map((index) => clean[index]);
}

export function tidyLine(text: string): string {
  return text
    .replace(/(?:[“”"'])?\s*(?:\}\s*,?\s*\{)+\s*$/g, "")
    .replace(/[{}[\]]/g, "")
    // Markdown emphasis from the model (*starts*, **this**) is shown and read as plain words.
    .replace(/(\*{1,2}|_{2})(\S(?:[^*_]*\S)?)\1/g, "$2")
    .replace(/\s+/g, " ")
    .trim();
}

export function cleanSpeech(text: string, lang: Lang): string {
  let line = tidyLine(text)
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[「」“”"‘’*_#`]/g, "")
    .replace(/(^|\s)'+|'+(\s|$)/g, "$1$2")
    .replace(/[—–―]+/g, lang === "zh" ? "，" : ", ")
    .replace(/……+/g, "，")
    .replace(/\.{3,}/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
  if (lang === "zh") {
    line = line.replace(/(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, "");
  }
  if (!line) return "";
  if (lang === "zh" && !/[。！？，、]$/.test(line)) line += "。";
  if (lang === "en" && !/[.!?]$/.test(line)) line += ".";
  return line;
}

export function splitSpeech(text: string, lang: Lang): string[] {
  const limit = lang === "zh" ? 48 : 220;
  if (text.length <= limit) return [text];
  const pieces = text.split(lang === "zh" ? /(?<=[。！？；])/ : /(?<=[.!?;])\s+/);
  const lines: string[] = [];
  let current = "";
  for (const piece of pieces) {
    if (!piece.trim()) continue;
    if (current && current.length + piece.length > limit) {
      lines.push(current.trim());
      current = piece;
    } else {
      current += piece;
    }
  }
  if (current.trim()) lines.push(current.trim());
  const flattened: string[] = [];
  for (const line of lines) {
    if (line.length <= limit + 12) {
      flattened.push(line);
      continue;
    }
    for (let index = 0; index < line.length; index += limit) {
      const slice = line.slice(index, index + limit).trim();
      if (slice) flattened.push(slice);
    }
  }
  return flattened.filter(Boolean);
}

const SPEAKERS: SpeakerId[] = ["lin", "zhou", "chen", "shen", "jiang", "su"];
const PAUSES: Pause[] = ["tight", "beat", "think"];

const EN_OPENER = /^(So|And|Yes|Exactly|Right|Well)\b[,.!—–-]?\s+(?=\S)/;
const ZH_OPENER = /^(所以|那|对|没错|是的|其实)[，,。！!]?(?=\S)/;

/** Small models love to open line after line with "So…" or "Exactly." The repeat is dropped when the same opener was used in the last few lines. */
export function varyOpeners(turns: ScriptTurn[]): ScriptTurn[] {
  const recent: string[] = [];
  return turns.map((turn) => {
    const zh = /[\u4e00-\u9fff]/.test(turn.text);
    const match = turn.text.match(zh ? ZH_OPENER : EN_OPENER);
    let text = turn.text;
    if (match) {
      const word = match[1].toLowerCase();
      const rest = turn.text.slice(match[0].length).trim();
      const restLong = zh ? rest.length >= 8 : rest.split(/\s+/).length >= 4;
      if (recent.slice(-4).includes(word) && restLong) {
        text = zh ? rest : rest.charAt(0).toUpperCase() + rest.slice(1);
      }
      recent.push(word);
    } else {
      recent.push("");
    }
    return text === turn.text ? turn : { ...turn, text };
  });
}

const EN_REACTION = /^((?:right|exactly|not quite|hold on|wait|fair|true|sure|maybe|no|yes|okay|hmm|well|really)[.!?]|(?:hold on|wait|no|hmm)\s*[—–])\s*(?=\S)/i;
const ZH_REACTION = /^((?:对|不对|等等|没错|嗯|是吗|可能吧|未必|好|行)[。！？!?]|(?:等等|不对)——)(?=\S)/;

/**
 * A reaction folded into the front of a long line ("Not quite. A library entrance…") is said as its own short turn,
 * so the reply has a beat before the argument. At most a few per script, so it does not get choppy.
 */
export function splitReactions(turns: ScriptTurn[], limit = 3): ScriptTurn[] {
  const out: ScriptTurn[] = [];
  let made = 0;
  for (const turn of turns) {
    const zh = /[\u4e00-\u9fff]/.test(turn.text);
    const match = made < limit && out.length > 0 ? turn.text.match(zh ? ZH_REACTION : EN_REACTION) : null;
    const rest = match ? turn.text.slice(match[0].length).trim() : "";
    const restLong = zh ? rest.length >= 12 : rest.split(/\s+/).length >= 6;
    if (match && restLong) {
      const reaction = match[1].replace(/\s*[—–]+$/, zh ? "。" : ".").replace(/——$/, "。");
      out.push({ speaker: turn.speaker, text: reaction, pause: "tight", barge: false });
      out.push({ ...turn, text: zh ? rest : rest.charAt(0).toUpperCase() + rest.slice(1) });
      made += 1;
    } else {
      out.push(turn);
    }
  }
  return out;
}

export function normalizeTurns(raw: unknown, speakers: SeatCount, cap = 40): ScriptTurn[] {
  const record = raw && typeof raw === "object" ? (raw as { turns?: unknown; title?: unknown }) : {};
  const list = Array.isArray(record.turns) ? record.turns : Array.isArray(raw) ? raw : [];
  const allowed = new Set(SPEAKERS.slice(0, speakers));
  const turns: ScriptTurn[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const speaker = String(row.speaker ?? "").toLowerCase() as SpeakerId;
    if (!allowed.has(speaker)) continue;
    if (typeof row.text !== "string") continue;
    let text = tidyLine(row.text)
      .replace(/^(林晚|周屿|陈予|沈酌|江迟|苏小满)\s*[:：]\s*/i, "")
      .replace(/^(lin|zhou|chen|shen|jiang|su)\s*[:：]\s*/i, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!text || text.length < 1) continue;
    // The model sometimes ends the script with a stray JSON literal, with or without a full stop.
    if (/^(true|false|null|undefined)[.!！。]?$/i.test(text)) continue;
    if (/^(大家好|欢迎收听|欢迎来到|hello everyone|welcome to the show|welcome back)[.!！。]?$/i.test(text)) {
      continue;
    }
    const pause = PAUSES.includes(row.pause as Pause) ? (row.pause as Pause) : text.length <= 8 ? "tight" : "beat";
    const shortReaction = text.length <= 8 && !/[?？]/.test(text);
    const barge = (Boolean(row.barge) || shortReaction) && text.length <= 16 && turns.length > 0;
    turns.push({ speaker, text, pause, barge });
  }
  // The cap applies to what the model wrote; split-off reactions come on top so the closing lines are never cut.
  return splitReactions(varyOpeners(turns.slice(0, cap)));
}

const GENERIC_TITLE = /^(炉边这一集|这一集|未名|Fireside|Untitled)$/i;

export function titleFromArticle(article: string, lang: Lang = "zh"): string {
  const generic = lang === "zh" ? "炉边这一集" : "Fireside";
  const flat = article.replace(/\s+/g, " ").trim();
  if (flat.length < 4) return generic;
  const sentence = flat.split(/[。！？.!?\n]/).map((part) => part.trim()).find((part) => part.length >= 4) || flat;
  const cleaned = sentence.replace(/[《》#*"“”「」]/g, "").trim();
  const limit = lang === "zh" ? 18 : 48;
  const head = cleaned.split(/[，,、：:]/)[0]?.trim() || cleaned;
  if (head.length >= 4 && head.length <= limit && cleaned.length > head.length + 1) return head;
  if (cleaned.length <= limit) return cleaned || generic;
  return cleaned.slice(0, limit).trim() || generic;
}

export function readTitle(raw: unknown, fallback: string): string {
  const record = raw && typeof raw === "object" ? (raw as { title?: unknown }) : {};
  const title = String(record.title ?? "")
    .replace(/[《》#*"“”]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!title || GENERIC_TITLE.test(title)) return fallback;
  return title.slice(0, 28);
}

export function validateTurns(turns: ScriptTurn[], speakers: SeatCount, lang: Lang = "zh", tone?: string): string | null {
  if (turns.length < 8) return "short";
  const used = new Set(turns.map((turn) => turn.speaker));
  const need = speakers <= 3 ? speakers : 3;
  if (used.size < need) return "speakers";
  const questions = turns.filter((turn) => /[?？]/.test(turn.text)).length;
  if (questions < 2) return "questions";
  // An interview is meant to be led by questions, so only the other tones are held to this.
  if (tone !== "interview" && turns.length >= 10 && questions / turns.length > 0.45) return "pingpong";
  const shorts = turns.filter((turn) =>
    lang === "en" ? turn.text.trim().split(/\s+/).filter(Boolean).length <= 5 : turn.text.length <= 12,
  ).length;
  if (shorts < 2) return "flat";
  return null;
}

export function warningFor(problem: string | null): string {
  if (problem === "short") return "这版对谈偏短，不过已经能听。";
  if (problem === "speakers") return "有一位这次话少了一些。";
  if (problem === "questions") return "这版追问少了一些，更像顺着往下谈。";
  if (problem === "flat") return "短接话很少，几乎每句都一样长，听起来会偏平。";
  if (problem === "pingpong") return "问句偏多，有点一问一答，像在审问。";
  return "";
}

function decodeTitle(value: string): string {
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
    });
}

export function articleTitle(html: string): string {
  const meta = html.match(/<meta\b[^>]*>/gi) ?? [];
  let og = "";
  for (const tag of meta) {
    if (!/\b(?:property|name)=["']og:title["']/i.test(tag)) continue;
    const content = tag.match(/\bcontent=["']([^"']*)["']/i)?.[1];
    if (content) {
      og = content;
      break;
    }
  }
  const titled = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "";
  return decodeTitle(og || titled)
    .replace(/\s+/g, " ")
    .replace(/\s*[-|–—].{0,40}(维基百科|Wikipedia).*$/i, "")
    .trim()
    .slice(0, 80);
}

export function sameOpening(a: string, b: string): boolean {
  const left = a.replace(/\s/g, "").slice(0, 16);
  const right = b.replace(/\s/g, "").slice(0, 16);
  return left.length >= 8 && left === right;
}

export function excerpt(text: string, amount: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= amount) return trimmed;
  return trimmed.slice(0, amount).trim();
}

export function windowExcerpt(text: string, part: number, parts: number, amount: number): string {
  const trimmed = text.replace(/\s+/g, " ").trim();
  if (trimmed.length <= amount) return trimmed;
  const last = Math.max(1, parts - 1);
  const start = Math.round((Math.min(Math.max(part, 0), last) / last) * (trimmed.length - amount));
  return trimmed.slice(start, start + amount).trim();
}

export function ending(text: string, amount: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= amount) return trimmed;
  return trimmed.slice(-amount).trim();
}
