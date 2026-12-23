/// <reference types="node" />
// Эталоны дизайнов «Разбор карточками» и «Карточка на слово человека» — обзор «Ждёт слова» экрана «Документы» на моке флота
// (проект «Бот»): карточка — документ с его ждущими секциями, полоса плиток, кнопки и клавиши A S D F G, жест вбок, страница
// карточки говорит экрану, о какой секции сказано; на телефоне раздел открывается сразу разбором. Колода идёт по порядку: от корня
// проекта вглубь; карточка называется именем документа.
// Страницы в рамке у happy-dom нет (окно рамки пустое): эталон ставит рамке подставное окно — так видно, что экран шлёт
// странице, и сообщения «от страницы» идут от её окна.
import { CallError, message, projectBook, projectSay, type MemoryPart, type OutputOf } from "@sb/protocol";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

import * as apiModule from "../api.ts";
import { setLocal } from "../lib/local.ts";
import { reads } from "../reads.ts";
import type { Mock } from "../mock/fleet.ts";
import { Shell } from "../shell/Shell.tsx";
import { Docs } from "./Docs.tsx";
import { cardsOf } from "./docs/deck.tsx";
import { all, At, at, called, docs, DOCS, frameOf, one } from "../test-docs.tsx";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";

let mock: Mock;
/** Экран «Документы» под оболочкой приложения: панель разделов и её клавиши G → буква. */
const shelled = (to: string) => page(
  <><At /><Routes>
    <Route path="/" element={<Shell />}>
      {DOCS.map((p) => <Route key={p} path={p} element={<Docs />} />)}
      <Route path="*" element={<div data-testid="elsewhere" />} />
    </Route>
  </Routes></>, to);

/** Какая карточка на виду. */
const shown = () => one("[data-deck]")?.dataset.deck;
const tile = (id: string) => one(`.dkstrip [data-tile="${id}"]`);
const tiles = () => all(".dkstrip .etile").map((x) => x.dataset.tile!);
const bar = (name: string) => within(one(".dkbar")!).getByRole("button", { name });
const key = (code: string, k: string) => fireEvent.keyDown(document.body, { code, key: k });
const book = () => waitFor(() => apiModule.api.call(projectBook, { project: "bot" }));
/** Телефон и «меньше движения» — ответы медиазапросов устройства; остальные запросы — как есть. Улёт карточки у happy-dom идёт
 *  по настоящему времени, а не по часам теста: при «меньше движения» его нет, слово говорится сразу. */
function device({ phone = false, still = false }) {
  const real = window.matchMedia.bind(window);
  vi.spyOn(window, "matchMedia").mockImplementation((q: string) =>
    real(phone && q === "(min-width: 861px)" ? "(min-width: 100000px)" : still && q === "(prefers-reduced-motion: reduce)" ? "(min-width: 0px)" : q));
}

/** Секции документа, что ждут слова, — как их отдаёт реестр. */
const asksOf = async (doc: string) => (await book()).parts.filter((p) => p.doc === doc && p.state === "ask");
const yesOf = (ps: MemoryPart[]) => ps.map((p) => ({ record: p.doc, ...(p.whole ? { whole: true } : { section: p.name }), word: "yes" }));

/** Открыть разбор «Ждёт слова» на карточке документа id: она открывается своей плиткой. У рамки карточки — подставное окно страницы. */
async function open(id: string, to = docs) {
  to("/docs/bot/page/wait");
  await waitFor(() => expect(tile(id)).toBeTruthy());
  fireEvent.click(tile(id)!);
  return card(id);
}
/** Рамка карточки id, что на виду: её окно — подставное; post — сообщение экрану от страницы, sent — что экран сказал странице. */
async function card(id: string) {
  const f = await frameOf(`.dkcard[data-card="${id}"] iframe[name="sb-card"]`);
  expect(shown()).toBe(id);
  return f;
}

beforeEach(async () => {
  mock = await fleetUp();
  setLocal("docs.project", "bot");
});
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

