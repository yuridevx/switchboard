// Эталоны «Фабрики»: работа темы идёт по этапам цикла — «вперёд» и «назад» у этапа-роли, круги и их предел, возврат внутри этапа,
// осиротевшая работа; этап-проверка — мера по часам стенда: три исхода, {since}, отыгрыш с пределом; срок темы запускает её меру.
import { describe, expect, it } from "vitest";
import { fail, type FactoryState, ok, type Reply, type Ticket } from "@sb/protocol";
import type { Outside } from "../env.ts";
import { appliedFleet } from "../../test/factory.ts";
import { fire, type Stand } from "../../test/stand.ts";
import { drop, list } from "./clock/clock.ts";
import { event as raised } from "./factory/factory.ts";

const POST = (extra: Record<string, unknown> = {}) => ({ at: "@laptop", cwd: "~/work/post", key: "claude", model: "claude-opus-5-5", for: "1d", ...extra });
const MEASURE = { at: "@laptop", run: "node measure.mjs red-main --since {since}", for: "60s" };
const HOUR = 3_600_000;
/** Определение проекта «site»: цикл ролей work (поиск и код — пост dev, приёмка — analyst) и цикл code с шлюзом и мерой-командой. */
const DEF = {
  project: "site",
  posts: { dev: POST(), analyst: POST(), coders: POST(), eye: POST() },
  cycles: {
    work: { rounds: 3, stages: [
      { name: "find", title: "Поиск проблем", post: "dev", text: "Сведи симптомы к причинам." },
      { name: "build", title: "Код кусками", post: "dev", back: "find" },
      { name: "accept", post: "analyst", back: "build" },
    ] },
    code: { rounds: 2, stages: [
      { name: "do", post: "dev" },
      { name: "gate", check: { at: "@laptop", run: "node gate.mjs", for: "30s" }, in: "1m" },
      { name: "check", check: true, in: "1h", wait: "3h", back: "do" },
    ] },
  },
  on: [
    { name: "dups", title: "Работа: дубликаты", cycle: "work", text: "Число групп мажорных дубликатов." },
    { name: "tests", title: "Работа: тесты", cycle: "code", every: "6h", check: MEASURE },
  ] as Record<string, unknown>[],
};
const def = (patch: (d: typeof DEF) => void = () => {}) => {
  const d = structuredClone(DEF);
  patch(d);
  return d;
};
const sent = (s: Stand, type: string) => s.seen.delivered.filter((f) => f.type === type);
const gives = (s: Stand, id: string) => sent(s, "work.give").filter((g) => g.ticket === id);
const runs = (s: Stand) => sent(s, "shell.run").map((f) => f.script as string);
const one = async (s: Stand, id: string) => ((await s.ask("ticket.list", { ticket: id })).result as { tickets: Ticket[] }).tickets[0]!;
const outside = (s: Stand): Outside => ({ platform: s.platform, fetch: s.deps.fetch!, log: { info() {}, warn() {}, error() {}, with() { return this; } } as never });
const as = (s: Stand, callsign: string, type: string, fields: Record<string, unknown>) => s.ask(type, fields, "klaptop", callsign);
/** Правка тикета сессией; «сдал» с заметками, которых она не видела, повторяется один раз — как после отказа unread. */
async function set(s: Stand, callsign: string, ticket: string, fields: Record<string, unknown>): Promise<Reply> {
  const r = await as(s, callsign, "ticket.set", { ticket, ...fields });
  return !r.ok && r.error === "unread" ? as(s, callsign, "ticket.set", { ticket, ...fields }) : r;
}
const event = async (s: Stand, on: string, text: string) => ((await s.ask("ticket.new", { project: "site", on, text })).result as { id: string }).id;
/** Работа темы с оценкой, доведённая до первого этапа: она начинается с суда, круг 0; судья вернул её на find — круг 1. */
async function work(s: Stand, on: string, text: string): Promise<string> {
  const w = await event(s, on, text);
  expect(await one(s, w)).toMatchObject({ state: "work", session: "analyst@laptop", stage: "accept", round: 0 });
  expect(await set(s, "analyst@laptop", w, { verdict: "back", stage: "find", note: "Мера: 1" })).toMatchObject({ ok: true });
  return w;
}
/** Открытые тикеты-голоса совета, старшие первыми. */
const votes = async (s: Stand) => ((await s.ask("ticket.list", { project: "site" })).result as { tickets: Ticket[] }).tickets.filter((t) => t.title.startsWith("Голос:") && t.state !== "done").reverse();
/** Машина отвечает на запуск команды: код выхода и вывод. */
function checks(s: Stand, code: number, out = ""): void {
  s.state.answer = (f) => (f.id ? ok(f.id, f.type === "shell.run" ? { run: "r1", state: code ? "failed" : "done", code, out, started: 1, ms: 840 } : { got: f.type }) : null);
}
const tick = (s: Stand, at: number) => fire(s.env, s.fleet, outside(s), at);
/** Срок меры работы на часах: когда служба запустит команду этапа-проверки. */
const due = async (s: Stand, id: string) => (await list(s.env, s.fleet, `factory/site/stage/${id.split("-")[1]}`))[0]?.at;
/** Сработать по сроку правила входа. */
async function ring(s: Stand, rule: string): Promise<void> {
  const at = ((await s.ask("factory.get", { project: "site" })).result as { factory: FactoryState }).factory.next[rule]!;
  expect(await tick(s, at)).toBeGreaterThan(0);
}
async function finish(s: Stand) {
  for (const t of ((await s.ask("ticket.list", { project: "site" })).result as { tickets: Ticket[] }).tickets) if (t.state !== "done") await s.ask("ticket.set", { ticket: t.id, drop: true });
  await drop(s.env, s.fleet, { prefix: "factory/site/" });
}

