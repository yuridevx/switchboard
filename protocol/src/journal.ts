// Файл дня журнала машины: строки формы LogLine в <часть>-<дата>.jsonl папки журнала — одна запись на всех, кто пишет журнал с диска машины
// (Host, посредник). Вход отдельный («@sb/protocol/journal»): он зовёт файловую систему, а общий вход договора собирается и в Worker'ы, и в страницу.
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { LogLine, Sink } from "./log.ts";

/** Запись строк в файл дня. Время строки ставит logger; now — часы теста; also — кому ещё отдать записанную строку. */
export function dayFile(dir: string, part: string, now?: () => number, also?: Sink): Sink {
  mkdirSync(dir, { recursive: true });
  return (line: LogLine) => {
    const l = now ? { ...line, t: now() } : line;
    appendFileSync(join(dir, `${part}-${new Date(l.t).toISOString().slice(0, 10)}.jsonl`), JSON.stringify(l) + "\n");
    also?.(l);
  };
}