describe("эталоны «Разбор карточками» — слово о карточке", () => {
  it("эталон 43 · «Да» кнопкой: один слово памяти «да» всем ждущим секциям документа, на виду другая карточка, плитки документа в колоде больше нет; сообщения сессии нет", async () => {
    // чьё: дизайн «Карточка на слово человека», слово пользователя 3 дек.
    const asks = await asksOf("charter");
    const spy = vi.spyOn(apiModule.api, "call");
    await open("charter");
    fireEvent.click(bar("Да"));
    await waitFor(() => expect(called(spy, projectSay)).toHaveLength(1));
    expect(called(spy, projectSay)[0]).toEqual({ project: "bot", says: yesOf(asks) });
    await waitFor(() => expect(shown()).toMatch(/.+/));
    expect(shown()).not.toBe("charter");
    // реестр перечитан: секции закреплены — документ из колоды ушёл
    await waitFor(() => expect(tile("charter")).toBeNull());
    expect(called(spy, projectSay)).toHaveLength(1);
    expect(called(spy, message)).toEqual([]);
  });

  it("эталон 44 · клавиша F на документе целиком: слово памяти «да» документу, на виду другая карточка; раскладка — любая", async () => {
    // чьё: слово пользователя 1 дек.
    const spy = vi.spyOn(apiModule.api, "call");
    await open("etalon-32");
    // русская раскладка: буква на клавише F — «а»
    key("KeyF", "а");
    await waitFor(() => expect(called(spy, projectSay)).toHaveLength(1));
    expect(called(spy, projectSay)[0]).toEqual({ project: "bot", says: [{ record: "etalon-32", whole: true, word: "yes" }] });
    await waitFor(() => expect(shown()).not.toBe("etalon-32"));
    expect(called(spy, message)).toEqual([]);
  });

  it("эталон 45 · клавиши G и A: G — к следующей в полосе, A — к предыдущей; слова нет, секции по-прежнему ждут", async () => {
    // чьё: слово пользователя 1 дек.
    const spy = vi.spyOn(apiModule.api, "call");
    docs("/docs/bot/page/wait");
    await waitFor(() => expect(tiles().length).toBeGreaterThan(3));
    const order = tiles();
    fireEvent.click(tile(order[1])!);
    await card(order[1]);
    key("KeyG", "п");
    await waitFor(() => expect(shown()).toBe(order[2]));
    expect(one(".dkstrip .cur")!.dataset.tile).toBe(order[2]);
    key("KeyA", "ф");
    await waitFor(() => expect(shown()).toBe(order[1]));
    key("KeyA", "a");
    await waitFor(() => expect(shown()).toBe(order[0]));
    // ни слова, ни комментария: все плитки ждут, порядок тот же, адрес тот же
    expect(called(spy, projectSay)).toEqual([]);
    expect(called(spy, message)).toEqual([]);
    expect(tiles()).toEqual(order);
    expect(all(".dkstrip .etile").every((x) => x.classList.contains("ask"))).toBe(true);
    expect(at().textContent).toBe("/docs/bot/page/wait");
  });

  it("эталон 46 · D и S — готовый комментарий странице карточки о каждой её ждущей секции: «перерисуй…» и «не закрепляй…»; слова нет, карточка та же", async () => {
    // чьё: слово пользователя 1 дек.; о каждой секции карточки — дизайн «Карточка на слово человека»
    const ids = (await asksOf("charter")).map((p) => p.id), n = ids.length;
    const spy = vi.spyOn(apiModule.api, "call");
    const c = await open("charter");
    key("KeyD", "в");
    await waitFor(() => expect(c.sent()).toHaveLength(n));
    expect(c.sent()).toEqual(ids.map((id) => ({ sb: "note", id, text: expect.stringMatching(/^перерисуй/) })));
    expect(c.win.postMessage.mock.calls[0][1]).toBe("*");
    key("KeyS", "ы");
    await waitFor(() => expect(c.sent()).toHaveLength(2 * n));
    expect(c.sent().slice(n)).toEqual(ids.map((id) => ({ sb: "note", id, text: expect.stringMatching(/^не закрепляй/) })));
    // кнопки под карточкой говорят то же
    fireEvent.click(bar("Перерисовать"));
    fireEvent.click(bar("Не закреплять"));
    await waitFor(() => expect(c.sent()).toHaveLength(4 * n));
    expect(c.sent().slice(2 * n)).toEqual(c.sent().slice(0, 2 * n));
    expect(shown()).toBe("charter");
    expect(called(spy, projectSay)).toEqual([]);
  });

  it("эталон 47 · страница сказала «комментарий добавлен» о каждой секции карточки: секции «у агента» — плитка work, версия документа запомнена; на виду следующая карточка", async () => {
    // чьё: дизайн «Разбор карточками», принят 1 дек.
    const charter = (await book()).docs.find((d) => d.id === "charter")!;
    const spy = vi.spyOn(apiModule.api, "call");
    const ids = (await asksOf("charter")).map((p) => p.id);
    const c = await open("charter");
    expect(tile("charter")!.classList.contains("ask")).toBe(true);
    // страница называет секцию, о которой сказано: карточка уходит, когда на ней больше ничто не ждёт
    for (const part of ids) await c.post({ sb: "notes", new: true, part });
    await waitFor(() => expect(tile("charter")!.classList.contains("work")).toBe(true));
    expect(tile("charter")!.classList.contains("ask")).toBe(false);
    expect(JSON.parse(localStorage.getItem("sb2.ui.docs.sent.bot")!)).toEqual(Object.fromEntries(ids.map((id) => [id, charter.rev ?? 1])));
    expect(shown()).toMatch(/.+/);
    expect(shown()).not.toBe("charter");
    expect(called(spy, projectSay)).toEqual([]);
  });

  // чьё: факт — 23 дек. 2026: база отказала участнику, комментарий остался в ней, а карточка говорила «у агента»
  it.each([
    ["база комментариев отказала", "site.db"],
    ["сессия сообщение не приняла", "message"],
  ])("%s: карточка говорит «не отправлено», а не «у агента»", async (_what, type) => {
    const charter = (await book()).docs.find((d) => d.id === "charter")!, real = apiModule.api.call.bind(apiModule.api);
    const spy = vi.spyOn(apiModule.api, "call").mockImplementation(((def: { name: string }, input: never) =>
      def.name === type ? Promise.reject(new CallError("forbidden", "база сайта — не ваша")) : real(def as never, input)) as never);
    const c = await open("charter");
    dispatchEvent(new MessageEvent("message", { data: { sbAsk: 1, site: "bot", page: charter.page, db: { sql: "INSERT INTO sb_comments (block, el, label, quote, text, at, page) VALUES (?, ?, ?, ?, ?, ?, ?)", params: ["b1", "h2", "Баг", null, "перерисуй", 1] } } }));
    await waitFor(() => expect(spy.mock.calls.some(([d]) => (d as { name: string }).name === type)).toBe(true));
    // сказано о карточке целиком: разбор уходит дальше, плитка возвращает к ней
    await c.post({ sb: "notes", new: true });
    fireEvent.click(tile("charter")!);
    await card("charter");
    await waitFor(() => expect(one(".dkhead .schip")!.textContent).toBe("не отправлено"));
  });

  it("эталон 48 · новая версия документа возвращает секцию «у агента» в разбор: плитка снова ждёт слова", async () => {
    // чьё: дизайн «Разбор карточками», принят 1 дек.
    const charter = (await book()).docs.find((d) => d.id === "charter")!;
    const rev = charter.rev ?? 1;
    const spy = vi.spyOn(apiModule.api, "call");
    const c = await open("charter");
    // страница карточки записала комментарий в базу сайта и сказала экрану, что он добавлен
    dispatchEvent(new MessageEvent("message", { data: { sbAsk: 1, site: "bot", page: charter.page, db: { sql: "INSERT INTO sb_comments (block, el, label, quote, text, at, page) VALUES (?, ?, ?, ?, ?, ?, ?)", params: ["b1", "h2", "Баг без места", null, "перерисуй визуально", 1] } } }));
    await c.post({ sb: "notes", new: true });
    await waitFor(() => expect(tile("charter")!.classList.contains("work")).toBe(true));
    // комментарий ушёл рабочей сессии; она правит секцию и кладёт новую версию документа — ход мока идёт по его тикам
    await waitFor(() => expect(called(spy, message).some((m) => m.to === "show@server" && m.text.includes("«Баг без места»: перерисуй визуально"))).toBe(true));
    await waitFor(async () => {
      mock.tick();
      expect((await apiModule.api.call(projectBook, { project: "bot" })).docs.find((d) => d.id === "charter")!.rev).toBeGreaterThan(rev);
    });
    await waitFor(() => { mock.tick(); expect(mock.state.sessions["show@server"].state).toBe("idle"); });
    // секция в новой версии снова ждёт слова: плитка — «ждёт», запомненная версия — прежняя
    await waitFor(() => expect(tile("charter")!.classList.contains("ask")).toBe(true));
    expect(tile("charter")!.classList.contains("work")).toBe(false);
    expect(JSON.parse(localStorage.getItem("sb2.ui.docs.sent.bot")!)["bug-place"]).toBe(rev);
  });
});

