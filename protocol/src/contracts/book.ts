// Договор «Книги метрик»: числа проекта-мастерской. У числа одна мера — запрос к подключённой базе или команда на машине, — цель,
// роль-хозяин и снимок: значение и время. Меру снимают службы по расписанию, без модели; числа и подключения называет определение
// мастерской (workshop.json). Уход от цели — тикет на доске числа по его ключу; возврат — закрытие «сделано» с фактом «число в цели».
import { request, z } from "../define.ts";

/** Адрес книги — от него идут её тикеты и строки на досках. */
export const BOOK = ".book";

const GOAL = /^(>=|<=|≥|≤|>|<|=)\s*(-?\d+(?:[.,]\d+)?)(?!\d)/;
/** Цель числа: знак и порог, дальше — единица словами: «≥ 60 %», «<= 7.7 в час». */
export const Goal = z.string().regex(GOAL, "цель — знак (≥, ≤, >, <, =) и число, дальше единица словами: «≥ 60 %»");
const SIGN = { ">=": "≥", "<=": "≤", "≥": "≥", "≤": "≤", ">": ">", "<": "<", "=": "=" } as const;
/** Цель разобранной: знак, порог и единица словами — то, что стоит после порога: «≥ 60 %» → ≥, 60, «%». Единицы нет — пусто. */
export function goalOf(goal: string): { sign: (typeof SIGN)[keyof typeof SIGN]; at: number; unit: string } {
  const [all, op, n] = GOAL.exec(goal)!;
  return { sign: SIGN[op as keyof typeof SIGN], at: Number(n!.replace(",", ".")), unit: goal.slice(all.length).trim() };
}
/** В цели ли значение: правило одно — им судят и книга, и страница. */
export function inGoal(value: number, goal: string): boolean {
  const { sign, at } = goalOf(goal);
  return { ">": value > at, "<": value < at, "=": value === at, "≤": value <= at, "≥": value >= at }[sign];
}
/** Значение числа читают с единицей его цели. */
export const goalUnit = (goal: string): string => goalOf(goal).unit;
/** Ссылка тикета на число книги — она же ключ тикета об уходе числа от цели. Тикет с такой ссылкой закрывает книга, когда число в цели. */
export const numberLink = (name: string): string => `number:${name}`;

/** Число книги глазами читателя. main — главное число проекта: в ответе стоит первым. value и at — последний снимок: значение и когда снято; out — снимок вне цели. silent — мера после
 *  снимка не ответила или сказала «рано»: когда спрашивали и почему — значение рядом прежнее, со своим временем. holds — число
 *  вернулось в цель и держится: до какого часа, чтобы книга сочла его вернувшимся (hold определения). ticket — открытый
 *  тикет о числе, holder — кто его держит. */
export const BookNumber = z.object({
  name: z.string(), title: z.string(), owner: z.string(), goal: z.string(), every: z.string(), board: z.string().optional(), main: z.boolean().optional(),
  value: z.number().optional(), at: z.number().optional(), out: z.boolean().optional(),
  silent: z.object({ at: z.number(), why: z.string() }).optional(), holds: z.number().optional(), ticket: z.string().optional(), holder: z.string().optional(),
});
export type BookNumber = z.infer<typeof BookNumber>;

/** Подключение глазами читателя. at — когда оно последний раз ответило мере: самый свежий ответ среди его чисел; silent — последняя
 *  мера по нему не ответила: когда и почему. Считается из записей чисел в момент чтения. */
export const BookConnection = z.object({ name: z.string(), kind: z.string(), url: z.string(), user: z.string(), at: z.number().optional(), silent: z.object({ at: z.number(), why: z.string() }).optional() });
export type BookConnection = z.infer<typeof BookConnection>;

export const bookGet = request("book.get", {
  owner: "book", target: "service", reads: true,
  tool: "Книга метрик проекта: числа с хозяевами (owner — роль), целями и снимками. value и at — последний снимок и когда снят (мс); out: true — вне цели; silent — мера после снимка не ответила или сказала «рано» (at, why): значение рядом — прежнее, не свежее. holds — в цели и держится до этого часа: раньше тикет не закроется. ticket — открытый тикет о числе, holder — кто его держит: пока он взят, число ведёт взявший; тикет со ссылкой number:имя книга закрывает «сделано», когда число в цели. У подключения к базе at — когда последний раз ответило мере, silent — последняя мера по нему не ответила. now — время ответа; prod — слитое раньше этого часа уже в проде. Завести или поправить число — workshop.json, форма и готовые меры — в справке fleet://guide/workshop. project — номер проекта (сессии не нужен).",
  example: {},
  input: z.object({ project: z.string().optional() }),
  /** prod — всё, что слито раньше этого часа, уже в проде: час снимка минус значение числа с отметкой prod */
  output: z.object({ now: z.number(), numbers: z.array(BookNumber), connections: z.array(BookConnection), prod: z.number().optional() }),
});

/** Единицы числа, по которому книга называет час прода, — в миллисекундах. */
export const PROD_UNITS: Record<string, number> = { ч: 3_600_000, дн: 86_400_000 };
/** Как менялись числа: до 60 точек на число за четыре дня — одним запросом к истории флота. Отдельно от книги: её читают и сессии, и Host. */
export const bookHistory = request("book.history", {
  owner: "book", target: "service", reads: true,
  input: z.object({ project: z.string() }),
  output: z.object({ points: z.record(z.string(), z.array(z.tuple([z.number(), z.number()]))) }),
});
