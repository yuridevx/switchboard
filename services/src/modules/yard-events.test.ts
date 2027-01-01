// Эталоны Верфи о событиях служб и о том, что бывает разом: два прохода, оборванный Worker, большой проект, список инструментов (page/d-workshop-lead). О правках — yard-edits.
// чьё: 16 — слово владельца («метрик может быть 100+»); остальное — дизайн, принятый словом «делай».
import { afterEach, describe, expect, it, vi } from "vitest";
import { fail, RULES, YARD_RULES } from "@sb/protocol";
import { DEF } from "../../test/coders.ts";
import { cut, MIN, moored, number, session, site, type Site } from "../../test/yard.ts";
import { fire } from "../../test/stand.ts";
import { records } from "../records.ts";
import { drop } from "./clock/contract.ts";
import { landed } from "./yard/events.ts";
import { placeOf } from "./yard/base.ts";
import { pass } from "./yard/pass.ts";
import { raise } from "./work/contract.ts";

afterEach(() => { vi.useRealTimers(); cut.after = Infinity; });
const R = "root@laptop", W = "site-y1@laptop";

describe("события служб", () => {
  // чьё: восьмой круг совета, 1 янв. 2027, S1 — вторые комментарии к сайту пропадали: в деле оставалась первая строка, и их не слышал никто
  it.each(["ещё делают", "сдано, идёт приёмка", "ждёт руки"])("событие того же ключа с новыми словами, дело — %s: слова в деле целиком, и их слышат; те же слова не повторяют", async (when) => {
    const x = await moored({ ready: [{ text: "0 блокеров", ask: "session" }], ...(when === "ждёт руки" ? { pace: { size: 0 } } : {}) }), send = (text: string) => raise(x.s.env, x.outside, x.s.fleet, { project: "site", title: "Комментарии к сайту карта", text, subject: "site/карта", by: ".sites", trace: "t1" });
    await send("сделай кнопку синей");
    await x.run();
    if (when.startsWith("сдано")) await x.does(W, { do: "done", ticket: "y1", line: "синяя", links: [] }), await x.run();
    for (let i = 0; i < 2; i++) await send("кнопка ок\nи убери тень"), await x.run();
    const who = { "ещё делают": [W], "сдано, идёт приёмка": ["site-y1-judge@laptop", "root@laptop"], "ждёт руки": [] }[when]!, heard = x.m.read.filter((r) => (r.frame as { text?: string }).text?.includes("убери тень")).map((r) => r.to);
    expect([(await x.get("y1")).machine?.split("убери тень").length, heard.sort()]).toEqual([2, who.sort()]);
  });
  // чьё: девятый круг совета, 1 янв. 2027, 74 и C1 — новые слова сверяли вхождением в прежние
  it("новые слова стоят внутри прежних или вернулись через раз — их тоже слышат; те же подряд — нет", async () => {
    const x = await moored(), all = ["убери тень, а рамку оставь", "убери тень", "убери тень", "верни тень", "убери тень"], n: number[] = [];
    for (const text of all) {
      await landed(placeOf(x.s.env, x.outside, x.s.fleet, "site"), "project", { key: "site/карта", title: "Комментарии", text, by: ".sites" });
      await x.run();
      n.push(x.m.read.filter((r) => r.to === W).length);
    }
    expect(n).toEqual([1, 2, 2, 3, 4]);
  });
  // чьё: десятый круг совета, 1 янв. 2027 — A4, 104 и 105
  it("те же слова после сдачи — беда вернулась, и их слышат; дописанное работницей и слова, похожие на заголовок, сверке не мешают", async () => {
    const x = await moored({ ready: [{ text: "0 блокеров", ask: "session" }] }), place = placeOf(x.s.env, x.outside, x.s.fleet, "site"), J = "site-y1-judge@laptop", count = (who: string) => x.m.read.filter((r) => r.to === who).length;
    const send = async (text: string) => { await landed(place, "project", { key: "site/карта", title: "Комментарии", text, by: ".sites" }); await x.run(); };
    await send("не работает");
    await x.does(W, { do: "say", ticket: "y1", line: "смотрю", machine: "проба 7" });
    await x.run();
    const before = count(W);
    await send("не работает");
    expect(count(W)).toBe(before);
    await send("первое\n\nСнова, 2027-01-01 10:00 UTC:\nвторое");
    await send("второе");
    expect(count(W)).toBe(before + 2);
    await x.does(W, { do: "done", ticket: "y1", line: "починила", links: [] });
    await x.run();
    const heard = [count(J), count("root@laptop")];
    for (let i = 0; i < 2; i++) await send("второе");
    expect([count(J), count("root@laptop")]).toEqual(heard.map((n) => n + 1));
  });
  // чьё: приёмка 1 янв. 2027 — слово ключа ложилось отдельно от дела: рядом пришедшее его затирало или звучало дважды
  it.each([["повтор", "то же"], ["повтор", "другое"], ["новое дело", "то же"], ["новое дело", "другое"]])("%s, и в любой миг приходит второе событие ключа — %s: каждое слово слышат один раз, и последним помнят последнее", async (first, second) => {
    for (let at = 0, hit = true; hit; at++) {
      const x = await moored(), place = placeOf(x.s.env, x.outside, x.s.fleet, "site"), send = (text: string) => landed(place, "project", { key: "site/карта", title: "Комментарии", text, by: ".sites" });
      if (first === "повтор") await send("начало"), await x.run();
      const inner = second === "то же" ? "тень" : "рамка";
      let n = 0;
      hit = false;
      const arm = () => void (cut.before = async () => { if (n++ < at) return arm(); hit = true; await send(inner); });
      arm();
      await send("тень");
      cut.before = undefined;
      if (!hit) break;
      await x.run();
      const times = (word: string) => x.m.read.filter((r) => r.to === W).map((r) => (r.frame as { text?: string }).text ?? "").join("\n").split(word).length - 1, was = [times("тень"), times("рамка")], last = (await x.db().first<{ text: string }>("SELECT text FROM events"))!.text;
      await send(last);
      await x.run();
      expect([was[0]! > 0, second === "то же" || was[1]! > 0, times("тень") - was[0]! + times("рамка") - was[1]!, (await x.page()).cases.length], `запись ${at}`).toEqual([true, true, 0, 1]);
      if (first === "повтор") expect(was, `запись ${at}`).toEqual([1, second === "то же" ? 0 : 1]);
    }
  }, 60_000);
  it.each([["ушёл в другой проект", "other"], ["работает вне проектов", undefined]])("комментарий сайта автору, который %s: не ему, а делом проекта", async (_how, project) => {
    const x = await moored({}, [session("author@laptop", 5)]);
    x.s.state.projects.push({ ...x.s.state.projects[0]!, id: "other" });
    x.put("author@laptop", { spec: { ...x.row("author@laptop")!.spec, project } });
    const { id } = await raise(x.s.env, x.outside, x.s.fleet, { project: "site", to: "author@laptop", title: "Комментарии", text: "указание", subject: "site/now", by: ".sites", trace: "t1" });
    await x.run();
    expect([(await x.get(id)).title, x.m.read.some((r) => r.to === "author@laptop")]).toEqual(["Комментарии", false]);
  });

});

