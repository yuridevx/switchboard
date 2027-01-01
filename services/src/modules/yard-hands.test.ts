// Руки «Верфи»: кого считают занятой, кто начинает, когда она ждёт своего часа, и сколько сессий принимают одно дело.
// чьё: первый день sbdev на «Верфи», 1 янв. 2027 (y59): работница ждала числа три с половиной часа и держала одну руку из четырёх; у POE2 дальше часа ждали 115 взятых дел из 171.
import { afterEach, describe, expect, it, vi } from "vitest";
import { DAY, HOUR, later, MIN, moored, read, session, type Site, YURI } from "../../test/yard.ts";

const R = "root@laptop", w = (n: number) => `site-y${n}@laptop`;
afterEach(() => void vi.useRealTimers());

/** n дел по порядку; те, на кого рук хватило, уже открыты. */
async function deeds(size: number, n: number, def: object = {}): Promise<{ x: Site; ids: string[] }> {
  const x = await moored({ pace: { size }, ...def }), ids: string[] = [];
  for (let i = 1; i <= n; i++) ids.push(await x.does(R, { do: "case", title: `Дело ${i}` }));
  await x.run();
  return { x, ids };
}
/** С этого мига ход открытой работницы не кончается сам: она работает, сколько бы часов ни прошло. */
const busy = (x: Site) => void (x.m.speed.turn = Infinity);
const waits = (x: Site, id: string, hours: string) => x.does(`${id}@laptop`, { do: "say", ticket: id, line: "жду прогона", in: hours, or: "сниму прогон" });
/** Чьи дела сейчас делают, а не ждут. */
const atWork = async (x: Site): Promise<string[]> => (await x.page()).cases.filter((c) => c.state === "go").map((c) => c.id);
/** Каким делам какие задачи достались сессии. */
const ticketsOf = (x: Site, who: string): string[] => [...new Set(x.m.read.filter((r) => r.to === who).map((r) => (r.frame as { ticket?: string }).ticket ?? "—"))];

