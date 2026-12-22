// Новая сессия: форма одного уровня, папка.
import { sessionOpen } from "@sb/protocol";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { NewForm, tabInto } from "../shell/NewSession.tsx";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

describe("форма", () => {
  beforeEach(() => fleetUp());
  afterEach(() => (fleetDown(), vi.restoreAllMocks()));
  it("форма одного уровня: поля видны сразу, раскрывать нечего; размышления включены", async () => {
    page(<NewForm />);
    expect(screen.queryByRole("button", { name: /Скрыть настройки|Модель, аккаунт/ })).toBeNull();
    for (const label of ["Модель", "Режим", "Проект"]) expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    // «Усилие» — когда каталог модели формы пришёл: уровни у неё есть
    expect((await screen.findAllByText("Усилие")).length).toBeGreaterThan(0);
    expect(screen.getByLabelText<HTMLInputElement>("Размышлять перед ответом").checked).toBe(true);
  });

  // чьё: слово code-front 22 дек. — просьба уходит один раз, пока ответа нет
  it("Enter дважды подряд и ещё нажатие — сессия одна; отказали — просить можно снова", async () => {
    const real = apiModule.api.call.bind(apiModule.api), waits: Array<(e: Error) => void> = [];
    vi.spyOn(apiModule.api, "call").mockImplementation(((def: never, input: never) => ((def as unknown) === sessionOpen ? new Promise((_, no) => waits.push(no)) : real(def, input))) as never);
    page(<NewForm />);
    const go = await screen.findByRole<HTMLButtonElement>("button", { name: /открыть/i }), task = screen.getByLabelText("Первое сообщение");
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.change(task, { target: { value: "Собери" } });
    fireEvent.keyDown(task, { key: "Enter" });
    fireEvent.keyDown(task, { key: "Enter" });
    fireEvent.keyDown(screen.getByLabelText("Имя"), { key: "Enter" });
    fireEvent.click(go);
    expect(waits).toHaveLength(1);
    waits[0](new Error("нет связи"));
    await waitFor(() => expect(go.disabled || go.dataset.loading).toBeFalsy());
    fireEvent.keyDown(task, { key: "Enter" });
    expect(waits).toHaveLength(2);
  });
});

describe("новая сессия: поле папки", () => {
  it("Tab дополняет до единственной подпапки и входит в неё; до общего начала нескольких; нечего дополнять — Tab идёт дальше", () => {
    expect(tabInto("~/projects", "si", ["site", "docs"])).toBe("~/projects/site/");
    expect(tabInto("~/projects", "s", ["site", "site-tests", "docs"])).toBe("~/projects/site");
    expect(tabInto("~/projects", "site", ["site", "site-tests"])).toBeNull();
    expect(tabInto("~/projects", "", ["site", "docs"])).toBeNull();
    expect(tabInto("~/projects", "zz", ["site"])).toBeNull();
    expect(tabInto("C:\\work", "ap", ["api"])).toBe("C:\\work\\api\\");
  });
});
