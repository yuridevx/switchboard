// Адрес документа в тексте: кто его открывает и где человек был в ленте, когда ушёл к документу.
import { createContext } from "react";

/** Кто открывает адрес документа («page/имя») или места («at/путь»): экран, в котором стоит текст. Никто — адрес остаётся текстом. */
export const AddrOpen = createContext<((addr: string) => void) | null>(null);

/** Путь экрана «Документы» по адресу. */
export const docsPath = (project: string, addr: string): string => `/docs/${project}/${addr.replace(/\/$/, "")}`;

/** Место ленты, с которого человек ушёл к документу: по позывному сессии. Возврат в «Работу» ставит ленту на него один раз. */
export const leftAt = new Map<string, number>();
