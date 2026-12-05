// Договор модуля файлов для соседей: обмен с хранилищем по ссылкам (его же зовёт архив точек)
// и то, что модуль отдаёт через host.module("host-files").
export type { FilesApi } from "./files.ts";
export { sha256, storeGet, storePut } from "./store.ts";
