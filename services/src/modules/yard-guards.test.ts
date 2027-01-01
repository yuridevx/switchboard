// Кто это — номер сессии, а не имя; отказ связи — не отказ сессии; проверили и записали — одной операцией; кольцо видно и через слитое.
// чьё: предварительное чтение совета 1 янв. 2027, роды 4, 5, 6 и 9 — три модели независимо; пробы — prod163.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cut, HOUR, MIN, moored, number, session, type Site } from "../../test/yard.ts";

afterEach(() => void vi.useRealTimers());
const R = "root@laptop", W = "site-y1@laptop", J = "site-y1-judge@laptop", A = "coder@laptop", B = "helper@laptop";
const CLEAN = { text: "0 блокеров", ask: "session" }, N = { text: "число в цели", ask: "number:loops" };
const read = (x: Site, who: string) => x.m.read.filter((r) => r.to === who).map((r) => (r.frame as { text?: string }).text).join("\n");
const later = (x: Site, ms: number) => x.run(Date.now() + ms);
const hands = async (x: Site, who: string, ticket: string, line = "готово") => { await x.does(who, { do: "done", ticket, line, links: [] }); await x.run(); };

describe("кто это — номер, а не имя", () => {
  it("дело правит и снимает завёвшая, хотя бы её переименовали, а не новая сессия с её именем", async () => {
    const x = await moored({}, [session(A, 2)]), one = await x.does(A, { do: "case", title: "Работа", in: "5h" });
    x.put(A, session(B, 2));
    x.s.state.sessions = [...x.s.state.sessions, session(A, 3)];
    await x.run();
    for (const f of [{ do: "drop", line: "не надо" }, { do: "edit", title: "Другое" }, { do: "task", title: "делай" }]) expect(await x.act(A, { ticket: one, ...f })).toMatchObject({ ok: false, error: "not_yours" });
    await x.does(B, { do: "edit", ticket: one, title: "Точнее" });
    await x.does(B, { do: "drop", ticket: one, line: "не надо" });
  });
  it("работницу переименовали в приёмщицу — свою работу она не принимает: ведущая знает, что место занято", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Работа", ready: [CLEAN] });
    await x.run();
    x.put(W, { callsign: J, spec: { ...x.row(W)!.spec, name: "site-y1-judge" } });
    await hands(x, J, id);
    await later(x, 7 * MIN);
    expect(read(x, J)).not.toContain("Прими работу");
    expect(await x.act(J, { do: "done", ticket: id, line: "всё хорошо" })).toMatchObject({ ok: false, error: "not_yours" });
    await later(x, HOUR);
    expect(read(x, R)).toContain(`имя ${J} занято`);
  });
  it("именем работника зовут чужую сессию проекта — дела ей не дают", async () => {
    const x = await moored({}, [session(W, 2)]), id = await x.does(R, { do: "case", title: "Тайное" });
    await x.run();
    await later(x, 11 * MIN);
    expect([read(x, W), (await x.get(id)).who]).toEqual(["", undefined]);
  });
  it("номер дела назван с чужим проектом — чтение отказывает, а не отдаёт своё", async () => {
    const x = await moored();
    await x.does(R, { do: "case", title: "Работа" });
    expect(await x.s.ask("yard.get", { project: "site", ticket: "other-y1" })).toMatchObject({ ok: false, error: "no_ticket" });
  });
  it("ведущая исполнителем себя не назовёт; своё ожидание кончила сама — вести о нём ей не шлют", async () => {
    const x = await moored();
    expect(await x.act(R, { do: "case", title: "Сделаю сама", to: R })).toMatchObject({ ok: false, error: "not_given" });
    const wait = await x.does(R, { do: "task", to: R, title: "жду", in: "5h", or: "гляну" });
    x.m.read.length = 0;
    await x.does(R, { do: "done", ticket: wait, line: "дождалась" });
    await x.run();
    expect([(await x.get(wait)).end, read(x, R)]).toEqual(["done", ""]);
  });
});

