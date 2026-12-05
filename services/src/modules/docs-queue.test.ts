// Эталоны замечания «очередь» службы «Документы» (дизайн «Карточка на слово человека», секция «Очередь — по силам человека»,
// слово пользователя 3 дек.). Версию кладёт машина так же, как в жизни: файл — в хранилище флота, запись — doc.store.
import { describe, expect, it } from "vitest";
import type { Note, Reply, SessionRow, Ticket } from "@sb/protocol";
import type { Outside } from "../env.ts";
import { appliedFleet } from "../../test/factory.ts";
import { fire, type Stand } from "../../test/stand.ts";
import { store } from "./files/contract.ts";

const CS = "design@laptop", YURI = "~yuri@example.com";
const POST = { at: "@laptop", cwd: "~/work/lead", key: "claude", model: "claude-opus-5-5", for: "1d" };
const session = (callsign: string): SessionRow => ({ callsign, state: "idle", spec: { name: callsign.split("@")[0]!, cwd: "~", project: "site" }, by: YURI, since: 1 });
async function fleet(on: unknown[] = []): Promise<Stand> {
  const { s } = await appliedFleet({ project: "site", posts: { lead: POST }, on, kinds: [{ name: "design", title: "Дизайны", one: "дизайн" }], places: [], tags: [] });
  s.state.sessions = [session(CS)];
  return s;
}
const PIC = `<svg viewBox="0 0 360 200"><rect width="10" height="10"/></svg>`;
/** Документ с секциями-частями: имя части — её id, заголовок — «Секция <id>». */
const page = (ids: string[]) => `<!doctype html><html><head><title>План</title><meta name="description" content="План"><meta name="doc-place" content=""><meta name="doc-kind" content="design"></head><body>\n${ids.map((id) => `<section data-block id="${id}" data-part="${id}"><h2>Секция ${id}</h2>${PIC}</section>`).join("\n")}\n</body></html>`;
type Stored = { rev: number; notes: Note[] };
const result = <T>(r: Reply): T => { expect(r).toMatchObject({ ok: true }); return r.result as T; };
async function put(s: Stand, doc: string, ids: string[]): Promise<Note[]> {
  const f = await store(s.env, s.fleet, `${doc}.html`, new TextEncoder().encode(page(ids)));
  return result<Stored>(await s.ask("doc.store", { callsign: CS, doc, hash: f.hash, size: f.size, why: "версия", words: "слова человека" }, "klaptop")).notes.filter((n) => n.sign === "очередь");
}
const ids = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);

describe("очередь на слово человека", () => {
  // чьё: слово пользователя 3 дек. — «даю да на все дизайны»; секция «Очередь — по силам человека»
  it("эталон 1 · неделя без «Да»: восемь ждущих секций — замечания нет; девятая — «очередь» с числами и именем новой секции", async () => {
    const s = await fleet();
    expect(await put(s, "a", ids("a", 8))).toEqual([]);
    const over = await put(s, "b", ["b1"]);
    expect(over).toHaveLength(1);
    expect(over[0]!.text).toContain("ждут 9 секций при пределе 8");
    expect(over[0]!.text).toContain("«Секция b1»");
  });

  it("эталон 2 · предел растёт с тем, что человек закрепил за неделю: девять «Да» — девять ждущих без замечания, десятая — «очередь»", async () => {
    const s = await fleet();
    await put(s, "a", ids("a", 9));
    result(await s.ask("doc.say", { project: "site", says: ids("a", 9).map((part) => ({ part, word: "yes" })) }, "kyura1"));
    expect(await put(s, "b", ids("b", 9))).toEqual([]);
    expect((await put(s, "c", ["c1"]))[0]!.text).toContain("ждут 10 секций при пределе 9");
  });

  it("эталон 3 · версия без новой ждущей секции замечания не получает, хотя очередь выше предела", async () => {
    const s = await fleet();
    expect(await put(s, "a", ids("a", 9))).toHaveLength(1);
    expect(await put(s, "a", ids("a", 9))).toEqual([]);
  });
});

// Срок очереди: раз в сутки служба считает ждущие секции сама, без записи автора (дизайн «Принятое — в код», работа 7, итерация 2;
// замер 4 дек.: два проекта стояли выше предела вторые сутки, авторы не писали — сигнала не было). Часы — часы теста: срок называет тест.
const HOUR = 3_600_000;
const FIXED = { name: "fixed", title: "Свести к закреплённому", to: "lead" };
const outside = (s: Stand): Outside => ({ platform: s.platform, fetch: s.deps.fetch!, log: { info() {}, warn() {}, error() {}, with() { return this; } } as never });
const tick = (s: Stand, at: number) => fire(s.env, s.fleet, outside(s), at);
/** Тикеты проекта целиком, с заметками. */
async function tickets(s: Stand): Promise<Ticket[]> {
  const all = result<{ tickets: Ticket[] }>(await s.ask("ticket.list", { project: "site" })).tickets;
  return Promise.all(all.map(async (t) => result<{ tickets: Ticket[] }>(await s.ask("ticket.list", { ticket: t.id })).tickets[0]!));
}

describe("срок очереди на слово человека", () => {
  // чьё: тикет pmx6r0757-327 (дизайн «Принятое — в код», закреплено: «Очередь — по силам человека»)
  it("эталон 4 · девять секций ждут дольше суток: тикет посту правила fixed со списком секций и пределом; через сутки — заметка, а не второй тикет", async () => {
    const s = await fleet([FIXED]);
    const t0 = Date.now();
    await put(s, "a", ids("a", 9));
    expect(await tickets(s)).toEqual([]);
    await tick(s, t0 + 25 * HOUR);
    const first = await tickets(s);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ to: "lead", by: ".docs" });
    expect(first[0]!.text).toContain("ждут 9 секций при пределе 8");
    expect(first[0]!.text).toContain("Секция a9 (документ page/a, часть a9, ждёт 2");
    await tick(s, t0 + 50 * HOUR);
    const second = await tickets(s);
    expect(second).toHaveLength(1);
    expect(second[0]!.notes!.filter((n) => n.text.includes("ждут 9 секций при пределе 8"))).toHaveLength(1);
  });

  it("эталон 5 · восемь ждущих секций — не выше предела: срок прошёл, тикета нет", async () => {
    const s = await fleet([FIXED]);
    const t0 = Date.now();
    await put(s, "a", ids("a", 8));
    expect(await tick(s, t0 + 25 * HOUR)).toBeGreaterThan(0);
    expect(await tickets(s)).toEqual([]);
  });

  it("эталон 6 · правила fixed у проекта нет: тикет сессии, которая последней предложила ждущую секцию; через сутки — заметка", async () => {
    const s = await fleet();
    const t0 = Date.now();
    await put(s, "a", ids("a", 9));
    await tick(s, t0 + 25 * HOUR);
    await tick(s, t0 + 50 * HOUR);
    const all = await tickets(s);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ to: CS, by: ".docs" });
    expect(all[0]!.notes!.filter((n) => n.text.includes("ждут 9 секций"))).toHaveLength(1);
  });
});
