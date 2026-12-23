// Новая сессия: форма одного уровня, папка.
import { prefsGet, sessionOpen } from "@sb/protocol";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { NewForm, tabInto } from "../shell/NewSession.tsx";
import { useFleet } from "../store/fleet.ts";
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

// чьё: проход дев-флота 23 дек. — пока форму заполняли, чужой ход сменил в ней модель с Claude на GPT; первыми стояли места машин, которых нет
describe("форма: чужие ходы и ушедшие машины", () => {
  beforeEach(() => fleetUp());
  afterEach(() => (fleetDown(), vi.restoreAllMocks()));
  it("другая сессия машины сделала ход — модель в форме та же, что при открытии", async () => {
    page(<NewForm />, "/new?machine=laptop");
    const model = await waitFor(() => { const el = screen.getByText("Модель").parentElement!; expect(el.textContent).toMatch(/^Модель.*\d/); return el; });
    const was = model.textContent, last = Date.now() + 60_000;
    act(() => useFleet.setState((f) => ({ sessions: { ...f.sessions, "docs@laptop": { ...f.sessions["docs@laptop"], last, spec: { ...f.sessions["docs@laptop"].spec, key: "claude", model: "claude-haiku-5-5" } } } })));
    expect(model.textContent).toBe(was);
  });

  it("среди недавних мест нет машин, которых нет во флоте", async () => {
    const real = apiModule.api.call.bind(apiModule.api), places = [{ machine: "gone", cwd: "/tmp/old" }, { machine: "laptop", cwd: "~/projects/site" }];
    vi.spyOn(apiModule.api, "call").mockImplementation(((def: never, input: never) => ((def as unknown) === prefsGet ? Promise.resolve({ values: { places } }) : real(def, input))) as never);
    page(<NewForm />);
    await screen.findByText("laptop · ~/projects/site");
    expect(screen.queryByText(/gone/)).toBeNull();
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
