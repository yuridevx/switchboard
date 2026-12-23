// Файлы разговора: в записи — имя, хэш и размер, содержимое лежит в хранилище флота. Страница кладёт и берёт его по подписанным ссылкам, мимо машины.
import { type FileIn, type FileNote, filesGet, filesPut } from "@sb/protocol";
import { useEffect, useEffectEvent, useState } from "react";
import { api, sayError } from "./api.ts";

const IMAGES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", svg: "image/svg+xml" };
const TEXTS = ["txt", "log", "json", "csv", "yaml", "yml", "xml", "toml", "ini", "diff", "patch"];
const extOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
/** Чем показать файл — по его имени; показа нет — файл только скачивается. */
export function viewOf(name: string): "image" | "html" | "scheme" | "prose" | "text" | undefined {
  const e = extOf(name);
  if (IMAGES[e]) return "image";
  if (e === "html" || e === "htm") return "html";
  if (e === "mmd" || e === "mermaid") return "scheme";
  if (e === "md" || e === "markdown") return "prose";
  return TEXTS.includes(e) ? "text" : undefined;
}
export const sizeWord = (n: number) => (n < 1000 ? `${n} Б` : n < 1e6 ? `${Math.round(n / 1000)} КБ` : `${(n / 1e6).toFixed(1).replace(".", ",")} МБ`);

/** Подписанная ссылка живёт час — это и предел обмена по ней. */
const LINK_MS = 3_600_000;
async function store(url: string, o: RequestInit = {}): Promise<Response> {
  const r = await fetch(url, { ...o, signal: AbortSignal.timeout(LINK_MS) });
  if (!r.ok) throw new Error(`Хранилище ответило ${r.status}`);
  return r;
}
/** Содержимое под хэшем не меняется: берётся один раз на страницу; не взялось — следующий читатель спросит снова. */
const blobs = new Map<string, Promise<Blob>>();
export function blobOf(hash: string): Promise<Blob> {
  const was = blobs.get(hash);
  if (was) return was;
  const got = api.call(filesGet, { hash }).then(({ url }) => store(url)).then((r) => r.blob());
  blobs.set(hash, got);
  got.catch(() => blobs.delete(hash));
  return got;
}

/** Файл человека — в хранилище. Содержимое, которое там уже лежит, второй раз не едет. */
export async function upload(file: File): Promise<FileIn> {
  const sum = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  const hash = [...new Uint8Array(sum)].map((x) => x.toString(16).padStart(2, "0")).join(""), size = file.size;
  const link = (await api.call(filesPut, { files: [{ hash, size }] })).upload[hash];
  if (link) await store(link, { method: "PUT", body: file });
  blobs.set(hash, Promise.resolve(file));
  return { name: file.name, hash, size };
}

export async function download({ name, hash }: FileNote): Promise<void> {
  const { url } = await api.call(filesGet, { hash: hash!, name });
  Object.assign(document.createElement("a"), { href: url, download: name, rel: "noopener" }).click();
}

type Got<T> = { data?: T; error?: string };
function useGot<T>(key: unknown, read: () => Promise<T>): Got<T> {
  const [got, put] = useState<Got<T>>({}), ask = useEffectEvent(read);
  useEffect(() => {
    let on = true;
    put({});
    ask().then((data) => on && put({ data }), (e) => on && put({ error: sayError(e) }));
    return () => void (on = false);
  }, [key]);
  return got;
}
export const useText = (hash: string) => useGot(hash, async () => (await blobOf(hash)).text());

/** Адрес картинки на время показа. Тип — по имени: SVG без типа браузер картинкой не покажет. */
export function usePicture(name: string, from: string | Blob): Got<string> {
  const { data, error } = useGot(from, async () => (typeof from === "string" ? blobOf(from) : from));
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!data) return;
    const made = URL.createObjectURL(new Blob([data], { type: IMAGES[extOf(name)] }));
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [data, name]);
  return { data: url, error };
}
