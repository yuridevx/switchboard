// Эталоны «Фабрики»: проверяющие — правило входа с событием работы автора. Тикет проверки получает пост правила, его «сдал» несёт
// замечания автору; «сдал» автора ждёт проверяющих: чисто — тикет закрыт без хода автора, замечания — возврат той же сессии,
// второй возврат — «стоп», проверка встала — тикет автора встаёт следом; автору без тикета замечания приходят тикетом; теневая
// проверка автора не держит.
import { describe, expect, it } from "vitest";
import type { SessionRow, Ticket } from "@sb/protocol";
import type { Outside } from "../env.ts";
import { appliedFleet } from "../../test/factory.ts";
import type { Stand } from "../../test/stand.ts";
import { fire } from "../../test/stand.ts";
import { worked } from "./factory/contract.ts";

const POST = (extra: Record<string, unknown> = {}) => ({ at: "@laptop", cwd: "~/work/post", key: "claude", model: "claude-opus-5-5", for: "1d", ...extra });
const CARD = { name: "card", when: "doc", kinds: ["design"], to: "check", title: "Сверка страницы", text: "Смысл секции несёт рисунок?" };
/** Определение проекта «site»: автор — пост design, проверяющий — пост check со сроком тикета 20 минут. */
const DEF = (on: unknown[] = [CARD]) => ({
  project: "site",
  posts: { design: POST(), check: POST({ cwd: "~/work/check", for: "20m" }), shade: POST({ cwd: "~/work/shade", for: "20m" }) },
  on,
  kinds: [{ name: "design", title: "Дизайны" }, { name: "rules", title: "Правила" }],
});
const AUTHOR = "design@laptop", CHECKER = "check@laptop", FREE = "talk@laptop";

const CH = { CH_URL: "https://ch.test:8443/" };
const applied = (def: unknown = DEF()) => appliedFleet(def, CH);
/** Виды строк истории «ticket», которые записали службы. */
const moves = (s: Stand): string[] =>
  s.seen.net
    .filter((n) => n.url.startsWith(CH.CH_URL) && String(n.init?.body ?? "").includes('"msg":"ticket"'))
    .map((n) => (JSON.parse(String(n.init!.body)) as { kind: string }).kind);
const REVIEW = { name: "review", when: "done", posts: ["design"], to: "check", title: "Сверка сданного", text: "Сверь сданное с дизайном" };
const reviews = async (s: Stand) => (await all(s)).filter((t) => t.on === "review");
const outside = (s: Stand): Outside => ({ platform: s.platform, fetch: s.deps.fetch!, log: { info() {}, warn() {}, error() {}, with() { return this; } } as never });
const as = (s: Stand, callsign: string, type: string, fields: Record<string, unknown>) => s.ask(type, fields, "klaptop", callsign);
const one = async (s: Stand, id: string) => ((await s.ask("ticket.list", { ticket: id })).result as { tickets: Ticket[] }).tickets[0]!;
const all = async (s: Stand) => ((await s.ask("ticket.list", { project: "site" })).result as { tickets: Ticket[] }).tickets;
const make = async (s: Stand, to: string, title: string) => ((await s.ask("ticket.new", { project: "site", to, title })).result as { id: string }).id;
/** Автор положил версию документа вида design: событие работы, как его даёт служба документов. */
const put = (s: Stand, author: string, doc = "plan", rev = 1, kind = "design") =>
  worked(s.env, outside(s), s.fleet, { project: "site", when: "doc", author, key: doc, kind, text: `Документ ${doc}, версия ${rev}`, trace: "t-test" });
const gives = (s: Stand, id: string) => s.seen.delivered.filter((f) => f.type === "work.give" && f.ticket === id);
const session = (callsign: string): SessionRow => ({ callsign, state: "idle", spec: { name: callsign.split("@")[0]!, cwd: "~", project: "site" }, by: "~yuri@example.com", since: 1 });
const PROBLEM = { at: "секция «Масштаб»", text: "пороги закона есть только в тексте — добавь узлы на рисунок: владелец смотрит рисунок" };

