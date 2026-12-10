/// <reference types="node" />
// Экран «Мастерская» на моке флота: раздел «Фабрика» открывает систему проекта, тикеты лежат на досках, страницы только показывают.
// чьё: дизайн «Мастерская вместо фабрики», закреплён словом владельца 10 дек.; «только показ» — его принцип того же дня.
import { MantineProvider } from "@mantine/core";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

import { CallError } from "@sb/protocol";
import * as apiModule from "../api.ts";
import { reads } from "../reads.ts";
import { pageDown, pageUp } from "../test-page.ts";
import type { Mock } from "../mock/fleet.ts";
import { FailedBar } from "../shell/FailedBar.tsx";
import { Factory, TicketPage } from "./Factory.tsx";

let mock: Mock;
function open(at: string) {
  reads.clear();
  return render(
    <MantineProvider><QueryClientProvider client={reads}><FailedBar /><MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route path="/factory/:project?/:tab?" element={<Factory />} />
        <Route path="/factory/:project/t/:id" element={<TicketPage />} />
        <Route path="/work/:callsign?" element={null} />
      </Routes>
    </MemoryRouter></QueryClientProvider></MantineProvider>,
  );
}
/** Номера тикетов доски — в порядке показа. */
const ids = (board: string) => [...document.querySelectorAll(`[data-board="${board}"] [data-ticket]`)].map((x) => x.getAttribute("data-ticket"));
/** Всё, чем на странице можно что-то изменить: кнопки, поля, переключатели. Ссылки и раскрытие свёрнутого — не действия. */
const controls = (el: Element) => el.querySelectorAll("button, input, textarea, select, [role=button], [role=switch], [role=checkbox]").length;

beforeEach(async () => {
  // часы теста стоят на полудне: строки мока «минут назад» ложатся в одни и те же дни в любой час запуска
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 10, 12, 0, 0) });
  apiModule.connect();
  mock = apiModule.mock!;
  await pageUp();
  localStorage.clear();
});
afterEach(() => (cleanup(), vi.restoreAllMocks(), vi.useRealTimers(), pageDown(), mock.stop()));

