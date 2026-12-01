/// <reference types="node" />
// Эталоны дизайна «Скилы из документов» — экран «Документы» на моке флота (проект «Бот»): обзор «Сессия» по тегам, обзоры
// значками в шапке структуры, слово человека — только на странице документа и применяется сразу, окна изменений над чатом нет,
// журнал без цитаты слов; текст для агента — отрисованным Markdown или исходником; комментарий сразу уходит рабочей сессии;
// теги сессии — в ряду значков под полем чата и в форме открытия сессии.
import { Say, docBook, docGet, docLog, docRemove, docSay, docSession, docsSite, message, sessionOpen, sessionUpdate, siteDb } from "@sb/protocol";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

import * as apiModule from "../api.ts";
import { setLocal } from "../lib/local.ts";
import type { Mock } from "../mock/fleet.ts";
import { useUi } from "../common.tsx";
import { Conversation } from "../session/Conversation.tsx";
import { NewForm } from "../shell/NewSession.tsx";
import { Steps } from "../shell/Page.tsx";
import { useFleet } from "../store/fleet.ts";
import { Docs } from "./Docs.tsx";
import { forShow } from "./docs/md.tsx";
// Markdown ленты экран грузит лениво: модуль в кэше заранее — отрисованный текст встаёт по сигналу, а не по времени загрузки
import "../session/Markdown.tsx";

let mock: Mock;
let link: { close(): void } | null = null;
/** Где страница и с каким состоянием перехода: часть, которую документ покажет. */
const At = () => { const l = useLocation(); return <output data-testid="at" data-sel={(l.state as { sel?: string } | null)?.sel ?? ""}>{l.pathname}</output>; };
const at = () => screen.getByTestId("at");
function wrap(ui: ReactNode, to: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<MantineProvider env="test"><QueryClientProvider client={qc}><MemoryRouter initialEntries={[to]}><At /><Steps />{ui}</MemoryRouter></QueryClientProvider></MantineProvider>);
}
/** Экран «Документы» — теми же адресами, что в приложении. */
const docs = (to: string) => wrap(
  <Routes>
    {["/docs/:project?", "/docs/:project/at/*", "/docs/:project/page/:page", "/docs/:project/tag/:tag"].map((p) => <Route key={p} path={p} element={<Docs />} />)}
    <Route path="*" element={null} />
  </Routes>, to);
const page = (ui: ReactNode, to = "/") => wrap(<Routes><Route path="*" element={ui} /></Routes>, to);
const called = (spy: { mock: { calls: unknown[][] } }, def: unknown) => spy.mock.calls.filter((c) => c[0] === def).map((c) => c[1] as any);
/** Подменить ответ одного запроса, взяв за основу настоящий ответ мока. */
function remap(name: string, reply: (real: any) => unknown) {
  const real = apiModule.api.call.bind(apiModule.api);
  return vi.spyOn(apiModule.api, "call").mockImplementation(((def: any, input: any) => (def.name === name ? real(def, input).then(reply) : real(def, input))) as never);
}
const one = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T & HTMLElement>(sel);
const all = <T extends Element = HTMLElement>(sel: string) => [...document.querySelectorAll<T & HTMLElement>(sel)];
const SAY_BUTTONS = /^(Да|Нет|Снять)$/;
/** Ссылки отрисованного текста: [текст, адрес]. */
const links = (root: Element | null) => [...(root?.querySelectorAll("a") ?? [])].map((a) => [a.textContent, a.getAttribute("href")]);
/** Закреплённые секции документа в обзоре «Сессия» — отрисованным текстом. */
const fixes = (doc: string) => [...(one(`[data-prompt="${doc}"]`)?.querySelectorAll(".sfix") ?? [])].map((x) => (x.textContent ?? "").trim());
/** Сообщения рабочей сессии мока «Бота». */
const toChat = (spy: { mock: { calls: unknown[][] } }) => called(spy, message).filter((m) => m.to === "show@server").map((m) => m.text as string);

beforeEach(async () => {
  apiModule.connect();
  mock = apiModule.mock!;
  // первый кадр мока: waitFor двигает часы теста, пока он не придёт; связь остаётся — страница видит, как меняются сессии
  await waitFor(() => new Promise<void>((done) => {
    link = mock.transport.open("page", { onFrame: (f) => (useFleet.getState().apply(f), done()) });
  }));
  localStorage.clear();
  // вид текста для агента — отрисованный: выбор одного теста не переходит в другой
  setLocal("docs.md.source", false);
  setLocal("docs.session.tags.bot", []);
  useUi.setState({ inspector: false });
});
afterEach(() => (cleanup(), vi.restoreAllMocks(), link?.close(), mock.stop()));

