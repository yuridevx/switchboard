// Что Верфь говорит сессиям и человеку: задача работнику, приёмка чужой сессии, слова конца хода.
import { askerOf, type SessionRow, YARD } from "@sb/protocol";
import { type Case, cut, type Full, nameOf, type Task } from "./base.ts";
import type { Line } from "./flow.ts";

/** Кто ответит на строку — словами. */
export function askerWord(ask: string): string {
  const a = askerOf(ask);
  switch (a.kind) {
    case "pr": return "запрос слит";
    case "human": return "человек";
    case "session": return "чужая сессия";
    case "check": return `проверка ${a.name}`;
    case "number": return `число ${a.name}${a.part ? ` · ${a.part}` : ""}`;
    case "case": return `дело ${a.id}`;
  }
}
const WAYS = (id: string) => [
  `Сделала — yard_do {do: "done", ticket: "${id}", line: что вышло, links: правка — "владелец/репозиторий#номер" или "владелец/репозиторий@коммит"; правки не было — []}. В описании запроса — строка «Закрывает: ${id}». Не выходит — no: true, а в line — почему.`,
  `Ждёшь — yard_do {do: "say", ticket: "${id}", line, in, or}: в час разбудят. Кусок другой сессии — {do: "task", to, title, gist}: твоя задача подождёт её ответа.`,
].join("\n");
/** Сколько знаков сессия прочтёт одним ответом: длиннее Claude Code кладёт файлом, а Codex и agy обрезают. */
export const WHOLE = 40_000;
export const wholeBy = (id: string): string => `yard_get {ticket: "${id}", full: true}`;
/** Конец текста, который займёт в ответе не больше room знаков, с целой строки, а далеко до неё — с целого слова. gone — сколько знаков начала не вошло. */
export const newest = (text: string, room: number): { text: string; gone: number } => {
  if (JSON.stringify(text).length <= room) return { text, gone: 0 };
  // кавычки и концы строк в ответе занимают вдвое: место считается познаково с конца
  const end = [...text.slice(Math.max(0, text.length - room))];
  let left = room - 2, from = end.length;
  while (from && (left -= JSON.stringify(end[from - 1]).length - 2) >= 0) from--;
  const size = end.slice(from).join("").length, at = text.length - size, near = text.slice(at - 1, at + size / 10), line = near.indexOf("\n"), gone = at + Math.max(0, line < 0 ? near.search(/\s/) : line);
  return { text: text.slice(gone), gone };
};
/** Строка хронологии: sys — написала служба. */
export type Past = { by: string; text: string; sys: number };
/** Сколько последних строк службы несёт задача новому работнику; сказанное людьми и сессиями он получает всё: слово ведущей доходит до той, кто делает дело. */
const PAST = 12, SAID = 1_000;

/** Что из хронологии несут пришедшей на дело: сказанное людьми и сессиями — всё, строк службы — последние. */
export const kept = (past: Past[]): Past[] => { const last = new Set(past.filter((l) => l.sys).slice(-PAST)); return past.filter((l) => !l.sys || last.has(l)); };
export const was = (past: Past[], head = "Что было"): string => [`${head}:`, ...kept(past).map((l) => `— ${l.by === YARD ? "" : `${l.by}: `}${cut(l.text, l.sys ? undefined : SAID)}`)].join("\n");

