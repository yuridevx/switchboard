// Файлы (files).
import { request, z } from "../define.ts";
import { Hash } from "./session.ts";

/** Загрузить содержимое по хэшу: в ответе — подписанные ссылки на загрузку для тех хэшей, которых в хранилище ещё нет. Байты идут по ссылке, мимо Worker'а. */
export const filesPut = request("files.put", {
  owner: "files", target: "service",
  input: z.object({ files: z.array(z.object({ hash: Hash, size: z.number() })) }),
  output: z.object({ upload: z.record(z.string(), z.string()) }),
});
/** Подписанная ссылка на содержимое по хэшу, на час. name — имя для скачивания: с ним ссылка отдаёт файл вложением. Содержимого нет — no_file. */
export const filesGet = request("files.get", {
  owner: "files", target: "service",
  input: z.object({ hash: Hash, name: z.string().optional() }),
  output: z.object({ url: z.string() }),
});