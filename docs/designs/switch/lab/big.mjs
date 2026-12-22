// Сколько знаков харнес примет одним вложением: node big.mjs <ключ> <модель> <тыс. знаков>
import { open, rnd, log, one, ctxOf } from "./lib.mjs";
const [key, model, k] = process.argv.slice(2), tag = rnd(3), a = "квант" + rnd(2), b = "порт" + rnd(2), s = await open(`swbig-${tag}`, { key, model });
const line = (i) => `[ты] строка ${i}: груз ${rnd(3)} стоит на складе ${i % 17}`; let body = []; for (let n = 0, i = 0; n < +k * 1000; i++) { const l = line(i); n += l.length + 1; body.push(l); }
body.splice(1, 0, `[человек] Кодовое слово этого разговора: ${a}.`); body.splice(-2, 0, `[человек] Город: ${b}.`);
const t = await s.turn(`Это твой разговор до этого места.\n\n${body.join("\n")}\n\nКонец записи. Дальше — новое сообщение: ответь на него.\n\nБез инструментов, одной строкой: кодовое слово и город этого разговора.`, {}, 400000);
log({ probe: "big", key, model, k: +k, head: !!t.text?.includes(a), tail: !!t.text?.includes(b), end: t.end?.stop ?? t, why: one(t.end?.why, 160), ctx: ctxOf(t.usage), ms: t.ms, text: one(t.text, 90) });
await s.remove(); process.exit(0);
