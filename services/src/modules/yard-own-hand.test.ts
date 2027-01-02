// Постоянные у места карты: своя рука и своя приёмщица — кому идёт дело, что, пока они заняты, и когда новых не открывают.
// чьё: слово владельца 2 янв. 2027 после переезда POE2 (y83, y91): постоянные кодеры оказались полезны, и «Верфь» должна знать такую роль; разговор их не должен расползаться.
import { afterEach, describe, expect, it, vi } from "vitest";
import { workDictionary } from "@sb/protocol";
import { apply, HOUR, later, MIN, moored, number, read, session, type Site, YURI } from "../../test/yard.ts";

const R = "root@laptop", LEAD = "fight@laptop", DEV = "roll-dev@laptop", J = "eye@laptop", w = (n: number) => `site-y${n}@laptop`;
/** «Бой» со своей ведущей, под ним «Кувырок» со своей рукой, и «Кампания» рядом: её дела бывают о кувырке. */
const YARD = { pace: { size: 8 }, tags: [{ name: "fight", title: "Бой", place: "s/fight", lead: {}, pace: { size: 1 } }, { name: "roll", title: "Кувырок", place: "s/fight/roll", worker: { name: "roll-dev" } }, { name: "campaign", place: "s/campaign" }] };
const dev = (o: object = {}) => session(DEV, 21, { by: LEAD, ...o });
afterEach(() => void vi.useRealTimers());

const busy = (x: Site) => void (x.m.speed.turn = Infinity);
/** Кто что делает сейчас: дело → сессия; дело без рук — его ступень словами. */
const who = async (x: Site): Promise<Record<string, string>> => Object.fromEntries((await x.page()).cases.filter((c) => c.state !== "over").map((c) => [c.id.slice(5), c.state === "go" ? c.who!.split("@")[0]! : c.step]));
const roll = (x: Site, title: string, o: object = {}) => x.does(R, { do: "case", title, tag: "roll", ...o });
const done = async (x: Site, c: string, id: string, o: object = {}) => { await x.does(c, { do: "done", ticket: id, links: [], ...o }); await x.run(); };

