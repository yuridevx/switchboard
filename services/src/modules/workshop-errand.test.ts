// Поручение на записях мастерской: эталоны 1–15 договора page/d-errand. Правила без записей — workshop-errands.test.ts.
// чьё: 1–6 — слово владельца 22 дек.: «передать другой сессии или закрыть но только если ее создала сессия которая ее открыло… если оригинальной сессии
// уже нет то ее можно скинуть обратно в борд»; остальное — дизайн, принятый по умолчанию: у владельца вето.
import type { Frame, SessionRow, WsBoard } from "@sb/protocol";
import { describe, expect, it } from "vitest";
import { act, apply, as, busy, DEF, HUMAN, post, refused, serial, session, shop, ticket, trail, WORKERS } from "../../test/coders.ts";
import type { Stand } from "../../test/stand.ts";

const LEAD = "move-owner@laptop", KID = "coder@laptop", KID2 = "coder-2@laptop", SIDE = "helper@laptop";
type Notice = Frame & { to: string; kind: string; ticket: string; text: string; from: string };
/** Вводы поручений, ушедшие машинам, — и сброс счёта. */
const notices = (s: Stand) => {
  const got = (s.seen.delivered.filter((f) => f.type === "notice") as Notice[]).map((f) => ({ to: f.to, kind: f.kind, ticket: f.ticket, from: f.from, text: f.text }));
  s.seen.delivered.length = 0;
  return got;
};
const woken = (s: Stand) => {
  const got = s.seen.delivered.filter((f) => f.type === "role.wake").map((f) => ({ to: String((f as { name?: string }).name), text: String((f as { text?: string }).text) }));
  s.seen.delivered.length = 0;
  return got;
};
const set = (s: Stand, callsign: string, o: Partial<SessionRow>, spec: object = {}) => void (s.state.sessions = s.state.sessions.map((r) => (r.callsign === callsign ? { ...r, ...o, spec: { ...r.spec, ...spec } } : r)));
const drop = (s: Stand, callsign: string) => void (s.state.sessions = s.state.sessions.filter((r) => r.callsign !== callsign));
/** Машина с поручениями: helper — сессия вне ролей. */
const errands = async () => {
  const { s } = await shop(undefined, [...WORKERS, session(SIDE, 4)]);
  await apply(s);
  s.seen.delivered.length = 0;
  return s;
};
const give = async (s: Stand, by: string, to: string, title = "Проверь правку двери", more: object = {}): Promise<string> => {
  const r = await act(s, by, { do: "post", board: "problems", title, ready: "на 10 смертях ни одной остановки", to, ...more });
  expect(refused(r), (r as { why?: string }).why).toBe("ok");
  return (r.result as { id: string }).id;
};
/** Конец хода сессии, как его спрашивает её машина; gone — сессия ушла. */
const turn = async (s: Stand, n: number, gone?: string) => ((await s.ask("board.turn", { project: "site", serial: serial(n), ...(gone ? { gone } : {}) }, "klaptop", "@laptop")).result as { words?: string }).words;
const lines = async (s: Stand, id: string) => (await ticket(s, id)).lines.map((l) => l.text);

