// Уборка папок прежних прогонов коробки. Папка красного прогона остаётся для разбора — и занимает гигабайты (сборка, программы, данные
// служб): шесть красных подряд заняли 16 ГБ на машине прода (16 дек. 2026). Следующий запуск коробки той же рабочей копии убирает папки
// прогонов, чей процесс уже вышел: красный прогон разбирают до следующего запуска. Папку идущего прогона не трогает.
import fs from "node:fs";
import path from "node:path";
import { alive, killHolders } from "./holders.mjs";

/** Убрать папки прогонов в dir (имя папки — номер процесса коробки), чей процесс вышел: сначала снять то, что осталось у держателей её
 *  машин, потом папку. Ответ — убранные номера. Папка не убралась (Windows отпускает файлы не сразу) — остаётся следующему запуску. */
export async function sweep(dir, isAlive = alive) {
  const gone = [];
  for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    const pid = Number(name), old = path.join(dir, name);
    if (!Number.isInteger(pid) || pid === process.pid || isAlive(pid)) continue;
    try {
      for (const machine of fs.readdirSync(old, { withFileTypes: true }).filter((e) => e.isDirectory())) await killHolders(path.join(old, machine.name));
      fs.rmSync(old, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
      gone.push(pid);
    } catch {
      // файлы ещё заняты — уберёт следующий запуск
    }
  }
  return gone;
}