describe("фабрика: работа темы идёт по этапам цикла", () => {
  // эталон 80 — чьё: слово пользователя 4 дек. (дизайн «работа — тема одним циклом»: «да на все, режь на тикеты»)
  it("80 · «сдал» роли — следующий этап: тот же пост — та же сессия, другой — его очередь, последний — закрыта; сон на кусках и итог первого куска — тот же этап; выдача называет этап, круг, задание и итог прошлого", async () => {
    const { s } = await appliedFleet(def());
    const w = await work(s, "dups", "дубль разбора ключа в двух модулях");
    expect(await one(s, w)).toMatchObject({ state: "work", to: "dev", session: "dev@laptop", stage: "find", round: 1 });
    expect(gives(s, w).at(-1)!.text).toContain("Этап 1 из 3 — Поиск проблем (find), круг 1 из 3.\nСведи симптомы к причинам.");
    await event(s, "dups", "второй симптом: дубль срока");
    // «сдал» первого этапа: работа не закрыта — следующий этап у того же поста и той же сессии, время входа новое
    const entered = (await one(s, w)).entered!;
    expect(await set(s, "dev@laptop", w, { verdict: "done", note: "причина одна: правило срока в двух местах" })).toMatchObject({ ok: true, result: { state: "ready" } });
    const built = await one(s, w);
    expect(built).toMatchObject({ state: "work", to: "dev", session: "dev@laptop", stage: "build", round: 1, returns: 0 });
    expect(built.entered).toBeGreaterThanOrEqual(entered);
    expect(gives(s, w).at(-1)!.text).toContain("Этап 2 из 3 — Код кусками (build), круг 1 из 3.");
    expect(gives(s, w).at(-1)!.text).toContain("Итог прошлого этапа — сдан: причина одна: правило срока в двух местах");
    // куски — дочерние тикеты; работа спит до их итогов. Итог первого куска её не закрывает и не будит: последний вердикт работы — «сдал»
    const piece = async (title: string) => ((await as(s, "dev@laptop", "ticket.new", { project: "site", to: "coders", title })).result as { id: string }).id;
    const [a, b] = [await piece("Кусок 1"), await piece("Кусок 2")];
    expect(await set(s, "dev@laptop", w, { after: [a, b], note: "жду куски" })).toMatchObject({ ok: true, result: { state: "wait" } });
    await set(s, "coders@laptop", a, { verdict: "done", note: "срок считает одно место" });
    expect(await one(s, w)).toMatchObject({ state: "wait", stage: "build", round: 1, after: [b] });
    await set(s, "coders@laptop", b, { verdict: "done", note: "второе место убрано" });
    expect(await one(s, w)).toMatchObject({ state: "work", session: "dev@laptop", stage: "build", round: 1 });
    // этап другого поста: работа уходит в его очередь — исполнитель из определения, со всеми заметками работы
    expect(await set(s, "dev@laptop", w, { verdict: "done", note: "два куска слиты" })).toMatchObject({ ok: true });
    expect(await one(s, w)).toMatchObject({ state: "work", to: "analyst", session: "analyst@laptop", stage: "accept", round: 1 });
    const given = gives(s, w).at(-1)!;
    expect(given).toMatchObject({ name: "analyst" });
    expect(given.text).toContain("Этап 3 из 3 — accept (accept), круг 1 из 3.");
    expect(given.text).toContain("второй симптом: дубль срока");
    expect(given.text).toContain("Итог прошлого этапа — сдан: два куска слиты");
    // последний этап: «сдал» закрывает работу
    expect(await set(s, "analyst@laptop", w, { verdict: "done", note: "Мера: 0" })).toMatchObject({ ok: true, result: { state: "done" } });
    expect(await one(s, w)).toMatchObject({ state: "done", stage: "accept", round: 1 });
    await finish(s);
  });

  // эталон 81 — чьё: слово пользователя 4 дек. (дизайн «работа — тема одним циклом»: возврат — следующий круг той же работы, предел кругов)
  it("81 · «вернул» роли — этап возврата и круг + 1; названный этап — только строго более ранний; rounds 3: два возврата идут, третий — «стоп»; исполнителя и предмет работе не меняют", async () => {
    const { s } = await appliedFleet(def());
    const w = await work(s, "dups", "дубль");
    // работа всегда у поста этапа
    expect(await s.ask("ticket.set", { ticket: w, to: "coders" })).toMatchObject({ ok: false, error: "bad_input" });
    expect(await s.ask("ticket.set", { ticket: w, key: "code/host" })).toMatchObject({ ok: false, error: "bad_input" });
    await set(s, "dev@laptop", w, { verdict: "done", note: "причина найдена" });
    // возврат 1: этап возврата из определения, круг 2
    expect(await set(s, "dev@laptop", w, { verdict: "back", note: "причина не та" })).toMatchObject({ ok: true, result: { state: "ready" } });
    expect(await one(s, w)).toMatchObject({ state: "work", session: "dev@laptop", stage: "find", round: 2, returns: 0 });
    expect(gives(s, w).at(-1)!.text).toContain("круг 2 из 3");
    expect(gives(s, w).at(-1)!.text).toContain("Итог прошлого этапа — вернули: причина не та");
    await set(s, "dev@laptop", w, { verdict: "done" });
    await set(s, "dev@laptop", w, { verdict: "done" });
    expect(await one(s, w)).toMatchObject({ stage: "accept", round: 2, session: "analyst@laptop" });
    // названный этап — не более ранний: отказ, работа на месте
    for (const stage of ["accept", "nowhere"]) {
      const r = await set(s, "analyst@laptop", w, { verdict: "back", stage, note: "мимо" });
      expect(r).toMatchObject({ ok: false, error: "bad_input" });
      expect(r.why).toContain("раньше этапа accept — find, build");
    }
    expect(await one(s, w)).toMatchObject({ state: "work", stage: "accept", round: 2 });
    // возврат 2: роль назвала более ранний этап, чем в определении, — круг 3, пост этапа другой
    expect(await set(s, "analyst@laptop", w, { verdict: "back", stage: "find", note: "причин две" })).toMatchObject({ ok: true });
    expect(await one(s, w)).toMatchObject({ state: "work", to: "dev", session: "dev@laptop", stage: "find", round: 3 });
    // возврат 3 — круг сверх предела: «стоп», этап и круг прежние
    expect(await set(s, "dev@laptop", w, { verdict: "back", note: "снова мимо" })).toMatchObject({ ok: true, result: { state: "stop" } });
    expect(await one(s, w)).toMatchObject({ state: "stop", stage: "find", round: 3, why: "круг 4 сверх предела цикла — 3" });
    // у тикета без цикла этапа возврата нет
    const plain = ((await s.ask("ticket.new", { project: "site", to: "coders", title: "Дело" })).result as { id: string }).id;
    expect(await set(s, "coders@laptop", plain, { verdict: "back", stage: "find" })).toMatchObject({ ok: false, error: "bad_input" });
    await finish(s);
  });

  // эталон 82 — чьё: слово пользователя 4 дек. (дизайн: возврат от машины остаётся внутри этапа, счётчик свой)
  it("82 · возврат от машины — этап и круг те же: проверка поста перед «сдал» и замечания проверяющих; чистый итог проверяющих — следующий этап; счётчик возвратов обнуляется на переходе", async () => {
    const { s } = await appliedFleet(def((d) => void d.on.push({ name: "eye", when: "done", to: "eye", posts: ["dev"], text: "Прочитай итог этапа." })));
    const w = await work(s, "dups", "дубль");
    // проверка поста не прошла: тикет остался у сессии, этап и круг те же
    expect(await s.ask("ticket.set", { ticket: w, verdict: "back", note: "проверка «npm test» не прошла: код 1" }, "klaptop")).toMatchObject({ ok: true, result: { state: "work" } });
    expect(await one(s, w)).toMatchObject({ state: "work", stage: "find", round: 1, returns: 1 });
    // «сдал» ждёт проверяющих: отложен, этап прежний
    expect(await set(s, "dev@laptop", w, { verdict: "done", note: "причина найдена" })).toMatchObject({ ok: true, result: { state: "wait" } });
    const check = (await one(s, w)).after![0]!;
    expect(await one(s, w)).toMatchObject({ state: "wait", stage: "find", round: 1 });
    // чистый итог проверяющих — работа идёт на следующий этап словом своей сессии; счётчик возвратов этапа обнулён
    expect(await set(s, "eye@laptop", check, { verdict: "done" })).toMatchObject({ ok: true, result: { state: "done" } });
    expect(await one(s, w)).toMatchObject({ state: "work", session: "dev@laptop", stage: "build", round: 1, returns: 0 });
    // замечания проверяющих — возврат внутри этапа: этап и круг те же
    await set(s, "dev@laptop", w, { verdict: "done", note: "кусков нет" });
    const second = (await one(s, w)).after![0]!;
    await set(s, "eye@laptop", second, { verdict: "done", problems: [{ at: "итог", text: "кусков должно быть два" }] });
    expect(await one(s, w)).toMatchObject({ state: "work", session: "dev@laptop", stage: "build", round: 1, returns: 1 });
    await finish(s);
  });

  // эталон 83 — чьё: слово пользователя 4 дек. (дизайн: копии определения у тикета нет) и правило «данные флота меняются — без слепков»
  it("83 · новое определение: работа, чьего этапа больше нет, встаёт с причиной; у этапа другой пост — работа, которую не ведёт сессия, уходит ему", async () => {
    const { s, file } = await appliedFleet(def((d) => void d.on.push({ name: "docs", cycle: "work" })));
    const gone = await work(s, "dups", "дубль");
    await set(s, "dev@laptop", gone, { verdict: "done" });
    await set(s, "dev@laptop", gone, { in: "1d" });
    const moved = await work(s, "docs", "дизайн разошёлся с кодом");
    expect(await one(s, moved)).toMatchObject({ state: "work", session: "dev@laptop", stage: "find" });
    await set(s, "dev@laptop", moved, { in: "1d" });
    // dups получает цикл без этапа build; у этапа find цикла work — пост coders
    file.text = JSON.stringify(def((d) => {
      (d.cycles as Record<string, unknown>).short = { rounds: 3, stages: [{ name: "find", post: "dev" }, { name: "accept", post: "analyst" }] };
      d.on[0]!.cycle = "short";
      d.cycles.work.stages[0]!.post = "coders";
      d.on.push({ name: "docs", cycle: "work" });
    }));
    file.sha = "c2";
    expect(await s.ask("factory.apply", { project: "site", repo: "team/roles" })).toMatchObject({ ok: true });
    expect(await one(s, gone)).toMatchObject({ state: "stop", stage: "build", why: "этапа build больше нет в цикле short" });
    // вернуть её в очередь нельзя: этапа нет
    expect(await s.ask("ticket.set", { ticket: gone, resume: true })).toMatchObject({ ok: false, error: "bad_state" });
    expect(await one(s, moved)).toMatchObject({ state: "work", to: "coders", session: "coders@laptop", stage: "find", round: 1 });
    await finish(s);
  });
});

