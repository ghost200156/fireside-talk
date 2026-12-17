"use client";

import { useMemo } from "react";
import { SHELF_LIMIT, type ShelfMeta } from "@/lib/shelf";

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

type Props = {
  shelf: ShelfMeta[];
  query: string;
  currentId: string;
  onQuery: (value: string) => void;
  onOpen: (id: string, start?: number) => void;
  onForget: (id: string) => void;
};

/** "最近听过": saved episodes and search across their lines. Below the fold, loaded only once there is something saved. */
export default function Shelf({ shelf, query, currentId, onQuery, onOpen, onForget }: Props) {
  const shelfQuery = query;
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
  const browsing = Boolean(currentId);
  const library = currentId ? { id: currentId } : null;
  return (
        <div className="shelf">
          <p className="choice-label">最近听过</p>
          {shelf.length >= 3 ? (
            <label className="shelf-search">
              <span className="sr-only">在听过的几集里找</span>
              <input
                type="search"
                value={shelfQuery}
                placeholder="找一句话，或一集的名字"
                onChange={(event) => onQuery(event.target.value)}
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
                <button type="button" onClick={() => onOpen(item.id, hit?.start)}>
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
                <button type="button" className="texty" aria-label={`把「${item.title || "未名"}」移出`} onClick={() => onForget(item.id)}>
                  移出
                </button>
              </div>
            ))}
          </div>
          {shelfQuery.trim() && !shelfMatches.length ? <p className="field-note">没有哪一集说过「{shelfQuery.trim()}」。</p> : null}
          <p className="field-note">最近的 {SHELF_LIMIT} 集存在这台浏览器里，刷新还在。炉边不把它们放到服务器上。</p>
        </div>
  );
}
