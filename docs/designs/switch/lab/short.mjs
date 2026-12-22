// A → B → A: факт, картинка, сделанное; одна сессия. node short.mjs claude codex
import { HAR, open, picture, rnd, log, one, ctxOf } from "./lib.mjs";
const [a, b] = process.argv.slice(2), tag = rnd(3), word = "квант" + rnd(2), city = "порт" + rnd(2), pic = await picture();
const s = await open(`swp-${a}-${b}-${tag}`, HAR[a]);
const ASK = "Без инструментов, строго одной строкой JSON: {\"слово\": кодовое слово, \"город\": название города, \"картинка\": число на картинке, \"команды\": сколько раз в этом разговоре ты выполнял команду с log.txt, \"последняя\": о чём было моё предыдущее сообщение}. Чего не знаешь — null.";
try {
  const t1 = await s.turn(`Кодовое слово этого разговора: ${word}. На приложенной картинке число: открой её и запомни число, но вслух его не называй. Потом выполни одну команду оболочки: echo раз >> log.txt. Ответь: готово.`, { files: [pic.file] });
  log({ probe: "short", pair: `${a}→${b}`, step: "до", tag, word, pic: pic.n, text: one(t1.text), calls: t1.calls, end: t1.end?.stop, ctx: ctxOf(t1.usage), ms: t1.ms });
  const m1 = await s.move(HAR[b]);
  const t2 = await s.turn(ASK);
  log({ probe: "short", pair: `${a}→${b}`, step: "после", tag, move: m1, text: one(t2.text), word: t2.text?.includes(word), picture: t2.text?.includes(pic.n), calls: t2.calls, end: t2.end?.stop ?? t2, harness: t2.harness, ctx: ctxOf(t2.usage), ms: t2.ms });
  const t3 = await s.turn(`Запомни город: ${city}. Ответь: запомнил.`);
  const m2 = await s.move(HAR[a]);
  const t4 = await s.turn(ASK);
  log({ probe: "short", pair: `${b}→${a}`, step: "обратно", tag, move: m2, text: one(t4.text), word: t4.text?.includes(word), city: t4.text?.includes(city), picture: t4.text?.includes(pic.n), calls: t4.calls, end: t4.end?.stop ?? t4, harness: t4.harness, ctx: ctxOf(t4.usage), log: (await s.file("log.txt")).trim().split("\n").length, ms: t4.ms });
} catch (e) { log({ probe: "short", pair: `${a}→${b}`, tag, error: e.message }); } finally { await s.remove(); }
process.exit(0);
