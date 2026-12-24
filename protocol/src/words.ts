// Слова, общие для частей флота: у каждого — одна таблица.
import type { MachinePart } from "./wire.ts";
import type { z } from "./define.ts";

/** Подпись модели: claude-opus-5-5[1m] → Opus 5.5; незнакомое имя — как есть. */
export function modelName(model: unknown): string {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?/.exec(String(model ?? ""));
  if (!m) return String(model ?? "");
  return `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ""}`;
}

/** Часть машины словом. */
export const MACHINE_PART_WORD: Record<z.infer<typeof MachinePart>, string> = { host: "Host", keeper: "Keeper", proxy: "Посредник" };

/** Час дня в поясе машины: «14:05». */
export const clock = (ms: number): string => new Date(ms).toTimeString().slice(0, 5);

/** Час словом там, где пояса читателя нет: в журнале, уведомлении, тикете. Страница получает число и пишет час сама — в поясе человека. */
export const utcWord = (ms: number): string => `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
/** Час, записанный этим словом, — обратно числом: первый в тексте; нет такого — undefined. */
export const utcOf = (text: string): number | undefined => { const m = /(\d{4}-\d\d-\d\d) (\d\d:\d\d) UTC/.exec(text), at = m ? Date.parse(`${m[1]}T${m[2]}Z`) : NaN; return Number.isNaN(at) ? undefined : at; };