describe("проход", () => {
  // чьё: девятый круг совета — весть без адресата роняла каждый проход, и проект стоял
  it.each(["news", "stop"])("слово %s без адресата — некому: строки больше нет, а проход идёт", async (kind) => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Дверь" });
    await x.db().run("INSERT INTO says (n, who, kind, text, at) VALUES (0, '', ?, 'некому', ?), (1, '', ?, 'некому', ?)", kind, Date.now(), kind, Date.now());
    await x.run();
    expect([await x.db().all("SELECT id FROM says"), (await x.get(id)).state, x.m.read.some((r) => String(r.frame.text).includes("некому"))]).toEqual([[], "go", false]);
  });
  it("эталон 22 · два прохода разом: пишет один, руки сверх предела не открыты; сорок событий — не сорок проходов", async () => {
    const x = await moored({ pace: { size: 1 } }), p = placeOf(x.s.env, x.outside, x.s.fleet, "site");
    for (let i = 0; i < 40; i++) await x.does("root@laptop", { do: "case", title: `Дело ${i}` });
    await Promise.all([pass(p), pass(p), pass(p)]);
    expect(await x.db().all("SELECT n FROM tasks")).toHaveLength(1);
    const ran = await x.run();
    expect(ran).toBeLessThan(8);
    expect(x.s.state.sessions.filter((s) => s.by === ".yard")).toHaveLength(1);
  });

  it.each([
    ["Worker умер, не успев обратиться к машине", undefined, async (x: Site) => { await drop(x.s.env, x.s.fleet, { prefix: "yard/site/call/" }); }],
    ["машина сделала, а ответ до служб не дошёл", W, async (x: Site) => { const { answer } = x.s.state; x.s.state.answer = (f) => { const r = answer(f); if (f.type !== "role.wake") return r; vi.setSystemTime(Date.now() + 2 * MIN); return fail(f.id!, "timeout"); }; await x.run(); x.s.state.answer = answer; }],
  ])("эталон 22 · %s: через предел проход обращается снова — сессия одна, номер ввода тот же", async (_name, who, fall) => {
    const x = await moored(), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await fire(x.s.env, x.s.fleet, x.outside, Date.now() + 1);
    await fall(x);
    // открытую узнают по имени сразу: ждать повтора ей незачем
    expect((await x.get(id)).who).toBe(who);
    await x.run(Date.now() + 13 * MIN);
    expect(await x.get(id)).toMatchObject({ state: "go", who: W });
    expect(x.s.state.sessions.filter((s) => s.callsign === W)).toHaveLength(1);
    expect(new Set(x.sent("role.wake").filter((f) => f.name === "site-y1").map((f) => f.uuid)).size).toBe(1);
  });

  it("эталон 16 · 245 чисел, 128 красных, 40 целей: открыто ровно восемь дел, у прочих красных дел нет; ответ сессии короче 10 КБ и не растёт", async () => {
    const tags = Array.from({ length: 40 }, (_, i) => ({ name: `g${i}`, title: `Цель номер ${i}: пройти без смертей`, place: `system/a${i % 10}${i >= 10 ? `.p${i}` : ""}` }));
    const numbers = Object.fromEntries(Array.from({ length: 245 }, (_, i) => [`n${i}`, number({ title: `Число ${i}: сколько раз герой застрял за сутки`, tag: `g${i % 40}`, every: "30d", ...(i < 40 ? { main: true } : {}) })]));
    const x = await moored({ places: [{ path: "system", title: "Бот" }], tags, numbers }), at = Date.now();
    // снимки кладутся книге прямо: 245 мер по одной — работа книги, а не Верфи
    await records(x.s.env, x.s.fleet, "book", [], "site").batch(Array.from({ length: 245 }, (_, i) => ["UPDATE numbers SET value = ?, at = ?, out = ? WHERE name = ?", i % 2 ? 0 : 5, at, i % 2 || i >= 256 ? 0 : 1, `n${i}`]));
    await x.does("root@laptop", { do: "say", ticket: await x.does("root@laptop", { do: "case", title: "Повод прохода" }), line: "ещё" });
    await x.run();
    const { goals, cases } = await x.page();
    expect(goals).toHaveLength(41);
    expect(cases.filter((c) => c.state === "go")).toHaveLength(8);
    expect(cases).toHaveLength(8);
    const text = JSON.stringify((await x.as("root@laptop", "yard.get", {})).result);
    expect(new TextEncoder().encode(text).length).toBeLessThan(10_240);
    expect(text).toContain("целей под этой ещё");
  }, 60_000);
});

