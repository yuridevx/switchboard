// Куска прежней сборки на адресе уже нет: экран страница открывает новой версией, часть открытого экрана — заменяет текстом.
// чьё: тикет «Схема в ленте после выкладки перезагружает вкладку и стирает начатый ответ» (22 дек.)
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Component, Suspense, type ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { useFleet } from "../store/fleet.ts";
import { lazyPart, lazyScreen, readAhead } from "./chunk.tsx";

class Edge extends Component<{ children: ReactNode }> {
  state = { broken: false };
  static getDerivedStateFromError = () => ({ broken: true });
  render = () => (this.state.broken ? "экран сломан" : this.props.children);
}
const gone = () => Promise.reject(new Error("404"));
const reload = vi.fn();
addEventListener("sb:reload", reload);
afterEach(() => (cleanup(), reload.mockClear(), vi.restoreAllMocks()));

it("нет куска части экрана — на её месте текст, набранное рядом цело, страница себя не перечитывает", async () => {
  const Part = lazyPart(gone, ({ code }: { code: string }) => <pre>{code}</pre>);
  const page = (more: ReactNode) => <Edge><input aria-label="ответ" />{more}</Edge>;
  const { rerender } = render(page(null));
  fireEvent.change(screen.getByLabelText("ответ"), { target: { value: "недописанное" } });
  rerender(page(<Suspense><Part code="graph TD" /></Suspense>));
  await screen.findByText("graph TD");
  expect(screen.getByLabelText<HTMLInputElement>("ответ").value).toBe("недописанное");
  expect(reload).not.toHaveBeenCalled();
});

it("нет куска экрана — страница просит перечитать себя", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const Screen = lazyScreen(gone);
  render(<Edge><Suspense fallback="грузится"><Screen /></Suspense></Edge>);
  await screen.findByText("экран сломан");
  expect(reload).toHaveBeenCalledTimes(1);
});

// чьё: тикет «После новой сборки страница на телефоне открывается на 0,7 секунды дольше» (24 дек.)
it("куски разделов едут заранее, но после первой картины флота", () => {
  vi.useFakeTimers();
  const load = vi.fn(gone);
  lazyScreen(load);
  readAhead();
  useFleet.getState().setLink("open");
  vi.runAllTimers();
  expect(load).not.toHaveBeenCalled();
  useFleet.getState().apply({ type: "roster", you: { addr: "pult~a@b.c", person: "~a@b.c", admin: true }, machines: [], sessions: [] });
  vi.runAllTimers();
  expect(load).toHaveBeenCalledTimes(1);
  vi.useRealTimers();
});
