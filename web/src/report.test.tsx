// Отчёты страницы об ошибках: один отчёт на ошибку экрана, ограничитель, текст ошибки без подробностей.
import { MantineProvider } from "@mantine/core";
import { obsReport } from "@sb/protocol";
import { act } from "@testing-library/react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { quietly } from "./api.ts";
import { Boundary } from "./common.tsx";
import { errorText, eventText, isNotice, reporter, rootErrors, toFleet } from "./lib/report.ts";

// провод страницы в этом тесте не нужен: считаем, что ушло бы флоту молча
vi.mock("./api.ts", async (real) => ({ ...(await real<typeof import("./api.ts")>()), api: {}, quietly: vi.fn() }));

describe("отчёты об ошибках", () => {
  // чьё: код — ошибку экрана отчитывает корень страницы; граница её только показывает
  it("экран бросает — отчёт во флот уходит ровно один, с именем бросившего; граница показывает сломанный экран", async () => {
    const Bomb = (): never => { throw new Error("бум"); };
    const el = document.body.appendChild(document.createElement("div"));
    const root = createRoot(el, rootErrors(reporter(toFleet)));
    await act(async () => root.render(<MantineProvider><Boundary name="Работа"><Bomb /></Boundary></MantineProvider>));
    expect(el.textContent).toContain("Экран «Работа» сломался");
    // всё, что страница шлёт флоту молча, идёт через quietly: и отчёт корня, и отчёт границы, если бы он был
    const reports = vi.mocked(quietly).mock.calls.filter(([def]) => def === obsReport);
    expect(reports.length).toBe(1);
    expect((reports[0][1] as { msg: string }).msg).toMatch(/^экран Bomb: Error: бум · /);
    root.unmount();
    el.remove();
  });
  it("шестой отчёт за минуту не уходит; через минуту отчёты идут снова", () => {
    const sent: string[] = [];
    const report = reporter((msg) => void sent.push(msg));
    for (let i = 1; i <= 7; i++) report("сбой " + i);
    expect(sent.map((m) => m.split(" · ")[0])).toEqual(["сбой 1", "сбой 2", "сбой 3", "сбой 4", "сбой 5"]);
    vi.advanceTimersByTime(60_000);
    report("сбой 8");
    expect(sent.length).toBe(6);
  });
  it("отчёт называет, где случилось, и режет длинное: сообщение до 380 знаков, стек до 4000", () => {
    const got: Array<[string, string | undefined]> = [];
    reporter((msg, stack) => void got.push([msg, stack]))("я".repeat(500), "s".repeat(5000));
    expect(got[0][0]).toMatch(/^я{380} · #\/ · вкладка · /);
    expect(got[0][1]!.length).toBe(4000);
  });
  // чьё: факт — дев-флот 23 дек.: замечание браузера о замере размеров стояло красным среди ошибок страницы
  it("замечание браузера о замере размеров — не ошибка страницы", () => {
    expect(isNotice("ResizeObserver loop completed with undelivered notifications.")).toBe(true);
    expect(isNotice("Script error.")).toBe(false);
  });
  it("текст ошибки: с ошибкой — её имя и текст; «Script error.» без ошибки — с файлом и строкой; пустое — «ошибка без текста»", () => {
    expect(errorText("Uncaught", { name: "TypeError", message: "x is undefined" })).toBe("TypeError: x is undefined");
    expect(errorText("Uncaught ", undefined)).toBe("ошибка без текста");
    expect(eventText({ message: "Script error.", error: null, filename: "", lineno: 0 })).toBe("Script error. · источник не назван:0");
    expect(eventText({ message: "Script error.", error: null, filename: "https://cdn.example/a.js", lineno: 7 })).toBe("Script error. · https://cdn.example/a.js:7");
    expect(eventText({ message: "Uncaught Error: бум", error: { name: "Error", message: "бум" }, filename: "a.js", lineno: 1 })).toBe("Error: бум");
  });
});
