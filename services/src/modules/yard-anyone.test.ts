// Дело правит, снимает и передаёт любая сессия проекта, а кого это задело, тот слышит: кто, что и почему.
// чьё: слово владельца 2 янв. 2027, после первого часа большого проекта на Верфи — сессия что-то делает, значит, её просили или есть причина; запрещать незачем, нужно сказать тем, кто делом занят.
import { afterEach, describe, expect, it, vi } from "vitest";
import { apply, HOUR, later, MIN, moored, number, session, type Site, YURI } from "../../test/yard.ts";

afterEach(() => void vi.useRealTimers());
const R = "root@laptop", L = "road@laptop", H = "helper@laptop", A = "coder@laptop", B = "asker@laptop", W = "site-y1@laptop", J = "site-y1-judge@laptop";
const CLEAN = { text: "0 блокеров", ask: "session" };
const yard = () => moored({ tags: [{ name: "road", lead: {} }] }, [session(H, 6), session(A, 7), session(B, 8)]);
/** что прочла who с этого мига */
const since = (x: Site) => { const at = x.m.read.length; return (who: string) => x.m.read.slice(at).filter((r) => r.to === who).map((r) => (r.frame as { text?: string }).text ?? ""); };

describe("чужое дело", () => {
  it("соседка переписала, назвала час и сняла: работница слышит сразу, кто и почему, ведущая — сводкой, себе соседка не пишет", async () => {
    const x = await yard(), id = await x.does(R, { do: "case", title: "Обойти столб", tag: "road" });
    await x.run();
    const heard = since(x);
    await x.does(H, { do: "edit", ticket: id, gist: "Столб новый", line: "старый снесли" });
    await x.run();
    expect(heard(W).join()).toMatch(/helper@laptop — переписала: суть — старый снесли/);
    await x.does(H, { do: "say", ticket: id, in: "3h", or: "глянь на столб", line: "везут краску" });
    await x.run();
    expect([heard(W).join(), (await x.get(id)).tasks.at(-1)!.or]).toEqual([expect.stringMatching(/helper@laptop — ждёт до .*глянь на столб\nвезут краску/), "глянь на столб"]);
    await x.does(H, { do: "drop", ticket: id, line: "столба нет" });
    // «снято» она слышит раньше, чем её уберут: час спустя то и другое пришлось бы на один проход
    await x.run();
    await later(x, HOUR);
    expect(heard(W).join()).toMatch(/helper@laptop — снято: столба нет/);
    expect(heard(L).join()).toMatch(/правили другие[^]*переписала: суть — старый снесли[^]*сняла — столба нет/);
    expect([heard(H), (await x.get(id)).lines.filter((l) => l.by === H)]).toEqual([[], [expect.objectContaining({ text: "переписала: суть — старый снесли" }), expect.anything(), expect.anything(), expect.objectContaining({ text: "сняла — столба нет" })]]);
  });
  it("соседка отдала дело другой: прежняя слышит «не доделывай», новая — чьи это слова; приёмщице — что дело сменили", async () => {
    const x = await yard(), id = await x.does(R, { do: "case", title: "Обойти столб", ready: [CLEAN] });
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "обошла", links: [] });
    await x.run();
    const heard = since(x);
    await x.does(H, { do: "edit", ticket: id, ready: [{ ...CLEAN, text: "0 царапин" }], line: "блокеры не о том" });
    await x.run();
    expect(heard(J).join()).toContain("helper@laptop — переписала: «готово» — блокеры не о том");
    await x.does(H, { do: "task", ticket: id, to: A, line: "обойди слева" });
    await x.run();
    expect([heard(J).join(), heard(A).join()]).toEqual([expect.stringMatching(/helper@laptop — задачу дали другую: «обойди слева»; эту не доделывай/), expect.stringContaining("helper@laptop: обойди слева")]);
    // и берёт его себе та, кому он не был дан
    await x.does(B, { do: "task", ticket: id, to: B, line: "доделаю сама" });
    await x.run();
    expect([(await x.get(id)).who, heard(A).at(-1)]).toEqual([B, expect.stringContaining("asker@laptop — задачу дали другую")]);
  });
  it("дело перевели в другую цель: слышат обе ведущие, по разу", async () => {
    const x = await yard(), id = await x.does(H, { do: "case", title: "Покрасить ряд", tag: "road", in: "5h" });
    await later(x, HOUR);
    const heard = since(x);
    await x.does(H, { do: "edit", ticket: id, tag: "project", line: "это о всём проекте" });
    await later(x, HOUR);
    expect([L, R].map((who) => heard(who).filter((t) => t.includes("переписала: цель — это о всём проекте")).length)).toEqual([1, 1]);
  });
});

