export type SpeakerId = "lin" | "zhou" | "chen" | "shen" | "jiang" | "su";
export type Pause = "tight" | "beat" | "think";
export type Lang = "zh" | "en";
export type SeatCount = 2 | 3 | 4 | 5 | 6;
export type Minutes = number;
export type ScriptProvider = "local" | "openai";
export type VoiceProvider = "kokoro" | "zipvoice" | "openai";

export type CastMember = {
  id: SpeakerId;
  name: string;
  seal: string;
  role: string;
  habit: string;
  habitEn: string;
  timbre: string;
  ink: string;
  tint: string;
  zh: { sid: number; speed: number };
  en: { sid: number; speed: number };
  openaiVoice: string;
};

export type EngineSide = {
  provider: string;
  model: string;
  endpoint: string;
  apiKey: string;
};

export type EngineConfig = {
  script: EngineSide & { provider: ScriptProvider };
  voice: EngineSide & { provider: VoiceProvider; voice: string };
};

export type ScriptTurn = {
  speaker: SpeakerId;
  text: string;
  pause: Pause;
  barge: boolean;
};

export type ChapterMark = {
  label: string;
  turn: number;
};

export type ViewTurn = {
  speaker: SpeakerId;
  name: string;
  seal: string;
  ink: string;
  tint: string;
  text: string;
  start: number;
  end: number;
  barge: boolean;
};

export type JobView = {
  id: string;
  status: "queued" | "running" | "draft" | "done" | "error";
  stage: string;
  detail: string;
  progress: number;
  speakers: SeatCount;
  minutes: Minutes;
  tone?: string;
  title: string;
  language: Lang;
  chapters: ChapterMark[];
  cast: CastMember[];
  turns: ViewTurn[];
  speakingIndex: number | null;
  duration: number;
  peaks: number[];
  audioExt: "mp3" | "wav" | null;
  engineScript: string;
  engineVoice: string;
  /** Whether single draft lines can be heard before voicing (only the built-in Kokoro voices). */
  canHear?: boolean;
  voiceNote: string;
  note: string;
  warning: string;
  error: string;
};