describe("поручение: дать, вернуть, принять", () => {
  it("эталон 1 · поручила → пришло целиком → вернула → пришло целиком → закрыла: держатели, строки и факт", async () => {
    const s = await errands(), long = "строка замера ".repeat(900).trim();
    const id = await give(s, LEAD, KID, "Проверь правку двери", { gist: "Правка готова второй раз.", machine: "запрос #612" });
    const [task] = notices(s);
    expect(task).toMatchObject({ to: KID, kind: "task", ticket: id, from: LEAD });
    for (const part of ["Проверь правку двери", "Правка готова второй раз.", "Готово, когда: на 10 смертях", "запрос #612", "\"give\""]) expect(task!.text).toContain(part);
    expect(await ticket(s, id)).toMatchObject({ state: "taken", holder: KID, asker: LEAD, passes: 1 });
    expect(refused(await act(s, KID, { do: "give", ticket: id, line: "держит: 0 из 10", machine: long }))).toBe("ok");
    const [back] = notices(s);
    expect(back).toMatchObject({ to: LEAD, kind: "result", ticket: id, from: KID });
    expect(back!.text).toContain("держит: 0 из 10");
    expect(back!.text).toContain(long);
    expect(await ticket(s, id)).toMatchObject({ state: "taken", holder: LEAD, asker: LEAD, passes: 2 });
    expect(refused(await act(s, LEAD, { do: "close", ticket: id, outcome: "done", line: "проверено дважды" }))).toBe("ok");
    const done = await ticket(s, id);
    expect(done).toMatchObject({ state: "closed", outcome: "done", fact: `принял поручивший ${LEAD}: проверено дважды` });
    expect([done.asker, done.passes]).toEqual([undefined, undefined]);
    expect(done.lines.map((l) => l.text)).toEqual([`поручил ${KID}`, `вернул ${LEAD} — держит: 0 из 10`, "проверено дважды", "закрыл: сделано"]);
  });

  // чьё: замер 22 дек. на дев-флоте: замечание «длинно» к возврату — и модель возвращала второй раз, 5 пар из 5; отказ not_yours и до половины цены поручения
  it("длинная строка возврата — без замечания: поправить её уже нельзя; той же строке, дописанной в свой тикет, замечание есть", async () => {
    const s = await errands(), line = "держит: ".repeat(30).trim(), id = await give(s, LEAD, KID, "Проверь правку двери");
    expect((await act(s, KID, { do: "add", ticket: id, line })).result).toMatchObject({ notes: [{ sign: "длинно" }] });
    const back = await act(s, KID, { do: "give", ticket: id, line });
    expect(refused(back)).toBe("ok");
    expect(back.result).not.toHaveProperty("notes");
    expect(await ticket(s, id)).toMatchObject({ holder: LEAD });
  });

  it("условие готовности обязательно; доска не названа — первая доска роли поручившей; человек не поручает, ключ и срок не нужны", async () => {
    const s = await errands();
    expect(refused(await act(s, LEAD, { do: "post", title: "Без условия", to: KID }))).toBe("bad_input");
    const r = await act(s, LEAD, { do: "post", title: "Без доски", ready: "готово", to: KID });
    expect(r).toMatchObject({ ok: true, result: { state: "taken", board: "problems" } });
    expect(refused(await s.ask("board.do", { project: "site", do: "post", board: "problems", title: "От человека", ready: "готово", to: KID }))).toBe("bad_input");
    for (const more of [{ key: "k1" }, { in: "2h", or: "иначе" }]) expect(refused(await act(s, LEAD, { do: "post", board: "problems", title: "Лишнее", ready: "готово", to: KID, ...more }))).toBe("bad_input");
    expect(refused(await act(s, LEAD, { do: "post", board: "problems", title: "Себе", ready: "готово", to: LEAD }))).toBe("bad_input");
  });

  // чьё: дизайн «карта» (page/d-atlas), «Вижу так» — рисунок человека ответственному: тикет, а не сообщение: письмо человека сняло бы с роли побудки
  it("человек назвал роль — тикет свободен на первой её доске, писем нет; роли нет — на доске событий; нет и её — отказ; рисунок и запись стоят в refs", async () => {
    const human = (s: Stand, to: string, more: object = {}) => s.ask("board.do", { project: "site", do: "post", title: "Вижу так: «Доски»", to, ...more });
    const { s } = await shop({ ...DEF, events: "service", boards: { ...DEF.boards, service: { title: "События", about: "Что сказали службы", owner: "move-owner" } } }, WORKERS);
    await apply(s);
    s.seen.delivered.length = 0;
    const machine = `page/system-work\nsee/system-work.svg\nубрано: стрелка к памяти\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 900"><g data-part="page/boards"/></svg>`;
    const r = await human(s, "coder", { machine });
    expect(r).toMatchObject({ ok: true, result: { state: "free", board: "problems" } });
    expect(await ticket(s, (r.result as { id: string }).id)).toMatchObject({ state: "free", by: HUMAN });
    const rows = ((await s.ask("board.get", { project: "site", board: "problems", full: true })).result as { boards: WsBoard[] }).boards[0]!.tickets;
    expect(rows).toMatchObject([{ refs: ["page/system-work", "see/system-work.svg", "page/boards"] }]);
    expect(await human(s, "keeper")).toMatchObject({ ok: true, result: { state: "free", board: "service" } });
    expect(s.seen.delivered.filter((f) => f.type === "message" || f.type === "notice")).toEqual([]);
    const bare = await errands();
    expect(await human(bare, "keeper")).toMatchObject({ ok: false, error: "bad_input" });
    expect(refused(await human(bare, KID, { ready: "готово" }))).toBe("bad_input");
  });

  it("эталон 2 · держатель не закрывает, не сливает и не переписывает условие; поручившая — может, пока тикет у него, и держатель это слышит", async () => {
    const s = await errands(), id = await give(s, LEAD, SIDE), other = await post(s, LEAD, "Другое дело");
    for (const f of [{ do: "close", outcome: "done", line: "сделала" }, { do: "close", outcome: "dropped", line: "не нужно" }, { do: "merge", into: other, line: "то же" }, { do: "edit", ready: "легче" }]) expect(refused(await act(s, SIDE, { ticket: id, ...f }))).toBe("not_yours");
    expect(refused(await act(s, LEAD, { do: "edit", ticket: id, ready: "на 20 смертях" }))).toBe("ok");
    s.seen.delivered.length = 0;
    expect(refused(await act(s, LEAD, { do: "close", ticket: id, outcome: "dropped", line: "передумала" }))).toBe("ok");
    expect(woken(s)).toEqual([{ to: "helper", text: expect.stringContaining(`твой ${id}`) }]);
  });

  it("поручение делают срочным держатель и поручившая; третьей — отказ", async () => {
    const s = await errands(), id = await give(s, LEAD, SIDE);
    for (const [who, word] of [[SIDE, "ok"], [LEAD, "ok"], [KID2, "not_yours"]] as const)
      for (const f of [{ do: "urgent" }, { do: "urgent", urgent: false }]) expect(refused(await act(s, who, { ticket: id, ...f })), who).toBe(word);
  });

  it("эталоны 3 и 4 · не готово — назад тому же; держатель передаёт третьей, та возвращает поручившей", async () => {
    const s = await errands(), id = await give(s, LEAD, KID);
    await act(s, KID, { do: "give", ticket: id, line: "вроде держит" });
    notices(s);
    expect(refused(await act(s, LEAD, { do: "give", ticket: id, to: KID, line: "проверь Валы" }))).toBe("ok");
    expect(notices(s)).toMatchObject([{ to: KID, kind: "task", text: expect.stringContaining("проверь Валы") }]);
    expect(refused(await act(s, KID, { do: "give", ticket: id, to: SIDE, line: "у тебя стенд" }))).toBe("ok");
    expect(notices(s)).toMatchObject([{ to: SIDE, kind: "task", from: KID }]);
    expect(refused(await act(s, SIDE, { do: "give", ticket: id, line: "держит" }))).toBe("ok");
    expect(notices(s)).toMatchObject([{ to: LEAD, kind: "result", from: SIDE }]);
    expect(await ticket(s, id)).toMatchObject({ holder: LEAD, asker: LEAD, passes: 5 });
    // обычный тикет никому не отдают: его берут сами
    const plain = await post(s, LEAD, "Обычное");
    await act(s, KID, { do: "take", ticket: plain });
    expect(refused(await act(s, KID, { do: "give", ticket: plain, to: SIDE, line: "возьми" }))).toBe("bad_input");
  });
});

