// Эталоны службы «Проверки» (дизайн «Документ — один файл», часть третья, слово пользователя 30 нояб.): документ проверяют
// закрытыми вопросами сменные исполнители. Ведущий — пост правила put; его «нет» заводит тикет посту правила unmet (сильной
// модели); теневые посты получают то же задание, их ответы только записываются; прогон — задание под общим именем без событий.
// Каждый ответ — строка истории флота msg probe. Номер эталона — номер в дизайне; эталоны без номера — с источником над тестом.
// Версию кладёт машина так же, как в жизни: файл — в хранилище флота, запись — doc.store; ответы шлёт сессия поста от своего имени.
import { describe, expect, it } from "vitest";
import { PROBE_ASKS, type ProbePart, type Reply, type SessionRow, type Ticket } from "@sb/protocol";
import { appliedFleet } from "../../test/factory.ts";
import type { Stand } from "../../test/stand.ts";
import { store } from "./files/contract.ts";

/** Сессия проекта «site», которая кладёт документы; Юра — человек проекта. */
const CS = "design@laptop";
const YURI = "~yuri@example.com";
const POST = { at: "@laptop", cwd: "~/work/post", key: "claude", model: "claude-opus-5-5", for: "1d" };
/** Сессии постов: ведущий (малая модель), сильная модель, теневой; пост bench — для прогона. */
const LINT = "lint@laptop", DOCTOR = "doctor@laptop", SHADE = "shade@laptop";
const PUT = { name: "put", title: "Проверить документ", to: "lint" };
const UNMET = { name: "unmet", title: "Разобрать документ", to: "doctor" };
const KINDS = [{ name: "design", title: "Дизайны", one: "дизайн" }];
const PLACES = [{ path: "fight", title: "Бой" }, { path: "fight/dodge", title: "Уворот" }];
const CH = { CH_URL: "https://ch.test:8443/" };

const session = (callsign: string, project?: string): SessionRow => ({ callsign, state: "idle", spec: { name: callsign.split("@")[0]!, cwd: "~", ...(project ? { project } : {}) }, by: YURI, since: 1 });

/** Флот с уставом проекта «site»: посты lint, doctor, shade, bench; правила put и unmet; теневой — shade. ClickHouse подделан. */
async function fleet(o: { unmet?: boolean } = {}): Promise<Stand> {
  const { s } = await appliedFleet({
    project: "site", posts: { lint: POST, doctor: POST, shade: POST, bench: POST },
    on: o.unmet === false ? [PUT] : [PUT, UNMET], probes: { shadow: ["shade"] }, kinds: KINDS, places: PLACES,
  }, CH);
  s.state.sessions = [session(CS, "site")];
  return s;
}

type Head = { title?: string; place?: string };
/** Файл страницы документа: шапка (имя, описание, место, вид) и тело. */
const page = (body: string | string[], o: Head = {}) =>
  `<!doctype html><html><head><title>${o.title ?? "План боя"}</title><meta name="description" content="Как идёт бой"><meta name="doc-place" content="${o.place ?? "fight"}"><meta name="doc-kind" content="design"></head><body>\n${[body].flat().join("\n")}\n</body></html>`;
/** Секция-часть из одной строки: её текст — эта строка. */
const el = (id: string, text: string) => `<section data-block id="${id}" data-part="${id}"><p>${text}</p></section>`;
const P1 = "Уворот не прерывает удар", P2 = "Неуязвимость — 0.3 с", R1 = "Бой идёт в реальном времени", D1 = "Уворот длится 0.5 с", WORDS = "уворот не должен прерывать удар";

