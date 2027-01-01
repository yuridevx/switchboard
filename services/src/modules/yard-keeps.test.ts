// Сказанное цело — клетки таблицы «что хранится × что делают с делом» (yard-table.test.ts), которым мало одного действия: его «нет» и «да», слово о вставшем и конченном, сменившаяся ведущая, слияние до,
// посреди и после слова.
// чьё: второй взгляд code-2 на таблицу, 1 янв. 2027; у прочих названо.
import { afterEach, describe, expect, it, vi } from "vitest";
import { apply, atWrite, ciFailed, DAY, HOUR, later, MIN, moored, number, read, review, session, shut, type Site } from "../../test/yard.ts";
import { event } from "./work/contract.ts";

const R = "root@laptop", W = "site-y1@laptop", L = "fight@laptop", VIEW = { text: "вид принят", ask: "human" }, DOOR = { text: "дверь ровная", ask: "human" }, LED = { places: [{ path: "system", title: "Бот" }], tags: [{ name: "fight", title: "Бой", place: "system/fight", lead: {} }] };
afterEach(() => void vi.useRealTimers());
const sends = async (x: Site, id: string, links: string[] = []) => { await x.does(`${id}@laptop`, { do: "done", ticket: id, line: "готово", links }); await x.run(); };
const says = async (x: Site, id: string, line: string) => { x.need(await x.s.ask("yard.do", { project: "site", do: "say", ticket: id, line })); await x.run(); };
const days = async (x: Site) => { for (let i = 0; i < 3; i++) await later(x, DAY + MIN); };
const state = async (x: Site, id: string) => { const d = await x.get(id); return [d.state, d.end]; };
describe("его «нет» × условие сменили, а работы не было", () => {
  it.each<[string, (x: Site, id: string) => Promise<unknown>]>([
    ["строку дела переписали", (x, id) => x.does(R, { do: "edit", ticket: id, ready: [{ ...VIEW, text: "вид принят владельцем" }] })],
    ["строку сменило определение", (x) => apply(x, { pace: { rounds: 1 }, ready: [{ ...VIEW, text: "видел человек" }] })],
    ["назвали другую правку", (x, id) => x.does(R, { do: "edit", ticket: id, links: ["team/site@abcdef1"] })],
  ])("%s: круги вышли, он сказал «нет», спросили снова, он молчит — не принято", async (what, again) => {
    const all = what.includes("определение"), line = { ...VIEW, code: true }, x = await moored({ pace: { rounds: 1 }, ...(all ? { ready: [line] } : {}) }), id = await x.does(R, { do: "case", title: "Кнопка", ...(all ? {} : { ready: [line] }) });
    await x.run();
    await sends(x, id, ["team/site@abcdef0"]);
    x.need(await x.answers(id, "слишком яркая", { no: true }));
    await x.run();
    expect((await x.get(id)).state).toBe("stuck");
    await again(x, id);
    await x.run();
    expect((await x.get(id)).tasks.at(-1)).toMatchObject({ kind: "ask" });
    await days(x);
    expect(await state(x, id)).toEqual(["you", undefined]);
  });
});
describe("его «нет» × правку сняли", () => {
  // чьё: случайная проба 1 янв. 2027
  it("строка о коде больше не действует, а дело вернулось в работу: работница слышит его слова всё равно, и один раз", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Кнопка", ready: [{ ...VIEW, code: true }, { text: "правка слита", ask: "pr" }] });
    await x.run();
    await sends(x, id, ["team/site#7"]);
    x.need(await x.answers(id, "слишком яркая", { no: true }));
    await x.does(R, { do: "edit", ticket: id, links: [] });
    await x.run();
    expect([(await x.get(id)).who, read(x, W).split("слишком яркая").length]).toEqual([W, 2]);
  });
});
describe("известное «нет» × человека ещё спрашивают", () => {
  const MERGE = { text: "правка слита", ask: "pr" };
  // чьё: тринадцатый круг совета, C1 и A4 — отказ стоял за вопросом без срока, и его не слышал никто
  it("принял вид, сказал «спасибо» — спросили снова, а ревью просит правок: вопрос сняли, работница слышит сейчас; починила — спрашивают заново", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Крыльцо", ready: [VIEW, MERGE] });
    await x.run();
    await sends(x, id, ["team/site#7"]);
    x.need(await x.answers(id, "да"));
    await says(x, id, "спасибо");
    expect((await x.page()).asks.map((a) => a.text)).toEqual([VIEW.text]);
    await review(x, 7, "changes", "дыра в крыше");
    await x.run();
    expect([(await x.page()).asks, (await x.get(id)).who, read(x, W).split("дыра в крыше").length]).toEqual([[], W, 2]);
    await sends(x, id, ["team/site#7"]);
    expect((await x.page()).asks.map((a) => [a.text, a.said])).toEqual([[VIEW.text, "спасибо"]]);
  });
  it("ведущая спросила его о своём, а ревью просит правок: она слышит сейчас, а работница — как только он ответит", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Крыльцо", ready: [MERGE] });
    await x.run();
    await sends(x, id, ["team/site#7"]);
    await x.does(R, { do: "task", ticket: id, to: "human", title: "Красить?", in: "30h", or: "крашу" });
    await x.run();
    x.m.read.length = 0;
    await review(x, 7, "changes", "дыра в крыше");
    await x.run();
    expect([read(x, R), read(x, W)]).toEqual([expect.stringContaining("дыра в крыше"), ""]);
    x.need(await x.answers(id, "крась"));
    await x.run();
    expect([(await x.get(id)).who, read(x, W)]).toEqual([W, expect.stringContaining("дыра в крыше")]);
  });
  // чьё: тринадцатый круг совета, A5
  it("он сказал «нет», свободных рук нет, а слитый запрос сам назвал дело: его не спрашивают снова — работница слышит, и круг засчитан", async () => {
    const x = await moored({ pace: { size: 1, rounds: 2 } }), id = await x.does(R, { do: "case", title: "Кнопка", ready: [{ ...VIEW, code: true }] });
    await x.run();
    await sends(x, id, ["team/site#7"]);
    const other = await x.does(R, { do: "case", title: "Другое", urgent: true });
    await x.run();
    x.need(await x.answers(id, "слишком яркая", { no: true }));
    await review(x, 9, "merged", "", `Закрывает: ${id}`);
    await x.run();
    expect([(await x.page()).asks, (await x.get(id)).state]).toEqual([[], "next"]);
    await sends(x, other);
    expect([(await x.get(id)).who, read(x, W)]).toEqual([W, expect.stringContaining("слишком яркая")]);
    await sends(x, id, ["team/site#7"]);
    x.need(await x.answers(id, "всё ещё яркая", { no: true }));
    await x.run();
    expect((await x.get(id)).state).toBe("stuck");
  });
});
describe("его «да» × возразил позже", () => {
  // чьё: приёмка code-triage, 1 янв. 2027
  it("возразил, ответил на обе строки и возразил снова: на карточке — только то, что ещё в силе", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Крыльцо", ready: [DOOR, VIEW] });
    await x.run();
    await sends(x, id);
    await says(x, id, "дверь скрипит");
    for (const line of ["смазали — хорошо", "и вид хороший"]) { expect((await x.page()).asks[0]!.said).toBe("дверь скрипит"); x.need(await x.answers(id, line)); await x.run(); }
    expect((await x.get(id)).end).toBe("done");
    const again = await x.does(R, { do: "case", title: "Крыльцо снова", ready: [DOOR, VIEW, { text: "0 блокеров", ask: "session" }] });
    await x.run();
    await sends(x, again);
    await says(x, again, "дверь скрипит");
    await says(x, again, "и ручка");
    expect((await x.page()).asks[0]!.said).toBe("дверь скрипит · и ручка");
    for (const line of ["хорошо", "хорошо"]) { x.need(await x.answers(again, line)); await x.run(); }
    await says(x, again, "а порог высокий");
    await x.does(`${again}-judge@laptop`, { do: "done", ticket: again, line: "чисто" });
    await x.run();
    expect((await x.page()).asks.map((a) => a.said)).toEqual(["а порог высокий"]);
  });
  it("принял одну строку сам, при вопросе о другой возразил, на другую ответил «да»: возражение в силе для первой — дело не кончено", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Крыльцо", ready: [DOOR, VIEW] });
    await x.run();
    await sends(x, id);
    x.need(await x.answers(id, "да"));
    await x.run();
    await says(x, id, "стоп, дверь всё-таки скрипит");
    x.need(await x.answers(id, "вид хороший"));
    await x.run();
    await days(x);
    expect(await state(x, id)).toEqual(["you", undefined]);
  });
  it("принял сам, дело ждёт слияния, он передумал: слили — дело не кончено без него", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Крыльцо", ready: [DOOR, { text: "правка слита", ask: "pr" }] });
    await x.run();
    await sends(x, id, ["team/site#7"]);
    x.need(await x.answers(id, "да"));
    await x.run();
    await says(x, id, "передумал: дверь скрипит, не сливайте");
    x.prs.set(7, shut(true));
    await review(x, 7, "merged");
    await x.run();
    await days(x);
    expect(await state(x, id)).toEqual(["you", undefined]);
  });
});
describe("слово о вставшем деле × делать некому", () => {
  it("работница вернула «не выходит», дело ждёт ведущую, человек сказал, как сделать: ведущая это слышит раньше, чем решит", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Крыльцо" });
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "нет ключа", no: true });
    await x.run();
    x.m.read.length = 0;
    await says(x, id, "ключ под ковриком");
    await days(x);
    expect([(await x.get(id)).state, read(x, R)]).toEqual(["stuck", expect.stringContaining("ключ под ковриком")]);
  });
  it("замысел не приняли, круги вышли, человек сказал, как: ведущая это слышит", async () => {
    const x = await moored({ pace: { rounds: 1 } }), id = await x.does(R, { do: "case", title: "Крыльцо", ready: [{ text: "замысел верный", ask: "session", plan: true }] });
    await x.run();
    await sends(x, id);
    await x.does(`${id}-judge@laptop`, { do: "done", ticket: id, line: "нет чертежа", no: true });
    await x.run();
    x.m.read.length = 0;
    await says(x, id, "чертёж в папке");
    await days(x);
    expect([(await x.get(id)).state, read(x, R)]).toEqual(["stuck", expect.stringContaining("чертёж в папке")]);
  });
});
describe("слово о правке, что на время снята × дубль слит раньше слова", () => {
  const PR = { text: "правка слита", ask: "pr" };
  const act = async (merge: boolean) => {
    const x = await moored(), into = await x.does(R, { do: "case", title: "Основное", ready: [PR] }), dup = merge ? await x.does(R, { do: "case", title: "Дубль", ready: [PR] }) : into;
    await x.run();
    await sends(x, dup, ["team/site#7"]);
    await x.does(R, { do: "edit", ticket: dup, links: [] });
    if (merge) await x.does(R, { do: "drop", ticket: dup, into, line: "одно" });
    await x.run();
    await review(x, 7, "changes", "дыра в крыше");
    await x.run();
    await x.does(R, { do: "edit", ticket: into, links: ["team/site#7"] });
    await days(x);
    return read(x, `${into}@laptop`) + read(x, R);
  };
  it("без слияния слово доходит", async () => { expect(await act(false)).toContain("дыра в крыше"); });
  it("слили раньше, чем ревью сказало: слово доходит так же", async () => { expect(await act(true)).toContain("дыра в крыше"); });
});
describe("поручение", () => {
  it("поручение сдано, ответ у давшей; человек говорит «неверно»: давшая это слышит", async () => {
    const x = await moored({}, [session("hand@laptop", 2)]), id = await x.does(R, { do: "task", to: "hand@laptop", title: "посчитай прогоны" });
    await x.run();
    await x.does("hand@laptop", { do: "done", ticket: id, line: "сорок" });
    await x.run();
    x.m.read.length = 0;
    await says(x, id, "неверно: считай без холостых");
    await later(x, 30 * HOUR);
    expect(read(x, R) + read(x, "hand@laptop")).toContain("считай без холостых");
  });
  it("сдано, соседка дописала о нём; давшая вернула его через двое суток: исполнительница дописанное слышит", async () => {
    const x = await moored({}, [session("hand@laptop", 2), session("near@laptop", 3)]), id = await x.does(R, { do: "task", to: "hand@laptop", title: "посчитай прогоны" });
    await x.run();
    await x.does("hand@laptop", { do: "done", ticket: id, line: "сорок" });
    await x.run();
    await x.does("near@laptop", { do: "say", ticket: id, line: "холостые в журнале B" });
    for (let i = 0; i < 2; i++) await later(x, DAY + MIN);
    x.heard();
    await x.does(R, { do: "task", ticket: id, title: "без холостых" });
    await x.run();
    expect(x.heard()).toContainEqual({ to: "hand@laptop", text: expect.stringContaining("холостые в журнале B") });
  });
  // чьё: двенадцатый круг совета, A4
  it("правку сняли, её забраковали и вернули: исполнительница поручения слышит отказ, один раз", async () => {
    const x = await moored({}, [session("hand@laptop", 2)]), id = await x.does(R, { do: "task", to: "hand@laptop", title: "почини", links: ["team/site#8"] });
    await x.run();
    await x.does(R, { do: "edit", ticket: id, links: [] });
    await review(x, 8, "changes", "почини тест");
    await x.does(R, { do: "edit", ticket: id, links: ["team/site#8"] });
    for (let i = 0; i < 3; i++) await later(x, 11 * MIN);
    expect(read(x, "hand@laptop").split("почини тест")).toHaveLength(2);
  });
  // чьё: тринадцатый круг совета, 145
  it.each(["вопрос ему", "работа"])("кончено (%s), он говорит «второй раз не надо», а давшая спрашивает в нём же «повторить?» со сроком: молчание — не согласие", async (kind) => {
    const x = await moored({}, [session("hand@laptop", 2)]), ASK = { do: "task", to: "human", in: "2h", or: "повторяю" }, id = await x.does(R, kind === "работа" ? { do: "task", to: "hand@laptop", title: "спиши долг" } : { ...ASK, title: "Списать долг?" });
    await x.run();
    if (kind === "работа") await x.does("hand@laptop", { do: "done", ticket: id, line: "списала" }); else x.need(await x.answers(id, "да"));
    await x.run();
    await says(x, id, "второй раз не списывайте");
    await x.does(R, { ...ASK, ticket: id, title: "Повторить?" });
    await later(x, 5 * HOUR);
    expect((await x.page()).asks.map((a) => a.said)).toEqual(["второй раз не списывайте"]);
  });
});
describe("вопрос ведущей", () => {
  it("о вопросе дубля он сказал, не ответив; дубль слили с принимаемым, ведущая спросила то же снова со сроком: молчание не согласие", async () => {
    const x = await moored(), into = await x.does(R, { do: "case", title: "Кнопка", ready: [{ text: "вид принят", ask: "human" }] }), dup = await x.does(R, { do: "case", title: "Кнопка яркая" }), ASK = { do: "task", to: "human", title: "Сделать синей?", in: "5h", or: "делаю синей" };
    await x.run();
    await x.does(`${into}@laptop`, { do: "done", ticket: into, line: "готово", links: [] });
    await x.run();
    await x.does(R, { ...ASK, ticket: dup });
    await says(x, dup, "только не синей");
    await x.does(R, { do: "drop", ticket: dup, into, line: "одно" });
    await x.run();
    await x.does(R, { ...ASK, ticket: into });
    await days(x);
    expect((await x.get(into)).tasks.findLast((t) => t.kind === "ask")!.line ?? "").not.toContain("возражений нет");
  });
});
describe("«да» со словами", () => {
  // чьё: тринадцатый круг совета, 146
  it("принял замысел с оговоркой: её слышит и ведущая, и работница", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Чистка", ready: [{ text: "можно стирать", ask: "human", plan: true }] });
    await x.run();
    await sends(x, id);
    x.m.read.length = 0;
    x.need(await x.answers(id, "да, только кроме отчётов"));
    await x.run();
    expect([read(x, R), read(x, W)]).toEqual([expect.stringContaining("кроме отчётов"), expect.stringContaining("кроме отчётов")]);
  });
  it("принял строку и добавил, что поправить: кто-то это слышит", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Крыльцо", ready: [{ text: "вид принят", ask: "human" }] });
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "готово", links: [] });
    await x.run();
    x.m.read.length = 0;
    x.need(await x.answers(id, "да, только перекрась дверь"));
    await x.run();
    await days(x);
    expect(read(x, R) + read(x, W)).toContain("перекрась дверь");
  });
});
describe("ведущая", () => {
  it("спросила человека, потом её сессию сменила другая: его ответ слышит нынешняя", async () => {
    const x = await moored(LED, [session(L, 4)]), id = await x.does(L, { do: "case", title: "Дверь", tag: "fight", ready: [{ text: "ровная", ask: "session" }] });
    await x.run();
    await x.does(`${id}@laptop`, { do: "done", ticket: id, line: "готово", links: [] });
    await x.run();
    await x.does(L, { do: "task", ticket: id, to: "human", title: "Красить?", in: "5h", or: "крашу" });
    await x.run();
    x.put(L, session(L, 9));
    await x.run();
    x.need(await x.answers(id, "не красить, менять"));
    await x.run();
    await later(x, DAY + MIN);
    expect(read(x, L)).toContain("не красить, менять");
  });
  it("дело перешло другой цели с открытым вопросом человеку; он сказал, не ответив: нынешняя ведущая слышит раньше, чем через сутки", async () => {
    const x = await moored(LED, [session(L, 4)]), id = await x.does(R, { do: "case", title: "Дверь" });
    await x.run();
    await x.does(R, { do: "task", ticket: id, to: "human", title: "Красить?", in: "5h", or: "крашу" });
    await x.does(R, { do: "edit", ticket: id, tag: "fight" });
    await x.run();
    x.need(await x.s.ask("yard.do", { project: "site", do: "say", ticket: id, line: "не красить, менять" }));
    await later(x, 60 * MIN);
    expect(read(x, L)).toContain("не красить, менять");
  });
});
describe("под присмотром числа", () => {
  // чьё: двенадцатый круг совета, B1
  it("на правке упали проверки: дело снова в работе, работница слышит отказ один раз, починила — кончено", async () => {
    const x = await moored({ hook: "ci", numbers: { err: number({ tag: "project" }) } }), id = await x.does(R, { do: "case", title: "Дверь", ready: [{ text: "правка слита", ask: "pr" }, { text: "ошибок нет", ask: "number:err" }] });
    x.prs.set(7, shut(true));
    await x.run();
    await sends(x, id, ["team/site#7"]);
    for (let i = 0; i < 2; i++) await later(x, 2 * HOUR);
    expect((await x.get(id)).state).toBe("watch");
    await ciFailed(x, "team/site#7");
    await x.run();
    // пришла уже другая работница: слова отказа у неё и в задаче, и в «Что было», а ввод один
    expect([(await x.get(id)).who, x.m.read.filter((r) => r.to === W && String((r.frame as { text?: string }).text).includes("упала сборка")).length]).toEqual([W, 1]);
    await sends(x, id, ["team/site#7"]);
    for (let i = 0; i < 5; i++) await later(x, DAY + MIN);
    expect((await x.get(id)).end).toBe("done");
  });
});
describe("приёмка", () => {
  it("после сдачи, пока приёмщицу открывают, ведущая дописала подробности одной частью для машин: приёмщица узнаёт, где они", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Дверь", ready: [{ text: "ровная", ask: "session" }] });
    await x.run();
    await x.does(`${id}@laptop`, { do: "done", ticket: id, line: "готово", links: [] });
    await x.does(R, { do: "say", ticket: id, machine: "мерить по левому краю" });
    await x.run();
    expect(read(x, `${id}-judge@laptop`)).toContain("подробности — в части для машин");
    expect((await x.get(id)).machine).toContain("мерить по левому краю");
  });
});
const pair = async (def: object = {}, dupIn?: string) => { const x = await moored(def), into = await x.does(R, { do: "case", title: "Основное", ready: [VIEW] }), dup = await x.does(R, { do: "case", title: "Дубль", ready: [VIEW], ...(dupIn ? { in: dupIn } : {}) }); await x.run(); return { x, into, dup, merge: () => x.act(R, { do: "drop", ticket: dup, into, line: "одно" }) }; };
describe("слияние", () => {
  it.each([["делают", false], ["сдано", true]])("его «нет» о дубле, круги вышли, × слили, основное %s: работница основного слова слышит", async (_, handed) => {
    const { x, into, dup, merge } = await pair({ pace: { rounds: 1 } });
    await sends(x, dup);
    if (handed) await sends(x, into);
    x.need(await x.answers(dup, "слишком яркая", { no: true }));
    await x.run();
    x.need(await merge());
    await later(x, 20 * MIN);
    expect([(await x.get(into)).state, read(x, `${into}@laptop`)]).toEqual(["go", expect.stringContaining("слишком яркая")]);
  });
  it("слово ведущей дублю, до которого не дошла рука, × слили: работница основного слышит", async () => {
    const { x, into, dup, merge } = await pair({}, "9h");
    await x.does(R, { do: "say", ticket: dup, line: "начни с крыши" });
    await x.run();
    x.need(await merge());
    await later(x, 20 * MIN);
    expect(read(x, `${into}@laptop`)).toContain("начни с крыши");
  });
  it("его ответ на вопрос дубля × тут же слили: работница основного слышит", async () => {
    const { x, into, dup, merge } = await pair();
    await x.does(R, { do: "task", ticket: dup, to: "human", title: "Красить?", in: "5h", or: "крашу" });
    x.need(await x.answers(dup, "не красить, менять"));
    x.need(await merge());
    await later(x, 20 * MIN);
    expect(read(x, `${into}@laptop`)).toContain("не красить, менять");
  });
  it("срок работницы основного × влили дубль: час её прежний, и в него будят", async () => {
    const { x, into, merge } = await pair();
    await x.does(`${into}@laptop`, { do: "say", ticket: into, line: "жду сборку", in: "3h", or: "проверю сборку" });
    x.need(await merge());
    await later(x, 2 * HOUR);
    x.m.read.length = 0;
    await later(x, 2 * HOUR);
    expect(read(x, `${into}@laptop`)).toContain("Срок пришёл: проверю сборку");
  });
  it("событие с ключом дубля в любой миг слияния: слова слышит работница основного", async () => {
    let at = 0;
    for (; ; at++) {
      const x = await moored(), say = (text: string) => event(x.s.env, x.outside, x.s.fleet, { project: "site", key: "secret:db", text, by: ".secrets", trace: `t${Math.random()}` }), into = await x.does(R, { do: "case", title: "Основное" }), dup = (await say("звонок в 7")).id, merge = () => x.act(R, { do: "drop", ticket: dup, into, line: "одно" });
      await x.run();
      const came = atWrite(at, () => say("звонок в 8")), r = await merge();
      if (!came()) break;
      if (!r.ok) x.need(await merge());
      await later(x, 20 * MIN);
      expect(read(x, `${into}@laptop`), `запись ${at}`).toContain("звонок в 8");
    }
    expect(at).toBeGreaterThan(0);
  });
});
