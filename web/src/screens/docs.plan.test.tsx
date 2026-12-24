/// <reference types="node" />
// Экран «Документы» на моке флота (проект «Бот»): обзоры значками в шапке структуры, обзор «Сессия» по тегам; нарисованное сессией
// открывается само; текст для агента — отрисованным Markdown или исходником; комментарий сразу уходит рабочей сессии; теги сессии — в
// ряду значков под полем чата и в форме открытия сессии.
import { docsSite, message, memoryBook, memoryLog, memoryText, sessionOpen, sessionUpdate, siteDb, siteGet, workDictionary, keysRoute } from "@sb/protocol";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

import * as apiModule from "../api.ts";
import type { Mock } from "../mock/fleet.ts";
import { Conversation } from "../session/Conversation.tsx";
import { NewForm } from "../shell/NewSession.tsx";
import { forShow } from "./docs/md.tsx";
// Markdown ленты экран грузит лениво: модуль в кэше заранее — отрисованный текст встаёт по сигналу, а не по времени загрузки
import "../session/Markdown.tsx";
import { all, at, called, docs, go, one, redrawn } from "../test-docs.tsx";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";

let mock: Mock;
/** Файл записи «Бота» текстом — то, что показывает вид для агента. */
const mdOf = (name: string) => mock.text(`http://mock/${name}.md?site=bot&page=${name}`);
/** Ссылки отрисованного текста: [текст, адрес]. */
const links = (root: Element | null) => [...(root?.querySelectorAll("a") ?? [])].map((a) => [a.textContent, a.getAttribute("href")]);
/** Сообщения рабочей сессии мока «Бота». */
const toChat = (spy: { mock: { calls: unknown[][] } }) => called(spy, message).filter((m) => m.to === "show@server").map((m) => m.text as string);

const LEFT = { name: docsSite("bot"), sql: "SELECT id, page, label, text FROM sb_comments WHERE ticket IS NULL ORDER BY id" };
/** Человек пишет комментарий на странице записи: здесь — в рамке этого экрана, тем же путём, что панель сайта: строка базы, за ней номер
 *  написанного экрану; нет — на другом устройстве, и экран узнаёт о строке кадром «изменилось». */
async function write(file: string, text: string, here = true): Promise<void> {
  dispatchEvent(new MessageEvent("message", { data: { sbAsk: 1, site: "bot", page: file, db: { sql: "INSERT INTO sb_comments (block, el, label, quote, text, at, page) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id", params: ["b1", "h2", "Путь работы", null, text, 1] } } }));
  const { rows } = await waitFor(() => apiModule.api.call(siteDb, LEFT));
  if (here) dispatchEvent(new MessageEvent("message", { data: { sb: "note", id: rows.at(-1)!.id }, source: one<HTMLIFrameElement>("iframe.siteframe")!.contentWindow }));
}

beforeEach(async () => void (mock = await fleetUp("sample")));
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

describe("эталон «Расход Cloudflare и список документов» — экран «Документы»", () => {
  // эталон 9 — факт: экран каждые 15 секунд брал реестр проекта целиком и журнал целиком — у PoE2 сотни тысяч знаков на опрос без изменений
  it("9 · реестр и журнал экран перечитывает по кадру «изменилось» службы памяти: кадров нет — запросов нет, дерево на месте; запись поправлена — по одному запросу", async () => {
    // чьё: дизайн «Страница узнаёт об изменении» — опроса журнала «после строки» у экрана нет: об изменении говорит хозяин записей
    const spy = vi.spyOn(apiModule.api, "call");
    docs("/docs/bot/at");
    const books = () => called(spy, memoryBook).length, logs = () => called(spy, memoryLog).length;
    await waitFor(() => expect(books()).toBeGreaterThan(0));
    await waitFor(() => expect(logs()).toBeGreaterThan(0));
    const shown = () => all("[data-doc]").map((x) => x.dataset.doc);
    await act(() => vi.advanceTimersByTimeAsync(5000));
    const before = { books: books(), logs: logs(), shown: shown() };
    // минута без кадров: ни реестр, ни журнал не берутся, показанное на месте
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect([books(), logs()]).toEqual([before.books, before.logs]);
    expect(shown()).toEqual(before.shown);
    // запись поправила сессия: служба сказала «изменилось» — реестр и журнал перечитаны по разу, в журнале — новая строка
    await redrawn(mock, "about");
    await waitFor(() => expect(books()).toBe(before.books + 1));
    await act(() => vi.advanceTimersByTimeAsync(45_000));
    expect([books(), logs()]).toEqual([before.books + 1, before.logs + 1]);
    const log = (await spy.mock.results[spy.mock.calls.findLastIndex((c) => c[0] === memoryLog)].value) as { log: Array<{ doc: string; what: string; text: string }> };
    expect(log.log[0]).toMatchObject({ doc: "about", what: "drew", text: "поправлен по комментариям" });
  });
});

