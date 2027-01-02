// Работницы «Верфи» в списке сессий: имя называет дело, под корневой их держит одна папка, принявшая уходит. Здесь же мелочи первого дня, до переезда следующего проекта.
// чьё: вопрос владельца 1 янв. 2027 — что делает куча сессий внизу списка, где у всех десяти имя «работник: весь проект» (y61); остальное — y20 и y36, нашла ведущая проекта.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ok, type YardCase, yardGet } from "@sb/protocol";
import { records } from "../records.ts";
import { drop, list } from "./clock/contract.ts";
import { toolContent } from "./mcp/mcp.ts";
import { newest } from "./yard/words.ts";
import { basePassword, shopDb } from "../../test/workshop.ts";
import { post, shop } from "../../test/yard-shop.ts";
import { FILE, HOUR, MIN, moored, number, read, session, type Site, YURI } from "../../test/yard.ts";

const R = "root@laptop", W = "site-y1@laptop", J = "site-y1-judge@laptop", H = "helper@laptop", FOLDER = "site-hands@laptop", CLEAN = { text: "0 блокеров", ask: "session" };
afterEach(() => void vi.useRealTimers());
const title = (x: Site, c: string) => x.row(c)?.spec.title;
const under = (x: Site, c: string) => x.s.state.sessions.find((s) => s.serial === x.row(c)?.spec.under)?.callsign;
type Said = { notes?: { sign: string; text: string }[] };

describe("имя и место", () => {
  it("имя — роль и начало заголовка дела целыми словами; короткий заголовок — весь", async () => {
    const x = await moored(), [one] = [await x.does(R, { do: "case", title: "Форк: четыре секунды ничего не видно", ready: [CLEAN] }), await x.does(R, { do: "case", title: "Забор" }), await x.does(R, { do: "case", title: "Переподключениеклиентабезобрыва" })];
    await x.run();
    await x.does(W, { do: "done", ticket: one, links: [] });
    await x.run();
    expect([W, J, "site-y2@laptop", "site-y3@laptop"].map((c) => title(x, c))).toEqual(["работник: Форк: четыре секунды…", "приёмка: Форк: четыре секунды…", "работник: Забор", "работник: Переподключениеклиентабе…"]);
  });
  it("руки верхней цели держит одна папка под корневой; у цели со своей ведущей — стоят под нею; опустела — остаётся", async () => {
    const x = await moored({ tags: [{ name: "road", lead: {} }] }), at = Date.now();
    // папку заводят, как только у верхней цели есть дело, — раньше первой руки
    const later = await x.does(R, { do: "case", title: "Потом", in: "9h" });
    await x.run();
    const ids = [await x.does(R, { do: "case", title: "Первое", ready: [CLEAN] }), await x.does(R, { do: "case", title: "Второе" }), await x.does(R, { do: "case", title: "Дорога", tag: "road" })];
    await x.run();
    expect([...ids.map((id) => `${id}@laptop`), FOLDER].map((c) => under(x, c))).toEqual([FOLDER, FOLDER, "road@laptop", R]);
    expect([x.row(FOLDER), x.sent("session.open").length]).toMatchObject([{ state: "stopped", fresh: true, by: ".yard", spec: { title: "Работники Верфи" } }, 1]);
    for (const id of ids) await x.does(`${id}@laptop`, { do: "done", ticket: id, links: [] });
    await x.run();
    expect(under(x, `${ids[0]}-judge@laptop`)).toBe(FOLDER);
    await x.does(`${ids[0]}-judge@laptop`, { do: "done", ticket: ids[0] });
    await x.does(R, { do: "drop", ticket: later, line: "не нужно" });
    await x.run(at + 5 * HOUR);
    expect(x.s.state.sessions.map((s) => s.callsign).sort()).toEqual(["road@laptop", R, FOLDER]);
  });
  it("папку завести не вышло — работница открыта всё равно, под корневой", async () => {
    const x = await moored();
    x.broken.set("session.open", "forbidden: нельзя");
    await x.does(R, { do: "case", title: "Забор" });
    await x.run();
    expect([x.row(W)?.state, under(x, W)]).toEqual(["idle", R]);
  });
  it("приняла — ушла, хотя дело ещё ждёт слияния, а работница на месте; сказала «нет» — ждёт исправленного; новую правку смотрит новая", async () => {
    const x = await moored({ ready: [{ ...CLEAN, code: true }, { text: "правка слита", ask: "pr", code: true }] }), id = await x.does(R, { do: "case", title: "Кнопка" }), hands = (link: string) => x.does(W, { do: "done", ticket: id, line: "готово", links: [link] });
    await x.run();
    await hands("team/site#7");
    await x.run();
    await x.does(J, { do: "done", ticket: id, line: "обрезана", no: true });
    await x.run(Date.now() + 20 * MIN);
    expect([x.row(J)?.state, x.row(W)?.state]).toEqual(["idle", "idle"]);
    await hands("team/site#7");
    await x.run();
    await x.does(J, { do: "done", ticket: id, line: "видно" });
    await x.run(Date.now() + 10 * MIN);
    await x.run(Date.now() + 10 * MIN);
    expect([x.row(J), x.row(W)?.state, (await x.get(id)).step]).toEqual([undefined, "idle", expect.stringContaining("правка слита — «рано»")]);
    await x.does(W, { do: "say", ticket: id, line: "ещё одна", links: ["team/site#8"] });
    await x.run();
    // у новой и имя новое: сказанное прежней до неё не дойдёт
    expect([x.row(J), x.row("site-y1-judge-2@laptop")?.state, (await x.get(id)).who]).toEqual([undefined, "idle", "site-y1-judge-2@laptop"]);
  });
});

