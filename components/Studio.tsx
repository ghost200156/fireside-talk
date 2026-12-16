"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { SCRIPT_ENGINE, SCRIPT_LABEL, VOICE_HONEST, castFor, emptyEngine, voiceLabel } from "@/lib/cast";
import { PLANS } from "@/lib/plan";
import { SAMPLE_EN, SAMPLE_ZH } from "@/lib/samples";
import type { EngineConfig, JobView, Minutes, SeatCount, ViewTurn } from "@/lib/types";

const STAGES = ["准备", "对谈", "出声", "混音", "完成"];
const SEATS: SeatCount[] = [2, 3, 4, 5, 6];
const STORAGE_KEY = "lubian-engine";

function motionOK() {
  return !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function fmt(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function turnAt(turns: ViewTurn[], time: number) {
  if (!turns.some((turn) => turn.end > turn.start)) return -1;
  let found = -1;
  for (let index = 0; index < turns.length; index += 1) {
    const turn = turns[index];
    if (time + 0.02 >= turn.start && time < turn.end) found = index;
  }
  if (found >= 0) return found;
  for (let cursor = turns.length - 1; cursor >= 0; cursor -= 1) {
    if (time >= turns[cursor].start) return cursor;
  }
  return -1;
}

function loadEngine(): EngineConfig {
  const base = emptyEngine();
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (!saved) return base;
    const parsed = JSON.parse(saved) as { script?: Partial<EngineConfig["script"]>; voice?: Partial<EngineConfig["voice"]> };
    return {
      script: { ...base.script, ...parsed.script, provider: parsed.script?.provider === "openai" ? "openai" : "local" },
      voice: {
        ...base.voice,
        ...parsed.voice,
        provider: parsed.voice?.provider === "zipvoice" || parsed.voice?.provider === "openai" ? parsed.voice.provider : "kokoro",
      },
    };
  } catch {
    return base;
  }
}

export default function Studio() {
  const [article, setArticle] = useState("");
  const [pageUrl, setPageUrl] = useState("");
  const [speakers, setSpeakers] = useState<SeatCount>(2);
  const [minutes, setMinutes] = useState<Minutes>(1);
  const [drag, setDrag] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [engine, setEngine] = useState<EngineConfig>(emptyEngine());
  const [localError, setLocalError] = useState("");
  const [hint, setHint] = useState("");
  const [job, setJob] = useState<JobView | null>(null);
  const [clock, setClock] = useState(0);
  const [turnIndex, setTurnIndex] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const meterRef = useRef<HTMLElement | null>(null);
  const progressRef = useRef(0);
  const timeRef = useRef(0);
  const count = article.trim().length;
  const running = job?.status === "queued" || job?.status === "running";
  const cast = castFor(speakers);
  const shownCast = job?.cast?.length ? job.cast : cast;
  const current = turnIndex >= 0 ? job?.turns[turnIndex] : undefined;
  const liveId = playing || running ? current?.speaker : undefined;
  progressRef.current = job?.progress ?? 0;

  useEffect(() => {
    setEngine(loadEngine());
  }, []);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("job");
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return;
    let stop = false;
    fetch(`/api/jobs/${id}`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((next: JobView | null) => {
        if (!stop && next?.id) setJob(next);
      })
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, []);

  useEffect(() => {
    if (!job?.id) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("job") === job.id) return;
    url.searchParams.set("job", job.id);
    window.history.replaceState(null, "", url);
  }, [job?.id]);

  useEffect(() => {
    if (!job || job.status === "done" || job.status === "error") return;
    const timer = window.setInterval(async () => {
      const response = await fetch(`/api/jobs/${job.id}`, { cache: "no-store" });
      if (!response.ok) return;
      const next = (await response.json()) as JobView;
      setJob(next);
    }, 800);
    return () => window.clearInterval(timer);
  }, [job?.id, job?.status]);

  useEffect(() => {
    let frame = 0;
    let shown = 0;
    const tick = () => {
      const target = progressRef.current;
      shown = motionOK() ? shown + (target - shown) * 0.08 : target;
      if (Math.abs(target - shown) < 0.003) shown = target;
      meterRef.current?.style.setProperty("--p", shown.toFixed(4));
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    const canvas = canvasRef.current;
    if (!audio || !job?.audioExt) return;
    const peaks = job.peaks ?? [];
    let frame = 0;
    const draw = (time: number) => {
      if (!canvas || !peaks.length) return;
      const width = canvas.clientWidth * window.devicePixelRatio;
      const height = canvas.clientHeight * window.devicePixelRatio;
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      const context = canvas.getContext("2d");
      if (!context) return;
      context.clearRect(0, 0, width, height);
      const gap = width / peaks.length;
      const progress = job.duration ? Math.min(1, time / job.duration) : 0;
      peaks.forEach((peak, index) => {
        const bar = Math.max(2, peak * (height * 0.82));
        const x = index * gap + gap * 0.2;
        const played = (index + 0.5) / peaks.length <= progress;
        context.fillStyle = played ? "#e0a15a" : "rgba(244,239,228,0.35)";
        context.fillRect(x, (height - bar) / 2, Math.max(1.5, gap * 0.55), bar);
      });
      context.fillStyle = "#f4efe4";
      context.fillRect(progress * width, height * 0.12, Math.max(1.5, window.devicePixelRatio), height * 0.76);
    };
    const publish = () => {
      const time = audio.currentTime || 0;
      timeRef.current = time;
      draw(time);
      const next = turnAt(job.turns, time);
      setTurnIndex((currentIndex) => (currentIndex === next ? currentIndex : next));
      setClock((currentClock) => (Math.abs(currentClock - time) >= 0.2 ? time : currentClock));
    };
    const tick = () => {
      publish();
      if (!audio.paused && !audio.ended) frame = window.requestAnimationFrame(tick);
    };
    const onPlay = () => {
      setPlaying(true);
      frame = window.requestAnimationFrame(tick);
    };
    const onStop = () => {
      setPlaying(false);
      window.cancelAnimationFrame(frame);
      publish();
    };
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onStop);
    audio.addEventListener("ended", onStop);
    publish();
    return () => {
      window.cancelAnimationFrame(frame);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onStop);
      audio.removeEventListener("ended", onStop);
    };
  }, [job?.audioExt, job?.id, job?.peaks, job?.duration, job?.turns]);

  useEffect(() => {
    if (!job?.speakers) return;
    setSpeakers(job.speakers);
    setMinutes(job.minutes || 1);
  }, [job?.id, job?.speakers, job?.minutes]);

  useEffect(() => {
    if (!playing || turnIndex < 0) return;
    const row = document.getElementById(`turn-${turnIndex}`);
    const list = row?.parentElement;
    if (!row || !list) return;
    const top = row.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
    const bottom = top + row.offsetHeight;
    if (top >= list.scrollTop && bottom <= list.scrollTop + list.clientHeight) return;
    list.scrollTo({ top: Math.max(0, top - 8), behavior: motionOK() ? "smooth" : "auto" });
  }, [turnIndex, playing]);

  useEffect(() => {
    if (!running) return;
    const index = job?.speakingIndex ?? -1;
    if (index >= 0) setTurnIndex(index);
  }, [job?.speakingIndex, running]);

  useEffect(() => {
    document.title = job?.title ? `${job.title} · 炉边` : "炉边 — 把文章谈成一集播客";
  }, [job?.title]);

  const stageAt = useMemo(() => {
    const index = STAGES.indexOf(job?.stage ?? "");
    return index < 0 ? (running ? 0 : -1) : index;
  }, [job?.stage, running]);

  function persist(next: EngineConfig) {
    setEngine(next);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  }

  function updateScript(partial: Partial<EngineConfig["script"]>) {
    persist({ ...engine, script: { ...engine.script, ...partial } });
  }

  function updateVoice(partial: Partial<EngineConfig["voice"]>) {
    persist({ ...engine, voice: { ...engine.voice, ...partial } });
  }

  async function generate() {
    setLocalError("");
    const response = await fetch("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ article, speakers, minutes, engine }),
    });
    const data = (await response.json().catch(() => ({}))) as { error?: string; job?: JobView };
    if (!response.ok || !data.job) {
      setLocalError(data.error || "没有开始。");
      return;
    }
    timeRef.current = 0;
    setClock(0);
    setTurnIndex(-1);
    setPlaying(false);
    setJob(data.job);
  }

  async function loadUrl() {
    const target = pageUrl.trim();
    if (!target) {
      setLocalError("先贴一个链接。也可以直接把正文放进左边。");
      return;
    }
    setFetching(true);
    setLocalError("");
    setHint("");
    try {
      const response = await fetch("/api/article", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: target }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; title?: string; text?: string };
      if (!response.ok || !data.text) {
        setLocalError(data.error || "这个页面没有取回来。可以把正文贴进来。");
        return;
      }
      setArticle(data.text);
      setHint(data.title ? `已取回「${data.title}」。正文在左边，可以再改。` : "已取回正文。可以再改，也可以直接开谈。");
    } catch {
      setLocalError("这个页面没有取回来。可以把正文贴进来。");
    } finally {
      setFetching(false);
    }
  }

  function readFile(file: File) {
    if (file.size > 400_000) {
      setLocalError("文稿请小于 400KB。");
      return;
    }
    const named = /\.(txt|md|markdown)$/i.test(file.name);
    if (!named && file.type && !file.type.startsWith("text/")) {
      setLocalError("请放入 .txt 或 .md 文稿。");
      return;
    }
    file
      .text()
      .then((text) => {
        setArticle(text);
        setLocalError("");
        setHint("");
      })
      .catch(() => setLocalError("这份文件没有读出来。"));
  }

  function seek(ratio: number, index?: number) {
    const audio = audioRef.current;
    if (!audio || !job?.duration) return;
    const next = Math.max(0, Math.min(job.duration - 0.01, ratio * job.duration));
    audio.currentTime = next;
    timeRef.current = next;
    setClock(next);
    setTurnIndex(index ?? turnAt(job.turns, next));
  }

  const problem = count > 12000 ? `超过 12000 字了，现在是 ${count} 字。` : count > 0 && count < 40 ? "再多写一点，他们才坐得下来。" : "";
  const voice = job?.engineVoice || voiceLabel(job?.language || "zh", engine.voice.provider);
  const scriptLabel = job?.engineScript || SCRIPT_LABEL;
  const honest = job?.voiceNote || VOICE_HONEST;

  return (
    <>
      <div className="lamp" aria-hidden="true" />
      <div className="wrap">
        <header className="mast">
          <div>
            <p className="kicker">一篇文章 · 两人到六人</p>
            <h1>炉边</h1>
          </div>
          <p className="lede">他们不念稿。会接话，会追问，也会不同意。你听到的是围着这篇文章坐下来的一场对谈。</p>
          <button type="button" className="texty settings-open" onClick={() => setSettingsOpen(true)}>
            模型
          </button>
        </header>
        <main className="stage">
          <section
            className={drag ? "sheet over" : "sheet"}
            onDragOver={(event) => {
              event.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDrag(false);
              const file = event.dataTransfer.files?.[0];
              if (file) readFile(file);
            }}
          >
            <div className="sheet-head">
              <p className="eyebrow">文稿</p>
              <p className="count">{count} 字{count > 1800 ? " · 将先抽要点" : ""}</p>
            </div>
            <form
              className="url-row"
              onSubmit={(event) => {
                event.preventDefault();
                void loadUrl();
              }}
            >
              <input
                type="url"
                inputMode="url"
                value={pageUrl}
                disabled={running || fetching}
                placeholder="贴一个文章链接，炉边自己去取正文"
                aria-label="文章链接"
                onChange={(event) => setPageUrl(event.target.value)}
              />
              <button type="submit" className="texty" disabled={running || fetching}>
                {fetching ? "在取" : "取回"}
              </button>
            </form>
            <p className={localError ? "hint bad" : "hint"} role="status" aria-live="polite">
              {localError || hint}
            </p>
            <textarea
              className="manuscript"
              value={article}
              disabled={running}
              spellCheck={false}
              aria-label="文章"
              placeholder="也可以把文章直接贴在这里。可以是中文，也可以是英文。链接失败时，这里仍然能用。"
              onChange={(event) => {
                setArticle(event.target.value);
                setLocalError("");
              }}
            />
            <p className="choice-label">几个人</p>
            <div className="seats" role="radiogroup" aria-label="几个人谈">
              {SEATS.map((countSeat) => (
                <button
                  key={countSeat}
                  type="button"
                  role="radio"
                  aria-checked={speakers === countSeat}
                  className={speakers === countSeat ? "seat on" : "seat"}
                  onClick={() => setSpeakers(countSeat)}
                  disabled={running}
                >
                  <strong>{countSeat} 人</strong>
                </button>
              ))}
            </div>
            <ul className="cast-line">
              {cast.map((person) => (
                <li key={person.id}>
                  <b style={{ color: person.ink }}>{person.name}</b>
                  <span>{person.role}</span>
                  <small>{person.timbre}</small>
                </li>
              ))}
            </ul>
            <p className="choice-label">大概多长</p>
            <div className="seats" role="radiogroup" aria-label="目标时长">
              {PLANS.map((plan) => (
                <button
                  key={plan.minutes}
                  type="button"
                  role="radio"
                  aria-checked={minutes === plan.minutes}
                  className={minutes === plan.minutes ? "seat on" : "seat"}
                  onClick={() => setMinutes(plan.minutes)}
                  disabled={running}
                >
                  <strong>{plan.label}</strong>
                </button>
              ))}
            </div>
            <div className="sheet-foot">
              <div className="quiet">
                <button type="button" onClick={() => setArticle(SAMPLE_ZH)} disabled={running}>
                  放入一篇中文短文
                </button>
                <button type="button" onClick={() => setArticle(SAMPLE_EN)} disabled={running}>
                  放入一篇英文短文
                </button>
                <label className="file">
                  <span className="texty">上传 txt / md</span>
                  <input
                    type="file"
                    accept=".txt,.md,.markdown,text/plain,text/markdown"
                    disabled={running}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) readFile(file);
                      event.target.value = "";
                    }}
                  />
                </label>
                <p className={problem ? "hint bad" : "hint"}>{problem}</p>
              </div>
              <button type="button" className={running ? "seal busy" : "seal"} onClick={generate} disabled={running || count < 40 || count > 12000}>
                {running ? "在谈" : job?.status === "done" ? "再谈" : "开谈"}
              </button>
            </div>
          </section>
          <section className="booth">
            <div className="booth-head">
              <p className="eyebrow">{job?.title || "这一桌"}</p>
              <p className="count">
                {job?.duration ? fmt(job.duration) : running ? `${job?.stage || "在谈"} · 目标 ${job?.minutes || minutes} 分钟` : "尚未出声"}
              </p>
            </div>
            <div className={liveId ? "seals speaking" : "seals"} aria-hidden="true">
              {shownCast.map((person) => (
                <div key={person.id} className={liveId === person.id ? "stamp live" : "stamp"}>
                  <div className="portrait" style={{ color: person.tint }}>
                    {person.seal}
                  </div>
                  <small>{person.name}</small>
                </div>
              ))}
            </div>
            {running || job?.status === "done" || job?.status === "error" ? (
              <>
                <div className={running ? "meter working" : "meter"} aria-hidden="true">
                  <span ref={meterRef} style={{ ["--p" as string]: job?.progress ?? 0 }} />
                </div>
                <ol className="stages">
                  {STAGES.map((stage, index) => (
                    <li key={stage} className={index < stageAt ? "done" : index === stageAt ? "now" : ""}>
                      {stage}
                    </li>
                  ))}
                </ol>
                <p className="detail" role="status">
                  {job?.detail}
                </p>
                {job?.note ? <p className="note">{job.note}</p> : null}
                {job?.warning ? <p className="warning">{job.warning}</p> : null}
                {job?.error ? <p className="error-line">{job.error}</p> : null}
              </>
            ) : null}
            {job?.audioExt ? (
              <div className="player">
                <button
                  type="button"
                  className="play"
                  aria-label={playing ? "暂停" : "播放"}
                  onClick={() => {
                    const audio = audioRef.current;
                    if (!audio) return;
                    if (audio.paused) void audio.play();
                    else audio.pause();
                  }}
                >
                  {playing ? (
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <rect x="6" y="5" width="4" height="14" />
                      <rect x="14" y="5" width="4" height="14" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M8 5v14l11-7z" />
                    </svg>
                  )}
                </button>
                <div>
                  <div
                    className="wave"
                    role="slider"
                    tabIndex={0}
                    aria-label="播放进度"
                    aria-valuemin={0}
                    aria-valuemax={Math.round(job.duration)}
                    aria-valuenow={Math.round(clock)}
                    onClick={(event) => {
                      const rect = event.currentTarget.getBoundingClientRect();
                      seek((event.clientX - rect.left) / rect.width);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "ArrowRight") seek((timeRef.current + 5) / (job.duration || 1));
                      if (event.key === "ArrowLeft") seek((timeRef.current - 5) / (job.duration || 1));
                    }}
                  >
                    <canvas ref={canvasRef} />
                  </div>
                  <div className="times">
                    <span>{fmt(clock)}</span>
                    <span>{fmt(job.duration)}</span>
                  </div>
                </div>
                <audio ref={audioRef} src={`/api/jobs/${job.id}/audio`} preload="auto" />
              </div>
            ) : null}
            {current ? (
              <p className="now-speaking" style={{ color: current.tint }} aria-live="polite">
                <span key={current.speaker}>{current.name} 在说</span>
              </p>
            ) : null}
            {job?.turns?.length ? (
              <ol className="script" lang={job.language === "en" ? "en" : "zh-CN"}>
                {job.turns.map((turn, index) => (
                  <li
                    id={`turn-${index}`}
                    key={`${turn.speaker}-${index}-${turn.text.slice(0, 12)}`}
                    className={index === turnIndex ? "active" : ""}
                    style={{ animationDelay: `${Math.min(index, 12) * 30}ms` }}
                    onClick={() => {
                      if (turn.end > turn.start) seek((turn.start + 0.05) / (job.duration || 1), index);
                    }}
                  >
                    <span className="bar" style={{ background: turn.ink }} />
                    <b style={{ color: turn.tint }}>{turn.name}</b>
                    <p>
                      {turn.text}
                      {turn.barge ? <em>插话</em> : null}
                    </p>
                  </li>
                ))}
              </ol>
            ) : (
              <div className="idle">
                <p>{running ? "稿子还在写。写好了，他们才开口。" : "还没有人开口。把文章放进来，他们就围着它坐下。"}</p>
              </div>
            )}
            <div className="actions">
              {job?.audioExt ? (
                <a className="download" href={`/api/jobs/${job.id}/audio?download=1`}>
                  下载这集
                </a>
              ) : null}
            </div>
            <p className="colophon">
              {scriptLabel}
              <br />
              {voice}
              <br />
              {honest}
            </p>
          </section>
        </main>
        <footer className="footer">
          <span>默认用本机开源模型，不需要密钥，也不收费</span>
          <span>若你自己填了兼容接口，费用由那个服务收取</span>
        </footer>
      </div>
      {settingsOpen ? (
        <div className="settings-scrim" onClick={() => setSettingsOpen(false)}>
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
              <button type="button" className="texty" onClick={() => setSettingsOpen(false)}>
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
            <button
              type="button"
              className="texty"
              onClick={() => {
                window.localStorage.removeItem(STORAGE_KEY);
                setEngine(emptyEngine());
              }}
            >
              恢复默认的开源模型
            </button>
          </aside>
        </div>
      ) : null}
    </>
  );
}
