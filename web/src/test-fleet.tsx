// Экран на флоте-моке: один вход для тестов, которые рисуют страницу или разговор. Лента по умолчанию пустая: образцы разговоров мока —
// Markdown, подсветка кода, схемы и рамки сайтов, и рисовать их стоит дороже самого экрана. Кому лента нужна — называет её.
import { sessionHistory, sessionWatch } from "@sb/protocol";
import { MantineProvider } from "@mantine/core";
import { Notifications } from "@mantine/notifications";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import * as apiModule from "./api.ts";
import { usePending, useUi } from "./common.tsx";
import type { Mock } from "./mock/fleet.ts";
import { Steps } from "./shell/Page.tsx";
import { useFleet } from "./store/fleet.ts";

/** Флот-мок с картиной на странице и чистым устройством. feed: «empty» — история разговоров пуста, живые кадры идут как обычно;
 *  «sample» — образцы мока. */
export async function fleetUp(feed: "empty" | "sample" = "empty"): Promise<Mock> {
  apiModule.connect();
  const mock = apiModule.mock!, real = apiModule.api.call.bind(apiModule.api);
  // пусто у обоих, кто отдаёт прошлое: у истории флота и у подписки — та досылает записи после места, которое назвала страница
  if (feed === "empty") apiModule.api.call = (async (def: never, input: { to?: string }, o: never) => {
    if (def === sessionHistory) return { talk: `t-${input.to}`, records: [], cut: false };
    const r = await real(def, input as never, o);
    return def === sessionWatch ? { ...(r as object), events: undefined } : r;
  }) as typeof apiModule.api.call;
  // первый кадр мока: waitFor двигает часы теста, пока он не придёт
  await waitFor(() => new Promise<void>((done) => {
    const link = mock.transport.open("page", { onFrame: (f) => (useFleet.getState().apply(f), link.close(), done()) });
  }));
  usePending.setState({ items: {} });
  useUi.setState({ inspector: false });
  localStorage.clear();
  return mock;
}

/** Показать ui по адресу at. Mantine — в режиме тестов (его штатный способ): без переходов, и выпадающее не прячется оттого, что в DOM без
 *  раскладки у всего нулевые размеры. */
export function page(ui: ReactNode, at = "/") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<MantineProvider env="test"><Notifications /><QueryClientProvider client={qc}><MemoryRouter initialEntries={[at]}><Steps /><Routes><Route path="*" element={ui} /></Routes></MemoryRouter></QueryClientProvider></MantineProvider>);
}
