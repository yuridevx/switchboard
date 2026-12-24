/// <reference types="node" />
// Эталоны экрана «Документы»: он читает память проекта — записи папки в git — у службы памяти; текст, журнал и поиск — оттуда же.
// Мок флота: проект Switchboard; у проекта «Сайт» папки в git нет.
import { CallError, peopleList, memoryBook, memoryGrep, memoryLog, memoryText, siteGet, workDictionary, type OutputOf } from "@sb/protocol";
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
import { Docs } from "./Docs.tsx";
// Markdown ленты экран грузит лениво: модуль в кэше заранее — отрисованный текст встаёт по сигналу, а не по времени загрузки
import "../session/Markdown.tsx";
import { all, At, at, called, docs, frameOf, one, redrawn } from "../test-docs.tsx";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";

let mock: Mock;
const Talk = () => <Conversation callsign={useParams().callsign!} />;
const inTree = (id: string) => one(`nav.ttree [data-page="${id}"]`);

beforeEach(async () => void (mock = await fleetUp("sample")));
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

describe("память проекта на экране", () => {
  it("1 · записи папки проекта и общей папки флота — один список: имя, занятое проектом, у общей папки не встаёт; связи — своей записи", () => {
    // чьё: сайт записей — по адресу отвечает запись папки проекта раньше общей; на экране так же
    const doc = (id: string) => ({ id, place: "", kind: "rules", title: id });
    const got = shownOf({
      docs: [{ ...doc("rules"), shared: true }, { ...doc("common"), shared: true }, doc("moved"), doc("rules")],
      refs: [{ from: "moved", to: "page/rules" }, { from: "rules", to: "page/moved", shared: true }], aims: [],
    });
    expect(got.rows.map((r) => [r.id, r.shared ?? false])).toEqual([["moved", false], ["rules", false], ["common", true]]);
    expect(got.refs).toEqual([{ from: "moved", to: "page/rules" }]);
  });

  it("2 · экран: в структуре — записи проекта и общей папки флота, запись места — под своим местом; у проекта без папки в git память не спрашивается", async () => {
    // чьё: код — память есть у проекта, чья запись называет папку
    const spy = vi.spyOn(apiModule.api, "call");
    docs("/docs/sb/at");
    await waitFor(() => expect(inTree("d-memory")).toBeTruthy());
    for (const id of ["move-plan", "fleet-writing", "charter", "direction"]) expect(inTree(id), id).toBeTruthy();
    fireEvent.click(one('nav.ttree [data-place="services"] .tchev')!);
    await waitFor(() => expect(inTree("services-rules")).toBeTruthy());
    expect(called(spy, memoryBook)).toEqual([{ project: "sb" }]);
    cleanup();
    spy.mockClear();
    docs("/docs/site/at");
    await waitFor(() => expect(one(".tmain .hole")?.textContent).toBe("У проекта нет папки памяти."));
    expect(called(spy, memoryBook)).toEqual([]);
    expect(called(spy, memoryLog)).toEqual([]);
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

  // чьё: замер на дев-флоте 24 дек. — запись по ссылке открывалась тремя секундами чистого листа: экран ждал реестра, а его читают из git (w1286)
  it("реестр ещё читается: шапка проекта, места и поиск уже стоят, адрес страниц спрошен; о записях экран молчит — ни «нет документов», ни «такого нет»", async () => {
    const real = apiModule.api.call.bind(apiModule.api) as (def: unknown, input: unknown) => Promise<unknown>; let answer: () => void = () => {};
    const gate = new Promise<void>((go) => (answer = go)), spy = vi.spyOn(apiModule.api, "call").mockImplementation((async (def: unknown, input: unknown) => { if (def === memoryBook) await gate; return real(def, input); }) as never);
    docs("/docs/sb/page/d-memory");
    await waitFor(() => expect(one(".sh-head .sh-proj")?.textContent).toBe("Switchboard"));
    await waitFor(() => expect(document.querySelectorAll('nav[aria-label="Структура"] .tname').length).toBeGreaterThan(0));
    expect([one(".tfind input"), one(".tmain .sh-wait"), one(".tmain .hole"), one(".tmain iframe"), one(".tnochat")].map(Boolean)).toEqual([true, true, false, false, false]);
    expect(called(spy, siteGet)).toEqual([{ name: "docs-sb" }]);
    answer();
    await waitFor(() => expect(one("iframe[name=sb-doc]")).toBeTruthy());
    expect([called(spy, siteGet).length, one(".sh-wait")]).toEqual([1, null]);
  });
  // чьё: слово владельца 23 дек. — «надо снять фичу закрепа, она только мешает»
  it("на записи, на месте и в журнале нет ни замков, ни слов «да» и «снять», ни состояний; остались виды записи, журнал и рабочая сессия", async () => {
    docs("/docs/sb/page/d-memory");
    await waitFor(() => expect(one("iframe.siteframe")).toBeTruthy());
    const words = () => [...document.querySelectorAll(".tmain button, .tmain [role=tab], .tviews button")].map((x) => x.getAttribute("aria-label") ?? x.textContent);
    expect(words()).toEqual(["Журнал", "Чем пользуются люди", "Сессия", "Switchboard", "Комментарий к месту", "Страница", "Текст", "Сведения"]);
    fireEvent.click(screen.getByRole("tab", { name: "Сведения" }));
    await waitFor(() => expect(one(".jrow")).toBeTruthy());
    expect(one(".pane.list")!.textContent).not.toMatch(/закреп|жд[её]т слова|нарушен/i);
  });
  // чьё: настоящие данные 24 дек. — один проход хранительницы дал 58 строк подряд с одним и тем же текстом коммита
  it("журнал проекта — строка на коммит: какие записи положены, какая убрана, сколько ещё; имя живой сессии ведёт в разговор", async () => {
    const real = apiModule.api.call.bind(apiModule.api) as (def: unknown, input: unknown) => Promise<any>, line = (at: number, doc: string, what = "drew", text = "docs@laptop: d-memory, charter и ещё 8", who = "docs@laptop") => ({ id: `c${at}:${doc}`, at, doc, who, what, text });
    const log = [...["d-memory", "charter", "gone-page", "a", "b", "c", "d", "e", "f", "g"].map((doc) => line(2, doc, doc === "gone-page" ? "gone" : "drew")), line(1, "d-memory", "drew", "Рубеж: вышла сборка", "Юрий Д.")];
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: unknown, input: unknown) => (def === memoryLog ? { log, more: 3 } : real(def, input))) as never);
    docs("/docs/sb/page/log");
    await waitFor(() => expect(document.querySelectorAll(".jrow")).toHaveLength(2));
    const [first, second] = [...document.querySelectorAll(".jrow")], parts = (r: Element) => [...r.lastElementChild!.children].map((x) => `${x.tagName.toLowerCase()} ${x.textContent}`);
    await waitFor(() => expect(parts(first)).toEqual(["button d-memory", "button Устав репозитория", "s gone-page", "button a", "button b", "button c", "button d", "button e", "button и ещё 2"]));
    // имя сессии — без машины, человека — целиком; слова — только у коммита, который писала не машина
    expect([first, second].map((r) => r.children[1].textContent)).toEqual(["docs", "Юрий Д."]);
    expect(parts(second)).toEqual(["button d-memory", "em Рубеж: вышла сборка"]);
    // имя ведёт в разговор сессии, а собеседника рядом не меняет
    expect([first.querySelector("[data-talk]")?.getAttribute("href"), second.querySelector("[data-talk]")]).toEqual(["/work/docs@laptop", null]);
    expect(one(".jlog")!.textContent).toMatch(/ещё 3 раньше$/);
    fireEvent.click(screen.getByRole("button", { name: "и ещё 2" }));
    expect(parts(first).slice(-3)).toEqual(["button e", "button f", "button g"]);
    fireEvent.click(first.querySelector('[data-doc="charter"]')!);
    await waitFor(() => expect(at().textContent).toBe("/docs/sb/page/charter"));
  });
  // чьё: приёмка code-front, 24 дек. — страница тега ушла, её вопрос держит поиск: он работает и там, где карты нет
  it("тег записи — в её сведениях, нажатие ищет все записи с ним: их знает реестр, служба не спрошена", async () => {
    const spy = vi.spyOn(apiModule.api, "call");
    docs("/docs/sb/page/d-memory");
    fireEvent.click(await screen.findByRole("tab", { name: "Сведения" }));
    const tag = await waitFor(() => { const el = one('.ttags [data-tag="проект"]'); expect(el).toBeTruthy(); return el!; });
    fireEvent.click(tag);
    await waitFor(() => expect(one('nav.ttree[aria-label="Найдено"]')?.dataset.found).toBeTruthy());
    expect([screen.getByLabelText<HTMLInputElement>("Найти в документах").value, called(spy, memoryGrep)]).toEqual(["#проект", []]);
    expect(inTree("d-memory")).toBeTruthy();
    expect(at().textContent).toBe("/docs/sb/page/d-memory");
  });
  // чьё: слово владельца 23 дек. — «на телефоне раздел открывается записями, а не разбором» (задание code-design-shop)
  it("телефон: «Документы» открываются записями проекта и полем поиска над ними; рабочей сессии на экране нет", async () => {
    vi.spyOn(window, "matchMedia").mockImplementation(((q: string) => ({ matches: /max-width|coarse/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never);
    setLocal("project.last", "sb");
    page(<><At /><Docs /></>, "/docs", "/docs/:project?");
    await waitFor(() => expect(at().textContent).toBe("/docs/sb"));
    await waitFor(() => expect(one('.gal [data-page="direction"]')).toBeTruthy());
    expect([one(".tchat"), one(".tsess")]).toEqual([null, null]);
    // дела владельца руками 24 дек.: поиск на телефоне прятался за знаком структуры
    const find = screen.getByRole("button", { name: "Показать структуру" });
    expect(find.textContent).toBe("Найти запись");
    fireEvent.click(find);
    expect(document.activeElement).toBe(screen.getByLabelText("Найти в документах"));
  });

  it("9 · память отказала, когда записи уже на экране: они остаются, отказ виден в структуре словами; «Повторить» — отказа нет", async () => {
    // чьё: решение сессии дизайна (11 дек.) — отказ виден у своего и показанного не прячет
    docs("/docs/sb/page/charter");
    await waitFor(() => expect(inTree("charter")).toBeTruthy());
    mock.setMemoryDown(true);
    act(() => void reads.refetchQueries({ queryKey: [memoryBook.name] }));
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
    const drew = (await waitFor(() => apiModule.api.call(memoryLog, { project: "bot" }))).log.find((e) => e.what === "drew")!;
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
    // чьё: дизайн «Из работы в документ и обратно» — адрес ищется по списку записей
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

  it("16 · человек пишет комментарий, а у записи вышла новая версия: рамка прежняя, пока он не кончил; кончил — встаёт новая", async () => {
    // чьё: тикет pmx6r0757-w805 — новая рамка стирала набранное
    docs("/docs/bot/page/about");
    const read = () => reads.getQueriesData<OutputOf<typeof memoryBook>>({ queryKey: [memoryBook.name] }).flatMap(([, x]) => x?.docs ?? []).find((d) => d.id === "about")!.hash;
    const p = await frameOf("iframe.siteframe"), before = read();
    await p.post({ sb: "write", on: true });
    await redrawn(mock, "about");
    // экран новый реестр прочёл, а рамка — та же
    await waitFor(() => expect(read()).not.toBe(before));
    await act(async () => {});
    expect(one("iframe.siteframe")).toBe(p.frame);
    await p.post({ sb: "write", on: false });
    await waitFor(() => expect(one("iframe.siteframe")).not.toBe(p.frame));
  });

  // чьё: page/d-project-map, «Две формы записи» — страницу старит новость, а не всякая правка
  it("18 · новость позже нарисованной страницы — над ней сама новость и ход к тексту; новость того же дня, правка без новости и страница, которую рисует сайт, — слов нет", async () => {
    docs("/docs/sb/page/move-plan");
    expect((await screen.findByRole("note")).textContent).toMatch(/^С \d+ \S+ иначе: прежнее удаляется только после сверки/);
    fireEvent.click(screen.getByRole("button", { name: "Показать текст" }));
    await waitFor(() => expect(one(".tagent")?.textContent).toContain("Проект переносят по записям"));
    expect(screen.queryByRole("note")).toBeNull();
    const real = apiModule.api.call.bind(apiModule.api), drew = new Date(2026, 11, 23, 0, 30).getTime(), news = { at: Date.UTC(2026, 11, 23), text: "иначе" };
    for (const [case_, doc] of Object.entries({ "тот же день": { drawn: drew, news }, "правка без новости": { drawn: drew, news: undefined }, "рисует сайт": { drawn: undefined, news } })) {
      cleanup();
      reads.clear();
      vi.spyOn(apiModule.api, "call").mockImplementation((async (def: never, input: never) => {
        const r = await real(def, input) as OutputOf<typeof memoryBook>;
        return (def as unknown) === memoryBook ? { ...r, docs: r.docs.map((d) => ({ ...d, ...doc })) } : r;
      }) as never);
      docs("/docs/sb/page/move-plan");
      await frameOf("iframe.siteframe");
      expect(screen.queryByRole("note"), case_).toBeNull();
    }
  });

  // чьё: слово владельца 10 нояб. («не делать вложенных и скрытых вещей») — комментарий к месту открывали только клавиша C и долгое нажатие
  it("комментарий к месту — кнопкой: страница получает то же, что от клавиши C; пока место выбирают, кнопка это говорит; у текста и журнала её нет", async () => {
    docs("/docs/sb/page/d-memory");
    const p = await frameOf("iframe.siteframe"), button = () => screen.queryByRole("button", { name: "Комментарий к месту" });
    fireEvent.click(button()!);
    expect(p.win.postMessage.mock.calls).toEqual([[{ sb: "c" }, new URL(p.frame.src).origin]]);
    // чьё: w1486 — рамка ушла на чужой сайт: его слов экран не слушает
    await p.post({ sb: "mode", on: true }, "https://foreign.example");
    expect(button()!.getAttribute("aria-pressed")).toBe("false");
    await p.post({ sb: "mode", on: true });
    expect([button()!.getAttribute("aria-pressed"), button()!.textContent]).toEqual(["true", "выберите место"]);
    await p.post({ sb: "mode", on: false });
    expect([button()!.getAttribute("aria-pressed"), button()!.textContent]).toEqual(["false", ""]);
    fireEvent.click(screen.getByRole("tab", { name: "Текст" }));
    expect(button()).toBeNull();
  });

  it("страница назвала высоту — рамка в полный рост; пузырь за нижним краем колонки — колонка подвинулась к нему", async () => {
    // чьё: приёмка code-design-shop 24 дек. — «страница в рамке — по высоте содержимого, без второй прокрутки»
    docs("/docs/sb/page/d-memory");
    const p = await frameOf("iframe.siteframe"), box = one(".trec")!;
    await p.post({ sb: "size", h: 2400 });
    expect(p.frame.style.height).toBe("2400px");
    Object.defineProperty(box, "clientHeight", { value: 600 });
    await p.post({ sb: "see", top: 900, bottom: 1000 });
    expect(box.scrollTop).toBe(408);
    await p.post({ sb: "see", top: 500, bottom: 600 });
    expect(box.scrollTop).toBe(408);
    await p.post({ sb: "see", top: 100, bottom: 200 });
    expect(box.scrollTop).toBe(92);
  });

  it("17 · поиск не состоялся — на месте списка его причина и «Повторить», а не «Ничего не найдено»; пустой ответ — «Ничего не найдено»", async () => {
    // чьё: тикет pmx6r0757-w806 — ни одной машины на связи: искать некому
    // отказ — как его шлёт флот: ответ, который прошёл службы, несёт отметки пути; без них обрыв был бы у самой страницы, и слова — о нём
    const real = apiModule.api.call.bind(apiModule.api);
    let off = true;
    vi.spyOn(apiModule.api, "call").mockImplementation(((def: never, input: never) => ((def as unknown) === memoryGrep ? (off ? Promise.reject(new CallError("offline", "машина не на связи", "t1", [{ part: "services", ms: 1 }])) : Promise.resolve({ found: [] })) : real(def, input))) as never);
    docs("/docs/sb");
    fireEvent.change(await screen.findByLabelText("Найти в документах"), { target: { value: "клон" } });
    const list = () => one('nav.ttree[aria-label="Найдено"]')!;
    await waitFor(() => expect(list().textContent).toContain("не на связи"));
    expect(list().textContent).not.toContain("Ничего не найдено");
    off = false;
    fireEvent.click(within(list()).getByRole("button", { name: "Повторить" }));
    await waitFor(() => expect(list().textContent).toBe("Ничего не найдено"));
  });

  // чьё: дела владельца руками 24 дек. 2026 — точное имя стояло 46-м из 47, «одним письмом» не находило «одно письмо», за что запись нашлась, видно не было
  it("поиск словами: подошедшее имя — сразу, до ответа службы; потом её порядок, у записи — строка, за которую она нашлась, слова отмечены; Enter открывает первую", async () => {
    const real = apiModule.api.call.bind(apiModule.api);
    let answer: (found: unknown) => void = () => {};
    const spy = vi.spyOn(apiModule.api, "call").mockImplementation(((def: never, input: never) => ((def as unknown) === memoryGrep ? new Promise((ok) => (answer = ok)) : real(def, input))) as never);
    docs("/docs/sb");
    await waitFor(() => expect(inTree("charter")).toBeTruthy());
    const field = screen.getByLabelText("Найти в документах"), hits = () => all(".thit").map((x) => x.dataset.page), marks = () => all(".thit mark").map((x) => x.textContent);
    fireEvent.change(field, { target: { value: "Уставом" } });
    expect([hits(), marks()]).toEqual([["charter"], ["Устав"]]);
    await waitFor(() => expect(called(spy, memoryGrep)).toEqual([{ project: "sb", q: "уставом" }]));
    await act(async () => answer({ found: [{ doc: "d-memory", line: "что в уставе, то и действует" }, { doc: "charter", line: "Правила репозитория" }] }));
    await waitFor(() => expect(hits()).toEqual(["d-memory", "charter"]));
    expect([marks(), one(".thit .tline")!.textContent, one("nav.ttree .tnofound")!.textContent]).toEqual([["уставе", "Устав"], "что в уставе, то и действует", "2 записи"]);
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(at().textContent).toBe("/docs/sb/page/d-memory"));
  });

  it("8 · текст для агента — сам файл записи; журнал и поиск — у службы памяти; обзор «Сессия» — сообщение памяти текстом", async () => {
    // чьё: дизайн «Память проекта — папка в git» — текст для агента: тот же адрес с .md
    const spy = vi.spyOn(apiModule.api, "call");
    docs("/docs/sb/page/d-memory");
    fireEvent.click(await screen.findByRole("tab", { name: "Текст" }));
    await waitFor(() => expect(one(".tagent")?.textContent).toContain("У текста проекта один дом — папка в git"));
    expect(one(".tagent")!.textContent).toContain("Память читает и пишет машина из своего клона");
    // шапка файла — не текст для человека; целиком — сам файл, по ссылке
    expect(one(".tagent")!.textContent).not.toContain("description:");
    expect(one<HTMLAnchorElement>(".tagent .tfile-raw")!.href).toMatch(/\.md(\?|$)/);
    fireEvent.change(screen.getByLabelText("Найти в документах"), { target: { value: "клон" } });
    await waitFor(() => expect(one('nav.ttree[aria-label="Найдено"]')?.dataset.found).toBeTruthy());
    expect(inTree("d-memory")).toBeTruthy();
    expect(called(spy, memoryGrep).at(-1)).toEqual({ project: "sb", q: "клон" });
    fireEvent.change(screen.getByLabelText("Найти в документах"), { target: { value: "" } });
    // журнал проекта
    fireEvent.click(one('.tviews [data-page="log"]')!);
    await waitFor(() => expect(one('.jlog [data-doc="d-memory"]')).toBeTruthy());
    expect(one('.jlog [data-doc="charter"]')).toBeTruthy();
    expect(called(spy, memoryLog)).toContainEqual({ project: "sb" });
    fireEvent.click(one('.tviews [data-page="session"]')!);
    await waitFor(() => expect(one("[data-session] .mdshow")?.textContent).toContain("Память проекта — папка в git"));
    expect(called(spy, memoryText).at(-1)).toEqual({ project: "sb", tags: [] });
  });
});