describe("что видит сессия", () => {
  type Tools = { result: { tools: { name: string }[]; instructions: string } };
  const rpc = (x: Site, method: string, params: object = {}, extra: Record<string, string> = {}) => x.s.http("/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${x.s.key("klaptop")}`, "x-sb-as": "root@laptop", ...extra }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const names = async (x: Site) => (await (await rpc(x, "tools/list")).json<Tools>()).result.tools.map((t) => t.name).filter((n) => /^(board|yard|workshop|panel|role|book)_/.test(n)).sort();

  it("эталон 21 · инструменты и правила — своей модели; переезд посреди разговора: первый же вызов доски приносит «список изменился»", async () => {
    const x = await site();
    x.repo.files["workshop.json"] = JSON.stringify(DEF);
    x.need(await x.s.ask("workshop.apply", { project: "site" }));
    expect(await names(x)).toEqual(["board_do", "board_get", "book_get", "panel_get", "role_knock", "workshop_apply", "workshop_get", "workshop_pause", "yard_apply"]);
    const mine = (await rpc(x, "initialize")).headers.get("mcp-session-id")!, call = () => rpc(x, "tools/call", { name: "board_get", arguments: {} }, { accept: "application/json, text/event-stream", "mcp-session-id": mine });
    expect((await call()).headers.get("content-type")).toContain("application/json");
    x.need(await x.apply({ move: true }));
    const after = await call();
    expect([after.headers.get("content-type"), await after.text()]).toEqual(["text/event-stream", expect.stringMatching(/tools\/list_changed[^]*yard_get и yard_do/)]);
    expect(await names(x)).toEqual(["workshop_apply", "yard_apply", "yard_do", "yard_get"]);
    expect((await (await rpc(x, "initialize")).json<Tools>()).result.instructions).toBe(YARD_RULES);
  });

  // чьё: приёмка запроса, 31 дек. 2026 — без этого сессия любого проекта встала бы без инструментов флота
  it("записи не сказали, какая у проекта модель: инструменты обеих и правила мастерской, а не отказ", async () => {
    const x = await site(), real = x.s.env.RECORDS, mute = real.idFromName(`${x.s.fleet}/work`).toString();
    x.s.env.RECORDS = { idFromName: (n: string) => real.idFromName(n), get: (id: DurableObjectId) => (id.toString() === mute ? { run: () => Promise.reject(new Error("записи не ответили")) } : real.get(id)) } as unknown as typeof real;
    expect((await (await rpc(x, "initialize")).json<Tools>()).result.instructions).toBe(RULES);
    expect(await names(x)).toEqual(expect.arrayContaining(["board_do", "board_get", "yard_do", "yard_get"]));
  });

  it("поиск — по словам и у законченных; номер дела и прежние слова находят его", async () => {
    const x = await moored(), one = await x.does("root@laptop", { do: "case", title: "Герой стоит у двери", gist: "арена" }), two = await x.does("root@laptop", { do: "case", title: "Потери предметов" });
    await x.does("root@laptop", { do: "drop", ticket: two, line: "не нужно" });
    const found = async (find: string) => x.need<{ cases: { id: string }[] }>(await x.s.ask("yard.get", { project: "site", find })).cases.map((c) => c.id);
    expect([await found("ДВЕРИ"), await found("арена герой"), await found("предметов"), await found("y1"), await found("нет такого")]).toEqual([[one], [one], [two], [one], []]);
  });
});