describe("поручение: кто ушёл", () => {
  it("эталон 5 · поручившей нет — отдать значит положить на доску: тикет обычный, его берут и закрывают как любой", async () => {
    const s = await errands(), id = await give(s, SIDE, KID);
    set(s, SIDE, { state: "stopped" });
    expect(refused(await act(s, KID, { do: "give", ticket: id, line: "сделано наполовину" }))).toBe("ok");
    const t = await ticket(s, id);
    expect([t.state, t.holder, t.asker, t.passes]).toEqual(["free", undefined, undefined, undefined]);
  });

  it("эталон 6 · поручившую убрали, держатель работает — тикет у него обычный, и он это слышит", async () => {
    const s = await errands(), id = await give(s, SIDE, KID);
    s.seen.delivered.length = 0;
    drop(s, SIDE);
    const t = await ticket(s, id);
    expect([t.state, t.holder, t.asker]).toEqual(["taken", KID, undefined]);
    expect(woken(s)).toEqual([{ to: "coder", text: expect.stringContaining("тикет теперь обычный") }]);
  });

  it("эталон 7 · держатель упал — поручение у поручившей, с причиной; остановлен вместе с машиной — держит", async () => {
    const s = await errands(), id = await give(s, LEAD, KID);
    set(s, KID, { state: "stopped" });
    expect(await ticket(s, id)).toMatchObject({ state: "taken", holder: KID });
    notices(s);
    set(s, KID, { state: "failed" });
    expect(await ticket(s, id)).toMatchObject({ state: "taken", holder: LEAD, asker: LEAD, passes: 2 });
    expect(notices(s)).toMatchObject([{ to: LEAD, kind: "result", from: ".workshop", text: expect.stringContaining(`${KID} упала`) }]);
    // вторая сверка ничего не меняет
    expect(await ticket(s, id)).toMatchObject({ holder: LEAD, passes: 2 });
    expect(notices(s)).toEqual([]);
  });

  it("эталон 14 · машина сказала «ушла»: поручения сразу у поручившей с причиной; данные ею — обычные", async () => {
    const s = await errands(), held = await give(s, LEAD, SIDE), given = await give(s, SIDE, KID, "Сними замер");
    notices(s);
    expect(await turn(s, 4, "сессию остановил человек")).toBeUndefined();
    expect(await ticket(s, held)).toMatchObject({ holder: LEAD, asker: LEAD });
    expect(notices(s).filter((x) => x.kind === "result")).toMatchObject([{ to: LEAD, text: expect.stringContaining("сессию остановил человек") }]);
    const t = await ticket(s, given);
    expect([t.holder, t.asker]).toEqual([KID, undefined]);
  });
});