describe("фабрика: проверяющие", () => {
  // эталон 54 — чьё: слово пользователя 3 дек. («тикет не должен закрываться, пока проверяющие сессии не отработают»)
  it("54 · чисто: запись автора даёт тикет проверяющему с родителем; «сдал» автора — сон; проверка сдана без замечаний — тикет автора закрыт, новой выдачи автору нет", async () => {
    const { s } = await applied();
    const work = await make(s, "design", "Дизайн плана");
    const [check] = await put(s, AUTHOR);
    expect(await one(s, check!)).toMatchObject({ on: "card", to: "check", key: "plan", by: AUTHOR, parent: work, state: "work", session: CHECKER });
    expect((await one(s, check!)).text).toContain("Смысл секции несёт рисунок?");
    expect(await as(s, AUTHOR, "ticket.set", { ticket: work, verdict: "done", note: "дизайн положен" })).toMatchObject({ ok: true, result: { state: "wait" } });
    expect(await one(s, work)).toMatchObject({ state: "wait", after: [check] });
    const given = gives(s, work).length;
    expect(await as(s, CHECKER, "ticket.set", { ticket: check, verdict: "done" })).toMatchObject({ ok: true, result: { state: "done" } });
    const closed = await one(s, work);
    expect(closed).toMatchObject({ state: "done", returns: 0 });
    expect(closed.notes!.filter((n) => n.verdict === "done").map((n) => n.by)).toEqual([AUTHOR]);
    expect(gives(s, work)).toHaveLength(given);
  });

  // эталон 55 — чьё: слово пользователя 3 дек. («она проверяет и возвращает проблемы автору»)
  it("55 · замечания: проверка сдана с problems — тикет автора снова у той же сессии, returns 1, заметка несёт замечание; замечания до «сдал» — заметка и отказ unread; problems у обычного тикета — bad_input", async () => {
    const { s } = await applied();
    const work = await make(s, "design", "Дизайн плана");
    const [check] = await put(s, AUTHOR);
    await as(s, AUTHOR, "ticket.set", { ticket: work, verdict: "done", note: "дизайн положен" });
    expect(await as(s, CHECKER, "ticket.set", { ticket: check, verdict: "done", problems: [PROBLEM] })).toMatchObject({ ok: true });
    const back = await one(s, work);
    expect(back).toMatchObject({ state: "work", session: AUTHOR, returns: 1 });
    expect(back.notes!.some((n) => n.by === ".factory" && n.text.includes("секция «Масштаб»: пороги закона"))).toBe(true);
    expect(String(gives(s, work).at(-1)!.text)).toContain("Замечания проверки «card» (1)");
    // автор не согласен: сдаёт снова без новой версии — проверок без итога нет, тикет закрыт
    expect(await as(s, AUTHOR, "ticket.set", { ticket: work, verdict: "done", note: "пороги — в пояснении узла, оставляю" })).toMatchObject({ ok: true, result: { state: "done" } });

    // замечания пришли, пока автор ещё работает: это заметка, возврата нет; «сдал» один раз отказывает с её текстом
    const early = await make(s, "design", "Второй дизайн");
    const [check2] = await put(s, AUTHOR, "dodge");
    await as(s, CHECKER, "ticket.set", { ticket: check2, verdict: "done", problems: [PROBLEM] });
    expect(await one(s, early)).toMatchObject({ state: "work", returns: 0 });
    const refused = await as(s, AUTHOR, "ticket.set", { ticket: early, verdict: "done" });
    expect(refused).toMatchObject({ ok: false, error: "unread" });
    expect(refused.why).toContain("секция «Масштаб»");
    expect(await as(s, AUTHOR, "ticket.set", { ticket: early, verdict: "done", problems: [PROBLEM] })).toMatchObject({ ok: false, error: "bad_input" });
  });

  // эталон 56 — чьё: код (второй возврат — «стоп»)
  it("56 · второй возврат: новая версия после замечаний — проверка заново; снова замечания — тикет автора «стоп» с причиной «второй возврат»", async () => {
    const { s } = await applied();
    const work = await make(s, "design", "Дизайн плана");
    const [first] = await put(s, AUTHOR);
    await as(s, AUTHOR, "ticket.set", { ticket: work, verdict: "done" });
    await as(s, CHECKER, "ticket.set", { ticket: first, verdict: "done", problems: [PROBLEM] });
    const [second] = await put(s, AUTHOR, "plan", 2);
    expect(second).not.toBe(first);
    expect(await one(s, second!)).toMatchObject({ parent: work });
    expect(await as(s, AUTHOR, "ticket.set", { ticket: work, verdict: "done" })).toMatchObject({ ok: true, result: { state: "wait" } });
    await as(s, CHECKER, "ticket.set", { ticket: second, verdict: "done", problems: [PROBLEM] });
    expect(await one(s, work)).toMatchObject({ state: "stop", why: "второй возврат", returns: 2 });
  });

  // эталон 57 — чьё: код (итог «встал» отпускает ждущего) и слово пользователя 3 дек. (тикет при этом не закрыт)
  it("57 · проверка встала: срок проверяющего вышел — тикет автора встаёт следом и не закрыт; версия, положенная при открытой проверке, ложится в неё заметкой", async () => {
    const { s } = await applied();
    const work = await make(s, "design", "Дизайн плана");
    const [check] = await put(s, AUTHOR);
    expect(await put(s, AUTHOR, "plan", 2)).toEqual([check]);
    expect((await one(s, check!)).notes!.some((n) => n.text.includes("версия 2"))).toBe(true);
    await as(s, AUTHOR, "ticket.set", { ticket: work, verdict: "done" });
    await fire(s.env, s.fleet, outside(s), (await one(s, check!)).until! + 1);
    expect(await one(s, check!)).toMatchObject({ state: "stop", why: "срок вышел" });
    expect(await one(s, work)).toMatchObject({ state: "stop", why: `проверка ${check} встала` });
  });

  // эталон 58 — чьё: слово пользователя 3 дек. («возвращает проблемы автору») и код (комментарии сайта приходят автору тикетом)
  it("58 · автор без тикета: чисто — автору ничего; замечания — тикет на его позывной со сроком поста-проверяющего; он держит проверки только своего документа", async () => {
    const { s } = await applied();
    s.state.sessions = [session(FREE)];
    const [clean] = await put(s, FREE);
    expect((await one(s, clean!)).parent).toBeUndefined();
    await as(s, CHECKER, "ticket.set", { ticket: clean, verdict: "done" });
    expect((await all(s)).filter((t) => t.to === FREE)).toEqual([]);
    const [bad] = await put(s, FREE, "plan", 2);
    await as(s, CHECKER, "ticket.set", { ticket: bad, verdict: "done", problems: [PROBLEM] });
    const mine = (await all(s)).filter((t) => t.to === FREE);
    expect(mine).toHaveLength(1);
    const told = await one(s, mine[0]!.id);
    expect(told).toMatchObject({ by: ".factory", title: "Замечания проверки «card»: plan" });
    expect(told.text).toContain("секция «Масштаб»: пороги закона");
    expect(told.until! - told.moved).toBe(20 * 60_000);
    // тикет с замечаниями держит проверки только своего документа: другой документ той же сессии к нему не цепляется (находка флота test 3 дек.)
    expect(told).toMatchObject({ state: "work", session: FREE, key: "plan" });
    const [other] = await put(s, FREE, "dodge");
    expect((await one(s, other!)).parent).toBeUndefined();
    const [again] = await put(s, FREE, "plan", 3);
    expect(await one(s, again!)).toMatchObject({ parent: told.id });
    expect(await as(s, FREE, "ticket.set", { ticket: told.id, verdict: "done", note: "поправлено" })).toMatchObject({ ok: true, result: { state: "wait" } });
    expect((await one(s, told.id)).after).toEqual([again]);
  });

  // эталон 59 — чьё: код (теневые исполнители: ответ только записывается)
  it("59 · теневая проверка и фильтры: shadow — тикет проверяющему без родителя, «сдал» автора закрывает тикет сразу; чужой вид документа и работа самого проверяющего — без проверки; when: done — проверка на «сдал»", async () => {
    const { s } = await applied(DEF([{ ...CARD, name: "shade", to: "shade", shadow: true }]));
    const work = await make(s, "design", "Дизайн плана");
    const [shadow] = await put(s, AUTHOR);
    expect(await one(s, shadow!)).toMatchObject({ on: "shade", to: "shade" });
    expect((await one(s, shadow!)).parent).toBeUndefined();
    expect(await put(s, AUTHOR, "rules", 1, "rules")).toEqual([]);
    expect(await put(s, "shade@laptop")).toEqual([]);
    expect(await as(s, AUTHOR, "ticket.set", { ticket: work, verdict: "done" })).toMatchObject({ ok: true, result: { state: "done" } });
    // замечания теневой проверки автору не идут
    s.state.sessions = [session(AUTHOR)];
    await as(s, "shade@laptop", "ticket.set", { ticket: shadow, verdict: "done", problems: [PROBLEM] });
    expect((await all(s)).filter((t) => t.to === AUTHOR)).toEqual([]);

    const done = await applied(DEF([{ name: "review", when: "done", posts: ["design"], to: "check", title: "Сверка сданного", text: "Сверь сданное с дизайном" }]));
    const t = await make(done.s, "design", "Срез");
    expect(await as(done.s, AUTHOR, "ticket.set", { ticket: t, verdict: "done", note: "PR 7" })).toMatchObject({ ok: true, result: { state: "wait" } });
    const review = (await all(done.s)).find((x) => x.on === "review")!;
    expect(await one(done.s, review.id)).toMatchObject({ key: t, parent: t, session: CHECKER });
    expect((await one(done.s, review.id)).text).toContain("PR 7");
    // тикет самой проверки никто не проверяет: её «сдал» закрывает и её, и тикет автора
    expect(await as(done.s, CHECKER, "ticket.set", { ticket: review.id, verdict: "done" })).toMatchObject({ ok: true, result: { state: "done" } });
    expect(await one(done.s, t)).toMatchObject({ state: "done" });
    // определение: фильтр без события и вид вне словаря — отказ
    const badDef = await appliedFleet({ project: "site", posts: { design: POST() }, on: [] });
    badDef.file.text = JSON.stringify({ project: "site", posts: { design: POST() }, on: [{ name: "x", to: "design", kinds: ["design"] }] });
    badDef.file.sha = "c2";
    expect(await badDef.s.ask("factory.apply", { project: "site", repo: "team/roles" })).toMatchObject({ ok: false, error: "bad_factory" });
  });

  // эталон 80 — чьё: слово пользователя (закреплённая секция «сдал ждёт проверяющих»: «сдаёт снова с пояснением, не меняя текста. Новой сверки нет, тикет закрыт; так считаем ложные замечания»)
  it("80 · не согласен: возврат с замечаниями проверки «сдал» → «сдал» без новой записи — тикет закрыт, новых тикетов проверки 0, заметка «не согласен: …», строка истории disagree", async () => {
    const { s } = await applied(DEF([REVIEW]));
    const work = await make(s, "design", "Срез");
    await as(s, AUTHOR, "ticket.set", { ticket: work, verdict: "done", note: "PR 7" });
    const [review] = await reviews(s);
    await as(s, CHECKER, "ticket.set", { ticket: review!.id, verdict: "done", problems: [PROBLEM] });
    expect(await one(s, work)).toMatchObject({ state: "work", session: AUTHOR, returns: 1 });
    expect(await as(s, AUTHOR, "ticket.set", { ticket: work, verdict: "done", note: "пороги — в пояснении узла" })).toMatchObject({ ok: true, result: { state: "done" } });
    expect(await reviews(s)).toHaveLength(1);
    const closed = await one(s, work);
    expect(closed.state).toBe("done");
    expect(closed.notes!.filter((n) => n.verdict === "done").at(-1)).toMatchObject({ by: AUTHOR, text: "не согласен: пороги — в пояснении узла" });
    expect(moves(s).filter((k) => k === "disagree")).toHaveLength(1);
  });

  // эталон 81 — чьё: слово пользователя (та же секция: новая версия после замечаний — сверка заново)
  it("81 · поправил: возврат с замечаниями → запись автора → «сдал» — новая сверка идёт, тикет ждёт её; несогласия в истории нет", async () => {
    const { s } = await applied(DEF([REVIEW]));
    const work = await make(s, "design", "Срез");
    await as(s, AUTHOR, "ticket.set", { ticket: work, verdict: "done", note: "PR 7" });
    const [first] = await reviews(s);
    await as(s, CHECKER, "ticket.set", { ticket: first!.id, verdict: "done", problems: [PROBLEM] });
    await put(s, AUTHOR, "plan", 2);
    expect(await as(s, AUTHOR, "ticket.set", { ticket: work, verdict: "done", note: "узлы добавлены" })).toMatchObject({ ok: true, result: { state: "wait" } });
    const again = (await reviews(s)).filter((t) => t.id !== first!.id);
    expect(again).toHaveLength(1);
    expect(await one(s, work)).toMatchObject({ state: "wait", after: [again[0]!.id] });
    expect((await one(s, work)).notes!.filter((n) => n.verdict === "done").at(-1)!.text).toBe("узлы добавлены");
    expect(moves(s)).not.toContain("disagree");
  });
});