describe("своя рука места", () => {
  it("первое дело — ей, второе — пришедшей, третье ждёт; кончила — следующее приходит тем же проходом; «нет» возвращается той, что делала", async () => {
    const x = await moored(YARD, [dev()]);
    busy(x);
    const ids = [await roll(x, "Стоит под стаей", { ready: [{ text: "видно", ask: "human" }] }), await roll(x, "Встал в телах"), await roll(x, "Шагает мимо")];
    await x.run();
    expect([await who(x), (await x.page()).goals.find((g) => g.tag === "roll")!.hands]).toEqual([{ y1: "roll-dev", y2: "site-y2", y3: "ждёт рук" }, 1]);
    await done(x, DEV, ids[0]!);
    expect((await who(x)).y3).toBe("roll-dev");
    x.need(await x.answers(ids[0]!, "криво", { no: true }));
    await x.run();
    expect((await who(x)).y1).toMatch(/^«нет»/);
    await done(x, DEV, ids[2]!);
    expect([await who(x), x.m.read.filter((r) => r.to === DEV).map((r) => (r.frame as { ticket?: string }).ticket)]).toEqual([{ y1: "roll-dev", y2: "site-y2" }, [ids[0], ids[2], ids[0]]]);
  });
  // чьё: живая проверка у POE2 2 янв. 2027 (y123) — пять своих рук стояли, пока их дела ждали за двадцатью чужими
  it("места в пределе не занимает: пришедшие заняли его весь и стоят раньше в очереди, а ей дело идёт сразу; на паузе — ни ей", async () => {
    const def = (o: object = {}) => ({ pace: { size: 1 }, tags: [{ name: "first", place: "s/first" }, { name: "roll", place: "s/roll", worker: { name: "roll-dev" }, ...o }] }), x = await moored(def(), [dev()]), one = await roll(x, "Стоит под стаей");
    busy(x);
    await x.run();
    for (const title of ["Раз", "Два"]) await x.does(R, { do: "case", title, tag: "first" });
    await roll(x, "Встал в телах");
    await done(x, DEV, one);
    expect([await who(x), (await x.page()).goals.map((g) => g.hands)]).toEqual([{ y2: "site-y2", y3: "ждёт рук", y4: "roll-dev" }, [0, 1, 0]]);
    await apply(x, def({ pace: { size: 0 } }));
    await roll(x, "Шагает мимо");
    await done(x, DEV, "site-y4");
    expect(await who(x)).toEqual({ y2: "site-y2", y3: "ждёт рук", y5: "ждёт рук" });
  });
  it("дело чужой цели, которое чинят на её месте, — у неё; своей руки у места нет — у руки цели; под своей ведущей чужая рука не служит", async () => {
    const x = await moored({ ...YARD, worker: { name: "any-dev" } }, [dev(), session("any-dev@laptop", 22)]);
    busy(x);
    await x.does(R, { do: "case", title: "Награды не взяты", tag: "campaign", place: "s/fight/roll/step" });
    await x.does(R, { do: "case", title: "Дорога длинна", tag: "campaign" });
    await x.does(R, { do: "case", title: "Бьёт редко", tag: "fight" });
    await x.run();
    expect(await who(x)).toEqual({ y1: "roll-dev", y2: "any-dev", y3: "site-y3" });
  });
  it("названной дела приходят тоже по одному: второе ждёт её, а не другую, и это видно; предела рук они не занимают", async () => {
    const x = await moored({ pace: { size: 1 } }, [session("talk@laptop", 5)]);
    busy(x);
    const a = await x.does(R, { do: "case", title: "Первое", to: "talk@laptop" });
    await x.does(R, { do: "case", title: "Второе", to: "talk@laptop" });
    await x.does(R, { do: "case", title: "Третье" });
    await x.run();
    expect(await who(x)).toEqual({ y1: "talk", y2: "ждёт talk@laptop", y3: "site-y3" });
    await done(x, "talk@laptop", a);
    expect(await who(x)).toEqual({ y2: "talk", y3: "site-y3" });
  });
  it("встала ждать дольше часа — ей приходит следующее, а в свой час она доделывает первое", async () => {
    const x = await moored(YARD, [dev()]), at = Date.now(), one = await roll(x, "Прогон на сутки");
    await x.run();
    await x.does(DEV, { do: "say", ticket: one, line: "жду прогона", in: "3h", or: "сниму прогон" });
    busy(x);
    await roll(x, "Встал в телах");
    await x.run();
    expect(await who(x)).toEqual({ y1: "ждёт: сниму прогон", y2: "roll-dev" });
    await x.run(at + 3 * HOUR + 5 * MIN);
    expect(read(x, DEV)).toContain("Срок пришёл: сниму прогон");
  });
  // чьё: стоп совета 2 янв. 2027, Opus — прежнюю задачу снимали молча, новая вставала за вторым делом: слов ведущей она не слышала, а сдать своё не могла
  it.each([["своей", {}], ["названной", { to: DEV }]])("ведущая сказала иначе о деле, что уже в руках у %s, а рядом второе: слова приходят сразу, и сдача проходит", async (_, to) => {
    const x = await moored(YARD, [dev()]), one = await roll(x, "Стоит под стаей", to);
    await x.run();
    busy(x);
    await x.does(R, { do: "task", to: DEV, title: "Посчитай прогоны" });
    await x.run();
    await x.does(R, { do: "task", ticket: one, line: "обойди слева" });
    await x.run();
    expect([(await x.get(one)).who, read(x, DEV).includes("обойди слева")]).toEqual([DEV, true]);
    await done(x, DEV, one);
    expect((await x.get(one)).end).toBe("done");
  });
  it.each<[string, object]>([["остановил человек", { state: "stopped", halt: { why: "stop", by: YURI } }], ["она упала", { state: "failed" }], ["с нею говорит человек", { humanAt: 1 }]])("%s — дело берёт пришедшая", async (_, o) => {
    const x = await moored(YARD, [dev()]);
    busy(x);
    x.put(DEV, "humanAt" in o ? { humanAt: Date.now() } : o);
    await roll(x, "Стоит под стаей");
    await x.run();
    expect(await who(x)).toEqual({ y1: "site-y1" });
  });
  it("сессии нет — Верфь открывает её под ведущей, один раз; час без дел — спит, дело поднимает тем же разговором; имя ушло — ушла и она. Открытую не Верфью не трогают", async () => {
    const x = await moored(YARD);
    // сперва встаёт ведущая: под ней и стоять
    expect([x.row(LEAD)!.state, x.row(DEV)]).toEqual(["idle", undefined]);
    await later(x, 11 * MIN);
    const opened = () => x.sent("role.wake").filter((f) => f.name === "roll-dev" && f.spec), serial = x.row(DEV)!.serial;
    expect([x.row(DEV)!.spec.under, x.row(DEV)!.spec.title, read(x, DEV).includes("постоянная рука цели «Кувырок»")]).toEqual([x.row(LEAD)!.serial, "своя рука: Кувырок", true]);
    await later(x, 2 * HOUR);
    await later(x, 11 * MIN);
    expect([x.row(DEV)!.state, opened().length]).toEqual(["stopped", 1]);
    const id = await roll(x, "Стоит под стаей");
    await x.run();
    expect([x.row(DEV)!.serial, (await x.get(id)).who]).toEqual([serial, DEV]);
    await done(x, DEV, id);
    await apply(x, { ...YARD, tags: YARD.tags.map((t) => (t.name === "roll" ? { ...t, worker: {} } : t)) });
    await later(x, 2 * HOUR);
    await later(x, 11 * MIN);
    expect(x.row(DEV)).toBeUndefined();
    const y = await moored(YARD, [dev()]);
    await later(y, 3 * HOUR);
    await later(y, 11 * MIN);
    expect(y.row(DEV)!.state).toBe("idle");
  });
  it("упала — ведущая слышит это раз, а дела берут пришедшие", async () => {
    const x = await moored(YARD, [dev()]);
    await later(x, 11 * MIN);
    x.put(DEV, { state: "failed" });
    await later(x, 31 * MIN);
    await later(x, HOUR);
    expect(read(x, LEAD).match(/roll-dev, своя рука цели «Кувырок», упала: её дела берут пришедшие/g)).toHaveLength(1);
  });
  // чьё: совет 2 янв. 2027, Opus N2 — вместо ведущей под её именем открывали руку
  it("рукой названа ведущая другой цели — открывают её ведущей, и дела обеих целей приходят ей", async () => {
    const x = await moored({ tags: [{ name: "a", lead: {} }, { name: "b", worker: { name: "a" } }] });
    await later(x, 11 * MIN);
    expect([x.row("a@laptop")!.spec.title, x.s.state.sessions.filter((s) => s.spec.name === "a").length]).toEqual(["ведущая: a", 1]);
    const id = await x.does(R, { do: "case", title: "Раз", tag: "b" });
    await x.run();
    expect((await x.get(id)).who).toBe("a@laptop");
  });
  it("ведущая, что делает сама, пишет своей рукой себя: дела её цели приходят ей по одному", async () => {
    const x = await moored({ tags: [{ name: "breach", title: "Бреш", lead: {}, worker: { name: "breach" }, pace: { size: 1 } }] });
    await x.run();
    busy(x);
    for (const title of ["Эш", "Тул", "Ксешт"]) await x.does(R, { do: "case", title, tag: "breach" });
    await x.run();
    expect([await who(x), x.row("breach@laptop")!.spec.title]).toEqual([{ y1: "breach", y2: "site-y2", y3: "ждёт рук" }, "ведущая: Бреш"]);
    await done(x, "breach@laptop", "site-y1");
    expect(await who(x)).toEqual({ y2: "site-y2", y3: "breach" });
  });
});

