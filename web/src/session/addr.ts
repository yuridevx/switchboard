// Адреса в тексте: документ, сессия, тикет — и кто открывает адрес документа.
import { ticketPath, workPath } from "@sb/protocol";
import { createContext } from "react";

/** Кто открывает адрес документа («page/имя») или места («at/путь»): экран, в котором стоит текст; link — нажатая ссылка.
 *  Никто — адрес остаётся текстом. */
export const AddrOpen = createContext<((addr: string, link: Element) => void) | null>(null);

const NAME = "[A-Za-z0-9][\\w-]*";
/** Адрес в тексте: документ («page/имя»), место («at/путь»), позывной сессии («имя@машина»), её имя без машины и номер тикета или дела
 *  («проект-w12», «проект-y12») — слово с дефисом: «lead» и «main» посреди фразы — просто слова. Имена — по правилу протокола (NAME). Правило одно на ленту разговора и на текст документов. */
export const ADDR = new RegExp(`(?<![\\w/#.])(?:page\\/[a-z0-9][\\w-]*|at\\/[\\w-]+(?:\\/[\\w-]+)*)|(?<![\\w/#.~@-])(?:${NAME}@${NAME}(?!\\.?[\\w@-])|[A-Za-z0-9](?=\\w*-)[\\w-]*(?![\\w@/-]|\\.[\\w@-]))`, "g");
export const isAddr = (s: string) => /^(?:page|at)\//.test(s);
export const isCall = (s: string) => new RegExp(`^(?:${NAME})?@${NAME}$`).test(s);
const CODE = new RegExp(`^(?:${ADDR.source}|${NAME})$`);
/** Строчный код, который целиком — адрес: в кавычках имя сессии узнаётся и без дефиса. */
export const isCode = (s: string) => CODE.test(s);
/** Адрес ссылки: у имени без машины — с «@» впереди, чтобы не спутать с готовой ссылкой на файл. */
export const urlOf = (s: string) => (isAddr(s) || s.includes("@") ? s : `@${s}`);

/** Имя без машины → позывной; одно имя у двоих — null: чьё оно, неизвестно. Собирается один раз на картину флота. */
const byName = new WeakMap<object, Map<string, string | null>>();
/** Сессия, которую называет слово: позывной или её имя без машины. Сессии нет — пусто. */
function callOf(sessions: Record<string, unknown>, word: string): string | undefined {
  if (word.indexOf("@") > 0) return sessions[word] ? word : undefined;
  let names = byName.get(sessions);
  if (!names) {
    byName.set(sessions, (names = new Map()));
    for (const c of Object.keys(sessions)) { const name = c.slice(0, c.indexOf("@")); names.set(name, names.has(name) ? null : c); }
  }
  return names.get(word.replace("@", "")) ?? undefined;
}
const TICKET = /^@?([\w-]+-[wy][1-9]\d*)$/;
/** Что называет слово: сессию — позывным — или тикет и дело — номером. Есть ли такие, скажет их страница: спрашивать доску о каждом номере незачем. */
export const aimOf = (sessions: Record<string, unknown>, word: string): string | undefined => callOf(sessions, word) ?? TICKET.exec(word)?.[1];
/** Адрес разговора сессии или страницы тикета и дела. */
export const hrefOf = (aim: string): string => (aim.includes("@") ? talkHref(aim) : `#${workPath(aim)}`);
/** Ссылка страницы на разговор сессии. Лента, в которой она стоит, запоминает своё место по нажатию. */
export const talkHref = (callsign: string): string => `#/work/${callsign}`;

export { ticketPath };

/** Путь экрана «Документы» по адресу. */
export const docsPath = (project: string, addr: string): string => `/docs/${project}/${addr.replace(/\/$/, "")}`;

/** Состояние перехода к документу из ленты: какая сессия встаёт рабочей сессией «Документов». */
export type FromFeed = { chat?: string };
