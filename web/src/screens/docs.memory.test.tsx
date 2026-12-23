/// <reference types="node" />
// Эталоны экрана «Документы»: он читает память проекта — записи папки в git — у службы памяти; слово человека, текст, журнал и поиск
// идут туда же. Мок флота: проект Switchboard; у проекта «Сайт» папки в git нет.
import { CallError, peopleList, projectBook, projectGrep, projectLog, projectSay, projectText, workDictionary, type OutputOf } from "@sb/protocol";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Route, useParams } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

import * as apiModule from "../api.ts";
import { reads } from "../reads.ts";
import { getLocal, setLocal } from "../lib/local.ts";
import type { Mock } from "../mock/fleet.ts";
import { Conversation } from "../session/Conversation.tsx";
import { shownOf } from "./docs/book.ts";
// Markdown ленты экран грузит лениво: модуль в кэше заранее — отрисованный текст встаёт по сигналу, а не по времени загрузки
import "../session/Markdown.tsx";
import { at, called, docs, frameOf, one } from "../test-docs.tsx";
import { fleetDown, fleetUp } from "../test-fleet.tsx";

let mock: Mock;
const Talk = () => <Conversation callsign={useParams().callsign!} />;
const inTree = (id: string) => one(`nav.ttree [data-page="${id}"]`);
const book = () => waitFor(() => apiModule.api.call(projectBook, { project: "sb" }));

beforeEach(async () => void (mock = await fleetUp("sample")));
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

