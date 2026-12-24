// Файлы флота: содержимое лежит в хранилище по хэшу SHA-256. Страница грузит и читает его по подписанным ссылкам, мимо машины и Worker'а.
import { CallError, filesGet, filesPut, sha256hex } from "@sb/protocol";
import { useQuery } from "@tanstack/react-query";
import { api, putBytes } from "../api.ts";

/** SVG — картинкой из данных: как картинка он не исполняет скриптов и не ходит в сеть. Адрес — data:, у чужого содержимого адреса приложения не бывает. */
export const svgUrl = (code: string) => "data:image/svg+xml;charset=utf-8," + encodeURIComponent(code);

/** Файл в разговоре: имя, хэш содержимого и размер. Самих байтов в разговоре нет. */
export type FileRef = { name: string; hash: string; size: number };

/** Файл человека — в хранилище: хэш считает браузер; содержимое, которое там уже лежит, не грузится второй раз. */
export async function upload(file: File, stop?: AbortSignal): Promise<FileRef> {
  const hash = await sha256hex(await file.arrayBuffer());
  const { upload: links } = await api.call(filesPut, { files: [{ hash, size: file.size }] });
  if (links[hash]) await putBytes(links[hash], file, stop);
  return { name: file.name, hash, size: file.size };
}

/** Содержимое по хэшу. Оно не меняется, поэтому берётся один раз на страницу. */
export function useBytes(hash: string | null) {
  return useQuery({
    queryKey: ["files.bytes", hash], enabled: !!hash, staleTime: Infinity,
    // запись о файле приходит в ленту раньше, чем машина отдала его в хранилище: она шлёт их пачкой раз в несколько секунд
    retry: (n, e) => n < 5 && e instanceof CallError && e.word === "no_file", retryDelay: 3000,
    queryFn: async () => {
      const { url } = await api.call(filesGet, { hash: hash! });
      const res = await fetch(url);
      if (!res.ok) throw new Error(`хранилище ответило ${res.status}`);
      return res.arrayBuffer();
    },
  });
}

/** Скачать в браузере: ссылка несёт имя файла. */
export async function download(f: FileRef): Promise<void> {
  const { url } = await api.call(filesGet, { hash: f.hash, name: f.name });
  const a = document.createElement("a");
  a.href = url;
  a.download = f.name;
  a.rel = "noopener";
  document.body.append(a);
  a.click();
  a.remove();
}
