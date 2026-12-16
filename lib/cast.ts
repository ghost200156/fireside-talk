import type { CastMember, EngineConfig, Lang, Minutes, ScriptProvider, SeatCount, SpeakerId, VoiceProvider } from "./types";

export const CAST: CastMember[] = [
  {
    id: "lin",
    name: "林晚",
    seal: "晚",
    role: "把问题问短",
    habit: "多数时候先问，句子短，不先下结论。",
    habitEn: "Usually asks a short question before stating anything.",
    timbre: "音色偏高，语速快",
    ink: "#c44832",
    tint: "#f0b2a6",
    zh: { sid: 52, speed: 1.05 },
    en: { sid: 1, speed: 1.04 },
    openaiVoice: "nova",
  },
  {
    id: "zhou",
    name: "周屿",
    seal: "屿",
    role: "专找没说圆的地方",
    habit: "先让一步，再用但是或可是指出一个具体漏洞，不用感叹号。",
    habitEn: "Concedes one point, then disagrees with a concrete objection. No exclamation marks.",
    timbre: "音色很低，语速慢",
    ink: "#3d6480",
    tint: "#b7d0de",
    zh: { sid: 74, speed: 0.92 },
    en: { sid: 6, speed: 0.93 },
    openaiVoice: "onyx",
  },
  {
    id: "chen",
    name: "陈予",
    seal: "予",
    role: "扔一个具体例子",
    habit: "把抽象话换成一个具体的人、数字或场景，不空谈道理。",
    habitEn: "Turns an abstraction into one person, number, or scene.",
    timbre: "音色明亮",
    ink: "#3f6b4e",
    tint: "#b7d4c2",
    zh: { sid: 28, speed: 1.03 },
    en: { sid: 3, speed: 1.05 },
    openaiVoice: "shimmer",
  },
  {
    id: "shen",
    name: "沈酌",
    seal: "酌",
    role: "把两句话收成一句",
    habit: "先用半句接住刚才的意思，再补一个条件，语气稳，不开玩笑。",
    habitEn: "Restates the last point in half a sentence, then adds one condition. Steady, no jokes.",
    timbre: "音色居中，偏稳",
    ink: "#6b5344",
    tint: "#e0cbb8",
    zh: { sid: 98, speed: 0.96 },
    en: { sid: 8, speed: 0.96 },
    openaiVoice: "fable",
  },
  {
    id: "jiang",
    name: "江迟",
    seal: "迟",
    role: "拆开口号",
    habit: "话少，爱说先别急着下结论，不附和，专拆空话。",
    habitEn: "Speaks little, refuses slogans, and says not to conclude yet.",
    timbre: "音色偏低，语速略快",
    ink: "#5c4d73",
    tint: "#d4c6e4",
    zh: { sid: 82, speed: 1.06 },
    en: { sid: 10, speed: 1.02 },
    openaiVoice: "echo",
  },
  {
    id: "su",
    name: "苏小满",
    seal: "满",
    role: "说出听完的感觉",
    habit: "常用我听着开头，讲自己的感受，不讲道理。",
    habitEn: "Starts from how it feels, often with I keep hearing, and does not lecture.",
    timbre: "音色偏高，语速缓",
    ink: "#8a4b3c",
    tint: "#f0c7b4",
    zh: { sid: 12, speed: 0.98 },
    en: { sid: 5, speed: 0.98 },
    openaiVoice: "alloy",
  },
];

export type VoicePreset = {
  id: string;
  label: string;
  zh: { sid: number; speed: number };
  en: { sid: number; speed: number };
  openai: string;
};

export const VOICE_PRESETS: VoicePreset[] = [
  { id: "high-fast", label: "偏高 · 快", zh: { sid: 52, speed: 1.05 }, en: { sid: 1, speed: 1.04 }, openai: "nova" },
  { id: "low-slow", label: "很低 · 慢", zh: { sid: 74, speed: 0.92 }, en: { sid: 6, speed: 0.93 }, openai: "onyx" },
  { id: "bright", label: "明亮", zh: { sid: 28, speed: 1.03 }, en: { sid: 3, speed: 1.05 }, openai: "shimmer" },
  { id: "mid-steady", label: "居中 · 稳", zh: { sid: 98, speed: 0.96 }, en: { sid: 8, speed: 0.96 }, openai: "fable" },
  { id: "low-quick", label: "偏低 · 略快", zh: { sid: 82, speed: 1.06 }, en: { sid: 10, speed: 1.02 }, openai: "echo" },
  { id: "high-soft", label: "偏高 · 缓", zh: { sid: 12, speed: 0.98 }, en: { sid: 5, speed: 0.98 }, openai: "alloy" },
  { id: "low-deep", label: "偏低 · 沉", zh: { sid: 59, speed: 0.94 }, en: { sid: 7, speed: 0.96 }, openai: "onyx" },
  { id: "crisp", label: "中音 · 利落", zh: { sid: 66, speed: 1.02 }, en: { sid: 4, speed: 1.03 }, openai: "echo" },
];