describe("поручение: кому", () => {
  it("эталон 8 · с человеком, остановлена, другой проект, нет такой — отказ, тикета нет; машина не взяла — тоже; при передаче держатель прежний, срок цел", async () => {
    const s = await errands();
    s.state.sessions = [...s.state.sessions, { ...session("alien@laptop", 5), spec: { name: "alien", cwd: "~", project: "other" } }];
    set(s, KID2, {}, { human: HUMAN });
    set(s, SIDE, { state: "stopped" });
    const count = async () => ((await s.ask("board.get", { project: "site" })).result as { boards: WsBoard[] }).boards.flatMap((b) => b.tickets).length;
    for (const to of [KID2, SIDE, "alien@laptop", "nobody@laptop"]) expect(refused(await act(s, LEAD, { do: "post", board: "problems", title: "Кому", ready: "готово", to }))).toBe("not_given");
    expect(await count()).toBe(0);
    const id = await give(s, LEAD, KID), answer = s.state.answer;
    await act(s, KID, { do: "add", ticket: id, in: "2h", or: "снять замер" });
    s.state.answer = (f) => (f.type === "notice" && f.id ? { type: "reply", id: f.id, ok: false, error: "offline", why: "машина не на связи" } : answer(f));
    set(s, SIDE, { state: "idle" });
    expect(await act(s, KID, { do: "give", ticket: id, to: SIDE, line: "передаю" })).toMatchObject({ ok: false, error: "not_given", why: expect.stringContaining("машина не на связи") });
    expect(await ticket(s, id)).toMatchObject({ state: "taken", holder: KID, passes: 1, term: { or: "снять замер" } });
    expect((await lines(s, id)).at(-1)).toContain(`не дошло до ${SIDE}`);
    // to события — у кого тикет после него: мера «стоят без дела» ищет держателя по этому полю
    expect(trail(s).filter((l) => l.ticket === id).map((l) => [l.kind, l.to])).toEqual([["post", KID], ["add", undefined], ["pass", SIDE], ["undelivered", KID]]);
    expect(refused(await act(s, LEAD, { do: "post", board: "problems", title: "Не дойдёт", ready: "готово", to: SIDE }))).toBe("not_given");
    expect(await count()).toBe(1);
  });

  it("эталон 9 · роль: менее занятый живой работник; все с человеком или остановлены — отказ, сессия под поручение не открывается", async () => {
    const s = await errands(), own = await post(s, LEAD, "Занятое");
    await act(s, KID, { do: "take", ticket: own });
    const id = await give(s, LEAD, "coder");
    expect(await ticket(s, id)).toMatchObject({ holder: KID2 });
    set(s, KID, { state: "stopped" });
    set(s, KID2, {}, { human: HUMAN });
    s.seen.delivered.length = 0;
    expect(refused(await act(s, LEAD, { do: "post", board: "problems", title: "Некому", ready: "готово", to: "coder" }))).toBe("not_given");
    expect(s.seen.delivered).toEqual([]);
  });

  it("эталон 10 · десятая передача проходит, а хозяйке доски — одна строка", async () => {
    const s = await errands(), id = await give(s, SIDE, KID);
    for (let i = 2; i <= 9; i++) await act(s, i % 2 ? SIDE : KID, { do: "give", ticket: id, line: `круг ${i}`, ...(i % 2 ? { to: KID } : {}) });
    s.seen.delivered.length = 0;
    expect(refused(await act(s, KID, { do: "give", ticket: id, line: "круг 10" }))).toBe("ok");
    // чьё: pmx6r0757-w1194 — слова побудки обещают то, что сделает give хозяйки: у держателя поручение уходит поручившей, у неё самой — на доску
    expect(woken(s)).toEqual([{ to: "move-owner", text: expect.stringMatching(/передан 10 раз.*положит его на доску$/) }]);
    await act(s, SIDE, { do: "give", ticket: id, to: KID, line: "круг 11" });
    expect(woken(s)).toEqual([]);
    expect(await ticket(s, id)).toMatchObject({ holder: KID, passes: 11 });
  });

  it("передача и слова с нею приходят один раз: побудка держателя их не повторяет, а новую строку несёт; забрали — прежний держатель слышит", async () => {
    const s = await errands(), id = await give(s, LEAD, SIDE, "Проверь", { line: "срочно до вечера" });
    s.seen.delivered.length = 0;
    await act(s, LEAD, { do: "add", ticket: id, line: "и Валы тоже" });
    const [w] = woken(s);
    expect(w!.text).toContain("и Валы тоже");
    expect(w!.text).not.toContain("срочно до вечера");
    expect(w!.text).not.toContain("поручил");
    expect(refused(await act(s, LEAD, { do: "give", ticket: id, line: "отложим" }))).toBe("ok");
    expect(woken(s)).toEqual([{ to: "helper", text: expect.stringContaining("больше не у тебя") }]);
    expect(await ticket(s, id)).toMatchObject({ state: "free" });
  });
});

