"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CAST, SCRIPT_LABEL, VOICE_HONEST, voiceLabel } from "@/lib/cast";
import { SAMPLE_EN, SAMPLE_ZH } from "@/lib/samples";
import type { JobView, ViewTurn } from "@/lib/types";

const STAGES = ["准备", "对谈", "出声", "混音", "完成"];

function motionOK() {
  return !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function fmt(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function activeTurn(turns: ViewTurn[], time: number, speakingIndex: number | null, playing: boolean) {
  if (!playing && speakingIndex != null && speakingIndex >= 0) return speakingIndex;
  if (!turns.some((turn) => turn.end > turn.start)) return speakingIndex ?? -1;
  const index = turns.findIndex((turn) => time >= turn.start && time < turn.end + 0.04);
  if (index >= 0) return index;
  for (let cursor = turns.length - 1; cursor >= 0; cursor -= 1) {
    if (time >= turns[cursor].start) return cursor;
  }
  return -1;
}

export default function Studio() {
  const [article, setArticle] = useState("");
  const [speakers, setSpeakers] = useState<2 | 3>(2);
  const [drag, setDrag] = useState(false);
  const [localError, setLocalError] = useState("");
  const [job, setJob] = useState<JobView | null>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const count = article.trim().length;
  const running = job?.status === "queued" || job?.status === "running";
  const cast = CAST.slice(0, speakers);
  const shownCast = job?.cast?.length ? job.cast : cast;
  const turnIndex = job ? activeTurn(job.turns, time, job.speakingIndex, playing) : -1;
  const current = turnIndex >= 0 ? job?.turns[turnIndex] : undefined;
  const liveId = current?.speaker;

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
    const audio = audioRef.current;
    if (!audio) return;
    let frame = 0;
    const tick = () => {
      setTime(audio.currentTime || 0);
      if (!audio.paused && !audio.ended) frame = window.requestAnimationFrame(tick);
    };
    const onPlay = () => {
      setPlaying(true);
      frame = window.requestAnimationFrame(tick);
    };
    const onStop = () => {
      setPlaying(false);
      window.cancelAnimationFrame(frame);
      setTime(audio.currentTime || 0);
    };
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onStop);
    audio.addEventListener("ended", onStop);
    return () => {
      window.cancelAnimationFrame(frame);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onStop);
      audio.removeEventListener("ended", onStop);
    };
  }, [job?.audioExt, job?.id]);

  useEffect(() => {
    if (turnIndex < 0) return;
    document.getElementById(`turn-${turnIndex}`)?.scrollIntoView({
      block: "nearest",
      behavior: motionOK() ? "smooth" : "auto",
    });
  }, [turnIndex]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const peaks = job?.peaks ?? [];
    if (!canvas || !peaks.length) return;
    const draw = () => {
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
      const progress = job?.duration ? Math.min(1, time / job.duration) : 0;
      peaks.forEach((peak, index) => {
        const bar = Math.max(2, peak * (height * 0.82));
        const x = index * gap + gap * 0.2;
        const played = (index + 0.5) / peaks.length <= progress;
        context.fillStyle = played ? "#e0a15a" : "rgba(244,239,228,0.35)";
        context.fillRect(x, (height - bar) / 2, Math.max(1.5, gap * 0.55), bar);
      });
    };
    draw();
  }, [job?.peaks, job?.duration, time]);

  useEffect(() => {
    document.title = job?.title ? `${job.title} · 炉边` : "炉边 — 把文章谈成一集播客";
  }, [job?.title]);

  const stageAt = useMemo(() => {
    const index = STAGES.indexOf(job?.stage ?? "");
    return index < 0 ? (running ? 0 : -1) : index;
  }, [job?.stage, running]);

  async function generate() {
    setLocalError("");
    const response = await fetch("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ article, speakers }),
    });
    const data = (await response.json().catch(() => ({}))) as { error?: string; job?: JobView };
    if (!response.ok || !data.job) {
      setLocalError(data.error || "没有开始。");
      return;
    }
    setTime(0);
    setPlaying(false);
    setJob(data.job);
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
    file.text().then((text) => {
      setArticle(text);
      setLocalError("");
    }).catch(() => setLocalError("这份文件没有读出来。"));
  }

  function seek(ratio: number) {
    const audio = audioRef.current;
    if (!audio || !job?.duration) return;
    audio.currentTime = Math.max(0, Math.min(job.duration, ratio * job.duration));
    setTime(audio.currentTime);
  }

  const problem = count > 12000 ? `超过 12000 字了，现在是 ${count} 字。` : count > 0 && count < 40 ? "再多写一点，他们才坐得下来。" : "";
  const voice = job ? voiceLabel(job.language) : voiceLabel("zh");

  return (
    <>
      <div className="lamp" aria-hidden="true" />
      <div className="wrap">
        <header className="mast">
          <div>
            <p className="kicker">一篇文章 · 两人或三人</p>
            <h1>炉边</h1>
          </div>
          <p className="lede">他们不念稿。会接话，会追问，也会不同意。你听到的是围着这篇文章坐下来的一场对谈。</p>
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
            <textarea
              className="manuscript"
              value={article}
              disabled={running}
              spellCheck={false}
              aria-label="文章"
              placeholder="把文章贴在这里。可以是中文，也可以是英文。"
              onChange={(event) => setArticle(event.target.value)}
            />
            <div className="seats" role="radiogroup" aria-label="几个人谈">
              <button type="button" role="radio" aria-checked={speakers === 2} className={speakers === 2 ? "seat on" : "seat"} onClick={() => setSpeakers(2)} disabled={running}>
                <strong>两人</strong>
                <small>林晚追问，周屿反对</small>
              </button>
              <button type="button" role="radio" aria-checked={speakers === 3} className={speakers === 3 ? "seat on" : "seat"} onClick={() => setSpeakers(3)} disabled={running}>
                <strong>三人</strong>
                <small>再加上陈予，她扔例子</small>
              </button>
            </div>
            <div className="sheet-foot">
              <div className="quiet">
                <button type="button" onClick={() => setArticle(SAMPLE_ZH)} disabled={running}>放入一篇中文短文</button>
                <button type="button" onClick={() => setArticle(SAMPLE_EN)} disabled={running}>放入一篇英文短文</button>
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
                <p className="hint">{localError || problem}</p>
              </div>
              <button type="button" className={running ? "seal busy" : "seal"} onClick={generate} disabled={running || count < 40 || count > 12000}>
                {running ? "在谈" : job?.status === "done" ? "再谈" : "开谈"}
              </button>
            </div>
          </section>
          <section className="booth">
            <div className="booth-head">
              <p className="eyebrow">{job?.title || "这一桌"}</p>
              <p className="count">{job?.duration ? fmt(job.duration) : running ? job?.stage || "在谈" : "尚未出声"}</p>
            </div>
            <div className={liveId ? "seals speaking" : "seals"} aria-hidden="true">
              {shownCast.map((person) => (
                <div key={person.id} className={liveId === person.id ? "stamp live" : "stamp"}>
                  <div className="portrait" style={{ color: person.tint }}>{person.seal}</div>
                  <small>{person.name}</small>
                </div>
              ))}
            </div>
            {running || job?.status === "done" || job?.status === "error" ? (
              <>
                <div className={running ? "meter working" : "meter"} aria-hidden="true">
                  <span style={{ ["--p" as string]: job?.progress ?? 0 }} />
                </div>
                <ol className="stages">
                  {STAGES.map((stage, index) => (
                    <li key={stage} className={index < stageAt ? "done" : index === stageAt ? "now" : ""}>
                      {stage}
                    </li>
                  ))}
                </ol>
                <p className="detail" role="status">{job?.detail}</p>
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
                    <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" /><rect x="14" y="5" width="4" height="14" /></svg>
                  ) : (
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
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
                    aria-valuenow={Math.round(time)}
                    onClick={(event) => {
                      const rect = event.currentTarget.getBoundingClientRect();
                      seek((event.clientX - rect.left) / rect.width);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "ArrowRight") seek((time + 5) / (job.duration || 1));
                      if (event.key === "ArrowLeft") seek((time - 5) / (job.duration || 1));
                    }}
                  >
                    <canvas ref={canvasRef} />
                  </div>
                  <div className="times">
                    <span>{fmt(time)}</span>
                    <span>{fmt(job.duration)}</span>
                  </div>
                </div>
                <audio ref={audioRef} src={`/api/jobs/${job.id}/audio`} preload="auto" />
              </div>
            ) : null}
            {current ? (
              <p key={`${current.speaker}-${turnIndex}`} className="now-speaking" style={{ color: current.tint }} aria-live="polite">
                {current.name} 在说
              </p>
            ) : null}
            {job?.turns?.length ? (
              <ol className="script" lang={job.language === "en" ? "en" : "zh-CN"}>
                {job.turns.map((turn, index) => (
                  <li
                    id={`turn-${index}`}
                    key={`${turn.speaker}-${index}-${turn.text.slice(0, 12)}`}
                    className={index === turnIndex ? "active" : ""}
                    style={{ animationDelay: `${Math.min(index, 12) * 35}ms` }}
                    onClick={() => {
                      if (turn.end > turn.start) seek(turn.start / (job.duration || 1));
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
              {SCRIPT_LABEL}
              <br />
              {voice}
              <br />
              {VOICE_HONEST}
            </p>
          </section>
        </main>
        <footer className="footer">
          <span>炉边 · 不调用付费语音或文稿接口</span>
          <span>开源模型在这台机器上运行</span>
        </footer>
      </div>
    </>
  );
}
