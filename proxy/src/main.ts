// Процесс посредника. Всё о машине — из окружения (его ставит служба машины; для запуска руками — те же переменные):
//   SB_HOME — папка флота: в ней machine.key и journal/; SB_DATA — папка данных посредника (по умолчанию <SB_HOME>/proxy/data);
//   SB_BASE — адрес флота; SB_MACHINE, SB_FLEET — имя машины и флот для строк журнала; SB_BUILD — номер сборки.
// --check — проверка сборки до остановки прежней: настройки, пропуск машины и корень секретов читаются; порт не берётся, на диск ничего не
// пишется; одна строка JSON {ok} или {ok:false, why} и код 0 или 1.
// Сигналы и закрытый ввод — штатная остановка. В stdout идёт одна строка «готов»; остальное — в журнал машины, причина отказа старта — ещё и в stderr.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Logger, Ready } from "@sb/protocol";
import { journal, PART } from "./journal.ts";
import { ROOT_FILE, start } from "./proxy.ts";
import { checkRoot, StartError } from "./secret.ts";

const env = process.env;
const home = env.SB_HOME, base = env.SB_BASE;
if (process.argv.includes("--check")) {
  let why = "";
  try {
    if (!home || !base) throw new StartError("нет SB_HOME или SB_BASE — посредника запускает служба машины");
    try {
      readFileSync(join(home, "machine.key"), "utf8");
    } catch (e) {
      throw new StartError(`пропуск машины не читается: ${(e as Error).message}`);
    }
    checkRoot(join(env.SB_DATA ?? join(home, PART, "data"), ROOT_FILE));
  } catch (e) {
    why = e instanceof Error ? e.message : String(e);
  }
  console.log(JSON.stringify(why ? { ok: false, why } : { ok: true }));
  process.exit(why ? 1 : 0);
}
let log: Logger | undefined;
const trap = (e: unknown) => {
  // ошибка вне вызова: строка журнала, посредник работает дальше — чинит агент по журналу
  if (log) return void log.error("uncaught", { word: "module_failed", why: e instanceof Error ? e.message : String(e), stack: e instanceof Error ? e.stack : undefined });
  console.error(e);
  process.exit(1);
};
process.on("uncaughtException", trap);
process.on("unhandledRejection", trap);

try {
  if (!home || !base) throw new StartError("нет SB_HOME или SB_BASE — посредника запускает служба машины");
  const journalLog = journal(join(home, "journal"), { machine: env.SB_MACHINE, fleet: env.SB_FLEET });
  const clock = { setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (h: unknown) => clearTimeout(h as NodeJS.Timeout) };
  const proxy = await start({ data: env.SB_DATA ?? join(home, PART, "data"), base: base.replace(/\/+$/, ""), pass: () => readFileSync(join(home, "machine.key"), "utf8").trim(), clock, log: journalLog }).catch((e: unknown) => {
    journalLog.error("start", { stop: true, by: ".proxy", why: (e as Error).message });
    throw e;
  });
  log = journalLog;
  let stopping = false;
  const stop = (why: string) => {
    if (stopping) return;
    stopping = true;
    void proxy.stop(why).then(() => process.exit(0));
  };
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("SIGINT", () => stop("SIGINT"));
  process.stdin.on("end", () => stop("ввод закрыт"));
  process.stdin.on("error", () => stop("ввод закрыт"));
  process.stdin.resume();
  process.stdout.write(JSON.stringify({ type: "ready", part: PART, build: Number(env.SB_BUILD ?? 0), pid: process.pid } satisfies Ready) + "\n");
} catch (e) {
  console.error(`proxy: ${e instanceof StartError ? `не стартует: ${e.message}` : e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