describe("фабрика: этап-проверка и срок темы", () => {
  // эталон 84 — чьё: слово пользователя 4 дек. («циклу нужно время на отыгрыш… набрать 20–30 фактов прохода, либо подождать какое-то время»)
  it("84 · мера этапа по часам: код 0 — вперёд; код 75 — тот же этап и круг, повтор через in с прежним {since}, wait вышел — «стоп» без расхода круга; машина не ответила — «стоп»; красная — назад с выводом; число меры стоит в итоге закрытой работы", async () => {
    const { s } = await appliedFleet(def());
    const w = await event(s, "tests", "упал шаг «молнии»");
    // этап-шлюз со своей командой: работа спит без исполнителя, мера — на часах через выдержку этапа
    expect(await set(s, "dev@laptop", w, { verdict: "done", note: "правка слита" })).toMatchObject({ ok: true, result: { state: "wait" } });
    const gate = await one(s, w);
    expect(gate).toMatchObject({ state: "wait", stage: "gate", round: 1 });
    expect(gate).not.toHaveProperty("to");
    expect(gate).not.toHaveProperty("session");
    expect(await due(s, w)).toBe(gate.entered! + 60_000);
    // пробуждение и ожидания такой работы — дело службы
    expect(await s.ask("ticket.set", { ticket: w, resume: true })).toMatchObject({ ok: false, error: "bad_state" });
    checks(s, 0, "сборка зелёная");
    const t0 = gate.entered! + 60_000;
    await tick(s, t0);
    expect(runs(s)).toEqual(["node gate.mjs"]);
    expect(await one(s, w)).toMatchObject({ state: "wait", stage: "check", round: 1, entered: t0 });
    expect(await due(s, w)).toBe(t0 + HOUR);
    // симптом службы или машины на этапе-проверке — только заметка: судит мера
    expect((await raised(s.env, outside(s), s.fleet, { project: "site", rule: "tests", source: "hook", by: ".hooks", text: "упал шаг Ф23", trace: "t-hook" })).id).toBe(w);
    expect(await one(s, w)).toMatchObject({ state: "wait", stage: "check" });
    // «рано»: этап и круг те же, {since} — вход на этап, повтор через in
    checks(s, 75, "запусков 3 из 20");
    await tick(s, t0 + HOUR);
    expect(await one(s, w)).toMatchObject({ state: "wait", stage: "check", round: 1, entered: t0 });
    expect(await due(s, w)).toBe(t0 + 2 * HOUR);
    await tick(s, t0 + 2 * HOUR);
    // предел ожидания вышел: «стоп», круг не потрачен
    await tick(s, t0 + 3 * HOUR);
    expect(runs(s).slice(1)).toEqual(Array(3).fill(`node measure.mjs red-main --since ${t0}`));
    expect(await one(s, w)).toMatchObject({ state: "stop", stage: "check", round: 1, why: "мера не набрала данных: этап check, предел ожидания 3h" });
    expect(await due(s, w)).toBeUndefined();
    // вернули в очередь — новый вход на этап: новый {since}; машина не ответила — «стоп», круг не потрачен
    expect(await s.ask("ticket.set", { ticket: w, resume: true })).toMatchObject({ ok: true, result: { state: "wait" } });
    const t1 = (await one(s, w)).entered!;
    expect(t1).not.toBe(t0);
    s.state.answer = (f) => (f.type === "shell.run" ? fail(f.id!, "offline", "машина laptop не на связи") : f.id ? ok(f.id, { got: f.type }) : null);
    await tick(s, t1 + HOUR);
    expect(runs(s).at(-1)).toBe(`node measure.mjs red-main --since ${t1}`);
    expect(await one(s, w)).toMatchObject({ state: "stop", stage: "check", round: 1 });
    expect((await one(s, w)).why).toContain("мера этапа check не запущена: offline");
    // красная мера — назад на этап возврата с её выводом, круг 2
    await s.ask("ticket.set", { ticket: w, resume: true });
    checks(s, 1, "красных 4 из 31");
    await tick(s, (await due(s, w))!);
    expect(await one(s, w)).toMatchObject({ state: "work", to: "dev", session: "dev@laptop", stage: "do", round: 2 });
    expect(gives(s, w).at(-1)!.text).toContain("Итог прошлого этапа — вернули: проверка «node measure.mjs red-main --since");
    expect(gives(s, w).at(-1)!.text).toContain("красных 4 из 31");
    // круг 2: шлюз и мера зелёные — работа закрыта, число меры — в её итоге
    await set(s, "dev@laptop", w, { verdict: "done", note: "вторая правка" });
    checks(s, 0, "красных 0 из 31");
    await tick(s, (await due(s, w))!);
    await tick(s, (await due(s, w))!);
    const closed = await one(s, w);
    expect(closed).toMatchObject({ state: "done", stage: "check", round: 2 });
    // заметки стоят по времени записи, а сроки стенда шли вперёд настоящих часов: итог ищем по слову, не по месту
    expect(closed.notes!.filter((x) => x.by === ".factory" && x.verdict === "done").map((x) => x.text)).toEqual(["сборка зелёная", "красных 0 из 31", "красных 0 из 31"]);
    await finish(s);
  });

  // эталон 85 — чьё: слово пользователя 4 дек. (дизайн «мера остаётся сторожем темы»: красная открывает работу той же темы, пока работа открыта — срок молчит)
  it("85 · срок темы — её мера: работы нет — коды 0 и 75 тихо, красная заводит работу с первого этапа, круг 1; работа открыта — команда не запускается; {since} — закрытие прошлой работы; запуск, просроченный на паузе, идёт сразу после неё", async () => {
    const { s } = await appliedFleet(def((d) => void d.on.push({ name: "counters", every: "5h", to: "coders", check: { at: "@laptop", run: "node counters.mjs", for: "60s" } })));
    const tickets = async () => ((await s.ask("ticket.list", { project: "site" })).result as { tickets: Ticket[] }).tickets;
    const measured = () => runs(s).filter((x) => x.startsWith("node measure.mjs"));
    // обычному правилу код 75 — находка; мере темы — «рано»: тихо, как на зелёном
    checks(s, 75, "запусков 3 из 20");
    await ring(s, "counters");
    await ring(s, "tests");
    expect(measured()).toEqual(["node measure.mjs red-main --since 0"]);
    expect((await tickets()).map((t) => t.on)).toEqual(["counters"]);
    checks(s, 0);
    await ring(s, "tests");
    expect((await tickets()).map((t) => t.on)).toEqual(["counters"]);
    // красная мера: работа темы с первого этапа, круг 1, с выводом команды
    checks(s, 1, "красных 5 из 40");
    await ring(s, "tests");
    const [w] = (await tickets()).filter((t) => t.on === "tests");
    expect(w).toMatchObject({ state: "work", to: "dev", stage: "do", round: 1, by: ".factory" });
    expect((await one(s, w!.id)).text).toContain("красных 5 из 40");
    // работа открыта: срок молчит — ни команды, ни заметки
    const before = measured().length;
    await ring(s, "tests");
    expect(measured()).toHaveLength(before);
    expect((await one(s, w!.id)).notes).toEqual([]);
    // пауза: срок меры этапа пришёл — команда не идёт; пауза снята — идёт сразу
    checks(s, 0, "сборка зелёная");
    await set(s, "dev@laptop", w!.id, { verdict: "done" });
    await s.ask("factory.pause", { project: "site", on: true });
    await tick(s, (await due(s, w!.id))!);
    expect(runs(s)).not.toContain("node gate.mjs");
    expect(await one(s, w!.id)).toMatchObject({ state: "wait", stage: "gate" });
    await s.ask("factory.pause", { project: "site", on: false });
    expect(runs(s)).toContain("node gate.mjs");
    expect(await one(s, w!.id)).toMatchObject({ state: "wait", stage: "check" });
    // работа закрыта: следующая мера по сроку считает с её закрытия
    await tick(s, (await due(s, w!.id))!);
    const closed = await one(s, w!.id);
    expect(closed.state).toBe("done");
    await ring(s, "tests");
    expect(measured().at(-1)).toBe(`node measure.mjs red-main --since ${closed.moved}`);
    await finish(s);
  });
});