// чьё: приёмка y89, 2 янв. 2027 — от чужой правки в хронологии оставались одни имена полей, а у ведущей после вести красным шло «ждёт её решения»
describe("чужую правку видно и можно вернуть", () => {
  it("прежний заголовок, суть, «готово» и ссылки лежат в хронологии целиком: по ней дело возвращают", async () => {
    const was = { title: "Обойти столб", gist: "Столб в воде", ready: [CLEAN, { text: "слито", ask: "pr", code: true }], links: ["team/site#7"] }, x = await yard(), id = await x.does(R, { do: "case", tag: "road", in: "9h", ...was });
    await x.does(H, { do: "edit", ticket: id, title: "Снести столб", gist: "Столб мешает", ready: [], links: [], line: "так лучше" });
    const line = (await x.get(id)).lines.at(-1)!;
    expect(line).toMatchObject({ sys: true, text: `прежнее: заголовок — ${was.title}; суть — ${was.gist}; «готово» — ${JSON.stringify(was.ready)}; ссылки — ${JSON.stringify(was.links)}` });
    await x.does(R, { do: "edit", ticket: id, ...was });
    expect(await x.get(id)).toMatchObject({ title: was.title, gist: was.gist, links: was.links });
  });
  it("весть о чужой правке решения не ждёт: на странице у ведущей срока нет", async () => {
    const x = await yard(), id = await x.does(L, { do: "case", title: "Столб", tag: "road", in: "20h" }), heard = since(x), waits = async () => (await x.page()).goals.find((g) => g.tag === "road")!.waits;
    await later(x, HOUR);
    const before = await waits();
    await x.does(H, { do: "edit", ticket: id, gist: "иначе", line: "точнее" });
    await later(x, HOUR);
    expect([before, heard(L).join().includes("точнее"), await waits()]).toEqual([undefined, true, undefined]);
  });
  it("поручение дала заново другая, и той же сессии: чьи это слова, сказано", async () => {
    const x = await yard(), id = await x.does(B, { do: "task", to: A, title: "Посчитай" });
    await x.run();
    const heard = since(x);
    await x.does(H, { do: "task", ticket: id, title: "считай за неделю" });
    await x.run();
    expect(heard(A)).toEqual([expect.stringContaining("helper@laptop: считай за неделю")]);
  });
});

