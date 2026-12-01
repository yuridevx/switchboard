// Рот по фразам — общая часть поставщиков, которые играют звук фразами (речь браузера, синтез по запросу на фразу):
// копит текст, режет его на законченные фразы и играет их по одной. Поставщик даёт только «сыграть фразу».
import type { Mouth, Speaking } from "./contract.ts";

/** Законченные фразы в начале текста и остаток, который ещё пишется. Фраза кончается знаком, за которым пробел, или концом строки:
 *  точка в конце куска ещё не конец фразы — следом может прийти «5» от «2.5». */
export function phrases(text: string): [string[], string] {
  const done: string[] = [];
  let rest = text;
  for (;;) {
    const m = /^([\s\S]*?(?:[.!?…:;](?=\s)|\n))\s*/.exec(rest);
    if (!m) break;
    if (m[1]!.trim()) done.push(m[1]!.trim());
    rest = rest.slice(m[0].length);
  }
  return [done, rest];
}

/** say играет одну фразу и зовёт done, когда она прозвучала; возвращает «оборвать». */
export function phraseMouth(on: Speaking, say: (phrase: string, done: () => void) => () => void): Mouth {
  let buf = "", queue: string[] = [], cut: (() => void) | null = null;
  const next = () => {
    if (cut) return;
    const phrase = queue.shift();
    if (phrase === undefined) return on.idle();
    cut = say(phrase, () => {
      cut = null;
      on.spoken(phrase);
      next();
    });
  };
  const hush = () => {
    queue = [];
    buf = "";
    const stop = cut;
    cut = null;
    stop?.();
  };
  return {
    add(text) {
      const [done, rest] = phrases(buf + text);
      buf = rest;
      queue.push(...done);
      if (done.length) next();
    },
    end() {
      if (!buf.trim()) return;
      queue.push(buf.trim());
      buf = "";
      next();
    },
    hush,
    stop: hush,
  };
}