describe("эталоны «Скилы из документов» — экран «Документы»", () => {
  it("эталон 26 · обзоры — значками: в структуре обзоров нет, два значка в шапке с именами, открытый нажат", async () => {
    // чьё: код — обзоры проекта значками в шапке структуры, в структуре только места и документы
    docs("/docs/bot/page/log");
    const views = await waitFor(() => { const el = all("nav.tviews [data-page]"); expect(el).toHaveLength(2); return el; });
    expect(views.map((b) => [b.dataset.page, b.getAttribute("aria-label")])).toEqual([["log", "Журнал"], ["session", "Сессия"]]);
    expect(views.map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
    // в структуре — документы, обзоров нет
    await waitFor(() => expect(one('nav.ttree [data-page="charter"]')).toBeTruthy());
    for (const id of ["log", "session"]) expect(one(`nav.ttree [data-page="${id}"]`)).toBeNull();
    // значок открывает свой обзор и встаёт нажатым
    fireEvent.click(views[1]);
    await waitFor(() => expect(at().textContent).toBe("/docs/bot/page/session"));
    await waitFor(() => expect(one('nav.tviews [data-page="session"]')!.getAttribute("aria-pressed")).toBe("true"));
    expect(one('nav.tviews [data-page="log"]')!.getAttribute("aria-pressed")).toBe("false");
  });

  it("эталон 25 · обзор «Сессия»: нажать тег — в тексте памяти появляются его записи; записи корня остаются", async () => {
    // чьё: код — экран показывает ответ службы памяти {project, tags} отрисованным Markdown
    const spy = vi.spyOn(apiModule.api, "call");
    docs("/docs/bot/page/session");
    const text = () => one('[data-layer="memory"] .spre')?.textContent ?? "";
    await waitFor(() => expect(text()).toContain("Проект — бот, который проходит кампанию игры без человека"));
    expect(called(spy, memoryText).at(-1)).toEqual({ project: "bot", tags: [] });
    expect(text()).not.toContain("Бой не зависит от кампании");
    // запись индекса — ссылкой: имя и адрес
    await waitFor(() => expect(links(one('[data-layer="memory"] .spre'))).toContainEqual(["Кто зависит от боя", "page/deps-fight"]));
    // теги — из словаря проекта, ни один не нажат
    const tag = one<HTMLButtonElement>('[aria-label="Теги сессии"] [data-tag="бой"]')!;
    expect(all('[aria-label="Теги сессии"] [data-tag]').map((x) => x.dataset.tag)).toEqual(["процесс", "зависимости", "бой", "боссы", "движение", "кампания", "платформа"]);
    expect(all('[aria-label="Теги сессии"] [aria-pressed="true"]')).toHaveLength(0);
    fireEvent.click(tag);
    await waitFor(() => expect(text()).toContain("Бой не зависит от кампании"));
    expect(called(spy, memoryText).at(-1)).toEqual({ project: "bot", tags: ["бой"] });
    expect(one('[aria-label="Теги сессии"] [data-tag="бой"]')!.getAttribute("aria-pressed")).toBe("true");
    expect(text()).toContain("Проект — бот, который проходит кампанию игры без человека");
  });

  it("эталон 33 · сессия нарисовала документ: он встал в структуру и открылся сам, над полем чата пусто", async () => {
    // чьё: дизайн «Разбор карточками», принят 1 дек. — окна изменений над чатом нет
    docs("/docs/bot");
    await screen.findByLabelText("Сообщение сессии");
    await waitFor(() => expect(one('nav.ttree [data-page="charter"]')).toBeTruthy());
    expect(one(".tray")).toBeNull();
    // рабочая сессия рисует срез: ход мока идёт по его тикам
    await waitFor(() => apiModule.api.call(message, { to: "show@server", text: "[Бот · at/]\nпокажи, как идёт тикет" }));
    expect(mock.state.sessions["show@server"].state).toBe("busy");
    await waitFor(() => { mock.tick(); expect(mock.state.sessions["show@server"].state).toBe("idle"); });
    const drawn = (await waitFor(() => apiModule.api.call(memoryLog, { project: "bot" }))).log.filter((e) => e.what === "drew" && e.who === "show@server" && e.doc === "view-1");
    expect(drawn).toHaveLength(1);
    // документ встал в структуру, над полем чата по-прежнему пусто
    await waitFor(() => expect(one('nav.ttree [data-page="view-1"]')).toBeTruthy());
    // строку журнала экран получил: нарисованный документ открылся сам
    await waitFor(() => expect(at().textContent).toBe("/docs/bot/page/view-1"));
    expect(one(".tray")).toBeNull();
  });

  it("эталон 39 · Markdown отрисован: у версии для агента заголовки — элементы, знаков разметки и шапки файла в тексте нет", async () => {
    // чьё: код — MdText показывает текст службы компонентом ленты; forShow держит перенос строки жёстким
    const md = mdOf("charter");
    const title = md.split("\n").find((l) => l.startsWith("# "))!;
    expect(md).toContain("\n## ");
    docs("/docs/bot/page/charter");
    fireEvent.click(await screen.findByRole("tab", { name: "Версия для агента" }));
    const shown = await waitFor(() => { const el = one('.tagent [data-agent="charter"][data-view="shown"] .md'); expect(el?.querySelector("h1")).toBeTruthy(); return el!; });
    expect(shown.querySelector("h1")!.textContent).toBe(title.slice(2));
    expect(shown.querySelector("h2")).toBeTruthy();
    expect(shown.textContent).not.toMatch(/(^|\n)#{1,2} /);
    // шапки файла в отрисованном нет: ключи и пути — не текст для человека
    expect(md).toMatch(/^---\n[\s\S]*\ntype: /);
    expect(shown.textContent).not.toContain("type: ");
  });

  it("эталон 40 · исходник как в редакторе: кнопка — строки текста по одной, выбор один на экран и действует в обзоре «Сессия», второе нажатие возвращает отрисованный", async () => {
    // чьё: код — SourceToggle и MdText: выбор в локальном ключе docs.md.source
    const md = mdOf("charter");
    docs("/docs/bot/page/charter");
    fireEvent.click(await screen.findByRole("tab", { name: "Версия для агента" }));
    await waitFor(() => expect(one('[data-agent="charter"][data-view="shown"] .md h1')).toBeTruthy());
    const toggle = one<HTMLButtonElement>(".tagent [data-md-source]")!;
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(toggle);
    const pre = await waitFor(() => { const el = one('pre.mdcode[data-agent="charter"][data-view="source"]'); expect(el).toBeTruthy(); return el!; });
    expect(one('[data-agent="charter"][data-view="shown"]')).toBeNull();
    const lines = [...pre.querySelectorAll(".mdline")];
    expect(lines).toHaveLength(md.split("\n").length);
    expect(lines.map((l) => l.textContent)).toEqual(md.split("\n").map((l) => `${l || " "}\n`));
    expect(one(".tagent [data-md-source]")!.getAttribute("aria-pressed")).toBe("true");
    // тот же выбор в обзоре «Сессия»: текст памяти — исходником
    fireEvent.click(one('nav.tviews [data-page="session"]')!);
    await waitFor(() => expect(at().textContent).toBe("/docs/bot/page/session"));
    await waitFor(() => expect(one('[data-layer="memory"] [data-view="source"]')).toBeTruthy());
    expect(one('[data-session] [data-view="shown"]')).toBeNull();
    // кнопка в строке слоя возвращает отрисованный вид всему экрану
    const again = one<HTMLButtonElement>('[data-layer="memory"] .lwhere [data-md-source]')!;
    expect(again.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(again);
    await waitFor(() => expect(one('[data-layer="memory"] [data-view="shown"] .md')).toBeTruthy());
    expect(one('[data-session] [data-view="source"]')).toBeNull();
  });

  it("эталон 41 · адрес в тексте — ссылка в пульте: клик по page/… открывает документ, по at/… — место, новая вкладка не открывается", async () => {
    // чьё: код — адрес делает ссылкой общий показ текста (эталоны — session/addr.test.tsx), MdText ведёт по ней пульт
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    docs("/docs/bot/page/deps-fight");
    fireEvent.click(await screen.findByRole("tab", { name: "Версия для агента" }));
    const shown = await waitFor(() => { const el = one('[data-agent="deps-fight"][data-view="shown"]'); expect(links(el)).toContainEqual(["page/flow-bug", "page/flow-bug"]); return el!; });
    expect(links(shown)).toContainEqual(["at/campaign", "at/campaign"]);
    fireEvent.click(shown.querySelector('a[href="page/flow-bug"]')!);
    await waitFor(() => expect(at().textContent).toBe("/docs/bot/page/flow-bug"));
    cleanup();
    docs("/docs/bot/page/deps-fight");
    fireEvent.click(await screen.findByRole("tab", { name: "Версия для агента" }));
    const place = await waitFor(() => { const el = one('[data-agent="deps-fight"] a[href="at/campaign"]'); expect(el).toBeTruthy(); return el!; });
    fireEvent.click(place);
    await waitFor(() => expect(at().textContent).toBe("/docs/bot/at/campaign"));
    expect(open).not.toHaveBeenCalled();
  });

  it("эталон 42 · комментарий сразу уходит сессии: строка о документе и «метка»: текст, затем комментарий помечен её именем и второй раз не уходит", async () => {
    // чьё: код — Docs: неотправленные комментарии базы сайта (site.db) → message рабочей сессии → UPDATE sb_comments SET ticket
    const charter = (await waitFor(() => apiModule.api.call(memoryBook, { project: "bot" }))).docs.find((d) => d.id === "charter")!;
    expect(charter.page).toBeTruthy();
    const spy = vi.spyOn(apiModule.api, "call");
    docs("/docs/bot/page/charter");
    await waitFor(() => expect(one<HTMLIFrameElement>("iframe.siteframe")).toBeTruthy());
    await screen.findByLabelText("Сообщение сессии");
    const selects = () => called(spy, siteDb).filter((x) => /^SELECT .* FROM sb_comments WHERE ticket IS NULL/.test(x.sql));
    await waitFor(() => expect(selects().length).toBeGreaterThan(0));
    expect(toChat(spy)).toHaveLength(0);
    // страница пишет комментарий в базу сайта — тем же путём, что панель сайта; о записи экран узнаёт от службы сайтов кадром «изменилось»
    await write(charter.page!, "добавь шаг дедупа");
    const sent = await waitFor(() => { const m = toChat(spy); expect(m).toHaveLength(1); return m[0]; });
    const [head, ...body] = sent.split("\n");
    expect(head).toBe(`[Бот / ${charter.title} · page/charter]`);
    expect(body).toEqual(["«Путь работы»: добавь шаг дедупа"]);
    // отправленное помечено именем рабочей сессии: неотправленных в базе нет
    await waitFor(() => expect(called(spy, siteDb).filter((x) => /^UPDATE sb_comments SET ticket = \? WHERE ticket IS NULL AND id IN \(\?\)$/.test(x.sql))).toHaveLength(1));
    expect(called(spy, siteDb).find((x) => x.sql.startsWith("UPDATE"))!.params).toEqual(["show@server", expect.any(Number)]);
    expect((await waitFor(() => apiModule.api.call(siteDb, LEFT))).rows).toEqual([]);
    // пометка — запись базы сайта: служба сказала «изменилось», экран перечитал базу, второго сообщения нет
    const isSelect = (c: unknown[]) => c[0] === siteDb && /^SELECT .* FROM sb_comments WHERE ticket IS NULL/.test((c[1] as { sql: string }).sql);
    const n = spy.mock.calls.findIndex((c) => c[0] === siteDb && (c[1] as { sql: string }).sql.startsWith("UPDATE"));
    const i = await waitFor(() => { const k = spy.mock.calls.findIndex((c, j) => j >= n && isSelect(c)); expect(k).toBeGreaterThanOrEqual(0); return k; });
    expect(((await waitFor(() => spy.mock.results[i].value)) as { rows: unknown[] }).rows).toEqual([]);
    expect(toChat(spy)).toHaveLength(1);
  });

  // чьё: слово владельца 23 дек. — комментарий остаётся его путём поправить что угодно и хуже стать не должен
  // чьё: приёмка code-design-shop 24 дек. — выбирать сессию ради комментария — лишняя работа владельцу
  it("сессия не выбрана, а та, что вела сайт, не работает — комментарий уходит корневой проекта", async () => {
    const root = mock.state.sessions["cto@server"];
    mock.state.projects.find((p) => p.id === "bot")!.root = root.serial;
    mock.setRow("show@server", { state: "stopped" });
    const spy = vi.spyOn(apiModule.api, "call"), to = () => called(spy, message).map((m) => m.to);
    docs("/docs/bot/page/charter");
    const page = (await waitFor(() => apiModule.api.call(memoryBook, { project: "bot" }))).docs.find((d) => d.id === "charter")!.page;
    await waitFor(() => expect(one(".tchat .tsess")?.textContent).toBe("СТО"));
    await write(page!, "короче");
    await waitFor(() => expect(to()).toEqual(["cto@server"]));
    // чьё: приёмка code-front 24 дек. — ушёл комментарий молча: кому, человек не видел
    await waitFor(() => expect([one(".tsent")?.textContent, one(".tsent")?.getAttribute("href")]).toEqual(["Ушло, ответит cto", "/work/cto@server"]));
    expect(one(".tunsent")).toBeNull();
  });
  // чьё: дев-флот 24 дек. 2026, поезд 54 (pmx6r0757-w1280) — комментарий выбранной сессии увела вторая открытая страница: у неё рабочей стояла корневая
  it("написан на другом устройстве — эта страница его не шлёт, а говорит «не отправлен»; выбрали сессию рукой — ушёл ей, один раз", async () => {
    const spy = vi.spyOn(apiModule.api, "call"), to = () => called(spy, message).map((m) => m.to);
    docs("/docs/bot/page/charter");
    const row = (await waitFor(() => apiModule.api.call(memoryBook, { project: "bot" }))).docs.find((d) => d.id === "charter")!;
    await waitFor(() => expect(one(".siteframe")).toBeTruthy());
    await write(row.page!, "короче", false);
    const says = await waitFor(() => { const el = one(".tunsent"); expect(el).toBeTruthy(); return el!; });
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(to()).toEqual([]);
    fireEvent.click(within(says).getByRole("button", { name: "Рабочая сессия" }));
    fireEvent.click(await waitFor(() => { const el = one('[data-session="cto@server"]'); expect(el).toBeTruthy(); return el!; }));
    await waitFor(() => expect(one(".tunsent")).toBeNull());
    expect(to()).toEqual(["cto@server"]);
  });
  // чьё: приёмка code-front 24 дек. — экран переживает переход в другой проект, а имена записей и номера комментариев там повторяются
  it("перешли в другой проект, к записи с тем же именем: ни «Ушло», ни отправки чужого комментария с тем же номером", async () => {
    const spy = vi.spyOn(apiModule.api, "call"), to = () => called(spy, message).map((m) => m.to), of = async (project: string) => (await waitFor(() => apiModule.api.call(memoryBook, { project }))).docs;
    const there = (await of("sb")).map((d) => d.id), both = (await of("bot")).find((d) => there.includes(d.id))!;
    docs(`/docs/bot/page/${both.id}`);
    await waitFor(() => expect(one(".siteframe")).toBeTruthy());
    await waitFor(() => expect(one(".tchat .tsess")).toBeTruthy());
    await write(both.page!, "короче");
    await waitFor(() => expect(one(".tsent")).toBeTruthy());
    // номер, который в другом проекте достанется чужому комментарию
    const next = Number(called(spy, siteDb).find((x) => x.sql.startsWith("UPDATE"))!.params!.at(-1)) + 1;
    await act(async () => void dispatchEvent(new MessageEvent("message", { data: { sb: "note", id: next }, source: one<HTMLIFrameElement>("iframe.siteframe")!.contentWindow })));
    const n = to().length;
    await go(`/docs/sb/page/${both.id}`);
    await waitFor(() => expect(at().textContent).toBe(`/docs/sb/page/${both.id}`));
    await waitFor(() => expect(one(".siteframe")).toBeTruthy());
    expect(one(".tsent")).toBeNull();
    dispatchEvent(new MessageEvent("message", { data: { sbAsk: 1, site: "sb", page: (await of("sb")).find((d) => d.id === both.id)!.page, db: { sql: "INSERT INTO sb_comments (block, el, label, quote, text, at, page) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id", params: ["b1", "h2", "Путь работы", null, "чужое", 1] } } }));
    await waitFor(() => expect(one(".tunsent")).toBeTruthy());
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(to().length).toBe(n);
  });
  it("рабочей сессии нет — запись говорит, что комментарий не отправлен, и даёт выбрать кому; выбрали — ушёл, слова больше нет", async () => {
    const real = apiModule.api.call.bind(apiModule.api), spy = vi.spyOn(apiModule.api, "call").mockImplementation((async (def: unknown, input: unknown) => { const r = await (real as any)(def, input); return def === siteGet ? { ...r, by: undefined } : r; }) as never);
    docs("/docs/bot/page/charter");
    const row = (await waitFor(() => apiModule.api.call(memoryBook, { project: "bot" }))).docs.find((d) => d.id === "charter")!;
    await waitFor(() => expect(one(".siteframe")).toBeTruthy());
    expect(one(".tunsent")).toBeNull();
    await write(row.page!, "короче");
    const says = await waitFor(() => { const el = one(".tunsent"); expect(el).toBeTruthy(); return el!; });
    expect([says.textContent, toChat(spy)]).toEqual(["Комментарий не отправлен Выбрать сессию", []]);
    fireEvent.click(within(says).getByRole("button", { name: "Рабочая сессия" }));
    fireEvent.click(await waitFor(() => { const el = one('[data-session="show@server"]'); expect(el).toBeTruthy(); return el!; }));
    await waitFor(() => expect(toChat(spy)).toEqual([`[Бот / ${row.title} · page/charter]\n«Путь работы»: короче`]));
    await waitFor(() => expect(one(".tunsent")).toBeNull());
  });

  it("теги сессии в ряду значков: кнопка есть у проекта со словарём, выбор уходит в документ сессии; у проекта без словаря кнопки нет", async () => {
    // чьё: код — теги из словаря устава проекта сессии; выбор — session.update {patch: {tags}}
    page(<Conversation callsign="show@server" />, "/work/show@server");
    const row = await screen.findByRole("group", { name: "Документ сессии" });
    const button = await within(row).findByRole("button", { name: "Теги" });
    expect(button.getAttribute("data-tags")).toBe("");
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.click(button);
    const box = await waitFor(() => { const el = one('[data-tag="бой"]'); expect(el).toBeTruthy(); return el!; });
    expect(all("[data-tag]").map((x) => x.dataset.tag)).toEqual(["процесс", "зависимости", "бой", "боссы", "движение", "кампания", "платформа"]);
    fireEvent.click(box.matches("input") ? box : box.querySelector("input")!);
    await waitFor(() => expect(called(spy, sessionUpdate)).toEqual([{ to: "show@server", patch: { tags: ["бой"] } }]));
    await waitFor(() => expect(within(row).getByRole("button", { name: "Теги" }).getAttribute("data-tags")).toBe("бой"));
    cleanup();
    // проект без словаря тегов: кнопки нет, соседние значки на месте
    page(<Conversation callsign="docs@laptop" />, "/work/docs@laptop");
    const other = await screen.findByRole("group", { name: "Документ сессии" });
    expect(within(other).getByRole("button", { name: "Режим" })).toBeTruthy();
    expect(within(other).queryByRole("button", { name: "Теги" })).toBeNull();
  });

  // чьё: слово владельца 16 дек. — «баг не видно и не возможно выбрать теги памяти в юай на примере мастерской слот ген»
  it("теги сессии проекта-мастерской: словарь — из определения мастерской; кнопка есть, выбор уходит в документ сессии", async () => {
    page(<Conversation callsign="show@server" />, "/work/show@server");
    await screen.findByRole("group", { name: "Документ сессии" });
    // сессия проекта-мастерской «Арена»: открыта запросом — в картине мока таких нет
    await waitFor(() => apiModule.api.call(sessionOpen, { to: "@server", spec: { name: "arena-coder", cwd: "~/arena", key: "claude", model: "claude-fable-5-2", project: "arena" } }));
    cleanup();
    page(<Conversation callsign="arena-coder@server" />, "/work/arena-coder@server");
    const row = await screen.findByRole("group", { name: "Документ сессии" });
    const button = await within(row).findByRole("button", { name: "Теги" });
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.click(button);
    const box = await waitFor(() => { const el = one('[data-tag="бот"]'); expect(el).toBeTruthy(); return el!; });
    expect(all("[data-tag]").map((x) => x.dataset.tag)).toEqual(["бот"]);
    fireEvent.click(box.matches("input") ? box : box.querySelector("input")!);
    await waitFor(() => expect(called(spy, sessionUpdate)).toEqual([{ to: "arena-coder@server", patch: { tags: ["бот"] } }]));
    await waitFor(() => expect(within(row).getByRole("button", { name: "Теги" }).getAttribute("data-tags")).toBe("бот"));
  });

  it("теги в форме открытия сессии: у проекта со словарём — группа «Теги», выбранный тег уходит в spec; у проекта без словаря группы нет", async () => {
    // чьё: код — теги из словаря устава выбранного проекта идут в spec.tags запроса session.open
    // без аккаунтов форма сессию не откроет
    void apiModule.api.call(keysRoute, { project: "bot", all: true });
    page(<NewForm />, "/new?machine=laptop&project=bot&cwd=" + encodeURIComponent("~/projects/bot"));
    const tag = await screen.findByRole("checkbox", { name: "Бой" });
    expect(screen.getByText("Теги")).toBeTruthy();
    fireEvent.click(tag);
    fireEvent.change(screen.getByLabelText("Имя"), { target: { value: "fight" } });
    const spy = vi.spyOn(apiModule.api, "call");
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: /Открыть сессию|Создать папку и открыть/ }).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: /Открыть сессию|Создать папку и открыть/ }));
    await waitFor(() => expect(called(spy, sessionOpen)).toHaveLength(1));
    expect(called(spy, sessionOpen)[0].spec).toMatchObject({ name: "fight", project: "bot", tags: ["бой"] });
    cleanup();
    page(<NewForm />, "/new?machine=laptop&project=site&cwd=" + encodeURIComponent("~/projects/site"));
    await screen.findByText("Режим");
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: /Открыть сессию/ }).disabled).toBe(false));
    expect(screen.queryByText("Теги")).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Бой" })).toBeNull();
  });
});

