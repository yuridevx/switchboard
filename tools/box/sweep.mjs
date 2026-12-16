// Уборка папок прежних прогонов коробки. Папка красного прогона остаётся для разбора — и занимает гигабайты (сборка, программы, данные
// служб): шесть красных подряд заняли 16 ГБ на машине прода (16 дек. 2026). Следующий запуск коробки той же рабочей копии убирает папки
// прогонов, чей процесс уже вышел: красный прогон разбирают до следующего запуска. Папку идущего прогона не трогает.
import fs from "node:fs";
import path from "node:path";
import { killHolders } from "./holders.mjs";

/** Жив ли процесс с этим номером. */
export function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // процесс есть, но чужой — тоже жив
    return e.code === "EPERM";
  }
}

/** Убрать папки прогонов в dir (имя папки — номер процесса коробки), чей процесс вышел: сначала снять то, что осталось у держателей её
 *  машин, потом папку. Ответ — убранные номера. Папка не убралась (Windows отпускает файлы не сразу) — остаётся следующему запуску. */
export function sweep(dir, isAlive = alive) {
  const gone = [];
  for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    const pid = Number(name), old = path.join(dir, name);
    if (!Number.isInteger(pid) || pid === process.pid || isAlive(pid)) continue;
    for (const machine of fs.readdirSync(old, { withFileTypes: true }).filter((e) => e.isDirectory())) killHolders(path.join(old, machine.name));
    try {
      fs.rmSync(old, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
      gone.push(pid);
    } catch {
      // файлы ещё заняты — уберёт следующий запуск
    }
  }
  return gone;
}