describe("нет связи — не отказ", () => {
  const AWAY = ["Host перезапускается", "shutting_down: Host останавливается", "no_proxy: посредника нет", "asleep: машина спит", "timeout: машина молчит"];
  it.each(AWAY)("%s: поручение и дело, названное сессии, ждут связи и доходят", async (why) => {
    const x = await moored({}, [session(A, 2), session(B, 3)]), errand = await x.does(R, { do: "task", to: A, title: "Собери срез" }), id = await x.does(R, { do: "case", to: B, title: "Почини сборку" });
    x.broken.set("notice", why);
    await x.run();
    expect([(await x.get(errand)).state, (await x.get(id)).state]).toEqual(["go", "go"]);
    x.broken.clear();
    await later(x, 7 * MIN);
    expect([read(x, A), read(x, B)]).toEqual([expect.stringContaining("Собери срез"), expect.stringContaining("Почини сборку")]);
  });
  it("упавшую поднимают, когда машина вернётся; отказала сама сессия — давшая узнаёт сразу", async () => {
    const x = await moored({}, [session(A, 2, { state: "failed" }), session(B, 3)]), id = await x.does(R, { do: "case", title: "Вход" });
    await x.run();
    await x.does(R, { do: "task", ticket: id, title: "и окно" });
    x.put(W, { state: "failed" });
    x.broken.set("session.start", "Host перезапускается");
    await x.run();
    expect((await x.get(id)).state).toBe("go");
    x.broken.clear();
    await later(x, 7 * MIN);
    expect(read(x, W)).toContain("и окно");
    const errand = await x.does(R, { do: "task", to: B, title: "Посчитай" });
    x.broken.set("notice", "forbidden: вводу отказано");
    await x.run();
    expect((await x.get(errand)).end).toBe("dropped");
  });
  it("задачу взяла работница, которая ещё ведёт ход, а картина о ней не знала: сдача, написанная раньше, новую не закрывает", async () => {
    const x = await moored({ ready: [{ text: "правка слита", ask: "pr" }] }), id = await x.does(R, { do: "case", title: "Почини вход" }), { sessions } = x.s.platform;
    x.m.speed.turn = Infinity;
    await x.run();
    x.need(await x.act(W, { do: "done", ticket: id, line: "без правки", links: [] }));
    x.m.speed.take = 60_000;
    x.s.platform.sessions = async (f) => (await sessions(f)).filter((s) => s.callsign !== W);
    await x.run();
    x.s.platform.sessions = sessions;
    expect(x.m.unread(W).length).toBeGreaterThan(0);
    expect(await x.act(W, { do: "done", ticket: id, line: "старый шаг", links: [] }, true)).toMatchObject({ ok: false, error: "changed" });
  });
});