it("пока человек пишет комментарий, новая версия документа карточку не перезагружает и на другую не уводит; кончил — встаёт новая", async () => {
  // чьё: тикет pmx6r0757-w805
  docs("/docs/bot/page/wait");
  const id = await waitFor(() => { expect(shown()).toBeTruthy(); return shown()!; });
  const c = await card(id), doc = id.split(":")[0], real = apiModule.api.call.bind(apiModule.api);
  await c.post({ sb: "write", on: true });
  // новая версия документа — и новый порядок: до него в колоде встали другие
  vi.spyOn(apiModule.api, "call").mockImplementation((async (def: never, input: never) => {
    const r: unknown = await real(def, input);
    if ((def as unknown) !== projectBook) return r;
    const all = r as OutputOf<typeof projectBook>;
    return { ...all, docs: all.docs.map((d) => (d.id === doc ? { ...d, hash: "новый" } : d)) };
  }) as never);
  void reads.invalidateQueries();
  await waitFor(() => expect(reads.getQueriesData<OutputOf<typeof projectBook>>({ queryKey: [projectBook.name] }).some(([, x]) => x?.docs.some((d) => d.hash === "новый"))).toBe(true));
  await act(async () => {});
  expect(one('iframe[name="sb-card"]')).toBe(c.frame);
  expect(shown()).toBe(id);
  await c.post({ sb: "write", on: false });
  await waitFor(() => expect(one('iframe[name="sb-card"]')).not.toBe(c.frame));
  expect(shown()).toBe(id);
});

