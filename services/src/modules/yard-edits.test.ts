// Правка и сказанное о ней: что говорят GitHub, ревью и CI — строке «готово», работнице, ведущей и той, кто ждёт (page/d-workshop-lead).
// чьё: 5 — дизайн, принятый словом «делай»; остальное — круги совета и случайная проба, названы у тестов.
import { afterEach, describe, expect, it, vi } from "vitest";
import { github, hook } from "../../test/coders.ts";
import { atWrite, ciFailed, cut, FILE, MIN, moored, read, review, session, shut, type Site, YURI } from "../../test/yard.ts";
import { hooked } from "./work/contract.ts";

afterEach(() => void vi.useRealTimers());
const R = "root@laptop", W = "site-y1@laptop", J = "site-y1-judge@laptop";
const PR = { text: "правка слита", ask: "pr", code: true }, MERGE = { text: "правка слита", ask: "pr" }, CLEAN = { text: "0 блокеров", ask: "session" };
const link = async (x: Site, name: string) => x.need<{ url: string }>(await x.s.ask("hook.url", { project: "site", name })).url;

describe("слова GitHub, ревью и CI", () => {
  it("эталон 5 · упали проверки запроса — работнику сразу: и до сдачи, и после неё — строка отвечает «нет»", async () => {
    const x = await moored({ ready: [PR], hook: "ci" }), url = await link(x, "ci"), red = { text: "проверки team/site#7: failure\nжурнал", links: ["team/site#7"] };
    const id = await x.does(R, { do: "case", title: "Обойти столб" });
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
    const id = await x.does(R, { do: "case", title: "Обойти столб" });
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "готово", links: ["team/site#7"] });
    await x.run();
    expect(await x.get(id)).toMatchObject({ state: "wait", step: expect.stringContaining("team/site#7: открыт") });
    for (const n of [7, 9]) x.prs.set(n, shut(true));
    expect(await github(x.s, 9, true, "closed", `Закрывает: ${id}`)).toBe(200);
    await x.run();
    expect((await x.get(id)).links).toEqual(["team/site#7", "team/site#9"]);
    expect(await x.get(id)).toMatchObject({ end: "done" });
  });

  // чьё: приёмка запроса, 31 дек. 2026 — кто заметит правку, сданную как «правки не было»
  // чьё: своя вычитка 1 янв. 2027 — строку о правке до конца приёмки не спрашивали, и упавшие проверки ложились только в хронологию
  it("проверки упали, пока идёт приёмка: она кончается «да», и работнику — круг со словами CI; запрос слили — строку спрашивают заново", async () => {
    const x = await moored({ ready: [{ text: "0 блокеров", ask: "session" }, PR], hook: "ci" }), url = await link(x, "ci"), id = await x.does(R, { do: "case", title: "Обойти столб" });
    await x.run();
    x.prs.set(7, () => ({ state: "open", merged: false }));
    const sends = async () => { await x.does(W, { do: "done", ticket: id, line: "готово", links: ["team/site#7"] }); await x.run(); x.heard(); await hook(x.s, url, { text: "проверки team/site#7: failure", links: ["team/site#7"] }); await x.run(); };
    await sends();
    await x.does(J, { do: "done", ticket: id });
    await x.run();
    expect(x.heard()).toEqual([{ to: W, text: expect.stringContaining("«нет»: team/site#7: проверки team/site#7: failure") }]);
    await sends();
    x.prs.set(7, shut(true));
    await github(x.s, 7, true);
    await x.does(J, { do: "done", ticket: id });
    await x.run();
    expect((await x.get(id)).end).toBe("done");
  });
  // чьё: случайная проба 1 янв. 2027 — слова CI пропадали, когда «нет» сказала и приёмщица или свои слова дала ведущая
  it("«нет» говорят и приёмщица, и CI, и ревью, а ведущая добавила своё: работница слышит всё разом, одним кругом", async () => {
    const x = await moored({ ready: [{ text: "0 блокеров", ask: "session" }, PR], hook: "ci" }), url = await link(x, "ci"), id = await x.does(R, { do: "case", title: "Обойти столб" });
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "готово", links: ["team/site#7"] });
    await x.run();
    for (const text of ["проверки team/site#7: failure", "ревью просит тест"]) await hook(x.s, url, { text, links: ["team/site#7"] });
    await x.does(J, { do: "done", ticket: id, no: true, line: "столб стоит" });
    // и добавила раньше, чем задачу отвезли: новая несёт и прежнее
    x.broken.set("notice", "Host обновляется");
    for (const title of ["обходи справа", "обходи слева"]) { await x.does(R, { do: "task", ticket: id, title }); await x.run(); }
    x.broken.clear();
    x.heard();
    await x.run(Date.now() + 7 * MIN);
    expect(x.heard().filter((h) => h.to === W)).toEqual([{ to: W, text: expect.stringMatching(/обходи справа[^]*столб стоит[^]*failure[^]*ревью просит тест[^]*обходи слева/) }]);
  });
  // чьё: случайная проба 1 янв. 2027
  it("у дела две правки: слили одну — сказанное о ней снято целиком, а слова ревью о другой доходят; номер сверяют весь: #7 — не #70", async () => {
    const x = await moored({ ready: [{ text: "0 блокеров", ask: "session" }, PR] }), id = await x.does(R, { do: "case", title: "Обойти столб" });
    const judged = async () => { await x.does(J, { do: "done", ticket: id }); await x.run(); };
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "готово", links: ["team/site#7", "team/site#70"] });
    await x.run();
    await review(x, 70, "changes", "нужен тест;\nи имя");
    await review(x, 7, "changes", "почини вход; и выход");
    await review(x, 7, "merged");
    x.heard();
    await judged();
    const [heard] = x.heard();
    expect(heard).toEqual({ to: W, text: expect.stringMatching(/«правка слита» — «нет»: .*site#70: ревью просит правок.*нужен тест; · и имя/) });
    expect(heard!.text).not.toMatch(/почини вход|и выход/);
    for (const n of [7, 70]) x.prs.set(n, shut(true));
    await x.does(W, { do: "done", ticket: id, line: "добавила тест" });
    await x.run();
    await review(x, 70, "changes", "ещё одно; и ещё");
    await review(x, 70, "merged");
    await judged();
    expect((await x.get(id)).end).toBe("done");
  });
  it("судят замысел, а о правке ревью уже просит исправить: замысел вернули — работница слышит о том и о другом", async () => {
    const x = await moored({ ready: [{ text: "замысел принят", ask: "session", plan: true }, PR] }), id = await x.does(R, { do: "case", title: "Обойти столб" });
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "обойду справа", links: ["team/site#7"] });
    await x.run();
    await review(x, 7, "changes", "нужен тест");
    x.heard();
    await x.does(J, { do: "done", ticket: id, no: true, line: "слева короче" });
    await x.run();
    expect(x.heard()).toEqual([{ to: W, text: expect.stringMatching(/«замысел принят» — «нет»: слева короче.*«правка слита» — «нет»: .*нужен тест/) }]);
  });
  // чьё: чтение совета 1 янв. 2027 — под одним ключом адреса о втором запросе не узнавал никто
  // чьё: девятый круг совета — #8 закрыли, «да»; открыли снова, пока смотрела приёмщица, — дело кончалось по прежнему «да»
  it.each([["открыли снова", "reopened", "wait"], ["забраковало ревью", "changes", "go"], ["на нём упали проверки", "ci", "go"]] as const)("слитый запрос, уже засчитанный, %s: «да» больше не в счёт, и дело по нему не кончится", async (_what, outcome, state) => {
    const x = await moored({ hook: "ci", ready: [MERGE, CLEAN] }), id = await x.does(R, { do: "case", title: "Столб" });
    x.prs.set(7, shut(true)); x.prs.set(8, shut(false));
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "вот", links: ["team/site#7", "team/site#8"] });
    await x.run();
    expect(await x.get(id)).toMatchObject({ state: "go", stage: "judge", ready: [{ word: "yes" }, {}] });
    if (outcome === "reopened") x.prs.delete(8);
    if (outcome === "ci") await ciFailed(x, "team/site#8");
    else await review(x, 8, outcome, "упала сборка");
    await x.does(J, { do: "done", ticket: id, line: "хорошо" });
    await x.run();
    expect((await x.get(id)).state).toBe(state);
    if (outcome !== "reopened") expect(x.m.read.filter((r) => r.to === W).at(-1)!.frame.text).toMatch(/Сейчас: строка «правка слита» — «нет»: team\/site#8: .*упала сборка/);
    else { x.prs.set(8, shut(true)); await review(x, 8, "merged"); await x.run(); }
    expect((await x.get(id)).end).toBe(outcome === "reopened" ? "done" : undefined);
  });
  it.each(["одно событие", "событие за событием"])("запрос открыли снова, пока GitHub ещё отвечал «закрыт», — %s: летящий ответ его не перекрывает", async (many) => {
    const x = await moored({ ready: [MERGE] }), id = await x.does(R, { do: "case", title: "Столб" });
    let asked = 0;
    await x.run();
    x.prs.set(7, shut(true));
    // первый раз ссылку сверяет сама сдача. Дальше — строка: ответ уже ушёл от GitHub, а к записям ещё не дошёл, и в эту секунду запрос открыли
    x.prs.set(8, () => { const k = asked++; if (k > (many === "одно событие" ? 1 : 2)) return { state: "open", merged: false }; if (k) cut.before = () => review(x, 8, "reopened"); return shut(true)(); });
    await x.does(W, { do: "done", ticket: id, line: "вот", links: ["team/site#7", "team/site#8"] });
    await x.run();
    expect([(await x.get(id)).state, (await x.get(id)).ready[0]]).toEqual(["wait", expect.objectContaining({ word: "early", note: expect.stringContaining("открыт") })]);
  });
  // чьё: девятый круг совета — память у всех правок строки была общая: двенадцать слов об одной вытесняли «нет» о другой, а снятое последнее «нет» обнуляло круги
  it("сколько бы ни сказали об одной правке, «нет» о другой не вытеснить: первую слили — о второй работница слышит", async () => {
    const x = await moored({ hook: "ci", ready: [CLEAN, MERGE] }), id = await x.does(R, { do: "case", title: "Столб" }), ci = (n: number, text: string) => ciFailed(x, `team/site#${n}`, text);
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "вот", links: ["team/site#7", "team/site#8"] });
    await x.run();
    await ci(8, "упала сборка восьмого");
    for (let i = 1; i <= 14; i++) await ci(7, `упал тест ${i}`);
    expect((await x.get(id)).ready[1]!.note!.split("\n")).toEqual([...Array.from({ length: 12 }, (_, i) => `team/site#7: упал тест ${i + 3}`), "team/site#8: упала сборка восьмого"]);
    x.prs.set(7, shut(true));
    await review(x, 7, "merged");
    await x.does(J, { do: "done", ticket: id, line: "хорошо" });
    await x.run();
    expect(x.m.read.filter((r) => r.to === W).at(-1)!.frame.text).toMatch(/Сейчас: строка «правка слита» — «нет»: team\/site#8: упала сборка восьмого\. Исправь/);
  });
  it.each(["между кругами слили другую", "«нет» сняли в том же круге"])("ревью просит правок раз за разом, %s: круги считают верно, и решает ведущая", async (how) => {
    const x = await moored({ pace: { rounds: 3 }, ready: [MERGE] }), id = await x.does(R, { do: "case", title: "Столб" }), states: string[] = [];
    await x.run();
    for (let i = 0; i < 3; i++) {
      const other = i + 2;
      await x.does(W, { do: "done", ticket: id, line: `круг ${i}`, links: ["team/site#1", `team/site#${other}`] });
      // сняли и сказали снова — круг всё тот же
      if (how.startsWith("«")) await review(x, other, "changes", "криво");
      await review(x, other, "merged");
      await review(x, 1, "changes", "криво");
      await x.run();
      states.push((await x.get(id)).state);
    }
    expect(states).toEqual(["go", "go", "stuck"]);
  });
  // чьё: своя вычитка 1 янв. 2027
  it("правка — коммит: слит он уже, но упали проверки — строка отвечает «нет» и об этом; сдали новый — дело кончено", async () => {
    const x = await moored({ hook: "ci", ready: [CLEAN, MERGE] }), id = await x.does(R, { do: "case", title: "Столб" });
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "вот", links: ["team/site@abcdef0"] });
    await x.run();
    expect(await ciFailed(x, "team/site@abcdef0")).toEqual({ id });
    await x.does(J, { do: "done", ticket: id, line: "хорошо" });
    await x.run();
    expect(x.m.read.filter((r) => r.to === W).at(-1)!.frame.text).toMatch(/Сейчас: строка «правка слита» — «нет»: team\/site@abcdef0: упала сборка/);
    await x.does(W, { do: "done", ticket: id, line: "починила", links: ["team/site@abcdef1"] });
    await x.run();
    await x.does(J, { do: "done", ticket: id, line: "хорошо" });
    await x.run();
    expect((await x.get(id)).end).toBe("done");
  });
  // чьё: вопрос code, 1 янв. 2027 — мастерская держательнице о слиянии говорит, а работница с названным часом узнавала о нём только в свой час
  it.each([["слит", "merged"], ["закрыт без слияния", "closed"]] as const)("запрос %s, пока дело ещё делают: работница, что ждёт его со своим сроком, узнаёт сразу и один раз", async (word, outcome) => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Столб", ready: [MERGE] });
    await x.run();
    await x.does(W, { do: "say", ticket: id, line: "жду слияния", links: ["team/site#8"], in: "9h", or: "проверю, слит ли" });
    await x.run();
    x.m.read.length = 0;
    await review(x, 8, outcome);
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
    await review(x, 8, "merged");
    expect(await x.act(W, { do: "done", ticket: id, line: "слила" })).toMatchObject({ ok: true });
    await x.run();
    expect((await x.get(id)).end).toBe("done");
  });
  it("запрос закрыли без слияния, и дело встало, а потом его всё же открыли и слили: вставшее идёт дальше само", async () => {
    const x = await moored({ pace: { rounds: 1 }, ready: [MERGE] }), id = await x.does(R, { do: "case", title: "Столб" });
    x.prs.set(8, shut(false));
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "вот", links: ["team/site#8"] });
    await x.run();
    expect((await x.get(id)).state).toBe("stuck");
    x.prs.set(8, shut(true));
    await review(x, 8, "merged");
    await x.run();
    expect((await x.get(id)).end).toBe("done");
  });
  it("каждый круг — новый запрос, и каждый просят поправить: круг засчитан возвратом, сколько бы слов ни сказали; ведущая решила — счёт заново", async () => {
    const x = await moored({ pace: { rounds: 3 }, ready: [MERGE] }), id = await x.does(R, { do: "case", title: "Столб" }), states: string[] = [];
    await x.run();
    for (let i = 1; i <= 5; i++) {
      if (i === 4) { await x.does(R, { do: "task", ticket: id, title: "сделай иначе" }); await x.run(); }
      await x.does(W, { do: "done", ticket: id, line: `круг ${i}`, links: [`team/site#${i}`] });
      for (const text of ["криво", "и ещё раз криво"]) await review(x, i, "changes", text);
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
    const x = await moored({ ready: [PR], hook: "ci" }), url = await link(x, "ci"), id = await x.does(R, { do: "case", title: "Обойти столб" }), red = { text: "проверки team/site#7: failure", links: ["team/site#7"] };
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
    const x = await moored({ ready: [PR], hook: "ci" }), url = await link(x, "ci"), id = await x.does(R, { do: "case", title: "Обойти столб" });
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
  // чьё: двенадцатый круг совета, 1 янв. 2027, 131 — слова ложились в закрытый дубль, и не слышал их никто
  it.each(["ревью", "CI"])("%s говорит о правке, а дело в этот миг сливают — и то, с которым слили, тоже, или правка названа у обоих: слышит работница основного, один раз", async (who) => {
    for (const both of [false, true]) {
      const x = await moored({ hook: "ci" }), [main, next, dup] = [await x.does(R, { do: "case", title: "Банк" }), await x.does(R, { do: "case", title: "Касса" }), await x.does(R, { do: "case", title: "Счёт", ready: [CLEAN, PR] })];
      await x.run();
      if (both) await x.does(R, { do: "edit", ticket: main, links: ["team/site#7"] });
      await x.does(`${dup}@laptop`, { do: "done", ticket: dup, line: "готово", links: ["team/site#7"] });
      await x.run();
      x.heard();
      // правка названа у обоих — сливают, когда основное уже записали
      const hit = atWrite(both ? 1 : 0, async () => { await x.does(R, { do: "drop", ticket: dup, into: both ? main : next, line: "одна причина" }); if (!both) await x.does(R, { do: "drop", ticket: next, into: main, line: "одна причина" }); });
      const said = who === "CI" ? await ciFailed(x, "team/site#7", "исправь комиссию") : await review(x, 7, "changes", "исправь комиссию");
      expect(hit()).toBe(true);
      if (who === "CI") expect(said).toEqual({ id: main });
      await x.run();
      const heard = x.heard().filter((h) => h.text.includes("исправь комиссию")), lines = (await x.get(main)).lines.filter((l) => !l.text.startsWith("(") && l.text.includes("исправь комиссию"));
      expect([heard.map((h) => h.to), lines.length, (await x.page()).cases.filter((c) => c.title.includes("исправь")).length]).toEqual([[W], 1, 0]);
    }
  });
  it("запрос слит или событие ключа повторилось, а дело в этот миг сливают: исход и слова — у основного, по разу, и нового дела нет", async () => {
    const x = await moored({ hook: "ci" }), url = await link(x, "ci"), main = await x.does(R, { do: "case", title: "Банк", ready: [PR] });
    const during = async (at: number, dup: string, happens: () => Promise<unknown>) => { const hit = atWrite(at, () => x.does(R, { do: "drop", ticket: dup, into: main, line: "одна причина" })); await happens(); expect(hit()).toBe(true); };
    await during(0, await x.does(R, { do: "case", title: "Счёт", links: ["team/site#7"] }), () => review(x, 7, "merged"));
    const { id: disk } = await (await hook(x.s, url, { text: "диск полон", key: "disk" })).json<{ id: string }>();
    // первая запись ищет дело ключа, вторая — в нём
    await during(1, disk, () => hook(x.s, url, { text: "диск полон снова", key: "disk" }));
    await x.run();
    const c = await x.get(main), own = c.lines.filter((l) => !l.text.startsWith("(")).map((l) => l.text);
    expect([own.filter((t) => t.startsWith("запрос team/site#7 слит")).length, own.filter((t) => t.includes("снова — диск полон снова")).length, (await x.page()).cases.length]).toEqual([1, 1, 3]);
    expect(read(x, W)).toContain("диск полон снова");
  });
  // чьё: code-triage, 1 янв. 2027, по чтению — пропускали дело целиком, а второй правки у него при первой записи ещё не было
  it("упали проверки двух правок двух дел, первому уже записали, и тут второе влили в него: отказ о второй правке — тоже у него", async () => {
    const x = await moored({ hook: "ci" }), [main, dup] = [await x.does(R, { do: "case", title: "Банк", links: ["team/site#7"] }), await x.does(R, { do: "case", title: "Счёт", links: ["team/site#8"] })];
    await x.run();
    x.heard();
    const hit = atWrite(1, () => x.does(R, { do: "drop", ticket: dup, into: main, line: "одна причина" }));
    await hooked(x.s.env, x.outside, x.s.fleet, { project: "site", name: "ci", links: ["team/site#7", "team/site#8"], by: ".hook", text: "упала сборка", trace: "t9" });
    expect(hit()).toBe(true);
    expect((await x.db().all<{ n: number; row: string }>("SELECT n, row FROM answers WHERE row LIKE '✕ %' ORDER BY n, row")).filter((a) => `site-y${a.n}` === main).map((a) => a.row)).toEqual(["✕ team/site#7", "✕ team/site#8"]);
    await x.run();
    expect(x.heard().filter((h) => h.to === W).map((h) => h.text).join()).toContain("team/site#8: упала сборка");
  });
  // чьё: случайная проба 1 янв. 2027 — ревью слышали приёмщица и ведущая, работница о нём не знала, а её сдача его гасила
  it.each([["вернули, пока она делает", false], ["вернули, когда она уже сдала", true]])("отказ о правке слышали приёмщица и ведущая, а ссылку на время сняли: %s — работница его слышит, и до того он в силе", async (_when, handed) => {
    const x = await moored({ ready: [CLEAN] }), id = await x.does(R, { do: "case", title: "Дверь" }), WHY = "петля скрипит", links = (l: string[]) => x.does(R, { do: "edit", ticket: id, links: l }), times = (who: string) => read(x, who).split(WHY).length - 1;
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "готово", links: ["team/site#7"] });
    await x.run();
    await review(x, 7, "changes", WHY);
    await x.run();
    expect([times(J), times(R), times(W)]).toEqual([1, 1, 0]);
    await links([]);
    await x.does(R, { do: "task", ticket: id, line: "покрась" });
    await x.run();
    if (handed) { await x.does(W, { do: "done", ticket: id, line: "покрасила", links: [] }); await x.run(); }
    expect(times(W)).toBe(0);
    await links(["team/site#7"]);
    if (handed) await x.does(R, { do: "task", ticket: id, line: "смажь" });
    await x.run();
    expect([times(W), times(R)]).toEqual([1, 1]);
    // услышала и сдала — он погашен: следующая задача о нём молчит
    await x.does(W, { do: "done", ticket: id, line: "смазала" });
    await x.does(R, { do: "task", ticket: id, line: "ещё слой" });
    await x.run();
    expect([times(W), read(x, W).includes("ещё слой")]).toEqual([1, true]);
  });
  // чьё: двенадцатый круг совета, «потом» Opus — услышанным он гаснет со следующей сдачей
  it("правку просят исправить, а сказать некому — ни работницы, ни приёмщицы, ни ведущей: отказ лежит неуслышанным", async () => {
    const x = await moored({ hook: "ci" }), id = await x.does(R, { do: "case", title: "Обойти столб", ready: [{ text: "вид понравился", ask: "human" }] });
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "готово", links: ["team/site@abcdef0"] });
    await x.run();
    const since = async () => (await x.db().all<{ since: number }>("SELECT since FROM answers WHERE row = '✕ team/site@abcdef0'")).map((a) => a.since === 0);
    x.s.state.projects[0]!.root = undefined;
    await ciFailed(x, "team/site@abcdef0");
    expect(await since()).toEqual([true]);
  });
  // чьё: двенадцатый круг совета, 137 — ложное «готово»
  it.each([0, 1])("слитый запрос закрывает дело, а его в этот миг сливают: правка — у основного, и строку о коде спросят; обращений к записям до слияния — %i", async (at) => {
    const x = await moored({ ready: [{ ...CLEAN, code: true }] }), main = await x.does(R, { do: "case", title: "Банк" }), dup = await x.does(R, { do: "case", title: "Счёт" });
    await x.run();
    const hit = atWrite(at, () => x.does(R, { do: "drop", ticket: dup, into: main, line: "одна причина" }));
    await review(x, 7, "merged", "", `Закрывает: ${dup}`);
    expect(hit()).toBe(true);
    await x.run();
    await x.does(W, { do: "done", ticket: main, line: "готово", links: [] });
    await x.run();
    const c = await x.get(main);
    expect([c.links, c.end, c.tasks.at(-1)!.kind]).toEqual([["team/site#7"], undefined, "judge"]);
  });
  it("сдали как «правки не было», а слитый запрос дело закрывает: слышит ведущая, один раз", async () => {
    const x = await moored({ ready: [PR] }), id = await x.does(R, { do: "case", title: "Обойти столб" });
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "поправила настройку", links: [] });
    await x.run();
    expect((await x.get(id)).end).toBe("done");
    x.heard();
    for (let i = 0; i < 2; i++) { expect(await github(x.s, 9, true, "closed", `Закрывает: ${id}`)).toBe(200); await x.run(); }
    expect(x.heard()).toEqual([{ to: R, text: expect.stringContaining("сдали как «правки не было», а запрос team/site#9 его закрывает") }]);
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
  // чьё: одиннадцатый круг совета — счёт кругов обнуляли не все решения ведущей, которые обещала таблица
  it.each(["спросила человека", "влила дубль"])("ведущая %s, пока дело делают: это её решение, и круги считают заново", async (how) => {
    const x = await moored({ pace: { rounds: 2 }, ready: [MERGE] }), id = await x.does(R, { do: "case", title: "Столб" }), hands = async () => { await x.does(W, { do: "done", ticket: id, line: "вот", links: ["team/site#8"] }); await x.run(); return (await x.get(id)).state; };
    x.prs.set(8, shut(false));
    await x.run();
    expect(await hands()).toBe("go");
    if (how.startsWith("спросила")) { await x.does(R, { do: "task", ticket: id, to: "human", title: "Серый?", in: "2h", or: "серый" }); await x.run(); x.need(await x.answers(id, "да")); }
    else await x.does(R, { do: "drop", ticket: await x.does(R, { do: "case", title: "Ещё столб", in: "9h" }), into: id, line: "одно" });
    await x.run();
    expect([await hands(), await hands()]).toEqual(["go", "stuck"]);
  });
  // чьё: своя вычитка 1 янв. 2027
  it("работница услышать об отказе не успела — её не стало, а хронология с тех пор выросла: следующая слышит его со своей задачей", async () => {
    const x = await moored({ hook: "ci" }), id = await x.does(R, { do: "case", title: "Столб", ready: [MERGE] });
    await x.run();
    await x.does(W, { do: "say", ticket: id, line: "открыла", links: ["team/site#8"] });
    await ciFailed(x, "team/site#8");
    x.m.answer({ type: "session.remove", id: "d", to: W, from: YURI });
    for (let i = 0; i < 14; i++) await x.does(R, { do: "edit", ticket: id, pace: { rounds: 2 + i } });
    await x.run(Date.now() + 10 * MIN);
    await x.does(R, { do: "task", ticket: id, title: "продолжай" });
    await x.run();
    expect([(await x.get(id)).who, read(x, W).split("упала сборка").length]).toEqual([W, 2]);
  });
  // чьё: одиннадцатый круг совета, B3
  it.each(["делают", "сдано"])("дубль, чью правку забраковали, влили в дело, которое %s: работница основного слышит отказ целиком", async (when) => {
    const x = await moored({ hook: "ci" }), id = await x.does(R, { do: "case", title: "Столб", ready: [CLEAN] }), dup = await x.does(R, { do: "case", title: "Столб мешает", ready: [CLEAN] });
    await x.run();
    await x.does(`${dup}@laptop`, { do: "done", ticket: dup, line: "вот", links: ["team/site#8"] });
    await x.run();
    await ciFailed(x, "team/site#8", `упал тест\n${"шаг журнала\n".repeat(20)}угол не обойдён`);
    if (when === "сдано") await x.does(W, { do: "done", ticket: id, line: "вот", links: [] });
    await x.run();
    await x.does(R, { do: "drop", ticket: dup, into: id, line: "одно" });
    await x.run();
    expect([(await x.get(id)).who, read(x, W).split("угол не обойдён").length]).toEqual([W, 2]);
  });
});