describe("своя приёмщица", () => {
  const READY = [{ text: "0 блокеров", ask: "session" }], def = { ...YARD, judge: { name: "eye" }, tags: YARD.tags.map((t) => (t.name === "fight" ? { name: t.name, title: t.title, place: t.place, pace: t.pace } : t)), ready: READY };
  it("одна на все дела, по одному: шести приёмщиц разом не бывает; сделанного ею самой она не принимает", async () => {
    const x = await moored(def, [dev(), session(J, 31)]), ids = [await roll(x, "Раз"), await roll(x, "Два"), await x.does(R, { do: "case", title: "Три", to: J })];
    await x.run();
    busy(x);
    await done(x, DEV, ids[0]!);
    await done(x, w(2), ids[1]!);
    // она ещё делает своё: чужое её ждёт, новой ради него не открывают
    expect([(await who(x)).y3, (await x.get(ids[0]!)).who, (await x.get(ids[1]!)).who, x.sent("role.wake").some((f) => f.name!.includes("judge"))]).toEqual(["eye", undefined, undefined, false]);
    await done(x, J, ids[2]!);
    expect((await x.get(ids[2]!)).who).toBe("site-y3-judge@laptop");
    expect((await x.get(ids[0]!)).who).toBe(J);
    expect((await x.get(ids[1]!)).who).toBeUndefined();
    await done(x, J, ids[0]!, { line: "чисто" });
    expect([(await x.get(ids[0]!)).end, (await x.get(ids[1]!)).who]).toEqual(["done", J]);
  });
  it("с нею говорит человек — строку принимает другая", async () => {
    const x = await moored(def, [dev(), session(J, 31)]), id = await roll(x, "Раз");
    await x.run();
    x.put(J, { humanAt: Date.now() });
    await done(x, DEV, id);
    expect((await x.get(id)).who).toBe("site-y1-judge@laptop");
  });
  it("первую строку приняла, и с нею заговорил человек: вторая ждёт часа его тишины, а не другую приёмщицу", async () => {
    const x = await moored({ ...def, ready: [...READY, { text: "видно на телефоне", ask: "session" }] }, [dev(), session(J, 31)]), id = await roll(x, "Раз");
    await x.run();
    await done(x, DEV, id);
    expect((await x.get(id)).who).toBe(J);
    x.put(J, { humanAt: Date.now() });
    await done(x, J, id, { line: "чисто" });
    expect([(await x.get(id)).who, (await x.get(id)).step]).toEqual([undefined, "видно на телефоне — ещё не спрошено"]);
    await later(x, HOUR);
    await later(x, 11 * MIN);
    expect((await x.get(id)).who).toBe(J);
  });
  // чьё: совет 2 янв. 2027, Opus (y113) — срочное ждало, пока человек договорит; открытая под дело носит его имя, и ввод лёг бы в тот же разговор
  it.each([["постоянная", J], ["открытая под дело", "site-y1-judge@laptop"]])("срочное разговора с прежней не ждёт: вторую строку принимает другая, а прежней ввода нет — %s", async (_, was) => {
    const two = { ready: [...READY, { text: "видно на телефоне", ask: "session" }] }, x = await moored(was === J ? { ...def, ...two } : { ...YARD, ...two }, [dev(), session(J, 31)]), id = await roll(x, "Раз", { urgent: true });
    await x.run();
    await done(x, DEV, id);
    expect((await x.get(id)).who).toBe(was);
    x.put(was, { humanAt: Date.now() });
    const had = read(x, was);
    await done(x, was, id, { line: "чисто" });
    expect([(await x.get(id)).who, read(x, was)]).toEqual(["site-y1-judge-2@laptop", had]);
    await done(x, "site-y1-judge-2@laptop", id, { line: "видно" });
    expect((await x.get(id)).end).toBe("done");
  });
  // чьё: совет 2 янв. 2027, Astra (y100) — имя приёмщицы отдали руке, и своё дело она приняла сама
  it("кто делал, тот не принимает, и наоборот — в каком бы порядке ей ни достались роли", async () => {
    const roles = { ready: READY, judge: { name: "eye" } }, x = await moored(roles, [session(J, 31), session("talk@laptop", 5)]), one = await x.does(R, { do: "case", title: "Раз", to: "talk@laptop" });
    await x.run();
    await done(x, "talk@laptop", one);
    expect((await x.get(one)).who).toBe(J);
    await done(x, J, one, { no: true, line: "криво" });
    await apply(x, { ...roles, worker: { name: "eye" } });
    await x.does(R, { do: "task", ticket: one, to: ".yard", line: "доделать" });
    const two = await x.does(R, { do: "case", title: "Два" });
    await x.run();
    expect([(await x.get(one)).who, (await x.get(two)).who]).toEqual([w(1), J]);
    await done(x, J, two);
    await done(x, w(1), one);
    expect([(await x.get(one)).who, (await x.get(two)).who]).toEqual([J, "site-y2-judge@laptop"]);
  });
});

