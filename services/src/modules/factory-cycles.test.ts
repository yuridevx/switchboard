// Эталоны «Фабрики»: циклы работ в определении проекта — тема (правило входа с циклом), этапы и их исполнители, проверка определения.
import { describe, expect, it } from "vitest";
import type { Ticket } from "@sb/protocol";
import { appliedFleet } from "../../test/factory.ts";
import type { Stand } from "../../test/stand.ts";
import { drop } from "./clock/clock.ts";

const POST = (extra: Record<string, unknown> = {}) => ({ at: "@laptop", cwd: "~/work/post", key: "claude", model: "claude-opus-5-5", for: "1d", ...extra });
const MEASURE = { at: "@laptop", run: "node measure.mjs red-main --since {since}", for: "60s" };
/** Определение проекта «site» по образцу дизайна: цикл кода с советом и мерой-командой, цикл с оценкой по рубрике; темы tests и dups. */
const DEF = {
  project: "site", places: [{ path: "code", title: "Код" }, { path: "code/host", title: "Host" }],
  posts: { dev: POST(), analyst: POST(), neon: POST(), astra: POST(), fable: POST(), coders: POST({ lineRoot: "code" }) },
  cycles: {
    code: { title: "Цикл кода", rounds: 3, stages: [
      { name: "find", title: "Поиск проблем", post: "dev", text: "Сведи симптомы к причинам." },
      { name: "design", post: "dev" },
      { name: "agree", council: { posts: ["neon", "astra", "fable"], pass: 2 }, back: "design", text: "Решает ли дизайн причину?" },
      { name: "gate", check: { at: "@laptop", run: "node gate.mjs", for: "30s" }, in: "10m" },
      { name: "check", check: true, in: "1h", wait: "3d", back: "find" },
    ] },
    judge: { rounds: 2, stages: [{ name: "do", post: "dev" }, { name: "check", post: "analyst", back: "do" }] },
  },
  on: [
    // мера темы без срока: её запускает этап check: true
    { name: "tests", title: "Работа: тесты", cycle: "code", text: "Красные запуски главной ветки.", check: MEASURE },
    { name: "dups", cycle: "judge", cron: "0 6 * * 1", text: "Число групп мажорных дубликатов. Цель: 0." },
    { name: "plain", to: "dev" },
  ],
};
const all = async (s: Stand) => ((await s.ask("ticket.list", { project: "site" })).result as { tickets: Ticket[] }).tickets;
const one = async (s: Stand, id: string) => ((await s.ask("ticket.list", { ticket: id })).result as { tickets: Ticket[] }).tickets[0]!;
async function finish(s: Stand) {
  for (const t of await all(s)) if (t.state !== "done") await s.ask("ticket.set", { ticket: t.id, drop: true });
  await drop(s.env, s.fleet, { prefix: "factory/site/" });
}
/** Применить определение с правкой и вернуть слова отказа. */
async function refusal(patch: (def: typeof DEF) => unknown): Promise<string> {
  const { s, file } = await appliedFleet({ project: "site" });
  file.text = JSON.stringify(patch(structuredClone(DEF)));
  file.sha = "c2";
  const r = await s.ask("factory.apply", { project: "site", repo: "team/roles" });
  expect(r).toMatchObject({ ok: false, error: "bad_factory" });
  await finish(s);
  return r.why!;
}

