// Эталоны «Мастерской»: доски и тикет рядом с фабрикой. чьё: дизайн «Мастерская вместо фабрики», секции «Тикет лежит на доске:
// работники берут сами» и «Тикет: людям — коротко, машинам — всё» (слово владельца 10 дек.).
import { describe, expect, it } from "vitest";
import { contract, type ProjectSystem, type Reply, type SessionRow, toolText, type WsBoard, type WsTicket } from "@sb/protocol";
import { factoryFleet } from "../../test/factory.ts";
import type { Stand } from "../../test/stand.ts";

const ROLE = { title: "Кодер", duties: "Берёт тикеты кода с доски проблем, доводит до слияния", boards: ["problems"], model: "claude-fable-5-2", tags: ["bot"] };
const DEF = {
  project: "site",
  roles: { coder: { ...ROLE, size: 2 }, "move-owner": { ...ROLE, title: "Хозяин движения", duties: "Доска проблем не стареет", wake: { every: "30m", numbers: ["idle-share"], pr: true } } },
  boards: {
    problems: { title: "Проблемы", about: "Что болит: симптом, где, сколько раз", owner: "move-owner" },
    human: { title: "Ждёт вас", about: "Вопросы и решения человеку", owner: "human" },
  },
  numbers: { "idle-share": { title: "Время впустую", owner: "move-owner", from: "journal", query: "numbers/idle-share.sql", goal: "≤ 10 %", every: "30m", board: "problems" } },
  connections: { journal: { kind: "clickhouse", url: "https://ch.example", user: "falcon_r", key: "falcon_r" } },
  tags: [{ name: "bot" }],
};
const serial = (n: number) => `s-00000000-0000-4000-8000-00000000000${n}`;
const session = (callsign: string, n: number): SessionRow => ({ callsign, serial: serial(n), state: "idle", spec: { name: callsign.split("@")[0]!, cwd: "~", project: "site" }, by: "~yuri@example.com", since: 1 });

/** Флот с проектом-мастерской «site»: файл workshop.json лежит в репозитории ролей рядом с factory.json; три сессии проекта. */
async function shop(def: unknown = DEF): Promise<{ s: Stand; file: { text: string; sha: string } }> {
  const file = { text: JSON.stringify(def), sha: "c1" };
  const s = await factoryFleet({ text: "", sha: "c1" });
  const net = s.state.net;
  s.state.net = (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/repos/team/roles/commits/HEAD") return Response.json({ sha: file.sha });
    if (path === "/repos/team/roles/contents/workshop.json") return Response.json({ content: Buffer.from(file.text).toString("base64"), encoding: "base64" });
    return net(url, init);
  };
  lead(s, "workshop");
  s.state.sessions = [session("coder@laptop", 1), session("coder-2@laptop", 2), session("move-owner@laptop", 3)];
  return { s, file };
}
const lead = (s: Stand, system: ProjectSystem) => void (s.state.projects = s.state.projects.map((p) => ({ ...p, system })));
const apply = (s: Stand) => s.ask("workshop.apply", { project: "site", repo: "team/roles" });
/** Запрос от имени сессии проекта. */
const as = (s: Stand, callsign: string, type: string, fields: Record<string, unknown> = {}) => s.ask(type, fields, "klaptop", callsign);
const act = (s: Stand, callsign: string | null, fields: Record<string, unknown>) => (callsign ? as(s, callsign, "board.do", fields) : s.ask("board.do", fields));
const post = async (s: Stand, title: string, more: Record<string, unknown> = {}) => ((await as(s, "coder@laptop", "board.do", { do: "post", board: "problems", title, ...more })).result as { id: string }).id;
const ticket = async (s: Stand, id: string) => ((await s.ask("board.get", { ticket: id })).result as { ticket: WsTicket }).ticket;
const boards = async (s: Stand) => ((await as(s, "coder@laptop", "board.get")).result as { boards: WsBoard[] }).boards;
const refused = (r: Reply) => (r.ok ? "ok" : r.error);

