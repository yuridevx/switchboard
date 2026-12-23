// Адреса в тексте: документ, сессия, тикет — и кто открывает адрес документа.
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