// чьё: слово владельца 2 янв. 2027 (y90) — мелочь ждала живой меры наравне с большой переделкой
describe("мелкое дело — без строк цели", () => {
  const SMALL = { ...MERGE, only: true }, GOAL = { ready: [{ ...CLEAN, code: true }, PR, { text: "сутки без жалоб", ask: "human" }] };
  const rows = async (x: Site, id: string) => (await x.get(id)).ready.map((l) => l.text);

  it("кончается слиянием правки: ни приёмки, ни вопроса человеку; сняли признак — строки цели вернулись", async () => {
    const x = await moored(GOAL), id = await x.does(R, { do: "case", title: "Опечатка", ready: [SMALL] }), other = await x.does(R, { do: "case", title: "Кнопка", ready: [SMALL] });
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "исправила", links: ["team/site#7"] });
    await x.run();
    expect([x.row(J), (await x.get(id)).ready]).toEqual([undefined, [expect.objectContaining({ ...SMALL, word: "early" })]]);
    x.prs.set(7, () => ({ state: "closed", merged: true, merged_at: new Date().toISOString() }));
    await x.run(Date.now() + 40 * MIN);
    expect((await x.get(id)).end).toBe("done");
    await x.does(R, { do: "edit", ticket: other, ready: [MERGE] });
    expect(await rows(x, other)).toEqual(["сутки без жалоб", "правка слита"]);
  });
  it("слили с обычным — обычное мелким не стало; влили обычное в мелкое — его условия перешли", async () => {
    const x = await moored(GOAL), open = (title: string, ready: object[] = []) => x.does(R, { do: "case", title, in: "9h", ready });
    const [big, small, tiny, whole] = [await open("Крыльцо"), await open("Ступени", [SMALL]), await open("Перила", [SMALL]), await open("Забор")];
    await x.does(R, { do: "drop", ticket: small, into: big, line: "одна причина" });
    await x.does(R, { do: "drop", ticket: whole, into: tiny, line: "одна причина" });
    // мелкого больше нет ни там, ни там: назвали правку — спросят и приёмку цели
    expect([await rows(x, big), await rows(x, tiny)]).toEqual(Array(2).fill(["сутки без жалоб", "правка слита"]));
    await x.does(R, { do: "edit", ticket: tiny, links: ["team/site#7"] });
    expect((await rows(x, tiny)).sort()).toEqual(["0 блокеров", "правка слита", "сутки без жалоб"]);
  });
  it("у строки цели признака не бывает: снимать ей нечего", async () => {
    const x = await moored();
    x.repo.files[FILE] = JSON.stringify({ project: "site", ready: [SMALL] });
    expect(await x.apply()).toMatchObject({ ok: false, error: "bad_yard", why: expect.stringContaining("only") });
  });
});