describe("машина занята", () => {
  it("названное число вне цели — новых работниц и приёмщиц нет, а своя делает; чтение цели и сводка говорят почему; вернулось — открывают сами", async () => {
    const x = await moored({ ...YARD, pace: { size: 8, load: "wait" }, ready: [{ text: "0 блокеров", ask: "session" }], numbers: { wait: number({ title: "Ожидание сборки", goal: "≤ 2", every: "10m", check: { at: "@laptop", run: "wait", for: "30s" } }) } }, [dev()]);
    x.says.set("wait", () => "8");
    await later(x, 11 * MIN);
    busy(x);
    for (const title of ["Раз", "Два"]) await roll(x, title);
    await x.run();
    expect([await who(x), (await x.page()).goals.find((g) => g.tag === "roll")!.load]).toEqual([{ y1: "roll-dev", y2: "ждёт рук" }, "«Ожидание сборки» 8 при цели ≤ 2"]);
    await done(x, DEV, "site-y1");
    expect([x.row("site-y1-judge@laptop"), (await who(x)).y2]).toEqual([undefined, "roll-dev"]);
    // срочное нагрузка не держит: ни работу, ни приёмку
    const hot = await roll(x, "Падает сборка", { urgent: true });
    await x.run();
    expect((await x.get(hot)).who).toBe("site-y3@laptop");
    await done(x, w(3), hot);
    expect((await x.get(hot)).who).toBe("site-y3-judge@laptop");
    x.says.set("wait", () => "1");
    await later(x, 11 * MIN);
    expect([(await x.get("site-y1")).who, (await x.page()).goals.find((g) => g.tag === "roll")!.load]).toEqual(["site-y1-judge@laptop", undefined]);
  });
  // чьё: совет 2 янв. 2027, Astra — книга помнит прежнее «вне цели» и у замолчавшей меры: новых не было бы, пока она не вернётся
  it("постоянную тоже не открывают; мера замолчала или говорит «рано» — прежнее показание никого не держит", async () => {
    const x = await moored({ pace: { load: "wait" }, tags: [{ name: "data", worker: { name: "data-dev" } }], numbers: { wait: number({ goal: "≤ 2", every: "10m", check: { at: "@laptop", run: "wait", for: "30s" } }) } });
    x.says.set("wait", () => "8");
    await later(x, 11 * MIN);
    // ушла сама: место её пусто, а новой сейчас не открыть
    x.m.answer({ type: "session.remove", id: "r", to: "data-dev@laptop", from: YURI });
    const id = await x.does(R, { do: "case", title: "Раз" });
    await later(x, 11 * MIN);
    expect([(await x.get(id)).who, x.row("data-dev@laptop")]).toEqual([undefined, undefined]);
    x.says.set("wait", () => "75!рано");
    // молчание прохода не зовёт: заметит его ближайший свой
    await later(x, 11 * MIN);
    await later(x, 11 * MIN);
    expect([(await x.get(id)).who, x.row("data-dev@laptop")?.by, (await x.page()).goals[0]!.load]).toEqual([w(1), ".yard", undefined]);
  });
  // чьё: совет 2 янв. 2027, «потом» (y102) — мера не укладывается в свой предел как раз на занятой машине
  it("мера не ответила — новых ещё три её срока не открывают; дальше прежнее показание не держит", async () => {
    const x = await moored({ pace: { load: "wait" }, numbers: { wait: number({ goal: "≤ 2", every: "10m", check: { at: "@laptop", run: "wait", for: "30s" } }) } });
    x.says.set("wait", () => "8");
    await later(x, 11 * MIN);
    x.says.set("wait", () => "1!не успела");
    const id = await x.does(R, { do: "case", title: "Раз" });
    await later(x, 11 * MIN);
    await later(x, 5 * MIN);
    // держит число, а не то, что прохода ещё не было
    expect([(await x.get(id)).who, (await x.page()).goals[0]!.load]).toEqual([undefined, expect.stringContaining("8 при цели ≤ 2")]);
    await later(x, 20 * MIN);
    await later(x, 11 * MIN);
    expect((await x.get(id)).who).toBe(w(1));
  });
});

