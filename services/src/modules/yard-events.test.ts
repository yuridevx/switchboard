// Эталоны Верфи о том, что приходит со стороны и что бывает разом: слова GitHub и CI, два прохода, оборванный Worker, большой проект, список инструментов (page/d-workshop-lead).
// чьё: 16 — слово владельца («метрик может быть 100+»); остальное — дизайн, принятый словом «делай».
import { afterEach, describe, expect, it, vi } from "vitest";
import { fail, RULES, YARD_RULES } from "@sb/protocol";
import { DEF, github, hook } from "../../test/coders.ts";
import { cut, MIN, moored, number, session, site, type Site } from "../../test/yard.ts";
import { fire } from "../../test/stand.ts";
import { records } from "../records.ts";
import { drop } from "./clock/contract.ts";
import { hooked, landed, pr } from "./yard/events.ts";
import { placeOf } from "./yard/base.ts";
import { pass } from "./yard/pass.ts";
import { raise } from "./work/contract.ts";

afterEach(() => { vi.useRealTimers(); cut.after = Infinity; });
const R = "root@laptop", W = "site-y1@laptop", PR = { text: "правка слита", ask: "pr", code: true };
const link = async (x: Site, name: string) => x.need<{ url: string }>(await x.s.ask("hook.url", { project: "site", name })).url;