export const DEFAULT_VOICE: Record<SpeakerId, string> = {
  lin: "high-fast",
  zhou: "low-slow",
  chen: "bright",
  shen: "mid-steady",
  jiang: "low-quick",
  su: "high-soft",
};

export type CastChoice = {
  id: SpeakerId;
  name: string;
  habit: string;
  voice: string;
};

function cleanLabel(value: unknown, max: number): string {
  return String(value ?? "")
    .replace(/[\u0000-\u001f]/g, "")
    .trim()
    .slice(0, max);
}

export function castFor(speakers: SeatCount): CastMember[] {
  return CAST.slice(0, speakers);
}

export function resolveCast(count: SeatCount, raw: unknown): CastMember[] {
  const base = castFor(count);
  const list = Array.isArray(raw) ? raw : [];
  return base.map((person) => {
    const found = list.find((item) => item && typeof item === "object" && (item as { id?: unknown }).id === person.id) as
      | Partial<CastChoice>
      | undefined;
    if (!found) return person;
    const name = cleanLabel(found.name, 12) || person.name;
    const habit = cleanLabel(found.habit, 90) || person.habit;
    const preset = VOICE_PRESETS.find((item) => item.id === found.voice);
    const seal = [...name].slice(-1)[0] || person.seal;
    return {
      ...person,
      name,
      seal,
      habit,
      habitEn: habit !== person.habit ? habit : person.habitEn,
      timbre: preset?.label ?? person.timbre,
      zh: preset?.zh ?? person.zh,
      en: preset?.en ?? person.en,
      openaiVoice: preset?.openai ?? person.openaiVoice,
    };
  });
}

export function member(id: SpeakerId): CastMember {
  return CAST.find((item) => item.id === id) ?? CAST[0];
}

export const SCRIPT_ENGINE = "Qwen3-4B-Instruct-2507";
export const SCRIPT_LABEL = "文稿 · Qwen3-4B-Instruct-2507 · 开源 · 本机运行 · 不收费";

export function scriptLabel(provider: ScriptProvider, model: string): string {
  if (provider === "openai") return `文稿 · ${model || "兼容接口"} · 你填写的接口 · 费用由该服务收取`;
  return SCRIPT_LABEL;
}

export function voiceLabel(lang: Lang, provider: VoiceProvider = "kokoro"): string {
  if (provider === "openai") return "声音 · 你填写的语音接口 · 费用由该服务收取";
  if (provider === "zipvoice" && lang === "zh") return "声音 · ZipVoice distill · 开源 · 本机运行 · 不收费";
  if (provider === "zipvoice") return "声音 · 英文用 Kokoro 82M · 开源 · 本机运行 · 不收费";
  return lang === "zh"
    ? "声音 · Kokoro 82M v1.1 中文 · 开源 · 本机运行 · 不收费"
    : "声音 · Kokoro 82M v0.19 英文 · 开源 · 本机运行 · 不收费";
}

export function voiceNote(provider: VoiceProvider, lang: Lang): string {
  if (provider === "openai") return "这一集的声音来自你自己配置的接口。炉边没有代付费用，也没有改用别的声音顶上。";
  if (provider === "zipvoice" && lang === "zh") {
    return "ZipVoice 的音高起伏比 Kokoro 明显，同一句中文也更清楚。参考音色只有两段新闻女声，人一多会重复。它仍是合成，不是真人。";
  }
  if (provider === "zipvoice") {
    return "ZipVoice 的英文会丢词，所以这一集英文仍用 Kokoro。Kokoro 音色是分开的，但听得出是合成。";
  }
  return "默认声音是开源 Kokoro。六个人的音高和语速是分开量过的，但谐波很整齐，换气和情绪仍不像坐在对面的人。设置里可以换成更接近说话的 ZipVoice，它的音色种类少。";
}

export const VOICE_HONEST = voiceNote("kokoro", "zh");

export function durationLabel(minutes: Minutes): string {
  return `约 ${minutes} 分钟`;
}

export function emptyEngine(): EngineConfig {
  return {
    script: { provider: "local", model: SCRIPT_ENGINE, endpoint: "", apiKey: "" },
    voice: { provider: "kokoro", model: "Kokoro 82M", endpoint: "", apiKey: "", voice: "" },
  };
}
