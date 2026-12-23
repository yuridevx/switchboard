// Подача залитых файлов разговора Host машины: по одному дню. Файл дня встаёт в папку журнала целиком (переименованием), Host отправляет
// его в историю флота и удаляет — тогда встаёт следующий. Так свежие записи машины не ждут за всей старой перепиской сразу.
//
// Запуск:  node tools/talk-import/feed.ts --from <папка import.ts> --journal <папка журнала машины>
// Остановленный запуск продолжается с того же дня: отправленный файл из --from убран.
import { copyFileSync, existsSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { TALK_FILE } from "@sb/protocol";

const { values: arg } = parseArgs({ options: { from: { type: "string" }, journal: { type: "string" } } });
if (!arg.from || !arg.journal) throw new Error("нужны --from и --journal");
/** Сколько ждать отправки одного дня: Host шлёт пачками по 4 МБ; дольше — история флота не принимает, разбираться по журналу машины. */
const DAY_MS = 30 * 60_000;

for (const name of readdirSync(arg.from).filter((n) => TALK_FILE.test(n)).sort()) {
  const at = join(arg.journal, name);
  const size = statSync(join(arg.from, name)).size;
  if (existsSync(at)) throw new Error(`${name}: в папке журнала уже есть файл этого дня — его ведёт Host`);
  // имя без формы файла журнала Host не трогает: под своё имя файл встаёт уже целым
  copyFileSync(join(arg.from, name), `${at}.import`);
  renameSync(`${at}.import`, at);
  const began = Date.now();
  while (existsSync(at)) {
    if (Date.now() - began > DAY_MS) throw new Error(`${name}: Host не отправил файл за ${DAY_MS / 60_000} мин — файл оставлен в папке журнала`);
    await sleep(2000);
  }
  rmSync(join(arg.from, name));
  console.log(`${name}: ${Math.round(size / 1e6)} МБ ушло за ${Math.round((Date.now() - began) / 1000)} с`);
}
