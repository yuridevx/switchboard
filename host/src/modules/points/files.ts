// Файлы точки: блоки по ссылкам хранилища.
// Сам обмен с хранилищем — у модуля файлов: шаг «ссылка → содержимое → сверка хэша» один.
import { gunzipSync } from "node:zlib";
import { Refusal } from "@sb/protocol";
import { sha256, storeGet } from "../files/contract.ts";

export type PointFileLinks = { path: string; blocks: Array<{ hash: string; url: string }> };

/** Блоки точки по ссылкам: каждый сверен по SHA-256; файлы на диске трогаются, только когда все на руках. */
export async function download(files: PointFileLinks[]): Promise<Map<string, Buffer>> {
  const out = new Map<string, Buffer>();
  for (const f of files) {
    const parts: Buffer[] = [];
    for (const b of f.blocks) {
      // блок лежит в хранилище сжатым; имя — хэш несжатого содержимого
      let buf: Buffer;
      try {
        buf = gunzipSync(await storeGet(b.url));
      } catch (e) {
        if (e instanceof Refusal) throw e;
        throw new Refusal("bad_point", `${f.path}: блок ${b.hash.slice(0, 12)} не распаковался`);
      }
      if (sha256(buf) !== b.hash) throw new Refusal("bad_point", `${f.path}: блок ${b.hash.slice(0, 12)} пришёл не тот`);
      parts.push(buf);
    }
    out.set(f.path, Buffer.concat(parts));
  }
  return out;
}