describe("слова GitHub и CI", () => {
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

  it("эталон 5 · упали проверки запроса — работнику сразу: и до сдачи, и после неё — строка отвечает «нет»", async () => {
    const x = await moored({ ready: [PR], hook: "ci" }), url = await link(x, "ci"), red = { text: "проверки team/site#7: failure\nжурнал", links: ["team/site#7"] };
    const id = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    await x.does(W, { do: "say", ticket: id, links: ["team/site#7"] });
    x.heard();
    expect((await hook(x.s, url, red)).ok).toBe(true);
    await x.run();
    expect(x.heard()).toEqual([{ to: W, text: expect.stringContaining("проверки team/site#7: failure") }]);
    await x.does(W, { do: "done", ticket: id, line: "готово", links: ["team/site#7"] });
    await x.run();
    expect(await x.get(id)).toMatchObject({ state: "wait", ready: [{ word: "early" }] });
    x.heard();
    expect((await hook(x.s, url, red)).ok).toBe(true);
    await x.run();
    expect(x.heard()).toEqual([{ to: W, text: expect.stringContaining("«нет»: team/site#7: проверки team/site#7: failure") }]);
    // дела с этой правкой нет — событие само становится делом цели с этим адресом; повтор — строка в нём
    const one = await hook(x.s, url, { text: "ночная сборка упала", key: "nightly" }), two = await hook(x.s, url, { text: "ночная сборка упала", key: "nightly" });
    expect(await one.json()).toEqual(await two.json());
  });

  it("запрос слит — строку спрашивают сразу, а не через полчаса; «Закрывает:» в описании называет дело само", async () => {
    const x = await moored({ ready: [PR] });
    const id = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "готово", links: ["team/site#7"] });
    await x.run();
    expect(await x.get(id)).toMatchObject({ state: "wait", step: expect.stringContaining("team/site#7: открыт") });
    for (const n of [7, 9]) x.prs.set(n, () => ({ state: "closed", merged: true, merged_at: new Date().toISOString() }));
    expect(await github(x.s, 9, true, "closed", `Закрывает: ${id}`)).toBe(200);
    await x.run();
    expect((await x.get(id)).links).toEqual(["team/site#7", "team/site#9"]);
    expect(await x.get(id)).toMatchObject({ end: "done" });
  });

  // чьё: приёмка запроса, 31 дек. 2026 — кто заметит правку, сданную как «правки не было»
  // чьё: своя вычитка 1 янв. 2027 — строку о правке до конца приёмки не спрашивали, и упавшие проверки ложились только в хронологию
  it("проверки упали, пока идёт приёмка: она кончается «да», и работнику — круг со словами CI; запрос слили — строку спрашивают заново", async () => {
    const x = await moored({ ready: [{ text: "0 блокеров", ask: "session" }, PR], hook: "ci" }), url = await link(x, "ci"), J = "site-y1-judge@laptop", id = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    x.prs.set(7, () => ({ state: "open", merged: false }));
    const sends = async () => { await x.does(W, { do: "done", ticket: id, line: "готово", links: ["team/site#7"] }); await x.run(); x.heard(); await hook(x.s, url, { text: "проверки team/site#7: failure", links: ["team/site#7"] }); await x.run(); };
    await sends();
    await x.does(J, { do: "done", ticket: id });
    await x.run();
    expect(x.heard()).toEqual([{ to: W, text: expect.stringContaining("«нет»: team/site#7: проверки team/site#7: failure") }]);
    await sends();
    x.prs.set(7, () => ({ state: "closed", merged: true, merged_at: new Date().toISOString() }));
    await github(x.s, 7, true);
    await x.does(J, { do: "done", ticket: id });
    await x.run();
    expect((await x.get(id)).end).toBe("done");
  });
  // чьё: случайная проба 1 янв. 2027 — слова CI пропадали, когда «нет» сказала и приёмщица или свои слова дала ведущая
  it("«нет» говорят и приёмщица, и CI, и ревью, а ведущая добавила своё: работница слышит всё разом, одним кругом", async () => {
    const x = await moored({ ready: [{ text: "0 блокеров", ask: "session" }, PR], hook: "ci" }), url = await link(x, "ci"), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "готово", links: ["team/site#7"] });
    await x.run();
    for (const text of ["проверки team/site#7: failure", "ревью просит тест"]) await hook(x.s, url, { text, links: ["team/site#7"] });
    await x.does("site-y1-judge@laptop", { do: "done", ticket: id, no: true, line: "столб стоит" });
    // и добавила раньше, чем задачу отвезли: новая несёт и прежнее
    x.broken.set("notice", "Host обновляется");
    for (const title of ["обходи справа", "обходи слева"]) { await x.does("root@laptop", { do: "task", ticket: id, title }); await x.run(); }
    x.broken.clear();
    x.heard();
    await x.run(Date.now() + 7 * MIN);
    expect(x.heard().filter((h) => h.to === W)).toEqual([{ to: W, text: expect.stringMatching(/обходи справа[^]*столб стоит[^]*failure[^]*ревью просит тест[^]*обходи слева/) }]);
  });
  // чьё: случайная проба 1 янв. 2027
  it("у дела две правки: слили одну — сказанное о ней снято целиком, а слова ревью о другой доходят; номер сверяют весь: #7 — не #70", async () => {
    const x = await moored({ ready: [{ text: "0 блокеров", ask: "session" }, PR] }), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" }), event = (n: number, outcome: string, text = "") => pr(x.s.env, x.outside, x.s.fleet, "site", { repo: "team/site", pr: `team/site#${n}`, outcome, text, by: "rev" } as Parameters<typeof pr>[4], `t${n}`);
    const judged = async () => { await x.does("site-y1-judge@laptop", { do: "done", ticket: id }); await x.run(); };
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "готово", links: ["team/site#7", "team/site#70"] });
    await x.run();
    await event(70, "changes", "нужен тест;\nи имя");
    await event(7, "changes", "почини вход; и выход");
    await event(7, "merged");
    x.heard();
    await judged();
    const [heard] = x.heard();
    expect(heard).toEqual({ to: W, text: expect.stringMatching(/«правка слита» — «нет»: .*site#70: ревью просит правок.*нужен тест; · и имя/) });
    expect(heard!.text).not.toMatch(/почини вход|и выход/);
    for (const n of [7, 70]) x.prs.set(n, () => ({ state: "closed", merged: true, merged_at: new Date().toISOString() }));
    await x.does(W, { do: "done", ticket: id, line: "добавила тест" });
    await x.run();
    await event(70, "changes", "ещё одно; и ещё");
    await event(70, "merged");
    await judged();
    expect((await x.get(id)).end).toBe("done");
  });
  it("судят замысел, а о правке ревью уже просит исправить: замысел вернули — работница слышит о том и о другом", async () => {
    const x = await moored({ ready: [{ text: "замысел принят", ask: "session", plan: true }, PR] }), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "обойду справа", links: ["team/site#7"] });
    await x.run();
    await pr(x.s.env, x.outside, x.s.fleet, "site", { repo: "team/site", pr: "team/site#7", outcome: "changes", text: "нужен тест", by: "rev" } as Parameters<typeof pr>[4], "t1");
    x.heard();
    await x.does("site-y1-judge@laptop", { do: "done", ticket: id, no: true, line: "слева короче" });
    await x.run();
    expect(x.heard()).toEqual([{ to: W, text: expect.stringMatching(/«замысел принят» — «нет»: слева короче.*«правка слита» — «нет»: .*нужен тест/) }]);
  });
  // чьё: чтение совета 1 янв. 2027 — под одним ключом адреса о втором запросе не узнавал никто
  // чьё: девятый круг совета — #8 закрыли, «да»; открыли снова, пока смотрела приёмщица, — дело кончалось по прежнему «да»
  it.each([["открыли снова", "reopened", "wait"], ["забраковало ревью", "changes", "go"], ["на нём упали проверки", "ci", "go"]])("слитый запрос, уже засчитанный, %s: «да» больше не в счёт, и дело по нему не кончится", async (_what, outcome, state) => {
    const MERGE = { text: "правка слита", ask: "pr" }, x = await moored({ hook: "ci", ready: [MERGE, { text: "0 блокеров", ask: "session" }] }), id = await x.does(R, { do: "case", title: "Столб" }), closed = (merged: boolean) => () => ({ state: "closed", merged, merged_at: new Date().toISOString(), closed_at: new Date().toISOString() });
    x.prs.set(7, closed(true)); x.prs.set(8, closed(false));
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "вот", links: ["team/site#7", "team/site#8"] });
    await x.run();
    expect(await x.get(id)).toMatchObject({ state: "go", stage: "judge", ready: [{ word: "yes" }, {}] });
    if (outcome === "reopened") x.prs.delete(8);
    if (outcome === "ci") await hooked(x.s.env, x.outside, x.s.fleet, { project: "site", name: "ci", links: ["team/site#8"], by: ".hook", text: "упала сборка", trace: "t" });
    else await pr(x.s.env, x.outside, x.s.fleet, "site", { pr: "team/site#8", outcome, by: "rev", text: "упала сборка" } as Parameters<typeof pr>[4], "t8");
    await x.does("site-y1-judge@laptop", { do: "done", ticket: id, line: "хорошо" });
    await x.run();
    expect((await x.get(id)).state).toBe(state);
    if (outcome !== "reopened") expect(x.m.read.filter((r) => r.to === W).at(-1)!.frame.text).toMatch(/Сейчас: строка «правка слита» — «нет»: team\/site#8: .*упала сборка/);
    else { x.prs.set(8, closed(true)); await pr(x.s.env, x.outside, x.s.fleet, "site", { pr: "team/site#8", outcome: "merged", by: "rev" } as Parameters<typeof pr>[4], "t9"); await x.run(); }
    expect((await x.get(id)).end).toBe(outcome === "reopened" ? "done" : undefined);
  });
  it.each(["одно событие", "событие за событием"])("запрос открыли снова, пока GitHub ещё отвечал «закрыт», — %s: летящий ответ его не перекрывает", async (many) => {
    const x = await moored({ ready: [{ text: "правка слита", ask: "pr" }] }), id = await x.does(R, { do: "case", title: "Столб" }), says = (n: number, outcome: string) => pr(x.s.env, x.outside, x.s.fleet, "site", { pr: `team/site#${n}`, outcome, by: "rev" } as Parameters<typeof pr>[4], `t${n}${outcome}`);
    const closed = { state: "closed", merged: true, merged_at: new Date().toISOString(), closed_at: new Date().toISOString() };
    let asked = 0;
    await x.run();
    x.prs.set(7, () => closed);
    // первый раз ссылку сверяет сама сдача. Дальше — строка: ответ уже ушёл от GitHub, а к записям ещё не дошёл, и в эту секунду запрос открыли
    x.prs.set(8, () => { const k = asked++; if (k > (many === "одно событие" ? 1 : 2)) return { state: "open", merged: false }; if (k) cut.before = () => says(8, "reopened"); return closed; });
    await x.does(W, { do: "done", ticket: id, line: "вот", links: ["team/site#7", "team/site#8"] });
    await x.run();
    expect([(await x.get(id)).state, (await x.get(id)).ready[0]]).toEqual(["wait", expect.objectContaining({ word: "early", note: expect.stringContaining("открыт") })]);
  });
  // чьё: девятый круг совета — память у всех правок строки была общая: двенадцать слов об одной вытесняли «нет» о другой, а снятое последнее «нет» обнуляло круги
  it("сколько бы ни сказали об одной правке, «нет» о другой не вытеснить: первую слили — о второй работница слышит", async () => {
    const x = await moored({ hook: "ci", ready: [{ text: "0 блокеров", ask: "session" }, { text: "правка слита", ask: "pr" }] }), id = await x.does(R, { do: "case", title: "Столб" }), ci = (n: number, text: string) => hooked(x.s.env, x.outside, x.s.fleet, { project: "site", name: "ci", links: [`team/site#${n}`], by: ".hook", text, trace: "t" });
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "вот", links: ["team/site#7", "team/site#8"] });
    await x.run();
    await ci(8, "упала сборка восьмого");
    for (let i = 1; i <= 14; i++) await ci(7, `упал тест ${i}`);
    expect((await x.get(id)).ready[1]!.note!.split("\n")).toEqual([...Array.from({ length: 12 }, (_, i) => `team/site#7: упал тест ${i + 3}`), "team/site#8: упала сборка восьмого"]);
    x.prs.set(7, () => ({ state: "closed", merged: true, merged_at: new Date().toISOString(), closed_at: new Date().toISOString() }));
    await pr(x.s.env, x.outside, x.s.fleet, "site", { pr: "team/site#7", outcome: "merged", by: "rev" } as Parameters<typeof pr>[4], "t7");
    await x.does("site-y1-judge@laptop", { do: "done", ticket: id, line: "хорошо" });
    await x.run();
    expect(x.m.read.filter((r) => r.to === W).at(-1)!.frame.text).toMatch(/Сейчас: строка «правка слита» — «нет»: team\/site#8: упала сборка восьмого\. Исправь/);
  });
  it.each(["между кругами слили другую", "«нет» сняли в том же круге"])("ревью просит правок раз за разом, %s: круги считают верно, и решает ведущая", async (how) => {
    const x = await moored({ pace: { rounds: 3 }, ready: [{ text: "правка слита", ask: "pr" }] }), id = await x.does(R, { do: "case", title: "Столб" }), says = async (n: number, outcome: string) => { await pr(x.s.env, x.outside, x.s.fleet, "site", { pr: `team/site#${n}`, outcome, by: "rev", text: "криво" } as Parameters<typeof pr>[4], `t${n}${outcome}${Math.random()}`); }, states: string[] = [];
    await x.run();
    for (let i = 0; i < 3; i++) {
      const other = i + 2;
      await x.does(W, { do: "done", ticket: id, line: `круг ${i}`, links: ["team/site#1", `team/site#${other}`] });
      // сняли и сказали снова — круг всё тот же
      if (how.startsWith("«")) await says(other, "changes");
      await says(other, "merged");
      await says(1, "changes");
      await x.run();
      states.push((await x.get(id)).state);
    }
    expect(states).toEqual(["go", "go", "stuck"]);
  });
  // чьё: десятый круг совета — слова о правке лежали под строкой и набором: набор или строку на время сменили, событие пришло, вернули — оживало прежнее «да», а отказ пропадал
  const MERGE = { text: "правка слита", ask: "pr" }, CLEAN = { text: "0 блокеров", ask: "session" }, J = "site-y1-judge@laptop";
  const shut = (merged: boolean) => () => ({ state: "closed", merged, merged_at: new Date().toISOString(), closed_at: new Date().toISOString() });
  const LINKS = ["team/site#7", "team/site#8"];
  /** что сделали на время; own — строки дела: о правке GitHub уже спросили — или до этой строки ещё не дошли */
  const AWAY = [["уже спрошена", [MERGE, CLEAN]], ["ещё не спрошена", [CLEAN, MERGE]]].flatMap(([when, own]) => ([["добавили коммит", { links: [...LINKS, "team/site@abcdef0"] }, { links: LINKS }], ["убрали её саму", { links: ["team/site#7"] }, { links: LINKS }], ["переписали строку", { ready: [{ ...MERGE, text: "всё слито" }, CLEAN] }, { ready: own }], ["сняли строку", { ready: [CLEAN] }, { ready: own }]] as const).map(([what, away, back]) => [`${what} (${when})`, own as object[], away, back] as const));
  /** Дело с двумя правками сдано, #7 слит, #8 закрыт; смотрит приёмщица. Набор или строку сменили, о #8 пришло событие, вернули как было, и приёмщица сказала «да». */
  const swapped = async (own: object[], away: object, back: object, happens: (x: Site) => Promise<unknown>, before?: (x: Site) => Promise<unknown>) => {
    const x = await moored({ hook: "ci" }), id = await x.does(R, { do: "case", title: "Столб", ready: own });
    x.prs.set(7, shut(true)); x.prs.set(8, shut(false));
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "вот", links: LINKS });
    await x.run();
    expect([(await x.get(id)).who, (await x.get(id)).ready.find((l) => l.ask === "pr")!.word]).toEqual([J, own[0] === MERGE ? "yes" : undefined]);
    await before?.(x);
    await x.does(R, { do: "edit", ticket: id, ...away });
    await x.run();
    await happens(x);
    await x.run();
    await x.does(R, { do: "edit", ticket: id, ...back });
    await x.run();
    x.m.read.length = 0;
    await x.does(J, { do: "done", ticket: id, line: "хорошо" });
    await x.run();
    return { x, id, told: x.m.read.filter((r) => r.to === W).map((r) => r.frame.text).join("\n") };
  };
  const says = (x: Site, outcome: string, o: object = {}) => pr(x.s.env, x.outside, x.s.fleet, "site", { pr: "team/site#8", outcome, by: "rev", ...o } as Parameters<typeof pr>[4], `t${Math.random()}`);
  it.each(AWAY)("на время %s, а #8 тем временем открыли снова: вернули как было — прежнее «да» не ожило", async (_what, own, away, back) => {
    const { x, id } = await swapped(own, away, back, async (x) => { x.prs.delete(8); await says(x, "reopened"); });
    expect([(await x.get(id)).end, (await x.get(id)).ready.find((l) => l.ask === "pr")]).toEqual([undefined, expect.objectContaining({ word: "early", note: expect.stringContaining("team/site#8: открыт") })]);
  });
  it.each(AWAY)("на время %s, а на #8 упали проверки: вернули как было — отказ при ней, и работница его слышит", async (_what, own, away, back) => {
    const { told } = await swapped(own, away, back, (x) => hooked(x.s.env, x.outside, x.s.fleet, { project: "site", name: "ci", links: ["team/site#8"], by: ".hook", text: "упала сборка", trace: "t" }));
    expect(told).toMatch(/Сейчас: строка «правка слита» — «нет»: team\/site#8: упала сборка/);
  });
  it.each(AWAY)("на время %s, а забракованную #8 слили: вернули как было — отказ снят, и дело кончено", async (_what, own, away, back) => {
    const { x, id } = await swapped(own, away, back, async (x) => { x.prs.set(8, shut(true)); await says(x, "merged"); }, (x) => says(x, "changes", { text: "криво" }));
    expect((await x.get(id)).end).toBe("done");
  });
  // чьё: своя вычитка 1 янв. 2027
  it("правка — коммит: слит он уже, но упали проверки — строка отвечает «нет» и об этом; сдали новый — дело кончено", async () => {
    const x = await moored({ hook: "ci", ready: [CLEAN, MERGE] }), id = await x.does(R, { do: "case", title: "Столб" }), red = { project: "site", name: "ci", links: ["team/site@abcdef0"], by: ".hook", text: "упала сборка", trace: "t" };
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "вот", links: ["team/site@abcdef0"] });
    await x.run();
    expect(await hooked(x.s.env, x.outside, x.s.fleet, red)).toEqual({ id });
    await x.does(J, { do: "done", ticket: id, line: "хорошо" });
    await x.run();
    expect(x.m.read.filter((r) => r.to === W).at(-1)!.frame.text).toMatch(/Сейчас: строка «правка слита» — «нет»: team\/site@abcdef0: упала сборка/);
    await x.does(W, { do: "done", ticket: id, line: "починила", links: ["team/site@abcdef1"] });
    await x.run();
    await x.does(J, { do: "done", ticket: id, line: "хорошо" });
    await x.run();
    expect((await x.get(id)).end).toBe("done");
  });
  // чьё: случайная проба 1 янв. 2027
  it.each(["строки о ней и не было", "строку потом сняли"])("правку забраковали, пока дело принимают, а %s: приёмщица слышит сейчас или скажет строка, а работница — со следующей задачей, и один раз", async (how) => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Столб", ready: [CLEAN, ...(how.startsWith("строку") ? [MERGE] : [])] });
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "вот", links: ["team/site#8"] });
    await x.run();
    x.m.read.length = 0;
    await says(x, "changes", { text: "криво" });
    await x.run();
    expect(x.m.read.some((r) => r.to === J && String(r.frame.text).includes("криво"))).toBe(how.startsWith("строки"));
    await x.does(R, { do: "edit", ticket: id, ready: [{ ...CLEAN, text: "без блокеров" }] });
    await x.does(R, { do: "task", ticket: id, title: "и рамку" });
    await x.run();
    expect(x.m.read.filter((r) => r.to === W).map((r) => String(r.frame.text)).filter((t) => t.includes("криво"))).toEqual([expect.stringMatching(/Сейчас: и рамку\. правку не приняли — team\/site#8: .*криво/)]);
  });
  it("отказ ждал строки о правках, а её сняли, пока дело принимают: приёмщица слышит раньше, чем ответит, и ведущая — тоже, по разу; вернули строку — отказ в силе", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Столб", ready: [CLEAN, MERGE] }), heard = (who: string) => x.m.read.filter((r) => r.to === who && String(r.frame.text).includes("криво")).length;
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "вот", links: ["team/site#8"] });
    await x.run();
    await says(x, "changes", { text: "криво" });
    await x.run();
    expect([heard(J), heard(R)]).toEqual([0, 0]);
    await x.does(R, { do: "edit", ticket: id, ready: [CLEAN] });
    for (let i = 0; i < 3; i++) await x.run(Date.now() + 11 * MIN);
    expect([heard(J), heard(R), (await x.get(id)).who]).toEqual([1, 1, J]);
    await x.does(R, { do: "edit", ticket: id, ready: [CLEAN, MERGE] });
    await x.run();
    await x.does(J, { do: "done", ticket: id, line: "хорошо" });
    await x.run();
    expect(heard(W)).toBe(1);
  });
  // чьё: вопрос code, 1 янв. 2027 — мастерская держательнице о слиянии говорит, а работница с названным часом узнавала о нём только в свой час
  it.each([["слит", "merged"], ["закрыт без слияния", "closed"]])("запрос %s, пока дело ещё делают: работница, что ждёт его со своим сроком, узнаёт сразу и один раз", async (word, outcome) => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Столб", ready: [MERGE] });
    await x.run();
    await x.does(W, { do: "say", ticket: id, line: "жду слияния", links: ["team/site#8"], in: "9h", or: "проверю, слит ли" });
    await x.run();
    x.m.read.length = 0;
    await says(x, outcome);
    for (let i = 0; i < 3; i++) await x.run(Date.now() + 11 * MIN);
    expect([x.m.read.filter((r) => r.to === W).map((r) => r.frame.text), (await x.get(id)).who]).toEqual([[expect.stringContaining(`запрос team/site#8 ${word}`)], W]);
  });
  // чьё: приёмка code-triage, 1 янв. 2027
  it("работница сама слила запрос и тут же сдаёт: слово о слиянии сдачу не останавливает", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Столб", ready: [MERGE] });
    await x.run();
    await x.does(W, { do: "say", ticket: id, line: "открыла", links: ["team/site#8"] });
    await x.run();
    x.prs.set(8, shut(true));
    await says(x, "merged");
    expect(await x.act(W, { do: "done", ticket: id, line: "слила" })).toMatchObject({ ok: true });
    await x.run();
    expect((await x.get(id)).end).toBe("done");
  });
  it("правку с отказом вернули делу, когда его уже делают: работница узнаёт об отказе сейчас, один раз", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Столб", ready: [MERGE, CLEAN] }), heard = () => x.m.read.filter((r) => r.to === W && String(r.frame.text).includes("криво")).length;
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "вот", links: LINKS });
    await x.run();
    await x.does(R, { do: "edit", ticket: id, links: ["team/site#7"] });
    await says(x, "changes", { text: "криво" });
    await x.does(R, { do: "task", ticket: id, title: "и рамку" });
    await x.run();
    expect([(await x.get(id)).who, heard()]).toEqual([W, 0]);
    await x.does(R, { do: "edit", ticket: id, links: LINKS });
    for (let i = 0; i < 3; i++) await x.run(Date.now() + 11 * MIN);
    expect(heard()).toBe(1);
  });
  it("запрос закрыли без слияния, и дело встало, а потом его всё же открыли и слили: вставшее идёт дальше само", async () => {
    const x = await moored({ pace: { rounds: 1 }, ready: [MERGE] }), id = await x.does(R, { do: "case", title: "Столб" });
    x.prs.set(8, shut(false));
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "вот", links: ["team/site#8"] });
    await x.run();
    expect((await x.get(id)).state).toBe("stuck");
    x.prs.set(8, shut(true));
    await says(x, "merged");
    await x.run();
    expect((await x.get(id)).end).toBe("done");
  });
  it("каждый круг — новый запрос, и каждый просят поправить: круг засчитан возвратом, сколько бы слов ни сказали; ведущая решила — счёт заново", async () => {
    const x = await moored({ pace: { rounds: 3 }, ready: [MERGE] }), id = await x.does(R, { do: "case", title: "Столб" }), states: string[] = [];
    await x.run();
    for (let i = 1; i <= 5; i++) {
      if (i === 4) { await x.does(R, { do: "task", ticket: id, title: "сделай иначе" }); await x.run(); }
      await x.does(W, { do: "done", ticket: id, line: `круг ${i}`, links: [`team/site#${i}`] });
      for (const text of ["криво", "и ещё раз криво"]) await pr(x.s.env, x.outside, x.s.fleet, "site", { pr: `team/site#${i}`, outcome: "changes", by: "rev", text }, `t${i}${text}`);
      await x.run();
      states.push((await x.get(id)).state);
    }
    expect(states).toEqual(["go", "go", "stuck", "go", "go"]);
  });
  it("упали проверки двух запросов, не названных в делах: у каждого своё дело, повтор — в нём же; ни ключа, ни запроса — сказанное в повторе слышит работница", async () => {
    const x = await moored({ hook: "ci" }), url = await link(x, "ci"), red = (n: number) => hook(x.s, url, { text: `проверки team/site#${n} упали: прогон`, links: [`team/site#${n}`] }), loose = (text: string) => hook(x.s, url, { text });
    for (const n of [5, 6, 5]) { expect((await red(n)).ok).toBe(true); await x.run(); }
    expect((await x.page()).cases.map((c) => c.title)).toEqual(["проверки team/site#5 упали: прогон", "проверки team/site#6 упали: прогон"]);
    for (const text of ["ночная сборка упала", "диск полон\nна втором сервере"]) { expect((await loose(text)).ok).toBe(true); await x.run(); }
    expect(x.m.read.filter((r) => r.to === "site-y3@laptop").map((r) => r.frame.text).join()).toMatch(/ночная сборка упала[^]*диск полон\nна втором сервере/);
  });
  it("событие пришло, пока спрашивали GitHub: его «нет» не затёрто прежним «открыт»", async () => {
    const x = await moored({ ready: [PR], hook: "ci" }), url = await link(x, "ci"), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" }), red = { text: "проверки team/site#7: failure", links: ["team/site#7"] };
    await x.run();
    let asked: Promise<unknown> | undefined;
    x.prs.set(7, () => { asked ??= hook(x.s, url, red); return { state: "open", merged: false }; });
    // ответ «открыт» пишут после события: оно случится прямо перед этой записью
    await x.does(W, { do: "done", ticket: id, line: "готово", links: ["team/site#7"] });
    const { fetch } = x.outside;
    x.outside.fetch = async (...a: Parameters<typeof fetch>) => { const r = await fetch(...a); if (String(a[0]).includes("/pulls/7")) await asked; return r; };
    x.heard();
    await x.run();
    expect(x.heard()).toEqual([{ to: W, text: expect.stringContaining("«нет»: team/site#7: проверки team/site#7: failure") }]);
  });
  // чьё: четвёртый круг совета — дело сменилось между чтением и записью, и событие пропадало: второй раз его не пришлют
  it("дело правят в тот же миг, что приходит событие: оно ложится всё равно — и слова CI, и «Закрывает», и повтор по ключу", async () => {
    const x = await moored({ ready: [PR], hook: "ci" }), url = await link(x, "ci"), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    await x.does(W, { do: "say", ticket: id, links: ["team/site#7"] });
    const texts = async (ticket = id) => (await x.get(ticket)).lines.map((l) => l.text).join("\n"), meanwhile = (line: string) => void (cut.before = () => x.does(W, { do: "say", ticket: id, line }));
    meanwhile("смотрю");
    expect((await hook(x.s, url, { text: "проверки team/site#7: failure", links: ["team/site#7"] })).ok).toBe(true);
    await x.run();
    expect(await texts()).toContain("проверки team/site#7: failure");
    expect(x.heard()).toContainEqual({ to: W, text: expect.stringContaining("проверки team/site#7: failure") });
    meanwhile("чиню");
    expect(await github(x.s, 9, true, "closed", `Закрывает: ${id}`)).toBe(200);
    await x.run();
    expect([(await x.get(id)).links, await texts()]).toEqual([["team/site#7", "team/site#9"], expect.stringContaining("запрос team/site#9 слит")]);
    // дело ключа закрыли, пока ложился повтор: событие — новым делом
    await hook(x.s, url, { text: "диск полон", key: "disk" });
    const was = (await x.page()).cases.find((c) => c.title === "диск полон")!.id;
    cut.before = () => x.s.ask("yard.do", { project: "site", do: "drop", ticket: was, line: "починили" });
    const again = await (await hook(x.s, url, { text: "диск полон снова", key: "disk" })).json<{ id?: string }>();
    await x.run();
    expect([(await x.get(was)).end, again.id === was, (await x.page()).cases.some((c) => c.title === "диск полон снова")]).toEqual(["dropped", false, true]);
  });
  it("сдали как «правки не было», а слитый запрос дело закрывает: слышит ведущая, один раз", async () => {
    const x = await moored({ ready: [PR] }), id = await x.does("root@laptop", { do: "case", title: "Обойти столб" });
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "поправила настройку", links: [] });
    await x.run();
    expect((await x.get(id)).end).toBe("done");
    x.heard();
    for (let i = 0; i < 2; i++) { expect(await github(x.s, 9, true, "closed", `Закрывает: ${id}`)).toBe(200); await x.run(); }
    expect(x.heard()).toEqual([{ to: "root@laptop", text: expect.stringContaining("сдали как «правки не было», а запрос team/site#9 его закрывает") }]);
  });

  it("ожидание себе со ссылкой на запрос: слит — будят раньше часа и напоминают, что было на срок", async () => {
    const x = await moored({}, [session("a@laptop", 5)]);
    await x.does("a@laptop", { do: "task", to: "a@laptop", title: "жду слияния", in: "9h", or: "выложу", links: ["team/site#7"] });
    await x.run();
    expect(x.heard()).toEqual([]);
    expect(await github(x.s, 7, true)).toBe(200);
    await x.run();
    expect(x.heard()).toEqual([{ to: "a@laptop", text: expect.stringMatching(/team\/site#7 слит.*на срок было: выложу/) }]);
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
