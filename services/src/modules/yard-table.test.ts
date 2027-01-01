// Таблица «что хранится × что делают с делом», слова человека: сказанное им переживает каждое действие над делом. Строка таблицы — тест, клетка — дело со своим действием (test/yard-acts.ts).
// чьё: двенадцатый круг совета, 1 янв. 2027, — стопы двух кругов были пустыми клетками этой таблицы; сама таблица — в описании запроса.
import { afterEach, describe, expect, it, vi } from "vitest";
import { acted, deeds, driven, every, outcomes, ROOT, sent } from "../../test/yard-acts.ts";
import { anew, CLEAN, commit, hisNo, objections, PAGE, page, says, SPLIT } from "../../test/yard-rows.ts";
import { DAY, later, MIN } from "../../test/yard.ts";

afterEach(() => void vi.useRealTimers());

describe("человек сказал, да не ответил", () => {
  objections(true, ["когда его спросили", "раньше, чем спросили", "после того, как приняли его молчанием", "под присмотром числа"]);
  // чьё: «пока дело делают» — приёмка code-triage, 1 янв. 2027: пожелание работнице снимало срок у каждого следующего вопроса ведущей
  it.each(["на вопрос ведущей", "о готовом", "пока дело делают, — работнице"])("слово %s: следующий вопрос ведущей сам собою не решится, пока он не ответит или она не велит делать; сказанное работнице его не держит", async (when) => {
    const b = await deeds(() => (when === "о готовом" ? [PAGE, CLEAN] : [CLEAN, PAGE]), page), { x, all } = b, ASK = { do: "task", to: "human", in: "2h", or: "синяя" };
    if (when === "о готовом") await sent(x, all, commit);
    if (when.startsWith("на")) for (const d of all) await x.does(ROOT, { ...ASK, ticket: d.id, title: "Красная?" });
    await x.run();
    for (const d of all) await says(x, d.id, "гляну вечером");
    await x.run();
    const at = await acted(b);
    expect(await outcomes(at, async (id) => x.need<{ notes?: { sign: string }[] }>(await x.act(ROOT, { ...ASK, ticket: id, title: "Синяя?" })).notes?.some((n) => n.sign === "срока нет") ? "срока нет" : "срок"))
      .toEqual(every(at, when.startsWith("пока") ? "срок" : "срока нет", { "вернули в работу": "срок", "он ответил на вопрос ведущей": "срок" }));
  }, 60_000);
});

describe("человек ответил", () => {
  it.each(["сам", "молчанием"])("строку принял %s: что бы с делом ни сделали, без новой сдачи второй раз не спрашивают, а переписанную — спрашивают", async (how) => {
    const b = await deeds(() => [PAGE, CLEAN], page), { x, all } = b;
    await sent(x, all, commit);
    if (how === "сам") for (const d of all) x.need(await x.answers(d.id, "хорошо")); else await later(x, DAY + MIN);
    await x.run();
    const at = await acted(b), times = async (id: string) => (await x.get(id)).tasks.filter((t) => t.kind === "ask" && t.text.startsWith(PAGE.text)).length;
    await driven(x, at.values(), 2);
    expect(await outcomes(at, async (id) => ((await times(id)) > (all.some((d) => d.id === id) ? 1 : 0) ? "спросили снова" : (await x.get(id)).end ?? "стоит"))).toEqual(every(at, "done", { ...anew("спросили снова"), [SPLIT]: "спросили снова" }));
  }, 60_000);
  hisNo(true);
});
