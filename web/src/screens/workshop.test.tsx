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

import * as apiModule from "../api.ts";
import { reads } from "../reads.ts";
import { pageDown, pageUp } from "../test-page.ts";
import type { Mock } from "../mock/fleet.ts";
import { CallError } from "@sb/protocol";
import { FailedBar } from "../shell/FailedBar.tsx";
import { Factory, TicketPage } from "./Factory.tsx";

let mock: Mock;
function open(at: string) {
  reads.clear();
  return render(
    <MantineProvider><QueryClientProvider client={reads}><MemoryRouter initialEntries={[at]}>
      <FailedBar />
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
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("у проекта-фабрики раздел показывает «Фабрику»", async () => {
    open("/factory/infra");
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe("Фабрика");
    expect(document.querySelector(".wboards")).toBeNull();
  });

  it("проекту мастерской определение ещё не применено: причина стоит на месте досок, строк полосы отказов чтения нет", async () => {
    // чьё: работа темы «тесты», причина 5 — проект между project_set и workshop_apply исправен, обход разделов на нём не краснеет
    const real = apiModule.api.call.bind(apiModule.api);
    const asked: string[] = [];
    vi.spyOn(apiModule.api, "call").mockImplementation(((d: { name: string }, i: unknown) => {
      if (d.name !== "workshop.get" && d.name !== "board.get") return real(d as never, i as never);
      asked.push(d.name);
      return Promise.reject(new CallError("no_workshop", "у проекта arena определение мастерской не применено: workshop_apply {project, repo}"));
    }) as never);
    open("/factory/arena");
    expect(await screen.findByText(/определение мастерской не применено: workshop_apply/)).toBeTruthy();
    expect(asked).toEqual(["board.get"]);
    expect(document.querySelectorAll(".banner.bad").length).toBe(0);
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
