/// <reference types="node" />
// Эталоны шага «Экран „Документы“ показывает записи из git» дизайна «Память проекта — папка в git»: на время переноса экран читает
// два реестра — прежний (служба документов) и память проекта (записи папки в git) — и показывает их одним списком; слово человека,
// текст, журнал и поиск идут источнику строки. Мок флота: проект Switchboard переносят — у него есть и документы, и записи;
// у проекта «Бот» папки в git нет.
import { docBook, docGet, docGrep, docLog, docSay, projectBook, projectGrep, projectLog, projectSay, projectText } from "@sb/protocol";
import { MantineProvider } from "@mantine/core";
import { Notifications } from "@mantine/notifications";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation, useParams } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

import * as apiModule from "../api.ts";
import { reads } from "../reads.ts";
import { pageDown, pageUp } from "../test-page.ts";
import { getLocal, setLocal } from "../lib/local.ts";
import type { Mock } from "../mock/fleet.ts";
import { useUi } from "../common.tsx";
import { Conversation } from "../session/Conversation.tsx";
import { Steps } from "../shell/Page.tsx";
import { Docs } from "./Docs.tsx";
import { merge } from "./docs/book.ts";
// Markdown ленты экран грузит лениво: модуль в кэше заранее — отрисованный текст встаёт по сигналу, а не по времени загрузки
import "../session/Markdown.tsx";

let mock: Mock;
const At = () => <output data-testid="at">{useLocation().pathname}</output>;
const at = () => screen.getByTestId("at").textContent;
const Talk = () => <Conversation callsign={useParams().callsign!} />;
function app(to: string, more: ReactNode = null) {
  reads.clear();
  return render(<MantineProvider env="test"><Notifications /><QueryClientProvider client={reads}><MemoryRouter initialEntries={[to]}><At /><Steps />
    <Routes>
      {["/docs/:project?", "/docs/:project/at/*", "/docs/:project/page/:page", "/docs/:project/tag/:tag"].map((p) => <Route key={p} path={p} element={<Docs />} />)}
      {more}
      <Route path="*" element={null} />
    </Routes>
  </MemoryRouter></QueryClientProvider></MantineProvider>);
}
const called = (spy: { mock: { calls: unknown[][] } }, def: unknown) => spy.mock.calls.filter((c) => c[0] === def).map((c) => c[1] as any);
const one = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T & HTMLElement>(sel);
const inTree = (id: string) => one(`nav.ttree [data-page="${id}"]`);
/** Рамка страницы открытой строки: её окно — подставное; post — сообщение экрану от страницы, sent — что экран сказал странице. */
async function frameOf(sel: string) {
  const frame = await waitFor(() => { const el = one<HTMLIFrameElement>(sel); expect(el).toBeTruthy(); return el!; });
  const win = { postMessage: vi.fn() };
  Object.defineProperty(frame, "contentWindow", { configurable: true, value: win });
  const post = (data: object) => act(() => void dispatchEvent(new MessageEvent("message", { data, source: win as unknown as Window })));
  return { frame, post, sent: () => win.postMessage.mock.calls.map((c) => c[0] as { sb: string; id?: string | null }) };
}
const book = () => waitFor(() => apiModule.api.call(projectBook, { project: "sb" }));

beforeEach(async () => {
  apiModule.connect();
  mock = apiModule.mock!;
  await pageUp();
  localStorage.clear();
  setLocal("docs.md.source", false);
  useUi.setState({ inspector: false });
});
afterEach(() => (cleanup(), vi.restoreAllMocks(), pageDown(), mock.stop()));