describe("фабрика: этап-совет, мера-оценка и внешний симптом", () => {
  const COUNCIL = (d: typeof DEF) => {
    Object.assign(d.posts, { neon: POST(), astra: POST(), fable: POST() });
    (d.cycles as Record<string, unknown>).agreed = { rounds: 3, stages: [
      { name: "design", post: "dev" },
      { name: "agree", title: "Совет", council: { posts: ["neon", "astra", "fable"], pass: 2 }, back: "design", text: "Решает ли дизайн причину самым простым способом?" },
      { name: "build", post: "coders" },
      { name: "check", check: true, in: "1h" },
    ] };
    d.on.push({ name: "flaky", title: "Работа: мигающие тесты", cycle: "agreed", check: MEASURE });
  };
  const NO = [{ at: "дизайн, шаг 2", text: "вторая очередь рядом с первой: сведи к одной" }];

  // эталон 86 — чьё: слово пользователя 4 дек. (дизайн «работа — тема одним циклом»: голоса совета считает фабрика по договору проверяющих)
  it("86 · совет 2 из 3: работа ждёт все голоса; два «за» — вперёд; меньше порога — назад с замечаниями, круг + 1; снятый голос — не «за»; голос встал — работа встаёт", async () => {
    const { s } = await appliedFleet(def(COUNCIL));
    const w = await event(s, "flaky", "мигает шаг «расход»");
    expect(await set(s, "dev@laptop", w, { verdict: "done", note: "дизайн: один счёт на ответ" })).toMatchObject({ ok: true, result: { state: "wait" } });
    // работа на этапе-совете спит без исполнителя; каждому посту совета — тикет-голос с текстом работы, итогом прошлого этапа и вопросом этапа
    const at = await one(s, w);
    expect(at).toMatchObject({ state: "wait", stage: "agree", round: 1 });
    expect(at).not.toHaveProperty("to");
    let [a, b, c] = await votes(s);
    expect([a, b, c].map((v) => [v!.to, v!.session, v!.state])).toEqual([["neon", "neon@laptop", "work"], ["astra", "astra@laptop", "work"], ["fable", "fable@laptop", "work"]]);
    expect(at.after).toEqual([a!.id, b!.id, c!.id]);
    const ballot = gives(s, a!.id)[0]!.text as string;
    expect(ballot).toContain("мигает шаг «расход»");
    expect(ballot).toContain("Итог прошлого этапа — сдан: дизайн: один счёт на ответ");
    expect(ballot).toContain("Вопрос этапа Совет: Решает ли дизайн причину самым простым способом?");
    // работу совета не будят и не усыпляют: её двигают голоса
    expect(await s.ask("ticket.set", { ticket: w, resume: true })).toMatchObject({ ok: false, error: "bad_state" });
    // первый «против» работу не возвращает: ждут всех
    expect(await set(s, "neon@laptop", a!.id, { verdict: "done", problems: NO })).toMatchObject({ ok: true, result: { state: "done" } });
    expect(await one(s, w)).toMatchObject({ state: "wait", stage: "agree", after: [b!.id, c!.id] });
    await set(s, "astra@laptop", b!.id, { verdict: "done", note: "да" });
    expect(await one(s, w)).toMatchObject({ state: "wait", stage: "agree" });
    // два «за» из трёх — вперёд, круг тот же
    await set(s, "fable@laptop", c!.id, { verdict: "done" });
    const built = await one(s, w);
    expect(built).toMatchObject({ state: "work", to: "coders", stage: "build", round: 1 });
    expect(built.notes!.map((n) => n.text)).toContain("совет: «за» 2 из 3, порог 2");
    // круг 2: снятый голос — не «за»: «за» одно — назад на этап возврата, замечания «против» лежат в работе
    await set(s, "coders@laptop", w, { verdict: "back", stage: "design", note: "дизайн не собрать" });
    await set(s, "dev@laptop", w, { verdict: "done", note: "дизайн 2" });
    [a, b, c] = await votes(s);
    await set(s, "neon@laptop", a!.id, { verdict: "done" });
    expect(await s.ask("ticket.set", { ticket: b!.id, drop: true })).toMatchObject({ ok: true });
    await set(s, "fable@laptop", c!.id, { verdict: "done", problems: NO });
    const back = await one(s, w);
    expect(back).toMatchObject({ state: "work", to: "dev", session: "dev@laptop", stage: "design", round: 3 });
    expect(back.notes!.map((n) => n.text)).toContain("совет: «за» 1 из 3, порог 2");
    expect(gives(s, w).at(-1)!.text).toContain("вторая очередь рядом с первой: сведи к одной");
    // круг 3: голос встал — работа встаёт с причиной
    await set(s, "dev@laptop", w, { verdict: "done", note: "дизайн 3" });
    [a] = await votes(s);
    await set(s, "neon@laptop", a!.id, { verdict: "stop", note: "нет доступа к коду" });
    expect(await one(s, w)).toMatchObject({ state: "stop", stage: "agree", round: 3, why: `голос ${a!.id} встал` });
    // замечания несёт только проверка и голос совета
    const plain = ((await s.ask("ticket.new", { project: "site", to: "coders", title: "Дело" })).result as { id: string }).id;
    expect(await set(s, "coders@laptop", plain, { verdict: "done", problems: NO })).toMatchObject({ ok: false, error: "bad_input" });
    await finish(s);
  });

  // эталон 87 — чьё: слово пользователя 4 дек. (дизайн: работа темы с оценкой начинается с последнего этапа; первая находка круга не тратит)
  it("87 · мера-оценка: срок и симптом заводят работу на последнем этапе, круг 0; «за» судьи — закрыта; «против» — этап возврата, круг 1; работа открыта — срок молчит", async () => {
    const { s } = await appliedFleet(def((d) => void Object.assign(d.on[0]!, { every: "6h" })));
    const open = async () => ((await s.ask("ticket.list", { project: "site" })).result as { tickets: Ticket[] }).tickets.filter((t) => t.on === "dups");
    // соседняя тема tests с мерой-командой в эти же сроки зелёная: её работа не занимает пост dev
    checks(s, 0);
    await ring(s, "dups");
    const [first] = await open();
    expect(first).toMatchObject({ state: "work", to: "analyst", session: "analyst@laptop", stage: "accept", round: 0, by: ".factory" });
    expect(gives(s, first!.id)[0]!.text).toContain("Число групп мажорных дубликатов.");
    // работа открыта: срок не заводит ни тикета, ни заметки
    await ring(s, "dups");
    expect(await open()).toHaveLength(1);
    expect((await one(s, first!.id)).notes).toEqual([]);
    // «за» судьи: цель рубрики достигнута — работа закрыта, круг не начат
    expect(await set(s, "analyst@laptop", first!.id, { verdict: "done", note: "Мера: 0" })).toMatchObject({ ok: true, result: { state: "done" } });
    expect(await one(s, first!.id)).toMatchObject({ state: "done", stage: "accept", round: 0 });
    // следующий срок — новая работа с новым номером; «против» — этап возврата, круг 1
    await ring(s, "dups");
    const second = (await open()).find((t) => t.state !== "done")!;
    expect(second.id).not.toBe(first!.id);
    await set(s, "analyst@laptop", second.id, { verdict: "back", note: "Мера: 2" });
    expect(await one(s, second.id)).toMatchObject({ state: "work", to: "dev", stage: "build", round: 1 });
    await s.ask("ticket.set", { ticket: second.id, drop: true });
    // симптом тоже начинает с суда
    const w = await event(s, "dups", "дубль срока");
    expect(await one(s, w)).toMatchObject({ state: "work", session: "analyst@laptop", stage: "accept", round: 0 });
    await finish(s);
  });

  // эталон 88 — чьё: слово пользователя 4 дек. (дизайн: внешний симптом на последнем этапе — этап возврата без расхода круга)
  it("88 · внешний симптом на последнем этапе у роли — этап возврата, круг тот же, «за» судьи работу не закрывает; событие самого исполнителя этапа и симптом на раннем этапе — только заметка", async () => {
    const { s } = await appliedFleet(def());
    const w = await work(s, "dups", "дубль");
    // ранний этап: симптом — заметка
    await event(s, "dups", "ещё дубль");
    expect(await one(s, w)).toMatchObject({ state: "work", stage: "find", round: 1 });
    await set(s, "dev@laptop", w, { verdict: "done" });
    await set(s, "dev@laptop", w, { verdict: "done" });
    expect(await one(s, w)).toMatchObject({ state: "work", session: "analyst@laptop", stage: "accept", round: 1 });
    // событие, вызванное самим судьёй (его действие в службе документов), внешним не считается
    await raised(s.env, outside(s), s.fleet, { project: "site", rule: "dups", source: "name", by: ".docs", cause: "analyst@laptop", text: "секция сведена", trace: "t-own" });
    expect(await one(s, w)).toMatchObject({ state: "work", session: "analyst@laptop", stage: "accept", round: 1 });
    // внешний симптом: работа уходит на этап возврата, круг не потрачен; «сдал» судьи её уже не закрывает
    await raised(s.env, outside(s), s.fleet, { project: "site", rule: "dups", source: "name", by: ".docs", cause: "dev@laptop", text: "секция нарушена: дубль вернулся", trace: "t-out" });
    const back = await one(s, w);
    expect(back).toMatchObject({ state: "work", to: "dev", session: "dev@laptop", stage: "build", round: 1 });
    expect(gives(s, w).at(-1)!.text).toContain("секция нарушена: дубль вернулся");
    expect(await set(s, "analyst@laptop", w, { verdict: "done", note: "Мера: 0" })).toMatchObject({ ok: false });
    expect(await one(s, w)).toMatchObject({ state: "work", stage: "build", round: 1 });
    await finish(s);
  });
});