const result = <T>(r: Reply): T => {
  expect(r).toMatchObject({ ok: true });
  return r.result as T;
};
/** Положить версию так, как это делает машина: файл — в хранилище флота, запись — doc.store от машины за сессию CS. */
async function put(s: Stand, doc: string, html: string): Promise<{ rev: number }> {
  const f = await store(s.env, s.fleet, `${doc}.html`, new TextEncoder().encode(html));
  return result(await s.ask("doc.store", { callsign: CS, doc, hash: f.hash, size: f.size, why: "версия", words: WORDS }, "klaptop"));
}
/** Документ plan в месте fight с частями p1 и p2. */
const plan = (s: Stand) => put(s, "plan", page([el("p1", P1), el("p2", P2)]));
/** Запрос от имени сессии поста на машине laptop. */
const as = (s: Stand, callsign: string, type: string, fields: Record<string, unknown>) => s.ask(type, { project: "site", ...fields }, "klaptop", callsign);
type Answered = { logged: number; role: string; ticket?: string };
const answer = async (s: Stand, callsign: string, answers: { part: string; ask: string; answer: "yes" | "no"; p?: number }[], more: Record<string, unknown> = {}) =>
  result<Answered>(await as(s, callsign, "probe.answer", { doc: "plan", rev: 1, answers, ...more }));
/** Все ответы «да»: по каждому вопросу на каждую часть. */
const allYes = (parts: string[]) => parts.flatMap((part) => PROBE_ASKS.map((a) => ({ part, ask: a.name, answer: "yes" as const })));
const tickets = async (s: Stand) => result<{ tickets: Ticket[] }>(await s.ask("ticket.list", { project: "site" })).tickets;
const ticketsTo = async (s: Stand, to: string) => (await tickets(s)).filter((t) => t.to === to);
/** Тикет целиком, с текстом: список проекта текста не несёт. */
const ticketOf = async (s: Stand, id: string) => result<{ tickets: Ticket[] }>(await s.ask("ticket.list", { ticket: id })).tickets[0]!;
type Row = { msg: string; kind: string; session: string; text: string; data: string };
/** Запросы вставки в историю флота со строками probe: у каждого — его строки (JSONEachRow, строка на строку). */
const probeInserts = (s: Stand) =>
  s.seen.net
    .filter((n) => n.url.startsWith(CH.CH_URL) && typeof n.init?.body === "string" && n.init.body.startsWith("{"))
    .map((n) => (n.init!.body as string).split("\n").map((l) => JSON.parse(l) as Row))
    .filter((rows) => rows.some((row) => row.msg === "probe"));
/** Строки истории флота msg probe, которые записала служба: вид, сессия и данные. */
const probeLines = (s: Stand) =>
  probeInserts(s).flat()
    .filter((row) => row.msg === "probe")
    .map((row) => ({ kind: row.kind, session: row.session, text: row.text, data: JSON.parse(row.data) as Record<string, unknown> }));