describe("кто держит руку", () => {
  it("назвала срок дальше часа тишины — рука свободна: следующее дело начинают сразу; в свой час она доделывает своё, а третье ждёт, пока делают эти два", async () => {
    const { x, ids: [one, two, three] } = await deeds(1, 3), at = Date.now();
    expect(await atWork(x)).toEqual([one]);
    await waits(x, one!, "3h");
    busy(x);
    await x.run();
    expect([await atWork(x), (await x.get(one!)).step, (await x.page()).goals[0]!.hands]).toEqual([[two], "ждёт: сниму прогон", 1]);
    await x.run(at + 3 * HOUR + 5 * MIN);
    expect([await atWork(x), ticketsOf(x, w(1)), ticketsOf(x, w(2))]).toEqual([[one, two], [one], [two]]);
    expect(read(x, w(1))).toContain("Срок пришёл: сниму прогон");
    await x.does(w(1), { do: "done", ticket: one, links: [] });
    await x.run();
    expect(await atWork(x)).toEqual([two]);
    await x.does(w(2), { do: "done", ticket: two, links: [] });
    await x.run();
    expect(await atWork(x)).toEqual([three]);
  });
  it("ждёт не дольше часа тишины — рука занята; сколько это, говорит quiet дела или цели", async () => {
    const { x, ids: [one] } = await deeds(1, 2);
    await waits(x, one!, "40m");
    await x.run();
    expect(await atWork(x)).toEqual([one]);
    await x.does(R, { do: "edit", ticket: one, pace: { quiet: "30m" } });
    await x.run();
    expect(await atWork(x)).toEqual(["site-y2"]);
  });
  // край из просьбы ведущей, 1 янв. 2027: рука освободилась, а все ждущие проснулись разом
  it("рук четыре, и все четыре ждавшие проснулись разом — работают восемь, каждая над своим; нового не начнут, пока занятых не станет меньше четырёх", async () => {
    const { x, ids } = await deeds(4, 9), at = Date.now(), first = ids.slice(0, 4), second = ids.slice(4, 8);
    for (const id of first) await waits(x, id, "5h");
    busy(x);
    await x.run();
    expect(await atWork(x)).toEqual(second);
    await x.run(at + 5 * HOUR + 10 * MIN);
    expect(await atWork(x)).toEqual([...first, ...second]);
    for (const id of ids.slice(0, 8)) expect(ticketsOf(x, `${id}@laptop`)).toEqual([id]);
    for (const id of [...first, second[0]!]) { expect(await atWork(x)).not.toContain(ids[8]); await x.does(`${id}@laptop`, { do: "done", ticket: id, links: [] }); await x.run(); }
    expect(await atWork(x)).toEqual([...second.slice(1), ids[8]]);
  });
  it("ждут все — начинают новые, сколько есть рук, и ни одной больше", async () => {
    const { x, ids } = await deeds(2, 12);
    for (let i = 0; i < 5; i++) {
      const now = await atWork(x);
      expect(now).toEqual(ids.slice(i * 2, i * 2 + 2));
      for (const id of now) await waits(x, id, "20h");
      await x.run();
    }
  });
  it("ждёт ответа на своё поручение — через час её укладывают, и рука свободна; ответ пришёл — доделывает она же", async () => {
    const x = await moored({ pace: { size: 1 } }, [session("helper@laptop", 6)]), at = Date.now(), one = await x.does(R, { do: "case", title: "Дело 1" }), two = await x.does(R, { do: "case", title: "Дело 2" });
    await x.run();
    const errand = await x.does(w(1), { do: "task", to: "helper@laptop", title: "Посчитай прогоны" });
    await x.run(at + 50 * MIN);
    expect([x.row(w(1))!.state, x.row(w(2))]).toEqual(["idle", undefined]);
    await x.run(at + 90 * MIN);
    // уложили её проходом, рука — со следующим
    await x.run(at + 101 * MIN);
    expect([x.row(w(1))!.state, x.row(w(2))!.state, (await x.page()).goals[0]!.hands]).toEqual(["stopped", "idle", 1]);
    await x.does("helper@laptop", { do: "done", ticket: errand, line: "42 прогона" });
    await x.run();
    expect([x.row(w(1))!.state, read(x, w(1)).includes("42 прогона"), read(x, w(2)).includes("42 прогона"), ticketsOf(x, w(2))]).toEqual(["idle", true, false, [two]]);
    await x.does(w(1), { do: "done", ticket: one, links: [] });
  });
  // чьё: совет 1 янв. 2027, Opus A1–A4 и Neon 1A, 1B — уложенную, которой только что дали задачу, картина показывает остановленной, и предел рук на возвращённые дела не действовал
  it.each([[1, 5], [4, 12]])("рук %i, а «нет» вернулось на %i дел, и все работницы уложены: работают не больше предела, прочие ждут рук", async (size, n) => {
    const x = await moored({ pace: { size, early: "3d" } }), ids: string[] = [];
    for (let i = 1; i <= n; i++) { const id = await x.does(R, { do: "case", title: `Дело ${i}`, ready: [{ text: "вид принят", ask: "human" }] }); ids.push(id); await x.run(); await x.does(`${id}@laptop`, { do: "done", ticket: id, links: [] }); await x.run(); }
    await later(x, 2 * HOUR);
    await later(x, 11 * MIN);
    expect(new Set(ids.map((id) => x.row(`${id}@laptop`)!.state))).toEqual(new Set(["stopped"]));
    busy(x);
    for (const id of ids) x.need(await x.answers(id, "криво", { no: true }));
    await x.does(R, { do: "case", title: "Новое" });
    await x.run();
    expect(await atWork(x)).toEqual(ids.slice(0, size));
    for (const id of ids.slice(0, size)) { await x.does(`${id}@laptop`, { do: "done", ticket: id, links: [] }); }
    await x.run();
    expect(await atWork(x)).toEqual(ids.slice(size, size * 2));
  }, 60_000);
  it("машина уложенную не поднимает — рука всё равно занята: сверх предела не раздают", async () => {
    const x = await moored({ pace: { size: 1, early: "3d" } }), ids: string[] = [];
    for (let i = 1; i <= 3; i++) { const id = await x.does(R, { do: "case", title: `Дело ${i}`, ready: [{ text: "вид принят", ask: "human" }] }); ids.push(id); await x.run(); await x.does(`${id}@laptop`, { do: "done", ticket: id, links: [] }); await x.run(); }
    await later(x, 2 * HOUR);
    await later(x, 11 * MIN);
    x.broken.set("session.start", "машины нет на связи");
    for (const id of ids) x.need(await x.answers(id, "криво", { no: true }));
    await x.run();
    await later(x, 30 * MIN);
    expect(await atWork(x)).toEqual([ids[0]]);
  });
  it("час пришёл уложенной — рука занята с этого мига: новое дело в тот же проход не начинают", async () => {
    const { x, ids: [one, two] } = await deeds(1, 2), at = Date.now();
    await waits(x, one!, "3h");
    await x.run();
    await x.does(w(2), { do: "done", ticket: two, links: [] });
    // новое готово к работе в тот же час, что и ждущая
    const three = await x.does(R, { do: "case", title: "Дело 3", in: "3h" });
    busy(x);
    await x.run(at + 2 * HOUR);
    expect(x.row(w(1))!.state).toBe("stopped");
    await x.run(at + 3 * HOUR + MIN);
    expect(await atWork(x)).toEqual([one]);
    expect((await x.get(three)).state).toBe("next");
  });
  it("ждущая цель брошенной не считается, и слова о её деле ждут её часа, а не будят другую", async () => {
    const { x, ids: [one, two] } = await deeds(1, 2);
    await waits(x, one!, "3h");
    await x.run();
    await x.does(R, { do: "say", ticket: one, line: "дверь не трогай" });
    await x.run();
    expect([read(x, w(1)).includes("дверь не трогай"), read(x, w(2)).includes("дверь не трогай"), (await x.page()).goals[0]!.state]).toEqual([true, false, "go"]);
    expect(two).toBe("site-y2");
  });
});

