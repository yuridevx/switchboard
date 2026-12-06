/// <reference types="node" />
// Сценарии плана тестов страницы — экраны: «Новая сессия», ClickHouse, нажатие на уведомление.
import { CLAUDE, profileList, sessionOpen } from "@sb/protocol";
import { MantineProvider } from "@mantine/core";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { reads } from "../reads.ts";
import { pageDown, pageUp } from "../test-page.ts";
import type { Mock } from "../mock/fleet.ts";
import { NewForm } from "../shell/NewSession.tsx";
import { Steps } from "../shell/Page.tsx";
import { Analytics } from "./Observe.tsx";
import { worker } from "./sw-harness.ts";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

let mock: Mock;
const At = () => { const l = useLocation(); return <output data-testid="at">{l.pathname}</output>; };
// Mantine в режиме тестов (его штатный способ): без переходов; выпадающий список не прячется оттого, что в DOM без раскладки опорная кнопка «не видна»
function page(ui: ReactNode, at = "/", path = "*") {
  reads.clear(); // каждая отрисовка страницы теста читает заново
  return render(<MantineProvider env="test"><QueryClientProvider client={reads}><MemoryRouter initialEntries={[at]}><At /><Steps /><Routes><Route path={path} element={ui} /></Routes></MemoryRouter></QueryClientProvider></MantineProvider>);
}
/** Подменить ответ одного запроса; остальное идёт в мок. */
function stub(name: string, reply: (input: any) => unknown) {
  const real = apiModule.api.call.bind(apiModule.api);
  return vi.spyOn(apiModule.api, "call").mockImplementation(((def: any, input: any) => (def.name === name ? Promise.resolve().then(() => reply(input)) : real(def, input))) as never);
}
const opened = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter((c) => c[0] === sessionOpen).map((c) => c[1] as any);

beforeEach(async () => {
  apiModule.connect();
  mock = apiModule.mock!;
  await pageUp();
  localStorage.clear();
});
afterEach(() => (cleanup(), vi.restoreAllMocks(), pageDown(), mock.stop()));