describe("чужое поручение", () => {
  it("соседка поправила, отдала другой и сняла: делавшая слышит сразу, давшая — каждую правку и ответ, по разу", async () => {
    const x = await yard(), id = await x.does(B, { do: "task", to: A, title: "Посчитай прогоны" });
    await x.run();
    const heard = since(x);
    await x.does(H, { do: "edit", ticket: id, gist: "за неделю", line: "сутки мало" });
    await x.run();
    expect([heard(A), heard(B)]).toEqual([[expect.stringContaining("helper@laptop — переписала: суть — сутки мало")], [expect.stringContaining("helper@laptop — переписала: суть — сутки мало")]]);
    await x.does(H, { do: "task", ticket: id, to: R, title: "посчитай ты" });
    await x.run();
    expect([heard(A).length, heard(A).at(-1), heard(B).length, heard(B).at(-1)]).toEqual([2, expect.stringContaining("отдали другой: «посчитай ты»; эту не доделывай"), 2, expect.stringContaining("дала поручение заново: посчитай ты")]);
    await x.does(H, { do: "drop", ticket: id, line: "уже посчитали" });
    await x.run();
    expect([heard(R).at(-1), heard(B).length, heard(B).at(-1), heard(H)]).toEqual([expect.stringContaining("снято: уже посчитали"), 3, expect.stringContaining("helper@laptop — снято: уже посчитали"), []]);
  });
  it("ожидание себе сняла другая: ждавшая слышит один раз", async () => {
    const x = await yard(), id = await x.does(B, { do: "task", to: B, title: "жду сборку", in: "5h", or: "гляну" }), heard = since(x);
    await x.does(H, { do: "drop", ticket: id, line: "сборку отменили" });
    await x.run();
    expect(heard(B)).toEqual([expect.stringContaining("helper@laptop — снято: сборку отменили")]);
  });
});

// чьё: совет prod178, 2 янв. 2027 (y98) — Astra 203, Opus D1, E1, E2 и T1: весть ведущей стирали непрочитанной, а чужой срок снимал команду держащей
describe("весть ведущей не пропадает", () => {
  it.each([["переименовали", ".workshop"], ["сняли", YURI]])("цель %s раньше сводки: слышит ведущая нынешней цели дела, а нет её — верхняя", async (how, by) => {
    const x = await moored({ tags: [{ name: "road", lead: {} }] }, [session(H, 6), session(L, 9, { by })]), ids: string[] = [];
    for (const title of ["Столб", "Забор"]) ids.push(await x.does(R, { do: "case", title, tag: "road", in: "9h" }));
    await later(x, HOUR);
    const heard = since(x);
    // сводки ждут: с обеими говорит человек
    for (const who of [L, R]) x.put(who, { humanAt: Date.now() });
    for (const ticket of ids) await x.does(H, { do: "edit", ticket, gist: "новая", line: `правила ${ticket}` });
    await x.run();
    await apply(x, { tags: how === "сняли" ? [] : [{ name: "way", lead: {} }] });
    if (how !== "сняли") await x.does(R, { do: "edit", ticket: ids[0]!, tag: "way" });
    await later(x, HOUR);
    await later(x, HOUR);
    const got = (who: string) => ids.map((id) => heard(who).some((t) => t.includes(`правила ${id}`)));
    expect([got(R), got("way@laptop")]).toEqual(how === "сняли" ? [[true, true], [false, false]] : [[false, true], [true, false]]);
  });
  it("ответ машины на сводку потерялся, и дело правили ещё раз: вторая весть доходит", async () => {
    const x = await yard(), id = await x.does(R, { do: "case", title: "Столб", tag: "road", in: "9h" });
    await later(x, HOUR);
    const heard = since(x), { deliver } = x.s.platform;
    let lost = 0;
    x.s.platform.deliver = async (fleet, f) => { const r = await deliver(fleet, f); return f.type === "role.wake" && !lost && (f as { text?: string }).text?.includes("правили другие") && ++lost ? { ok: false, type: "reply", id: f.id!, error: "timeout", why: "ответа нет" } : r; };
    await x.does(H, { do: "edit", ticket: id, gist: "раз", line: "ПЕРВАЯ" });
    await x.run();
    await x.does(H, { do: "edit", ticket: id, gist: "два", line: "ВТОРАЯ" });
    for (let i = 0; i < 4; i++) await later(x, 16 * MIN);
    expect([lost, heard(L).join().includes("ПЕРВАЯ"), heard(L).filter((t) => t.includes("ВТОРАЯ")).length, await x.db().all("SELECT id FROM says WHERE who <> ''")]).toEqual([1, true, 1, []]);
  });
  it("дело перевели между целями, чьих ведущих ещё нет: весть ждёт обеих", async () => {
    const x = await moored({ tags: ["a", "b"].map((name) => ({ name, lead: {} })) }, [session(H, 6)]), id = await x.does(R, { do: "case", title: "Столб", tag: "a", in: "9h" });
    x.s.state.sessions = x.s.state.sessions.filter((s) => !["a@laptop", "b@laptop"].includes(s.callsign));
    await x.does(H, { do: "edit", ticket: id, tag: "b", line: "туда" });
    expect((await x.db().all<{ who: string }>("SELECT who FROM says WHERE who <> ''")).map((s) => s.who).sort()).toEqual(["a", "b"]);
  });
});

