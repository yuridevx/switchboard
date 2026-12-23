// У флота версия новее, чем у открытой вкладки: страница говорит об этом строкой с кнопкой, а не молчит с прежней картиной.
// чьё: тикет «Основная страница молчит, когда вышла новая версия» (22 дек.)
import { MantineProvider } from "@mantine/core";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { LinkState } from "@sb/protocol";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Провод страницы: что приходит по соединению картины, шлёт тест. */
const page = vi.hoisted(() => ({ onFrame: (_: unknown) => {}, onState: (_s: string, _why?: string) => {} }));
vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});
vi.mock("../mock/fleet.ts", async (load) => {
  const real = await load<typeof import("../mock/fleet.ts")>();
  return { ...real, createMock: (o?: object) => {
    const m = real.createMock(o), open = m.transport.open.bind(m.transport);
    m.transport.open = (role, on) => {
      if (role === "page") Object.assign(page, { onFrame: on.onFrame, onState: on.onState });
      return open(role, on);
    };
    return m;
  } };
});

import * as apiModule from "../api.ts";
import { reads } from "../reads.ts";
import { Conversation } from "../session/Conversation.tsx";
import { emptyPicture, useFleet } from "../store/fleet.ts";
import { Gate } from "./Gate.tsx";
import { Shell } from "./Shell.tsx";

const CS = "site@laptop";
/** Страница целиком: вход, оболочка и открытый разговор. */
const open = async () => {
  render(<MantineProvider env="test"><QueryClientProvider client={reads}><MemoryRouter initialEntries={["/work"]}><Gate><Routes>
    <Route path="/" element={<Shell />}><Route path="work" element={<Conversation callsign={CS} />} /></Route>
  </Routes></Gate></MemoryRouter></QueryClientProvider></MantineProvider>);
  await screen.findByLabelText("Сообщение сессии");
};
const field = () => screen.getByLabelText<HTMLTextAreaElement>("Сообщение сессии");
const state = (s: LinkState, why?: string) => act(async () => page.onState(s, why));

beforeEach(() => (localStorage.clear(), useFleet.setState({ ...emptyPicture, stale: false, link: "connecting" })));
afterEach(() => (cleanup(), vi.useRealTimers(), vi.restoreAllMocks(), reads.clear(), apiModule.mock?.stop()));

describe("вышла новая версия", () => {
  it("пока версия та же, строки нет — ни на связи, ни без неё", async () => {
    await open();
    expect(screen.queryByText("Вышла новая версия")).toBeNull();
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    await state("closed");
    expect(screen.queryByText("Вышла новая версия")).toBeNull();
    // связь моргнула — экран не сдвинут; не вернулась — полоса говорит о ней
    expect(screen.queryByText(/Нет связи с флотом/)).toBeNull();
    await act(async () => void (await vi.advanceTimersByTimeAsync(3_000)));
    expect(screen.getByText(/Нет связи с флотом/)).toBeTruthy();
  });

  it("кадр картины не по договору — строка есть, прежняя картина и разговор на месте", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await open();
    await act(async () => page.onFrame({ type: "roster.delta", rev: 2, sessions: "новая форма" }));
    expect(screen.getByText("Вышла новая версия")).toBeTruthy();
    expect(useFleet.getState().sessions[CS]).toBeTruthy();
    expect(field()).toBeTruthy();
  });

  it("флот закрыл соединение словом proto — открытый экран и набранное остаются под строкой; о потере связи рядом не говорится", async () => {
    await open();
    fireEvent.change(field(), { target: { value: "недописанное" } });
    await state("stopped", "proto");
    expect(screen.getByText("Вышла новая версия")).toBeTruthy();
    expect(field().value).toBe("недописанное");
    expect(screen.queryByText(/Нет связи с флотом/)).toBeNull();
  });

  it("куска прежней сборки на адресе уже нет — строка есть; без связи кусок не грузится и так — строки нет", async () => {
    await open();
    await state("closed");
    await act(async () => void window.dispatchEvent(new Event("vite:preloadError")));
    expect(screen.queryByText("Вышла новая версия")).toBeNull();
    await state("open");
    await act(async () => void window.dispatchEvent(new Event("vite:preloadError")));
    expect(screen.getByText("Вышла новая версия")).toBeTruthy();
  });

  it("«Обновить» перезагружает страницу, набранное слово ждёт в поле", async () => {
    const reload = vi.spyOn(location, "reload").mockImplementation(() => {});
    await open();
    fireEvent.change(field(), { target: { value: "недописанное" } });
    await state("stopped", "proto");
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Обновить" }));
    expect(reload).toHaveBeenCalledTimes(1);
    // страница открыта заново
    cleanup();
    useFleet.setState({ ...emptyPicture, stale: false, link: "connecting" });
    await open();
    await waitFor(() => expect(field().value).toBe("недописанное"));
    expect(screen.queryByText("Вышла новая версия")).toBeNull();
  });
});
