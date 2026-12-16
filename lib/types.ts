export type SpeakerId = "lin" | "zhou" | "chen";
export type Pause = "tight" | "beat" | "think";
export type Lang = "zh" | "en";

export type CastMember = {
  id: SpeakerId;
  name: string;
  seal: string;
  role: string;
  ink: string;
  tint: string;
};

export type ScriptTurn = {
  speaker: SpeakerId;
  text: string;
  pause: Pause;
  barge: boolean;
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
  status: "queued" | "running" | "done" | "error";
  stage: string;
  detail: string;
  progress: number;
  speakers: 2 | 3;
  title: string;
  language: Lang;
  cast: CastMember[];
  turns: ViewTurn[];
  speakingIndex: number | null;
  duration: number;
  peaks: number[];
  audioExt: "mp3" | "wav" | null;
  engineScript: string;
  engineVoice: string;
  note: string;
  warning: string;
  error: string;
};
