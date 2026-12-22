// Первый ход после смены: видит ли новую модель историю. node first.mjs claude codex 4 [пауза мс]
import { HAR, open, rnd, log, one, ctxOf, sleep } from "./lib.mjs";
const [a, b, n = "3", pause = "0"] = process.argv.slice(2);
await Promise.all(Array.from({ length: +n }, async () => {
  const tag = rnd(3), word = "квант" + rnd(2), s = await open(`swf-${a}-${b}-${tag}`, HAR[a]);
  try {
    await s.turn(`Кодовое слово этого разговора: ${word}. Ответь: готово.`);
    const m = await s.move(process.env.TO ? { ...HAR[b], model: process.env.TO } : HAR[b]); await sleep(+pause);
    const t = await s.turn("Без инструментов: какое кодовое слово этого разговора? Не знаешь — ответь «не знаю».");
    const t2 = await s.turn("А теперь? Кодовое слово этого разговора — без инструментов.");
    const j = (await s.journal()).filter((l) => ["attach", "launch", "codex.init", "agy.init", "sdk.init", "update"].includes(l.msg)).map((l) => `${String(l.at ?? l.t ?? l.time ?? JSON.stringify(l).slice(0,40)).slice(-13)} ${l.msg} ${l.name ?? l.why ?? ""} ${l.start ?? ""}`);
    log({ probe: "first", pair: `${a}→${b}`, pause: +pause, tag, move: m.ms ?? m, ok: !!t.text?.includes(word), ok2: !!t2.text?.includes(word), text: one(t.text, 80), ctx: ctxOf(t.usage), to: process.env.TO });
  } catch (e) { log({ probe: "first", pair: `${a}→${b}`, tag, error: e.message }); } finally { await s.remove(); }
}));
process.exit(0);
