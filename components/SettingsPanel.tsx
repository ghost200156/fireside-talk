"use client";

import { SCRIPT_ENGINE } from "@/lib/cast";
import type { EngineConfig } from "@/lib/types";

type Props = {
  engine: EngineConfig;
  probe: string;
  onClose: () => void;
  updateScript: (partial: Partial<EngineConfig["script"]>) => void;
  updateVoice: (partial: Partial<EngineConfig["voice"]>) => void;
  testConnection: (kind: "script" | "voice") => Promise<void>;
  onReset: () => void;
};

/** Model settings drawer. Loaded the first time it is opened, so it is not part of the first load. */
export default function SettingsPanel({ engine, probe, onClose, updateScript, updateVoice, testConnection, onReset }: Props) {
  return (
    <div className="settings-scrim" onClick={onClose}>
      <aside
        className="settings"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="settings-head">
          <div>
            <p className="eyebrow">模型</p>
            <h2 id="settings-title">谁来写，谁来开口</h2>
          </div>
          <button type="button" className="texty" onClick={onClose}>
            收起
          </button>
        </div>
        <p className="settings-lead">什么都不改，就用已经放在本机的开源模型。不需要密钥，也不收费。</p>
        <section>
          <h3>文稿</h3>
          <div className="seats" role="radiogroup" aria-label="文稿模型">
            <button type="button" className={engine.script.provider === "local" ? "seat on" : "seat"} onClick={() => updateScript({ provider: "local" })}>
              <strong>本机 Qwen3</strong>
              <small>开源，不收费</small>
            </button>
            <button
              type="button"
              className={engine.script.provider === "openai" ? "seat on" : "seat"}
              onClick={() => updateScript({ provider: "openai", model: engine.script.model === SCRIPT_ENGINE ? "" : engine.script.model })}
            >
              <strong>兼容接口</strong>
              <small>你自己的密钥</small>
            </button>
          </div>
          {engine.script.provider === "local" ? (
            <p className="field-note">Qwen3-4B-Instruct-2507，在这台机器上跑。换模型请改用兼容接口。</p>
          ) : (
            <div className="fields">
              <label>
                模型
                <input value={engine.script.model} placeholder="模型名称" onChange={(event) => updateScript({ model: event.target.value })} />
              </label>
              <label>
                接口地址
                <input value={engine.script.endpoint} placeholder="https://…/v1" onChange={(event) => updateScript({ endpoint: event.target.value })} />
              </label>
              <label>
                密钥
                <input type="password" autoComplete="off" value={engine.script.apiKey} placeholder="只留在这台浏览器" onChange={(event) => updateScript({ apiKey: event.target.value })} />
              </label>
            </div>
          )}
        </section>
        <section>
          <h3>声音</h3>
          <div className="seats" role="radiogroup" aria-label="声音模型">
            <button type="button" className={engine.voice.provider === "kokoro" ? "seat on" : "seat"} onClick={() => updateVoice({ provider: "kokoro" })}>
              <strong>Kokoro</strong>
              <small>六种音色</small>
            </button>
            <button type="button" className={engine.voice.provider === "zipvoice" ? "seat on" : "seat"} onClick={() => updateVoice({ provider: "zipvoice" })}>
              <strong>ZipVoice</strong>
              <small>中文更像说话</small>
            </button>
            <button
              type="button"
              className={engine.voice.provider === "openai" ? "seat on" : "seat"}
              onClick={() => updateVoice({ provider: "openai", model: engine.voice.model === "Kokoro 82M" || engine.voice.model.startsWith("ZipVoice") ? "" : engine.voice.model })}
            >
              <strong>兼容接口</strong>
              <small>你自己的密钥</small>
            </button>
          </div>
          {engine.voice.provider === "kokoro" ? (
            <p className="field-note">默认。六个人的音高和语速是分开的，听得出是合成。不收费。</p>
          ) : null}
          {engine.voice.provider === "zipvoice" ? (
            <p className="field-note">中文音高起伏更明显，也更清楚。参考音色只有两段新闻女声，人一多会重复。英文仍用 Kokoro，因为 ZipVoice 英文会丢词。不收费，第一次会再下载模型。</p>
          ) : null}
          {engine.voice.provider === "openai" ? (
            <div className="fields">
              <label>
                模型
                <input value={engine.voice.model} placeholder="模型名称" onChange={(event) => updateVoice({ model: event.target.value })} />
              </label>
              <label>
                接口地址
                <input value={engine.voice.endpoint} placeholder="https://…/v1" onChange={(event) => updateVoice({ endpoint: event.target.value })} />
              </label>
              <label>
                密钥
                <input type="password" autoComplete="off" value={engine.voice.apiKey} placeholder="只留在这台浏览器" onChange={(event) => updateVoice({ apiKey: event.target.value })} />
              </label>
              <label>
                音色
                <input value={engine.voice.voice} placeholder="留空则按人分配；多个用逗号分开" onChange={(event) => updateVoice({ voice: event.target.value })} />
              </label>
            </div>
          ) : null}
        </section>
        <p className="field-note">密钥只留在这台浏览器里，随这一次生成发出。炉边不保存它。兼容接口必须是公网地址，本机和内网不会去连。费用由那个服务向你收取。</p>
        {engine.script.provider === "openai" || engine.voice.provider === "openai" ? (
          <div className="probe">
            {engine.script.provider === "openai" ? (
              <button type="button" className="texty" onClick={() => void testConnection("script")}>
                试文稿接口
              </button>
            ) : null}
            {engine.voice.provider === "openai" ? (
              <button type="button" className="texty" onClick={() => void testConnection("voice")}>
                试声音接口
              </button>
            ) : null}
            {probe ? (
              <p className="field-note" role="status">
                {probe}
              </p>
            ) : null}
          </div>
        ) : null}
        <button
          type="button"
          className="texty"
          onClick={onReset}
        >
          恢复默认的开源模型
        </button>
      </aside>
    </div>
  );
}
