// Мастерская проекта — чтение для информационных страниц (прототип дизайна d-workshop, шаг 6).
// Страница только показывает: действий здесь нет — доски, тикеты и настройку меняют сессии своими инструментами.
import { z } from "zod";
import { request } from "../define.ts";

/** Исход закрытого тикета: сделано, снято, дубль, ложная тревога. */
export const WsOutcome = z.enum(["done", "dropped", "dup", "false"]);
export type WsOutcome = z.infer<typeof WsOutcome>;
/** Строка хронологии: when, кто, что; sys — строку написала система (факт машины), а не работник. */
export const WsLine = z.object({ at: z.number(), by: z.string(), text: z.string(), sys: z.boolean().optional() });
/** Короткая строка тикета на доске. waits — чего ждёт: запрос на слияние, другой тикет, число. count — повторов события по ключу. */
export const WsRow = z.object({
  id: z.string(), board: z.string(), title: z.string(), state: z.enum(["free", "taken", "closed"]), holder: z.string().optional(),
  urgent: z.boolean().optional(), moved: z.number(), waits: z.string().optional(), outcome: WsOutcome.optional(), count: z.number().optional(),
});
export type WsRow = z.infer<typeof WsRow>;
/** Тикет целиком: людям — суть, условие готовности, хронология, факт исхода; машинам — свободный текст и ссылки. */
export const WsTicket = WsRow.extend({ gist: z.string(), ready: z.string(), lines: z.array(WsLine), fact: z.string().optional(), machine: z.string(), links: z.array(z.string()) });
export type WsTicket = z.infer<typeof WsTicket>;
export const WsBoard = z.object({ name: z.string(), title: z.string(), about: z.string(), owner: z.string(), tickets: z.array(WsRow), closed: z.record(z.string(), z.number()) });
export type WsBoard = z.infer<typeof WsBoard>;
/** Роль из определения: что смотрит, чем будят, что у неё в памяти. memory — новая память вместо кусочков. */
export const WsRole = z.object({
  name: z.string(), title: z.string(), duties: z.string(), boards: z.array(z.string()), tags: z.array(z.string()), model: z.string(), size: z.number(), memory: z.boolean(),
  wake: z.object({ every: z.string().optional(), pr: z.boolean().optional(), hook: z.boolean().optional(), numbers: z.array(z.string()).optional() }),
});
export type WsRole = z.infer<typeof WsRole>;
/** Работник на панели: сессия роли, её строка «сейчас» и тикеты, которые она держит. Без callsign — сессии нет. */
export const WsWorker = z.object({ role: z.string(), callsign: z.string().optional(), state: z.string().optional(), now: z.string().optional(), nowAt: z.number().optional(), tickets: z.array(z.string()) });
export type WsWorker = z.infer<typeof WsWorker>;
/** Число книги метрик: мера, цель, снимок. ok — в цели; нет снимка или at старый — мера не ответила. */
export const WsNumber = z.object({
  name: z.string(), title: z.string(), owner: z.string(), from: z.string(), goal: z.string(), value: z.string().optional(), was: z.string().optional(),
  ok: z.boolean().optional(), at: z.number().optional(), late: z.boolean().optional(), wakes: z.array(z.string()), ticket: z.string().optional(),
});
export type WsNumber = z.infer<typeof WsNumber>;
/** Подключение к базе: кто ходит и когда база отвечала. */
export const WsBase = z.object({ name: z.string(), kind: z.string(), host: z.string(), user: z.string(), ok: z.boolean(), at: z.number().optional(), numbers: z.number() });
export type WsBase = z.infer<typeof WsBase>;
export const Workshop = z.object({
  project: z.string(), repo: z.string(), commit: z.string(), at: z.number(),
  roles: z.array(WsRole), boards: z.array(WsBoard), workers: z.array(WsWorker), numbers: z.array(WsNumber), bases: z.array(WsBase),
});
export type Workshop = z.infer<typeof Workshop>;

export const workshopGet = request("workshop.get", {
  owner: "workshop", target: "service", reads: true,
  input: z.object({ project: z.string().optional() }),
  output: z.object({ workshop: Workshop.optional(), projects: z.array(z.string()).optional() }),
});
export const workshopTicket = request("workshop.ticket", {
  owner: "workshop", target: "service", reads: true,
  input: z.object({ ticket: z.string() }), output: z.object({ ticket: WsTicket }),
});
