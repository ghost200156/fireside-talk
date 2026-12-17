import type { ViewTurn } from "./types";

/** A share card for a finished episode: title, who sat at the table, one line worth quoting and the shape of the sound. Drawn in the browser; nothing is uploaded. */
export type CardInput = { title: string; turns: ViewTurn[]; peaks: number[]; duration: number; serif: string; sans: string };

const W = 1080;
const H = 1350;
const PAD = 96;

function tokens(text: string): string[] {
  return text.match(/[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]|[^\s\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]+\s*|\s+/g) ?? [];
}

export function wrapText(measure: (text: string) => number, text: string, width: number, maxLines: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const token of tokens(text)) {
    if (line && measure(line + token.trimEnd()) > width) {
      lines.push(line.trimEnd());
      line = token.trimStart();
      if (lines.length === maxLines) break;
    } else {
      line += token;
    }
  }
  if (lines.length < maxLines && line.trim()) lines.push(line.trimEnd());
  const used = lines.join("").replace(/\s+/g, "").length;
  if (used < text.replace(/\s+/g, "").length && lines.length) {
    let last = lines[lines.length - 1];
    while (last.length > 1 && measure(last + "…") > width) last = last.slice(0, -1);
    lines[lines.length - 1] = last.replace(/[，。、,.;；:：\s]+$/, "") + "…";
  }
  return lines;
}

/** The line most worth quoting: a statement, not a question, of a readable length, away from the very start. */
export function quotable(turns: ViewTurn[]): ViewTurn | null {
  const zh = turns.some((turn) => /[\u4e00-\u9fff]/.test(turn.text));
  const size = (turn: ViewTurn) => (zh ? turn.text.length : turn.text.split(/\s+/).length);
  const [low, high] = zh ? [16, 64] : [9, 34];
  const pool = turns.filter((turn, index) => index > 0 && !/[?？]\s*$/.test(turn.text) && size(turn) >= low && size(turn) <= high);
  if (!pool.length) return turns.find((turn) => !/[?？]\s*$/.test(turn.text)) ?? turns[0] ?? null;
  // Prefer lines with a number or a concrete noun phrase in quotes; otherwise the middle of the pool.
  return pool.find((turn) => /\d|「|“/.test(turn.text)) ?? pool[Math.floor(pool.length / 2)];
}

function clock(seconds: number) {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export async function drawCard(input: CardInput): Promise<Blob> {
  await document.fonts?.ready;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("这个浏览器画不了卡片。");
  ctx.fillStyle = "#15110e";
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W * 0.86, H * 0.1, 20, W * 0.86, H * 0.1, W * 0.9);
  glow.addColorStop(0, "rgba(228, 161, 90, 0.34)");
  glow.addColorStop(0.45, "rgba(170, 90, 40, 0.08)");
  glow.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(243, 239, 228, 0.12)";
  ctx.lineWidth = 2;
  ctx.strokeRect(40, 40, W - 80, H - 80);

  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#e4a15a";
  ctx.font = `500 26px ${input.sans}`;
  ctx.fillText("炉边 · 一篇文章，围坐谈一场", PAD, PAD + 30);

  ctx.fillStyle = "#f3efe4";
  ctx.font = `600 84px ${input.serif}`;
  const titleLines = wrapText((text) => ctx.measureText(text).width, input.title || "炉边", W - PAD * 2, 3);
  let y = PAD + 170;
  for (const line of titleLines) {
    ctx.fillText(line, PAD, y);
    y += 104;
  }

  const seen = new Map<string, ViewTurn>();
  for (const turn of input.turns) if (!seen.has(turn.speaker)) seen.set(turn.speaker, turn);
  const seats = [...seen.values()].slice(0, 6);
  y += 30;
  const seal = seats.length > 4 ? 96 : 116;
  seats.forEach((person, index) => {
    const x = PAD + index * (seal + 44);
    ctx.save();
    ctx.translate(x + seal / 2, y + seal / 2);
    ctx.rotate(((index % 2 ? 4 : -6) * Math.PI) / 180);
    ctx.fillStyle = "rgba(16, 13, 11, 0.7)";
    ctx.fillRect(-seal / 2, -seal / 2, seal, seal);
    ctx.strokeStyle = person.ink || "#e4a15a";
    ctx.lineWidth = 3;
    ctx.strokeRect(-seal / 2, -seal / 2, seal, seal);
    ctx.fillStyle = person.ink || "#f3efe4";
    ctx.font = `600 ${Math.round(seal * 0.5)}px ${input.serif}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(person.seal || person.name.slice(0, 1), 0, 4);
    ctx.restore();
    ctx.fillStyle = "rgba(243, 239, 228, 0.72)";
    ctx.font = `500 24px ${input.sans}`;
    ctx.textAlign = "center";
    ctx.fillText(person.name, x + seal / 2, y + seal + 44);
    ctx.textAlign = "left";
  });
  y += seal + 160;

  const quote = quotable(input.turns);
  if (quote) {
    ctx.font = `400 44px ${input.serif}`;
    const lines = wrapText((text) => ctx.measureText(text).width, quote.text, W - PAD * 2 - 40, 5);
    ctx.fillStyle = "#e4a15a";
    ctx.fillRect(PAD, y - 40, 4, lines.length * 66 + 70);
    ctx.fillStyle = "#f3efe4";
    lines.forEach((line, index) => ctx.fillText(line, PAD + 40, y + index * 66));
    ctx.fillStyle = "rgba(243, 239, 228, 0.55)";
    ctx.font = `500 24px ${input.sans}`;
    ctx.fillText(`—— ${quote.name}`, PAD + 40, y + lines.length * 66 + 10);
  }

  const peaks = input.peaks.length ? input.peaks : Array.from({ length: 80 }, () => 0.2);
  const bars = 72;
  const top = H - 300;
  const band = 120;
  const step = (W - PAD * 2) / bars;
  for (let index = 0; index < bars; index += 1) {
    const from = Math.floor((index / bars) * peaks.length);
    const to = Math.max(from + 1, Math.floor(((index + 1) / bars) * peaks.length));
    const peak = Math.max(0.08, Math.min(1, Math.max(...peaks.slice(from, to))));
    const height = peak * band;
    // An ember that cools from left to right; the card is not a progress bar.
    ctx.fillStyle = `rgba(228, 161, 90, ${(0.95 - (index / bars) * 0.6).toFixed(3)})`;
    ctx.fillRect(PAD + index * step, top + (band - height) / 2, Math.max(3, step * 0.5), height);
  }
  ctx.fillStyle = "rgba(243, 239, 228, 0.6)";
  ctx.font = `500 24px ${input.sans}`;
  ctx.fillText(`${clock(input.duration)} · ${seats.length} 人`, PAD, H - 120);
  ctx.textAlign = "right";
  ctx.fillText("本机开源模型写稿、合成声音", W - PAD, H - 120);
  ctx.textAlign = "left";

  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("卡片没有画出来。"))), "image/png"));
}
