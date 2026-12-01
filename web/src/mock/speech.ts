// Поставщик «речь по сценарию» — для снимков и жестов на моке флота: микрофона и звука у автоматики нет.
// Слова человека подаёт сценарий (window.__speech.words и turn), рот «говорит» по часам и записывает, что прозвучало.
import type { Hearing, Speech } from "../speech/contract.ts";
import { phraseMouth } from "../speech/mouth.ts";

type Script = { words(text: string): void; turn(text: string): void; fail(why: string): void; said: string[]; speaking: boolean; /** знаков в секунду */ rate: number };

export function scriptedSpeech(): Speech {
  const w = window as unknown as { __mock?: unknown; __speech?: Script };
  const quiet: Hearing = { words() {}, turn() {}, fail() {} };
  const script: Script = { ...quiet, said: [], speaking: false, rate: 18 };
  return {
    name: "scripted",
    able: () => !!w.__mock && navigator.webdriver && !!(w.__speech = script),
    listen(on) {
      Object.assign(script, on);
      return { stop() { Object.assign(script, quiet); } };
    },
    speak(on) {
      return phraseMouth(on, (phrase, done) => {
        script.speaking = true;
        const timer = window.setTimeout(() => {
          script.speaking = false;
          script.said.push(phrase);
          done();
        }, (phrase.length / script.rate) * 1000);
        return () => { script.speaking = false; clearTimeout(timer); };
      });
    },
  };
}