describe("проверили и записали — одной операцией", () => {
  it("ход кончился второй раз без решения, а поручение в тот же миг отдали другой: оно живо и у неё", async () => {
    const x = await moored({}, [session(A, 2), session(B, 3)]), id = await x.does(R, { do: "task", to: A, title: "Отчёт" });
    await x.run();
    expect((await x.ends(A)).words).toContain("Ход не кончен");
    cut.before = () => x.does(R, { do: "task", ticket: id, to: B, title: "сосчитай заново" });
    await x.ends(A);
    await x.run();
    expect(await x.get(id)).toMatchObject({ state: "go", who: B });
    await hands(x, B, id, "сосчитала");
    expect((await x.get(id)).end).toBe("done");
  });
  it.each(["сдала", "назвала срок"])("ход кончается второй раз, а она в тот же миг %s: решение её, и дело не снято", async (what) => {
    const x = await moored({}, [session(A, 2)]), id = await x.does(R, { do: "task", to: A, title: "Отчёт" });
    await x.run();
    await x.ends(A);
    cut.before = () => x.does(A, what === "сдала" ? { do: "done", ticket: id, line: "готов" } : { do: "say", ticket: id, in: "2h", or: "допишу" });
    await x.ends(A);
    await x.run();
    expect((await x.get(id)).tasks.at(-1)!.end).toBe(what === "сдала" ? "done" : undefined);
  });
  it("ход кончился второй раз посреди её сдачи: сдача отказана, и дело не «сделано» с пропавшей задачей", async () => {
    const x = await moored({}, [session(A, 2)]), id = await x.does(R, { do: "task", to: A, title: "Отчёт" });
    await x.run();
    await x.ends(A);
    cut.before = () => x.ends(A);
    expect(await x.act(A, { do: "done", ticket: id, line: "готов" })).toMatchObject({ ok: false, error: "changed" });
    expect((await x.get(id)).tasks.at(-1)!.end).toBe("lost");
  });
  it("два дела разом поставили ждать друг друга, два разом назвали одно число: проходит одна правка", async () => {
    const x = await moored({ numbers: { loops: number({ tag: "project" }) } }), a = await x.does(R, { do: "case", title: "А" }), b = await x.does(R, { do: "case", title: "Б" });
    await x.run();
    for (const [mine, its] of [[[{ text: "Б", ask: b }], [{ text: "А", ask: a }]], [[N], [N]]]) {
      // встречная ложится между проверкой и записью
      cut.before = async () => { cut.before = () => x.does(R, { do: "edit", ticket: b, ready: its }); };
      const r = await x.act(R, { do: "edit", ticket: a, ready: mine });
      if (r.ok) expect((await x.get(b)).ready).toEqual([]); else expect([r.error, (await x.get(a)).ready]).toEqual(["changed", []]);
      await x.does(R, { do: "edit", ticket: b, ready: [] });
      await x.does(R, { do: "edit", ticket: a, ready: [] });
    }
  });
  it("слияние замыкало бы кольцо через третье дело, а то сменилось в тот же миг: слияние отказано, и дубль цел", async () => {
    const x = await moored({ pace: { size: 0 } }), [a, b, c] = [await x.does(R, { do: "case", title: "А" }), await x.does(R, { do: "case", title: "Б" }), await x.does(R, { do: "case", title: "В" })];
    await x.does(R, { do: "edit", ticket: b, ready: [{ text: "В", ask: c }] });
    await x.run();
    // встречная ложится между проверкой и записью
    cut.before = async () => { cut.before = () => x.does(R, { do: "edit", ticket: c, ready: [{ text: "А", ask: a }] }); };
    expect(await x.act(R, { do: "drop", ticket: b, into: a, line: "одно" })).toMatchObject({ ok: false, error: "changed" });
    expect((await x.get(b)).state).not.toBe("over");
  });
  it("поручение вернули, а прежний ответ отдать не вышло: давшая получает и его, и новый", async () => {
    const x = await moored({}, [session(B, 3)]), id = await x.does(R, { do: "task", to: B, title: "Посчитай" });
    await x.run();
    x.broken.set("notice", "Host обновляется");
    await x.does(B, { do: "done", ticket: id, line: "ответ 42" });
    x.need(await x.act(R, { do: "task", ticket: id, title: "и за ноябрь" }));
    x.broken.clear();
    await later(x, 7 * MIN);
    await hands(x, B, id, "ответ 43");
    await later(x, 7 * MIN);
    expect([read(x, R).split("ответ 42").length, read(x, R).split("ответ 43").length]).toEqual([2, 2]);
  });
});

