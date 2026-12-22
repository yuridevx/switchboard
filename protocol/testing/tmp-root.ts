// Одна временная папка на прогон тестов — globalSetup vitest у частей, чьи тесты заводят свои папки: всё, что тест, стенд и сам продукт
// просят у os.tmpdir(), ложится в неё, и в конце прогона — зелёного и красного — она уходит целиком. Тесты о ней не знают.
// Прогон, снятый посреди работы, до уборки не доходит: его папку убирает другой прогон, когда ей больше суток.
// KEEP=1 — папку оставить: посмотреть, что лежит у красного теста; путь печатается.
import { mkdtempSync, readdirSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const NAME = "sb2-run-", DAY = 24 * 60 * 60_000;
/** Откуда os.tmpdir() берёт папку: TMPDIR — Linux и macOS, TEMP и TMP — Windows. */
const VARS = process.platform === "win32" ? ["TEMP", "TMP"] : ["TMPDIR"];

/** Убрать папку. На Windows файл держит процесс, который ещё выходит, — удаление повторяется; не вышло — это не сбой тестов: папка
 *  останется, уберёт её другой прогон. */
const drop = (dir: string) => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch((e: Error) => console.warn(`папка прогона осталась: ${e.message}`));

/** Папки прогонов в base, до уборки не дошедших. */
const left = (base: string) => readdirSync(base).filter((n) => n.startsWith(NAME)).map((n) => join(base, n))
  .filter((dir) => Date.now() - (statSync(dir, { throwIfNoEntry: false })?.mtimeMs ?? Infinity) > DAY);

export default async function tmpRoot(): Promise<() => Promise<unknown>> {
  const base = tmpdir(), was = VARS.map((v) => process.env[v]);
  await Promise.all(left(base).map(drop));
  const root = mkdtempSync(join(base, NAME));
  for (const v of VARS) process.env[v] = root;
  return async () => {
    VARS.forEach((v, i) => (was[i] === undefined ? delete process.env[v] : (process.env[v] = was[i])));
    if (process.env.KEEP === "1") return console.log(`папка прогона оставлена: ${root}`);
    await drop(root);
  };
}