/** Задача работнику: дело целиком, что сейчас сделать, по чему примут. past — хронология, когда он дела ещё не видел; old — часть для машин прежнего тикета. */
export const workText = (id: string, c: Case, goal: string, { kind, text }: Pick<Task, "kind" | "text">, ready: Line[], past: Past[], old = ""): string => [
  `${id} «${c.title}» — цель «${goal}»`, c.gist, old, c.machine, `Сейчас: ${text}`, kind === "plan" && "Это замысел: что сделаешь и как. Самого дела не начинай — замысел сначала примут.",
  ready.length && `Готово, когда:\n${ready.map((l) => `— ${l.text} (${askerWord(l.ask)})`).join("\n")}\nОтвет на каждую строку спросит Верфь, когда сдашь: слияния, снимка числа и приёмки не жди — «нет» вернётся к тебе.`,
  c.links.length && `Уже названо: ${c.links.join(", ")}`,
  past.length && was(past),
  WAYS(id),
].filter(Boolean).join("\n\n");
/** Приёмка строки. said — что о деле сказали после сдачи, before — что эта же сессия сказала в прошлый раз; same — о той же правке. */
export const judgeText = (id: string, c: Case, line: Line, sent: string, said: Past[], before?: { text: string; same: boolean }): string => [
  `Прими ${line.plan ? "замысел" : "работу"}: ${id} «${c.title}»`, c.gist, `Условие: ${line.text}`, `Сделано: ${sent || "сдано без слов"}`, c.links.length && `Правка: ${c.links.join(", ")}`,
  said.length && was(said, "После сдачи сказали"),
  before && `В прошлый раз ты сказала «нет»: ${before.text}. ${before.same ? "Смотри только это: остальное ты уже приняла." : "С тех пор назвали другую правку: смотри и её."}`,
  `Ответь: yard_do {do: "done", ticket: "${id}", line} — «да», а no: true — «нет», и в line — что исправить. Сама не чини. Дело целиком — yard_get {ticket: "${id}"}.`,
].filter(Boolean).join("\n\n");
/** Новой ведущей: чем она занята. */
export const leadText = (goal: string): string => [
  `Ты ведущая цели «${goal}»: отвечаешь за её число, а цели под ней — пути к нему. Дела делают работники, их открывает Верфь, а своё можешь взять и сама: to — твой позывной.`,
  "Решаешь три вещи: порядок целей и дел, сколько рук ветке, что делать со вставшим. Сводка придёт сама, когда есть повод.",
  "Сейчас: yard_get {tag} — где мы и что держит число; не хватает дел — заведи: yard_do {do: \"case\"}. Порядок и сроки — в yard.json, поля — fleet://guide/yard.",
].join("\n");
/** Новой постоянной — руке или приёмщице цели: чем она занята. */
export const ownText = (who: "worker" | "judge", goal: string): string => [
  who === "worker" ? `Ты постоянная рука цели «${goal}»: её дела приходят тебе по одному — кончила или встала ждать, придёт следующее. Раздавать их и искать не нужно.` : `Ты постоянная приёмщица цели «${goal}»: строки о готовом приходят тебе по одной. Сама не чини и своего не принимай.`,
  "Место твоё постоянно, а разговор — нет: узнанное о предмете пиши в память. Станет длинным — запиши остальное и уйди (session_remove), сюда встанет новая и начнёт с твоих записей.",
  "Сейчас прочти, что о предмете уже записано, и кончи ход.",
].join("\n");
/** Поручение другой сессии; past — если его уже делала не она. */
export const errandText = (id: string, { title, gist, machine, links }: Case, past: Past[]): string => [`${id} «${title}»`, gist, machine, links.length && `Ссылки: ${links.join(", ")}`, past.length && was(past), `Ответ вернётся той, кто дала: ${WAYS(id)}`].filter(Boolean).join("\n\n");

/** Слова сессии, чей ход кончается, а задача в её руках без решения. */
export const turnWords = (id: (n: number) => string, held: { n: number; title: string; from: string }[]): string => [
  `Ход не кончен: у тебя ${held.length > 1 ? "задачи" : "задача"} без решения.`, ...held.map((t) => `— ${id(t.n)} «${cut(t.title, 80)}» от ${t.from}`),
  'Реши каждую через yard_do: сделала — done, line и links; не выходит — done, no: true и line; ждёшь — say, in и or; дело для другой — task, to.', "Кончишь ход так же — задача уйдёт без ответа.",
].join("\n");
/** Кто сделал и что сказал: задача со словами, с которыми её сдали. */
export const sentBy = ({ tasks }: Full, sessions: SessionRow[]): string => { const t = tasks.findLast((x) => x.end === "done" && (x.kind === "do" || x.kind === "plan")); return t ? `${t.line ?? ""}${t.who ? ` — ${nameOf(t.who, sessions)}` : ""}` : ""; };