describe("разговор постоянной", () => {
  const packs = (x: Site) => x.s.seen.delivered.filter((f) => f.type === "session.call").map((f) => { const { to, method, serial, project } = f as unknown as Record<"to" | "method" | "serial" | "project", string>; return [to, method, serial, project]; });
  it("больше её окна — перед новым делом сжимают, раньше самого дела; в том же деле и у меньшего — нет", async () => {
    const x = await moored({ ...YARD, tags: YARD.tags.map((t) => (t.name === "roll" ? { ...t, worker: { name: "roll-dev", compact: 400_000 } } : t)) }, [dev({ cache: { size: 390_000 } })]);
    const ids = [await roll(x, "Раз", { ready: [{ text: "видно", ask: "human" }] })];
    await x.run();
    expect(packs(x)).toEqual([]);
    x.put(DEV, { cache: { size: 620_000 } });
    await done(x, DEV, ids[0]!);
    x.need(await x.answers(ids[0]!, "криво", { no: true }));
    await x.run();
    expect(packs(x)).toEqual([]);
    await done(x, DEV, ids[0]!);
    await roll(x, "Два");
    await x.run();
    // и ей самой, а не той, что тем временем встала под её именем
    expect(packs(x)).toEqual([[DEV, "compact", x.row(DEV)!.serial, "site"]]);
    const order = x.s.seen.delivered.flatMap((f) => (f.to === DEV && (f.type === "session.call" || (f as unknown as { ticket?: string }).ticket === "site-y2") ? f.type : []));
    expect(order).toEqual(["session.call", "notice"]);
  });
  // чьё: слово владельца 2 янв. 2027 — работаем с окном в миллион, малое ухудшает результат
  it("окна ей не назвали — перед новым делом не сжимают и большой разговор", async () => {
    const x = await moored(YARD, [dev({ cache: { size: 900_000 } })]);
    const id = await roll(x, "Раз");
    await x.run();
    expect([(await x.get(id)).who, packs(x)]).toEqual([DEV, []]);
  });
  it("машине названы только окна из определения: не названо — имени нет, и сессия живёт по окну проекта", async () => {
    const x = await moored({ ...YARD, judge: { name: "eye" }, tags: [...YARD.tags, { name: "data", lead: { compact: 500_000 }, worker: { name: "data-dev", compact: 200_000 } }, { name: "solo", lead: {}, worker: { name: "solo", compact: 250_000 } }] });
    expect(x.need<{ windows: object }>(await x.s.ask(workDictionary.name, { project: "site" }, "klaptop")).windows).toEqual({ data: 500_000, "data-dev": 200_000, solo: 250_000 });
  });
});
