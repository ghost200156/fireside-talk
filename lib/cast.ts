import type { CastMember, Lang, SpeakerId } from "./types";

export const CAST: CastMember[] = [
  {
    id: "lin",
    name: "林晚",
    seal: "晚",
    role: "把问题问短",
    ink: "#c44832",
    tint: "#f0b2a6",
  },
  {
    id: "zhou",
    name: "周屿",
    seal: "屿",
    role: "专找没说圆的地方",
    ink: "#3d6480",
    tint: "#b7d0de",
  },
  {
    id: "chen",
    name: "陈予",
    seal: "予",
    role: "扔一个具体例子",
    ink: "#3f6b4e",
    tint: "#b7d4c2",
  },
];

export function castFor(speakers: 2 | 3): CastMember[] {
  return CAST.slice(0, speakers);
}

export function member(id: SpeakerId): CastMember {
  return CAST.find((item) => item.id === id) ?? CAST[0];
}

export const SCRIPT_ENGINE = "Qwen3-4B-Instruct-2507";
export const SCRIPT_LABEL = "文稿 · Qwen3-4B-Instruct-2507 · 开源 · 本机运行";

export function voiceLabel(lang: Lang): string {
  return lang === "zh"
    ? "声音 · Kokoro 82M v1.1 中文 · 开源 · 本机运行"
    : "声音 · Kokoro 82M v0.19 英文 · 开源 · 本机运行";
}

export const VOICE_HONEST =
  "声音由开源模型 Kokoro 合成，不是真人录音。较好的音色接近播音，但换气、抢话和情绪仍不如坐在对面的人。";
