// Слово человека: сказал и не ответил — это не молчание, и помнит это дело, сколько бы раз, о чём и под каким условием ни спросили снова.
// чьё: чтение совета 1 янв. 2027, род 2, и круги девятый — одиннадцатый; что своё — названо у тестов.
import { afterEach, describe, expect, it, vi } from "vitest";
import { apply, DAY, HOUR, later, MIN, moored, question, read, session, type Site, wrote, YURI } from "../../test/yard.ts";
import { pr } from "./yard/events.ts";

afterEach(() => void vi.useRealTimers());
const R = "root@laptop", W = "site-y1@laptop", J = "site-y1-judge@laptop", DB = "db@laptop", H = "helper@laptop";
const PAGE = { text: "вид принят", ask: "human" }, CLEAN = { text: "0 блокеров", ask: "session" };
const sends = async (x: Site, id: string) => { await x.does(W, { do: "done", ticket: id, line: "готово", links: [] }); await x.run(); };

describe("слово человека — не молчание", () => {
  it.each(["вопрос дела", "вопрос без дела", "приёмка человеком"])("%s: он сказал, а на вопрос не ответил — спросившая слышит сразу, и согласием это не станет ни в час, ни через сутки", async (kind) => {
    const x = await moored({ tags: [{ name: "db", lead: {} }] }), accept = kind === "приёмка человеком";
    await x.run();
    let id = kind === "вопрос без дела" ? "" : await x.does(R, { do: "case", title: "Чистка базы", tag: "db", ...(accept ? { ready: [PAGE] } : {}) });
    await x.run();
    if (accept) await sends(x, id);
    else id = await x.does(DB, { do: "task", ...(id ? { ticket: id } : {}), to: "human", title: "Стирать старое?", in: "2h", or: "сотру" });
    await x.run();
    x.m.read.length = 0;
    const said = x.need<{ notes?: { text: string }[] }>(await x.act(R, { do: "say", ticket: id, line: "не стирать: там отчёты", word: wrote(x, "не стирай") }));
    expect(said.notes).toEqual([expect.objectContaining({ text: expect.stringContaining(`question: ${await question(x, id)}`) })]);
    await x.run();
    expect(read(x, DB).split("там отчёты")).toHaveLength(2);
    await later(x, 3 * HOUR);
    await later(x, 2 * DAY);
    expect([read(x, DB), (await x.get(id)).state]).toEqual([expect.not.stringContaining("не возразил"), "you"]);
    x.need(await x.answers(id, "не стирай", accept ? { no: true } : {}));
    await x.run();
    expect((await x.get(id)).state).not.toBe("you");
  });
  it("его слово принесли правкой дела — вопрос в нём тоже больше не решается молчанием", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Чистка базы" });
    await x.run();
    await x.does(W, { do: "task", to: "human", title: "А журнал?", in: "1h", or: "сотру" });
    await x.does(R, { do: "task", ticket: id, to: "human", title: "Стирать?", in: "2h", or: "сотру" });
    await x.does(R, { do: "edit", ticket: id, gist: "кроме отчётов", line: "отчёты не трогать", word: wrote(x, "отчёты не трогай") });
    await later(x, 3 * HOUR);
    expect((await x.get(id)).state).toBe("you");
    // и тогда, когда тем же словом переписали сам вопрос: номер у него новый, а молчание прежнее
    const q = await question(x, id);
    await x.does(R, { do: "task", ticket: id, to: "human", title: "А копии?", in: "2h", or: "сотру" });
    await x.does(R, { do: "edit", ticket: id, title: "Чистка копий", line: "копии тоже", word: wrote(x, "копии тоже не трогай") });
    await later(x, 3 * HOUR);
    expect([(await x.get(id)).state, (await question(x, id)) > q]).toEqual(["you", true]);
  });
});

