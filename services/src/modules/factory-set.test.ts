// Эталоны «Фабрики»: правка тикета до выдачи — ожидания («после»), предмет и исполнитель одним вызовом. Источник свойств — дизайн
// «Линии фабрики», принятый советом (PR #250, находки круга 1: Astra 1, Neon 3): разбор ставит куску зависимость, пока тот не выдан.
import { describe, expect, it } from "vitest";
import type { Ticket } from "@sb/protocol";
import { appliedFleet } from "../../test/factory.ts";
import type { Stand } from "../../test/stand.ts";
import { drop } from "./clock/clock.ts";

const PLACES = [{ path: "code", title: "Код" }, { path: "code/host", title: "Host" }, { path: "code/web", title: "Страница" }];
const POST = (extra: Record<string, unknown> = {}) => ({ at: "@laptop", cwd: "~/work/post", key: "claude", model: "claude-opus-5-5", for: "1d", ...extra });
/** Пост cto — одна сессия; coders — две сессии «по предмету» с корнем линий code, работу им раздаёт пост triage. */
const DEF = { project: "site", places: PLACES, posts: { cto: POST(), triage: POST(), coders: POST({ size: 2, context: "thread", lineRoot: "code", givers: ["triage"] }) }, on: [] };
const CTO = "cto@laptop", TRIAGE = "triage@laptop", A = "coders@laptop";
const as = (s: Stand, callsign: string, type: string, fields: Record<string, unknown>) => s.ask(type, fields, "klaptop", callsign);
const make = async (s: Stand, to: string | undefined, title: string, extra: Record<string, unknown> = {}) => ((await s.ask("ticket.new", { project: "site", ...(to ? { to } : {}), title, ...extra })).result as { id: string }).id;
const set = (s: Stand, ticket: string, fields: Record<string, unknown>) => s.ask("ticket.set", { ticket, ...fields });
const done = async (s: Stand, callsign: string, ticket: string) => expect(await as(s, callsign, "ticket.set", { ticket, verdict: "done" })).toMatchObject({ ok: true });
const one = async (s: Stand, id: string) => ((await s.ask("ticket.list", { ticket: id })).result as { tickets: Ticket[] }).tickets[0]!;
/** Кто ведёт тикет: позывной сессии или состояние, если он не в работе. */
const at = async (s: Stand, id: string) => {
  const t = await one(s, id);
  return t.state === "work" ? t.session : t.state;
};
const gives = (s: Stand, id: string) => s.seen.delivered.filter((f) => f.type === "work.give" && f.ticket === id).length;
const pause = (s: Stand, on: boolean) => s.ask("factory.pause", { project: "site", on });
async function finish(s: Stand) {
  for (const t of ((await s.ask("ticket.list", { project: "site" })).result as { tickets: Ticket[] }).tickets) if (t.state !== "done") await s.ask("ticket.set", { ticket: t.id, drop: true });
  await drop(s.env, s.fleet, { prefix: "factory/site/" });
}

