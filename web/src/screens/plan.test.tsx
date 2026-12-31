/// <reference types="node" />
// Сценарии плана тестов страницы — экраны: «Новая сессия», ClickHouse, нажатие на уведомление.
import { CLAUDE, sessionOpen } from "@sb/protocol";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import type { Mock } from "../mock/fleet.ts";
import { NewForm } from "../shell/NewSession.tsx";
import { Fleet } from "./Fleet.tsx";
import { Analytics } from "./Observe.tsx";
import { worker } from "./sw-harness.ts";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

/** Адрес страницы: куда увело нажатие. */
const At = () => <output data-testid="at">{useLocation().pathname}</output>;
let mock: Mock;
/** Подменить ответ одного запроса; остальное идёт в мок. */
function stub(name: string, reply: (input: any) => unknown) {
  const real = apiModule.api.call.bind(apiModule.api);
  return vi.spyOn(apiModule.api, "call").mockImplementation(((def: any, input: any) => (def.name === name ? Promise.resolve().then(() => reply(input)) : real(def, input))) as never);
}
const opened = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter((c) => c[0] === sessionOpen).map((c) => c[1] as any);

beforeEach(async () => void (mock = await fleetUp()));
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

describe("новая сессия", () => {
  const AT = "/new?machine=laptop&cwd=" + encodeURIComponent("~/projects/site");

  it("3 · имя и Enter — сессия открыта с этим именем, страница уходит в её разговор", async () => {
    // источник: слово пользователя «имя самое важное и 1 поле»
    page(<><At /><NewForm /></>, AT);
    const spy = vi.spyOn(apiModule.api, "call");
    const name = screen.getByLabelText("Имя");
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: /Открыть сессию|Открыть и отправить/ }).disabled).toBe(false));
    fireEvent.change(name, { target: { value: "menu-fix" } });
    fireEvent.keyDown(name, { key: "Enter" });
    await waitFor(() => expect(screen.getByTestId("at").textContent).toBe("/work/menu-fix@laptop"));
    // модель — как у последней сессии этой машины: провайдер и точное имя стоят в документе
    expect(opened(spy)).toMatchObject([{ to: "@laptop", spec: { name: "menu-fix", cwd: "~/projects/site", key: CLAUDE } }]);
    expect(opened(spy)[0].spec.model).toMatch(/^claude-/);
    expect(mock.state.sessions["menu-fix@laptop"]).toBeTruthy();
  });

  it("6 · у флота нет ни аккаунта Claude, ни провайдера — открыть нельзя, причина словом", async () => {
    // источник: чьё: код
    stub("keys.list", () => ({ keys: [] }));
    page(<><At /><NewForm /></>, AT);
    const why = (await screen.findByRole("alert")).textContent ?? "";
    expect(why).toMatch(/^У флота нет ни аккаунта Claude, ни провайдера: добавьте во «Флот → /);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /Открыть сессию/ }).disabled).toBe(true);
    // причина ведёт на вкладки, которые есть: слова сверяются с подписями экрана «Флот»
    page(<Fleet />, "/fleet/providers", "/fleet/:tab");
    const tabs = screen.getAllByRole("tab").map((t) => t.textContent);
    const named = [...why.matchAll(/«Флот → ([^»]+)»/g)].map((m) => m[1]);
    expect(named).toHaveLength(2);
    expect(tabs).toEqual(expect.arrayContaining(named));
  });

  it("6а · модель новой сессии обязательна: документ называет провайдера и точную модель; поля «Аккаунт» в форме нет", async () => {
    // источник: слово пользователя 15 нояб. — «выбирать провайдера и модель из списка, а не создавать слот на каждую»; дизайн — аккаунт выбирает машина
    page(<><At /><NewForm /></>, AT);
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
    page(<><At /><NewForm /></>, "/new?machine=laptop&cwd=" + encodeURIComponent("~/projects/brand-new"));
    const spy = vi.spyOn(apiModule.api, "call");
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Создать папку и открыть" }).disabled).toBe(false));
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
    const w = worker();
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
  // чьё: тикет pmx6r0757-w1089 — второй вопрос с доски стирал первый, а «Стоит без движения» открывало экран без тикетов
  it("о тикете и мастерской: два вопроса — два уведомления; нажатие открывает названную страницу", async () => {
    const w = worker(), ask = (id: string) => ({ title: "Вопрос", text: id, kind: "ask", subject: id, path: `/workshop/site/t/${id}` });
    for (const id of ["site-w1", "site-w2"]) await w.fire("push", { data: { json: () => ask(id) } });
    expect(new Set(w.shown.map((x) => x.o.tag)).size).toBe(2);
    for (const data of [ask("site-w1"), { title: "Стоит без движения: 2", text: "", kind: "alert", subject: "stand/site", path: "/workshop/site" }]) await w.fire("notificationclick", { action: "", notification: { data, close() {} } });
    expect(w.opened).toEqual(["/#/workshop/site/t/site-w1", "/#/workshop/site"]);
  });
  it("10 · страница уже открыта — она выходит вперёд и переходит к сессии; новой вкладки нет", async () => {
    // источник: слово пользователя «при тапе на уведомление сразу открывать сессию»
    const said: unknown[] = [];
    let focused = 0;
    const win = { url: "https://fleet.example/#/fleet", focus: async () => void focused++, postMessage: (m: unknown) => void said.push(m) };
    const w = worker([win]);
    await w.fire("notificationclick", { action: "", notification: { data: note, close() {} } });
    expect(focused).toBe(1);
    expect(said).toEqual([{ type: "open", hash: "/work/site@laptop" }]);
    expect(w.opened).toEqual([]);
  });

  it("11 · уведомление тревоги открывает «Наблюдение», прочее без сессии — «Работу»", async () => {
    // источник: чьё: код
    const w = worker();
    for (const kind of ["alert", "fleet"]) await w.fire("notificationclick", { action: "", notification: { data: { title: "т", text: "т", kind }, close() {} } });
    expect(w.opened).toEqual(["/#/observe", "/#/work"]);
  });
});