// чьё: «нет» приёмки y61, 1 янв. 2027 — принявшая уходила, а её строка была впереди, и на неё открывали вторую
it("приёмка → слияние → своя строка: всё принимает одна сессия, сколько бы ни ждали слияния; приняла последнюю — ушла, хотя дело ещё под присмотром", async () => {
  const x = await moored({ ready: [{ ...CLEAN, code: true }, { text: "правка слита", ask: "pr", code: true }] }), id = await x.does(R, { do: "case", title: "Кнопка", ready: [{ text: "на телефоне видно", ask: "session" }] }), who = () => x.row(J)?.serial;
  await x.run();
  await x.does(W, { do: "done", ticket: id, line: "готово", links: ["team/site#7"] });
  await x.run();
  await x.does(J, { do: "done", ticket: id, line: "чисто" });
  const first = who();
  for (let i = 0; i < 3; i++) await x.run(Date.now() + 50 * MIN);
  expect([who(), x.row(J)?.state]).toEqual([first, "stopped"]);
  x.prs.set(7, () => ({ state: "closed", merged: true, merged_at: new Date().toISOString() }));
  await x.run(Date.now() + 40 * MIN);
  expect([(await x.get(id)).who, who(), read(x, J).includes("Условие: на телефоне видно"), x.sent("role.wake").filter((f) => f.name === J.split("@")[0]).length]).toEqual([J, first, true, 1]);
  await x.does(J, { do: "done", ticket: id, line: "видно" });
  await x.run(Date.now() + 20 * MIN);
  expect([(await x.get(id)).end, x.row(J)]).toEqual(["done", undefined]);
});