describe("кто принимает", () => {
  const A = { text: "0 блокеров", ask: "session" }, B = { text: "на телефоне видно", ask: "session" }, OTHER = { text: "второе мнение", ask: "session:openai/gpt-6.2-astra" };
  const J = "site-y1-judge@laptop", ASTRA = "site-y1-judge-openai-gpt-6-2-astra@laptop", judges = (x: Site) => [...new Set(x.sent("role.wake").flatMap((f) => (f.name!.includes("judge") ? f.name! : [])))];
  it("строки одного ответчика принимает одна сессия, и она не та, что делала; у другой модели — своя", async () => {
    const x = await moored({ ready: [A] }), id = await x.does(R, { do: "case", title: "Кнопка", ready: [B, OTHER] });
    await x.run();
    await x.does(w(1), { do: "done", ticket: id, links: [] });
    await x.run();
    expect(read(x, J)).toContain(`Условие: ${A.text}`);
    await x.does(J, { do: "done", ticket: id, line: "чисто" });
    await x.run();
    expect([read(x, J).includes(`Условие: ${B.text}`), judges(x), (await x.get(id)).who]).toEqual([true, ["site-y1-judge"], J]);
    await x.does(J, { do: "done", ticket: id, line: "видно" });
    await x.run();
    expect([judges(x), (await x.get(id)).who, x.row(ASTRA)!.spec.model]).toEqual([["site-y1-judge", "site-y1-judge-openai-gpt-6-2-astra"], ASTRA, "gpt-6.2-astra"]);
    await x.does(ASTRA, { do: "done", ticket: id, line: "согласна" });
    await x.run();
    expect([(await x.get(id)).end, read(x, w(1)).includes("Прими")]).toEqual(["done", false]);
  });
  // чьё: стоп совета 1 янв. 2027, Astra 156, — строку, где модель названа прямо, принимала приёмщица другой модели, и дело кончалось её «да»: место отдавали по одному имени
  it("под нужным именем стоит та, что отвечала за другого, — строки другой модели ей не дают, и ведущая это слышит; имя освободили — принимает названная", async () => {
    const x = await moored({ ready: [A] }), id = await x.does(R, { do: "case", title: "Кнопка", ready: [OTHER] });
    await x.run();
    await x.does(w(1), { do: "done", ticket: id, links: [] });
    await x.run();
    await x.does(J, { do: "done", ticket: id, line: "чисто" });
    // с нею говорит человек: принявшая иначе ушла бы сама
    x.put(J, { callsign: ASTRA, spec: { ...x.row(J)!.spec, name: ASTRA.split("@")[0]!, human: YURI } });
    await x.run();
    await later(x, 40 * MIN);
    expect([(await x.get(id)).tasks.at(-1)!.who, read(x, ASTRA).includes(OTHER.text), read(x, R).includes(`имя ${ASTRA} занято`)]).toEqual([undefined, false, true]);
    x.put(ASTRA, { callsign: J, spec: { ...x.row(ASTRA)!.spec, name: J.split("@")[0]! } });
    await later(x, 20 * MIN);
    expect([(await x.get(id)).who, x.row(ASTRA)?.spec.model]).toEqual([ASTRA, "gpt-6.2-astra"]);
  });
  it("«нет» по второй строке возвращается к той же: смотрит только исправленное, а первую после правки — заново", async () => {
    const x = await moored({ ready: [A] }), id = await x.does(R, { do: "case", title: "Кнопка", ready: [B] });
    await x.run();
    await x.does(w(1), { do: "done", ticket: id, links: [] });
    await x.run();
    await x.does(J, { do: "done", ticket: id, line: "чисто" });
    await x.run();
    await x.does(J, { do: "done", ticket: id, line: "обрезана", no: true });
    await x.run();
    expect(read(x, w(1))).toContain("обрезана");
    await x.does(w(1), { do: "done", ticket: id, line: "сузила", links: [] });
    await x.run();
    for (const line of ["чисто", "видно"]) { expect((await x.get(id)).who).toBe(J); await x.does(J, { do: "done", ticket: id, line }); await x.run(); }
    expect([(await x.get(id)).end, judges(x)]).toEqual(["done", ["site-y1-judge"]]);
    expect(read(x, J)).toContain("В прошлый раз ты сказала «нет»: обрезана");
  });
  it("работнице сказано, что слияния, числа и приёмки ждать не ей; у дела без строк — ничего лишнего", async () => {
    const x = await moored(), [one, two] = [await x.does(R, { do: "case", title: "Кнопка", ready: [A] }), await x.does(R, { do: "case", title: "Забор" })];
    await x.run();
    expect([one, two].map((id) => read(x, `${id}@laptop`).includes("слияния, снимка числа и приёмки не жди"))).toEqual([true, false]);
  });
});

// ради чего правка: сколько дел делают, когда ждут почти все
it("у проекта, где ждут живой игры, за сутки начинают все дела, а не столько, сколько рук", async () => {
  const { x, ids } = await deeds(1, 6), talk = session("x@laptop", 9);
  expect(talk.callsign).toBe("x@laptop");
  for (const id of ids) { expect(await atWork(x)).toEqual([id]); await waits(x, id, "23h"); await x.run(); }
  await later(x, DAY);
  expect(await atWork(x)).toEqual(ids);
});