describe("дело ждёт дела", () => {
  it("ждать слитое — ждать его основное: кольцо через дубль — отказ и у правки, прямое и длинное", async () => {
    const x = await moored({ pace: { size: 0 } }), [a, b, c] = [await x.does(R, { do: "case", title: "Основное" }), await x.does(R, { do: "case", title: "Дубль" }), await x.does(R, { do: "case", title: "Третье" })];
    await x.does(R, { do: "drop", ticket: b, into: a, line: "дубль" });
    const waits = (ticket: string, ask: string) => x.act(R, { do: "edit", ticket, ready: [{ text: `кончено ${ask}`, ask }] });
    expect(await waits(a, b)).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining("вечно") });
    x.need(await waits(a, c));
    expect(await waits(c, b)).toMatchObject({ ok: false, error: "bad_input" });
  });
  it("ожидание себе с делами в ссылках кончают сами дела, раньше часа: сделано и снято — каждое своим словом", async () => {
    const x = await moored({}, [session(A, 2)]), one = await x.does(R, { do: "case", title: "Основа" }), two = await x.does(R, { do: "case", title: "Крыша", in: "9h" });
    const wait = await x.does(A, { do: "task", to: A, title: "жду обе", links: [one, two], in: "20h", or: "гляну сама" });
    await x.run();
    await hands(x, `${one}@laptop`, one);
    expect((await x.get(wait)).state).toBe("wait");
    await x.does(R, { do: "drop", ticket: two, line: "не нужна" });
    await x.run();
    expect([(await x.get(wait)).end, read(x, A)]).toEqual(["done", expect.stringContaining(`дождалась: ${one} — сделано, ${two} — снято (на срок было: гляну сама)`)]);
  });
  it("число цели дубля основному делу не достаётся: иначе красному не завели бы своего; чужой номер в ссылках ожидания — не свой", async () => {
    const x = await moored({ numbers: { hp: number({ tag: "web" }), main: number({ tag: "web", main: true }) }, tags: [{ name: "web", ready: [{ text: "здоровье в цели", ask: "number:hp" }], pace: { size: 0 } }, { name: "api", about: "x", pace: { size: 2 } }] }, [session(A, 2)]);
    const a = await x.does(R, { do: "case", title: "Сервер", tag: "api" }), b = await x.does(R, { do: "case", title: "Страница", tag: "web", in: "5h" }), wait = await x.does(A, { do: "task", to: A, title: "жду соседей", links: ["other-y1"], in: "12h", or: "гляну" });
    await x.does(R, { do: "drop", ticket: b, into: a, line: "одно" });
    await x.does(R, { do: "case", title: "Число упало", tag: "web", ready: [{ text: "в цели", ask: "number:hp" }] });
    await x.run();
    await hands(x, `${a}@laptop`, a);
    expect([(await x.get(a)).end, (await x.get(wait)).state]).toEqual(["done", "wait"]);
  });
  it("число ушло под присмотром, и круги вышли: дело уже не сделано — ждущее его не начинают", async () => {
    const x = await moored({ tags: [{ name: "api", title: "API" }], numbers: { errs: number({ tag: "api" }) }, pace: { rounds: 1, watch: "24h" } }), a = await x.does(R, { do: "case", tag: "api", title: "Починить", ready: [{ text: "ноль", ask: "number:errs" }] });
    await x.run();
    await hands(x, `${a}@laptop`, a);
    await later(x, 2 * HOUR);
    expect((await x.get(a)).state).toBe("watch");
    x.says.set("true", () => "5");
    await later(x, 2 * HOUR);
    const b = await x.does(R, { do: "case", tag: "api", title: "Следом", ready: [{ text: "починено", ask: a }] });
    await later(x, 10 * MIN);
    expect([(await x.get(a)).state, (await x.get(b)).state, (await x.page()).goals.find((g) => g.tag === "api")!.state]).toEqual(["stuck", "wait", "stands"]);
  });
  it("слили с делом другой цели: строки прежней цели и суть целиком идут с ним", async () => {
    const LOOK = { text: "человек принял страницу", ask: "human" }, x = await moored({ tags: [{ name: "web", ready: [LOOK] }, { name: "api", about: "x", pace: { size: 2 } }] }), gist = `${"подробность ".repeat(100)}КОНЕЦ`;
    const a = await x.does(R, { do: "case", title: "Сервер", tag: "api", in: "1h" }), b = await x.does(R, { do: "case", title: "Страница", tag: "web", gist, in: "5h" });
    await x.does(R, { do: "drop", ticket: b, into: a, line: "одно" });
    await later(x, 2 * HOUR);
    expect(read(x, `${a}@laptop`)).toContain("КОНЕЦ");
    await hands(x, `${a}@laptop`, a);
    expect(await x.get(a)).toMatchObject({ state: "you", ready: [LOOK] });
  });
});