describe("новая сессия", () => {
  const AT = "/new?machine=laptop&cwd=" + encodeURIComponent("~/projects/site");

  it("3 · имя и Enter — сессия открыта с этим именем, страница уходит в её разговор", async () => {
    // источник: слово пользователя «имя самое важное и 1 поле»
    page(<NewForm />, AT);
    const spy = vi.spyOn(apiModule.api, "call");
    const name = screen.getByLabelText("Имя");
    await waitFor(() => expect((screen.getByRole("button", { name: /Открыть сессию|Открыть и отправить/ }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.change(name, { target: { value: "menu-fix" } });
    fireEvent.keyDown(name, { key: "Enter" });
    await waitFor(() => expect(screen.getByTestId("at").textContent).toBe("/work/menu-fix@laptop"));
    // модель — как у последней сессии этой машины: провайдер и точное имя стоят в документе
    expect(opened(spy)).toMatchObject([{ to: "@laptop", spec: { name: "menu-fix", cwd: "~/projects/site", key: CLAUDE } }]);
    expect(opened(spy)[0].spec.model).toMatch(/^claude-/);
    expect(mock.state.sessions["menu-fix@laptop"]).toBeTruthy();
  });

  it("4 · кусочки показывают, что ставят; кусочка, которого на машине нет, в документе новой сессии не будет", async () => {
    // источник: слово пользователя «видеть пре выбранные поля»; находка «base: такой папки нет в клонах»
    const real = (await waitFor(() => apiModule.api.call(profileList, { to: "@laptop" }))).pieces;
    const neighbour = mock.state.sessions["site@laptop"]!.spec.pieces ?? [];
    expect(neighbour.length).toBeGreaterThan(1);
    const gone = neighbour.at(-1)!;
    const spy = stub("profile.list", () => ({ pieces: real.filter((p) => p.id !== gone) }));
    page(<NewForm />, AT);
    await waitFor(() => expect(document.querySelector('[aria-label="Что ставят кусочки"]')?.textContent?.length ?? 0).toBeGreaterThan(0));
    // модель новой сессии встаёт, когда ответил каталог: до этого открыть нельзя
    await waitFor(() => expect((screen.getByRole("button", { name: "Открыть сессию" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Открыть сессию" }));
    await waitFor(() => expect(opened(spy)).toHaveLength(1));
    expect(opened(spy)[0].spec.pieces).toEqual(neighbour.filter((id) => id !== gone));
  });

  it("6 · у флота нет ни аккаунта Claude, ни провайдера — открыть нельзя, причина словом", async () => {
    // источник: чьё: код
    stub("keys.list", () => ({ keys: [] }));
    page(<NewForm />, AT);
    // причина ведёт на вкладку, которая есть: аккаунты флота — «Флот → Аккаунты», ключи провайдеров — «Флот → Провайдеры» (shell/NewSession.tsx)
    const why = (await screen.findByRole("alert")).textContent ?? "";
    expect(why).toMatch(/^У флота нет ни аккаунта Claude, ни провайдера: добавьте во «Флот → (Аккаунты|Провайдеры)»/);
    expect((screen.getByRole("button", { name: /Открыть сессию/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("6а · модель новой сессии обязательна: документ называет провайдера и точную модель; поля «Аккаунт» в форме нет", async () => {
    // источник: слово пользователя 15 нояб. — «выбирать провайдера и модель из списка, а не создавать слот на каждую»; дизайн — аккаунт выбирает машина
    page(<NewForm />, AT);
    const spy = vi.spyOn(apiModule.api, "call");
    expect(screen.queryByLabelText(/Аккаунт|Очередь/)).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /Модель/ }));
    const list = await screen.findByRole("listbox", { name: "Модели" });
    fireEvent.click(await waitFor(() => { const el = list.querySelector('[data-offer="orca/qwen-3.5-coder"] .mp-pick'); expect(el).toBeTruthy(); return el as HTMLElement; }));
    fireEvent.change(screen.getByLabelText("Имя"), { target: { value: "coder" } });
    fireEvent.click(screen.getByRole("button", { name: "Открыть сессию" }));
    await waitFor(() => expect(opened(spy)).toHaveLength(1));
    expect(opened(spy)[0].spec).toMatchObject({ name: "coder", key: "orca", model: "qwen-3.5-coder" });
    expect("slot" in opened(spy)[0].spec).toBe(false);
  });

  it("7 · папки нет — кнопка «Создать папку и открыть», запрос уходит с mkdir", async () => {
    // источник: чьё: код
    page(<NewForm />, "/new?machine=laptop&cwd=" + encodeURIComponent("~/projects/brand-new"));
    const spy = vi.spyOn(apiModule.api, "call");
    await waitFor(() => expect((screen.getByRole("button", { name: "Создать папку и открыть" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Создать папку и открыть" }));
    await waitFor(() => expect(opened(spy)).toHaveLength(1));
    expect(opened(spy)[0]).toMatchObject({ mkdir: true, spec: { cwd: "~/projects/brand-new" } });
  });
});

describe("ClickHouse в наблюдении", () => {
  it("8 · ClickHouse не подключён к флоту — «не подключён», таблицы нет", async () => {
    // источник: чьё: код
    stub("analytics.state", () => ({ on: false, ok: false, machines: [] }));
    page(<Analytics />);
    expect(await screen.findByText("не подключён")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });
});

describe("нажатие на уведомление", () => {
  const note = { title: "site@laptop закончила", text: "Готово", callsign: "site@laptop", kind: "done" };
  // находка: оповещение о сбое пропадало — у оповещений был один тег, и соседнее заменяло его
  it("оповещения о разном стоят рядом, о том же — заменяют себя: тег несёт вид и предмет", async () => {
    const w = worker({});
    const push = (n: Record<string, unknown>) => w.fire("push", { data: { json: () => n } });
    await push({ title: "Host машины laptop: сбой", text: "упал", kind: "alert", subject: "host.failed/laptop" });
    await push({ title: "Машина server без связи", text: "5 мин", kind: "alert", subject: "machine.offline/server/1" });
    await push({ title: "Host машины laptop: сбой", text: "снова", kind: "alert", subject: "host.failed/laptop" });
    const tags = w.shown.map((x) => x.o.tag);
    expect(tags[0]).not.toBe(tags[1]);
    expect(tags[2]).toBe(tags[0]);
    // уведомления сессии — как были: сессия и вид
    await push(note);
    expect(w.shown.at(-1)!.o.tag).toBe("site@laptop:done");
  });
  it("10 · страница уже открыта — она выходит вперёд и переходит к сессии; новой вкладки нет", async () => {
    // источник: слово пользователя «при тапе на уведомление сразу открывать сессию»
    const said: unknown[] = [];
    let focused = 0;
    const win = { url: "https://fleet.example/#/fleet", focus: async () => void focused++, postMessage: (m: unknown) => void said.push(m) };
    const w = worker({}, [win]);
    await w.fire("notificationclick", { action: "", notification: { data: note, close() {} } });
    expect(focused).toBe(1);
    expect(said).toEqual([{ type: "open", hash: "/work/site@laptop" }]);
    expect(w.calls.filter((c) => c.url.startsWith("open:"))).toEqual([]);
  });

  it("11 · уведомление тревоги открывает «Наблюдение», прочее без сессии — «Работу»", async () => {
    // источник: чьё: код
    const w = worker({});
    for (const kind of ["alert", "fleet"]) await w.fire("notificationclick", { action: "", notification: { data: { title: "т", text: "т", kind }, close() {} } });
    expect(w.calls.map((c) => c.url)).toEqual(["open:/#/observe", "open:/#/work"]);
  });
});