describe("эталоны «Разбор карточками» — жест вбок", () => {
  it("эталон 49 · карточку увели вправо дальше порога: то же, что «Да» — слово памяти, на виду другая карточка", async () => {
    // чьё: слово пользователя 1 дек.
    device({ still: true });
    const spy = vi.spyOn(apiModule.api, "call");
    const asks = await asksOf("charter");
    const c = await open("charter");
    await c.post({ sb: "drag", dx: 150 });
    await c.post({ sb: "drop", dx: 150 });
    await waitFor(() => expect(called(spy, projectSay)).toHaveLength(1));
    expect(called(spy, projectSay)[0]).toEqual({ project: "bot", says: yesOf(asks) });
    await waitFor(() => expect(shown()).not.toBe("charter"));
    expect(c.sent()).toEqual([]);
  });

  it("эталон 50 · карточку увели влево дальше порога: странице уходит комментарий «не закрепляй…», слова нет", async () => {
    // чьё: слово пользователя 1 дек.
    device({ still: true });
    const spy = vi.spyOn(apiModule.api, "call");
    const ids = (await asksOf("charter")).map((p) => p.id);
    const c = await open("charter");
    await c.post({ sb: "drop", dx: -150 });
    await waitFor(() => expect(c.sent()).toHaveLength(ids.length));
    expect(c.sent()).toEqual(ids.map((id) => ({ sb: "note", id, text: expect.stringMatching(/^не закрепляй/) })));
    expect(called(spy, projectSay)).toEqual([]);
  });

  it("эталон 51 · короткий жест: пока ведут — карточка сдвинута; отпустили ближе порога — встала на место, ни слова, ни комментария", async () => {
    // чьё: слово пользователя 1 дек.
    const spy = vi.spyOn(apiModule.api, "call");
    const c = await open("charter");
    await c.post({ sb: "drag", dx: 50 });
    expect(one(".dkcard")!.style.transform).toContain("translateX(50px)");
    await c.post({ sb: "drop", dx: 50 });
    expect(one(".dkcard")!.style.transform).toBe("");
    // мок отвечает по часам теста: ждём ответа на чтение реестра — слово ушло бы раньше него
    await book();
    expect(called(spy, projectSay)).toEqual([]);
    expect(c.sent()).toEqual([]);
    expect(shown()).toBe("charter");
  });
});

