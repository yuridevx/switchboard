/// <reference types="node" />
// Эталоны левого меню и «Настроек» (дизайн «Разбор карточками»): в панели пять разделов, остальные входят из «Настроек»,
// и пока открыт один из них, в панели подсвечены «Настройки»; экран машины — часть «Флота». Оболочка поднята на моке флота,
// экраны разделов, кроме «Настроек», — пустые: эталоны о самой оболочке.
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

import * as apiModule from "../api.ts";
import type { Mock } from "../mock/fleet.ts";
import { Settings } from "../screens/Settings.tsx";
import { useFleet } from "../store/fleet.ts";
import { More } from "./Find.tsx";
import { Shell } from "./Shell.tsx";

let mock: Mock;
let link: { close(): void } | null = null;
const At = () => <output data-testid="at">{useLocation().pathname}</output>;
function shell(to: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MantineProvider env="test"><QueryClientProvider client={qc}><MemoryRouter initialEntries={[to]}><At />
      <Routes>
        <Route path="/" element={<Shell />}>
          <Route path="settings/:tab?" element={<Settings />} />
          <Route path="more" element={<More />} />
          <Route path="*" element={<div data-testid="screen" />} />
        </Route>
      </Routes>
    </MemoryRouter></QueryClientProvider></MantineProvider>,
  );
}
const rail = () => [...document.querySelectorAll<HTMLElement>(".rail a[aria-label]")];
/** Подсвеченные разделы панели — их имена. */
const lit = () => rail().filter((a) => a.classList.contains("active")).map((a) => a.getAttribute("aria-label"));

beforeEach(async () => {
  apiModule.connect();
  mock = apiModule.mock!;
  await waitFor(() => new Promise<void>((done) => {
    link = mock.transport.open("page", { onFrame: (f) => (useFleet.getState().apply(f), done()) });
  }));
  localStorage.clear();
});
afterEach(() => (cleanup(), vi.restoreAllMocks(), link?.close(), mock.stop()));

describe("эталоны левого меню", () => {
  it("эталон 54 · в панели ровно пять разделов: Работа, Документы, Флот, Мастерская, Настройки", async () => {
    // чьё: слово пользователя 1 дек.
    shell("/work");
    await waitFor(() => expect(rail()).toHaveLength(5));
    expect(rail().map((a) => a.getAttribute("aria-label"))).toEqual(["Работа", "Документы", "Флот", "Мастерская", "Настройки"]);
    expect(rail().map((a) => a.getAttribute("href"))).toEqual(["/work", "/docs", "/fleet", "/workshop", "/settings"]);
    expect(lit()).toEqual(["Работа"]);
  });

  it("эталон нижнего меню · на телефоне пять кнопок: Работа, Новая, Документы, Флот, Ещё; «Флот» ведёт в /fleet, в «Ещё» строки «Флот» нет", async () => {
    // чьё: слово пользователя 6 дек. (дизайн «Ресурсы и план», секция «Флот — в нижнем меню телефона»)
    shell("/more");
    const bar = await waitFor(() => { const el = [...document.querySelectorAll<HTMLElement>(".tabbar > *")]; expect(el).toHaveLength(5); return el; });
    expect(bar.map((el) => el.textContent)).toEqual(["Работа", "Новая", "Документы", "Флот", "Ещё"]);
    expect(bar[3]!.getAttribute("href")).toBe("/fleet");
    const more = [...document.querySelectorAll(".morerow")].map((el) => el.textContent);
    expect(more).toContain("Мастерская");
    expect(more).not.toContain("Флот");
    fireEvent.click(bar[3]!);
    await waitFor(() => expect(screen.getByTestId("at").textContent).toBe("/fleet"));
    expect(document.querySelector(".tabbar a.active")?.textContent).toBe("Флот");
  });

  it("эталон 55 · «Настройки» ведут в Архив, Расход и Наблюдение: ссылки в шапке страницы, ссылка открывает свой раздел", async () => {
    // чьё: слово пользователя 1 дек.
    shell("/settings");
    const links = await waitFor(() => { const el = [...document.querySelectorAll<HTMLAnchorElement>(".pagelinks a")]; expect(el).toHaveLength(3); return el; });
    expect(links.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Архив", "/archive"], ["Расход", "/spend"], ["Наблюдение", "/observe"]]);
    expect(lit()).toEqual(["Настройки"]);
    fireEvent.click(links[1]!);
    await waitFor(() => expect(screen.getByTestId("at").textContent).toBe("/spend"));
    expect(lit()).toEqual(["Настройки"]);
  });

  it("эталон 56 · открыт раздел из «Настроек» — подсвечены «Настройки»; открыта машина — «Флот»", async () => {
    // чьё: слово пользователя 1 дек.
    for (const [to, word] of [["/archive", "Настройки"], ["/spend", "Настройки"], ["/observe/health", "Настройки"], ["/machine/laptop", "Флот"], ["/fleet", "Флот"], ["/docs", "Документы"]] as const) {
      shell(to);
      await waitFor(() => expect(rail()).toHaveLength(5));
      expect([to, lit()]).toEqual([to, [word]]);
      cleanup();
    }
  });
});
