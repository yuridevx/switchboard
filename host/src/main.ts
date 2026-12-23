// Процесс Host. Всё о машине — из окружения, его ставит Keeper (для запуска руками — те же переменные):
//   SB_HOME — папка флота (~/.switchboard2/<флот>): в ней machine.key и procs/ держателей; SB_DATA — папка данных Host (по умолчанию <SB_HOME>/host/data);
//   SB_FLEET, SB_MACHINE, SB_BASE — флот, имя машины, адрес флота; SB_BUILD — номер сборки; SB_HOLDER — файл программы держателя;
//   SB_BOOT — метка загрузки ОС от Keeper: по ней сверяются записи о процессах сессий; SB_CGROUP — группа ОС, в которой живут программы;
//   SB_CLAUDE, SB_AGY и SB_CODEX — файлы программ claude, agy и codex: их ставит Keeper по плану машины, сам Host программ не ищет и не качает.
// Ловушка процесса, сигналы и закрытый ввод — штатная остановка. --check — проверка набора и программ поставки: одна строка JSON,
// код 0 или 1; на диск не пишет. Пути держателя и claude обязательны; у каждого названного пути файл должен быть на месте.
// stdout Host читает Keeper: в него идёт одна строка «готов». Остальное Host пишет в журнал машины сам; причина отказа старта — ещё и в stderr.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as sdk from "@anthropic-ai/claude-agent-sdk";
import { parsePass, PROTO, PROXY_DOOR, type Ready } from "@sb/protocol";
import { claudeCli, sdkVersion } from "./core/claude.ts";
import { realClock } from "./core/clock.ts";
import { realHolders } from "./core/holders.ts";
import { checkModules, Kernel, StartError } from "./core/kernel.ts";
import { modules } from "./modules/index.ts";

let kernel: Kernel | undefined;
const trap = (e: unknown) => {
  // ошибка вне запроса: строка журнала, Host работает дальше — чинит агент по журналу
  if (kernel) return void kernel.log.error("uncaught", { word: "module_failed", why: e instanceof Error ? e.message : String(e), stack: e instanceof Error ? e.stack : undefined });
  console.error(e);
  process.exit(1);
};
process.on("uncaughtException", trap);
process.on("unhandledRejection", trap);
// раньше обработчика SDK: на выходе он закрывает ввод своим процессам, а процессы сессий живут дальше
process.on("exit", () => kernel?.holders.close());

function options() {
  const env = process.env;
  const home = env.SB_HOME;
  const machine = env.SB_MACHINE;
  const base = env.SB_BASE;
  if (!home || !machine || !base) throw new Error("нет SB_HOME, SB_MACHINE или SB_BASE — Host запускает Keeper");
  const keyFile = join(home, "machine.key");
  const key = existsSync(keyFile) ? readFileSync(keyFile, "utf8").trim() : "";
  // без пропуска флот соединение не примет: отказ до ядра — сессии и держатели не тронуты
  if (!parsePass(key)) throw new Error(`нет пропуска машины в ${keyFile}`);
  const fleet = env.SB_FLEET ?? parsePass(key)!.fleet;
  const data = env.SB_DATA ?? join(home, "host", "data");
  const bin = env.SB_CLAUDE;
  const functions = Object.fromEntries(Object.entries(sdk).filter(([, f]) => typeof f === "function")) as never;
  return {
    home: data, journal: join(home, "journal"), door: join(home, "proxy", "data", PROXY_DOOR), machine, fleet, base: base.replace(/\/+$/, ""), key, build: Number(env.SB_BUILD ?? 0), sdkVersion: sdkVersion(), modules: modules(),
    sdk: { query: sdk.query as never, functions, cli: claudeCli(bin, realClock), bin },
    // файл agy — движок сессий на аккаунтах Antigravity; нет — такие сессии не запускаются
    agy: () => env.SB_AGY,
    // файл codex — движок сессий на аккаунтах ChatGPT; нет — такие сессии не запускаются
    codex: () => env.SB_CODEX,
    // держатель берёт папку флота только из SB_HOME: файлы procs/ лежат в ней
    holders: realHolders(home, env.SB_HOLDER, env.SB_BOOT, realClock, env.SB_CGROUP),
    // часы одни на Host: ядро, команда claude и держатели
    clock: realClock,
    exit: (code: number) => process.exit(code),
    ready: (line: Ready) => void process.stdout.write(JSON.stringify(line) + "\n"),
  };
}

async function main(): Promise<void> {
  kernel = new Kernel(options());
  // предупреждения Node и SDK — строками журнала машины, а не в stderr: вывод процесса держит держатель
  process.removeAllListeners("warning");
  process.on("warning", (w) => kernel!.log.info("warning", { why: `${w.name}: ${w.message}` }));
  const stop = (why: string) => void kernel!.shutdown(why);
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("SIGINT", () => stop("SIGINT"));
  process.stdin.on("end", () => stop("ввод закрыт"));
  process.stdin.on("error", () => stop("ввод закрыт"));
  process.stdin.resume();
  await kernel.start();
}

if (process.argv.includes("--check")) {
  // набор модулей годен: у имён по одному хозяину, запросы есть в договоре; программы поставки на месте по переданным путям
  try {
    const why = checkModules(modules());
    // claude нужен всегда; agy — программа сессий на аккаунтах Antigravity: путь не назван — такие сессии не запускаются, Host работает
    if (!process.env.SB_CLAUDE) why.push("нет SB_CLAUDE — пути программы claude от Keeper");
    if (!process.env.SB_HOLDER) why.push("нет SB_HOLDER — пути программы держателя от Keeper");
    for (const name of ["SB_HOLDER", "SB_CLAUDE", "SB_AGY", "SB_CODEX"]) {
      const file = process.env[name];
      if (file && !existsSync(file)) why.push(`${name}: файла программы нет — ${file}`);
    }
    console.log(JSON.stringify(why.length ? { ok: false, why: why.join("; ") } : { ok: true, sdk: sdkVersion(), proto: PROTO }));
    process.exit(why.length ? 1 : 0);
  } catch (e) {
    console.log(JSON.stringify({ ok: false, why: String(e) }));
    process.exit(1);
  }
}
await main().catch((e: unknown) => {
  console.error(`host: ${e instanceof StartError ? `не стартует: ${e.message}` : e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