describe("мелочи первого дня", () => {
  it("применили тот же файл — ответ говорит, что действует прежнее; сменился хоть один — молчит", async () => {
    const x = await moored(), notes = async () => x.need<Said>(await x.apply()).notes?.find((n) => n.sign === "то же")?.text;
    expect(await notes()).toContain("повтори через полминуты");
    x.repo.files[FILE] = JSON.stringify({ project: "site", pace: { size: 3 } });
    expect([await notes(), await notes()]).toEqual([undefined, expect.stringContaining("yard.json тот же, что уже действует")]);
    // чьё: совет 1 янв. 2027, Neon — час определения сдвигался, и строка о числе ждала снимка новее него, у суточного — ещё сутки
    const at = async () => (await x.db().all<{ at: number }>("SELECT at FROM def"))[0]!.at, was = await at();
    await x.run(Date.now() + HOUR);
    await notes();
    expect(await at()).toBe(was);
  });
  // чьё: дело pmx6r0757-y85 — пять ведущих POE2 звали применение дважды: машина отправляла правку позже, чем служба читала файл
  it("ведущая применяет сразу после правки: служба ждёт, пока машина отправит файл, и действует он; не ушёл или машина молчит — отказ словами, действует прежнее", async () => {
    const x = await moored(), size = async () => JSON.parse((await x.db().all<{ json: string }>("SELECT json FROM def"))[0]!.json).pace?.size as number | undefined;
    const apply = () => x.as(R, "yard.apply", { project: "site" }), def = (n: number, o: object = {}) => JSON.stringify({ project: "site", pace: { size: n }, ...o });
    x.late.set("memory.send", async () => { x.repo.files[FILE] = def(3); });
    expect([x.need<Said>(await apply()).notes, await size(), x.sent("memory.send").map((f) => f.to)]).toEqual([undefined, 3, [R]]);
    x.late.clear();
    // в git лежит новое, но не то, что правила ведущая: её правку проверка памяти не приняла
    x.repo.files[FILE] = def(4);
    const answer = x.s.state.answer, left = (...waits: string[]) => void (x.s.state.answer = (f) => (f.type === "memory.send" ? ok(f.id!, { waits }) : answer(f)));
    left(FILE);
    expect([await apply(), await size()]).toMatchObject([{ ok: false, error: "bad_yard", why: expect.stringContaining("твоя правка yard.json в git не ушла") }, 3]);
    // не ушёл файл, который определение называет, — то же; посторонняя правка применению не мешает
    x.repo.files[FILE] = def(5, { persist: "persist.md" }); x.repo.files["persist.md"] = "Работай";
    left("persist.md");
    expect([await apply(), await size()]).toMatchObject([{ ok: false, error: "bad_yard", why: expect.stringContaining("твоя правка persist.md в git не ушла") }, 3]);
    left("memory/plan.md");
    expect([(await apply()).ok, await size()]).toEqual([true, 5]);
    x.s.state.answer = answer;
    x.broken.set("memory.send", "связи нет");
    x.repo.files[FILE] = def(6);
    expect([await apply(), await size()]).toMatchObject([{ ok: false, error: "bad_yard", why: expect.stringMatching(/машина не сказала.*связи нет.*повтори yard_apply/) }, 5]);
    // человек копии памяти не держит: ждать некого
    expect([(await x.apply()).ok, await size()]).toEqual([true, 6]);
  });
  // чьё: дело pmx6r0757-y85 — у POE2 175 чисел из 248 были ничьими и выглядели живыми
  it("числа без цели ответ считает и называет первые; у каждого есть цель — молчит", async () => {
    const x = await moored(), stray = async (numbers: object) => { x.repo.files[FILE] = JSON.stringify({ project: "site", numbers }); return x.need<Said>(await x.apply()).notes?.find((n) => n.sign === "без цели")?.text; };
    const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`n${i + 1}`, number()]));
    expect(await stray({ own: number({ tag: "project" }), ...many(7) })).toContain("чисел без цели: 7 из 8 — n1, n2, n3, n4, n5 и другие.");
    expect(await stray({ own: number({ tag: "project" }), ...many(2) })).toContain("2 из 3 — n1, n2.");
    expect(await stray({ own: number({ tag: "project" }) })).toBeUndefined();
  });
  // чьё: совет 1 янв. 2027, Opus — применение оборвалось, едва записав определение: правил часов нет, а повтор того же файла их не ставил
  it("определение записано, а до часов дело не дошло: повтор того же файла ставит и проход, и команду срока", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Забор" }), rules = async () => (await list(x.s.env, x.s.fleet, "yard/site/")).map((t) => t.id).filter((t) => /pass$|when\//.test(t));
    await x.run();
    await x.does(W, { do: "say", ticket: id, line: "жду сборку", in: "3h", or: "сниму", when: { run: "build", for: "10s", every: "5m" } });
    await x.run();
    const had = await rules();
    expect(had).toEqual(expect.arrayContaining(["yard/site/pass", `yard/site/when/${id.split("-y")[1]}`]));
    await drop(x.s.env, x.s.fleet, { prefix: "yard/site/" });
    expect(await rules()).toEqual([]);
    expect(x.need<Said>(await x.apply()).notes?.some((n) => n.sign === "то же")).toBe(true);
    expect((await rules()).sort()).toEqual(had.sort());
  });
  // чьё: «нет» приёмки y36, 1 янв. 2027 — тот же yard.json, и новый текст запроса не применялся, сколько ни повторяй
  it("сменился только файл запроса числа — в книге новый текст, ответ о «том же» молчит, и снимок нужен новее этой смены", async () => {
    const x = await moored(), SQL = "numbers/deaths.sql", notes = async () => x.need<Said>(await x.apply()).notes?.find((n) => n.sign === "то же")?.text;
    const book = async () => (await records(x.s.env, x.s.fleet, "book", [], "site").first<{ query: string }>("SELECT query FROM numbers"))?.query, at = async () => (await x.db().all<{ at: number }>("SELECT at FROM def"))[0]!.at;
    expect(await basePassword(x.s, "falcon-db")).toMatchObject({ ok: true });
    x.repo.files[FILE] = JSON.stringify({ project: "site", connections: { j: { kind: "clickhouse", url: "https://ch.test:8443/", user: "r", key: "falcon-db" } }, numbers: { deaths: { title: "Смертей", from: "j", query: SQL, goal: "≤ 7 в час", every: "15m" } } });
    x.repo.files[SQL] = "SELECT 1 AS value";
    expect([await notes(), await book()]).toEqual([undefined, "SELECT 1 AS value"]);
    const was = await at();
    await x.run(Date.now() + MIN);
    x.repo.files[SQL] = "SELECT 2 AS value";
    expect([await notes(), await book(), (await at()) > was]).toEqual([undefined, "SELECT 2 AS value", true]);
    expect(await notes()).toContain("тот же");
  });
  // чьё: совет 1 янв. 2027, Astra 182 и 174 — ветка оставалась без ведущей молча, а папку запускали и давали ей дело
  it("имя папки занято: тег со своей ведущей его не берёт, и исполнительницей папку не назвать", async () => {
    const x = await moored(), define = (tags: object[]) => { x.repo.files[FILE] = JSON.stringify({ project: "site", tags }); return x.apply(); };
    await x.does(R, { do: "case", title: "Забор" });
    await x.run();
    expect(await define([{ name: "site-hands", lead: {} }])).toMatchObject({ ok: false, error: "bad_yard", why: expect.stringContaining("tags.0.name: site-hands — так зовётся папка работниц") });
    expect(await define([{ name: "site-hands", title: "Просто тег" }])).toMatchObject({ ok: true });
    expect(await x.act(R, { do: "case", title: "Ещё", to: FOLDER })).toMatchObject({ ok: false, error: "not_given", why: expect.stringContaining("это папка") });
    expect(x.row(FOLDER)!.state).toBe("stopped");
  });
  it("ведущая упала — ведущая выше слышит это сразу; поднялась — повода нет; остановил человек — не повод", async () => {
    const x = await moored({ tags: [{ name: "road", lead: {} }] }), heard = () => x.heard().filter((h) => h.to === R && h.text.includes("ведущая цели «road», упала"));
    await x.run();
    x.put("road@laptop", { state: "stopped", halt: { why: "stop", by: YURI } });
    await x.run(Date.now() + 20 * MIN);
    expect(heard()).toEqual([]);
    x.put("road@laptop", { state: "failed", halt: undefined });
    await x.run(Date.now() + 20 * MIN);
    expect(heard()).toHaveLength(1);
    await x.run(Date.now() + 20 * MIN);
    expect(heard()).toEqual([]);
  });
  it("дело держит названная сессия — ведущая отдаёт его работнику Верфи: та слышит «остановись», а он видит, что было", async () => {
    const x = await moored({}, [session(H, 6)]), id = await x.does(R, { do: "case", title: "Забор", to: H });
    await x.run();
    await x.does(H, { do: "say", ticket: id, line: "столбы стоят" });
    await x.does(R, { do: "task", ticket: id, to: ".yard", line: "доделай доски" });
    await x.run();
    expect([(await x.get(id)).who, read(x, H).includes("эту не доделывай"), ["столбы стоят", "доделай доски"].every((s) => read(x, W).includes(s))]).toEqual([W, true, true]);
    // и снова ей — словом ведущей; сдала «не выходит» — сама собой к другой не уходит
    await x.does(R, { do: "task", ticket: id, to: H, line: "всё же ты" });
    await x.run();
    await x.does(H, { do: "done", ticket: id, no: true, line: "нет досок" });
    await x.does(R, { do: "task", ticket: id, line: "доски привезли" });
    await x.run();
    expect([(await x.get(id)).who, read(x, H).includes("доски привезли")]).toEqual([H, true]);
  });
  // чьё: совет 1 янв. 2027, Astra 153 и 154 — рук на странице, в ответе и в очереди считали по-разному
  it("рук в ответе столько, сколько считает очередь: названная сессия не в счёт; уснувшая и остановленная — «ждёт», а не «делает», и сводка ведущей их так и называет", async () => {
    const x = await moored({ pace: { size: 2 } }, [session(H, 6)]), at = Date.now(), named = await x.does(R, { do: "case", title: "Названной", to: H }), ids = [await x.does(R, { do: "case", title: "Первое" }), await x.does(R, { do: "case", title: "Второе" })];
    await x.run();
    const seen = async () => { const p = await x.page(); return [p.goals[0]!.hands, ...p.cases.map((c) => `${c.id} ${c.state} ${c.step}`)]; };
    expect(await seen()).toEqual([2, `${named} go делает`, `${ids[0]} go делает`, `${ids[1]} go делает`]);
    await x.does(H, { do: "say", ticket: named, line: "считаю" });
    await x.does(`${ids[0]}@laptop`, { do: "task", to: H, title: "Посчитай прогоны" });
    await x.does(`${ids[0]}@laptop`, { do: "say", ticket: ids[0], line: "жду счёта" });
    x.put(`${ids[1]}@laptop`, { state: "stopped", halt: { why: "stop", by: YURI } });
    await x.run(at + 90 * MIN);
    expect(x.row(`${ids[0]}@laptop`)!.state).toBe("stopped");
    expect(await seen()).toEqual([0, `${named} go делает`, `${ids[0]} wait ждёт: жду счёта`, `${ids[1]} wait ждёт`]);
    await x.does(H, { do: "say", ticket: named, line: "жду", in: "5h", or: "сниму" });
    await x.does(H, { do: "case", title: "От соседки" });
    await x.run(at + 3 * HOUR);
    expect(read(x, R)).toContain("«Названной» — ждёт");
  });
  // чьё: совет 1 янв. 2027, Astra 175 и Neon — названная была работницей другого дела, и «отдать работнику» оставляло дело ей же
  it("дело держала работница другого дела — «отдать работнику» открывает свою, и прежняя остаётся при своём", async () => {
    const x = await moored(), own = await x.does(R, { do: "case", title: "Своё" });
    await x.run();
    // своё у неё ждёт: второго дела, пока первое в руках, не дают
    await x.does(W, { do: "say", ticket: own, line: "жду прогона", in: "5h", or: "сниму" });
    const id = await x.does(R, { do: "case", title: "Забор", to: W });
    await x.run();
    expect((await x.get(id)).who).toBe(W);
    await x.does(R, { do: "task", ticket: id, to: ".yard", line: "доделай доски" });
    await x.run();
    expect([(await x.get(id)).who, (await x.get(own)).who]).toEqual([`${id}@laptop`, W]);
  });
  it("слово о сданном деле: сказано, кто его услышит и как дать работу", async () => {
    const x = await moored({ ready: [CLEAN], tags: [{ name: "road", lead: {} }] }, [session(H, 6)]), id = await x.does(R, { do: "case", title: "Забор", tag: "road" });
    await x.run();
    await x.does(W, { do: "done", ticket: id, links: [] });
    await x.run();
    const note = async (who: string) => x.need<Said>(await x.act(who, { do: "say", ticket: id, line: "столб шатается" })).notes?.find((n) => n.sign === "некому")?.text;
    expect([await note(H), await note(R)]).toEqual([expect.stringMatching(/услышит ведущая.*do "task" с ticket$/), expect.stringContaining('do "task" с ticket')]);
  });
  it("в чтении цели следующие по порядку стоят раньше отложенных, и без полей они тоже видны", async () => {
    const x = await moored({ pace: { size: 1 } }), ids: string[] = [];
    for (const o of [{}, { in: "5h" }, {}]) ids.push(await x.does(R, { do: "case", title: `Дело ${ids.length + 1}`, ...o }));
    await x.run();
    const seen = async (o: object) => x.need<{ cases: { id: string; state: string }[] }>(await x.s.ask("yard.get", { project: "site", ...o })).cases.map((c) => [c.id, c.state]);
    expect([await seen({ tag: "project" }), await seen({})]).toEqual([[[ids[0], "go"], [ids[2], "next"], [ids[1], "wait"]], [[ids[0], "go"], [ids[2], "next"]]]);
  });
});

