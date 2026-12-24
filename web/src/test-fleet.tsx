// Экран на флоте-моке: один вход для тестов, которые рисуют страницу или разговор. Лента по умолчанию пустая: образцы разговоров мока —
// Markdown, подсветка кода, схемы и рамки сайтов, и рисовать их стоит дороже самого экрана. Кому лента нужна — называет её.
import { sessionHistory, sessionWatch } from "@sb/protocol";
import { MantineProvider } from "@mantine/core";
import { Notifications, notifications } from "@mantine/notifications";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import * as apiModule from "./api.ts";
import { usePending, useUi } from "./common.tsx";
import { wipeDevice } from "./lib/local.ts";
import { useList } from "./lib/worklist.ts";
import type { Mock } from "./mock/fleet.ts";
import { reads } from "./reads.ts";
import { useFields } from "./session/index.ts";
import { Steps } from "./lib/Page.tsx";
import { pageDown, pageUp } from "./test-page.ts";

/** Флот-мок, соединение страницы с ним и чистое устройство. feed: «empty» — история разговоров пуста, живые кадры идут как обычно;
 *  «sample» — образцы мока. */
export async function fleetUp(feed: "empty" | "sample" = "empty"): Promise<Mock> {
  // настройки вида живут и в памяти страницы: одного localStorage.clear() мало
  await wipeDevice();
  localStorage.clear();
  usePending.setState({ items: {} });
  useUi.setState({ inspector: false });
  useList.setState(useList.getInitialState(), true);
  apiModule.connect();
  const real = apiModule.api.call.bind(apiModule.api);
  // пусто у обоих, кто отдаёт прошлое: у истории флота и у подписки — та досылает записи после места, которое назвала страница
  if (feed === "empty") apiModule.api.call = (async (def: never, input: { to?: string }, o: never) => {
    if (def === sessionHistory) return { talk: `t-${input.to}`, records: [], cut: false };
    const r = await real(def, input as never, o);
    return def === sessionWatch ? { ...(r as object), events: undefined } : r;
  }) as typeof apiModule.api.call;
  await pageUp();
  return apiModule.mock!;
}

/** Убрать экран и его уведомления, закрыть соединение, забыть прочитанное и остановить мок. */
export function fleetDown(): void {
  cleanup();
  notifications.clean();
  useFields.setState({}, true);
  pageDown();
  apiModule.mock!.stop();
}

/** Показать ui по адресу at; path — путь маршрута, когда экран берёт из него имя. Чтения — в кэше страницы: чужая запись перечитывает экран, как у человека. Mantine — в режиме тестов (его
 *  штатный способ): без переходов, и выпадающее не прячется оттого, что в DOM без раскладки у всего нулевые размеры. */
export function page(ui: ReactNode, at = "/", path = "*") {
  return render(<MantineProvider env="test"><Notifications /><QueryClientProvider client={reads}><MemoryRouter initialEntries={[at]}><Steps /><Routes><Route path={path} element={ui} /></Routes></MemoryRouter></QueryClientProvider></MantineProvider>);
}