describe("проверка документа: задание", () => {
  // чьё: слово пользователя 30 нояб. («слабая скорее для классификации, соблюдено или нет»)
  // чьё: факт прода 30 нояб. — каждая версия заново гнала все части через вопросы, и «нет», которое снимает только человек,
  // второй раз позвало сильную модель
  it("вопросы — по новым словам: версия с прежними словами частей работы не заводит; версия с новым словом одной части — задание только о ней", async () => {
    const s = await fleet();
    const tickets = async () => result<{ tickets: Ticket[] }>(await s.ask("ticket.list", { project: "site", to: "lint" })).tickets;
    const said = async () => { const [t] = await tickets(); const full = result<{ tickets: Ticket[] }>(await s.ask("ticket.list", { project: "site", ticket: t!.id })).tickets[0]!; return [full.text, ...(full.notes ?? []).map((n) => n.text)].join("\n"); };
    await plan(s);
    expect(await said()).toContain("plan, версия 1");
    // вторая версия: слова частей те же, изменён только остальной текст страницы
    await put(s, "plan", page([el("p1", P1), el("p2", P2), "<p>Пояснение без частей.</p>"]));
    expect(await said()).not.toContain("версия 2");
    // третья версия: у предложения p2 новые слова
    await put(s, "plan", page([el("p1", P1), el("p2", "Неуязвимость — 0.4 с")]));
    expect(await said()).toContain("plan, версия 3");
    const t = result<{ rev: number; parts: ProbePart[] }>(await as(s, LINT, "probe.task", { doc: "plan" }));
    expect(t.rev).toBe(3);
    expect(t.parts.map((p) => p.id)).toEqual(["p2"]);
  });

  // чьё: факт прода 30 нояб. — «нет», которое снимает только человек, второй раз звало сильную модель: следующая версия с
  // прежними словами снова гнала все части через вопросы
  it("«нет» ведущего после версии с прежними словами: разбор один, probe.task называет части версии 1 — те, чьи слова менялись последними", async () => {
    const s = await fleet();
    await plan(s);
    expect((await answer(s, LINT, [{ part: "p1", ask: "причина", answer: "no" }])).ticket).toBeDefined();
    expect(await ticketsTo(s, "doctor")).toHaveLength(1);
    // вторая версия: слова частей те же, другой только текст страницы
    expect((await put(s, "plan", page([el("p1", P1), el("p2", P2), "<p>Пояснение без частей.</p>"]))).rev).toBe(2);
    const t = result<{ rev: number; parts: ProbePart[] }>(await as(s, LINT, "probe.task", { doc: "plan" }));
    expect(t.rev).toBe(2);
    expect(t.parts.map((p) => p.id).sort()).toEqual(["p1", "p2"]);
    expect(await ticketsTo(s, "doctor")).toHaveLength(1);
  });

  it("probe.task: части документа со словами и местом; в above — закреплённое своего места и мест выше, кроме самой части; семь вопросов", async ()=> {
    const s = await fleet();
    await put(s, "rules", page(el("r1", R1), { title: "Правила", place: "" }));
    await plan(s);
    await put(s, "dodge", page(el("d1", D1), { title: "Уворот", place: "fight/dodge" }));
    // закреплены r1 (корень), p1 (бой) и d1 (место ниже боя); p2 ждёт слова
    result(await s.ask("doc.say", { project: "site", says: [{ part: "r1", word: "yes" }, { part: "p1", word: "yes" }, { part: "d1", word: "yes" }] }));
    const t = result<{ doc: string; rev: number; parts: ProbePart[]; asks: unknown[] }>(await as(s, LINT, "probe.task", { doc: "plan" }));
    expect(t).toMatchObject({ doc: "plan", rev: 1 });
    expect(t.asks).toEqual(PROBE_ASKS);
    expect(t.asks).toHaveLength(7);
    expect(t.parts.map((p) => [p.id, p.text, p.place, p.state]).sort()).toEqual([["p1", P1, "fight", "none"], ["p2", P2, "fight", "ask"]]);
    const above = (id: string) => [...t.parts.find((p) => p.id === id)!.above].sort();
    // своей части в above нет, закреплённого места ниже и предложенного — тоже
    expect(above("p1")).toEqual([R1]);
    expect(above("p2")).toEqual([P1, R1].sort());
  });

  // чьё: код
  it("отказы: задания на документ, которого нет, — no_doc; в ответе часть или вопрос не из задания — bad_input; прогон посту, которого нет, — no_post", async () => {
    const s = await fleet();
    await plan(s);
    expect(await as(s, LINT, "probe.task", { doc: "ghost" })).toMatchObject({ ok: false, error: "no_doc" });
    expect(await as(s, LINT, "probe.answer", { doc: "ghost", rev: 1, answers: [{ part: "p1", ask: "причина", answer: "no" }] })).toMatchObject({ ok: false, error: "no_doc" });
    expect(await as(s, LINT, "probe.answer", { doc: "plan", rev: 1, answers: [{ part: "nope", ask: "причина", answer: "no" }] })).toMatchObject({ ok: false, error: "bad_input" });
    expect(await as(s, LINT, "probe.answer", { doc: "plan", rev: 1, answers: [{ part: "p1", ask: "красота", answer: "no" }] })).toMatchObject({ ok: false, error: "bad_input" });
    expect(await s.ask("probe.run", { project: "site", by: "ghost", docs: ["plan"], run: "r1" })).toMatchObject({ ok: false, error: "no_post" });
    expect(await s.ask("probe.run", { project: "site", by: "bench", docs: ["ghost"], run: "r1" })).toMatchObject({ ok: false, error: "no_doc" });
    // отказ ничего не записал и никого не позвал
    expect(probeLines(s)).toEqual([]);
    expect(await ticketsTo(s, "doctor")).toEqual([]);
    expect(await ticketsTo(s, "bench")).toEqual([]);
  });
});

