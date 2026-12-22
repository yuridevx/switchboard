// Случаи смены по одному: node cases.mjs <случай> <A> <B>
import { HAR, open, rnd, log, one, ctxOf, sleep, call, must, picture } from "./lib.mjs";
const [kind, a, b] = process.argv.slice(2), tag = rnd(3), word = "квант" + rnd(2), pair = `${a}→${b}`;
const ASK = "Без инструментов, строго одной строкой JSON: {\"слово\": кодовое слово этого разговора, \"команды\": сколько раз в этом разговоре выполнялась команда с log.txt, \"последняя\": о чём было моё предыдущее сообщение}. Чего не знаешь — null.";
const s = await open(`swc-${kind}-${a}-${b}-${tag}`, HAR[a], kind === "question" ? {} : {});
const L = (o) => log({ probe: kind, pair, tag, ...o });
const R = (t) => ({ text: one(t.text, 200), word: !!t.text?.includes(word), end: t.end?.stop ?? t, why: t.end?.why, harness: t.harness, ctx: ctxOf(t.usage), calls: t.calls?.length, ms: t.ms });
const TELL = `Кодовое слово этого разговора: ${word}. Выполни одну команду оболочки: echo раз >> log.txt. Ответь: готово.`;
try {
  if (kind === "long") { // история длиннее предела вложения: ~4×80 тыс. знаков
    await s.turn(TELL);
    const fill = (n) => Array.from({ length: 1300 }, (_, i) => `строка ${n}.${i}: груз ${rnd(3)} стоит на складе ${i % 17}`).join("\n");
    for (let n = 1; n <= 5; n++) { const t = await s.turn(`Данные, часть ${n}. Прочти и ответь «принято».\n${fill(n)}`); if (t.end?.stop !== "done") L({ fill: n, ...R(t) }); }
    const m = await s.move(HAR[b]); L({ move: m });
    if (!m.refused) { const t = await s.turn(ASK); L(R(t)); }
  }
  if (kind === "compact") { // сжатие до смены
    await s.turn(TELL); await s.turn("Перечисли десять фактов о морских портах, по строке.");
    const c = await s.act("compact"); await sleep(4000); await s.idle(); await sleep(2000);
    const marks = (await s.raw()).filter((r) => r.kind === "mark" && r.what === "compact").map((r) => ({ size: r.size, text: r.text?.length ?? 0 }));
    const m = await s.move(HAR[b]); const t = await s.turn(ASK); L({ compact: c.ok, marks, move: m, ...R(t) });
  }
  if (kind === "mid") { // смена посреди хода с новым сообщением вслед
    await s.turn(TELL);
    const p = s.turn("Выполни команду оболочки: sleep 25; echo конец. Потом ответь: дождался."); await sleep(8000);
    const st = (await s.row()).state, m = await s.move(HAR[b]), q = s.turn(ASK), later = (await s.row()).later;
    const t1 = await p, t2 = await q; await s.idle(); const now = await s.row();
    L({ state: st, move: m, later, first: R(t1), next: R(t2), model: now.spec.model, turns: (await s.raw()).filter((r) => r.kind === "mark").map((r) => r.what + (r.harness ?? "")) });
    const t3 = await s.turn(ASK); L({ step: "третий ход", ...R(t3) });
  }
  if (kind === "stopped") { await s.turn(TELL); await must("session.stop", { to: s.cs }); const m = await s.move(HAR[b]); await must("session.start", { to: s.cs }); await s.idle(); const t = await s.turn(ASK); L({ move: m, ...R(t) }); }
  if (kind === "bg") { // фоновая работа и смена у свободной сессии
    await s.turn(TELL);
    const t0 = await s.turn("Запусти командой оболочки в фоне (не жди её конца): sleep 40 && echo фон >> bg.txt. Сразу ответь: запустил."); await s.idle();
    const row = await s.row(), m = await s.move(HAR[b]); await sleep(1000); const later = (await s.row()).later;
    const t = await s.turn(ASK); await sleep(50000); L({ start: R(t0), tasks: row.running ?? row.tasks, move: m, later, ...R(t), bgfile: (await s.file("bg.txt")).trim(), marks: (await s.raw()).slice(-6).map((r) => r.kind + ":" + (r.what ?? r.stop ?? "") + one(r.text, 60)) });
  }
  if (kind === "question") { // вопрос человеку висит, смена
    await s.turn(TELL);
    const p = s.turn("Задай мне вопрос инструментом вопросов человеку (AskUserQuestion, request_user_input или ask_question): «Какой цвет?» с вариантами «красный» и «синий». Дождись ответа и назови его.", {}, 200000);
    let x; for (let i = 0; i < 20; i++) { await sleep(2000); x = await s.row(); if (x.state === "waiting") break; if (x.state === "idle") break; }
    const m = await s.move(HAR[b]); const later = (await s.row()).later; const q = s.turn(ASK, {}, 60000); await sleep(3000);
    const t2 = await q; const row = await s.row(); L({ state: x.state, ask: x.ask, move: m, later, next: R(t2), after: row.state });
  }
  if (kind === "back") { // туда и сразу обратно без хода
    await s.turn(TELL); const m1 = await s.move(HAR[b]); const m2 = await s.move(HAR[a]); const t = await s.turn(ASK); L({ m1: m1.refused ?? m1.ms, m2: m2.refused ?? m2.ms, ...R(t) });
  }
  if (kind === "squeeze") { // смена, и сразу сжать — до первого сообщения
    await s.turn(TELL); const m = await s.move(HAR[b]); const c = await s.act("compact"); await sleep(5000); await s.idle(); const t = await s.turn(ASK); L({ move: m.ms, compact: c.ok ? "ok" : c.error?.why, ...R(t) });
  }
  if (kind === "work") { // ход с многими вызовами, потом смена: размер разговора
    await s.turn(TELL); const t0 = await s.turn("Выполни по очереди, отдельными вызовами оболочки, 14 команд: echo 1, echo 2, … echo 14. Ничего не объединяй. В конце ответь: всё."); const row = await s.row();
    const m = await s.move(HAR[b]); const t = m.refused ? {} : await s.turn(ASK); L({ sum: ctxOf(t0.usage), usage: t0.usage, cache: row.cache, fill: (await s.act("contextUsage")).result, move: m, ...R(t) });
  }
  if (kind === "effort") { // усилие и настройки, которых у новой нет
    const e = await s.move({ effort: "max" }); const m = await s.move(HAR[b]); const m2 = m.refused ? await s.move({ ...HAR[b], effort: null }) : undefined; const st = await s.move({ mode: "plan" }); const row = await s.row(); const t = await s.turn("Выполни команду оболочки: echo план >> plan.txt. Ответь: готово.", {}, 60000);
    L({ effort: e, move: m, move2: m2, plan: st, mode: row.spec.mode, state: (await s.row()).state, file: (await s.file("plan.txt")).trim(), ...R(t) });
  }
  if (kind === "pend") { // файл приложен, модель не открывала; смена; просим открыть
    const pic = await picture(); await s.turn(`Кодовое слово: ${word}. Приложен файл, ничего с ним не делай. Ответь: принял.`, { files: [pic.file] }); const m = await s.move(HAR[b]);
    const t = await s.turn("Открой файл, который я приложил раньше, и назови число на картинке. Не ищи по диску: если не знаешь пути — так и скажи."); L({ pic: pic.n, ok: !!t.text?.includes(pic.n), ...R(t), what: t.calls });
  }
} catch (e) { L({ error: e.message }); } finally { if (!process.env.KEEP) await s.remove(); }
process.exit(0);
