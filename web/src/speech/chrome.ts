// Поставщик «речь браузера»: распознавание и синтез, встроенные в Chrome. Ключей и своей службы не нужно.
// Конец реплики браузер решает по тишине. Свой рот он из микрофона не вычитает — поэтому уши сами отбрасывают слова,
// которые только что произнёс рот: без наушников это единственная защита от эха.
import type { Speech } from "./contract.ts";
import { phraseMouth } from "./mouth.ts";

type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null;
  start(): void; abort(): void;
};
const recognition = (): (new () => Recognition) | undefined => {
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};

const LANG = "ru-RU";
/** Сколько последних слов рта уши считают эхом. */
const OWN_WORDS = 60;
/** Отказы распознавания, после которых слушать бессмысленно: причина словами. */
const FATAL: Record<string, string> = { "not-allowed": "микрофон не разрешён", "service-not-allowed": "распознавание речи в этом браузере выключено", "audio-capture": "микрофон не найден", "language-not-supported": "браузер не распознаёт русскую речь", network: "служба распознавания браузера не отвечает" };

const words = (t: string) => t.toLowerCase().replace(/[^a-zа-яё0-9 ]/gi, " ").split(/\s+/).filter(Boolean);

export function chromeSpeech(): Speech {
  /** последние слова рта и говорит ли он сейчас: по ним уши узнают эхо */
  let own: string[] = [], speaking = false;
  return {
    name: "chrome",
    able: () => !!recognition() && "speechSynthesis" in window,
    listen(on) {
      let alive = true;
      const r = new (recognition()!)();
      r.lang = LANG;
      r.continuous = true;
      r.interimResults = true;
      r.onresult = (e) => {
        const res = e.results[e.resultIndex]!;
        const text = res[0]!.transcript.trim();
        const heard = words(text);
        // всё услышанное — слова самого рта: это эхо, а не человек
        if (!heard.length || (speaking && heard.every((x) => own.includes(x)))) return;
        if (res.isFinal) on.turn(text);
        else on.words(text);
      };
      r.onerror = (e) => {
        const why = FATAL[e.error];
        if (!why) return;
        alive = false;
        on.fail(why);
      };
      // браузер сам закрывает распознавание после паузы: пока уши нужны, оно открывается заново
      r.onend = () => { if (alive) r.start(); };
      r.start();
      return { stop() { alive = false; r.abort(); } };
    },
    speak(on) {
      const voice = () => {
        const all = speechSynthesis.getVoices().filter((v) => v.lang.startsWith("ru"));
        return all.find((v) => /Google|Natural|Online/.test(v.name)) ?? all[0];
      };
      return phraseMouth(on, (phrase, done) => {
        let live = true;
        const u = new SpeechSynthesisUtterance(phrase);
        u.lang = LANG;
        const v = voice();
        if (v) u.voice = v;
        u.onend = () => { if (live) { live = false; speaking = false; done(); } };
        u.onerror = (e) => { if (live && e.error !== "canceled" && e.error !== "interrupted") { live = false; speaking = false; on.fail("браузер не смог произнести ответ: " + e.error); } };
        speaking = true;
        own = [...words(phrase), ...own].slice(0, OWN_WORDS);
        speechSynthesis.speak(u);
        return () => { live = false; speaking = false; speechSynthesis.cancel(); };
      });
    },
  };
}