// чьё: замер ведущей 1 янв. 2027 — дело y15 отвечало 161 тысячей знаков и ложилось файлом; у POE2 тикет w5939 — 247 тысяч в части для машин и 136 в хронологии
describe("дело с длинной историей", () => {
  const LONG = 40_000, rows = (n: number) => Array.from({ length: n }, (_, i) => `замер ${i}: "дошёл" до двери\n`).join("");
  /** Тикет мастерской с историей прямо в её базе: словами такую набирали неделю. */
  const grown = async (x: Site, ticket: string, machine: string, lines: number) => {
    const n = Number(ticket.split("-w")[1]);
    await shopDb(x.s).run("UPDATE tickets SET machine = ? WHERE n = ?", machine, n);
    await shopDb(x.s).run("WITH RECURSIVE k(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM k WHERE i < ?) INSERT INTO lines (n, at, by, text, sys) SELECT ?, i, 'coder@laptop', 'строка ' || i || ' ' || ?, 0 FROM k", lines, n, "о двери ".repeat(25));
  };
  const answer = async (x: Site, ticket: string, o: object = {}) => x.need<{ more?: string; case: YardCase }>(await x.s.ask("yard.get", { project: "site", ticket, ...o }));
  it.each([["длинно всё", 6_000, 600], ["длинна часть для машин", 6_000, 3], ["длинна хронология", 2, 600]])("%s — ответ до 40 тысяч знаков: конец на месте, о начале сказано, сколько его, и full отдаёт всё", async (_, size, lines) => {
    const x = await shop(), open = await post(x, R, { title: "Герой стоит у двери" }), shut = await post(x, R, { title: "Старое" }), machine = rows(size);
    for (const t of [open, shut]) await grown(x, t, machine, lines);
    x.need(await x.s.ask("board.do", { do: "close", ticket: shut, outcome: "dropped", line: "не нужно" }));
    x.need(await x.apply({ move: true }));
    const { id } = await x.get(open);
    await x.does(R, { do: "say", ticket: id, line: "дверь перекрасили", machine: "свежий замер" });
    for (const [t, last, line] of [[id, `${machine}\nсвежий замер`, "дверь перекрасили"], [shut, machine, "закрыл: снято"]] as const) {
      const a = await answer(x, t), whole = await answer(x, t, { full: true }), { machine: part = "", lines: some } = a.case;
      expect([whole.more, whole.case.machine, whole.case.lines.length > lines]).toEqual([undefined, last, true]);
      expect(JSON.stringify(a).length).toBeLessThanOrEqual(LONG);
      expect(JSON.stringify(a).length).toBeGreaterThan(LONG - 1_000);
      expect([last.endsWith(part), part.length > 0, whole.case.lines.slice(-some.length), some.at(-1)!.text]).toEqual([true, true, some, expect.stringContaining(line)]);
      const gone = [last.length - part.length, whole.case.lines.length - some.length];
      expect(a.more).toBe(`здесь свежее, а раньше — ещё ${[gone[0] && `${gone[0]} знаков machine`, gone[1] && `${gone[1]} строк lines`].filter(Boolean).join(" и ")}: yard_get {ticket: "${a.case.id}", full: true}`);
    }
  });
  // чьё: совет по #1357 — пропадала как раз самая свежая строка
  it.each([["при длинной части для машин", 6_000, 25_000], ["одна, длиннее всего ответа", 0, 60_000]])("последняя строка хронологии длиннее своего места видна концом, с целого слова: %s", async (_, size, long) => {
    const x = await shop(), t = await post(x, R, { title: "Герой стоит у двери" }), line = `${"слово ".repeat(long / 6)}ОТМЕНА`;
    await grown(x, t, rows(size), 3);
    x.need(await x.apply({ move: true }));
    const { id } = await x.get(t);
    await x.does(R, { do: "say", ticket: id, line });
    const a = await answer(x, t), { text } = a.case.lines.at(-1)!;
    expect(JSON.stringify(a).length).toBeLessThanOrEqual(LONG);
    expect([text.length > 15_000, text.startsWith("…слово "), line.endsWith(text.slice(1))]).toEqual([true, true, true]);
    expect(a.more).toContain(`${line.length - text.length + 1} знаков последней строки lines: yard_get`);
  });
  it("суть длиннее ответа не прячет ни часть для машин, ни последнюю строку", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Дверь", gist: "о".repeat(41_000), machine: "замер", in: "3h" });
    await x.does(R, { do: "say", ticket: id, line: "дверь перекрасили" });
    const a = await answer(x, id);
    expect([a.more, a.case.machine, a.case.lines.at(-1)?.text]).toEqual([undefined, "замер", "дверь перекрасили"]);
  });
  it.each([
    ["с целой строки", `Начало\nНЕ публиковать\n${"м".repeat(600)}`, 612, "м".repeat(600)], ["а строка далеко — с целого слова", `НЕ публиковать ${"мама ".repeat(200)}`, 1_009, "мама ".repeat(200)],
    ["граница строки — ничего лишнего не снято", "абв\nгде\nёжз", 10, "где\nёжз"], ["кавычки — по их месту в ответе", "\"".repeat(100), 42, "\"".repeat(20)], ["знак из двух половин не рвётся", "😀".repeat(20), 9, "😀".repeat(3)], ["вошло целиком", "дверь", 7, "дверь"],
  ])("обрезанное начинается %s", (_, text, room, want) => {
    expect(newest(text, room)).toEqual({ text: want, gone: text.length - want.length });
  });
  it("короткое дело приходит целиком, и говорить о начале нечего", async () => {
    const x = await shop(), t = await post(x, R, { title: "Герой стоит у двери" });
    await grown(x, t, rows(100), 20);
    x.need(await x.apply({ move: true }));
    expect(await answer(x, t)).toEqual(await answer(x, t, { full: true }));
  });
  it("новая работница получает конец прежнего тикета и слово, чем прочесть начало", async () => {
    const x = await shop(), t = await post(x, R, { title: "Герой стоит у двери" }), machine = rows(6_000);
    await grown(x, t, machine, 3);
    x.need(await x.apply({ move: true }));
    await x.run(Date.now() + 2 * HOUR);
    const { id } = await x.get(t), text = read(x, `${id}@laptop`);
    expect(text.length).toBeLessThan(LONG);
    expect(text).toContain(machine.slice(-15_000));
    expect(text).toMatch(new RegExp(`ещё \\d+ знаков, — yard_get \\{ticket: "${id}", full: true\\}`));
  });
});

