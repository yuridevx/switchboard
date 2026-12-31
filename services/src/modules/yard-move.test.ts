// Эталоны переезда с мастерской на Верфь, 19–21 (page/d-workshop-lead): всё открытое переезжает один раз и со своим; посреди переезда ничего не теряется, оборвался —
// повтор его кончает; у проекта одна модель. Чьё: слово владельца — «отдельная модель рядом с мастерской, и проект можно было мигрировать».
import { afterEach, describe, expect, it, vi } from "vitest";
import { MEMORY_WRITERS, type YardMove } from "@sb/protocol";
import { act, DEF } from "../../test/coders.ts";
import { cut, HOUR, MIN, number, session, site, type Site } from "../../test/yard.ts";
import { list } from "./clock/contract.ts";
import { event } from "./work/contract.ts";

afterEach(() => { vi.useRealTimers(); cut.after = Infinity; });
const DEATHS = { title: "Смертей в час", goal: "≤ 7.7 в час", every: "1h", check: { at: "@laptop", run: "deaths", for: "30s" } };
const SHOP = { ...DEF, events: "problems", numbers: { deaths: { ...DEATHS, owner: "coder", board: "problems" } } };
const YARD = { places: [{ path: "system", title: "Бот" }], tags: [{ name: "fight", place: "system/fight", lead: {} }, { name: "problems", title: "Беды", place: "system/problems" }], numbers: { deaths: number({ ...DEATHS, tag: "fight" }) } };

/** Проект на мастерской: корневая сессия, кодер роли и ведущая боя; yard.json уже лежит. */
async function shop(def: object = YARD): Promise<Site> {
  const x = await site(def, [session("coder@laptop", 2, { by: ".workshop" }), session("coder-2@laptop", 3, { by: ".workshop" }), session("fight@laptop", 4)]);
  x.repo.files["workshop.json"] = JSON.stringify(SHOP);
  x.need(await x.s.ask("workshop.apply", { project: "site" }));
  return x;
}
const post = async (x: Site, by: string, fields: object) => x.need<{ id: string }>(await act(x.s, by, { do: "post", board: "problems", ...fields })).id;
const said = (x: Site, key: string) => event(x.s.env, x.outside, x.s.fleet, { project: "site", key, text: "секрет db-key не подошёл\nстрока журнала", by: ".secrets", trace: "t1" });
/** Всё, что бывает открытым: свободный, взятый, поручение, вопрос, ожидание, тикет числа и событие службы — и один закрытый. */
async function full(x: Site) {
  x.says.set("deaths", () => "9");
  const free = await post(x, "root@laptop", { title: "Герой стоит у двери", gist: "Бьёт воздух", ready: "дверь открыта", machine: "run 41" });
  const held = await post(x, "root@laptop", { title: "Обойти столб" });
  x.need(await act(x.s, "coder@laptop", { do: "take", ticket: held, links: ["team/site#7"] }));
  const errand = await post(x, "root@laptop", { board: undefined, to: "coder@laptop", title: "Посчитай прогоны", ready: "число" });
  const question = await post(x, "coder@laptop", { board: "human", title: "Покупать реликвии?", in: "1d", or: "не покупаю" });
  const wait = await post(x, "coder@laptop", { board: undefined, to: "coder@laptop", title: "жду CI", in: "3h", or: "проверю CI" });
  const news = (await said(x, "secret:db")).id;
  const closed = await post(x, "root@laptop", { title: "Старое дело" });
  x.need(await x.s.ask("board.do", { do: "close", ticket: closed, outcome: "dropped", line: "не нужно" }));
  await x.run(Date.now() + HOUR + MIN);
  const red = x.need<{ boards: { tickets: { id: string; title: string }[] }[] }>(await x.s.ask("board.get", { project: "site", board: "problems" })).boards[0]!.tickets.find((t) => t.title.startsWith("Смертей"))!.id;
  x.heard();
  return { free, held, errand, question, wait, news, red, closed };
}
/** Все дела Верфи, что стали из тикетов: прежний номер → номер дела, по одному. */
const all = (x: Site) => x.db().all<{ was: string; n: number }>("SELECT was, n FROM cases WHERE was IS NOT NULL ORDER BY n");

