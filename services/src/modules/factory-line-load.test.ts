// Эталоны «Фабрики»: чтение по линиям — список тикетов линии со всеми её дорожками, счёт очереди поста по линиям и главный блокер
// проекта. Источник свойств — дизайн «Линии фабрики», принятый советом (PR #250, находки круга 1: Fable 3, Neon 2 и 4).
import { describe, expect, it } from "vitest";
import type { FactoryState, Ticket } from "@sb/protocol";
import { appliedFleet } from "../../test/factory.ts";
import type { Stand } from "../../test/stand.ts";
import { drop } from "./clock/clock.ts";

const PLACES = [{ path: "code", title: "Код" }, { path: "code/host", title: "Host" }, { path: "code/host2", title: "Host 2" }, { path: "code/web", title: "Страница" }];
const POST = (extra: Record<string, unknown> = {}) => ({ at: "@laptop", cwd: "~/work/post", key: "claude", model: "claude-opus-5-5", for: "1d", ...extra });
/** Пост coders — две сессии «по предмету» с корнем линий code; triage — разбор находок с тем же корнем; cto — пост без корня. Правило
 *  finding зовут по имени: его тикет с ключом-линией — разбор находок этой линии. */
const DEF = {
  project: "site", places: PLACES,
  posts: { coders: POST({ size: 2, context: "thread", lineRoot: "code" }), triage: POST({ lineRoot: "code" }), cto: POST() },
  on: [{ name: "finding", to: "triage", title: "Находка" }],
};
const A = "coders@laptop", B = "coders-2@laptop";
const make = async (s: Stand, to: string, key: string | undefined, extra: Record<string, unknown> = {}) => ((await s.ask("ticket.new", { project: "site", to, title: key ?? to, ...(key ? { key } : {}), ...extra })).result as { id: string }).id;
const done = async (s: Stand, callsign: string, ticket: string) => expect(await s.ask("ticket.set", { ticket, verdict: "done" }, "klaptop", callsign)).toMatchObject({ ok: true });
const list = async (s: Stand, fields: Record<string, unknown>) => ((await s.ask("ticket.list", { project: "site", ...fields })).result as { tickets: Ticket[] }).tickets.map((t) => t.id).sort();
const state = async (s: Stand) => ((await s.ask("factory.get", { project: "site" })).result as { factory: FactoryState }).factory;
async function finish(s: Stand) {
  for (const t of ((await s.ask("ticket.list", { project: "site" })).result as { tickets: Ticket[] }).tickets) if (t.state !== "done") await s.ask("ticket.set", { ticket: t.id, drop: true });
  await drop(s.env, s.fleet, { prefix: "factory/site/" });
}

describe("фабрика: чтение по линиям", () => {
  // эталон 73 — чьё: решение совета (ticket_list {key} — место и всё ниже)
  it("73 · список по ключу линии: тикеты обеих её дорожек и самой линии; соседняя линия с общим началом имени не попадает; с state — сданные линии", async () => {
    const { s } = await appliedFleet(DEF);
    const holders = await make(s, "coders", "code/host/holders");
    const proxy = await make(s, "coders", "code/host/proxy");
    const line = await make(s, "coders", "code/host");
    const near = await make(s, "coders", "code/host2/x");
    expect(await list(s, { key: "code/host" })).toEqual([holders, proxy, line].sort());
    expect(await list(s, { key: "code/host/holders" })).toEqual([holders]);
    expect(await list(s, { key: "code/host2" })).toEqual([near]);
    await done(s, A, holders);
    expect(await list(s, { key: "code/host", state: "done" })).toEqual([holders]);
    await finish(s);
  });

  // эталон 74 — чьё: решение совета (счёт по линиям — из живых тикетов; у поста без корня линий его нет)
  it("74 · счёт по линиям сходится с тикетами и меняется после сдачи: кто ведёт, в очереди, спит, открыт ли разбор; у поста без корня счёта нет", async () => {
    const { s } = await appliedFleet(DEF);
    const t1 = await make(s, "coders", "code/host/holders");
    const t2 = await make(s, "coders", "code/host/proxy");
    await make(s, "coders", "code/host/holders");
    await make(s, "coders", "code/web/shots", { after: [t1] });
    expect((await s.ask("ticket.new", { project: "site", on: "finding", key: "code/web", text: "кнопка съехала" })).ok).toBe(true);
    const before = await state(s);
    expect(before.load.coders!.lines).toEqual({
      "code/host": { work: [A, B], ready: 1, wait: 0, triage: false },
      "code/host2": { work: [], ready: 0, wait: 0, triage: false },
      "code/web": { work: [], ready: 0, wait: 1, triage: true },
    });
    // тикет разбора — в работе у поста triage на своей линии
    expect(before.load.triage!.lines!["code/web"]).toEqual({ work: ["triage@laptop"], ready: 0, wait: 0, triage: true });
    expect(before.load.cto!.lines).toBeUndefined();
    // сдан тикет дорожки proxy: линию host ведёт одна сессия, вторая дорожка holders всё ещё ждёт первую
    await done(s, B, t2);
    expect((await state(s)).load.coders!.lines!["code/host"]).toEqual({ work: [A], ready: 1, wait: 0, triage: false });
    // сдан первый holders: второй выдан, спящий тикет линии web проснулся и выдан
    await done(s, A, t1);
    const after = (await state(s)).load.coders!.lines!;
    expect(after["code/host"]).toMatchObject({ ready: 0, wait: 0 });
    expect(after["code/host"]!.work).toHaveLength(1);
    expect(after["code/web"]).toMatchObject({ ready: 0, wait: 0, triage: true });
    expect(after["code/web"]!.work).toHaveLength(1);
    await finish(s);
  });

  // эталон 75 — чьё: решение совета (главный блокер — тикет, которого ждёт больше всего спящих)
  it("75 · главный блокер: тикет с наибольшим числом ждущих; сдан — блокером становится следующий; никто не ждёт — поля нет", async () => {
    const { s } = await appliedFleet(DEF);
    expect((await state(s)).blocker).toBeUndefined();
    const big = await make(s, "cto", undefined);
    const small = await make(s, "cto", undefined);
    for (const after of [[big], [big], [big, small], [small]]) await make(s, "cto", undefined, { after });
    expect((await state(s)).blocker).toEqual({ id: big, title: "cto", waiting: 3 });
    await done(s, "cto@laptop", big);
    expect((await state(s)).blocker).toEqual({ id: small, title: "cto", waiting: 2 });
    await done(s, "cto@laptop", small);
    expect((await state(s)).blocker).toBeUndefined();
    await finish(s);
  });

  // чьё: находка совета о выкладке на прод 11 дек. — у базы предел связанных параметров на запрос — сто: список постов шёл параметром на пост
  it("сто один пост с корнем линий: состояние фабрики отвечает, счёт по линиям у каждого поста есть", async () => {
    const posts = Object.fromEntries(Array.from({ length: 101 }, (_, n) => [`p${n}`, POST({ lineRoot: "code" })]));
    const { s } = await appliedFleet({ project: "site", places: PLACES, posts, on: [] });
    const load = (await state(s)).load;
    expect(Object.keys(load).filter((name) => load[name]!.lines).length).toBe(101);
    await finish(s);
  });
});
