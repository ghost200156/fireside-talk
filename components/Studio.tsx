"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { chapterTicks } from "@/lib/chapters";
import { toShowNotes, toSrt, toVtt } from "@/lib/notes";
import { CAST, CAST_PRESETS, DEFAULT_VOICE, SCRIPT_ENGINE, SCRIPT_LABEL, VOICE_HONEST, VOICE_PRESETS, emptyEngine, resolveCast, voiceLabel } from "@/lib/cast";
import { PLANS, shortRatio } from "@/lib/plan";
import { estimateSpeechSeconds } from "@/lib/speech";
import { SAMPLES } from "@/lib/samples";
import { drawCard } from "@/lib/card";
import { SHELF_LIMIT, forgetEpisode, listEpisodes, loadAudio, saveEpisode, type ShelfMeta } from "@/lib/shelf";
import type { EngineConfig, JobView, Minutes, SeatCount, SpeakerId, ViewTurn } from "@/lib/types";

const STAGES = ["准备", "对谈", "改稿", "出声", "完成"];
const SEATS: SeatCount[] = [2, 3, 4, 5, 6];
const TONES = [
  { id: "chat", label: "闲聊" },
  { id: "debate", label: "辩论" },
  { id: "interview", label: "访谈" },
  { id: "teach", label: "讲解" },
] as const;
const OUTPUTS = [
  { id: "auto", label: "随文章" },
  { id: "zh", label: "中文" },
  { id: "en", label: "英文" },
] as const;
const RATES = [0.75, 1, 1.25, 1.5, 2];
const STORAGE_KEY = "lubian-engine";
const CAST_KEY = "lubian-cast";
const HOST_KEY = "lubian-host";
const PREF_KEY = "lubian-pref";
const DISMISS_KEY = "lubian-dismissed";

function dismissedIds(): string[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(DISMISS_KEY) || "[]") as unknown;
    return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function rememberDismissed(id: string) {
  const ids = dismissedIds().filter((item) => item !== id);
  ids.push(id);
  window.localStorage.setItem(DISMISS_KEY, JSON.stringify(ids.slice(-24)));
}

function isDismissed(id: string) {
  return dismissedIds().includes(id);
}

type Choice = { id: SpeakerId; name: string; role: string; habit: string; voice: string; speed: number };

function defaultChoices(): Choice[] {
  return CAST.map((person) => ({ id: person.id, name: person.name, role: person.role, habit: person.habit, voice: DEFAULT_VOICE[person.id], speed: 1 }));
}