describe("мастерская: доски и тикет", () => {
  it("из двух одновременных «взять» проходит одно: второму — отказ словом с именем держателя; держатель записан номером сессии", async () => {
    const { s } = await shop();
    expect(await apply(s)).toMatchObject({ ok: true, result: { commit: "c1", roles: 2, boards: 2 } });
    const id = await post(s, "Бот стоит у двери арены", { gist: "За сутки бот 14 раз стоял у закрытой двери.", ready: "застреваний у двери за сутки — 0", line: "нашёл, 14 случаев", machine: "журнал: door.log" });
    // номер тикета мастерской — проект-wчисло; проект-число — номер тикета фабрики: отказ словом, а не чужой тикет
    expect(id).toBe("site-w1");
    expect(await s.ask("board.get", { ticket: "site-1" })).toMatchObject({ ok: false, error: "no_ticket", why: expect.stringContaining("тикет фабрики: ticket_list") });
    const got = await Promise.all([act(s, "coder@laptop", { do: "take", ticket: id }), act(s, "coder-2@laptop", { do: "take", ticket: id })]);
    expect(got.filter((r) => r.ok)).toHaveLength(1);
    const winner = got[0]!.ok ? "coder@laptop" : "coder-2@laptop", loser = got[0]!.ok ? "coder-2@laptop" : "coder@laptop";
    expect(got.find((r) => !r.ok)).toMatchObject({ error: "taken", why: expect.stringContaining(`держит ${winner}`) });
    expect(await ticket(s, id)).toMatchObject({ state: "taken", holder: winner, lines: [{ by: "coder@laptop", text: "нашёл, 14 случаев" }, { by: winner, text: "взял", sys: true }] });

    // сессию переименовали и перенесли: номер тот же — тикет у неё, и отдаёт его она
    s.state.sessions = s.state.sessions.map((r) => (r.callsign === winner ? { ...r, callsign: "door@server", spec: { ...r.spec, name: "door" } } : r));
    expect((await ticket(s, id)).holder).toBe("door@server");
    // чужой взятый тикет работник не возвращает; роль-хозяин доски и человек — возвращают
    expect(await act(s, loser, { do: "give", ticket: id, line: "заберу себе" })).toMatchObject({ ok: false, error: "not_yours", why: expect.stringContaining("door@server") });
    expect(await act(s, "move-owner@laptop", { do: "give", ticket: id, line: "стоит без движения" })).toMatchObject({ ok: true, result: { state: "free" } });
    expect(await act(s, loser, { do: "take", ticket: id })).toMatchObject({ ok: true, result: { state: "taken" } });
    // отдать — со строкой «почему»
    expect(refused(await act(s, loser, { do: "give", ticket: id }))).toBe("bad_input");
    expect(await act(s, loser, { do: "give", ticket: id, line: "нужен доступ к журналу игры" })).toMatchObject({ ok: true, result: { state: "free" } });
    expect((await ticket(s, id)).lines.map((l) => [l.text, !!l.sys]).slice(2)).toEqual([
      ["вернул на доску от door@server — стоит без движения", true], ["взял", true], ["отдал — нужен доступ к журналу игры", true],
    ]);
  });

  it("исходов закрытия четыре; «сделано» от сессии без факта — отказ, факт — подтверждение человека", async () => {
    const { s } = await shop();
    await apply(s);
    const [done, dropped, dup, alarm] = [await post(s, "Пёс не падает"), await post(s, "Выстрелы в стену"), await post(s, "Пёс стоит", { line: "видел дважды", machine: "run 41", links: ["PR #7"] }), await post(s, "Дверь моргнула")];
    await act(s, "coder@laptop", { do: "take", ticket: done });
    expect(await act(s, "coder@laptop", { do: "close", ticket: done, outcome: "done", line: "починил" })).toMatchObject({ ok: false, error: "no_fact" });
    expect((await ticket(s, done)).state).toBe("taken");
    expect(await act(s, null, { do: "close", ticket: done, outcome: "done" })).toMatchObject({ ok: true, result: { state: "closed" } });
    expect(await ticket(s, done)).toMatchObject({ state: "closed", outcome: "done", fact: "подтвердил человек ~yuri@example.com" });
    // «снято» и «ложная тревога» — со строкой, кто решил и почему
    expect(refused(await act(s, "coder@laptop", { do: "close", ticket: dropped, outcome: "dropped" }))).toBe("bad_input");
    expect(refused(await act(s, "coder@laptop", { do: "close", ticket: dropped, outcome: "dropped", line: "делать не будем: арену убирают" }))).toBe("ok");
    expect(refused(await act(s, "coder@laptop", { do: "close", ticket: alarm, outcome: "false", line: "сигнал не подтвердился" }))).toBe("ok");
    // дубль — слияние: строки, часть для машин и ссылки переезжают
    expect(refused(await act(s, "coder@laptop", { do: "close", ticket: dup, outcome: "dup", line: "дубль" }))).toBe("bad_input");
    const main = await post(s, "Пёс не встаёт", { machine: "run 40" });
    expect(await act(s, "coder@laptop", { do: "merge", ticket: dup, into: main, line: "та же причина", machine: "run 42", links: ["PR #8"] })).toMatchObject({ ok: true, result: { state: "closed" } });
    expect(await ticket(s, dup)).toMatchObject({ outcome: "dup", lines: [{ text: `слил с ${main} — та же причина`, sys: true }] });
    expect(await ticket(s, main)).toMatchObject({ state: "free", machine: "run 40\nrun 41\nrun 42", links: ["PR #7", "PR #8"], lines: [{ text: "видел дважды" }, { text: `слит ${dup} «Пёс стоит» — та же причина`, sys: true }] });
    const all = await boards(s);
    expect(all.find((b) => b.name === "problems")!.closed).toEqual({ done: 1, dropped: 1, dup: 1, false: 1 });
    // закрытый тикет правок не берёт
    expect(refused(await act(s, "coder@laptop", { do: "add", ticket: done, line: "ещё" }))).toBe("closed");
  });

  it("доска коротко: срочные впереди, потом старшие; часть для машин — только у тикета по номеру; перенос на доску человека", async () => {
    const { s } = await shop();
    await apply(s);
    const a = await post(s, "Первый", { machine: "сырьё" }), b = await post(s, "Второй");
    expect(refused(await act(s, "coder-2@laptop", { do: "urgent", ticket: b }))).toBe("ok");
    expect(refused(await act(s, "coder-2@laptop", { do: "add", ticket: a, machine: "ещё сырьё", links: ["site-2"] }))).toBe("ok");
    expect(await act(s, "coder@laptop", { do: "move", ticket: a, board: "human" })).toMatchObject({ ok: true, result: { board: "human" } });
    expect(refused(await act(s, "coder@laptop", { do: "move", ticket: a, board: "nowhere" }))).toBe("no_board");
    const all = await boards(s);
    expect(all.map((x) => [x.name, x.owner, x.tickets.map((t) => t.id)])).toEqual([["problems", "move-owner", [b]], ["human", "human", [a]]]);
    expect(all[0]!.tickets[0]).toMatchObject({ title: "Второй", state: "free", urgent: true });
    expect(JSON.stringify(all)).not.toContain("сырьё");
    expect(await ticket(s, a)).toMatchObject({ machine: "сырьё\nещё сырьё", links: ["site-2"], lines: [{ text: "перенёс: Проблемы → Ждёт вас", sys: true }] });
  });

  it("у проекта-фабрики инструменты мастерской отвечают отказом «проект — фабрика»", async () => {
    const { s } = await shop();
    await apply(s);
    const id = await post(s, "Первый");
    lead(s, "factory");
    const calls: [string, Record<string, unknown>][] = [["workshop.apply", { project: "site", repo: "team/roles" }], ["workshop.get", { project: "site" }], ["board.get", { project: "site" }], ["board.do", { do: "take", ticket: id }]];
    for (const [type, fields] of calls) expect(await s.ask(type, fields), type).toMatchObject({ ok: false, error: "factory", why: expect.stringContaining("проект site — фабрика") });
    // записи мастерской на месте: вернули мастерскую — тикет тот же
    lead(s, "workshop");
    expect((await ticket(s, id)).title).toBe("Первый");
  });

  it("определение с ролью, чья доска не названа, не принято: отказ с путём к месту, действует прежнее; доску с открытыми тикетами убрать нельзя", async () => {
    const { s, file } = await shop();
    expect(refused(await s.ask("workshop.get", { project: "site" }))).toBe("no_workshop");
    await apply(s);
    await post(s, "Первый");
    const put = (def: unknown, sha: string) => void ((file.text = JSON.stringify(def)), (file.sha = sha));
    put({ ...DEF, roles: { ...DEF.roles, judge: { ...ROLE, boards: ["problems", "review"] } } }, "c2");
    expect(await apply(s)).toMatchObject({ ok: false, error: "bad_workshop", why: "roles.judge.boards: доски review нет в boards" });
    put({ ...DEF, boards: { human: DEF.boards.human }, roles: { coder: { ...ROLE, boards: [] } }, numbers: {} }, "c3");
    expect(await apply(s)).toMatchObject({ ok: false, error: "bad_workshop", why: expect.stringContaining("boards.problems: на доске 1 открытых тикетов") });
    // имя работника роли (coder-2 при size 2) не занимает другая роль
    put({ ...DEF, roles: { ...DEF.roles, "coder-2": ROLE } }, "c5");
    expect(await apply(s)).toMatchObject({ ok: false, error: "bad_workshop", why: expect.stringContaining("имя работника coder-2 занято ролью coder") });
    put({ ...DEF, roles: { ...DEF.roles, coder: { ...ROLE, tags: ["fight"] } }, queue: [] }, "c4");
    expect(await apply(s)).toMatchObject({ ok: false, error: "bad_workshop", why: expect.stringContaining("queue") });
    expect((await s.ask("workshop.get", { project: "site" })).result).toMatchObject({ commit: "c1", def: { roles: { coder: { size: 2 } }, boards: { problems: { owner: "move-owner" } } } });
  });

  it("описания инструментов мастерской — не больше 4 000 знаков на все", () => {
    const tools = contract.tools().filter((d) => d.owner === "workshop");
    expect(tools.map((d) => d.name).sort()).toEqual(["board.do", "board.get", "workshop.apply", "workshop.get"]);
    expect(tools.reduce((n, d) => n + toolText(d).length, 0)).toBeLessThanOrEqual(4000);
  });
});
