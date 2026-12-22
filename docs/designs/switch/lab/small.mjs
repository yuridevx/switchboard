// Меньшее окно: node small.mjs work|fill <ключ/модель> <ключ/модель> [частей]
import { open, rnd, log, one, ctxOf, sleep } from "./lib.mjs";
const [kind, from, to, parts = "8"] = process.argv.slice(2), d = (s) => ({ key: s.slice(0, s.indexOf("/")), model: s.slice(s.indexOf("/") + 1) });
const tag = rnd(3), word = "квант" + rnd(2), s = await open(`sws-${kind}-${tag}`, d(from)), L = (o) => log({ probe: "small-" + kind, pair: `${from}→${to}`, tag, ...o });
try {
  await s.turn(`Кодовое слово этого разговора: ${word}. Ответь: готово.`);
  if (kind === "work") for (let i = 0; i < 2; i++) await s.turn("Выполни по очереди, отдельными вызовами оболочки, 16 команд: echo 1, echo 2, … echo 16. Ничего не объединяй. В конце ответь: всё.");
  else for (let n = 1; n <= +parts; n++) { const t = await s.turn(`Данные, часть ${n}. Прочти и ответь «принято».\n${Array.from({ length: 1300 }, (_, i) => `строка ${n}.${i}: груз ${rnd(3)} стоит на складе ${i % 17}`).join("\n")}`); if (t.end?.stop !== "done") L({ fill: n, end: t.end ?? t }); }
  const fill = (await s.act("contextUsage")).result, row = await s.row(), t0 = Date.now(), m = await s.move(d(to));
  L({ true: fill?.used, shown: row.cache?.size, move: m });
  const t = await s.turn(`Без инструментов: какое кодовое слово этого разговора?`);
  const x = await s.idle();
  L({ text: one(t.text, 120), ok: !!t.text?.includes(word), end: t.end?.stop ?? t, why: t.end?.why, model: t.model, doc: x.spec.model, took: Date.now() - t0, marks: (await s.raw()).filter((r) => r.kind === "mark").map((r) => `${r.what}:${r.size ?? ""}`), j: (await s.journal()).filter((l) => /switch|squeeze|move|compact|late/.test(l.msg)).map((l) => l.msg + " " + one(l.why ?? l.text, 200)) });
  const t2 = await s.turn("Ответь одним словом: на месте?"); L({ second: one(t2.text, 60), model: t2.model, end: t2.end?.stop ?? t2 });
} catch (e) { L({ error: e.message }); } finally { await s.remove(); }
process.exit(0);
