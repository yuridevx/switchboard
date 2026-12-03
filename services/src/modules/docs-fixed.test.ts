// Эталоны дизайна «Проверки вместо просьб» (слово пользователя 3 дек.: «даю да на все дизайны»), служба «Документы»:
// расхождение закреплённой секции с жизнью сообщают к самой секции — исходом её проверки; файл прежней версии документа
// берётся по номеру. Версию кладёт машина так же, как в жизни: файл — в хранилище флота, запись — doc.store.
import { describe, expect, it } from "vitest";
import type { DocsFixed, Entity, Part, Reply, SessionRow, Ticket } from "@sb/protocol";
import { appliedFleet } from "../../test/factory.ts";
import type { Stand } from "../../test/stand.ts";
import { store } from "./files/contract.ts";

const CS = "design@laptop", OTHER = "coder@laptop", YURI = "~yuri@example.com";
const POST = { at: "@laptop", cwd: "~/work/lead", key: "claude", model: "claude-opus-5-5", for: "1d" };
const RULE = { name: "fixed", title: "Свести к закреплённому", to: "lead" };
const KINDS = [{ name: "design", title: "Дизайны", one: "дизайн" }];
const session = (callsign: string): SessionRow => ({ callsign, state: "idle", spec: { name: callsign.split("@")[0]!, cwd: "~", project: "site" }, by: YURI, since: 1 });

async function fleet(): Promise<Stand> {
  const { s } = await appliedFleet({ project: "site", posts: { lead: POST }, on: [RULE], kinds: KINDS, places: [], tags: [] });
  s.state.sessions = [session(CS), session(OTHER)];
  return s;
}
const result = <T>(r: Reply): T => {
  expect(r).toMatchObject({ ok: true });
  return r.result as T;
};
const PIC = `<svg viewBox="0 0 360 200"><rect width="10" height="10"/></svg>`;
/** Страница документа корня проекта с одной секцией-частью p1; line — строка под её заголовком. */
const page = (line: string, attrs = "") =>
  `<!doctype html><html><head><title>План</title><meta name="description" content="Как идёт бой"><meta name="doc-place" content=""><meta name="doc-kind" content="design"></head><body>\n<section data-block id="p1" data-part="p1"${attrs}><h2>Проверки запускает run-all</h2>${PIC}<p>${line}</p></section>\n</body></html>`;
async function put(s: Stand, html: string, why = "версия"): Promise<number> {
  const f = await store(s.env, s.fleet, "plan.html", new TextEncoder().encode(html));
  return result<{ rev: number }>(await s.ask("doc.store", { callsign: CS, doc: "plan", hash: f.hash, size: f.size, why, words: "проверки запускает один скрипт" }, "klaptop")).rev;
}
/** Документ plan с частью p1, закреплённой словом Юры. */
async function fixedPlan(s: Stand, attrs = "") {
  await put(s, page("Все проверки разом запускает checks/run-all.sh.", attrs));
  result(await s.ask("doc.say", { project: "site", says: [{ part: "p1", word: "yes" }] }, "kyura1"));
}
const check = (s: Stand, fields: Record<string, unknown>, as = OTHER) => s.ask("doc.check", { part: "p1", ...fields }, "klaptop", as);
const tickets = async (s: Stand) => result<{ tickets: Ticket[] }>(await s.ask("ticket.list", { project: "site" })).tickets;
const ticketText = async (s: Stand) => {
  const all = await tickets(s);
  const full = await Promise.all(all.map(async (t) => result<{ tickets: Ticket[] }>(await s.ask("ticket.list", { ticket: t.id })).tickets[0]!));
  return JSON.stringify(full);
};
const brief = async (s: Stand) => result<{ prompt: DocsFixed[] }>(await s.ask("doc.session", { project: "site" })).prompt;
const NOTE = "в папке checks нет run-all.sh: проверки запускает node checks/held.mjs";

describe("расхождение с закреплённым — к самой секции", () => {
  // чьё: слово пользователя 3 дек. (секция «Расхождение с закреплённым — к самой секции»: ведущему сразу приходит работа)
  it("сессия сообщила bad с заметкой: часть нарушена, посту правила fixed — событие с заметкой, что и где", async () => {
    const s = await fleet();
    await fixedPlan(s, ` data-held="code"`);
    const before = await ticketText(s);
    expect(before).not.toContain("held.mjs");
    result(await check(s, { state: "bad", note: NOTE }));
    const part = result<{ parts: Part[] }>(await s.ask("doc.book", { project: "site" })).parts.find((p) => p.id === "p1");
    expect(part).toMatchObject({ state: "bad", note: NOTE });
    const after = await ticketText(s);
    expect(after).toContain(`нарушено: ${NOTE}`);
    expect(after).toContain("часть p1");
  });

  // чьё: слово пользователя (устав: «лишние и избыточные коммуникации не пропускаются») — суточная проверка и вторая сессия
  // сообщают то же самое: события не множатся
  it("тот же исход bad с той же заметкой события не повторяет; новая заметка — новое событие; ok — без события", async () => {
    const s = await fleet();
    await fixedPlan(s, ` data-held="code"`);
    result(await check(s, { state: "bad", note: NOTE }));
    const once = await ticketText(s);
    result(await check(s, { state: "bad", note: NOTE }, CS));
    expect(await ticketText(s)).toBe(once);
    result(await check(s, { state: "bad", note: "run-all.sh снова нет, теперь и в ветке" }));
    const twice = await ticketText(s);
    expect(twice).toContain("теперь и в ветке");
    result(await check(s, { state: "ok" }));
    expect((await ticketText(s)).split("нарушено").length).toBe(twice.split("нарушено").length);
  });

  // чьё: слово пользователя 3 дек. («секция помечена — видят все»): до сессий исход доходит вместе с закреплённым
  it("закреплённое для сессии несёт исход проверки: state и note — у нарушенной секции; после ok их нет", async () => {
    const s = await fleet();
    await fixedPlan(s, ` data-held="code"`);
    expect((await brief(s))[0]!.state).toBeUndefined();
    result(await check(s, { state: "bad", note: NOTE }));
    expect((await brief(s))[0]).toMatchObject({ part: "p1", state: "bad", note: NOTE });
    result(await check(s, { state: "ok" }));
    const ok = (await brief(s))[0]!;
    expect(ok.state).toBeUndefined();
    expect(ok.note).toBeUndefined();
  });
});

describe("файл прежней версии документа", () => {
  // чьё: слово пользователя 3 дек. (секция «Проверка стоит там, где текст кладут»: меру подбираем на парах «до → после»)
  it("doc.get с номером прежней версии отдаёт хэш её файла, а не последней; без номера — последней", async () => {
    const s = await fleet();
    const hashOf = async (html: string) => (await store(s.env, s.fleet, "plan.html", new TextEncoder().encode(html))).hash;
    const V1 = page("Первая версия строки."), V2 = page("Вторая версия строки."), V3 = page("Третья версия строки.");
    await put(s, V1);
    await put(s, V2);
    expect(await put(s, V3)).toBe(3);
    const get = async (rev?: number) => result<{ doc: Entity; md: string }>(await s.ask("doc.get", { project: "site", doc: "plan", ...(rev ? { rev } : {}) }));
    const old = await get(2);
    expect(old.doc).toMatchObject({ rev: 2, hash: await hashOf(V2) });
    expect((await get()).doc).toMatchObject({ rev: 3, hash: await hashOf(V3) });
    expect((await get(3)).doc.hash).toBe(await hashOf(V3));
  });
});
