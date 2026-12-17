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

/**
 * First-person anecdotes whose specifics are not in the source. A speaker saying "我读了三遍" or
 * "我上周在会上说……" adds an experience, time or number the article never mentions.
 * A line is suspect when it tells a personal experience (我/我们 + a time word, or 我 + an action like 读了/试过)
 * or carries a counted number, and at least one of those specifics cannot be found in the article.
 */
export function inventedAnecdotes(turns: { text: string }[], article: string, lang: Lang = "zh"): string[] {
  const source = article.replace(/\s+/g, "");
  const found: string[] = [];
  if (lang === "en") {
    const time = /\b(last (week|night|month|year|summer|winter)|yesterday|the other day|this morning|once)\b/i;
    const action = /\bI (read|tried|went|saw|watched|wrote|spent|counted|asked|told|sat|walked)\b/i;
    const number = /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|twice|thrice)\s+(times|days|weeks|months|years|hours|pages|people|friends)\b/gi;
    for (const turn of turns) {
      const text = turn.text;
      const mine = /\b(I|my|we|our)\b/i.test(text);
      if (!mine) continue;
      const personal = time.test(text) || action.test(text);
      const counts = [...text.matchAll(number)].map((m) => m[0]);
      if (!personal && !counts.length) continue;
      const hit = text.match(time);
      const specifics = [...(hit ? [hit[0]] : []), ...counts];
      if (specifics.some((item) => !article.toLowerCase().includes(item.toLowerCase()))) found.push(turn.text);
    }
    return found;
  }
  const time = /(上周|上星期|上个星期|昨天|前天|那天|上次|前几天|去年|前年|上个月|有一次|有一回|曾经|今早|今天早上)/g;
  const action = /(我|我们)(自己)?(也|就|还|曾|曾经)?(读|看|听|翻|写|试|遇|碰|经历|花|数|问|查|念)(了|过)/;
  const number = /[0-9０-９一二三四五六七八九十两]+(遍|次|回|页|天|周|个月|年|分钟|小时|个问题|个人|位)/g;
  for (const turn of turns) {
    const text = turn.text.replace(/\s+/g, "");
    const times = [...text.matchAll(time)].map((m) => m[0]);
    const personal = /(我|我们|咱)/.test(text) && (times.length > 0 || action.test(text));
    const counts = [...text.matchAll(number)].map((m) => m[0]);
    const firstPersonCount = counts.length > 0 && /(我|我们)/.test(text);
    if (!personal && !firstPersonCount) continue;
    const specifics = [...times, ...counts];
    if (specifics.some((item) => !source.includes(item))) {
      found.push(turn.text);
      continue;
    }
    // The time word may be in the article while the deed is not ("我上周在会上，说要等大家点头才走").
    // Then look at how much of the line's wording the article shares.
    if (personal && sourceCoverage(text, source) < 0.15) found.push(turn.text);
  }
  return found;
}

function sourceCoverage(text: string, source: string): number {
  const bare = text.replace(/[\s，。？！：；、“”「」‘’—…,.:;?!"'()-]/g, "");
  let hit = 0;
  let total = 0;
  for (let i = 0; i + 2 <= bare.length; i += 1) {
    total += 1;
    if (source.includes(bare.slice(i, i + 2))) hit += 1;
  }
  return total ? hit / total : 1;
}

export function inventedWarning(lines: string[]): string {
  if (!lines.length) return "";
  const shown = lines.slice(0, 2).map((line) => "「" + (line.length > 22 ? line.slice(0, 22) + "…" : line) + "」").join("");
  return "有 " + lines.length + " 句像是说话人自己编的经历或数字，文章里没有：" + shown + "可以在改稿时改掉，或重写整场。";
}
