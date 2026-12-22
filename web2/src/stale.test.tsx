// Новая форма кадров у флота: страница говорит о ней, а не показывает прежнюю картину молча.
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { connect } from "./api.ts";
import { App } from "./App.tsx";
import { testWire } from "./test-wire.ts";

let wire: ReturnType<typeof testWire>;
vi.mock("./mock/wire.ts", () => ({ mockWire: () => wire.transport }));
afterEach(cleanup);

test("кадр не по договору — видимое «вышла новая версия»; прежняя картина остаётся", async () => {
  wire = testWire();
  wire.state.on["people.list"] = () => ({ people: [], projects: [] });
  await connect();
  render(<App />);
  await act(async () => wire.picture({ state: "busy" }));
  expect(screen.queryByText("Обновить")).toBeNull();
  await act(async () => wire.raw({ type: "roster.delta", rev: 2, sessions: "новая форма" }));
  expect(screen.getByText("Обновить")).toBeTruthy();
  expect(screen.getAllByText("Сайт").length).toBeGreaterThan(0);
});