describe("переезд", () => {
  it("эталон 19 · без move — план, и ничего не записано; с move — у каждого открытого одно дело с его номером, и всё при нём", async () => {
    const x = await shop(), t = await full(x);
    const before = await x.s.ask("board.get", { project: "site" }), { plan } = x.need<{ plan: YardMove }>(await x.apply());
    expect(plan).toEqual({ cases: 4, errands: 1, questions: 1, waits: 1, events: 0, goals: { problems: 3, fight: 1 }, leads: ["root@laptop", "fight@laptop"], leaving: ["coder@laptop", "coder-2@laptop", "move-owner@laptop"] });
    expect((await x.s.ask("board.get", { project: "site" })).result).toEqual(before.result);
    expect(await x.s.ask("yard.get", { project: "site" })).toMatchObject({ ok: false, error: "no_yard" });

    const { moved } = x.need<{ moved: YardMove }>(await x.apply({ move: true }));
    expect(moved).toEqual(plan);
    expect((await all(x)).map((c) => c.was)).toEqual([t.free, t.held, t.errand, t.question, t.wait, t.news, t.red]);
    expect(await x.get(t.free)).toMatchObject({ was: t.free, tag: "problems", state: "wait", step: "отложено", gist: "Бьёт воздух", machine: "run 41", ready: [{ text: "дверь открыта", ask: "session" }] });
    expect(await x.get("w2")).toMatchObject({ was: t.held, state: "go", who: "coder@laptop", ready: [{ ask: "pr" }], links: ["team/site#7"] });
    expect(await x.get(t.errand)).toMatchObject({ state: "go", who: "coder@laptop", asker: "root@laptop" });
    expect(await x.get(t.question)).toMatchObject({ state: "you", asker: "coder@laptop", tasks: [{ kind: "ask", or: "не покупаю", till: expect.any(Number) }] });
    expect(await x.get(t.wait)).toMatchObject({ state: "wait", who: "coder@laptop", tasks: [{ or: "проверю CI", till: expect.any(Number) }] });
    expect(await x.get(t.red)).toMatchObject({ tag: "fight", ready: [{ text: "Смертей в час: ≤ 7.7 в час", ask: "number:deaths" }] });
    // хронология и часть для машин у тикета остались, дело показывает их вместе со своими; ключ события — у дела: повтор ложится строкой
    expect((await x.get(t.held)).lines.map((l) => l.text)).toEqual([expect.stringContaining("взял"), expect.stringContaining(`переехало с мастерской: ${t.held}, держит coder@laptop`)]);
    expect((await x.get(t.news)).machine).toContain("строка журнала");
    expect(await said(x, "secret:db")).toEqual({ id: (await x.get(t.news)).id, note: true });
    // держащую переезд не будит и второй раз задачу ей не везёт
    await x.run();
    expect(x.heard().filter((h) => h.to === "coder@laptop")).toEqual([]);
    // повтор — обычное применение: дел не прибавилось
    expect(x.need(await x.apply({ move: true }))).not.toHaveProperty("moved");
    expect(await all(x)).toHaveLength(7);
  });

  it("эталон 21 · модель у проекта одна: доски отказывают с новым номером, такт и число мастерской молчат, прежний закрытый тикет читается", async () => {
    const x = await shop(), t = await full(x);
    x.need(await x.apply({ move: true }));
    const held = (await x.get(t.held)).id;
    expect(await act(x.s, "coder@laptop", { do: "give", ticket: t.held, line: "сдала" })).toMatchObject({ ok: false, error: "other_model", why: expect.stringContaining(held) });
    for (const [type, fields] of [["board.get", {}], ["panel.get", {}], ["workshop.pause", { on: true }]] as const) expect(await x.s.ask(type, { project: "site", ...fields }), type).toMatchObject({ ok: false, error: "other_model" });
    expect(await list(x.s.env, x.s.fleet, "workshop/site/")).toEqual([]);
    expect(await x.get(t.closed)).toMatchObject({ id: t.closed, state: "over", title: "Старое дело" });
    // взятое доделывают на Верфи: слитый запрос говорит «да», и дело готово
    x.prs.set(7, () => ({ state: "closed", merged: true, merged_at: new Date().toISOString() }));
    await x.does("coder@laptop", { do: "done", ticket: held, line: "обходит", links: ["team/site#7"] });
    await x.run();
    expect(await x.get(held)).toMatchObject({ end: "done" });
    // назад — только когда на Верфи пусто
    expect(await x.s.ask("workshop.apply", { project: "site" })).toMatchObject({ ok: false, why: expect.stringContaining("Верфи") });
  });

  // чьё: дизайн — всё, что может отказать, проверено до смены модели; отказ называет то определение, которое не приняли
  it("пароля подключения нет в сейфе — переезда не было: отказ о Верфи, проект на мастерской", async () => {
    const x = await shop({ ...YARD, connections: { ch: { kind: "clickhouse", url: "https://ch.test:8443/", user: "bot", key: "no-such-key" } } }), id = await post(x, "root@laptop", { title: "Герой стоит у двери" });
    expect(await x.apply({ move: true })).toMatchObject({ ok: false, error: "bad_yard", why: expect.stringContaining("connections.ch.key") });
    expect(x.need(await x.s.ask("board.get", { project: "site", ticket: id }))).toMatchObject({ ticket: { state: "free" } });
  });
  // чьё: приёмка запроса, 31 дек. 2026 — свободные дела час ждут порядка ведущей, а красные числа уходили в работу сразу
  it("первый час после переезда красным числам рук не дают, сторожу — сразу; словарь и до определения называет, кто пишет память", async () => {
    const red = (o: object = {}) => number({ tag: "fight", every: "10m", ...o }), x = await shop({ ...YARD, numbers: { deaths: red(), guard: red({ urgent: true }) } }), at = Date.now();
    x.says.set("true", () => "5");
    x.need(await x.apply({ move: true }));
    const about = async () => (await x.page()).cases.filter((c) => c.tag === "fight").map((c) => c.title);
    await x.run(at + 15 * MIN);
    expect(await about()).toHaveLength(1);
    await x.run(at + 61 * MIN);
    expect(await about()).toHaveLength(2);
    await x.db().run("DELETE FROM def");
    expect(x.need<{ writers: string[] }>(await x.s.ask("work.dictionary", { project: "site" })).writers).toEqual(MEMORY_WRITERS);
  });
  it("эталон 20 · тикет, заведённый посреди переезда, и правка прежнего переезжают со всеми", async () => {
    const x = await shop(), first = await post(x, "root@laptop", { title: "Обойти столб" }), sessions = x.s.platform.sessions;
    let calls = 0, late = "";
    // второй раз картину флота переезд читает уже после досок: в этот миг доски и меняются
    x.s.platform.sessions = async (f) => {
      if (++calls === 2) { late = await post(x, "coder@laptop", { title: "Заведён посреди" }); x.need(await act(x.s, "root@laptop", { do: "add", ticket: first, line: "и ещё одно слово" })); }
      return sessions(f);
    };
    x.need(await x.apply({ move: true }));
    x.s.platform.sessions = sessions;
    expect(late).not.toBe("");
    expect((await all(x)).map((c) => c.was)).toEqual([first, late]);
    expect((await x.get(first)).lines.map((l) => l.text).join()).toContain("и ещё одно слово");
  });

  it("эталон 20 · обрыв на любой записи: повтор кончает переезд, у каждого тикета одно дело", async () => {
    let n = 0;
    for (; n < 40; n++) {
      const x = await shop(), one = await post(x, "root@laptop", { title: "Обойти столб" }), two = await post(x, "root@laptop", { title: "Открыть дверь" });
      x.need(await act(x.s, "coder@laptop", { do: "take", ticket: two }));
      cut.after = n;
      const r = await x.apply({ move: true });
      cut.after = Infinity;
      if (!r.ok) x.need(await x.apply({ move: true }));
      expect((await all(x)).map((c) => c.was), `обрыв на записи ${n}`).toEqual([one, two]);
      expect(await x.get(two), `обрыв на записи ${n}`).toMatchObject({ state: "go", who: "coder@laptop" });
      if (r.ok) break;
    }
    expect(n).toBeGreaterThan(5);
    expect(n).toBeLessThan(40);
  }, 180_000);
});