// чьё: девятый круг совета — слова человека помнил вопрос, а вопрос задают заново: через сутки молчание становилось согласием. Нашли все три модели, шестью путями
describe("человек высказался и не ответил — это помнит дело, сколько бы раз и о чём ни спросили снова", () => {
  const SAY = "не принимаю: слишком яркая", ACC = { text: "вид принят", ask: "human", code: true };
  const says = async (x: Site, id: string) => { x.need(await x.s.ask("yard.do", { project: "site", do: "say", ticket: id, line: SAY })); await x.run(); };
  const hands = async (x: Site, id: string, n = 1) => { await x.does(W, { do: "done", ticket: id, line: "готово", links: [`team/site#${n}`] }); await x.run(); };
  /** прошло двое суток: молчание ответило бы ещё в первые */
  const days = async (x: Site) => { for (let i = 0; i < 3; i++) await later(x, DAY + MIN); };
  it.each<[string, (x: Site, id: string) => Promise<unknown>]>([
    ["назвали ещё одну правку", (x, id) => x.does(W, { do: "say", ticket: id, line: "и ещё одна", links: ["team/site#2"] })],
    ["слитый запрос сам назвал дело", (x, id) => pr(x.s.env, x.outside, x.s.fleet, "site", { pr: "team/site#2", outcome: "merged", body: `Закрывает: ${id}`, text: "", by: "rev" }, "t2")],
    ["строку дела переписали", (x, id) => x.does(R, { do: "edit", ticket: id, ready: [{ ...ACC, text: "вид принят владельцем" }] })],
    ["строку сменило определение", (x) => apply(x, { ready: [{ ...ACC, text: "видел человек" }] })],
    ["заголовок сменили", (x, id) => x.does(R, { do: "edit", ticket: id, title: "Кнопка бледная" })],
    ["ведущая велела доделать", async (x, id) => { await x.does(R, { do: "task", ticket: id, title: "сделай бледнее" }); await x.run(); await hands(x, id); }],
    ["влили дубль", async (x, id) => { await x.does(R, { do: "drop", ticket: await x.does(R, { do: "case", title: "Кнопка режет глаз", in: "9h" }), into: id, line: "одно и то же" }); await x.run(); await hands(x, id); }],
  ])("%s: спросили снова, он молчит — не принято; слова его видны у нового вопроса, ведущая о них слышит, а «да» решает", async (what, again) => {
    const all = what.includes("определение"), x = await moored(all ? { ready: [ACC] } : {}), id = await x.does(R, { do: "case", title: "Кнопка", ...(all ? {} : { ready: [ACC] }) });
    await x.run();
    await hands(x, id);
    const q = await question(x, id);
    await says(x, id);
    await again(x, id);
    await x.run();
    expect([await question(x, id) > q, (await x.get(id)).tasks.at(-1)]).toEqual([true, expect.objectContaining({ kind: "ask", line: SAY })]);
    x.m.read.length = 0;
    await days(x);
    expect([(await x.get(id)).state, read(x, R)]).toEqual(["you", expect.stringContaining(`а сказал: ${SAY}`)]);
    for (const { question: k } of (await x.page()).asks.filter((a) => a.id === id)) x.need(await x.answers(id, "теперь хорошо", { question: k }));
    await x.run();
    // решил — и прежние слова больше не в счёт: строке, что осталась, хватит молчания
    await days(x);
    expect((await x.get(id)).end).toBe("done");
  });
  it("заголовок «переписали» на тот же самый: ничего не изменилось — вопрос, номер и хронология прежние", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Кнопка", ready: [PAGE] });
    await x.run();
    await sends(x, id);
    await says(x, id);
    const was = await x.get(id);
    expect(x.need<{ notes?: { sign: string }[] }>(await x.act(R, { do: "edit", ticket: id, title: "Кнопка", ready: [PAGE] })).notes).toEqual([expect.objectContaining({ sign: "уже так" })]);
    await x.run();
    expect(await x.get(id)).toEqual(was);
    // а сказанное при этом — не пропадает
    await x.does(R, { do: "edit", ticket: id, title: "Кнопка", line: "решаем завтра" });
    await x.run();
    expect([await question(x, id), (await x.get(id)).lines.at(-1)!.text]).toEqual([was.tasks.at(-1)!.question, "решаем завтра"]);
    await days(x);
    expect((await x.get(id)).state).toBe("you");
  });
  it.each(["без дела", "в деле"])("вопрос %s: он сказал, а не ответил; спросили снова со сроком — срока нет, и спросившая это знает; прежних слов и вариантов у нового вопроса нет", async (kind) => {
    const x = await moored(), ASK = { do: "task", to: "human", title: "Какой заказ первым?", options: ["17", "18"], in: "2h", or: "17" }, own = kind === "без дела", first = own ? undefined : await x.does(R, { do: "case", title: "Отгрузка" });
    await x.run();
    const id = await x.does(R, { ...ASK, ...(first ? { ticket: first } : {}) });
    x.need(await x.s.ask("yard.do", { project: "site", do: "say", ticket: id, line: "ни один: склад закрыт" }));
    x.need(await x.s.ask("yard.do", { project: "site", do: "say", ticket: id, line: "и завтра тоже" }));
    const said = x.need<{ notes?: { sign: string; text: string }[] }>(await x.act(R, { do: "task", to: "human", ticket: id, title: "А послезавтра?", in: "1h", or: "17" }));
    expect(said.notes).toEqual([expect.objectContaining({ sign: "вопрос заменён", text: expect.stringContaining("«Какой заказ первым?»") }), expect.objectContaining({ sign: "срока нет", text: expect.stringContaining("ни один: склад закрыт · и завтра тоже") })]);
    const now = (await x.page()).asks.find((a) => a.id === id)!;
    expect([now.text, now.options, now.or, now.till]).toEqual(["А послезавтра?", undefined, undefined, undefined]);
    await days(x);
    expect((await x.get(id)).state).toBe("you");
    x.need(await x.answers(id, "18"));
    await x.run();
    expect((await x.get(id)).tasks.findLast((t) => t.kind === "ask")).toMatchObject({ end: "done", line: "18", who: YURI });
  });
  // чьё: своя вычитка 1 янв. 2027
  it("возразил о готовом, а ответил на другой вопрос: возражение это не снимает — молчание приёмки не решит, а «да» о готовом решает", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Кнопка", ready: [PAGE] });
    await x.run();
    await sends(x, id);
    await says(x, id);
    await x.does(R, { do: "task", ticket: id, to: "human", title: "17 или 18?", in: "2h", or: "17" });
    x.need(await x.answers(id, "18"));
    await x.run();
    await days(x);
    expect([(await x.get(id)).state, (await x.get(id)).tasks.at(-1)!.line]).toEqual(["you", SAY]);
    x.need(await x.answers(id, "да"));
    await x.run();
    expect((await x.get(id)).end).toBe("done");
  });
  it("писал о вопросе, который в этот миг переписывали: слова всё равно о нём — молчание нового не решит, а спросившая их слышит", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Кнопка", ready: [PAGE] });
    await x.run();
    await sends(x, id);
    await x.does(R, { do: "edit", ticket: id, title: "Кнопка бледная" });
    expect((await x.page()).asks).toEqual([]);
    await says(x, id);
    await days(x);
    expect([(await x.get(id)).state, (await x.get(id)).tasks.at(-1)!.line, read(x, R)]).toEqual(["you", SAY, expect.stringContaining("сняли; зададут снова")]);
  });
  // чьё: десятый круг совета — «да» об одной строке стирало возражение о другой
  const WORDS = { text: "тексты приняты", ask: "human" };
  it.each([["вторая строка ждёт своей очереди", [PAGE, WORDS], {}], ["строку о другом поставили раньше", [PAGE], { ready: [WORDS, PAGE] }], ["прибавили замысел", [PAGE], { ready: [{ ...WORDS, plan: true }, PAGE] }]])("возразил о готовом, а «да» сказал о другом — %s: о прочих строках его молчание не согласие, пока не ответит на каждую", async (_what, ready, later_) => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Страница", ready });
    await x.run();
    await sends(x, id);
    await says(x, id);
    if (Object.keys(later_).length) await x.does(R, { do: "edit", ticket: id, title: "Страница иначе", ...later_ });
    await x.run();
    expect((await x.page()).asks.find((a) => a.id === id)).toMatchObject({ said: SAY });
    x.need(await x.answers(id, "это хорошо"));
    await x.run();
    await days(x);
    expect(await x.get(id)).toMatchObject({ state: "you", tasks: expect.arrayContaining([expect.objectContaining({ kind: "ask", line: SAY })]) });
    x.need(await x.answers(id, "и это"));
    await x.run();
    expect((await x.get(id)).end).toBe("done");
  });
  // чьё: своя вычитка 1 янв. 2027
  it("одну строку приняли молчанием, а о второй он возразил: молчанием принятую спрашивают снова — к которой из них возражение, неизвестно", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Страница", ready: [PAGE, WORDS] });
    await x.run();
    await sends(x, id);
    await later(x, DAY + MIN);
    expect((await x.get(id)).ready.map((l) => l.word)).toEqual(["yes", undefined]);
    await says(x, id);
    x.need(await x.answers(id, "тексты хорошие"));
    await x.run();
    await days(x);
    expect((await x.page()).asks.map((a) => [a.text, a.said])).toEqual([[PAGE.text, SAY]]);
    x.need(await x.answers(id, "да"));
    await x.run();
    expect((await x.get(id)).end).toBe("done");
  });
  it("сказал слово на вопрос ведущей, а она решила сама: приёмку его слово не запирает; дело сняли — сказанное потом «спросят снова» не обещает", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Кнопка", ready: [PAGE] });
    await x.run();
    await x.does(R, { do: "task", ticket: id, to: "human", title: "Синяя или красная?", in: "5h", or: "синяя" });
    x.need(await x.s.ask("yard.do", { project: "site", do: "say", ticket: id, line: "гляну вечером" }));
    await x.does(R, { do: "task", ticket: id, title: "делай синюю" });
    await x.run();
    await sends(x, id);
    await days(x);
    expect((await x.get(id)).end).toBe("done");
    const gone = await x.does(R, { do: "case", title: "Рамка", ready: [PAGE] });
    await x.run();
    await x.does(`${gone}@laptop`, { do: "done", ticket: gone, line: "готово", links: [] });
    await x.run();
    await x.does(R, { do: "drop", ticket: gone, line: "не нужна" });
    expect(x.need<{ notes?: { sign: string }[] }>(await x.s.ask("yard.do", { project: "site", do: "say", ticket: gone, line: "и не надо" })).notes?.map((n) => n.sign)).not.toContain("вопрос открыт");
  });
  it("вопрос без дела спросили иначе: на карточке и в пуше он один, новый, а прежний — в хронологии", async () => {
    const x = await moored(), id = await x.does(R, { do: "task", to: "human", title: "Выпуск", gist: "Какую версию выложить?", options: ["1", "2"], in: "3h", or: "прежнюю" });
    await x.does(R, { do: "task", to: "human", ticket: id, title: "Какую версию выложить сегодня?", in: "2h", or: "прежнюю" });
    const [ask, ...more] = (await x.page()).asks, { title, gist, lines } = await x.get(id);
    expect([ask!.text, ask!.title, ask!.options, more]).toEqual(["Какую версию выложить сегодня?", "Какую версию выложить сегодня?", undefined, []]);
    expect([title, gist, lines.at(-1)!.text]).toEqual(["Какую версию выложить сегодня?", "", "спросила иначе, а было: Выпуск. Какую версию выложить?"]);
  });
  it.each(["ведущая", "другая"])("он говорил о дубле, да не ответил, а в основном ему открыт вопрос: срока у того больше нет, и спросившая — %s — это знает", async (who) => {
    const x = await moored({}, [session(H, 6)]), asks = { do: "task", to: "human", in: "5h", or: "сниму" }, main = await x.does(R, { do: "case", title: "Дверь" }), dup = await x.does(who === "другая" ? H : R, { do: "case", title: "Дверь скрипит" });
    await x.run();
    await x.does(R, { ...asks, ticket: dup, title: "Снять дверь?" });
    x.need(await x.s.ask("yard.do", { project: "site", do: "say", ticket: dup, line: "дверь не снимать" }));
    await x.does(R, { ...asks, ticket: main, title: "Снять петли?" });
    await x.run();
    x.m.read.length = 0;
    const notes = x.need<{ notes?: { text: string }[] }>(who === "ведущая" ? await x.act(R, { do: "drop", ticket: dup, into: main, line: "одно" }) : await x.s.ask("yard.do", { project: "site", do: "drop", ticket: dup, into: main, line: "одно" })).notes?.map((n) => n.text).join() ?? "";
    await later(x, 6 * HOUR);
    await days(x);
    expect([(await x.get(main)).state, `${notes}${read(x, R)}`]).toEqual(["you", expect.stringMatching(/«дверь не снимать», поэтому и вопрос «Снять петли\?»/)]);
  });
  it("он говорил о дубле, да не ответил: дубль слили — не ответил он и основному", async () => {
    const x = await moored(), main = await x.does(R, { do: "case", title: "Кнопка", ready: [PAGE] }), dup = await x.does(R, { do: "case", title: "Кнопка яркая", ready: [PAGE] });
    await x.run();
    await x.does(`${dup}@laptop`, { do: "done", ticket: dup, line: "готово", links: [] });
    await x.run();
    await says(x, dup);
    await x.does(R, { do: "drop", ticket: dup, into: main, line: "одно и то же" });
    await x.run();
    await sends(x, main);
    await days(x);
    expect([(await x.get(main)).state, (await x.get(main)).tasks.at(-1)!.line]).toEqual(["you", SAY]);
  });
  // чьё: одиннадцатый круг совета — принятое молчанием прятали, а не гасили: строку или правку на время сняли, на прочее он ответил, вернули — ожило прежнее «возражений нет». Нашла Astra
  const DATA = { text: "данные целы", ask: "human", code: true }, EDIT = ["team/site@abcdef0"];
  it.each([
    ["строку", "до его слов", { ready: [WORDS] }, { ready: [DATA, WORDS] }], ["строку", "после его слов", { ready: [WORDS] }, { ready: [DATA, WORDS] }],
    ["правку", "до его слов", { links: [] }, { links: EDIT }], ["правку", "после его слов", { links: [] }, { links: EDIT }],
  ])("одну строку приняли молчанием, он возразил; %s сняли %s, он ответил о другой, и снятое вернули: спрашивают снова и молчанием не принимают", async (_what, when, away, back) => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Перенос", ready: [DATA, WORDS, CLEAN] }), edit = async (o: object) => { await x.does(R, { do: "edit", ticket: id, ...o }); await x.run(); }, own = "ready" in away ? { ready: [...away.ready, CLEAN] } : away;
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "готово", links: EDIT });
    await x.run();
    await later(x, DAY + MIN);
    expect((await x.get(id)).ready.map((l) => l.word)).toEqual(["yes", undefined, undefined]);
    if (when.startsWith("до")) await edit(own);
    await says(x, id);
    if (when.startsWith("после")) await edit(own);
    x.need(await x.answers(id, "тексты хорошие"));
    await x.run();
    await edit("ready" in back ? { ready: [...back.ready, CLEAN] } : back);
    if ((await x.get(id)).who === J) await x.does(J, { do: "done", ticket: id, line: "хорошо" });
    await days(x);
    expect((await x.page()).asks.map((a) => [a.text, a.said])).toEqual([[DATA.text, SAY]]);
    x.need(await x.answers(id, "да, целы"));
    await x.run();
    expect((await x.get(id)).ready.map((l) => l.word).slice(0, 2)).toEqual(["yes", "yes"]);
  });
  // чьё: одиннадцатый круг совета, «потом» Neon
  it("сказал о замысле, а ведущая велела писать иначе: её новый вопрос — снова со сроком. Вопрос снят слиянием — она ничего не решила, и срока нет", async () => {
    const PLAN = { text: "можно стирать", ask: "human", plan: true }, x = await moored(), id = await x.does(R, { do: "case", title: "Чистка", ready: [PLAN] }), ask = async (title: string) => x.need<{ notes?: { sign: string }[] }>(await x.act(R, { do: "task", ticket: id, to: "human", title, in: "2h", or: "синяя" })).notes?.map((n) => n.sign);
    await x.run();
    await sends(x, id);
    await says(x, id);
    await x.does(R, { do: "task", ticket: id, title: "напиши иначе" });
    await x.run();
    expect(await ask("Синяя?")).toBeUndefined();
    await later(x, 3 * HOUR);
    expect((await x.get(id)).tasks.findLast((t) => t.kind === "ask")).toMatchObject({ end: "done", line: "возражений нет: синяя" });
    // замысел сдан, и ведущая спросила ещё: он сказал, да не ответил, а вопрос сняло слияние
    await sends(x, id);
    expect(await ask("А рамка?")).toBeUndefined();
    await says(x, id);
    await x.does(R, { do: "drop", ticket: await x.does(R, { do: "case", title: "Чистка копий", in: "9h" }), into: id, line: "одно" });
    await x.run();
    expect([(await x.get(id)).who, await ask("Так что с рамкой?")]).toEqual([W, ["срока нет"]]);
  });
});