describe("поручение: конец хода", () => {
  it("эталон 11 · без решения — слова; второй раз — ушло само; ждёт запрос или срок, с человеком, без поручений — слов нет", async () => {
    const s = await errands(), id = await give(s, LEAD, KID);
    expect(await turn(s, 1)).toContain(`${id} «Проверь правку двери» от ${LEAD}`);
    // пришедшее между двумя концами сначала названо, а первое уходит
    const second = await give(s, LEAD, KID, "Сними замер");
    notices(s);
    const words = await turn(s, 1);
    expect([words!.includes(second), words!.includes(id)]).toEqual([true, false]);
    expect(await ticket(s, id)).toMatchObject({ holder: LEAD, passes: 2 });
    expect(notices(s)).toMatchObject([{ to: LEAD, kind: "result", from: ".workshop", text: expect.stringContaining("дважды кончился без решения") }]);
    await act(s, KID, { do: "add", ticket: second, links: ["team/site#7"] });
    expect(await turn(s, 1)).toBeUndefined();
    const third = await give(s, LEAD, KID2);
    set(s, KID2, {}, { human: HUMAN });
    expect([await turn(s, 2), await turn(s, 3)]).toEqual([undefined, undefined]);
    expect(await ticket(s, third)).toMatchObject({ holder: KID2 });
  });

  it("эталон 11 · решила одно из трёх — остальные названы снова, а не возвращены", async () => {
    const s = await errands(), [a, b, c] = [await give(s, LEAD, KID, "Раз"), await give(s, LEAD, KID, "Два"), await give(s, LEAD, KID, "Три")];
    await turn(s, 1);
    await act(s, KID, { do: "give", ticket: a, line: "готово" });
    const words = await turn(s, 1);
    expect([words!.includes(a), words!.includes(b), words!.includes(c)]).toEqual([false, true, true]);
    expect(await ticket(s, b)).toMatchObject({ holder: KID });
  });

  it("эталон 12 · передала — срок прежнего держателя снят", async () => {
    const s = await errands(), id = await give(s, LEAD, KID);
    await act(s, KID, { do: "add", ticket: id, in: "2h", or: "снять замер" });
    expect((await ticket(s, id)).term).toBeTruthy();
    await act(s, KID, { do: "give", ticket: id, to: SIDE, line: "у тебя стенд" });
    expect((await ticket(s, id)).term).toBeUndefined();
  });

  it("эталон 13 · поручила другой и держит своё — ссылка легла сама, конец хода проходит, закрытие поручённого будит", async () => {
    const s = await errands(), own = await give(s, LEAD, SIDE), sub = await give(s, SIDE, KID, "Подзадача");
    expect(await turn(s, 4)).toBeUndefined();
    expect(await ticket(s, own)).toMatchObject({ waits: [sub], holder: SIDE });
    await act(s, KID, { do: "give", ticket: sub, line: "готово" });
    s.seen.delivered.length = 0;
    await act(s, SIDE, { do: "close", ticket: sub, outcome: "done", line: "принято" });
    expect((await ticket(s, own)).waits).toBeUndefined();
    // решение поручения снова за ней: конец хода его назовёт
    expect(await turn(s, 4)).toContain(own);
  });

  it("эталон 15 · поручили друг другу: первая ждёт, второй — слова с кольцом, потом возврат", async () => {
    const s = await errands(), x = await give(s, LEAD, SIDE, "Икс"), y = await give(s, SIDE, LEAD, "Игрек");
    expect(await turn(s, 4)).toBeUndefined();
    expect(await turn(s, 3)).toContain(`кольцо ${y} → ${x} → ${y}`);
    expect(await turn(s, 3)).toBeUndefined();
    expect(await ticket(s, y)).toMatchObject({ holder: SIDE });
  });

  it("о ходе сессии говорит её машина: чужой и сессии — отказ", async () => {
    const s = await errands();
    await give(s, LEAD, KID);
    expect(refused(await as(s, KID, "board.turn", { project: "site", serial: serial(1) }))).toBe("forbidden");
    expect(refused(await s.ask("board.turn", { project: "site", serial: serial(1) }, "klaptop", "@server"))).toBe("forbidden");
  });

  // чьё: эталон 16 договора — дизайн, принятый по умолчанию: у владельца вето
  // «досок нет» — чьё: живая проверка 22 дек. на дев-флоте: определение применено, досок в нём нет — дочь открылась без задачи
  it.each([["своего определения нет", undefined], ["определение применено, досок в нём нет", { project: "site", tags: [{ name: "core", title: "Ядро", about: "Основа" }] }]] as const)("эталон 16 · %s: поручение проходит весь путь; поручившей нет — оно на доске «Задачи» без срока", async (_what, def) => {
    const { s } = await shop(def, [...WORKERS, session(SIDE, 4)]);
    if (def) expect(refused(await apply(s))).toBe("ok");
    const give = async () => ((await act(s, SIDE, { do: "post", title: "Проверь счёт", ready: "сумма сходится", to: KID })).result as { id: string }).id;
    const id = await give();
    expect(notices(s)).toMatchObject([{ to: KID, kind: "task", ticket: id }]);
    expect(await turn(s, 1)).toContain(id);
    expect(refused(await act(s, KID, { do: "give", ticket: id, line: "сходится" }))).toBe("ok");
    expect(notices(s)).toMatchObject([{ to: SIDE, kind: "result", ticket: id }]);
    expect(refused(await act(s, SIDE, { do: "close", ticket: id, outcome: "done", line: "принято" }))).toBe("ok");
    const left = await give();
    // за уходящей — остаток: его читает панель
    expect((await s.ask("panel.get", { project: "site" })).result).toMatchObject({ workers: [{ callsign: KID, tickets: [{ id: left }] }] });
    set(s, SIDE, { state: "stopped" });
    expect(refused(await act(s, KID, { do: "give", ticket: left, line: "не сходится на 3 $" }))).toBe("ok");
    const t = await ticket(s, left);
    expect([t.state, t.board, t.holder, t.asker]).toEqual(["free", "human", undefined, undefined]);
    // чьё: дев-флот, 23 дек. — определение без досок не применялось, пока на встроенной лежит тикет: её и не убирают
    if (def) expect(refused(await apply(s))).toBe("ok");
  });

  it("машина поручает от имени сессии; такой сессии нет — отказ называет её, тикета нет", async () => {
    const s = await errands(), by = (asker: string) => s.ask("board.do", { project: "site", do: "post", board: "problems", title: "Проверь правку двери", ready: "готово", to: KID, asker }, "klaptop", "@laptop");
    expect(await by("ghost@laptop")).toMatchObject({ ok: false, error: "not_given", why: expect.stringContaining("сессии ghost@laptop в проекте нет") });
    expect(notices(s)).toEqual([]);
    expect(await by(LEAD)).toMatchObject({ ok: true, result: { state: "taken" } });
    expect(notices(s)).toMatchObject([{ to: KID, kind: "task", from: LEAD }]);
  });

  // чьё: код — машина спрашивает о работе одним входом, как бы она у проекта ни была устроена; board.turn и asker у board.do — для машин, закреплённых на прежней сборке
  it("общий вход машины: задача дочери, конец хода и остаток уходящей — те же ответы, что у досок; у работника роли остатка нет; сессии — отказ", async () => {
    const s = await errands(), host = async (type: string, i: object) => (await s.ask(type, { project: "site", ...i }, "klaptop", "@laptop")).result;
    const { id } = (await host("work.give", { to: SIDE, asker: LEAD, title: "Проверь правку двери", text: "замер на десяти смертях" })) as { id: string };
    expect(notices(s)).toMatchObject([{ to: SIDE, kind: "task", from: LEAD, ticket: id }]);
    expect(await ticket(s, id)).toMatchObject({ state: "taken", holder: SIDE, asker: LEAD, machine: "замер на десяти смертях" });
    expect(await host("work.owes", { serial: serial(4) })).toEqual({ held: [{ id, title: "Проверь правку двери", how: expect.stringContaining("board_do give") }] });
    expect((await host("work.turn", { serial: serial(4) }) as { words?: string }).words).toContain(id);
    await give(s, LEAD, KID);
    expect(await host("work.owes", { serial: serial(1) })).toEqual({ staff: true, held: [] });
    expect(refused(await as(s, SIDE, "work.turn", { project: "site", serial: serial(4) }))).toBe("forbidden");
  });

  // чьё: приёмка запроса, 31 дек. 2026 — о работе проекта отвечают машине его участника, о сессии — её машине
  it("общий вход машины: чужой машине и не участнику проекта — отказ, проекта нет — тоже", async () => {
    const s = await errands();
    await give(s, LEAD, SIDE);
    const word = async (type: string, i: object, key: string, from: string) => refused(await s.ask(type, { project: "site", ...i }, key, from)), side = { serial: serial(4) }, task = { to: SIDE, asker: LEAD, title: "Проверь дверь", text: "замер" };
    expect(await Promise.all([word("work.owes", side, "klaptop", "@laptop"), word("work.owes", side, "kserver", "@server"), word("work.turn", side, "kserver", "@server")])).toEqual(["ok", "forbidden", "forbidden"]);
    expect(await Promise.all([word("work.owes", side, "kolegm", "@oleg-mac"), word("work.turn", side, "kolegm", "@oleg-mac"), word("work.give", task, "kolegm", "@oleg-mac")])).toEqual(["forbidden", "forbidden", "forbidden"]);
    expect(await word("work.owes", { ...side, project: "ghost" }, "klaptop", "@laptop")).toBe("no_project");
  });

  // чьё: стоп совета 1 янв. 2027 — участник одного проекта мог дать задачу сессии другого. Верфь — в yard.test.ts
  it("задача дочери: о ней говорит её машина, и обе — из этого проекта", async () => {
    const s = await errands(), alien = { ...session("alien@laptop", 5), spec: { name: "alien", cwd: "~", project: "other" } };
    s.state.sessions = [...s.state.sessions, alien, session("far@server", 6)];
    const word = async (i: object, key = "klaptop", from = "@laptop") => refused(await s.ask("work.give", { project: "site", asker: LEAD, title: "Проверь дверь", text: "замер", ...i }, key, from));
    expect(await Promise.all([word({ to: "alien@laptop" }), word({ to: SIDE, asker: "alien@laptop" }), word({ to: "far@server" }), word({ to: SIDE }, "kserver", "@server")])).toEqual(["not_given", "not_given", "forbidden", "forbidden"]);
    expect(notices(s)).toEqual([]);
    expect(await word({ to: "far@server" }, "kserver", "@server")).toBe("ok");
  });

  it("поручение на доске человека — дело держателя: держит ссылающихся, вопросом не закрывается", async () => {
    const s = await errands();
    busy(s, KID2);
    const id = await give(s, LEAD, KID, "Собрать варианты для владельца", { board: "human" }), next = await post(s, LEAD, "Выбрать цель", { links: [id] });
    expect((await ticket(s, next)).waits).toEqual([id]);
    await s.ask("board.do", { do: "add", ticket: id, line: "посмотри и третий вариант" });
    expect(await ticket(s, id)).toMatchObject({ state: "taken", holder: KID, asker: LEAD });
  });
});
