import { emptyEngine, SCRIPT_ENGINE } from "./cast";
import type { EngineConfig, ScriptProvider, VoiceProvider } from "./types";

const SCRIPT_PROVIDERS: ScriptProvider[] = ["local", "openai"];
const VOICE_PROVIDERS: VoiceProvider[] = ["kokoro", "zipvoice", "openai"];

function clip(value: unknown, max: number): string {
  return String(value ?? "")
    .replace(/[\u0000-\u001f]/g, "")
    .trim()
    .slice(0, max);
}

export function readEngine(raw: unknown): EngineConfig {
  const fallback = emptyEngine();
  const root = raw && typeof raw === "object" ? (raw as { script?: unknown; voice?: unknown }) : {};
  const scriptRaw = root.script && typeof root.script === "object" ? (root.script as Record<string, unknown>) : {};
  const voiceRaw = root.voice && typeof root.voice === "object" ? (root.voice as Record<string, unknown>) : {};
  const scriptProvider = SCRIPT_PROVIDERS.includes(scriptRaw.provider as ScriptProvider)
    ? (scriptRaw.provider as ScriptProvider)
    : "local";
  const voiceProvider = VOICE_PROVIDERS.includes(voiceRaw.provider as VoiceProvider)
    ? (voiceRaw.provider as VoiceProvider)
    : "kokoro";

  const script =
    scriptProvider === "local"
      ? { provider: "local" as const, model: SCRIPT_ENGINE, endpoint: "", apiKey: "" }
      : {
          provider: "openai" as const,
          model: clip(scriptRaw.model, 120),
          endpoint: clip(scriptRaw.endpoint, 300),
          apiKey: clip(scriptRaw.apiKey, 500),
        };
  const voice =
    voiceProvider === "openai"
      ? {
          provider: "openai" as const,
          model: clip(voiceRaw.model, 120),
          endpoint: clip(voiceRaw.endpoint, 300),
          apiKey: clip(voiceRaw.apiKey, 500),
          voice: clip(voiceRaw.voice, 160),
        }
      : {
          provider: voiceProvider,
          model: voiceProvider === "zipvoice" ? "ZipVoice distill int8" : "Kokoro 82M",
          endpoint: "",
          apiKey: "",
          voice: "",
        };

  if (script.provider === "openai") {
    if (!script.model) throw new Error("文稿接口要填写模型名称。留在本机 Qwen，就不需要。");
    if (!script.endpoint) throw new Error("文稿接口要填写地址。留在本机 Qwen，就不需要。");
    if (!script.apiKey) throw new Error("文稿接口要填写密钥。留在本机 Qwen，就不需要，也不收费。");
  }
  if (voice.provider === "openai") {
    if (!voice.model) throw new Error("语音接口要填写模型名称。留在本机 Kokoro，就不需要。");
    if (!voice.endpoint) throw new Error("语音接口要填写地址。留在本机 Kokoro，就不需要。");
    if (!voice.apiKey) throw new Error("语音接口要填写密钥。留在本机 Kokoro，就不需要，也不收费。");
  }
  return { script, voice: { ...fallback.voice, ...voice } };
}