describe("«Мастерская»", () => {
  it("у проекта-мастерской раздел показывает «Мастерскую»", async () => {
    open("/factory/arena");
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe("Мастерская");
    await waitFor(() => expect(ids("problems").length).toBe(4));
    expect(screen.getAllByRole("tab").map((x) => [x.textContent, x.getAttribute("aria-selected")])).toEqual([["Доски", "true"], ["Панель", "false"]]);
  });

  it("у проекта-фабрики раздел показывает «Фабрику»", async () => {
    open("/factory/infra");
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe("Фабрика");
    expect(document.querySelector(".wboards")).toBeNull();
  });

  // чьё: приёмка дизайна 10 дек. — проект-мастерская без применённого определения — обычное состояние, а не сбой загрузки
  it("определение ещё не применено — строка состояния под шапкой: блока сбоя и строки полосы отказов нет; другой отказ — блок с «Повторить»", async () => {
    const call = apiModule.api.call.bind(apiModule.api);
    let word = "no_workshop";
    vi.spyOn(apiModule.api, "call").mockImplementation(((def: any, input: any, o?: any) =>
      def.name === "board.get" || def.name === "panel.get" || def.name === "workshop.get" ? Promise.reject(new CallError(word, "у проекта arena определение мастерской не применено: workshop_apply {project, repo}")) : call(def, input, o)) as never);
    const page = open("/factory/arena");
    await waitFor(() => expect(document.querySelector("[data-no-def]")?.textContent).toBe("Определение мастерской ещё не применено"));
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe("Мастерская");
    expect(document.querySelector(".hole")).toBeNull();
    expect(screen.queryAllByRole("alert")).toHaveLength(0);
    expect(document.body.textContent).not.toMatch(/workshop|board\./);
    page.unmount();
    // панель такого проекта отвечает тем же отказом — и показывает ту же строку
    const panel = open("/factory/arena/panel");
    await waitFor(() => expect(document.querySelector("[data-no-def]")?.textContent).toBe("Определение мастерской ещё не применено"));
    expect(document.querySelector(".hole")).toBeNull();
    expect(screen.queryAllByRole("alert")).toHaveLength(0);
    panel.unmount();
    // отказ другого рода остаётся сбоем: блок с причиной и «Повторить»
    word = "records_failed";
    open("/factory/arena");
    await waitFor(() => expect(document.querySelector(".hole")).toBeTruthy());
    expect(document.querySelector("[data-no-def]")).toBeNull();
  });

  it("на доске свободные стоят перед взятыми, срочный первым; доска человека — первой", async () => {
    open("/factory/arena");
    // срочный w58 моложе w59, взятый w60 старше свободного w61: порядок — не по возрасту
    await waitFor(() => expect(ids("problems")).toEqual(["arena-w58", "arena-w59", "arena-w52", "arena-w57"]));
    expect(ids("perf")).toEqual(["arena-w61", "arena-w60"]);
    expect([...document.querySelectorAll("[data-board]")].map((b) => b.getAttribute("data-board"))).toEqual(["human", "problems", "perf"]);
    const taken = document.querySelector('[data-ticket="arena-w60"]')!;
    expect(taken.querySelector("[data-holder]")!.textContent).toBe("crowd-owner");
    expect(taken.querySelector("[data-count]")!.textContent).toBe("×3");
    expect(document.querySelector('[data-board="problems"] [data-closed]')!.textContent).toBe("закрыто: сделано 1 · снято 1 · дубль 1 · ложная тревога 1");
  });

  it("на досках и странице тикета кнопок действия нет", async () => {
    const boards = open("/factory/arena");
    await waitFor(() => expect(ids("problems").length).toBe(4));
    expect(controls(document.querySelector(".wboards")!)).toBe(0);
    boards.unmount();
    for (const [id, state] of [["arena-w59", "свободен"], ["arena-w52", "взял move-owner"], ["arena-w49", "закрыт: сделано — число: попаданий при кувырке 38 → 9 из 44"]] as const) {
      const page = open(`/factory/arena/t/${id}`);
      const body = await waitFor(() => { const el = document.querySelector(".wticket"); expect(el).toBeTruthy(); return el!; });
      expect(body.querySelector(".wstate")!.textContent).toContain(state);
      expect(controls(body)).toBe(0);
      page.unmount();
    }
  });

  /** Строка работника панели — по позывному или, у роли без сессии, по имени роли. */
  const worker = async (who: string) => waitFor(() => { const el = document.querySelector(`.wlist [data-worker="${who}"]`); expect(el).toBeTruthy(); return el!; });

  it("панель: работник с тикетами показывает их номера ссылками на страницу тикета, позывной — ссылкой в разговор", async () => {
    open("/factory/arena/panel");
    const row = await worker("move-owner@server");
    expect([...row.querySelectorAll("a[data-ticket]")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["arena-w52", "/factory/arena/t/arena-w52"]]);
    expect(row.querySelector("[data-waits]")!.textContent).toBe("ждёт: example/arena#612");
    expect(row.querySelector("a[data-holder]")!.getAttribute("href")).toBe("/work/move-owner@server");
    expect(row.querySelector(".wwho b")!.textContent).toBe("Хозяин движения");
    expect(row.querySelector("[data-now]")!.textContent).toBe("жду проверок запроса #612 по двери арены · 46 мин");
    // строка на работника, а не на роль: у кодеров две сессии — две строки
    expect([...document.querySelectorAll(".wlist [data-worker]")].map((x) => x.getAttribute("data-worker"))).toEqual(["move-owner@server", "crowd-owner@server", "coder@server", "coder-2@server", "build"]);
    expect(controls(document.querySelector(".wlist")!)).toBe(0);
  });

  it("панель: роль без сессии стоит строкой «сессии нет»", async () => {
    open("/factory/arena/panel");
    const row = await worker("build");
    expect(row.querySelector(".wwho b")!.textContent).toBe("Сборка");
    expect(row.querySelector("[data-none]")!.textContent).toBe("сессии нет");
    expect(row.querySelectorAll("a")).toHaveLength(0);
    expect(row.querySelector("[data-now]")!.textContent).toBe("");
  });

  // чьё: слово владельца 3 дек. «данные флота меняются — без слепков»: панель читает нынешнюю строку сессии, своей копии позывных у страницы нет
  it("панель: сессию переименовали — следующее чтение показывает нынешний позывной", async () => {
    const call = apiModule.api.call.bind(apiModule.api);
    let name = "coder-2";
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o?: any) => {
      const r: any = await call(def, input, o);
      return def.name === "panel.get" ? { ...r, workers: r.workers.map((w: any) => (w.callsign === "coder-2@server" ? { ...w, callsign: `${name}@server` } : w)) } : r;
    }) as never);
    open("/factory/arena/panel");
    await worker("coder-2@server");
    name = "door-coder";
    await reads.invalidateQueries();
    const row = await worker("door-coder@server");
    expect(row.querySelector("a[data-holder]")!.textContent).toBe("door-coder");
    expect(document.querySelector('.wlist [data-worker="coder-2@server"]')).toBeNull();
  });

  it("страница тикета: заголовок в шапке стоит целиком — без обрезки", async () => {
    open("/factory/arena/t/arena-w41");
    await waitFor(() => expect(document.querySelector(".wticket")).toBeTruthy());
    const h1 = document.querySelector(".pane-head h1")!;
    expect(h1.textContent).toBe("arena-w41 · Перекач +4 уровня перед Геонором: бой короче, а акт дольше — оставить или снять?");
    expect(h1.classList.contains("trunc")).toBe(false);
  });

  it("страница тикета: строки системы выделены, часть для машин свёрнута", async () => {
    open("/factory/arena/t/arena-w52");
    const body = await waitFor(() => { const el = document.querySelector(".wticket"); expect(el).toBeTruthy(); return el!; });
    expect([...body.querySelectorAll(".wlines li:not(.wday)")].map((li) => li.classList.contains("sys"))).toEqual([false, false, true, false, false]);
    // тикет живёт сутками: строки двух дней — отметок дня две, каждая перед строками своего дня
    expect([...body.querySelectorAll(".wlines li")].map((li) => li.classList.contains("wday"))).toEqual([true, false, false, true, false, false, false]);
    expect(body.querySelector("[data-ready]")!.textContent).toBe("застреваний у двери за сутки — 0");
    expect(body.querySelector<HTMLDetailsElement>("details.wmachine")!.open).toBe(false);
  });
});
