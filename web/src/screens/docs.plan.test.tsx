/// <reference types="node" />
// Эталоны дизайна «Скилы из документов» — экран «Документы» на моке флота (проект «Бот»): обзор «Сессия» по тегам, обзоры
// значками в шапке структуры, слово человека — только на странице документа, над чатом — только несказанное, журнал без
// цитаты слов; теги сессии — в ряду значков под полем чата и в форме открытия сессии.
import { SAY_WORD, Say, docBook, docLog, docRemove, docSession, message, sessionOpen, sessionUpdate } from "@sb/protocol";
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
    {["/docs/:project?", "/docs/:project/at/*", "/docs/:project/page/:page", "/docs/:project/notes", "/docs/:project/tag/:tag"].map((p) => <Route key={p} path={p} element={<Docs />} />)}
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

beforeEach(async () => {
  apiModule.connect();
  mock = apiModule.mock!;
  // первый кадр мока: waitFor двигает часы теста, пока он не придёт; связь остаётся — страница видит, как меняются сессии
  await waitFor(() => new Promise<void>((done) => {
    link = mock.transport.open("page", { onFrame: (f) => (useFleet.getState().apply(f), done()) });
  }));
  localStorage.clear();
  setLocal("docs.words.bot", {});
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
    // чьё: код — экран показывает ответ doc.session {project, tags}: промпт, скилы и индекс по порядку прихода
    const spy = vi.spyOn(apiModule.api, "call");
    docs("/docs/bot/page/session");
    const prompt = () => one('[data-layer="prompt"]')!.textContent ?? "";
    const index = () => one('[data-layer="index"] .spre')?.textContent ?? "";
    const skills = () => all("[data-skill]").map((x) => [x.dataset.skill, x.querySelector(".mono")?.textContent]);
    await waitFor(() => expect(one('[data-prompt="about"]')).toBeTruthy());
    expect(all("[data-layer]").map((x) => x.dataset.layer)).toEqual(["prompt", "skills", "index"]);
    expect(called(spy, docSession).at(-1)).toEqual({ project: "bot", tags: [] });
    // без тегов: закреплённое документов корня — всем; закреплённого места «Бой» нет; в индексе — документы тегов «в индекс»
    expect([...one('[data-prompt="about"]')!.querySelectorAll(".sfix")].map((x) => x.textContent)).toContain("Проект — бот, который проходит кампанию игры без человека");
    expect(one('[data-prompt="deps-fight"]')).toBeNull();
    expect(prompt()).not.toContain("Бой не зависит от кампании");
    expect(index()).toContain("[Кто зависит от боя](page/deps-fight)");
    expect(index()).not.toContain("[Бой: уклонение]");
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
    expect([...one('[data-prompt="deps-fight"]')!.querySelectorAll(".sfix")].map((x) => x.textContent)).toContain("Бой не зависит от кампании");
    // закреплённое корня остаётся
    expect(prompt()).toContain("Проект — бот, который проходит кампанию игры без человека");
    expect(index()).toContain("[Бой: уклонение]");
    expect(skills()).toEqual(before);
  });

  it("эталон 30 · слово только на странице: в списке «Ждёт слова» кнопок слова нет, строка открывает документ на своей части", async () => {
    // чьё: код — в списках пульта кнопок слова нет: строка называет секцию заголовком и ведёт к ней
    // у части заголовок отдельно от её слов: строка показывает заголовок
    remap("doc.book", (r) => ({ ...r, parts: r.parts.map((p: any) => (p.id === "bug-place" ? { ...p, title: "Баг без места — не кодерам" } : p)) }));
    // слово, сказанное на странице и ещё не применённое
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
    // сказанное слово — словом в строке; у строки без слова его нет
    expect(one('[data-list] .lrow[data-part="boss-api"] .sact')!.textContent).toBe("закрепится");
    expect(row.querySelector(".sact")).toBeNull();
    fireEvent.click(row);
    await waitFor(() => expect(at().textContent).toBe("/docs/bot/page/charter"));
    expect(at().dataset.sel).toBe("bug-place");
    // слов человека два, оба объявлены в договоре один раз
    expect(Say.options).toEqual(["yes", "drop"]);
    expect(SAY_WORD).toEqual({ yes: "закрепится", drop: "снимется" });
  });

  it("эталон 30 · закреплённое места: строки без кнопок слова, сказанное — словом, строка открывает документ на своей части", async () => {
    // чьё: код — то же правило в закреплённом места
    setLocal("docs.words.bot", { "boss-api": "yes" });
    docs("/docs/bot/at/fight");
    const lines = await waitFor(() => { const el = all(".gist .gline"); expect(el.length).toBeGreaterThan(1); return el; });
    expect(lines.map((l) => l.dataset.part)).toEqual(expect.arrayContaining(["boss-api", "fight-no-campaign"]));
    for (const l of lines) expect(within(l).queryAllByRole("button", { name: SAY_BUTTONS })).toHaveLength(0);
    expect(one("[data-all]")).toBeNull();
    expect(one('.gist .gline[data-part="boss-api"] .sact')!.textContent).toBe("закрепится");
    expect(one('.gist .gline[data-part="fight-no-campaign"] .sact')).toBeNull();
    fireEvent.click(one('.gist .gline[data-part="fight-no-campaign"]')!);
    await waitFor(() => expect(at().textContent).toBe("/docs/bot/page/deps-fight"));
    expect(at().dataset.sel).toBe("fight-no-campaign");
  });

  it("эталон 33 · над чатом только несказанное: сессия нарисовала документ — над полем чата пусто; человек сказал слово — оно там", async () => {
    // чьё: код — над полем ввода только комментарии и слова человека; списка недавно нарисованного нет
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
    // человек сказал слово на странице — оно над полем чата
    setLocal("docs.words.bot", { "bug-place": "yes" });
    await waitFor(() => expect(one('.tray .tword[data-for="bug-place"]')).toBeTruthy());
    expect(one(".tray")!.textContent).toContain("Баг без места в коде к кодерам не идёт");
    expect(one(".tray")!.textContent).not.toContain("Как идёт тикет");
    expect(screen.getByRole("button", { name: "Закрепить изменения" })).toBeTruthy();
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
