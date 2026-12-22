// Поставщики речи страницы — один список. Работает первый годный в этом браузере; годных нет — голоса на странице нет.
// Дополнить: файл поставщика с объектом Speech (договор — contract.ts) и строка здесь.
import { chromeSpeech } from "./chrome.ts";
import type { Speech } from "./contract.ts";

const PROVIDERS: Speech[] = [chromeSpeech()];
/** Поставить своего поставщика первым: так мок флота приносит речь по сценарию — для снимков и жестов под автоматикой. */
export const giveSpeech = (s: Speech): void => void PROVIDERS.unshift(s);

let picked: Speech | null | undefined;
export const speech = (): Speech | null => (picked === undefined ? (picked = PROVIDERS.find((p) => p.able()) ?? null) : picked);

export type { Ears, Hearing, Mouth, Speaking, Speech } from "./contract.ts";
