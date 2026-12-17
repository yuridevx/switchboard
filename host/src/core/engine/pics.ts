// Картинка, которую харнес прочёл с диска машины. Claude Code кладёт её содержимое в итог вызова; agy и Codex содержимого не отдают:
// в итоге вызова у них только путь файла (agy — ещё слово «Showing binary file…»). Файл лежит на этой же машине — движок читает его сам.
import { readFileSync, statSync } from "node:fs";
import { basename, extname, resolve } from "node:path";
import type { EnginePic } from "@sb/protocol";

/** расширения растровых картинок, которые показывает лента */
const PIC = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif"]);
/** Предел размера картинки в записи разговора: больше — запись остаётся без картинки. */
const PIC_MAX = 20 * 1024 * 1024;

/** Картинка итога чтения файла: путь — из вызова, от рабочей папки сессии. Не картинка, не обычный файл, пустой, больше предела или файла уже нет — пусто. */
export function readPic(path: unknown, cwd: string): EnginePic[] {
  if (typeof path !== "string" || !PIC.has(extname(path).toLowerCase())) return [];
  const file = resolve(cwd, path);
  try {
    const st = statSync(file);
    // обычный непустой файл: чтение канала или устройства с именем картинки остановило бы цикл Host
    if (!st.isFile() || !st.size || st.size > PIC_MAX) return [];
    return [{ name: basename(file), data: readFileSync(file).toString("base64") }];
  } catch {
    // файл убрали между чтением харнеса и записью итога: запись идёт без картинки
    return [];
  }
}