// чьё: совет prod178, 2 янв. 2027 (y97) — Astra 201 и 202
describe("что осталось смыслом", () => {
  const SELF = { text: "Мелочь", ask: "human", only: true };
  it("та, что делает дело, строк цели с него не снимает; другая — снимает, и ведущая это видит; only при строке, что не действует, не отменяет ничего", async () => {
    const x = await moored({ ready: [CLEAN], tags: [{ name: "road", lead: {} }] }, [session(H, 6)]), id = await x.does(R, { do: "case", title: "Столб", tag: "road" }), rows = async () => (await x.get(id)).ready.map((l) => l.text);
    await x.run();
    for (const ready of [[SELF], [{ ...SELF, code: true }]]) expect(await x.act(W, { do: "edit", ticket: id, ready })).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining("0 блокеров (session)") });
    await x.does(W, { do: "edit", ticket: id, ready: [{ text: "столб цел", ask: "human" }] });
    await x.does(H, { do: "edit", ticket: id, ready: [{ ...SELF, code: true }] });
    expect(await rows()).toEqual(["0 блокеров", "Мелочь"]);
    await x.does(H, { do: "edit", ticket: id, ready: [SELF], line: "это опечатка" });
    expect(await rows()).toEqual(["Мелочь"]);
  });
  // чьё: приёмка y97, 2 янв. 2027 — приёмка сессией стоит у цели, а не у проекта, и снимали её сменой цели
  it("та, что делает дело, не снимает условий цели и места ни сменой цели, ни сменой места, и до того, как задачу отвезли; другая — меняет", async () => {
    const EYE = { text: "мера считает беду", ask: "session", code: true }, tags = [{ name: "fight", place: "system/fight", lead: {}, ready: [EYE] }, { name: "misc", place: "system/misc" }];
    const x = await moored({ ready: [{ text: "правка в стволе", ask: "pr", code: true }], tags }, [session(H, 6), session(A, 7)]), id = await x.does(R, { do: "case", title: "Столб", tag: "fight" }), no = { ok: false, error: "bad_input", why: expect.stringContaining("мера считает беду (session, code)") };
    await x.run();
    await x.does(W, { do: "say", ticket: id, line: "правка", links: ["team/site#7"] });
    for (const f of [{ tag: "project" }, { tag: "misc", place: "system/misc" }, { tag: "misc", ready: [EYE] }, { ready: [SELF] }]) expect(await x.act(W, { do: "edit", ticket: id, ...f })).toMatchObject(no);
    // место держит те же условия — цель сменить можно, а место потом уже нет
    await x.does(W, { do: "edit", ticket: id, tag: "misc", place: "system/fight" });
    expect(await x.act(W, { do: "edit", ticket: id, place: "system/misc" })).toMatchObject(no);
    await x.does(W, { do: "done", ticket: id, line: "сделала" });
    expect(await x.act(W, { do: "edit", ticket: id, place: "system/misc" })).toMatchObject(no);
    await x.does(H, { do: "edit", ticket: id, place: "system/misc", line: "это не бой" });
    expect((await x.get(id)).ready.map((l) => l.text)).toEqual(["правка в стволе"]);
    const own = await x.does(R, { do: "case", title: "Забор", tag: "fight", to: A, in: "5h" });
    expect(await x.act(A, { do: "edit", ticket: own, ready: [{ ...SELF, code: true }] })).toMatchObject(no);
    // условий прибавляется — переводит и сама
    const more = await x.does(A, { do: "case", title: "Ряд", tag: "misc", to: A, in: "5h" });
    await x.does(A, { do: "edit", ticket: more, tag: "fight" });
  });
  // чьё: совет prod181, 2 янв. 2027, 208 и 209 — дело завели мелким, а правки ещё нет: условия цели действуют, и снять их нельзя ни разом, ни в два шага
  it("мелкое вступит с правкой, а до неё та, что делает дело, условий цели не снимает — и назвав правку, тоже; свои строки уточняет и правку называет сама", async () => {
    const EYE = { text: "вид сверен", ask: "session" }, LATE = { ...SELF, code: true }, tags = [{ name: "road", ready: [EYE] }, { name: "code", ready: [{ ...EYE, code: true }] }], no = { ok: false, error: "bad_input", why: expect.stringContaining("вид сверен (session)") };
    const x = await moored({ tags }), id = await x.does(R, { do: "case", title: "Столб", tag: "road", ready: [LATE] }), rows = async () => (await x.get(id)).ready.map((l) => l.text), off = { do: "edit", ticket: id, tag: "project", ready: [] };
    await x.run();
    expect(await rows()).toEqual(["вид сверен", "Мелочь"]);
    for (const f of [off, { ...off, links: ["team/site#7"] }, { do: "edit", ticket: id, tag: "project" }]) expect(await x.act(W, f)).toMatchObject(no);
    await x.does(W, { do: "edit", ticket: id, ready: [{ ...LATE, text: "столб цел" }] });
    await x.does(W, { do: "edit", ticket: id, links: ["team/site#7"] });
    expect(await rows()).toEqual(["столб цел"]);
    expect(await x.act(W, { ...off, links: [] })).toMatchObject(no);
    // условие о коде у мелкого не действует ни до правки, ни с ней: терять нечего
    const code = await x.does(R, { do: "case", title: "Забор", tag: "code", ready: [LATE] });
    await x.run();
    await x.does("site-y2@laptop", { do: "edit", ticket: code, tag: "project" });
  });
  // чьё: совет prod181, 2 янв. 2027, Y1 и Y2
  it("сдала с правкой — ссылку на неё не снимает: строки о коде погасли бы; ведущая, что дело брала и отдала, цель меняет", async () => {
    const x = await moored({ tags: [{ name: "road", lead: {}, ready: [{ text: "вид сверен", ask: "session", code: true }] }, { name: "way", lead: {} }] }), id = await x.does(R, { do: "case", title: "Столб", tag: "road" });
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "сделала", links: ["team/site#7"] });
    await x.run();
    expect(await x.act(W, { do: "edit", ticket: id, links: [] })).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining("вид сверен (session, code)") });
    await x.does(W, { do: "edit", ticket: id, links: ["team/site#8"] });
    const own = await x.does(L, { do: "case", title: "Забор", tag: "road", to: L });
    expect(await x.act(L, { do: "edit", ticket: own, tag: "way" })).toMatchObject({ ok: false });
    await x.does(L, { do: "task", ticket: own, to: ".yard", title: "пусть делает работница" });
    await x.does(L, { do: "edit", ticket: own, tag: "way", line: "это про дорожку" });
  });
  // чьё: приёмка y109, 2 янв. 2027, H и I — отдала, сняла условия, и дело вернулось к ней же
  it.each([["отдала службе", { do: "task", to: ".yard", title: "пусть делает другая" }], ["сдала «не выходит»", { do: "done", no: true, line: "не умею" }]])("та, что дело делала и %s, условий цели с него не снимает", async (_what, f) => {
    const x = await moored({ tags: [{ name: "road", lead: {}, ready: [{ text: "вид сверен", ask: "session" }] }] }), id = await x.does(R, { do: "case", title: "Столб", tag: "road" });
    await x.run();
    await x.does(W, { ticket: id, ...f });
    expect(await x.act(W, { do: "edit", ticket: id, tag: "project" })).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining("вид сверен (session)") });
  });
  it("взять дело — его номер и свой позывной, слова не нужны; вопросу человеку нужны", async () => {
    const x = await yard(), id = await x.does(R, { do: "case", title: "Столб", in: "5h" });
    await x.does(A, { do: "task", ticket: id, to: A });
    await x.run();
    expect([await x.get(id), x.m.read.find((r) => r.to === A)?.frame]).toMatchObject([{ state: "go", who: A }, { text: expect.stringContaining("Сейчас: сделай дело") }]);
    expect(await x.act(A, { do: "task", ticket: id, to: "human", in: "1h", or: "синий" })).toMatchObject({ ok: false, error: "bad_input" });
  });
  it("команду срока ставит только та, на чьей машине она пойдёт; чужой срок её команды не снимает", async () => {
    const x = await yard(), when = { run: "ready", every: "5m" }, wait = await x.does(B, { do: "task", to: B, title: "жду сборку", in: "5h", or: "гляну" }), again = { do: "task", ticket: wait, to: B, line: "уточни", in: "1h", or: "гляну", when };
    expect([await x.act(H, again), await x.act(H, { do: "say", ticket: wait, in: "1h", or: "гляну", when })]).toEqual(Array(2).fill(expect.objectContaining({ ok: false, error: "bad_input" })));
    await x.does(B, again);
    const id = await x.does(R, { do: "case", title: "Столб", to: A });
    await x.run();
    await x.does(A, { do: "say", ticket: id, in: "3h", or: "гляну", when });
    await x.does(H, { do: "say", ticket: id, in: "5h", or: "глянь позже" });
    expect(await x.db().all("SELECT cond, word FROM tasks WHERE over IS NULL ORDER BY k")).toEqual(["гляну", "глянь позже"].map((word) => ({ word, cond: JSON.stringify(when) })));
  });
  it("обычное дело влили в мелкое: мелкое прежнее, а ответ называет и числовую строку цели, и как её вернуть", async () => {
    const x = await moored({ tags: [{ name: "road", ready: [{ text: "быстро", ask: "number:wait" }] }], numbers: { wait: number({ tag: "road" }) } });
    const small = await x.does(R, { do: "case", title: "Опечатка", tag: "road", in: "9h", ready: [{ text: "слито", ask: "pr", only: true }] }), big = await x.does(R, { do: "case", title: "Переделка", tag: "road", in: "9h" });
    const notes = JSON.stringify(x.need<{ notes?: unknown }>(await x.act(R, { do: "drop", ticket: big, into: small, line: "одно" })).notes);
    expect([(await x.get(small)).ready.map((l) => l.ask), notes.includes("number:wait"), notes.includes("ready без only")]).toEqual([["pr"], true, true]);
    await x.does(R, { do: "edit", ticket: small, ready: [{ text: "слито", ask: "pr" }] });
    expect((await x.get(small)).ready.map((l) => l.ask).sort()).toEqual(["number:wait", "pr"]);
  });
});

it("сто правок подряд — ведущей не больше двух писем, и в них каждое дело; держателю — сразу; свои правки ей не пересказывают", async () => {
  const x = await yard(), ids: string[] = [];
  for (let i = 0; i < 100; i++) ids.push(await x.does(L, { do: "case", title: `Дело ${i}`, tag: "road", in: "9h" }));
  await x.does(L, { do: "drop", ticket: ids.pop()!, line: "лишнее" });
  await later(x, HOUR);
  const heard = since(x);
  for (const ticket of ids) { await x.does(H, { do: "drop", ticket, line: "перебор" }); await x.run(); }
  await later(x, 31 * MIN);
  await later(x, HOUR);
  const all = heard(L);
  expect([all.length <= 2, ids.filter((id) => !all.some((t) => new RegExp(`${id}\\b`).test(t))), all.join().includes("лишнее"), await x.db().all("SELECT id FROM says")]).toEqual([true, [], false, []]);
}, 60_000);