// чьё: замер ведущей 2 янв. 2027 — у POE2 560 дел, и полный ответ в 170 тысяч знаков не влезал в разговор: пять отказов за двадцать минут
describe("все дела проекта", () => {
  /** Ответ сессии, как его отдаёт сервер инструментов; room — предел программы в байтах, без него — в знаках. */
  const told = async (x: Site, o: object, room?: number) => { const [part] = toolContent(x.need(await x.as(R, "yard.get", o)), yardGet, { type: "yard.get" }, room), { text } = part as { text: string }; return { text, ...(JSON.parse(text) as { cut?: boolean; cases: { id: string }[] }) }; };
  /** Страница за страницей до конца; between — что случилось после первой. */
  const walk = async (x: Site, o: object, room?: number, between?: () => Promise<unknown>) => {
    const seen: string[] = [];
    for (let full: string | true = true, n = 1; ; n++) {
      const { text, cut, cases } = await told(x, { ...o, full }, room);
      expect(room ? new TextEncoder().encode(JSON.stringify(text)).length : text.length).toBeLessThanOrEqual(room ?? 50_000);
      seen.push(...cases.map((c) => c.id));
      if (!cut) return { seen, pages: n };
      full = cases.at(-1)!.id;
      if (n === 1) await between?.();
    }
  };
  it.each([["Claude Code", undefined], ["программа с пределом в 10 тысяч байт", 10_000]])("560 дел читаются по странице за вызов, ни одно не пропущено, хотя прочитанное кончается по ходу — %s", async (_, room) => {
    const x = await moored({ tags: [{ name: "road", lead: {} }, { name: "pit", lead: {} }] }), first = await x.does(R, { do: "case", title: "Герой стоит у двери", tag: "road" }), d = x.db();
    const [row] = await d.all<Record<string, string | number | null>>("SELECT * FROM cases WHERE n = 1"), names = Object.keys(row!).filter((k) => !["n", "title", "tag"].includes(k)).join(", ");
    await d.run(`WITH RECURSIVE k(i) AS (SELECT 2 UNION ALL SELECT i + 1 FROM k WHERE i < 560) INSERT INTO cases (n, title, tag, ${names}) SELECT i, 'Герой обходит столб и снова встаёт у двери арены, замер ' || i, iif(i % 2, 'road', 'pit'), ${names} FROM k, cases WHERE cases.n = 1`);
    const ids = Array.from({ length: 560 }, (_, i) => `site-y${i + 1}`), whole = await walk(x, {}, room, async () => x.need(await x.act(R, { do: "drop", ticket: first, line: "не нужно" })));
    expect([whole.seen, whole.pages > 1]).toEqual([ids, true]);
    expect((await walk(x, { tag: "pit" }, room)).seen).toEqual(ids.filter((_, i) => i % 2));
  });
  it("в строке — номер, цель, состояние, кто держит и заголовок; продолжают номером дела; странице, и снятой от имени сессии, — её ответ", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Забор" });
    await x.run();
    expect((await told(x, { full: true })).cases).toEqual([{ id, tag: "project", title: "Забор", state: "go", who: W }]);
    expect((await told(x, { full: id })).cases).toEqual([]);
    expect(await x.as(R, "yard.get", { full: "дальше" })).toMatchObject({ ok: false, error: "bad_input" });
    expect(x.need<{ page?: object }>(await x.as(R, "yard.get", { page: true })).page).toBeDefined();
  });
});
