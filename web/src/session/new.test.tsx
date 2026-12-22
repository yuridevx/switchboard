// Новая сессия: форма одного уровня, папка, кусочки.
import type { SessionRow } from "@sb/protocol";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { byUse, NewForm, tabInto } from "../shell/NewSession.tsx";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

describe("форма", () => {
  beforeEach(() => fleetUp());
  afterEach(fleetDown);
  it("форма одного уровня: поля видны сразу, раскрывать нечего; размышления включены", async () => {
    page(<NewForm />);
    expect(screen.queryByRole("button", { name: /Скрыть настройки|Модель, аккаунт/ })).toBeNull();
    for (const label of ["Модель", "Режим", "Проект"]) expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    // «Усилие» — когда каталог модели формы пришёл: уровни у неё есть
    expect((await screen.findAllByText("Усилие")).length).toBeGreaterThan(0);
    expect(screen.getByLabelText<HTMLInputElement>("Размышлять перед ответом").checked).toBe(true);
    await waitFor(() => expect(screen.getByText("Кусочки")).toBeTruthy());
  });
});

describe("кусочки", () => {
  afterEach(cleanup);
  const row = (callsign: string, spec: Partial<SessionRow["spec"]> = {}, o: Partial<SessionRow> = {}): SessionRow => ({ callsign, state: "idle", spec: { name: callsign.split("@")[0], cwd: "~/p", ...spec }, by: "~a@b.c", since: 0, ...o });
  it("кусочки в выборе: чаще стоящие у сессий — раньше", () => {
    const sessions = { a: row("a@m", { pieces: ["web", "ops"] }), b: row("b@m", { pieces: ["web"] }) };
    expect(byUse([{ id: "base" }, { id: "ops" }, { id: "web" }], sessions).map((p) => p.id)).toEqual(["web", "ops", "base"]);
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
