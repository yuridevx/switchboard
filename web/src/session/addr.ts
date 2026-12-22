// Адрес документа в тексте: кто его открывает и где человек был в ленте, когда ушёл к документу.
import { createContext } from "react";

/** Кто открывает адрес документа («page/имя») или места («at/путь»): экран, в котором стоит текст; link — нажатая ссылка.
 *  Никто — адрес остаётся текстом. */
export const AddrOpen = createContext<((addr: string, link: Element) => void) | null>(null);

/** Позывной сессии в тексте: «имя@машина», имена — по правилу имени протокола (NAME): буквы любого регистра, цифры, «_» и «-». */
export const CALLSIGN = "[A-Za-z0-9][\\w-]*@[A-Za-z0-9][\\w-]*";
/** Ссылка страницы на разговор сессии. Лента, в которой она стоит, запоминает своё место по нажатию. */
export const talkHref = (callsign: string): string => `#/work/${callsign}`;

/** Путь страницы тикета; проект назван в самом номере: site-w12. */
export const ticketPath = (id: string): string => `/workshop/${id.slice(0, id.lastIndexOf("-w"))}/t/${id}`;

/** Путь экрана «Документы» по адресу. */
export const docsPath = (project: string, addr: string): string => `/docs/${project}/${addr.replace(/\/$/, "")}`;

/** Состояние перехода к документу из ленты: какая сессия встаёт рабочей сессией «Документов». */
export type FromFeed = { chat?: string };

/** Место ленты, с которого человек ушёл к документу или в разговор другой сессии: вид (focus — только итоги ходов), строка ленты с нажатой ссылкой
 *  (форк из меню — у верха окна) и её сдвиг от верха окна; строки нет — лента стояла у конца. Возврат ставит ленту на него один раз; строка, а не
 *  число точек, — сессия могла дописать ленту. Ключ — позывной сессии и то, где стояла лента: у «Работы» и у колонки «Документов» места свои. */
export type Left = { focus: boolean; row?: string; off: number };
export const leftAt = new Map<string, Left>();
export const placeKey = (callsign: string, column: boolean): string => (column ? `column ${callsign}` : callsign);