describe("эталон «Расход Cloudflare и список документов» — экран «Документы»", () => {
  // эталон 9 — факт: экран каждые 15 секунд брал реестр проекта целиком и журнал целиком — у PoE2 сотни тысяч знаков на опрос без изменений
  it("9 · экран спрашивает реестр по номеру строки журнала: номер не вырос — запросов реестра нет, дерево на месте; вырос — один запрос", async () => {
    const spy = vi.spyOn(apiModule.api, "call");
    docs("/docs/bot/at");
    const books = () => called(spy, docBook).length, polls = () => called(spy, docLog).filter((i) => i.after !== undefined);
    await waitFor(() => expect(books()).toBeGreaterThan(0));
    await waitFor(() => expect(polls().length).toBeGreaterThan(0));
    // документ без закреплённого и предложений: его можно убрать
    // мок отвечает по часам теста: их двигает ожидание
    const book = await waitFor(() => apiModule.api.call(docBook, { project: "bot" }));
    const free = book.docs.find((d) => !book.parts.some((p) => p.doc === d.id))!;
    const line = polls().at(-1).after as number;
    const shown = () => all("[data-doc]").map((x) => x.dataset.doc);
    const before = { books: books(), polls: polls().length, shown: shown() };
    // сроки опроса без изменений: опрос — только журнал «после строки», реестр не берётся, показанное на месте
    await act(() => vi.advanceTimersByTimeAsync(45_000));
    expect(polls().length).toBeGreaterThanOrEqual(before.polls + 2);
    expect(polls().at(-1)).toEqual({ project: "bot", after: line });
    expect(books()).toBe(before.books);
    expect(shown()).toEqual(before.shown);
    // в журнале появилась строка — «убран»: следующий опрос приносит номер больше, экран один раз перечитывает реестр
    await waitFor(() => apiModule.api.call(docRemove, { project: "bot", doc: free.id }));
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    await waitFor(() => expect(books()).toBe(before.books + 1));
    await waitFor(() => expect(polls().at(-1)).toEqual({ project: "bot", after: line + 1 }));
    await act(() => vi.advanceTimersByTimeAsync(45_000));
    expect(books()).toBe(before.books + 1);
  });
});

