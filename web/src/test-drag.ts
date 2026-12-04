// Жест перетаскивания в тесте: у страницы теста нет раскладки, поэтому строки списка стоят столбиком по ROW пикселей,
// а список занимает их общую высоту. Мышь берёт строку и ведёт её на место другой.
import { act, fireEvent, waitFor } from "@testing-library/react";
import { expect, vi } from "vitest";

const ROW = 40, WIDTH = 300;

/** Раскладка списка: строка — по её месту среди строк своего списка. Вернуть прежнюю — vi.restoreAllMocks. */
export function layRows(): void {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const box = this.closest(".dragbox");
    const rows = box ? [...box.querySelectorAll("[data-drag-id]")] : [];
    const row = this.closest("[data-drag-id]");
    const [top, bottom] = row ? [rows.indexOf(row) * ROW, (rows.indexOf(row) + 1) * ROW] : [0, rows.length * ROW];
    return { top, bottom, left: 0, right: WIDTH, width: WIDTH, height: bottom - top, x: 0, y: top, toJSON: () => ({}) };
  });
}

/** Мышь: нажать на handle строки from, довести до верхней половины строки to, дождаться линии места и отпустить — со щелчком, как в браузере. */
export async function dragRow(box: HTMLElement, handle: HTMLElement, to: number): Promise<void> {
  const from = [...box.querySelectorAll("[data-drag-id]")].indexOf(handle.closest("[data-drag-id]")!);
  const mouse = (y: number) => ({ pointerType: "mouse", button: 0, clientX: WIDTH / 2, clientY: y });
  fireEvent.pointerDown(handle, mouse(from * ROW + ROW / 2));
  act(() => void fireEvent.pointerMove(window, mouse(to * ROW + 5)));
  await waitFor(() => expect(box.querySelector(".dragline")).not.toBeNull());
  act(() => void fireEvent.pointerUp(window, mouse(to * ROW + 5)));
  // браузер шлёт после отпускания щелчок: жест его гасит
  fireEvent.click(handle);
}