describe("эталоны «Разбор карточками» — телефон и оболочка", () => {
  it("эталон 52 · телефон: «Документы» без проекта открываются разбором «Ждёт слова»; панели рабочей сессии нет, выбор сессии — в шапке обзора", async () => {
    // чьё: дизайн «Разбор карточками», принят 1 дек.
    device({ phone: true });
    docs("/docs");
    await waitFor(() => expect(at().textContent).toBe("/docs/bot/page/wait"));
    await waitFor(() => expect(all(".dkcard")).toHaveLength(1));
    expect(one(".tchat")).toBeNull();
    expect(one(".tphead .tsess")).toBeTruthy();
    expect(one(".tphead .tsess")!.getAttribute("aria-label")).toBe("Рабочая сессия");
  });

  it("эталон 53 · клавиши разбора не уходят оболочке: G, затем F — адрес в «Документах», один слово памяти; G, затем A — не «Архив»", async () => {
    // чьё: код — находка второго прохода (у оболочки G, затем буква — переход по разделам)
    const spy = vi.spyOn(apiModule.api, "call");
    await open("charter", shelled);
    expect(one(".rail")).toBeTruthy();
    key("KeyG", "g");
    key("KeyF", "f");
    await waitFor(() => expect(called(spy, projectSay)).toHaveLength(1));
    expect(at().textContent).toBe("/docs/bot/page/wait");
    key("KeyG", "g");
    key("KeyA", "a");
    await book();
    expect(at().textContent).toBe("/docs/bot/page/wait");
    expect(screen.queryByTestId("elsewhere")).toBeNull();
    expect(called(spy, projectSay)).toHaveLength(1);
  });
});

describe("эталоны «Карточка на слово человека» — документ сверху вниз", () => {
  // чьё: слово пользователя 3 дек. — «даю да на все дизайны»; секция «Карточка — документ сверху вниз»
  const part = (id: string, doc: string, place: string, at: number): MemoryPart => ({ id, name: id, doc, place, title: id, text: id, state: "ask", src: { who: "a@b", at } });

  it("эталон 54 · колода: документ — одна карточка с секциями по порядку; больше шести — карточки по шесть; порядок — от корня вглубь, в месте — от старшего предложения", () => {
    const deep = part("d1", "deep", "fight/dodge", 1), late = [part("l1", "late", "", 9), part("l2", "late", "", 8)], early = part("e1", "early", "", 2);
    const big = Array.from({ length: 8 }, (_, i) => part(`b${i + 1}`, "big", "fight", 5));
    const cards = cardsOf([deep, ...late, ...big, early]);
    expect(cards.map((c) => c.id)).toEqual(["early", "late", "big", "big:2", "deep"]);
    expect(cards.map((c) => c.parts.map((p) => p.id))).toEqual([["e1"], ["l1", "l2"], ["b1", "b2", "b3", "b4", "b5", "b6"], ["b7", "b8"], ["d1"]]);
  });

  it("эталон 55 · карточка: сверху описание документа и слова человека, с которых предложение началось; страница получает имена всех ждущих секций документа", async () => {
    const b = await book(), charter = b.docs.find((d) => d.id === "charter")!, asks = b.parts.filter((p) => p.doc === "charter" && p.state === "ask");
    const c = await open("charter");
    expect(one("[data-about]")!.textContent).toContain(charter.about!);
    const words = [...new Set(asks.flatMap((p) => (p.src?.words ? [p.src.words] : [])))];
    expect(all("[data-words]").map((x) => x.textContent)).toEqual(words.map((w) => `«${w}»`));
    expect(new URL(c.frame.src).searchParams.getAll("part")).toEqual(asks.map((p) => p.id));
    expect(one(".dkcard")!.dataset.parts).toBe(asks.map((p) => p.id).join(" "));
  });

  it("эталон 56 · «Сказать своё»: странице карточки уходит режим комментария — тот же, что клавишей C; ни слова, ни готового комментария", async () => {
    const spy = vi.spyOn(apiModule.api, "call");
    const c = await open("charter");
    fireEvent.click(bar("Сказать своё"));
    await waitFor(() => expect(c.sent()).toHaveLength(1));
    expect(c.sent()[0]).toEqual({ sb: "c" });
    expect(called(spy, projectSay)).toEqual([]);
    expect(shown()).toBe("charter");
  });
});

