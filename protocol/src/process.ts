// Процесс части машины на Node (Host, посредник): ошибка вне вызова и штатная остановка. Вход отдельный — «@sb/protocol/process», как у журнала.
import { errFields, type Logger } from "./log.ts";

/** Ошибка вне вызова: строка журнала, часть работает дальше — чинит агент по журналу. Журнала ещё нет — выход. */
export function trapped(log: () => Logger | undefined): void {
  const trap = (e: unknown) => {
    const to = log();
    if (to) return to.error("uncaught", { word: "module_failed", ...errFields(e) });
    console.error(e);
    process.exit(1);
  };
  for (const on of ["uncaughtException", "unhandledRejection"]) process.on(on, trap);
}
/** Остановка — по сигналу ОС и по закрытому вводу: его держит служба машины. */
export function stopOn(stop: (why: string) => void): void {
  for (const on of ["SIGTERM", "SIGINT"]) process.on(on, () => stop(on));
  for (const on of ["end", "error"]) process.stdin.on(on, () => stop("ввод закрыт"));
  process.stdin.resume();
}