describe("память проекта на экране", () => {
  it("1 · записи папки проекта и общей папки флота — один список: имя, занятое проектом, у общей папки не встаёт; секции и связи — своей записи", () => {
    // чьё: сайт записей — по адресу отвечает запись папки проекта раньше общей; на экране так же
    const doc = (id: string) => ({ id, place: "", kind: "rules", title: id, state: "ok" as const });
    const part = (id: string, of: string) => ({ id, name: id, doc: of, place: "", title: id, text: id, state: "ask" as const });
    const got = shownOf({
      docs: [{ ...doc("rules"), shared: true }, { ...doc("common"), shared: true }, doc("moved"), doc("rules")],
      parts: [part("a", "moved"), { ...part("b", "rules"), shared: true }, part("c", "rules"), { ...part("d", "common"), shared: true }],
      refs: [{ from: "moved", to: "page/rules" }, { from: "rules", to: "page/moved", shared: true }],
      agreed: 0,
    });
    expect(got.rows.map((r) => [r.id, r.shared ?? false])).toEqual([["moved", false], ["rules", false], ["common", true]]);
    expect(got.said.map((s) => s.id)).toEqual(["a", "c", "d"]);
    expect(got.refs).toEqual([{ from: "moved", to: "page/rules" }]);
  });

  it("2 · экран: в структуре — записи проекта и общей папки флота, запись места — под своим местом; у проекта без папки в git память не спрашивается", async () => {
    // чьё: код — память есть у проекта, чья запись называет папку
    const spy = vi.spyOn(apiModule.api, "call");
    docs("/docs/sb/at");
    await waitFor(() => expect(inTree("d-memory")).toBeTruthy());
    for (const id of ["move-plan", "fleet-writing", "charter"]) expect(inTree(id), id).toBeTruthy();
    fireEvent.click(one('nav.ttree [data-place="services"] .tchev')!);
    await waitFor(() => expect(inTree("services-rules")).toBeTruthy());
    expect(called(spy, projectBook)).toEqual([{ project: "sb" }]);
    // запись с ждущими секциями несёт знак
    expect(inTree("d-memory")!.querySelector(".tmark.ask")).toBeTruthy();
    cleanup();
    spy.mockClear();
    docs("/docs/site/at");
    await waitFor(() => expect(one(".tmain .hole")?.textContent).toBe("У проекта нет папки памяти."));
    expect(called(spy, projectBook)).toEqual([]);
    expect(called(spy, projectLog)).toEqual([]);
  });

  // чьё: приёмка хозяйки доски «Уборка», 22 дек. — пока список проектов не пришёл, о папке памяти говорить рано
  it("список проектов ещё идёт — строки «нет папки памяти» нет; пришёл — она на экране", async () => {
    const real = apiModule.api.call.bind(apiModule.api);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: unknown, input: unknown) => { if (def === peopleList) await held; return real(def as never, input as never); }) as never);
    docs("/docs/site/at");
    await waitFor(() => expect(reads.getQueryState([workDictionary.name, { project: "site" }])?.status).toBe("success"));
    expect(document.body.textContent).not.toContain("нет папки памяти");
    await act(async () => release());
    await waitFor(() => expect(one(".tmain .hole")?.textContent).toBe("У проекта нет папки памяти."));
  });

  // чьё: закреплённая секция «слово по ссылке на сообщение»: «в журнале остаются слова дословно и разговор, в котором человек их сказал»
  it("строка журнала со словом человека ведёт в разговор, где слово сказано, а не в разговор пишущей сессии", async () => {
    const real = apiModule.api.call.bind(apiModule.api) as (def: unknown, input: unknown) => Promise<any>;
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: unknown, input: unknown) => {
      const got = await real(def, input);
      const line = { id: "c1:d-memory#word-is-commit:yes", at: 1, doc: "d-memory", part: "d-memory#word-is-commit", who: "~yuri@example.com", what: "yes", text: "Слово — коммит", words: "да", session: "deploy@server", said: { session: "docs@laptop", id: "m-7" } };
      return def === projectLog ? { ...got, log: [line] } : got;
    }) as never);
    docs("/docs/sb/page/d-memory");
    fireEvent.click(await screen.findByRole("tab", { name: "Связи и журнал" }));
    await waitFor(() => expect(one(".jrow .gwhere[data-talk]")?.dataset.talk).toBe("docs@laptop"));
  });

  it("3 · «Да» секции на странице записи — запрос слова памяти; после «Да» рамка страницы перечитана и секция закреплена", async () => {
    // чьё: тикет шага и заметка приёмки — части записи лежат в разметке страницы: свежей её делает перезагрузка рамки по коммиту записи
    const spy = vi.spyOn(apiModule.api, "call");
    docs("/docs/sb/page/d-memory");
    const p = await frameOf("iframe.siteframe");
    const before = (await book()).docs.find((d) => d.id === "d-memory")!.hash;
    // страница называет секцию её именем в файле
    p.post({ sb: "word", id: "word-is-commit", word: "yes" });
    await waitFor(() => expect(called(spy, projectSay)).toHaveLength(1));
    expect(called(spy, projectSay)[0]).toEqual({ project: "sb", says: [{ record: "d-memory", section: "word-is-commit", word: "yes" }] });
    // кадр «изменилось» памяти — реестр перечитан: у записи новый коммит, рамка страницы — новая, без ручного обновления
    await waitFor(() => expect(one("iframe.siteframe")).not.toBe(p.frame));
    const now = await book();
    expect(now.docs.find((d) => d.id === "d-memory")!.hash).not.toBe(before);
    expect(now.parts.find((x) => x.id === "d-memory#word-is-commit")!.state).toBe("none");
    // коммит — от имени человека: журнал записи называет его слово
    fireEvent.click(screen.getByRole("tab", { name: "Связи и журнал" }));
    await waitFor(() => expect(one('.jrow[data-what="yes"] .jwho')?.textContent).toBe("~yuri@example.com"));
    expect(called(spy, projectLog).at(-1)).toEqual({ project: "sb", record: "d-memory" });
  });

  it("4 · «Да на все» в шапке записи — один запрос слова памяти на все её ждущие секции; замок «целиком» — слово о записи целиком: ставится и снимается", async () => {
    // чьё: договор слова памяти — один вызов — один коммит; секция не названа — все ждущие секции записи разом
    const spy = vi.spyOn(apiModule.api, "call");
    docs("/docs/sb/page/d-memory");
    fireEvent.click(await screen.findByRole("button", { name: "Да на все: 2" }));
    await waitFor(() => expect(called(spy, projectSay)).toEqual([{ project: "sb", says: [{ record: "d-memory", section: "word-is-commit", word: "yes" }, { record: "d-memory", section: "no-copies", word: "yes" }] }]));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Да на все/ })).toBeNull());
    expect((await book()).parts.filter((x) => x.doc === "d-memory").map((x) => x.state)).toEqual(["ok", "none", "none"]);
    spy.mockClear();
    fireEvent.click(inTree("move-plan")!);
    fireEvent.click(await screen.findByRole("button", { name: "Закрепить документ целиком" }));
    // замок — слово о записи целиком: закрепить, потом отпустить; у каждой — свой запрос слова памяти
    await waitFor(() => expect(called(spy, projectSay)).toEqual([{ project: "sb", says: [{ record: "move-plan", whole: true, word: "yes" }] }]));
    const locked = await screen.findByRole("button", { name: "Снять замок с документа" });
    expect((await book()).parts.filter((x) => x.doc === "move-plan")).toMatchObject([{ id: "move-plan", whole: true }]);
    fireEvent.click(locked);
    await waitFor(() => expect(called(spy, projectSay).at(-1)).toEqual({ project: "sb", says: [{ record: "move-plan", whole: true, word: "drop" }] }));
    await screen.findByRole("button", { name: "Закрепить документ целиком" });
  });

  it("12 · «Снять» у закреплённой секции записи из git — слово памяти о ней: секция снова рабочая, отказа нет", async () => {
    // чьё: приёмка сессии дизайна 11 дек. — «Снять» у записи давало отказ: слово с устройства снять закреплённое не умело
    const spy = vi.spyOn(apiModule.api, "call");
    docs("/docs/sb/page/d-memory");
    const p = await frameOf("iframe.siteframe");
    // страница называет закреплённую секцию её именем в файле; кнопка её пузыря — «Снять»
    p.post({ sb: "word", id: "one-home", word: "drop" });
    await waitFor(() => expect(called(spy, projectSay)).toEqual([{ project: "sb", says: [{ record: "d-memory", section: "one-home", word: "drop" }] }]));
    await waitFor(() => expect(one("iframe.siteframe")).not.toBe(p.frame));
    expect((await book()).parts.filter((x) => x.doc === "d-memory").map((x) => x.id)).toEqual(["d-memory#word-is-commit", "d-memory#no-copies"]);
    expect(one(".mantine-Notification-root")).toBeNull();
  });

  it("5 · отказ службы памяти виден человеку словами: секции уже нет — причина в уведомлении, реестр прежний", async () => {
    // чьё: тикет шага — «отказ службы виден словами уведомлением»
    docs("/docs/sb/page/d-memory");
    const p = await frameOf("iframe.siteframe");
    // секцию закрепили с другого устройства, а кадр до этой страницы не дошёл: слово о ней опоздало
    vi.spyOn(reads, "invalidateQueries").mockResolvedValue();
    await waitFor(() => apiModule.api.call(projectSay, { project: "sb", says: [{ record: "d-memory", section: "no-copies", word: "yes" }] }));
    p.post({ sb: "word", id: "no-copies", word: "yes" });
    const note = await waitFor(() => { const el = one(".mantine-Notification-root"); expect(el).toBeTruthy(); return el!; });
    expect(note.textContent).toContain("memory.project.say");
    expect(note.textContent).toContain("секции no-copies в записи d-memory уже нет");
  });

  it("9 · память отказала, когда записи уже на экране: они остаются, отказ виден в структуре словами; «Повторить» — отказа нет", async () => {
    // чьё: решение сессии дизайна (11 дек.) — отказ виден у своего и показанного не прячет
    docs("/docs/sb/page/charter");
    await waitFor(() => expect(inTree("charter")).toBeTruthy());
    mock.setMemoryDown(true);
    act(() => void reads.refetchQueries({ queryKey: [projectBook.name] }));
    const failed = await waitFor(() => { const el = one("[data-memory-failed]"); expect(el).toBeTruthy(); return el!; });
    expect(failed.textContent).toContain("нет машины на связи");
    expect(inTree("charter")).toBeTruthy();
    expect(one("iframe.siteframe")).toBeTruthy();
    mock.setMemoryDown(false);
    fireEvent.click(failed.querySelector("button")!);
    await waitFor(() => expect(one("[data-memory-failed]")).toBeNull());
    expect(inTree("charter")).toBeTruthy();
  });

  it("11 · журнал, которого ещё не спрашивали, прочитанным не считается: открытие экрана не уводит на давно нарисованный документ рабочей сессии", async () => {
    // чьё: находка совета о выкладке на прод (11 дек.) — пока словарь проекта не пришёл, журнал «прочитан» пустым, и все его строки потом — «новые»
    const drew = (await waitFor(() => apiModule.api.call(projectLog, { project: "bot" }))).log.find((e) => e.what === "drew")!;
    const asks = (await waitFor(() => apiModule.api.call(projectBook, { project: "bot" }))).parts.some((p) => p.doc === drew.doc && p.state === "ask");
    expect(asks).toBe(false);
    setLocal("docs.chat.bot", drew.who);
    docs("/docs/bot/at");
    await waitFor(() => expect(inTree(drew.doc)).toBeTruthy());
    await waitFor(() => expect(one(".jlog, nav.ttree")).toBeTruthy());
    expect(at().textContent).toBe("/docs/bot/at");
  });

  it("13 · журнал не ответил: причина и «Повторить» на месте строк; «Повторить» — строки встали", async () => {
    // чьё: код — у отказа чтения свой блок с причиной
    mock.setMemoryDown(true);
    docs("/docs/sb/page/log");
    const failed = await waitFor(() => { const el = one(".tmain .hole"); expect(el?.textContent).toContain("нет машины на связи"); return el!; });
    mock.setMemoryDown(false);
    fireEvent.click(failed.querySelector("button")!);
    await waitFor(() => expect(inTree("d-memory")).toBeTruthy());
    const again = one(".tmain .hole button");
    if (again) fireEvent.click(again);
    await waitFor(() => expect(one('.jlog [data-doc="d-memory"]')).toBeTruthy());
  });

  it("10 · память отказала, показывать нечего — отказ в середине экрана с «Повторить»", async () => {
    // чьё: то же решение — показывать нечего: середина закрыта отказом памяти
    mock.setMemoryDown(true);
    mock.state.projects.find((x) => x.id === "site")!.repo = "acme/projects/site";
    docs("/docs/site/at");
    const hole = await waitFor(() => { const el = one(".tmain .hole"); expect(el?.textContent).toContain("нет машины на связи"); return el!; });
    expect(hole.querySelector("button")!.textContent).toBe("Повторить");
    expect(one("[data-memory-failed]")).toBeNull();
  });

  it("6 · адрес page/имя в ленте сессии открывает запись из git на экране «Документы», сессия встаёт справа", async () => {
    // чьё: закреплённое «Из работы в документ и обратно» — адрес ищется по списку записей
    docs("/work/arch@laptop", <Route path="/work/:callsign" element={<Talk />} />);
    const a = await waitFor(() => { const el = one('.feed a.addr[data-addr="page/d-memory"]'); expect(el).toBeTruthy(); return el!; });
    fireEvent.click(a);
    await waitFor(() => expect(at().textContent).toBe("/docs/sb/page/d-memory"));
    // запись открыта страницей: рамка — её адрес на сайте записей проекта
    const frame = await waitFor(() => { const el = one<HTMLIFrameElement>("iframe.siteframe"); expect(el).toBeTruthy(); return el!; });
    expect(new URL(frame.src).searchParams.get("page")).toBe("d-memory");
    expect(getLocal("docs.chat.sb", "")).toBe("arch@laptop");
    await waitFor(() => expect(one('.tchat .feed a.addr[data-addr="page/d-memory"]')).toBeTruthy());
  });

  it("7 · карточка разбора записи из git: рамка называет секции именами файла, «Да» карточки закрепляет все её ждущие секции одним словом памяти", async () => {
    // чьё: закреплённое «Карточка — документ сверху вниз» — одно «Да» закрепляет все ждущие секции; место действия — в шапке карточки
    const spy = vi.spyOn(apiModule.api, "call");
    docs("/docs/sb/page/wait");
    await waitFor(() => expect(one('.dkstrip [data-tile="d-memory"]')).toBeTruthy());
    fireEvent.click(one('.dkstrip [data-tile="d-memory"]')!);
    const c = await frameOf('.dkcard[data-card="d-memory"] iframe[name="sb-card"]');
    expect(new URL(c.frame.src).searchParams.getAll("part")).toEqual(["word-is-commit", "no-copies"]);
    expect(one('.dkcard [data-open-doc="d-memory"]')!.textContent).toBe("Switchboard / d-memory");
    // слово о секции страница называет её именем в файле: «не закреплять» — комментарий к каждой ждущей секции
    fireEvent.click(screen.getByRole("button", { name: "Не закреплять" }));
    expect(c.sent().filter((m) => m.sb === "note").map((m) => m.id)).toEqual(["word-is-commit", "no-copies"]);
    fireEvent.click(screen.getByRole("button", { name: "Да" }));
    await waitFor(() => expect(called(spy, projectSay)).toEqual([{ project: "sb", says: [{ record: "d-memory", section: "word-is-commit", word: "yes" }, { record: "d-memory", section: "no-copies", word: "yes" }] }]));
    // закреплённое ушло из разбора: плитки записи больше нет, экран перечитал реестр по кадру памяти
    await waitFor(() => expect(one('.dkstrip [data-tile="d-memory"]')).toBeNull());
  });

  it("15 · секция записи из git после слова человека — «у агента» до нового коммита записи: коммит пришёл — она снова ждёт слова", async () => {
    // чьё: находка совета о выкладке на прод (11 дек.) — «у записей из git версии нет, секция навсегда у агента»; у записи версия есть:
    // реестр памяти отдаёт rev — число коммитов её файла, оно растёт с каждой записью
    docs("/docs/sb/page/wait");
    await waitFor(() => expect(one('.dkstrip [data-tile="d-memory"]')).toBeTruthy());
    fireEvent.click(one('.dkstrip [data-tile="d-memory"]')!);
    const c = await frameOf('.dkcard[data-card="d-memory"] iframe[name="sb-card"]');
    const rev = async () => (await book()).docs.find((d) => d.id === "d-memory")!.rev;
    const was = await rev();
    // человек сказал своё о карточке: обе её секции — у агента
    c.post({ sb: "notes", new: true });
    await waitFor(() => expect(one('.dkstrip [data-tile="d-memory"]')!.className).toContain("work"));
    // запись получила новый коммит (здесь — слово о соседней секции): версия выросла, оставшаяся секция снова ждёт слова
    await waitFor(() => apiModule.api.call(projectSay, { project: "sb", says: [{ record: "d-memory", section: "no-copies", word: "yes" }] }));
    expect(await rev()).toBe(was! + 1);
    await waitFor(() => expect(one('.dkstrip [data-tile="d-memory"]')!.className).toContain("ask"));
    fireEvent.click(one('.dkstrip [data-tile="d-memory"]')!);
    await waitFor(() => expect(one('.dkcard[data-card="d-memory"]')!.dataset.state).toBe("ask"));
    expect(one('.dkcard[data-card="d-memory"] .schip.work')).toBeNull();
  });

  it("16 · человек пишет комментарий, а у записи вышла новая версия: рамка прежняя, пока он не кончил; кончил — встаёт новая", async () => {
    // чьё: тикет pmx6r0757-w805 — новая рамка стирала набранное
    docs("/docs/sb/page/d-memory");
    const p = await frameOf("iframe.siteframe"), before = (await book()).docs.find((d) => d.id === "d-memory")!.hash;
    await p.post({ sb: "write", on: true });
    await waitFor(() => apiModule.api.call(projectSay, { project: "sb", says: [{ record: "d-memory", section: "word-is-commit", word: "yes" }] }));
    // экран новый реестр прочёл, а рамка — та же
    const read = () => reads.getQueriesData<OutputOf<typeof projectBook>>({ queryKey: [projectBook.name] }).flatMap(([, x]) => x?.docs ?? []).find((d) => d.id === "d-memory")!.hash;
    await waitFor(() => expect(read()).not.toBe(before));
    await act(async () => {});
    expect(one("iframe.siteframe")).toBe(p.frame);
    await p.post({ sb: "write", on: false });
    await waitFor(() => expect(one("iframe.siteframe")).not.toBe(p.frame));
  });

  it("17 · поиск не состоялся — на месте списка его причина и «Повторить», а не «Ничего не найдено»; пустой ответ — «Ничего не найдено»", async () => {
    // чьё: тикет pmx6r0757-w806 — ни одной машины на связи: искать некому
    // отказ — как его шлёт флот: ответ, который прошёл службы, несёт отметки пути; без них обрыв был бы у самой страницы, и слова — о нём
    const real = apiModule.api.call.bind(apiModule.api);
    let off = true;
    vi.spyOn(apiModule.api, "call").mockImplementation(((def: never, input: never) => ((def as unknown) === projectGrep ? (off ? Promise.reject(new CallError("offline", "машина не на связи", "t1", [{ part: "services", ms: 1 }])) : Promise.resolve({ found: [] })) : real(def, input))) as never);
    docs("/docs/sb");
    fireEvent.change(await screen.findByLabelText("Найти в документах"), { target: { value: "клон" } });
    const list = () => one('nav.ttree[aria-label="Найдено"]')!;
    await waitFor(() => expect(list().textContent).toContain("не на связи"));
    expect(list().textContent).not.toContain("Ничего не найдено");
    off = false;
    fireEvent.click(within(list()).getByRole("button", { name: "Повторить" }));
    await waitFor(() => expect(list().textContent).toBe("Ничего не найдено"));
  });

  it("8 · текст для агента — сам файл записи; журнал и поиск — у службы памяти; обзор «Сессия» — сообщение памяти текстом", async () => {
    // чьё: дизайн «Память проекта — папка в git» — текст для агента: тот же адрес с .md
    const spy = vi.spyOn(apiModule.api, "call");
    docs("/docs/sb/page/d-memory");
    fireEvent.click(await screen.findByRole("tab", { name: "Версия для агента" }));
    await waitFor(() => expect(one(".tagent")?.textContent).toContain("У текста проекта один дом — папка в git"));
    expect(one(".tagent")!.textContent).toContain("Память читает и пишет машина из своего клона");
    fireEvent.change(screen.getByLabelText("Найти в документах"), { target: { value: "клон" } });
    await waitFor(() => expect(one('nav.ttree[aria-label="Найдено"]')?.dataset.found).toBeTruthy());
    expect(inTree("d-memory")).toBeTruthy();
    expect(called(spy, projectGrep).at(-1)).toEqual({ project: "sb", pattern: "клон" });
    fireEvent.change(screen.getByLabelText("Найти в документах"), { target: { value: "" } });
    // журнал проекта
    fireEvent.click(one('.tviews [data-page="log"]')!);
    await waitFor(() => expect(one('.jlog [data-doc="d-memory"]')).toBeTruthy());
    expect(one('.jlog [data-doc="charter"]')).toBeTruthy();
    expect(called(spy, projectLog)).toContainEqual({ project: "sb" });
    fireEvent.click(one('.tviews [data-page="session"]')!);
    await waitFor(() => expect(one('[data-layer="memory"] .spre')?.textContent).toContain("Память проекта — папка в git"));
    expect(called(spy, projectText).at(-1)).toEqual({ project: "sb", tags: [] });
    expect([...document.querySelectorAll<HTMLElement>("[data-layer]")].map((x) => x.dataset.layer)).toEqual(["memory"]);
  });
});