describe("фабрика: событие и заметка не остаются без читателя", () => {
  // эталон 91 — чьё: слово пользователя 6 дек. («Потерь в работе не должно быть»; «Да, пусть sb-dev делает правку платформы»)
  it("91 · событие темы от сессии: работу на этапе-проверке возвращает на этап возврата, круг тот же, срок меры снят; спящую у исполнителя — будит; событие самого исполнителя и службы — только заметка", async () => {
    const { s } = await appliedFleet(def());
    const w = await event(s, "tests", "упал шаг «молнии»");
    // работа спит у исполнителя: событие службы и самого исполнителя её не будит, событие другой сессии — будит
    expect(await set(s, "dev@laptop", w, { in: "2h", note: "жду прогон" })).toMatchObject({ ok: true, result: { state: "wait" } });
    await raised(s.env, outside(s), s.fleet, { project: "site", rule: "tests", source: "hook", by: ".hooks", text: "счётчик: красных 3", trace: "t-h1" });
    expect((await as(s, "dev@laptop", "ticket.new", { project: "site", on: "tests", text: "своя пометка" })).ok).toBe(true);
    expect(await one(s, w)).toMatchObject({ state: "wait", stage: "do" });
    expect((await as(s, "analyst@laptop", "ticket.new", { project: "site", on: "tests", text: "упал шаг Ф23: дверь не открывается" })).ok).toBe(true);
    expect(await one(s, w)).toMatchObject({ state: "work", session: "dev@laptop", stage: "do", round: 1 });
    expect(gives(s, w).at(-1)!.text).toContain("упал шаг Ф23: дверь не открывается");
    // работа на этапе-проверке без исполнителя: событие сессии ведёт её на этап возврата, круг не потрачен
    checks(s, 0, "сборка зелёная");
    await set(s, "dev@laptop", w, { verdict: "done", note: "правка слита" });
    await tick(s, (await due(s, w))!);
    expect(await one(s, w)).toMatchObject({ state: "wait", stage: "check", round: 1 });
    await raised(s.env, outside(s), s.fleet, { project: "site", rule: "tests", source: "hook", by: ".hooks", text: "счётчик: красных 1", trace: "t-h2" });
    expect(await one(s, w)).toMatchObject({ state: "wait", stage: "check" });
    expect((await as(s, "analyst@laptop", "ticket.new", { project: "site", on: "tests", text: "окно не играет: петля на воротах" })).ok).toBe(true);
    expect(await one(s, w)).toMatchObject({ state: "work", to: "dev", session: "dev@laptop", stage: "do", round: 1 });
    expect(gives(s, w).at(-1)!.text).toContain("окно не играет: петля на воротах");
    expect(await due(s, w)).toBeUndefined();
    await finish(s);
  });

  // эталон 92 — чьё: слово пользователя 6 дек. (мера не закрывает работу поверх непрочитанного)
  it("92 · зелёная мера при заметке сессии, которую никто не читал, — этап возврата, круг тот же; прочитана — мера закрывает работу", async () => {
    const { s } = await appliedFleet(def());
    const w = await event(s, "tests", "упал шаг «молнии»");
    checks(s, 0, "красных 0 из 31");
    await set(s, "dev@laptop", w, { verdict: "done", note: "правка слита" });
    await tick(s, (await due(s, w))!);
    expect(await one(s, w)).toMatchObject({ state: "wait", stage: "check", round: 1 });
    // заметка сессии в работу на этапе-проверке: ответ называет, что исполнителя нет
    const noted = await as(s, "coders@laptop", "ticket.set", { ticket: w, note: "срез Б не выдан: выдать после проверки" });
    expect(noted).toMatchObject({ ok: true, result: { state: "wait" } });
    expect((noted.result as { reads: string }).reads).toContain("стоит на этапе check без исполнителя");
    await tick(s, (await due(s, w))!);
    const back = await one(s, w);
    expect(back).toMatchObject({ state: "work", session: "dev@laptop", stage: "do", round: 1 });
    expect(gives(s, w).at(-1)!.text).toContain("срез Б не выдан");
    expect(back.notes!.at(-1)!.text).toContain("мера сошлась, но в работе непрочитанных заметок — 1");
    // исполнитель прочёл и сдал: новых заметок нет — зелёная мера закрывает работу
    await set(s, "dev@laptop", w, { verdict: "done", note: "срез Б выдан и слит" });
    await tick(s, (await due(s, w))!);
    await tick(s, (await due(s, w))!);
    expect(await one(s, w)).toMatchObject({ state: "done", stage: "check", round: 1 });
    await finish(s);
  });

  // эталон 93 — чьё: слово пользователя 6 дек. (у заметки есть ответ, когда её прочтут; заметка в закрытое — отказ)
  it("93 · заметка без другой правки: ответ reads называет, когда её прочтут; закрытый тикет заметку не берёт — отказ closed", async () => {
    const { s } = await appliedFleet(def());
    const a = ((await s.ask("ticket.new", { project: "site", to: "coders", title: "Срез А" })).result as { id: string }).id;
    const b = ((await s.ask("ticket.new", { project: "site", to: "eye", title: "Срез Б" })).result as { id: string }).id;
    expect(((await as(s, "dev@laptop", "ticket.set", { ticket: a, note: "учти поле kind" })).result as { reads: string }).reads).toContain("в работе у coders@laptop");
    expect(await set(s, "coders@laptop", a, { after: [b], note: "жду срез Б" })).toMatchObject({ ok: true, result: { state: "wait" } });
    const asleep = await as(s, "dev@laptop", "ticket.set", { ticket: a, note: "ещё поле unit" });
    expect((asleep.result as { reads: string }).reads).toContain(`ждёт ${b}: заметка его не будит`);
    // вердикт и сон заметку несут сами: reads — только у заметки без другой правки
    expect(await set(s, "eye@laptop", b, { verdict: "done", note: "готово" })).toMatchObject({ ok: true, result: { state: "done" } });
    expect(await as(s, "dev@laptop", "ticket.set", { ticket: b, note: "и ещё одно" })).toMatchObject({ ok: false, error: "closed" });
    expect((await one(s, b)).notes!.map((x) => x.text)).not.toContain("и ещё одно");
    await finish(s);
  });

  // эталон 94 — чьё: слово пользователя 6 дек. (непрочитанное видно в сводке фабрики)
  it("94 · непрочитанное в factory_get: заметки сессий и людей в тикете не в работе — число и возраст старшей; заметки службы и самого ведущего не в счёт; прочитано — пусто", async () => {
    const { s } = await appliedFleet(def());
    const unread = async () => ((await s.ask("factory.get", { project: "site" })).result as { factory: FactoryState }).factory.unread;
    const a = ((await s.ask("ticket.new", { project: "site", to: "coders", title: "Срез А" })).result as { id: string }).id;
    expect(await unread()).toEqual({});
    expect(await set(s, "coders@laptop", a, { in: "2h", note: "жду прогон" })).toMatchObject({ ok: true, result: { state: "wait" } });
    expect(await unread()).toEqual({});
    await as(s, "dev@laptop", "ticket.set", { ticket: a, note: "учти поле kind" });
    await as(s, "analyst@laptop", "ticket.set", { ticket: a, note: "и поле unit" });
    const got = await unread();
    expect(Object.keys(got)).toEqual([a]);
    expect(got[a]).toMatchObject({ notes: 2 });
    expect(got[a]!.oldest).toBeGreaterThanOrEqual(0);
    // тикет разбужен и выдан: заметки дошли исполнителю — непрочитанного нет
    expect(await s.ask("ticket.set", { ticket: a, resume: true })).toMatchObject({ ok: true });
    expect(await one(s, a)).toMatchObject({ state: "work", session: "coders@laptop" });
    expect(await unread()).toEqual({});
    await finish(s);
  });
});

