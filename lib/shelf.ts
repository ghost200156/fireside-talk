import type { ChapterMark, Lang, Minutes, ViewTurn } from "./types";

export type ShelfMeta = {
  id: string;
  title: string;
  createdAt: number;
  duration: number;
  minutes: Minutes;
  language: Lang;
  turns: ViewTurn[];
  chapters?: ChapterMark[];
  peaks: number[];
  warning: string;
  voiceNote: string;
};

/** How many finished episodes stay in this browser. */
export const SHELF_LIMIT = 12;

const DB_NAME = "lubian";
const STORE = "episodes";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveEpisode(meta: ShelfMeta, audio: Blob): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put({ ...meta, audio });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  const all = await listEpisodes();
  const extra = all.slice(SHELF_LIMIT);
  if (!extra.length) return;
  const cleanup = db.transaction(STORE, "readwrite");
  for (const item of extra) cleanup.objectStore(STORE).delete(item.id);
  await new Promise<void>((resolve) => {
    cleanup.oncomplete = () => resolve();
    cleanup.onerror = () => resolve();
  });
}

export async function listEpisodes(): Promise<ShelfMeta[]> {
  const db = await openDb();
  const rows = await new Promise<ShelfMeta[]>((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const request = tx.objectStore(STORE).getAll();
    request.onsuccess = () => {
      const list = (request.result as (ShelfMeta & { audio?: Blob })[]).map(({ audio: _audio, ...meta }) => meta);
      resolve(list.sort((a, b) => b.createdAt - a.createdAt));
    };
    request.onerror = () => reject(request.error);
  });
  return rows;
}

export async function forgetEpisode(id: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadAudio(id: string): Promise<Blob | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE, "readonly").objectStore(STORE).get(id);
    request.onsuccess = () => {
      const row = request.result as { audio?: Blob } | undefined;
      resolve(row?.audio ?? null);
    };
    request.onerror = () => reject(request.error);
  });
}
