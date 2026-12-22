// У флота версия новее, чем у страницы: она говорит об этом, а не показывает прежнюю картину молча.
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { testWire } from "./test-wire.ts";

let wire: ReturnType<typeof testWire>;
vi.mock("./mock/wire.ts", () => ({ mockWire: () => wire.transport }));
// «вышла новая версия» снимает только перезагрузка: каждому тесту — страница, загруженная заново
beforeEach(async () => {
  vi.resetModules();
  wire = testWire();
  wire.state.on["people.list"] = () => ({ people: [], projects: [] });
  const [{ connect }, { App }] = [await import("./api.ts"), await import("./App.tsx")];
  await connect();
  render(<App />);
});
afterEach(cleanup);

test("кадр не по договору — видимое «вышла новая версия»; прежняя картина остаётся", async () => {
  await act(async () => wire.picture({ state: "busy" }));
  expect(screen.queryByText("Обновить")).toBeNull();
  await act(async () => wire.raw({ type: "roster.delta", rev: 2, sessions: "новая форма" }));
  expect(screen.getByText("Обновить")).toBeTruthy();
  expect(screen.getAllByText("Сайт").length).toBeGreaterThan(0);
});

// чьё: тикет «Основная страница молчит, когда вышла новая версия» (22 дек.)
test("куска прежней сборки на адресе уже нет — «вышла новая версия»; без связи кусок не грузится и так — строки нет", async () => {
  const missing = () => act(async () => void window.dispatchEvent(new Event("vite:preloadError")));
  await act(async () => wire.link("closed"));
  await missing();
  expect(screen.queryByText("Обновить")).toBeNull();
  await act(async () => wire.link("open"));
  await missing();
  expect(screen.getByText("Обновить")).toBeTruthy();
});