describe("фабрика: вставший тикет не теряет событий", () => {
  // эталон 95 — чьё: слово пользователя 6 дек. («Потерь в работе не должно быть»); ход — решение СТО проекта poe2 6 дек.: событие — заметкой, снять — отказ
  it("95 · событие во вставший тикет — заметка: видно в unread; снять тикет — один отказ unread с текстом событий, второй drop проходит; без событий — снимается сразу", async () => {
    const { s } = await appliedFleet(def((d) => void d.on.push({ name: "alarm", to: "coders", title: "Тревога" })));
    const unread = async () => ((await s.ask("factory.get", { project: "site" })).result as { factory: FactoryState }).factory.unread;
    const first = await event(s, "alarm", "стенд молчит");
    expect(await set(s, "coders@laptop", first, { verdict: "stop", note: "нужен человек" })).toMatchObject({ ok: true, result: { state: "stop" } });
    expect(await unread()).toEqual({});
    // вставший тикет держит ключ: событие службы ложится в него заметкой, второго тикета нет
    expect((await raised(s.env, outside(s), s.fleet, { project: "site", rule: "alarm", source: "hook", by: ".hooks", text: "стенд молчит: петля на воротах", trace: "t-a1" })).id).toBe(first);
    expect((await unread())[first]).toMatchObject({ notes: 1 });
    const refused = await s.ask("ticket.set", { ticket: first, drop: true });
    expect(refused).toMatchObject({ ok: false, error: "unread" });
    expect((refused as { why?: string }).why ?? JSON.stringify(refused)).toContain("стенд молчит: петля на воротах");
    expect(await one(s, first)).toMatchObject({ state: "stop" });
    // показано — непрочитанного нет; второй drop проходит
    expect(await unread()).toEqual({});
    expect(await s.ask("ticket.set", { ticket: first, drop: true })).toMatchObject({ ok: true, result: { state: "done" } });
    // вставший тикет без новых заметок снимается сразу
    const second = await event(s, "alarm", "стенд молчит снова");
    expect(await set(s, "coders@laptop", second, { verdict: "stop", note: "нужен человек" })).toMatchObject({ ok: true, result: { state: "stop" } });
    expect(await s.ask("ticket.set", { ticket: second, drop: true })).toMatchObject({ ok: true, result: { state: "done" } });
    await finish(s);
  });
});

