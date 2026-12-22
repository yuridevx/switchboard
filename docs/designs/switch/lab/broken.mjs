// После отказа в смене: живы ли следующие ходы на прежней модели
import { open, rnd, log, one, sleep } from "./lib.mjs";
const [src, parts = "0"] = process.argv.slice(2), d = (s) => ({ key: s.slice(0, s.indexOf("/")), model: s.slice(s.indexOf("/") + 1) }), tag = rnd(3), s = await open(`swb-${tag}`, d(src));
if (+parts) for (let n = 1; n <= +parts; n++) await s.turn(`Данные, часть ${n}. Прочти и ответь «принято».\n${Array.from({ length: 1300 }, (_, i) => `строка ${n}.${i}: груз ${rnd(3)} стоит на складе ${i % 17}`).join("\n")}`);
else await s.turn("Выполни по очереди, отдельными вызовами оболочки, 20 команд: echo 1, echo 2, … echo 20. Ничего не объединяй. В конце ответь: всё.");
const m = await s.move(d("chatgpt/gpt-6.3-astra"));
const go = async () => { const t = await s.turn("Ответь: на месте.", {}, 90000); return (t.end?.stop ?? JSON.stringify(t)) + " " + one(t.end?.why ?? t.text, 80); };
const turns = [await go()]; const nb = await open(`swn-${tag}`, d("claude/claude-haiku-5-5")); turns.push("сосед открыт", await go(), await go()); await nb.remove();
const r = await s.act("restart"); await sleep(10000); await s.idle(); const after = await go();
log({ probe: "broken", src, tag, m: one(m.refused ?? JSON.stringify(m), 140), turns, restart: r.ok, after });
await s.remove(); process.exit(0);
