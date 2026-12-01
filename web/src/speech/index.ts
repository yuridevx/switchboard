// Поставщики речи страницы — один список. Работает первый годный в этом браузере; годных нет — голоса на странице нет.
// Дополнить: файл поставщика с объектом Speech (договор — contract.ts) и строка здесь.
import { scriptedSpeech } from "../mock/speech.ts";
import { chromeSpeech } from "./chrome.ts";
import type { Speech } from "./contract.ts";

/** scripted — речь по сценарию: годна только на моке флота под автоматикой (снимки и жесты). */
const PROVIDERS: Speech[] = [scriptedSpeech(), chromeSpeech()];

let picked: Speech | null | undefined;
export const speech = (): Speech | null => (picked === undefined ? (picked = PROVIDERS.find((p) => p.able()) ?? null) : picked);

export type { Ears, Hearing, Mouth, Speaking, Speech } from "./contract.ts";