describe("фабрика: правка тикета до выдачи", () => {
  // эталон 67 — чьё: решение совета (after у тикета в очереди; названный список заменяет прежний)
  it("67 · after тикету в очереди: он спит и не выдаётся; новый список заменяет прежний; итог названного — тикет в очереди и выдан", async () => {
    const { s } = await appliedFleet(DEF);
    const t1 = await make(s, "cto", "Первый");
    const t2 = await make(s, "cto", "Второй");
    const t3 = await make(s, "cto", "Третий");
    expect([await at(s, t1), await at(s, t2)]).toEqual([CTO, "ready"]);
    expect(await set(s, t2, { after: [t1] })).toMatchObject({ ok: true, result: { state: "wait" } });
    expect(await one(s, t2)).toMatchObject({ state: "wait", after: [t1], to: "cto" });
    // замена: тикет ждёт третий, а не первый
    expect(await set(s, t2, { after: [t3] })).toMatchObject({ ok: true, result: { state: "wait" } });
    expect((await one(s, t2)).after).toEqual([t3]);
    await done(s, CTO, t1);
    // первый сдан — второй его уже не ждёт и спит дальше; сессия берёт третий
    expect([await at(s, t2), await at(s, t3)]).toEqual(["wait", CTO]);
    expect(gives(s, t2)).toBe(0);
    await done(s, CTO, t3);
    expect(await at(s, t2)).toBe(CTO);
    await finish(s);
  });

  // эталон 68 — чьё: решение совета (after: [] снимает ожидания; срок пробуждения остаётся)
  it("68 · after: [] снимает ожидания: со сроком тикет спит до срока, срок тот же; без срока — сразу в очереди", async () => {
    const { s } = await appliedFleet(DEF);
    const t1 = await make(s, "cto", "Первый");
    const timed = await make(s, "cto", "Со сроком", { after: [t1], in: "1h" });
    const plain = await make(s, "cto", "Без срока", { after: [t1] });
    const start = (await one(s, timed)).start;
    expect(start).toBeGreaterThan(0);
    expect(await set(s, timed, { after: [] })).toMatchObject({ ok: true, result: { state: "wait" } });
    const now = await one(s, timed);
    expect(now).toMatchObject({ state: "wait", start });
    expect(now.after).toBeUndefined();
    // без срока и ожиданий спать нечему: тикет в очереди за первым
    expect(await set(s, plain, { after: [] })).toMatchObject({ ok: true, result: { state: "ready" } });
    expect((await one(s, plain)).after).toBeUndefined();
    await done(s, CTO, t1);
    expect([await at(s, plain), await at(s, timed)]).toEqual([CTO, "wait"]);
    await finish(s);
  });

  // эталон 69 — чьё: решение совета (отложенный «сдал» не трогают; круг; право — то же, что у назначения исполнителя)
  it("69 · отказы: тикет с отложенным «сдал» — bad_state; круг ожидания — bad_input; сессия не раздающего — not_giver; предмет тикета в работе — bad_state; after рядом с вердиктом — bad_input", async () => {
    const review = { name: "review", when: "done", posts: ["cto"], to: "triage", title: "Сверка сданного", text: "Сверь" };
    const { s } = await appliedFleet({ ...DEF, on: [review] });
    const t1 = await make(s, "cto", "Срез");
    const other = await make(s, "cto", "Посторонний");
    // автор сдал, проверяющий читает: тикет спит с отложенным «сдал»
    expect(await as(s, CTO, "ticket.set", { ticket: t1, verdict: "done" })).toMatchObject({ ok: true, result: { state: "wait" } });
    const waits = (await one(s, t1)).after;
    for (const fields of [{ after: [other] }, { after: [] }, { in: "1h" }]) expect(await set(s, t1, fields)).toMatchObject({ ok: false, error: "bad_state" });
    expect(await one(s, t1)).toMatchObject({ state: "wait", after: waits });

    // круг: b ждёт c, c не может ждать b
    const b = await make(s, "coders", "b", { key: "code/host/b", in: "1h" });
    const c = await make(s, "coders", "c", { key: "code/host/c", after: [b] });
    expect(await set(s, b, { after: [c] })).toMatchObject({ ok: false, error: "bad_input" });
    expect((await one(s, b)).after).toBeUndefined();

    // право: посту coders работу раздаёт triage — сессия cto ожидания его тикету не ставит, сессия triage и человек ставят
    expect(await as(s, CTO, "ticket.set", { ticket: c, after: [] })).toMatchObject({ ok: false, error: "not_giver" });
    expect(await as(s, CTO, "ticket.set", { ticket: c, key: "code/web/c" })).toMatchObject({ ok: false, error: "not_giver" });
    expect(await as(s, TRIAGE, "ticket.set", { ticket: c, key: "code/web/c" })).toMatchObject({ ok: true, result: { state: "wait" } });
    expect((await one(s, c)).acts).toContain("assign");

    // предмет тикета в работе не меняют; ожидания с вердиктом не сочетаются
    expect(await at(s, other)).toBe(CTO);
    expect(await as(s, CTO, "ticket.set", { ticket: other, key: "x" })).toMatchObject({ ok: false, error: "bad_state" });
    expect(await as(s, CTO, "ticket.set", { ticket: other, verdict: "done", after: [b] })).toMatchObject({ ok: false, error: "bad_input" });
    await finish(s);
  });

  // эталон 70 — чьё: решение совета (to у спящего оставляет его спящим с его ожиданиями)
  it("70 · to спящему тикету: спит дальше, ожидания и срок целы; проснувшись, идёт новому исполнителю", async () => {
    const { s } = await appliedFleet(DEF);
    const t1 = await make(s, "cto", "Первый");
    const t2 = await make(s, "cto", "Ждёт", { after: [t1], in: "1h" });
    const start = (await one(s, t2)).start;
    expect(await set(s, t2, { to: "triage" })).toMatchObject({ ok: true, result: { state: "wait" } });
    expect(await one(s, t2)).toMatchObject({ state: "wait", to: "triage", after: [t1], start });
    expect(gives(s, t2)).toBe(0);
    await done(s, CTO, t1);
    expect(await at(s, t2)).toBe(TRIAGE);
    await finish(s);
  });

  // эталон 71 — чьё: решение совета (исполнитель, предмет, зависимость и срочность — одним вызовом)
  it("71 · to, key, after и first одним вызовом: тикет из бэклога встаёт спящим у поста и не выдаётся свободной сессии; ключ мимо линии — отказ, тикет прежний", async () => {
    const { s } = await appliedFleet(DEF);
    const base = await make(s, "cto", "Основа");
    const piece = await make(s, undefined, "Кусок");
    expect(await set(s, piece, { to: "coders", key: "docs/readme", after: [base], first: true })).toMatchObject({ ok: false, error: "bad_input" });
    expect(await one(s, piece)).toMatchObject({ state: "ready" });
    expect((await one(s, piece)).to).toBeUndefined();
    // обе сессии coders свободны, но тикет приходит к посту уже спящим: выдачи нет
    expect(await set(s, piece, { to: "coders", key: "code/host/holders", after: [base], first: true, note: "после основы" })).toMatchObject({ ok: true, result: { state: "wait" } });
    expect(await one(s, piece)).toMatchObject({ state: "wait", to: "coders", key: "code/host/holders", after: [base], first: true });
    expect(gives(s, piece)).toBe(0);
    await done(s, CTO, base);
    expect(await at(s, piece)).toBe(A);
    expect(gives(s, piece)).toBe(1);
    await finish(s);
  });

  // эталон 72 — чьё: решение совета (эталон Astra: правка key не обходит проверку занятой дорожки)
  it("72 · key тикету в очереди: новая дорожка занята — тикет ждёт её, хотя вторая сессия свободна; дорожка свободна — выдан", async () => {
    const { s } = await appliedFleet(DEF);
    const t1 = await make(s, "coders", "holders", { key: "code/host/holders" });
    expect(await at(s, t1)).toBe(A);
    await pause(s, true);
    const t2 = await make(s, "coders", "proxy", { key: "code/host/proxy" });
    expect(await set(s, t2, { key: "code/host/holders" })).toMatchObject({ ok: true, result: { state: "ready" } });
    await pause(s, false);
    expect(await one(s, t2)).toMatchObject({ state: "ready", key: "code/host/holders" });
    await done(s, A, t1);
    expect((await one(s, t2)).state).toBe("work");
    await finish(s);
  });
});