describe("эталоны «Скилы из документов» — экран «Документы»", () => {
  it("эталон 26 · обзоры — значками: в структуре обзоров нет, четыре значка в шапке с именами, открытый нажат; обзор места — в списке документов места", async () => {
    // чьё: код — обзоры проекта значками в шапке структуры, в структуре только места и документы
    docs("/docs/bot/page/log");
    const views = await waitFor(() => { const el = all("nav.tviews [data-page]"); expect(el).toHaveLength(4); return el; });
    expect(views.map((b) => [b.dataset.page, b.getAttribute("aria-label")])).toEqual([["wait", "Ждёт слова"], ["log", "Журнал"], ["map", "Карта проекта"], ["session", "Сессия"]]);
    expect(views.map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "true", "false", "false"]);
    // в проекте есть часть, что ждёт слова: значок «Ждёт слова» помечен, у остальных метки нет
    await waitFor(() => expect(views[0]!.querySelector(".tmark.ask")).toBeTruthy());
    expect(views.slice(1).some((b) => b.querySelector(".tmark.ask"))).toBe(false);
    // в структуре — документы, обзоров нет
    expect(one('nav.ttree [data-page="charter"]')).toBeTruthy();
    for (const id of ["wait", "log", "map", "session"]) expect(one(`nav.ttree [data-page="${id}"]`)).toBeNull();
    // значок открывает свой обзор и встаёт нажатым
    fireEvent.click(views[3]!);
    await waitFor(() => expect(at().textContent).toBe("/docs/bot/page/session"));
    await waitFor(() => expect(one('nav.tviews [data-page="session"]')!.getAttribute("aria-pressed")).toBe("true"));
    expect(one('nav.tviews [data-page="log"]')!.getAttribute("aria-pressed")).toBe("false");
    cleanup();
    // обзор места — в списке документов своего места, рядом с его документами; в структуре его нет
    docs("/docs/bot/at/fight");
    const list = await waitFor(() => { const el = one('[aria-label="Документы места"]'); expect(el?.querySelector('[data-view="deps-fight"]')).toBeTruthy(); return el!; });
    expect([...list.querySelectorAll<HTMLElement>('[data-view^="review-"]')].map((x) => x.dataset.view)).toEqual(["review-etalon-fight"]);
    expect(within(list.querySelector<HTMLElement>('[data-view="review-etalon-fight"]')!).getByText("Эталоны на ревью")).toBeTruthy();
    expect(one('nav.ttree [data-page^="review-"]')).toBeNull();
  });

  it("эталон 25 · обзор «Сессия»: нажать тег — его закреплённое в промпте, его документы в индексе; скилы те же", async () => {
    // чьё: код — экран показывает ответ doc.session {project, tags}: промпт, скилы и индекс по порядку прихода; текст — отрисованным
    // Markdown, ссылка индекса — с именем документа и его адресом
    const spy = vi.spyOn(apiModule.api, "call");
    docs("/docs/bot/page/session");
    const prompt = () => one('[data-layer="prompt"]')!.textContent ?? "";
    const index = () => links(one('[data-layer="index"] .spre'));
    const skills = () => all("[data-skill]").map((x) => [x.dataset.skill, x.querySelector(".mono")?.textContent]);
    await waitFor(() => expect(fixes("about")).toContain("Проект — бот, который проходит кампанию игры без человека"));
    expect(all("[data-layer]").map((x) => x.dataset.layer)).toEqual(["prompt", "skills", "index"]);
    expect(called(spy, docSession).at(-1)).toEqual({ project: "bot", tags: [] });
    // без тегов: закреплённое документов корня — всем; закреплённого места «Бой» нет; в индексе — документы тегов «в индекс»
    expect(one('[data-prompt="deps-fight"]')).toBeNull();
    expect(prompt()).not.toContain("Бой не зависит от кампании");
    await waitFor(() => expect(index()).toContainEqual(["Кто зависит от боя", "page/deps-fight"]));
    expect(index().map(([text]) => text)).not.toContain("Бой: уклонение");
    const before = skills();
    expect(before).toEqual([["dodge-check", "docs:dodge-check"], ["sign-etalon", "docs:sign-etalon"], ["triage", "docs:triage"]]);
    // теги — из словаря устава, ни один не нажат
    const tag = one<HTMLButtonElement>('[aria-label="Теги сессии"] [data-tag="бой"]')!;
    expect(all('[aria-label="Теги сессии"] [data-tag]').map((x) => x.dataset.tag)).toEqual(["процесс", "зависимости", "бой", "боссы", "движение", "кампания", "платформа"]);
    expect(all('[aria-label="Теги сессии"] [aria-pressed="true"]')).toHaveLength(0);
    fireEvent.click(tag);
    await waitFor(() => expect(one('[data-prompt="deps-fight"]')).toBeTruthy());
    expect(called(spy, docSession).at(-1)).toEqual({ project: "bot", tags: ["бой"] });
    expect(one('[aria-label="Теги сессии"] [data-tag="бой"]')!.getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => expect(fixes("deps-fight")).toContain("Бой не зависит от кампании"));
    // закреплённое корня остаётся
    expect(prompt()).toContain("Проект — бот, который проходит кампанию игры без человека");
    await waitFor(() => expect(index()).toContainEqual(["Бой: уклонение", expect.stringMatching(/^page\/[\w-]+$/)]));
    expect(skills()).toEqual(before);
  });

  it("эталон 30 · слово только на странице: в списке «Ждёт слова» кнопок слова нет, строка открывает документ на своей части", async () => {
    // чьё: код — в списках пульта кнопок слова нет: строка называет секцию заголовком и ведёт к ней
    // у части заголовок отдельно от её слов: строка показывает заголовок
    remap("doc.book", (r) => ({ ...r, parts: r.parts.map((p: any) => (p.id === "bug-place" ? { ...p, title: "Баг без места — не кодерам" } : p)) }));
    // отложенных слов нет: прежний локальный ключ слов экран не читает
    setLocal("docs.words.bot", { "boss-api": "yes" });
    docs("/docs/bot/page/wait");
    const row = await waitFor(() => { const el = one<HTMLElement>('[data-list] .lrow[data-part="bug-place"]'); expect(el).toBeTruthy(); return el!; });
    expect(row.querySelector(".lrow-t")!.textContent).toBe("Баг без места — не кодерам");
    expect(row.textContent).not.toContain("Баг без места в коде к кодерам не идёт");
    const rows = all("[data-list] .lrow");
    expect(rows.length).toBeGreaterThan(1);
    for (const r of rows) expect(within(r).queryAllByRole("button", { name: SAY_BUTTONS })).toHaveLength(0);
    expect(one("[data-all]")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Да на все/ })).toBeNull();
    // строка части, о которой в локальном ключе лежит слово, — такая же, как остальные: только заголовок и документ
    const said = one('[data-list] .lrow[data-part="boss-api"]')!;
    expect(said.querySelector(".lrow-t")!.textContent).toBe("Боссы ходят в бой только через его API");
    expect(one("[data-list]")!.textContent).not.toContain("закрепится");
    fireEvent.click(row);
    await waitFor(() => expect(at().textContent).toBe("/docs/bot/page/charter"));
    expect(at().dataset.sel).toBe("bug-place");
    // слов человека два, оба объявлены в договоре один раз
    expect(Say.options).toEqual(["yes", "drop"]);
  });

  it("эталон 30 · закреплённое места: строки без кнопок слова, строка открывает документ на своей части", async () => {
    // чьё: код — то же правило в закреплённом места
    setLocal("docs.words.bot", { "boss-api": "yes" });
    docs("/docs/bot/at/fight");
    const lines = await waitFor(() => { const el = all(".gist .gline"); expect(el.length).toBeGreaterThan(1); return el; });
    expect(lines.map((l) => l.dataset.part)).toEqual(expect.arrayContaining(["boss-api", "fight-no-campaign"]));
    for (const l of lines) expect(within(l).queryAllByRole("button", { name: SAY_BUTTONS })).toHaveLength(0);
    expect(one("[data-all]")).toBeNull();
    // часть, о которой в прежнем локальном ключе лежит слово, по-прежнему ждёт слова: отложенного слова нет
    expect(one('.gist .gline[data-part="boss-api"] .gmeta b')!.textContent).toBe("ждёт слова");
    expect(one(".gist")!.textContent).not.toContain("закрепится");
    fireEvent.click(one('.gist .gline[data-part="fight-no-campaign"]')!);
    await waitFor(() => expect(at().textContent).toBe("/docs/bot/page/deps-fight"));
    expect(at().dataset.sel).toBe("fight-no-campaign");
  });

  it("эталон 33 · окна изменений нет: сессия нарисовала документ — над полем чата пусто; слово человека применяется сразу и уходит вестью сессии", async () => {
    // чьё: код — над полем ввода ни списка нарисованного, ни слов; слово — сразу doc.say, рабочей сессии — сообщение [Закреплено]
    docs("/docs/bot");
    await screen.findByLabelText("Сообщение сессии");
    await waitFor(() => expect(one('nav.ttree [data-page="charter"]')).toBeTruthy());
    expect(one(".tray")).toBeNull();
    // рабочая сессия рисует срез: ход мока идёт по его тикам
    await waitFor(() => apiModule.api.call(message, { to: "show@server", text: "[Бот · at/]\nпокажи, как идёт тикет" }));
    expect(mock.state.sessions["show@server"]!.state).toBe("busy");
    await waitFor(() => { mock.tick(); expect(mock.state.sessions["show@server"]!.state).toBe("idle"); });
    const drawn = (await waitFor(() => apiModule.api.call(docLog, { project: "bot" }))).log.filter((e) => e.what === "drew" && e.who === "show@server" && e.rev === 1 && e.doc === "view-1");
    expect(drawn).toHaveLength(1);
    // документ встал в структуру, над полем чата по-прежнему пусто
    await waitFor(() => expect(one('nav.ttree [data-page="view-1"]')).toBeTruthy());
    // строку журнала экран получил: нарисованный документ открылся сам
    await waitFor(() => expect(at().textContent).toBe("/docs/bot/page/view-1"));
    expect(one(".tray")).toBeNull();
    // «Да на все» в шапке документа: обе ждущие слова части уходят одним doc.say
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.click(one('nav.ttree [data-page="about"]')!);
    const yesAll = await screen.findByRole("button", { name: "Да на все: 2" });
    const asks = (await waitFor(() => apiModule.api.call(docBook, { project: "bot" }))).parts.filter((p) => p.doc === "about" && p.state === "ask");
    expect(asks.map((p) => p.id).sort()).toEqual(["about-number", "about-tools"]);
    fireEvent.click(yesAll);
    await waitFor(() => expect(called(spy, docSay)).toHaveLength(1));
    expect(called(spy, docSay)[0]).toEqual({ project: "bot", says: asks.map((p) => ({ part: p.id, word: "yes" })) });
    // части закрепились: кнопки больше нет, рабочей сессии ушла весть со строкой на каждую часть
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Да на все/ })).toBeNull());
    const said = (await waitFor(() => apiModule.api.call(docBook, { project: "bot" }))).parts.filter((p) => asks.some((a) => a.id === p.id));
    expect(said.map((p) => p.state)).toEqual(["none", "none"]);
    const news = await waitFor(() => { const m = toChat(spy); expect(m).toHaveLength(1); return m[0]!; });
    expect(news.split("\n").slice(0, 3)).toEqual(["[Закреплено]", ...asks.map((p) => `+ ${p.title}`)]);
    // замок шапки — слово о документе целиком: тот же путь
    const lock = screen.getByRole("button", { name: "Закрепить документ целиком" });
    expect(lock.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(lock);
    await waitFor(() => expect(called(spy, docSay)).toHaveLength(2));
    expect(called(spy, docSay)[1]).toEqual({ project: "bot", says: [{ doc: "about", word: "yes" }] });
    await waitFor(() => expect(screen.getByRole("button", { name: "Снять замок с документа" }).getAttribute("aria-pressed")).toBe("true"));
    const title = (await waitFor(() => apiModule.api.call(docBook, { project: "bot" }))).docs.find((d) => d.id === "about")!.title;
    await waitFor(() => expect(toChat(spy)).toHaveLength(2));
    expect(toChat(spy)[1]!.split("\n").slice(0, 2)).toEqual(["[Закреплено]", `+ ${title} — целиком`]);
    // окна изменений не стало и после слова; поле чата на месте
    expect(one(".tray")).toBeNull();
    expect(screen.getByLabelText("Сообщение сессии")).toBeTruthy();
  });

  it("эталон 34 · источник не показан: у строки журнала в данных есть слова, на экране цитаты нет", async () => {
    // чьё: код — строка журнала: кто, что и ссылки; слов, с которых часть началась, на экране нет
    const log = (await waitFor(() => apiModule.api.call(docLog, { project: "bot" }))).log;
    const said = log.find((e) => e.part === "verdict" && e.words)!;
    expect(said.words).toBe("работу закрывает знаток, а не тот, кто писал");
    docs("/docs/bot/page/log");
    const row = await waitFor(() => { const el = one(`[data-log="${said.id}"]`); expect(el).toBeTruthy(); return el!; });
    expect(row.textContent).toContain("Работа кончается вердиктом знатока, а не кодера");
    expect(row.textContent).not.toContain(said.words);
    expect(one("[data-journal]")!.textContent).not.toContain(said.words);
  });

  it("эталон 39 · Markdown отрисован: у версии для агента заголовки — элементы, знаков разметки в тексте нет, строки не склеены", async () => {
    // чьё: код — MdText показывает текст службы компонентом ленты; forShow держит перенос строки жёстким
    const md = (await waitFor(() => apiModule.api.call(docGet, { project: "bot", doc: "charter" }))).md;
    expect(md.split("\n")[0]).toMatch(/^# /);
    expect(md).toContain("\n## ");
    docs("/docs/bot/page/charter");
    fireEvent.click(await screen.findByRole("tab", { name: "Версия для агента" }));
    const shown = await waitFor(() => { const el = one('.tagent [data-agent="charter"][data-view="shown"] .md'); expect(el?.querySelector("h1")).toBeTruthy(); return el!; });
    expect(shown.querySelector("h1")!.textContent).toBe(md.split("\n")[0]!.slice(2));
    expect(shown.querySelector("h2")).toBeTruthy();
    expect(shown.textContent).not.toMatch(/(^|\n)#{1,2} /);
    // строка «место: …» в исходнике идёт сразу за строкой вида: в отрисованном между ними перенос, а не пробел
    const [before, place] = (() => { const lines = md.split("\n"), i = lines.findIndex((l) => l.startsWith("место: ")); return [lines[i - 1]!, lines[i]!]; })();
    expect(before).not.toBe("");
    const p = [...shown.querySelectorAll("p")].find((x) => x.textContent!.includes("место: "))!;
    const br = p.querySelector("br")!;
    expect(br).toBeTruthy();
    expect(br.nextSibling!.textContent!.trimStart().startsWith(place.slice(0, 20))).toBe(true);
  });

  it("эталон 40 · исходник как в редакторе: кнопка — строки текста по одной, выбор один на экран и действует в обзоре «Сессия», второе нажатие возвращает отрисованный", async () => {
    // чьё: код — SourceToggle и MdText: выбор в локальном ключе docs.md.source
    const md = (await waitFor(() => apiModule.api.call(docGet, { project: "bot", doc: "charter" }))).md;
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
    expect(lines[0]!.textContent!.startsWith("# ")).toBe(true);
    expect(lines.map((l) => l.textContent)).toEqual(md.split("\n").map((l) => `${l || " "}\n`));
    expect(one(".tagent [data-md-source]")!.getAttribute("aria-pressed")).toBe("true");
    // тот же выбор в обзоре «Сессия»: тексты промпта — исходником
    fireEvent.click(one('nav.tviews [data-page="session"]')!);
    await waitFor(() => expect(at().textContent).toBe("/docs/bot/page/session"));
    await waitFor(() => expect(one('[data-prompt="about"] .sfix [data-view="source"]')).toBeTruthy());
    expect(one('[data-session] [data-view="shown"]')).toBeNull();
    expect(one('[data-prompt="~system"] [data-view]')!.dataset.view).toBe("source");
    // кнопка в строке слоя «Системный промпт» возвращает отрисованный вид всему экрану
    const again = one<HTMLButtonElement>('[data-layer="prompt"] .lwhere [data-md-source]')!;
    expect(again.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(again);
    await waitFor(() => expect(one('[data-prompt="about"] .sfix [data-view="shown"] .md')).toBeTruthy());
    expect(one('[data-session] [data-view="source"]')).toBeNull();
  });

  it("эталон 41 · адрес в тексте — ссылка в пульте: клик по page/… открывает документ, по at/… — место, новая вкладка не открывается", async () => {
    // чьё: код — forShow делает адрес ссылкой, MdText ведёт по ней пульт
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
    const charter = (await waitFor(() => apiModule.api.call(docBook, { project: "bot" }))).docs.find((d) => d.id === "charter")!;
    expect(charter.page).toBeTruthy();
    const spy = vi.spyOn(apiModule.api, "call");
    docs("/docs/bot/page/charter");
    const frame = await waitFor(() => { const el = one<HTMLIFrameElement>("iframe.siteframe"); expect(el).toBeTruthy(); return el!; });
    await screen.findByLabelText("Сообщение сессии");
    const selects = () => called(spy, siteDb).filter((x) => /^SELECT .* FROM sb_comments WHERE ticket IS NULL/.test(x.sql));
    await waitFor(() => expect(selects().length).toBeGreaterThan(0));
    expect(toChat(spy)).toHaveLength(0);
    // страница пишет комментарий в базу сайта и говорит пульту «комментарии изменились» — тем же путём, что панель сайта;
    // отправитель — окно рамки страницы (у happy-dom оно пустое, сверка экрана «от своей рамки» всё равно проходит)
    dispatchEvent(new MessageEvent("message", { data: { sbAsk: 1, site: "bot", page: charter.page, db: { sql: "INSERT INTO sb_comments (block, el, label, quote, text, at, page) VALUES (?, ?, ?, ?, ?, ?, ?)", params: ["b1", "h2", "Путь работы", null, "добавь шаг дедупа", 1] } } }));
    dispatchEvent(new MessageEvent("message", { data: { sb: "notes" }, source: frame.contentWindow }));
    const sent = await waitFor(() => { const m = toChat(spy); expect(m).toHaveLength(1); return m[0]!; });
    const [head, ...body] = sent.split("\n");
    expect(head).toBe(`[Бот / ${charter.title} · page/charter]`);
    expect(body).toEqual(["«Путь работы»: добавь шаг дедупа"]);
    // отправленное помечено именем рабочей сессии: неотправленных в базе нет
    await waitFor(() => expect(called(spy, siteDb).filter((x) => /^UPDATE sb_comments SET ticket = \? WHERE ticket IS NULL AND id IN \(\?\)$/.test(x.sql))).toHaveLength(1));
    expect(called(spy, siteDb).find((x) => x.sql.startsWith("UPDATE"))!.params).toEqual(["show@server", expect.any(Number)]);
    expect((await waitFor(() => apiModule.api.call(siteDb, { name: docsSite("bot"), sql: "SELECT id, page, label, text FROM sb_comments WHERE ticket IS NULL ORDER BY id" }))).rows).toEqual([]);
    // страница снова говорит «комментарии изменились»: экран перечитал базу, второго сообщения нет
    const isSelect = (c: unknown[]) => c[0] === siteDb && /^SELECT .* FROM sb_comments WHERE ticket IS NULL/.test((c[1] as { sql: string }).sql);
    const n = spy.mock.calls.length;
    dispatchEvent(new MessageEvent("message", { data: { sb: "notes" }, source: frame.contentWindow }));
    const i = await waitFor(() => { const k = spy.mock.calls.findIndex((c, j) => j >= n && isSelect(c)); expect(k).toBeGreaterThanOrEqual(0); return k; });
    expect(((await waitFor(() => spy.mock.results[i]!.value)) as { rows: unknown[] }).rows).toEqual([]);
    expect(toChat(spy)).toHaveLength(1);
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
    expect(within(other).getByRole("button", { name: "Кусочки" })).toBeTruthy();
    expect(within(other).queryByRole("button", { name: "Теги" })).toBeNull();
  });

  it("теги в форме открытия сессии: у проекта со словарём — группа «Теги», выбранный тег уходит в spec; у проекта без словаря группы нет", async () => {
    // чьё: код — теги из словаря устава выбранного проекта идут в spec.tags запроса session.open
    page(<NewForm />, "/new?machine=laptop&project=bot&cwd=" + encodeURIComponent("~/projects/bot"));
    const tag = await screen.findByRole("checkbox", { name: "Бой" });
    expect(screen.getByText("Теги")).toBeTruthy();
    fireEvent.click(tag);
    fireEvent.change(screen.getByLabelText("Имя"), { target: { value: "fight" } });
    const spy = vi.spyOn(apiModule.api, "call");
    await waitFor(() => expect((screen.getByRole("button", { name: /Открыть сессию|Создать папку и открыть/ }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: /Открыть сессию|Создать папку и открыть/ }));
    await waitFor(() => expect(called(spy, sessionOpen)).toHaveLength(1));
    expect(called(spy, sessionOpen)[0].spec).toMatchObject({ name: "fight", project: "bot", tags: ["бой"] });
    cleanup();
    page(<NewForm />, "/new?machine=laptop&project=site&cwd=" + encodeURIComponent("~/projects/site"));
    await screen.findByText("Кусочки");
    await waitFor(() => expect((screen.getByRole("button", { name: /Открыть сессию/ }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByText("Теги")).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Бой" })).toBeNull();
  });
});

describe("forShow — текст службы для отрисовки", () => {
  it("соседние строки — жёстким переносом, пустая строка остаётся границей абзаца", () => {
    // чьё: код — перенос строки в тексте службы значим
    expect(forShow("первая\nвторая\n\nабзац")).toBe("первая  \nвторая\n\nабзац");
  });
  it("адрес документа или места — ссылкой, готовая ссылка — как есть", () => {
    // чьё: код — адрес page/имя и at/путь становится ссылкой Markdown с тем же текстом
    expect(forShow("см. page/deps-fight и at/fight/dodge")).toBe("см. [page/deps-fight](page/deps-fight) и [at/fight/dodge](at/fight/dodge)");
    expect(forShow("в дизайне [Бой: уклонение](page/d-dodge).")).toBe("в дизайне [Бой: уклонение](page/d-dodge).");
  });
  it("внутри блока кода текст не меняется", () => {
    // чьё: код — блок кода между ``` не трогается
    const code = "```\npage/charter\nстрока\n```";
    expect(forShow(`до\n${code}\nпосле`)).toBe(`до\n${code}\nпосле`);
    expect(forShow(`текст page/a\n${code}`)).toBe(`текст [page/a](page/a)\n${code}`);
  });
});