describe("два реестра — одним списком", () => {
  it("1 · сведение: записи папки проекта, записи общей папки и документы — один список; занятое имя второй раз не встаёт, секции и связи идут за своей строкой", () => {
    // чьё: тикет шага — «экран читает оба реестра и показывает их одним списком: строка знает свой источник»; сайт записей по адресу
    // отдаёт запись папки проекта раньше общей — на экране так же
    const doc = (id: string) => ({ id, place: "", kind: "rules", title: id, state: "ok" as const });
    const part = (id: string, of: string) => ({ id, doc: of, place: "", title: id, text: id, state: "ask" as const });
    const got = merge(
      { docs: [doc("charter"), doc("moved")], parts: [part("p1", "charter"), part("p2", "moved")], refs: [{ from: "moved", to: "page/charter" }, { from: "charter", to: "at/web" }] },
      { commit: "c", docs: [{ ...doc("rules"), shared: true }, doc("moved"), doc("rules")], parts: [{ ...part("moved#a", "moved"), name: "a" }, { ...part("rules#b", "rules"), name: "b", shared: true }, { ...part("rules#c", "rules"), name: "c" }], refs: [{ from: "moved", to: "page/rules" }, { from: "rules", to: "at/host", shared: true }] },
    );
    expect(got.rows.map((r) => [r.id, r.git ?? false, r.shared ?? false])).toEqual([["moved", true, false], ["rules", true, false], ["charter", false, false]]);
    expect(got.said.map((s) => s.id)).toEqual(["moved#a", "rules#c", "p1"]);
    expect(got.refs).toEqual([{ from: "moved", to: "page/rules" }, { from: "charter", to: "at/web" }]);
  });

  it("2 · экран: у проекта с папкой в git в структуре стоят и документы, и записи; у проекта без неё память не спрашивается", async () => {
    // чьё: тикет шага — «признака „проект на памяти“ не заводим: экран показывает то, что лежит в каждом источнике сейчас»
    const spy = vi.spyOn(apiModule.api, "call");
    app("/docs/sb/at");
    await waitFor(() => expect(inTree("d-memory")).toBeTruthy());
    // запись папки проекта, запись общей папки флота и документ прежнего реестра — в одном дереве; запись места — под своим местом
    for (const id of ["move-plan", "fleet-writing", "charter"]) expect(inTree(id), id).toBeTruthy();
    fireEvent.click(one('nav.ttree [data-place="services"] .tchev')!);
    await waitFor(() => expect(inTree("services-rules")).toBeTruthy());
    expect(called(spy, docBook)).toEqual([{ project: "sb" }]);
    expect(called(spy, projectBook)).toEqual([{ project: "sb" }]);
    // запись с ждущими секциями несёт тот же знак, что документ
    expect(inTree("d-memory")!.querySelector(".tmark.ask")).toBeTruthy();
    cleanup();
    spy.mockClear();
    app("/docs/bot/at");
    await waitFor(() => expect(inTree("charter")).toBeTruthy());
    expect(called(spy, projectBook)).toEqual([]);
  });

  // чьё: закреплённая секция «слово по ссылке на сообщение»: «в журнале остаются слова дословно и разговор, в котором человек их сказал»
  it("строка журнала со словом человека ведёт в разговор, где слово сказано, а не в разговор пишущей сессии", async () => {
    const real = apiModule.api.call.bind(apiModule.api) as (def: unknown, input: unknown) => Promise<any>;
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: unknown, input: unknown) => {
      const got = await real(def, input);
      const line = { id: "c1:d-memory#word-is-commit:yes", at: 1, doc: "d-memory", part: "d-memory#word-is-commit", who: "~yuri@example.com", what: "yes", text: "Слово — коммит", words: "да", session: "deploy@server", said: { session: "docs@laptop", id: "m-7" } };
      return def === projectLog ? { ...got, log: [line] } : got;
    }) as never);
    app("/docs/sb/page/d-memory");
    fireEvent.click(await screen.findByRole("tab", { name: "Связи и журнал" }));
    await waitFor(() => expect(one(".jrow .gwhere[data-talk]")?.dataset.talk).toBe("docs@laptop"));
  });

  it("3 · «Да» секции на странице записи из git — запрос слова памяти, документа — doc.say; после «Да» рамка страницы перечитана и секция закреплена", async () => {
    // чьё: тикет шага и заметка приёмки — части записи лежат в разметке страницы: свежей её делает перезагрузка рамки по коммиту записи
    const spy = vi.spyOn(apiModule.api, "call");
    app("/docs/sb/page/d-memory");
    const p = await frameOf("iframe.siteframe");
    const before = (await book()).docs.find((d) => d.id === "d-memory")!.hash;
    // страница называет секцию её именем в файле
    p.post({ sb: "word", id: "word-is-commit", word: "yes" });
    await waitFor(() => expect(called(spy, projectSay)).toHaveLength(1));
    expect(called(spy, projectSay)[0]).toEqual({ project: "sb", says: [{ record: "d-memory", section: "word-is-commit", word: "yes" }] });
    expect(called(spy, docSay)).toEqual([]);
    // кадр «изменилось» памяти — реестр перечитан: у записи новый коммит, рамка страницы — новая, без ручного обновления
    await waitFor(() => expect(one("iframe.siteframe")).not.toBe(p.frame));
    const now = await book();
    expect(now.docs.find((d) => d.id === "d-memory")!.hash).not.toBe(before);
    expect(now.parts.find((x) => x.id === "d-memory#word-is-commit")!.state).toBe("none");
    // коммит — от имени человека: журнал записи называет его слово
    fireEvent.click(screen.getByRole("tab", { name: "Связи и журнал" }));
    await waitFor(() => expect(one('.jrow[data-what="yes"] .jwho')?.textContent).toBe("~yuri@example.com"));
    expect(called(spy, projectLog).at(-1)).toEqual({ project: "sb", record: "d-memory" });
    // строка прежнего источника: слово о её части идёт службе документов, как раньше
    spy.mockClear();
    fireEvent.click(inTree("charter")!);
    const old = await frameOf("iframe.siteframe");
    old.post({ sb: "word", id: "web-via-services", word: "yes" });
    await waitFor(() => expect(called(spy, docSay)).toEqual([{ project: "sb", says: [{ part: "web-via-services", word: "yes" }] }]));
    expect(called(spy, projectSay)).toEqual([]);
  });

  it("4 · «Да на все» в шапке записи — один запрос слова памяти на все её ждущие секции; замок «целиком» — слово о записи целиком: ставится и снимается", async () => {
    // чьё: договор слова памяти — один вызов — один коммит; секция не названа — все ждущие секции записи разом
    const spy = vi.spyOn(apiModule.api, "call");
    app("/docs/sb/page/d-memory");
    fireEvent.click(await screen.findByRole("button", { name: "Да на все: 2" }));
    await waitFor(() => expect(called(spy, projectSay)).toEqual([{ project: "sb", says: [{ record: "d-memory", section: "word-is-commit", word: "yes" }, { record: "d-memory", section: "no-copies", word: "yes" }] }]));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Да на все/ })).toBeNull());
    expect((await book()).parts.filter((x) => x.doc === "d-memory").map((x) => x.state)).toEqual(["ok", "none", "none"]);
    spy.mockClear();
    fireEvent.click(inTree("move-plan")!);
    fireEvent.click(await screen.findByRole("button", { name: "Закрепить документ целиком" }));
    // замок — слово о записи целиком: закрепить, потом отпустить; у каждой — свой запрос слова памяти
    await waitFor(() => expect(called(spy, projectSay)).toEqual([{ project: "sb", says: [{ record: "move-plan", whole: true, word: "yes" }] }]));
    expect(called(spy, docSay)).toEqual([]);
    const locked = await screen.findByRole("button", { name: "Снять замок с документа" });
    expect((await book()).parts.filter((x) => x.doc === "move-plan")).toMatchObject([{ id: "move-plan", whole: true }]);
    fireEvent.click(locked);
    await waitFor(() => expect(called(spy, projectSay).at(-1)).toEqual({ project: "sb", says: [{ record: "move-plan", whole: true, word: "drop" }] }));
    await screen.findByRole("button", { name: "Закрепить документ целиком" });
  });

  it("12 · «Снять» у закреплённой секции записи из git — слово памяти о ней: секция снова рабочая, отказа нет", async () => {
    // чьё: приёмка сессии дизайна 11 дек. — «Снять» у записи давало отказ: слово с устройства снять закреплённое не умело
    const spy = vi.spyOn(apiModule.api, "call");
    app("/docs/sb/page/d-memory");
    const p = await frameOf("iframe.siteframe");
    // страница называет закреплённую секцию её именем в файле; кнопка её пузыря — «Снять»
    p.post({ sb: "word", id: "one-home", word: "drop" });
    await waitFor(() => expect(called(spy, projectSay)).toEqual([{ project: "sb", says: [{ record: "d-memory", section: "one-home", word: "drop" }] }]));
    await waitFor(() => expect(one("iframe.siteframe")).not.toBe(p.frame));
    expect((await book()).parts.filter((x) => x.doc === "d-memory").map((x) => x.id)).toEqual(["d-memory#word-is-commit", "d-memory#no-copies"]);
    expect(one(".mantine-Notification-root")).toBeNull();
  });

  it("5 · отказ службы памяти виден человеку словами: секции уже нет — причина в уведомлении, реестр прежний", async () => {
    // чьё: тикет шага — «отказ службы виден словами там же, где сейчас виден отказ doc.say»
    app("/docs/sb/page/d-memory");
    const p = await frameOf("iframe.siteframe");
    // секцию закрепили с другого устройства, а кадр до этой страницы не дошёл: слово о ней опоздало
    vi.spyOn(reads, "invalidateQueries").mockResolvedValue();
    await waitFor(() => apiModule.api.call(projectSay, { project: "sb", says: [{ record: "d-memory", section: "no-copies", word: "yes" }] }));
    p.post({ sb: "word", id: "no-copies", word: "yes" });
    const note = await waitFor(() => { const el = one(".mantine-Notification-root"); expect(el).toBeTruthy(); return el!; });
    expect(note.textContent).toContain("memory.project.say");
    expect(note.textContent).toContain("секции no-copies в записи d-memory уже нет");
  });

  it("9 · реестр памяти отказал: документ прежнего реестра открыт страницей и принимает «Да», отказ виден в структуре словами; «Повторить» — записи из git встали в список", async () => {
    // чьё: решение сессии дизайна на приёмке шага (11 дек.) — источники независимы: документы службы от машин не зависят, отказ памяти виден у своего
    mock.setMemoryDown(true);
    const spy = vi.spyOn(apiModule.api, "call");
    app("/docs/sb/page/charter");
    const p = await frameOf("iframe.siteframe");
    // отказ — в структуре, словами службы и с кнопкой; середина экрана — документ
    const failed = await waitFor(() => { const el = one("[data-memory-failed]"); expect(el).toBeTruthy(); return el!; });
    expect(failed.textContent).toContain("нет машины на связи");
    expect(inTree("charter")).toBeTruthy();
    expect(inTree("d-memory")).toBeNull();
    p.post({ sb: "word", id: "web-via-services", word: "yes" });
    await waitFor(() => expect(called(spy, docSay)).toEqual([{ project: "sb", says: [{ part: "web-via-services", word: "yes" }] }]));
    expect(called(spy, projectSay)).toEqual([]);
    // журнал проекта: строки документов видны, отказ памяти их не прячет
    fireEvent.click(one('.tviews [data-page="log"]')!);
    await waitFor(() => expect(one('.jlog [data-doc="charter"]')).toBeTruthy());
    // машина вернулась: «Повторить» перечитывает реестр памяти — записи встают в список, отказа нет
    mock.setMemoryDown(false);
    fireEvent.click(failed.querySelector("button")!);
    await waitFor(() => expect(inTree("d-memory")).toBeTruthy());
    expect(one("[data-memory-failed]")).toBeNull();
    expect(inTree("charter")).toBeTruthy();
  });

  it("11 · журнал, которого ещё не спрашивали, прочитанным не считается: открытие экрана не уводит на давно нарисованный документ рабочей сессии", async () => {
    // чьё: находка совета о выкладке на прод (11 дек.) — пока словарь проекта не пришёл, журнал «прочитан» пустым, и все его строки потом — «новые»
    const drew = (await waitFor(() => apiModule.api.call(docLog, { project: "bot" }))).log.find((e) => e.what === "drew" && e.rev === 1)!;
    const asks = (await waitFor(() => apiModule.api.call(docBook, { project: "bot" }))).parts.some((p) => p.doc === drew.doc && p.state === "ask");
    expect(asks).toBe(false);
    setLocal("docs.chat.bot", drew.who);
    app("/docs/bot/at");
    await waitFor(() => expect(inTree(drew.doc)).toBeTruthy());
    await waitFor(() => expect(one(".jlog, nav.ttree")).toBeTruthy());
    expect(at()).toBe("/docs/bot/at");
  });

  it("13 · журнал памяти не ответил: строки журнала документов видны, отказ с «Повторить» стоит над ними; «Повторить» — строки записей встали", async () => {
    // чьё: решение сессии дизайна (11 дек.) — отказ каждого источника виден словами у своего; журнал без строк памяти не выглядит полным
    mock.setMemoryDown(true);
    app("/docs/sb/page/log");
    await waitFor(() => expect(one('.jlog [data-doc="charter"]')).toBeTruthy());
    const failed = one("[data-journal] [data-log-failed]")!;
    expect(failed.textContent).toContain("нет машины на связи");
    expect(one('.jlog [data-doc="d-memory"]')).toBeNull();
    mock.setMemoryDown(false);
    fireEvent.click(failed.querySelector("button")!);
    await waitFor(() => expect(one('.jlog [data-doc="d-memory"]')).toBeTruthy());
    expect(one("[data-log-failed]")).toBeNull();
  });

  it("14 · память отказала раньше, чем ответили документы: отказа в середине экрана нет ни на миг; документы ответили — стоят, отказ в структуре", async () => {
    // чьё: замечание совета к выкладке на прод (11 дек.) — пока документы не ответили, «показывать нечего» ещё не известно
    mock.setMemoryDown(true);
    const real = apiModule.api.call.bind(apiModule.api);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: unknown, input: unknown) => { if (def === docBook) await held; return real(def as never, input as never); }) as never);
    app("/docs/sb/at");
    // память уже отказала, документы ещё идут: середина пуста, отказа нет нигде
    await waitFor(() => expect(reads.getQueryState([projectBook.name, { project: "sb" }])?.status).toBe("error"));
    expect(one(".tmain .hole")?.textContent ?? "").not.toContain("нет машины на связи");
    expect(one("[data-memory-failed]")).toBeNull();
    await act(async () => release());
    await waitFor(() => expect(inTree("charter")).toBeTruthy());
    expect(one("[data-memory-failed]")!.textContent).toContain("нет машины на связи");
    expect(one(".tmain .hole")?.textContent ?? "").not.toContain("нет машины на связи");
  });

  it("10 · проект целиком в git, и память отказала: показывать нечего — отказ в середине экрана с «Повторить»", async () => {
    // чьё: то же решение — пусто в реестре документов и отказ памяти: середина закрыта отказом памяти
    mock.setMemoryDown(true);
    mock.state.projects.find((x) => x.id === "site")!.repo = "acme/projects/site";
    app("/docs/site/at");
    const hole = await waitFor(() => { const el = one(".tmain .hole"); expect(el?.textContent).toContain("нет машины на связи"); return el!; });
    expect(hole.querySelector("button")!.textContent).toBe("Повторить");
    expect(one("[data-memory-failed]")).toBeNull();
  });

  it("6 · адрес page/имя в ленте сессии открывает запись из git на экране «Документы», сессия встаёт справа", async () => {
    // чьё: закреплённое «Из работы в документ и обратно» — адрес ищется по общему списку обоих источников
    app("/work/arch@laptop", <Route path="/work/:callsign" element={<Talk />} />);
    const a = await waitFor(() => { const el = one('.feed a.addr[data-addr="page/d-memory"]'); expect(el).toBeTruthy(); return el!; });
    fireEvent.click(a);
    await waitFor(() => expect(at()).toBe("/docs/sb/page/d-memory"));
    // запись открыта страницей: рамка — её адрес на сайте записей проекта
    const frame = await waitFor(() => { const el = one<HTMLIFrameElement>("iframe.siteframe"); expect(el).toBeTruthy(); return el!; });
    expect(new URL(frame.src).searchParams.get("page")).toBe("d-memory");
    expect(getLocal("docs.chat.sb", "")).toBe("arch@laptop");
    await waitFor(() => expect(one('.tchat .feed a.addr[data-addr="page/d-memory"]')).toBeTruthy());
  });

  it("7 · карточка разбора записи из git: рамка называет секции именами файла, «Да» карточки закрепляет все её ждущие секции одним словом памяти", async () => {
    // чьё: закреплённое «Карточка — документ сверху вниз» — одно «Да» закрепляет все ждущие секции; место действия — в шапке карточки
    const spy = vi.spyOn(apiModule.api, "call");
    app("/docs/sb/page/wait");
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
    expect(called(spy, docSay)).toEqual([]);
    // закреплённое ушло из разбора: плитки записи больше нет, экран перечитал реестр по кадру памяти
    await waitFor(() => expect(one('.dkstrip [data-tile="d-memory"]')).toBeNull());
  });

  it("15 · секция записи из git после слова человека — «у агента» до нового коммита записи: коммит пришёл — она снова ждёт слова", async () => {
    // чьё: находка совета о выкладке на прод (11 дек.) — «у записей из git версии нет, секция навсегда у агента»; у записи версия есть:
    // реестр памяти отдаёт rev — число коммитов её файла, оно растёт с каждой записью
    app("/docs/sb/page/wait");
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

  it("8 · текст для агента у записи из git — сам её файл; журнал и поиск читают оба источника; обзор «Сессия» показывает, что получит сессия на памяти", async () => {
    // чьё: тикет шага — «текст для агента — тот же адрес с .md (вместо doc.get)»; журнал и поиск на время переноса — оба источника
    const spy = vi.spyOn(apiModule.api, "call");
    app("/docs/sb/page/d-memory");
    fireEvent.click(await screen.findByRole("tab", { name: "Версия для агента" }));
    await waitFor(() => expect(one(".tagent")?.textContent).toContain("У текста проекта один дом — папка в git"));
    expect(one(".tagent")!.textContent).toContain("Память читает и пишет машина из своего клона");
    expect(called(spy, docGet)).toEqual([]);
    // поиск: слово из записи находит запись, слово из документа — документ; спрошены оба источника
    fireEvent.change(screen.getByLabelText("Найти в документах"), { target: { value: "клон" } });
    await waitFor(() => expect(one('nav.ttree[aria-label="Найдено"]')?.dataset.found).toBeTruthy());
    expect(inTree("d-memory")).toBeTruthy();
    expect(called(spy, projectGrep).at(-1)).toEqual({ project: "sb", pattern: "клон", mode: "docs" });
    expect(called(spy, docGrep).at(-1)).toEqual({ project: "sb", pattern: "клон", mode: "docs" });
    fireEvent.change(screen.getByLabelText("Найти в документах"), { target: { value: "" } });
    // журнал проекта: строки обоих источников в одном списке, новое сверху
    fireEvent.click(one('.tviews [data-page="log"]')!);
    await waitFor(() => expect(one('.jlog [data-doc="d-memory"]')).toBeTruthy());
    expect(one('.jlog [data-doc="charter"]')).toBeTruthy();
    expect(called(spy, projectLog)).toContainEqual({ project: "sb" });
    expect(called(spy, docLog)).toContainEqual({ project: "sb", place: "" });
    // прежней версии по номеру у записи нет: её история — журнал
    expect(one('.jlog [data-doc="d-memory"] [data-rev]')).toBeNull();
    // обзор «Сессия»: первым слоем — память проекта текстом; слои документов — пока в прежнем реестре есть документы
    fireEvent.click(one('.tviews [data-page="session"]')!);
    await waitFor(() => expect(one('[data-layer="memory"] .spre')?.textContent).toContain("Память проекта — папка в git"));
    expect(called(spy, projectText).at(-1)).toEqual({ project: "sb", tags: [] });
    expect(one('[data-layer="prompt"]')).toBeTruthy();
  });
});