describe("проверка документа: ведущий, сильная модель, тень, прогон", () => {
  // эталон 28 — чьё: слово пользователя 30 нояб. («слабая модель детектит [запускает] сильную»; «я не хочу, чтобы слабая модель писала находки»)
  it("эталон 28 · малая запускает сильную: «нет» ведущего — role lead и тикет посту правила unmet с документом, версией и вопросами; все «да» — тикета нет", async () => {
    const s = await fleet();
    await plan(s);
    const r = await answer(s, LINT, [
      { part: "p1", ask: "причина", answer: "no" }, { part: "p1", ask: "место", answer: "yes" }, { part: "p2", ask: "одно", answer: "no", p: 0.8 },
    ]);
    expect(r).toMatchObject({ logged: 3, role: "lead", ticket: expect.stringMatching(/^site-\d+$/) });
    const t = await ticketOf(s, r.ticket!);
    expect(t).toMatchObject({ on: "unmet", to: "doctor" });
    expect(t.text).toContain("plan, версия 1");
    expect(t.text).toContain("причина (p1)");
    expect(t.text).toContain("одно (p2)");
    // вопрос с ответом «да» в разбор не идёт
    expect(t.text).not.toContain("место (p1)");

    const calm = await fleet();
    await plan(calm);
    const ok = await answer(calm, LINT, allYes(["p1", "p2"]));
    expect(ok).toEqual({ logged: 14, role: "lead" });
    expect(await ticketsTo(calm, "doctor")).toEqual([]);
  });

  // эталон 29 — чьё: слово пользователя 30 нояб. («чтобы можно было тестить разные подходы»)
  it("эталон 29 · одна форма ответа: ответы ведущего и сильной модели по одному вопросу — строки probe одних полей; различаются kind и by", async () => {
    const s = await fleet();
    await plan(s);
    await answer(s, LINT, [{ part: "p1", ask: "причина", answer: "no" }]);
    const strong = await answer(s, DOCTOR, [{ part: "p1", ask: "причина", answer: "yes" }]);
    expect(strong).toEqual({ logged: 1, role: "other" });
    const [lead, other] = probeLines(s);
    expect(probeLines(s)).toHaveLength(2);
    expect(lead).toMatchObject({ kind: "lead", session: LINT, text: "no", data: { project: "site", doc: "plan", rev: 1, part: "p1", ask: "причина", answer: "no", by: "lint" } });
    expect(other).toMatchObject({ kind: "other", session: DOCTOR, text: "yes", data: { project: "site", doc: "plan", rev: 1, part: "p1", ask: "причина", answer: "yes", by: "doctor" } });
    expect(Object.keys(other!.data).sort()).toEqual(Object.keys(lead!.data).sort());
    // ответ сильной модели «да» после «нет» ведущего второго разбора не заводит
    expect(await ticketsTo(s, "doctor")).toHaveLength(1);
  });

  // эталон 30 — чьё: слово пользователя 30 нояб. («нужна тень для своей аналитики, кто лучше; для самой фабрики — всё только от ведущей»)
  it("эталон 30 · тень молчит: «нет» теневого поста — role shadow, строка есть, тикета unmet нет; после ответа ведущего тени заведён тикет с тем же заданием", async () => {
    const s = await fleet();
    await plan(s);
    const r = await answer(s, SHADE, [{ part: "p1", ask: "причина", answer: "no" }]);
    expect(r).toEqual({ logged: 1, role: "shadow" });
    expect(probeLines(s)).toMatchObject([{ kind: "shadow", session: SHADE, data: { answer: "no", by: "shade" } }]);
    expect(await ticketsTo(s, "doctor")).toEqual([]);
    // ответ тени работы тени не заводит; ответ ведущего — заводит
    expect(await ticketsTo(s, "shade")).toEqual([]);
    await answer(s, LINT, allYes(["p1", "p2"]));
    const shade = await ticketsTo(s, "shade");
    expect(shade).toHaveLength(1);
    const text = (await ticketOf(s, shade[0]!.id)).text;
    expect(text).toContain("probe_task");
    expect(text).toContain("- plan, версия 1");
    expect(text).not.toContain("run:");
  });

  // эталон 31 — чьё: слово пользователя 30 нояб. (сравнение подходов на одном наборе)
  it("эталон 31 · прогон: probe.run — тикет посту с документами и именем прогона; его ответ с run — role other, run в строке, ни разбора, ни тени даже при «нет»", async () => {
    const s = await fleet();
    await plan(s);
    await put(s, "dodge", page(el("d1", D1), { title: "Уворот", place: "fight/dodge" }));
    // прогон даётся самому ведущему: с run его «нет» — не сигнал фабрике
    const { ticket } = result<{ ticket: string }>(await s.ask("probe.run", { project: "site", by: "lint", docs: ["plan", "dodge"], run: "etalon-1" }));
    const t = await ticketOf(s, ticket);
    expect(t.to).toBe("lint");
    expect(t.text).toContain("- plan, версия 1");
    expect(t.text).toContain("- dodge, версия 1");
    expect(t.text).toContain(`run: "etalon-1"`);
    const r = await answer(s, LINT, [{ part: "p1", ask: "причина", answer: "no" }], { run: "etalon-1" });
    expect(r).toEqual({ logged: 1, role: "other" });
    expect(probeLines(s)).toMatchObject([{ kind: "other", data: { run: "etalon-1", answer: "no", by: "lint" } }]);
    expect(await ticketsTo(s, "doctor")).toEqual([]);
    expect(await ticketsTo(s, "shade")).toEqual([]);
  });

  // чьё: код
  it("правила unmet в уставе нет: «нет» ведущего записано, тикета нет, отказа нет", async () => {
    const s = await fleet({ unmet: false });
    await plan(s);
    expect(await answer(s, LINT, [{ part: "p1", ask: "причина", answer: "no" }])).toEqual({ logged: 1, role: "lead" });
    expect(probeLines(s)).toMatchObject([{ kind: "lead", data: { answer: "no" } }]);
    expect((await tickets(s)).filter((t) => t.on === "unmet")).toEqual([]);
  });

  // чьё: факт прода 30 нояб. — ответы шли в ClickHouse по запросу на ответ
  it("ответы проверки — одной вставкой: 14 ответов ведущего — один запрос в историю флота, строк probe в нём 14", async () => {
    const s = await fleet();
    await plan(s);
    expect(probeInserts(s)).toEqual([]);
    expect(await answer(s, LINT, allYes(["p1", "p2"]))).toMatchObject({ logged: 14 });
    const sent = probeInserts(s);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.filter((row) => row.msg === "probe")).toHaveLength(14);
  });

  // чьё: факт прода 30 нояб. — малой модели велели отвечать «да» или «нет», а договор принимает answer "yes" или "no"
  it("задание тени и прогона называет ответ словами договора: \"yes\" и \"no\", без «да» и «нет»", async () => {
    const s = await fleet();
    await plan(s);
    await answer(s, LINT, allYes(["p1", "p2"]));
    const [shade] = await ticketsTo(s, "shade");
    const { ticket } = result<{ ticket: string }>(await s.ask("probe.run", { project: "site", by: "bench", docs: ["plan"], run: "r1" }));
    for (const id of [shade!.id, ticket]) {
      const text = (await ticketOf(s, id)).text;
      expect(text).toContain(`"yes"`);
      expect(text).toContain(`"no"`);
      expect(text).not.toContain("«да»");
      expect(text).not.toContain("«нет»");
    }
  });
});