describe("словарь проекта — общим запросом работы проекта", () => {
  /** Строки структуры: места — именами, документы — заголовками. */
  const tree = () => all('nav[aria-label="Структура"] .tname, nav[aria-label="Структура"] .tfile').map((x) => (x.textContent ?? "").trim());
  it("места и виды — из словаря мастерской проекта", async () => {
    // чьё: слово владельца — дом словаря проекта — его определение
    const spy = vi.spyOn(apiModule.api, "call");
    docs("/docs/arena/at/move");
    await waitFor(() => expect(tree()).toEqual(["Правила проекта", "Бой", "Движение", "Сундуки по дороге", "Правила: Движение", "Двери арены", "Ферма"]));
    expect(called(spy, workDictionary)).toEqual([{ project: "arena" }]);
    // вид документа назван словом словаря мастерской; место на карте — виды стоят заголовками, в порядке словаря
    expect(all(".gal h3").map((x) => x.textContent)).toEqual(["Умения 1", "Правила 1"]);
  });

  it("экран и чат его сессии просят словарь один раз", async () => {
    const spy = vi.spyOn(apiModule.api, "call");
    docs("/docs/sb/at");
    await waitFor(() => expect(document.querySelector('.docval[aria-label="Теги"]')).toBeTruthy());
    expect(called(spy, workDictionary)).toEqual([{ project: "sb" }]);
  });
  it("проект без словаря: записи видны — место под своим путём, вида у записи не видно: его имя — служебное слово; экран не пуст", async () => {
    // чьё: слово владельца — определение не применено: словарь пуст, отказа нет
    const call = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation(((def: unknown, input: unknown) => (def === workDictionary ? Promise.resolve({ kinds: [], places: [], tags: [], asks: [] }) : (call as any)(def, input))) as any);
    docs("/docs/arena/at/move");
    await waitFor(() => expect(tree()).toEqual(["Правила проекта", "farm", "fight", "move", "Правила: Движение", "Сундуки по дороге", "doors"]));
    expect(all(".vkind").map((x) => x.textContent)).not.toContain("rules");
    expect(screen.queryByText("У проекта пока нет документов.")).toBeNull();
  });
});

describe("forShow — текст службы для отрисовки", () => {
  it("соседние строки — жёстким переносом, пустая строка остаётся границей абзаца", () => {
    // чьё: код — перенос строки в тексте службы значим
    expect(forShow("первая\nвторая\n\nабзац")).toBe("первая  \nвторая\n\nабзац");
    // рисунок — на странице записи: подписи без разметки склеились бы; в блоке кода он — текст
    expect(forShow('до\n\n<svg viewBox="0 0 9 9">\n<text>да</text>\n</svg>\n\nпосле')).toBe("до\n\nпосле");
    expect(forShow("```\n<svg><text>да</text></svg>\n```")).toBe("```\n<svg><text>да</text></svg>\n```");
    // шапка — только в начале файла: черта посреди текста остаётся
    expect(forShow("---\nname: а\n---\n\nтекст\n\n---\n\nещё")).toBe("текст\n\n---\n\nещё");
  });
  it("внутри блока кода текст не меняется", () => {
    // чьё: код — блок кода между ``` не трогается
    const code = "```\npage/charter\nстрока\n```";
    expect(forShow(`до\n${code}\nпосле`)).toBe(`до\n${code}\nпосле`);
  });
});