describe("фабрика: циклы работ в определении", () => {
  // эталон 77 — чьё: слово пользователя 4 дек. (дизайн «работа — тема одним циклом»: «да на все, режь на тикеты»)
  it("77 · тема — правило с циклом: событие заводит работу на первом этапе, круг 1, у поста этапа; следующее событие — заметка; чужой ключ — отказ; строка списка несёт этап и круг", async () => {
    const { s } = await appliedFleet(DEF);
    const before = Date.now();
    const made = await s.ask("ticket.new", { project: "site", on: "tests", text: "упал шаг «молнии»" });
    expect(made).toMatchObject({ ok: true });
    const id = (made.result as { id: string }).id;
    const t = await one(s, id);
    expect(t).toMatchObject({ on: "tests", key: "tests", to: "dev", state: "work", session: "dev@laptop", stage: "find", round: 1, title: "Работа: тесты" });
    expect(t.entered).toBeGreaterThanOrEqual(before);
    // второе событие темы — заметкой в открытую работу: второго тикета нет
    expect(await s.ask("ticket.new", { project: "site", on: "tests", text: "упал шаг Ф23" })).toMatchObject({ ok: true, result: { id } });
    expect((await one(s, id)).notes!.map((n) => n.text)).toContain("упал шаг Ф23");
    // чужой ключ события у темы — отказ: открытая работа темы одна
    const foreign = await s.ask("ticket.new", { project: "site", on: "tests", key: "lightning", text: "упал шаг" });
    expect(foreign).toMatchObject({ ok: false, error: "bad_input" });
    expect(foreign.why).toContain("у темы tests своего key нет");
    // короткая строка списка несёт этап и круг; у тикета без цикла их нет
    const plain = ((await s.ask("ticket.new", { project: "site", on: "plain", key: "any" })).result as { id: string }).id;
    const rows = await all(s);
    expect(rows.filter((x) => x.on === "tests")).toHaveLength(1);
    expect(rows.find((x) => x.id === id)).toMatchObject({ stage: "find", round: 1 });
    expect(rows.find((x) => x.id === plain)).not.toHaveProperty("stage");
    // этап возврата называют только рядом с «вернул»
    expect(await s.ask("ticket.set", { ticket: id, stage: "find", note: "мимо" })).toMatchObject({ ok: false, error: "bad_input" });
    await finish(s);
  });

  // эталон 78 — чьё: слово пользователя 4 дек. (дизайн «работа — тема одним циклом», эталон проверки определения)
  it("78 · битый цикл не применяется, отказ называет место: тема с to и cycle, back вперёд, последний этап со своей командой, судья ведёт другой этап", async () => {
    expect(await refusal((d) => ((d.on[0] as Record<string, unknown>).to = "dev", d))).toContain("on[0]: у правила ровно одно из to и cycle");
    expect(await refusal((d) => ((d.cycles.code.stages[1] as Record<string, unknown>).back = "agree", d))).toContain("cycles.code.stages[1].back: этап возврата agree — не более ранний этап цикла");
    expect(await refusal((d) => ((d.cycles.code.stages[4] as Record<string, unknown>).check = { at: "@laptop", run: "node own.mjs", for: "30s" }, d))).toContain("cycles.code.stages[4].check: последний этап — мера темы");
    expect(await refusal((d) => ((d.cycles.judge.stages[0] as Record<string, unknown>).post = "analyst", d))).toContain("cycles.judge.stages[0]: пост analyst ведёт последний этап цикла — судья не автор");
    // судья — и каждый пост совета последнего этапа
    expect(await refusal((d) => (((d.cycles.judge.stages[1] as Record<string, unknown>) = { name: "check", council: { posts: ["analyst", "dev"], pass: 1 } }), d))).toContain("cycles.judge.stages[0]: пост dev ведёт последний этап цикла");
  });

  // эталон 79 — чьё: слово пользователя 4 дек. (дизайн «работа — тема одним циклом», раздел «Определение»: проверка определения)
  it("79 · проверка определения называет все ошибки цикла разом: исполнитель, имя этапа, посты, выдержка, мера и ключ темы", async () => {
    const why = await refusal((d) => ({
      ...d,
      cycles: {
        ...d.cycles,
        bad: { rounds: 1, stages: [
          { name: "a", post: "dev", check: true },
          { name: "a" },
          { name: "b", post: "nowhere", in: "1h" },
          { name: "c", post: "coders" },
          { name: "d", council: { posts: ["neon", "ghost"], pass: 3 } },
          { name: "e", check: { at: "@nowhere", run: "node gate.mjs", for: "5m" }, wait: "1h" },
          { name: "f", check: true, in: "2h", wait: "1h" },
        ] },
      },
      on: [
        { name: "tests", cycle: "code" },
        { name: "dups", cycle: "judge", check: MEASURE },
        { name: "lost", cycle: "nowhere" },
        { name: "seen", cycle: "judge", when: "done" },
        { name: "keyed", cycle: "judge", key: "own" },
        { name: "none" },
        { name: "late", to: "dev", check: MEASURE },
      ],
    }));
    for (const part of [
      "cycles.bad.stages[0]: у этапа ровно один исполнитель", "cycles.bad.stages[1]: у этапа ровно один исполнитель", "cycles.bad.stages[1].name: этап a уже есть",
      "cycles.bad.stages[2].post: поста nowhere нет в posts", "cycles.bad.stages[2]: in и wait бывают у этапа-проверки", "cycles.bad.stages[3].post: у поста coders корень линий",
      "cycles.bad.stages[4].council.posts: поста ghost нет в posts", "cycles.bad.stages[4].council.pass: порог больше числа постов совета",
      "cycles.bad.stages[5].check.at: машины nowhere нет", "cycles.bad.stages[5].check.for: предел проверки — не больше 90s", "cycles.bad.stages[5].wait: предел ожидания бывает только с in",
      "cycles.bad.stages[6].wait: предел ожидания — не меньше in",
      "on[0].check: в цикле code есть этап check: true — теме нужна мера", "on[1].check: check темы — её мера, а в цикле judge нет этапа check: true", "on[2].cycle: цикла nowhere нет в cycles",
      "on[3]: у темы — правила с cycle — события работы when нет", "on[4].key: у темы своего ключа события нет", "on[5]: у правила ровно одно из to и cycle", "on[6].check: проверка бывает у правила со сроком",
    ]) expect(why).toContain(part);
  });

  // эталон 90 — чьё: находка совета о проде 4 дек. (открытая работа темы одна и при одновременных событиях)
  it("90 · два одновременных первых события правила и ключа — один тикет: второе ложится в него заметкой, у темы — в ту же работу", async () => {
    const { s } = await appliedFleet(DEF);
    for (const [on, key] of [["tests", undefined], ["plain", "same"]] as const) {
      const got = await Promise.all(["первое", "второе"].map((text) => s.ask("ticket.new", { project: "site", on, ...(key ? { key } : {}), text })));
      for (const r of got) expect(r).toMatchObject({ ok: true });
      const open = (await all(s)).filter((t) => t.on === on && t.state !== "done");
      expect(open).toHaveLength(1);
      // оба события отвечают номером одной работы; текст проигравшего — её заметка
      expect(got.map((r) => (r.result as { id: string }).id)).toEqual([open[0]!.id, open[0]!.id]);
      const t = await one(s, open[0]!.id);
      expect(["первое", "второе"].filter((text) => t.text?.includes(text) || t.notes?.some((n) => n.text === text))).toHaveLength(2);
    }
    await finish(s);
  });
});