describe("фабрика: счёт работ по этапам", () => {
  // эталон 89 — чьё: слово пользователя 4 дек. (дизайн «работа — тема одним циклом»: счёт работ по этапам отдаёт factory_get, как счёт линий)
  it("89 · счёт работ по этапам в factory_get — из открытых работ тем: цикл → этап → число; переход меняет этап счёта, обычный тикет и закрытая работа в счёт не идут", async () => {
    const { s } = await appliedFleet(def());
    const stages = async () => ((await s.ask("factory.get", { project: "site" })).result as { factory: FactoryState }).factory.stages;
    expect(await stages()).toEqual({});
    const w = await work(s, "dups", "дубль разбора ключа в двух модулях");
    const t = await event(s, "tests", "красный шаг сборки");
    expect((await s.ask("ticket.new", { project: "site", to: "coders", title: "Дело без темы" })).ok).toBe(true);
    expect(await stages()).toEqual({ work: { find: 1 }, code: { do: 1 } });
    expect(await set(s, "dev@laptop", w, { verdict: "done", note: "причина одна" })).toMatchObject({ ok: true });
    expect(await stages()).toEqual({ work: { build: 1 }, code: { do: 1 } });
    expect(await s.ask("ticket.set", { ticket: t, drop: true })).toMatchObject({ ok: true });
    expect(await stages()).toEqual({ work: { build: 1 } });
    await finish(s);
  });
});