function motionOK() {
  return !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** A tiny drawing of an episode's loudness, so saved episodes are told apart at a glance. */
function Wavelet({ peaks }: { peaks: number[] }) {
  const bars = 28;
  if (!peaks?.length) return null;
  const step = peaks.length / bars;
  const heights = Array.from({ length: bars }, (_, index) => {
    const slice = peaks.slice(Math.floor(index * step), Math.max(Math.floor(index * step) + 1, Math.floor((index + 1) * step)));
    return Math.max(0.12, Math.min(1, Math.max(...slice)));
  });
  return (
    <svg className="wavelet" viewBox={`0 0 ${bars * 4} 16`} preserveAspectRatio="none" aria-hidden="true">
      {heights.map((height, index) => (
        <rect key={index} x={index * 4} y={(16 - height * 16) / 2} width="2.2" height={height * 16} rx="1" />
      ))}
    </svg>
  );
}

function fmt(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function uniqueVoices(turns: ViewTurn[]) {
  const seen = new Map<string, { id: ViewTurn["speaker"]; name: string; seal: string; tint: string }>();
  for (const turn of turns) {
    if (!seen.has(turn.speaker)) seen.set(turn.speaker, { id: turn.speaker, name: turn.name, seal: turn.seal, tint: turn.tint });
  }
  return [...seen.values()];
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

function loadChoices(): Choice[] {
  const base = defaultChoices();
  try {
    const saved = JSON.parse(window.localStorage.getItem(CAST_KEY) || "");
    if (!Array.isArray(saved)) return base;
    return base.map((person) => {
      const found = saved.find((item) => item && item.id === person.id) as Partial<Choice> | undefined;
      if (!found) return person;
      const voice = VOICE_PRESETS.some((item) => item.id === found.voice) ? String(found.voice) : person.voice;
      const speed = found.speed === 0.9 || found.speed === 1.08 ? found.speed : 1;
      return {
        id: person.id,
        name: String(found.name || person.name).slice(0, 12),
        role: String(found.role || person.role).slice(0, 24),
        habit: String(found.habit || person.habit).slice(0, 90),
        voice,
        speed,
      };
    });
  } catch {
    return base;
  }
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
  const [sourceTitle, setSourceTitle] = useState("");
  const articleRef = useRef<HTMLTextAreaElement>(null);
  const [speakers, setSpeakers] = useState<SeatCount>(2);
  const [minutes, setMinutes] = useState<Minutes>(1);
  const [tone, setTone] = useState<(typeof TONES)[number]["id"]>("chat");
  const [output, setOutput] = useState<(typeof OUTPUTS)[number]["id"]>("auto");
  const [minuteDraft, setMinuteDraft] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState<SpeakerId | null>(null);
  const [hearing, setHearing] = useState<number | null>(null);
  const [focusLine, setFocusLine] = useState<number | null>(null);
  useEffect(() => {
    if (focusLine === null) return;
    const field = document.querySelector<HTMLTextAreaElement>(`textarea[data-line="${focusLine}"]`);
    field?.focus();
    setFocusLine(null);
  }, [focusLine]);
  const previewAudio = useRef<HTMLAudioElement | null>(null);
  const [drag, setDrag] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [copied, setCopied] = useState("");
  const [eta, setEta] = useState("");
  const [roomOn, setRoomOn] = useState(false);
  const [roomLevel, setRoomLevel] = useState(0.4);
  const [theme, setTheme] = useState<"night" | "day">("night");
  const [probe, setProbe] = useState("");
  const [engine, setEngine] = useState<EngineConfig>(emptyEngine());
  const [choices, setChoices] = useState<Choice[]>(defaultChoices);
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [host, setHost] = useState(false);
  const [shelf, setShelf] = useState<ShelfMeta[]>([]);
  const [shelfQuery, setShelfQuery] = useState("");
  const [cardBusy, setCardBusy] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [library, setLibrary] = useState<ShelfMeta | null>(null);
  const [audioSrc, setAudioSrc] = useState("");
  const [draftLines, setDraftLines] = useState<{ speaker: SpeakerId; text: string }[] | null>(null);
  const [follow, setFollow] = useState(true);
  const [rate, setRate] = useState(1);
  const [localError, setLocalError] = useState("");
  const [pending, setPending] = useState("");
  const [hint, setHint] = useState("");
  const [job, setJob] = useState<JobView | null>(null);
  const [clock, setClock] = useState(0);
  const clockText = useRef<HTMLSpanElement | null>(null);
  const waveRef = useRef<HTMLDivElement | null>(null);
  const clockSecond = useRef(-1);
  const [turnIndex, setTurnIndex] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const episodeIdRef = useRef("");
  const etaSamples = useRef<{ at: number; progress: number }[]>([]);
  const roomAudio = useRef<{ context: AudioContext; gain: GainNode } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const meterRef = useRef<HTMLElement | null>(null);
  const progressRef = useRef(0);
  const timeRef = useRef(0);
  const count = article.trim().length;
  const running = job?.status === "queued" || job?.status === "running";
  episodeIdRef.current = (browsing && library?.id) || job?.id || "";
  const draft = job?.status === "draft" && !browsing;
  const cast = resolveCast(speakers, choices);
  const activeTurns = browsing && library ? library.turns : (job?.turns ?? []);
  const activeDuration = browsing && library ? library.duration : (job?.duration ?? 0);
  const activePeaks = browsing && library ? library.peaks : (job?.peaks ?? []);
  const turnsRef = useRef<ViewTurn[]>([]);
  const durationRef = useRef(0);
  const peaksRef = useRef<number[]>([]);
  const savedIds = useRef(new Set<string>());
  const followRef = useRef(true);
  const programmaticScroll = useRef(false);
  const prefsReady = useRef(false);
  turnsRef.current = activeTurns;
  durationRef.current = activeDuration;
  peaksRef.current = activePeaks;
  const shownCast = browsing && library ? uniqueVoices(library.turns) : job?.cast?.length ? job.cast : cast;
  const shownTitle = (browsing && library?.title) || job?.title || "";
  const shownWarning = browsing && library ? library.warning : job?.warning;
  const chapterList = chapterTicks(activeTurns, (browsing && library?.chapters) || job?.chapters || []);
  const lineCast = job?.cast?.length ? job.cast : cast;
  const listTurns: ViewTurn[] =
    draft && draftLines
      ? draftLines.map((line) => {
          const person = lineCast.find((item) => item.id === line.speaker) ?? lineCast[0];
          return {
            speaker: line.speaker,
            name: person.name,
            seal: person.seal,
            ink: person.ink,
            tint: person.tint,
            text: line.text,
            start: 0,
            end: 0,
            barge: false,
          };
        })
      : activeTurns;
  const draftEstimate = draft ? estimateSpeechSeconds(listTurns, job?.language || "zh") : 0;
  const draftShort =
    draft && job ? draftEstimate < job.minutes * 60 * shortRatio(job.minutes) : false;
  const draftLong = draft && job && job.minutes < 12 ? draftEstimate > job.minutes * 60 * 1.2 + 3 : false;
  const current = turnIndex >= 0 ? job?.turns[turnIndex] : undefined;
  const liveId = playing || running ? current?.speaker : undefined;
  progressRef.current = job?.progress ?? 0;

  useEffect(() => {
    setEngine(loadEngine());
    setChoices(loadChoices());
    setHost(window.localStorage.getItem(HOST_KEY) === "1");
    try {
      const saved = JSON.parse(window.localStorage.getItem(PREF_KEY) || "") as { speakers?: unknown; minutes?: unknown; tone?: unknown; output?: unknown };
      const seats = Number(saved.speakers);
      const length = Math.round(Number(saved.minutes));
      if (seats >= 2 && seats <= 6) setSpeakers(seats as SeatCount);
      if (length >= 1 && length <= 45) setMinutes(length);
      if (TONES.some((item) => item.id === saved.tone)) setTone(saved.tone as (typeof TONES)[number]["id"]);
      if (OUTPUTS.some((item) => item.id === saved.output)) setOutput(saved.output as (typeof OUTPUTS)[number]["id"]);
    } catch {
      // Keep the default two people and one minute.
    }
    listEpisodes()
      .then(setShelf)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!prefsReady.current) {
      prefsReady.current = true;
      return;
    }
    window.localStorage.setItem(PREF_KEY, JSON.stringify({ speakers, minutes, tone, output }));
  }, [speakers, minutes, tone, output]);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("job");
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return;
    let stop = false;
    const opened = () => {
      delete document.documentElement.dataset.opening;
    };
    fetch(`/api/jobs/${id}`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then(async (next: JobView | null) => {
        if (stop) return;
        if (next?.id) setJob(next);
        else if (id) await openSaved(id);
      })
      .catch(() => undefined)
      .finally(opened);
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
    if (!job || job.status === "done" || job.status === "error" || job.status === "draft") return;
    const timer = window.setInterval(async () => {
      const response = await fetch(`/api/jobs/${job.id}`, { cache: "no-store" });
      if (!response.ok) return;
      const next = (await response.json()) as JobView;
      setJob(next);
    }, 800);
    return () => window.clearInterval(timer);
  }, [job?.id, job?.status]);

  // The progress bar glides toward each new value on its own clock, and stops asking for frames once it arrives,
  // so an idle page does no style work at all.
  const meterShown = useRef(0);
  const meterFrame = useRef(0);
  useEffect(() => {
    const target = job?.progress ?? 0;
    const paint = (value: number) => meterRef.current?.style.setProperty("--p", value.toFixed(4));
    if (!motionOK() || target < meterShown.current - 0.2) {
      meterShown.current = target;
      paint(target);
      return;
    }
    let last = 0;
    const tick = (now: number) => {
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60;
      last = now;
      const goal = progressRef.current;
      meterShown.current += (goal - meterShown.current) * (1 - Math.exp(-dt / 0.38));
      if (Math.abs(goal - meterShown.current) < 0.0015) meterShown.current = goal;
      paint(meterShown.current);
      meterFrame.current = meterShown.current === goal ? 0 : window.requestAnimationFrame(tick);
    };
    if (!meterFrame.current) meterFrame.current = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(meterFrame.current);
      meterFrame.current = 0;
    };
  }, [job?.progress]);

  useEffect(() => {
    const audio = audioRef.current;
    const canvas = canvasRef.current;
    if (!audio || !audioSrc) return;
    const peaks = peaksRef.current;
    clockSecond.current = -1;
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
      const progress = durationRef.current ? Math.min(1, time / durationRef.current) : 0;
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
    const remember = (time: number) => {
      const id = episodeIdRef.current;
      if (!id || time < 1) return;
      window.localStorage.setItem(`lubian-time:${id}`, time.toFixed(1));
    };
    const restore = () => {
      const id = episodeIdRef.current;
      const saved = Number(id ? window.localStorage.getItem(`lubian-time:${id}`) : 0);
      if (saved > 2 && Number.isFinite(audio.duration) && saved < audio.duration - 2) audio.currentTime = saved;
    };
    const publish = () => {
      const time = audio.currentTime || 0;
      if (Math.floor(time) !== Math.floor(timeRef.current)) remember(time);
      timeRef.current = time;
      draw(time);
      const next = turnAt(turnsRef.current, time);
      setTurnIndex((currentIndex) => (currentIndex === next ? currentIndex : next));
      // The running clock is written straight into the DOM once a second; re-rendering the whole studio five times a second made playback heavier than it needs to be.
      const second = Math.floor(time);
      if (second !== clockSecond.current) {
        clockSecond.current = second;
        if (clockText.current) clockText.current.textContent = fmt(time);
        waveRef.current?.setAttribute("aria-valuenow", String(Math.round(time)));
      }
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
    audio.addEventListener("seeked", publish);
    audio.addEventListener("loadedmetadata", restore);
    if (audio.readyState >= 1) restore();
    publish();
    return () => {
      window.cancelAnimationFrame(frame);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onStop);
      audio.removeEventListener("ended", onStop);
      audio.removeEventListener("seeked", publish);
      audio.removeEventListener("loadedmetadata", restore);
    };
  }, [audioSrc]);

  useEffect(() => {
    if (!job?.speakers) return;
    setSpeakers(job.speakers);
    setMinutes(job.minutes || 1);
  }, [job?.id, job?.speakers, job?.minutes]);

  useEffect(() => {
    if (!playing || turnIndex < 0 || !followRef.current) return;
    const row = document.getElementById(`turn-${turnIndex}`);
    const list = row?.parentElement;
    if (!row || !list) return;
    const top = row.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
    const bottom = top + row.offsetHeight;
    if (top >= list.scrollTop && bottom <= list.scrollTop + list.clientHeight) return;
    programmaticScroll.current = true;
    const release = () => {
      programmaticScroll.current = false;
    };
    list.addEventListener("scrollend", release, { once: true });
    list.scrollTo({ top: Math.max(0, top - 8), behavior: motionOK() ? "smooth" : "auto" });
    const timer = window.setTimeout(release, 900);
    return () => {
      window.clearTimeout(timer);
      list.removeEventListener("scrollend", release);
    };
  }, [turnIndex, playing, follow]);

  useEffect(() => {
    if (!running) return;
    const index = job?.speakingIndex ?? -1;
    if (index >= 0) setTurnIndex(index);
  }, [job?.speakingIndex, running]);

  useEffect(() => {
    document.title = shownTitle ? `${shownTitle} · 炉边` : "炉边 — 把文章谈成一集播客";
  }, [shownTitle]);

  useEffect(() => {
    const savedTheme = window.localStorage.getItem("lubian-theme") === "day" ? "day" : "night";
    setTheme(savedTheme);
    document.documentElement.dataset.theme = savedTheme;
    if (window.localStorage.getItem("lubian-room") === "1") setRoomOn(true);
    const level = Number(window.localStorage.getItem("lubian-room-level"));
    if (level > 0 && level <= 1) setRoomLevel(level);
  }, []);

  useEffect(() => {
    if (!running || !job) {
      etaSamples.current = [];
      setEta("");
      return;
    }
    const now = Date.now();
    const samples = etaSamples.current;
    const last = samples[samples.length - 1];
    if (!last || job.progress - last.progress >= 0.01 || now - last.at > 12000) {
      samples.push({ at: now, progress: job.progress });
      if (samples.length > 8) samples.shift();
    }
    const first = samples[0];
    const latest = samples[samples.length - 1];
    const span = latest.at - first.at;
    const gained = latest.progress - first.progress;
    if (samples.length < 2 || span < 5000 || gained < 0.02 || latest.progress >= 0.98) {
      setEta("");
      return;
    }
    const remain = ((1 - latest.progress) / gained) * span;
    const minutesLeft = Math.max(1, Math.round(remain / 60000));
    setEta(minutesLeft >= 90 ? "大约还要一个多小时" : `大约还要 ${minutesLeft} 分钟`);
  }, [running, job?.id, job?.progress]);

  useEffect(() => {
    const current = roomAudio.current;
    if (!roomOn) {
      if (current) current.gain.gain.setTargetAtTime(0, current.context.currentTime, 0.08);
      return;
    }
    const context = current?.context ?? new AudioContext();
    void context.resume();
    let gain = current?.gain;
    if (!gain) {
      const length = context.sampleRate * 2;
      const buffer = context.createBuffer(1, length, context.sampleRate);
      const data = buffer.getChannelData(0);
      let brown = 0;
      for (let index = 0; index < length; index += 1) {
        const white = Math.random() * 2 - 1;
        brown = (brown + 0.02 * white) / 1.02;
        data[index] = brown * 3.2;
      }
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const filter = context.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 320;
      gain = context.createGain();
      gain.gain.value = 0;
      source.connect(filter);
      filter.connect(gain);
      gain.connect(context.destination);
      source.start();
      roomAudio.current = { context, gain };
    }
    gain.gain.setTargetAtTime(Math.max(0, Math.min(1, roomLevel)) * 0.045, context.currentTime, 0.08);
  }, [roomOn, roomLevel]);

  const draftKey = job?.status === "draft" ? job.turns.map((turn) => `${turn.speaker}:${turn.text}`).join("\u0001") : "";
  useEffect(() => {
    if (job?.status === "draft") setDraftLines(job.turns.map((turn) => ({ speaker: turn.speaker, text: turn.text })));
  }, [job?.id, job?.status, draftKey]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = rate;
  }, [rate, audioSrc]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setHelpOpen(false);
        setSettingsOpen(false);
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("input, textarea, select, button, a, .script li")) return;
      if (target?.getAttribute("role") === "slider") return;
      const audio = audioRef.current;
      if (!audio || !audioSrc) return;
      if (event.key === "?" || event.key === "？") {
        event.preventDefault();
        setHelpOpen(true);
        return;
      }
      if (event.key === " " || event.key === "k" || event.key === "K") {
        event.preventDefault();
        if (audio.paused) void audio.play();
        else audio.pause();
        return;
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        skip(15);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        skip(-15);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [audioSrc, activeDuration]);

  useEffect(() => {
    if (browsing) return;
    if (job?.audioExt) setAudioSrc(`/api/jobs/${job.id}/audio`);
    else if (job && job.status !== "done") setAudioSrc("");
  }, [browsing, job]);

  useEffect(() => {
    if (!job || job.status !== "done" || !job.audioExt || savedIds.current.has(job.id) || isDismissed(job.id)) return;
    savedIds.current.add(job.id);
    const snapshot = job;
    fetch(`/api/jobs/${snapshot.id}/audio`)
      .then(async (response) => {
        if (!response.ok || isDismissed(snapshot.id)) return;
        await saveEpisode(
          {
            id: snapshot.id,
            title: snapshot.title || "炉边",
            createdAt: Date.now(),
            duration: snapshot.duration,
            minutes: snapshot.minutes,
            language: snapshot.language,
            turns: snapshot.turns,
            peaks: snapshot.peaks,
            warning: snapshot.warning,
            voiceNote: snapshot.voiceNote,
            chapters: snapshot.chapters,
          },
          await response.blob(),
        );
        setShelf(await listEpisodes());
      })
      .catch(() => setLocalError("这一集还在。刷新后如果浏览器存不下音频，就需要再生成。"));
  }, [job]);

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

  async function testConnection(kind: "script" | "voice") {
    const side = kind === "script" ? engine.script : engine.voice;
    if (!side.endpoint.trim()) {
      setProbe("先填写接口地址。什么都不填，就继续用本机的开源模型。");
      return;
    }
    setProbe(kind === "script" ? "正在试文稿接口…" : "正在试声音接口…");
    try {
      const response = await fetch("/api/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint: side.endpoint, apiKey: side.apiKey }),
      });
      const data = (await response.json().catch(() => ({}))) as { detail?: string; error?: string };
      setProbe(data.detail || data.error || "没有连上。");
    } catch {
      setProbe("没有连上。密钥还在这台浏览器里。");
    }
  }

  function persistChoices(next: Choice[]) {
    setChoices(next);
    window.localStorage.setItem(CAST_KEY, JSON.stringify(next));
  }

  function patchChoice(id: SpeakerId, partial: Partial<Choice>) {
    persistChoices(choices.map((person) => (person.id === id ? { ...person, ...partial } : person)));
  }

  function editedTurns() {
    const lines = draftLines ?? job?.turns.map((turn) => ({ speaker: turn.speaker, text: turn.text })) ?? [];
    return lines
      .map((line) => ({ speaker: line.speaker, text: line.text.trim() }))
      .filter((line) => line.text.length > 0);
  }

  function patchLine(index: number, partial: Partial<{ speaker: SpeakerId; text: string }>) {
    setDraftLines((current) => {
      const base = current ?? job?.turns.map((turn) => ({ speaker: turn.speaker, text: turn.text })) ?? [];
      return base.map((line, lineIndex) => (lineIndex === index ? { ...line, ...partial } : line));
    });
  }

  function insertLine(index: number) {
    setDraftLines((current) => {
      const base = current ?? job?.turns.map((turn) => ({ speaker: turn.speaker, text: turn.text })) ?? [];
      if (base.length >= 200) return base;
      // The new line goes to whoever is not speaking right here, which is how a reply usually lands.
      const here = base[index]?.speaker;
      const after = base[index + 1]?.speaker;
      const other = lineCast.find((person) => person.id !== here && person.id !== after) ?? lineCast.find((person) => person.id !== here) ?? lineCast[0];
      return [...base.slice(0, index + 1), { speaker: other.id, text: "" }, ...base.slice(index + 1)];
    });
    setFocusLine(index + 1);
  }

  function deleteLine(index: number) {
    setDraftLines((current) => {
      const base = current ?? job?.turns.map((turn) => ({ speaker: turn.speaker, text: turn.text })) ?? [];
      if (base.length <= 4) return base;
      return base.filter((_, lineIndex) => lineIndex !== index);
    });
  }

  function resumeFollow() {
    followRef.current = true;
    setFollow(true);
  }

  async function generate() {
    if (pending || running) return;
    setPending("generate");
    setLocalError("");
    setBrowsing(false);
    setLibrary(null);
    try {
      const response = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ article, speakers, minutes, engine, host, tone, output, cast: choices.slice(0, speakers) }),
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
    } catch {
      setLocalError("没有连上炉边。页面还在的话，再试一次。");
    } finally {
      setPending("");
    }
  }

  async function speakNow() {
    if (!job || pending || running) return;
    setPending("speak");
    setLocalError("");
    setBrowsing(false);
    try {
      const response = await fetch(`/api/jobs/${job.id}/speak`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ turns: editedTurns() }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; job?: JobView };
      if (!response.ok || !data.job) {
        setLocalError(data.error || "还不能出声。稿子还在，可以再点一次。");
        return;
      }
      setJob(data.job);
    } catch {
      setLocalError("出声的请求没有送出去。稿子还在，可以再点一次。");
    } finally {
      setPending("");
    }
  }

  async function rewrite(index: number) {
    if (!job || pending || running) return;
    setPending("rewrite");
    setLocalError("");
    try {
      const response = await fetch(`/api/jobs/${job.id}/rewrite`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ index, turns: editedTurns() }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; job?: JobView };
      if (!response.ok || !data.job) {
        setLocalError(data.error || "这一句没有重写。可以再试一次。");
        return;
      }
      setJob(data.job);
    } catch {
      setLocalError("这一句没有改成。可以再试一次。");
    } finally {
      setPending("");
    }
  }

  async function previewSeat(choice: Choice) {
    if (previewing || running) return;
    setPreviewing(choice.id);
    setLocalError("");
    const lang = /[A-Za-z]/.test(article) && !/[\u4e00-\u9fff]/.test(article) ? "en" : "zh";
    try {
      const response = await fetch("/api/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voice: choice.voice, speed: choice.speed, lang }),
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        setLocalError(data.error || "这一句没有读出来。");
        return;
      }
      const url = URL.createObjectURL(await response.blob());
      previewAudio.current?.pause();
      const audio = new Audio(url);
      previewAudio.current = audio;
      audio.onended = () => URL.revokeObjectURL(url);
      await audio.play();
    } catch {
      setLocalError("这一句没有读出来。");
    } finally {
      setPreviewing(null);
    }
  }

  async function hearLine(index: number) {
    if (!job || hearing !== null) {
      previewAudio.current?.pause();
      setHearing(null);
      return;
    }
    const line = editedTurns()[index] ?? null;
    const raw = (draftLines ?? job.turns)[index];
    if (!raw || !raw.text.trim()) return;
    setHearing(index);
    setLocalError("");
    try {
      const response = await fetch("/api/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job: job.id, speaker: raw.speaker, text: (line?.text ?? raw.text).trim() }),
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        setLocalError(data.error || "这一句没有读出来。");
        setHearing(null);
        return;
      }
      const url = URL.createObjectURL(await response.blob());
      previewAudio.current?.pause();
      const audio = new Audio(url);
      previewAudio.current = audio;
      audio.onended = audio.onpause = () => {
        URL.revokeObjectURL(url);
        setHearing((current) => (current === index ? null : current));
      };
      await audio.play();
    } catch {
      setLocalError("这一句没有读出来。");
      setHearing(null);
    }
  }

  async function forgetSaved(id: string) {
    rememberDismissed(id);
    await forgetEpisode(id).catch(() => undefined);
    if (library?.id === id) {
      setBrowsing(false);
      setLibrary(null);
      setAudioSrc((current) => {
        if (current.startsWith("blob:")) URL.revokeObjectURL(current);
        return "";
      });
      setPlaying(false);
    }
    setShelf(await listEpisodes().catch(() => []));
  }

  async function openSaved(id: string, at?: number) {
    // Opening from a search hit starts at that line: the player's own resume point is set before the audio loads.
    if (at !== undefined && at > 2) window.localStorage.setItem(`lubian-time:${id}`, Math.max(0, at - 0.4).toFixed(1));
    const rows = await listEpisodes().catch(() => [] as ShelfMeta[]);
    const meta = rows.find((item) => item.id === id);
    if (!meta) return;
    const blob = await loadAudio(id).catch(() => null);
    if (!blob) {
      setLocalError("这一集的声音没有留在浏览器里。");
      return;
    }
    const url = URL.createObjectURL(blob);
    setLibrary(meta);
    setBrowsing(true);
    setAudioSrc((current) => {
      if (current.startsWith("blob:")) URL.revokeObjectURL(current);
      return url;
    });
    setTurnIndex(-1);
    setClock(0);
    setPlaying(false);
  }

  function downloadText(filename: string, body: string, type: string) {
    const blob = new Blob([body], { type });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  }

  function episodeTitle() {
    return ((browsing && library ? library.title : job?.title) || "炉边").replace(/[\\/:*?"<>|]/g, "").slice(0, 40) || "炉边";
  }

  function downloadTranscript() {
    const turns = activeTurns;
    if (!turns.length) return;
    const title = episodeTitle();
    const body = [`# ${title}`, "", ...turns.map((turn) => `**${turn.name}** ${turn.text}`)].join("\n");
    downloadText(`${title}.md`, body, "text/markdown;charset=utf-8");
  }

  function downloadNotes() {
    if (!activeTurns.length) return;
    const title = episodeTitle();
    downloadText(
      `${title}-节目单.md`,
      toShowNotes({
        title,
        turns: activeTurns,
        ticks: chapterList,
        minutes: (browsing && library ? library.minutes : job?.minutes) || minutes,
      }),
      "text/markdown;charset=utf-8",
    );
  }

  function downloadCaptions(kind: "vtt" | "srt") {
    if (!activeTurns.length) return;
    const title = episodeTitle();
    if (kind === "vtt") downloadText(`${title}.vtt`, toVtt(activeTurns), "text/vtt;charset=utf-8");
    else downloadText(`${title}.srt`, toSrt(activeTurns), "application/x-subrip;charset=utf-8");
  }

  async function downloadCard() {
    if (!activeTurns.length) return;
    setCardBusy(true);
    try {
      const style = getComputedStyle(document.documentElement);
      const serif = `${style.getPropertyValue("--font-serif").trim() || "serif"}, "Noto Serif CJK SC", serif`;
      const sans = `${style.getPropertyValue("--font-sans").trim() || "sans-serif"}, "Noto Sans CJK SC", sans-serif`;
      const blob = await drawCard({ title: browsing && library ? library.title : job?.title || "", turns: activeTurns, peaks: activePeaks, duration: activeDuration, serif, sans });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${episodeTitle()}.png`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : "卡片没有画出来。");
    } finally {
      setCardBusy(false);
    }
  }

  function downloadAudio() {
    if (!audioSrc) return;
    const title = ((browsing && library ? library.title : job?.title) || "炉边").replace(/[\\/:*?"<>|]/g, "").slice(0, 40) || "炉边";
    const link = document.createElement("a");
    link.href = audioSrc.startsWith("/api/") ? `${audioSrc}?download=1` : audioSrc;
    link.download = `${title}.mp3`;
    link.click();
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
        setSourceTitle("");
        setLocalError(data.error || "这个页面没有取回来。正文框可以直接粘贴。");
        articleRef.current?.focus();
        return;
      }
      setArticle(data.text);
      setSourceTitle((data.title || "").trim());
      setHint(data.title ? `已取回「${data.title}」。下面是正文，改完再谈。` : "已取回正文。可以再改，也可以直接开谈。");
    } catch {
      setSourceTitle("");
      setLocalError("这个页面没有取回来。正文框可以直接粘贴。");
      articleRef.current?.focus();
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
    if (!audio || !activeDuration) return;
    const next = Math.max(0, Math.min(activeDuration - 0.01, ratio * activeDuration));
    audio.currentTime = next;
    timeRef.current = next;
    setClock(next);
    setTurnIndex(index ?? turnAt(activeTurns, next));
    resumeFollow();
  }

  function skip(seconds: number) {
    if (!activeDuration) return;
    seek(Math.min(1, Math.max(0, (timeRef.current + seconds) / activeDuration)));
  }

  function chooseTheme(next: "night" | "day") {
    window.localStorage.setItem("lubian-theme", next);
    const apply = () => {
      document.documentElement.dataset.theme = next;
      flushSync(() => setTheme(next));
    };
    const doc = document as Document & { startViewTransition?: (update: () => void) => unknown };
    if (doc.startViewTransition && motionOK()) doc.startViewTransition(apply);
    else apply();
  }

  function copyEpisodeLink() {
    const id = episodeIdRef.current;
    if (!id) {
      setCopied("先开谈，这一集才有链接。");
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.set("job", id);
    const text = url.toString();
    const done = () => setCopied("链接已复制。这台服务还在，或这台浏览器还留着这一集，才能打开。");
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(done).catch(() => setCopied(text));
      return;
    }
    setCopied(text);
  }

  const problem = count > 12000 ? `超过 12000 字了，现在是 ${count} 字。` : count > 0 && count < 40 ? "再多写一点，他们才坐得下来。" : "";
  const emptyDesk = !count && !localError && !hint && !running && !draft && !browsing;
  const voice = job?.engineVoice || voiceLabel(job?.language || "zh", engine.voice.provider);
  const scriptLabel = job?.engineScript || SCRIPT_LABEL;
  const honest = job?.voiceNote || VOICE_HONEST;

  const shelfNeedle = shelfQuery.trim().toLowerCase();
  const shelfMatches = shelf
    .map((item) => {
      if (!shelfNeedle) return { item, hit: null };
      const turn = item.turns.find((row) => row.text.toLowerCase().includes(shelfNeedle));
      if (!turn) return (item.title || "").toLowerCase().includes(shelfNeedle) ? { item, hit: null } : null;
      const at = turn.text.toLowerCase().indexOf(shelfNeedle);
      const from = Math.max(0, at - 12);
      return {
        item,
        hit: {
          name: turn.name,
          start: turn.start,
          before: (from > 0 ? "…" : "") + turn.text.slice(from, at),
          match: turn.text.slice(at, at + shelfNeedle.length),
          after: turn.text.slice(at + shelfNeedle.length, at + shelfNeedle.length + 16) + (at + shelfNeedle.length + 16 < turn.text.length ? "…" : ""),
        },
      };
    })
    .filter((row): row is NonNullable<typeof row> => Boolean(row));

  return (
    <>
      <div className="grain" aria-hidden="true" />
      <div className="lamp" aria-hidden="true" />
      <div className="wrap">
        <header className="mast">
          <div>
            <p className="kicker"><i className="ember-dot" aria-hidden="true" />一篇文章 · 两人到六人</p>
            <h1>炉边</h1>
          </div>
          <p className="lede">他们不念稿。会接话，会追问，也会不同意。你听到的是围着这篇文章坐下来的一场对谈。</p>
          <div className="mast-tools">
            <button type="button" className="texty" onClick={() => chooseTheme(theme === "day" ? "night" : "day")}>
              <span className="when-night">白天</span>
              <span className="when-day">夜里</span>
            </button>
            <button type="button" className="texty" onClick={() => setHelpOpen(true)}>
              快捷键
            </button>
            <button type="button" className="texty settings-open" onClick={() => setSettingsOpen(true)}>
              模型
            </button>
          </div>
        </header>
        <main className={running || draft || job?.status === "done" || browsing ? "stage has-episode" : "stage"}>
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
            <p className={localError ? "hint bad" : "hint"} role={localError ? "alert" : "status"} aria-live={localError ? "assertive" : "polite"}>
              <span className="swap" key={localError || hint || (emptyDesk ? "empty" : "none")}>
                {localError || hint || (emptyDesk ? <>先贴一篇文章，或取一个链接。<br />四十个字以上才能开谈。</> : "")}
              </span>
            </p>
            {emptyDesk ? (
              <ul className="primers" aria-label="没有文章时，可以先试一篇">
                {SAMPLES.map((sample, index) => {
                  const english = !/[\u4e00-\u9fff]/.test(sample.text.slice(0, 200));
                  const size = english ? `${sample.text.split(/\s+/).filter(Boolean).length} 词` : `${sample.text.replace(/\s/g, "").length} 字`;
                  return (
                    <li key={sample.id} style={{ ["--i" as string]: index }}>
                      <button type="button" className="primer" onClick={() => { setArticle(sample.text); setSourceTitle(""); setLocalError(""); }} disabled={running}>
                        <span className="primer-title">{sample.label}</span>
                        <span className="primer-line">{sample.text.replace(/\s+/g, english ? " " : "").slice(0, english ? 64 : 34)}…</span>
                        <span className="primer-meta">{english ? "英文" : "中文"} · {size}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : null}
            {sourceTitle ? (
              <div className="fetched">
                <p className="choice-label">取回的标题</p>
                <p className="fetched-title">{sourceTitle}</p>
                <p className="field-note">正文预览：{article.replace(/\s+/g, " ").trim().slice(0, 160)}{article.length > 160 ? "…" : ""} 可以在下面改，再开谈。</p>
              </div>
            ) : null}
            <textarea
              ref={articleRef}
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
            <div className="seats lengths" role="radiogroup" aria-label="目标时长">
              {PLANS.map((plan) => (
                <button
                  key={plan.minutes}
                  type="button"
                  role="radio"
                  aria-checked={minutes === plan.minutes}
                  className={minutes === plan.minutes ? "seat on" : "seat"}
                  onClick={() => {
                    setMinutes(plan.minutes);
                    setMinuteDraft(null);
                  }}
                  disabled={running}
                >
                  <strong>{plan.label}</strong>
                </button>
              ))}
            </div>
            <label className="custom-minutes">
              自定义
              <input
                type="number"
                min={1}
                max={45}
                inputMode="numeric"
                value={minuteDraft ?? String(minutes)}
                disabled={running}
                aria-label="自定义分钟"
                onChange={(event) => {
                  const raw = event.target.value;
                  if (raw !== "" && !/^\d{1,2}$/.test(raw)) return;
                  setMinuteDraft(raw);
                  const next = Math.round(Number(raw));
                  if (next >= 1 && next <= 45) setMinutes(next);
                }}
                onBlur={() => {
                  const next = Math.round(Number(minuteDraft ?? minutes));
                  setMinutes((Number.isFinite(next) ? Math.min(45, Math.max(1, next)) : 1) as Minutes);
                  setMinuteDraft(null);
                }}
              />
              分钟
            </label>
            <p className="choice-label">怎么谈</p>
            <div className="seats tones" role="radiogroup" aria-label="对谈语气">
              {TONES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={tone === item.id}
                  className={tone === item.id ? "seat on" : "seat"}
                  onClick={() => setTone(item.id)}
                  disabled={running}
                >
                  <strong>{item.label}</strong>
                </button>
              ))}
            </div>
            <p className="choice-label">用哪种语言说</p>
            <div className="seats langs" role="radiogroup" aria-label="对谈语言">
              {OUTPUTS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={output === item.id}
                  className={output === item.id ? "seat on" : "seat"}
                  onClick={() => setOutput(item.id)}
                  disabled={running}
                >
                  <strong>{item.label}</strong>
                </button>
              ))}
            </div>
            {minutes >= 12 ? (
              <p className="field-note">
                {minutes} 分钟会先列提纲，再一段一段写。某一段失败会重试一次。计划写完仍然偏短，还会再补几段，直到接近目标。写完可以改稿，再合成声音。不到目标九成会在这一页说明，不会用静音凑时长。
              </p>
            ) : null}
            <div className="people-head">
              <p className="choice-label">这一桌的人</p>
              <button type="button" className="texty" onClick={() => setPeopleOpen((open) => !open)} disabled={running}>
                {peopleOpen ? "收起" : "改名字和声音"}
              </button>
            </div>
            {peopleOpen ? (
              <div className="people">
                <div className="seats" role="radiogroup" aria-label="一组预设的人">
                  {CAST_PRESETS.map((preset) => (
                    <button key={preset.id} type="button" className="seat" disabled={running} onClick={() => persistChoices(preset.people)}>
                      <strong>{preset.label}</strong>
                    </button>
                  ))}
                </div>
                <label className="host-toggle">
                  <input
                    type="checkbox"
                    checked={host}
                    disabled={running}
                    onChange={(event) => {
                      setHost(event.target.checked);
                      window.localStorage.setItem(HOST_KEY, event.target.checked ? "1" : "0");
                    }}
                  />
                  第一位负责开场，收束时把谈过的一点说回来
                </label>
                <p className="field-note">听一句只用 Kokoro，说固定的一句，不写稿。正在生成时不能试听。</p>
                {cast.map((person) => {
                  const choice = choices.find((item) => item.id === person.id) ?? defaultChoices().find((item) => item.id === person.id)!;
                  return (
                    <div key={person.id} className="person">
                      <label>
                        名字
                        <input value={choice.name} maxLength={12} disabled={running} onChange={(event) => patchChoice(person.id, { name: event.target.value })} />
                      </label>
                      <label>
                        在这场里做什么
                        <input value={choice.role} maxLength={24} disabled={running} onChange={(event) => patchChoice(person.id, { role: event.target.value })} />
                      </label>
                      <label>
                        说话的样子
                        <textarea rows={2} value={choice.habit} maxLength={90} disabled={running} onChange={(event) => patchChoice(person.id, { habit: event.target.value })} />
                      </label>
                      <label>
                        语速
                        <select value={String(choice.speed)} disabled={running} onChange={(event) => patchChoice(person.id, { speed: Number(event.target.value) })}>
                          <option value="0.9">慢一点</option>
                          <option value="1">原来的速度</option>
                          <option value="1.08">快一点</option>
                        </select>
                      </label>
                      <label>
                        音色
                        <select value={choice.voice} disabled={running} onChange={(event) => patchChoice(person.id, { voice: event.target.value })}>
                          {VOICE_PRESETS.map((preset) => (
                            <option key={preset.id} value={preset.id}>
                              {preset.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button type="button" className="texty" disabled={running || previewing !== null} onClick={() => void previewSeat(choice)}>
                        {previewing === choice.id ? "在读这一句…" : `听${choice.name || person.name}一句`}
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : null}
            <div className="sheet-foot">
              <div className="quiet">
                {emptyDesk ? null : SAMPLES.map((sample) => (
                  <button key={sample.id} type="button" onClick={() => { setArticle(sample.text); setSourceTitle(""); }} disabled={running}>
                    {sample.label}
                  </button>
                ))}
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
              <button type="button" className={running || pending ? "seal busy" : "seal"} onClick={() => (draft ? void speakNow() : void generate())} disabled={running || Boolean(pending) || (!draft && (count < 40 || count > 12000))}>
                {running || pending === "generate" || pending === "speak" ? "在谈" : draft ? "出声" : job?.status === "done" && !browsing ? "再谈" : "开谈"}
              </button>
            </div>
          </section>
          <section className="booth">
            <div className="opening" aria-hidden="true">
              <div className="opening-seals"><i /><i /><i /></div>
              <i className="opening-line" />
              <i className="opening-line short" />
              <i className="opening-line" />
              <i className="opening-line mid" />
            </div>
            <div className="booth-head">
              <p className="eyebrow">{shownTitle || "这一桌"}</p>
              <p className="count">
                {activeDuration
                  ? fmt(activeDuration)
                  : draft
                    ? `稿子 · ${listTurns.length} 句`
                    : running
                      ? `${job?.stage || "在谈"} · 目标 ${job?.minutes || minutes} 分钟`
                      : "尚未出声"}
              </p>
            </div>
            {job && !browsing ? (
              <p className="episode-meta" key={job.id}>
                <span>{TONES.find((item) => item.id === job.tone)?.label || "闲聊"}</span>
                <span>{job.speakers} 人</span>
                <span>{job.language === "en" ? "英文" : "中文"}</span>
                <span>目标 {job.minutes} 分钟</span>
              </p>
            ) : null}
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
            {running || draft || job?.status === "done" || job?.status === "error" || (browsing && library?.warning) ? (
              <>
                <div className={running ? "meter working" : "meter"} aria-hidden="true">
                  <span
                    ref={(element) => {
                      meterRef.current = element;
                      element?.style.setProperty("--p", meterShown.current.toFixed(4));
                    }}
                  />
                </div>
                <ol className="stages">
                  {STAGES.map((stage, index) => (
                    <li key={stage} className={index < stageAt ? "done" : index === stageAt ? "now" : ""}>
                      {stage}
                    </li>
                  ))}
                </ol>
                <p className={running ? "detail holding" : "detail"} role="status">
                  {/* A new stage fades in; the running word count inside a stage just updates in place. */}
                  <span className="swap" key={`${job?.status}-${job?.stage}`}>
                    {job?.detail}
                    {eta ? ` ${eta}。这是按刚才的进度估的，后半段会变。` : ""}
                  </span>
                </p>
                {job?.note ? <p className="note">{job.note}</p> : null}
                {shownWarning ? (
                  <p className="warning" role="status">
                    <span className="swap" key={shownWarning}>{shownWarning}</span>
                  </p>
                ) : null}
                {draft ? (
                  <p className={draftShort || draftLong ? "warning" : "note"}>
                    按字数大约 {fmt(draftEstimate)}，目标 {job?.minutes} 分钟。出声后会改成真实时长。
                    {draftShort ? " 现在还偏短。可以重写整场。炉边不会用静音把时长补满。" : ""}
                    {draftLong ? " 现在偏长。可以删掉几句，或者重写整场。" : ""}
                  </p>
                ) : null}
                {job?.error ? <p className="error-line" role="alert">{job.error}</p> : null}
              </>
            ) : null}
            {audioSrc && activeDuration ? (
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
                    ref={waveRef}
                    className="wave"
                    role="slider"
                    tabIndex={0}
                    aria-label="播放进度"
                    aria-valuemin={0}
                    aria-valuemax={Math.round(activeDuration)}
                    aria-valuenow={Math.round(clock)}
                    onClick={(event) => {
                      const rect = event.currentTarget.getBoundingClientRect();
                      seek((event.clientX - rect.left) / rect.width);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "ArrowRight" || event.key === "ArrowLeft" || event.key === "Home" || event.key === "End" || event.key === " " || event.key === "Enter") {
                        event.preventDefault();
                      }
                      if (event.key === "ArrowRight") skip(15);
                      if (event.key === "ArrowLeft") skip(-15);
                      if (event.key === "Home") seek(0);
                      if (event.key === "End") seek(1);
                      if (event.key === " " || event.key === "Enter") {
                        const audio = audioRef.current;
                        if (!audio) return;
                        if (audio.paused) void audio.play();
                        else audio.pause();
                      }
                    }}
                  >
                    <canvas ref={canvasRef} aria-hidden="true" />
                    {chapterList.map((chapter) => (
                      <span
                        key={`${chapter.turn}-${chapter.start}`}
                        className="tick"
                        style={{
                          left: `${activeDuration ? (chapter.start / activeDuration) * 100 : 0}%`,
                          background: activeTurns[chapter.turn]?.tint || "var(--amber)",
                        }}
                      />
                    ))}
                  </div>
                  <div className="times">
                    <span ref={clockText}>{fmt(clock)}</span>
                    <span>{fmt(activeDuration)}</span>
                  </div>
                  <div className="transport">
                    <button type="button" aria-label="后退 15 秒" onClick={() => skip(-15)}>
                      −15 秒
                    </button>
                    <button type="button" aria-label="前进 15 秒" onClick={() => skip(15)}>
                      +15 秒
                    </button>
                    <div className="rates" role="group" aria-label="播放速度">
                      {RATES.map((value) => (
                        <button key={value} type="button" className={rate === value ? "on" : ""} aria-pressed={rate === value} onClick={() => setRate(value)}>
                          {value === 1 ? "原速" : `${value}×`}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
                <audio ref={audioRef} src={audioSrc} preload="auto" />
              </div>
            ) : null}
            {job || library ? (
              <div className="listen-tools">
                <button type="button" className="texty" onClick={copyEpisodeLink}>
                  复制链接
                </button>
                <label className="room">
                  <input
                    type="checkbox"
                    checked={roomOn}
                    onChange={(event) => {
                      const next = event.target.checked;
                      setRoomOn(next);
                      window.localStorage.setItem("lubian-room", next ? "1" : "0");
                    }}
                  />
                  炉火
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={roomLevel}
                    aria-label="炉火音量"
                    disabled={!roomOn}
                    onChange={(event) => {
                      const next = Number(event.target.value);
                      setRoomLevel(next);
                      window.localStorage.setItem("lubian-room-level", String(next));
                    }}
                  />
                </label>
                {copied ? <p className="note">{copied}</p> : null}
              </div>
            ) : null}
            {chapterList.length > 1 ? (
              <ol className="chapters">
                {chapterList.map((chapter) => (
                  <li key={`${chapter.turn}-${chapter.label}`}>
                    <button type="button" onClick={() => seek(activeDuration ? chapter.start / activeDuration : 0)}>
                      <span>{fmt(chapter.start)}</span>
                      {chapter.label}
                    </button>
                  </li>
                ))}
              </ol>
            ) : null}
            {current ? (
              <p className="now-speaking" style={{ color: current.tint }} aria-live="polite">
                <span key={current.speaker}>{current.name} 在说</span>
              </p>
            ) : null}
            {!follow && audioSrc ? (
              <button type="button" className="texty follow" onClick={resumeFollow}>
                跟上文稿
              </button>
            ) : null}
            {listTurns.length ? (
              <ol
                className={draft ? "script editing" : running ? "script growing" : "script"}
                lang={(browsing && library ? library.language : job?.language) === "en" ? "en" : "zh-CN"}
                onScroll={() => {
                  if (programmaticScroll.current || draft) return;
                  if (!followRef.current) return;
                  followRef.current = false;
                  setFollow(false);
                }}
              >
                {listTurns.map((turn, index) => (
                  <li
                    id={`turn-${index}`}
                    key={draft ? `line-${index}` : `${turn.speaker}-${index}-${turn.text.slice(0, 12)}`}
                    className={index === turnIndex ? "active" : ""}
                    style={{ animationDelay: `${Math.min(index, 12) * 30}ms` }}
                    tabIndex={turn.end > turn.start ? 0 : undefined}
                    role={turn.end > turn.start ? "button" : undefined}
                    aria-label={turn.end > turn.start ? `${turn.name}，跳到这句` : undefined}
                    onClick={() => {
                      if (turn.end > turn.start) seek((turn.start + 0.05) / (activeDuration || 1), index);
                    }}
                    onKeyDown={(event) => {
                      if (event.target !== event.currentTarget) return;
                      if (turn.end <= turn.start) return;
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        seek((turn.start + 0.05) / (activeDuration || 1), index);
                      }
                    }}
                  >
                    <span className="bar" style={{ background: turn.ink }} />
                    <b style={{ color: turn.tint }}>{turn.name}</b>
                    {draft ? (
                      <div className="line-edit">
                        <textarea
                          rows={2}
                          aria-label={`${turn.name}的这句`}
                          data-line={index}
                          placeholder={turn.text ? undefined : "新的一句，空着就不会读"}
                          value={turn.text}
                          onClick={(event) => event.stopPropagation()}
                          onChange={(event) => patchLine(index, { text: event.target.value.slice(0, 180) })}
                        />
                        <div className="line-tools">
                          <select
                            value={turn.speaker}
                            aria-label="这句话谁说"
                            onClick={(event) => event.stopPropagation()}
                            onChange={(event) => patchLine(index, { speaker: event.target.value as SpeakerId })}
                          >
                            {lineCast.map((person) => (
                              <option key={person.id} value={person.id}>
                                {person.name}
                              </option>
                            ))}
                          </select>
                          <button type="button" className="texty" disabled={running || Boolean(pending)} onClick={(event) => { event.stopPropagation(); void rewrite(index); }}>
                            重写这句
                          </button>
                          {job?.canHear ? (
                            <button
                              type="button"
                              className={hearing === index ? "texty hear on" : "texty hear"}
                              disabled={running || Boolean(pending) || !turn.text.trim() || (hearing !== null && hearing !== index)}
                              aria-pressed={hearing === index}
                              onClick={(event) => { event.stopPropagation(); void hearLine(index); }}
                            >
                              {hearing === index ? "停" : "试听"}
                            </button>
                          ) : null}
                          <button type="button" className="texty" disabled={listTurns.length <= 4} onClick={(event) => { event.stopPropagation(); deleteLine(index); }}>
                            删掉
                          </button>
                          <button type="button" className="texty" aria-label={`在${turn.name}这句后面加一句`} disabled={listTurns.length >= 200} onClick={(event) => { event.stopPropagation(); insertLine(index); }}>
                            加一句
                          </button>
                        </div>
                      </div>
                    ) : (
                      <p>
                        {turn.text}
                        {turn.barge ? <em>插话</em> : null}
                      </p>
                    )}
                  </li>
                ))}
              </ol>
            ) : (
              <div className={running ? "idle growing" : "idle"}>
                <p className="idle-kicker">{running ? "还在写" : "空着的位子"}</p>
                <p>{running ? "稿子还在写。写好了，他们才开口。" : "还没有人开口。把文章放在左边，他们就围着它坐下。"}</p>
                {running ? null : (
                  <ol className="howto">
                    <li style={{ ["--i" as string]: 0 }}><b>一</b><span>放一篇文章：贴进来、取一个链接，或者先试左边的一篇。</span></li>
                    <li style={{ ["--i" as string]: 1 }}><b>二</b><span>定几个人、谈多久、怎么谈。名字、脾气和声音都能改。</span></li>
                    <li style={{ ["--i" as string]: 2 }}><b>三</b><span>先看稿，改顺了，再让他们开口。都在这台电脑上跑，不收费。</span></li>
                  </ol>
                )}
              </div>
            )}
            {draft ? (
              <div className="actions">
                <button type="button" className="download" onClick={() => void speakNow()} disabled={running || Boolean(pending)}>
                  让他们开口
                </button>
                <button type="button" className="texty" onClick={() => void generate()} disabled={running || Boolean(pending) || count < 40}>
                  重写整场
                </button>
                <button type="button" className="texty" onClick={downloadTranscript}>
                  下载文稿
                </button>
                <button type="button" className="texty" onClick={downloadNotes}>
                  节目单
                </button>
                <button type="button" className="texty" onClick={() => downloadCaptions("vtt")}>
                  字幕
                </button>
              </div>
            ) : (
              <div className="actions">
                {audioSrc ? (
                  <button type="button" className="download" onClick={downloadAudio}>
                    下载这集
                  </button>
                ) : null}
                {activeTurns.length ? (
                  <>
                  <button type="button" className="texty" onClick={downloadTranscript}>
                    下载文稿
                  </button>
                  <button type="button" className="texty" onClick={downloadNotes}>
                    节目单
                  </button>
                  <button type="button" className="texty" onClick={() => downloadCaptions("vtt")}>
                    字幕
                  </button>
                  <button type="button" className="texty" onClick={() => downloadCaptions("srt")}>
                    SRT
                  </button>
                  {audioSrc ? (
                    <button type="button" className="texty" onClick={() => void downloadCard()} disabled={cardBusy} aria-busy={cardBusy}>
                      {cardBusy ? "正在画…" : "分享卡片"}
                    </button>
                  ) : null}
                  </>
                ) : null}
              </div>
            )}
            {shelf.length ? (
              <div className="shelf">
                <p className="choice-label">最近听过</p>
                {shelf.length >= 3 ? (
                  <label className="shelf-search">
                    <span className="sr-only">在听过的几集里找</span>
                    <input
                      type="search"
                      value={shelfQuery}
                      placeholder="找一句话，或一集的名字"
                      onChange={(event) => setShelfQuery(event.target.value)}
                    />
                  </label>
                ) : null}
                {shelfNeedle ? (
                  <p className="sr-only" role="status">
                    找到 {shelfMatches.length} 集
                  </p>
                ) : null}
                <div className="tickets">
                  {shelfMatches.map(({ item, hit }) => (
                    <div key={item.id} className={browsing && library?.id === item.id ? "ticket on" : "ticket"}>
                      <button type="button" onClick={() => void openSaved(item.id, hit?.start)}>
                        <Wavelet peaks={item.peaks} />
                        <strong>{item.title || "未名"}</strong>
                        <small>
                          {fmt(item.duration)} · {item.minutes} 分钟的目标{item.language === "en" ? " · 英文" : ""}
                        </small>
                        {hit ? (
                          <small className="hit">
                            {hit.name}：{hit.before}
                            <mark>{hit.match}</mark>
                            {hit.after}
                          </small>
                        ) : null}
                      </button>
                      <button type="button" className="texty" aria-label={`把「${item.title || "未名"}」移出`} onClick={() => void forgetSaved(item.id)}>
                        移出
                      </button>
                    </div>
                  ))}
                </div>
                {shelfQuery.trim() && !shelfMatches.length ? <p className="field-note">没有哪一集说过「{shelfQuery.trim()}」。</p> : null}
                <p className="field-note">最近的 {SHELF_LIMIT} 集存在这台浏览器里，刷新还在。炉边不把它们放到服务器上。</p>
              </div>
            ) : null}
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
      {helpOpen ? (
        <div className="settings-scrim" onClick={() => setHelpOpen(false)}>
          <div className="settings help" role="dialog" aria-modal="true" aria-label="快捷键" onClick={(event) => event.stopPropagation()}>
            <div className="settings-head">
              <h2>快捷键</h2>
              <button type="button" className="texty" onClick={() => setHelpOpen(false)}>
                关上
              </button>
            </div>
            <ul className="keys">
              <li><kbd>空格</kbd><kbd>K</kbd> 播放或暂停</li>
              <li><kbd>←</kbd><kbd>→</kbd> 后退或前进 15 秒</li>
              <li><kbd>Home</kbd><kbd>End</kbd> 进度条的开头和结尾</li>
              <li>焦点在某一句上时，<kbd>回车</kbd>跳到那一句</li>
              <li><kbd>?</kbd> 打开这个说明，<kbd>Esc</kbd> 关上</li>
            </ul>
            <p className="field-note">焦点在输入框里时，这些键仍用来打字。播放位置会记在这台浏览器里，下次打开同一集接着听。</p>
          </div>
        </div>
      ) : null}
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
              onClick={() => {
                window.localStorage.removeItem(STORAGE_KEY);
                setEngine(emptyEngine());
                setProbe("");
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
