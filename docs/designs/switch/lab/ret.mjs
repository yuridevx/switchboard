// Возврат на прежний харнес: своя память (новый процесс, resume) + записи «что было без тебя» текстом
import { HAR, open, rnd, log, one, picture, ctxOf, sleep } from "./lib.mjs";
const [a, n = "2"] = process.argv.slice(2);
await Promise.all(Array.from({ length: +n }, async () => {
  const tag = rnd(3), word = "квант" + rnd(2), city = "порт" + rnd(2), pic = await picture(), s = await open(`swr-${a}-${tag}`, HAR[a]);
  try {
    await s.turn(`Кодовое слово: ${word}. На картинке число: открой её, запомни, вслух не называй. Ответь: готово.`, { files: [pic.file] });
    await s.act("restart"); await sleep(8000); await s.idle();
    const t = await s.turn(`Пока тебя не было, этот разговор вела другая модель. Вот его записи с места, где ты остановилась; сделанное в них сделано.\n\n[человек] Запомни город: ${city}. Ответь: запомнил.\n[другая модель] запомнил\n\nКонец записи. Дальше — новое сообщение: ответь на него.\n\nБез инструментов, строго одной строкой JSON: {"слово": кодовое слово, "город": город, "картинка": число на картинке}.`);
    log({ probe: "return", a, tag, word: !!t.text?.includes(word), city: !!t.text?.includes(city), picture: !!t.text?.includes(pic.n), text: one(t.text, 140), ctx: ctxOf(t.usage) });
  } catch (e) { log({ probe: "return", a, error: e.message }); } finally { await s.remove(); }
}));
process.exit(0);
