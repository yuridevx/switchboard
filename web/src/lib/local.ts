// Память этого устройства: пропуск, черновики, вид, свёрнутость, выбранный фильтр. Живёт в браузере и не уходит на другие устройства.
import { useCallback, useSyncExternalStore } from "react";

/** Слово под ключом. Хранилище недоступно (частное окно, запрет) — чтение пусто, запись молчит: значение живёт до перезагрузки у того, кто его держит. */
export const kept = {
  get(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } },
  set(key: string, value: string | null): void { try { value === null ? localStorage.removeItem(key) : localStorage.setItem(key, value); } catch { /* см. выше */ } },
};

const PREFIX = "sb2.ui.";
const subs = new Set<() => void>();
const cache = new Map<string, unknown>();

function read<T>(key: string, initial: T): T {
  if (cache.has(key)) return cache.get(key) as T;
  const raw = kept.get(PREFIX + key);
  let v = initial;
  try { if (raw !== null) v = JSON.parse(raw) as T; } catch { /* негодная запись — как будто её нет */ }
  cache.set(key, v);
  return v;
}

export function setLocal<T>(key: string, value: T): void {
  cache.set(key, value);
  kept.set(PREFIX + key, JSON.stringify(value));
  for (const s of subs) s();
}

export const getLocal = read;

/** Значение устройства и запись в него. */
export function useLocal<T>(key: string, initial: T): [T, (v: T) => void] {
  const v = useSyncExternalStore((cb) => (subs.add(cb), () => void subs.delete(cb)), () => read(key, initial));
  return [v, useCallback((next: T) => setLocal(key, next), [key])];
}

/** Стереть всё, что страница хранит на устройстве: пропуск, настройки вида, копию для сервис-воркера. */
export async function wipeDevice(): Promise<void> {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith("sb2.")) localStorage.removeItem(k);
  } catch {
    /* нечего стирать */
  }
  cache.clear();
  await new Promise<void>((res) => {
    try {
      const r = indexedDB.deleteDatabase("sb2");
      r.onsuccess = r.onerror = r.onblocked = () => res();
    } catch {
      res();
    }
  });
  try {
    const reg = await navigator.serviceWorker?.getRegistration("/");
    await (await reg?.pushManager.getSubscription())?.unsubscribe();
    await reg?.unregister();
  } catch {
    /* сервис-воркера нет */
  }
}
