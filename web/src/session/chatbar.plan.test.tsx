/// <reference types="node" />
// Эталоны страницы дизайна «Низ разговора»: пока идёт ход, срочностей две и обе — кнопками; ждущее сообщение помечено «в очереди»;
// значения сессии — ряд значков; панель сессии открывается кнопкой.
import { CallError, message, workshopGet, yardGet } from "@sb/protocol";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import type { Mock } from "../mock/fleet.ts";
import { useFleet } from "../store/fleet.ts";
import { Conversation } from "./Conversation.tsx";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

let mock: Mock;
const sent = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter((c) => c[0] === message).map((c) => c[1] as { to: string; text: string; priority?: string });
/** Открыть разговор и набрать текст в поле ввода. */
async function typed(callsign: string, text: string) {
  page(<Conversation callsign={callsign} />, `/work/${callsign}`);
  const box = await screen.findByLabelText("Сообщение сессии");
  fireEvent.change(box, { target: { value: text } });
  return box;
}

beforeEach(async () => void (mock = await fleetUp()));
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

describe("эталоны страницы «Низ разговора»", () => {
  it("1 · идёт ход, текст, Enter — запрос «сообщение» без срочности; сообщение стоит в очереди", async () => {
    // чьё: слово пользователя — срочностей две, «следующим» — по умолчанию
    expect(mock.state.sessions["site@laptop"].state).toBe("busy");
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.keyDown(await typed("site@laptop", "И подвал тоже"), { key: "Enter" });
    await waitFor(() => expect(sent(spy)).toHaveLength(1));
    expect(sent(spy)[0]).toEqual({ to: "site@laptop", text: "И подвал тоже", uuid: expect.any(String) });
    await waitFor(() => expect(screen.getAllByText("в очереди").length).toBeGreaterThan(0));
  });

  it("2 · идёт ход, текст, молния — запрос «сообщение» со срочностью now: ход прерван, сообщение взято", async () => {
    // чьё: слово пользователя — «сейчас» остаётся второй срочностью
    const spy = vi.spyOn(apiModule.api, "call");
    await typed("site@laptop", "Стоп, сначала подвал");
    fireEvent.click(screen.getByRole("button", { name: "Отправить сейчас" }));
    await waitFor(() => expect(sent(spy)).toHaveLength(1));
    expect(sent(spy)[0]).toEqual({ to: "site@laptop", text: "Стоп, сначала подвал", uuid: expect.any(String), priority: "now" });
    // подделка флота отвечает как Host: занятая сессия — queued, и сразу «ход взял»; пометки «в очереди» не остаётся
    await waitFor(() => expect(screen.getByText("Стоп, сначала подвал")).toBeTruthy());
    await waitFor(() => expect(screen.queryByText("в очереди")).toBeNull());
    expect(screen.queryByRole("button", { name: "Отменить" })).toBeNull();
  });

  it("3 · сообщение отправлено стрелкой и ждёт в ленте — пометка «в очереди» и «Отменить»; слов «после хода» в пометке нет", async () => {
    // чьё: слово пользователя — «слишком долго держит»: третьей срочности у человека нет
    await typed("site@laptop", "И подвал тоже");
    fireEvent.click(screen.getByRole("button", { name: "Отправить следующим" }));
    await waitFor(() => expect(screen.getAllByText("в очереди").length).toBeGreaterThan(0));
    const note = screen.getAllByText("в очереди")[0];
    expect(within(note).getByRole("button", { name: "Отменить" })).toBeTruthy();
    expect(note.textContent).not.toMatch(/после хода/);
  });

  it("5 · разговор открыт на широком экране — панели справа нет; кнопка открывает её, ещё раз — закрывает", async () => {
    // чьё: слово пользователя — «правая панель бесполезная в ежедневной работе, её не надо держать включённой»
    page(<Conversation callsign="docs@laptop" />, "/work/docs@laptop");
    const button = await within(await screen.findByRole("group", { name: "Действия" })).findByRole("button", { name: "Инспектор" });
    expect(screen.queryByRole("complementary", { name: "Инспектор" })).toBeNull();
    expect(button.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByRole("complementary", { name: "Инспектор" })).toBeTruthy());
    fireEvent.click(button);
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "Инспектор" })).toBeNull());
  });

  // чьё: факт — после подмены Host ход идёт у держателя, а сессия стоит «запускается» (host/src/core/sessions.ts); тикет pmx6r0757-w525
  it("«Убрать» у запускающейся сессии ждёт конца хода: сессия на месте, пока он идёт", async () => {
    const row = Object.assign(mock.state.sessions["docs@laptop"], { state: "starting" });
    useFleet.setState((f) => ({ sessions: { ...f.sessions, "docs@laptop": { ...row } } }));
    page(<Conversation callsign="docs@laptop" />, "/work/docs@laptop");
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.click(await within(await screen.findByRole("group", { name: "Действия" })).findByRole("button", { name: "Ещё" }));
    fireEvent.click(await screen.findByText("Убрать сессию"));
    fireEvent.click(await screen.findByRole("button", { name: "Убрать после хода" }));
    await waitFor(() => expect(spy.mock.calls.filter(([d]) => d.name === "session.remove").map(([, i]) => i)).toEqual([{ to: "docs@laptop", after_turn: true }]));
    expect(mock.state.sessions["docs@laptop"]).toBeTruthy();
  });

  // чьё: факт — 23 дек. владелец трижды убрал со страницы работника роли, и мастерская трижды открыла его снова; тикет pmx6r0757-w1305
  it("«Убрать» у работника роли: окно говорит, что мастерская откроет его снова, и предлагает «Остановить»; у остановленного — убрать; у прочих сессий проекта окно прежнее", async () => {
    let n = 0;
    const seat = (name: string) => { const docs = mock.state.sessions["docs@laptop"], c = `${name}@server`; mock.setRow(c, { ...structuredClone(docs), callsign: c, serial: `s-0000000${++n}-3333-4333-8333-333333333333`, spec: { ...docs.spec, name, project: "arena" } }); return c; };
    const spy = vi.spyOn(apiModule.api, "call"), asked = () => spy.mock.calls.map(([d, i]) => [d.name, i]).filter(([name]) => /^session\.(stop|remove)$/.test(name as string));
    const ask = async (c: string) => {
      await waitFor(() => expect(useFleet.getState().sessions[c]).toBeTruthy());
      const { unmount } = page(<Conversation callsign={c} />, `/work/${c}`);
      fireEvent.click(await within(await screen.findByRole("group", { name: "Действия" })).findByRole("button", { name: "Ещё" }));
      fireEvent.click(await screen.findByText("Убрать сессию"));
      return { sheet: await waitFor(() => { const el = document.querySelector<HTMLElement>('[data-step="confirm"]'); expect(el).toBeTruthy(); return within(el!); }), unmount };
    };
    const coder = seat("coder-2"), again = /Это работник роли «Кодер»\. Убранного мастерская откроет снова/;
    const live = await ask(coder);
    expect(live.sheet.getByText(again).textContent).toContain("Остановленный стоит, пока вы его не запустите");
    expect(live.sheet.queryByRole("button", { name: "Убрать" })).toBeNull();
    fireEvent.click(live.sheet.getByRole("button", { name: "Остановить" }));
    await waitFor(() => expect(mock.state.sessions[coder].state).toBe("stopped"));
    expect(asked()).toEqual([["session.stop", { to: coder }]]);
    live.unmount();
    const still = await ask(coder);
    still.sheet.getByText(again);
    fireEvent.click(still.sheet.getByRole("button", { name: "Убрать" }));
    await waitFor(() => expect(mock.state.sessions[coder]).toBeUndefined());
    still.unmount();
    const guest = await ask(seat("guest"));
    guest.sheet.getByText("Сессия уйдёт с машины. Память останется в архиве.");
    guest.sheet.getByRole("button", { name: "Убрать" });
  });

  // чьё: код — у ведущей на Верфи та же беда, что у работника роли: проход откроет её снова (services/src/modules/yard/decide.ts)
  it("«Убрать» у ведущей цели: окно говорит, что Верфь откроет её снова, и предлагает «Остановить»; у корневой и у работника дела окно прежнее", async () => {
    const real = apiModule.api.call.bind(apiModule.api), lead = "docs@laptop", goals = [{ tag: "project", title: "Лавка", lead: "site@laptop" }, { tag: "pay", title: "Оплата", up: "project", lead }];
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: never, input: never, o: never) => {
      if (def === workshopGet) throw new CallError("other_model", "проект на Верфи");
      return def === yardGet ? { page: { goals } } : real(def, input, o);
    }) as typeof apiModule.api.call);
    const ask = async (c: string) => {
      const { unmount } = page(<Conversation callsign={c} />, `/work/${c}`);
      fireEvent.click(await within(await screen.findByRole("group", { name: "Действия" })).findByRole("button", { name: "Ещё" }));
      fireEvent.click(await screen.findByText("Убрать сессию"));
      const sheet = await waitFor(() => { const el = document.querySelector<HTMLElement>('[data-step="confirm"]'); expect(el?.textContent).toContain(c); return el!; });
      return { said: sheet.textContent, unmount };
    };
    const led = await ask(lead);
    expect(led.said).toContain("Это ведущая цели «Оплата». Убранную Верфь откроет снова. Остановленная стоит, пока вы её не запустите.");
    led.unmount();
    expect((await ask("site@laptop")).said).toContain("Память останется в архиве.");
  });

  // чьё: сверка функций 23 дек. 2026 — остановка и запуск на машине под тестами, а просьбу кнопки не держало ничего; тикет pmx6r0757-w752
  it("«Остановить» и «Запустить» под лентой: нажатие — одна просьба своей сессии, кнопка меняется по её состоянию; запуск есть и в шапке", async () => {
    page(<Conversation callsign="docs@laptop" />, "/work/docs@laptop");
    const row = within(await screen.findByRole("group", { name: "Действия" })), spy = vi.spyOn(apiModule.api, "call");
    const asked = () => spy.mock.calls.map(([d, i]) => [d.name, i]).filter(([name]) => /^session\.(stop|start|call|remove)$/.test(name as string));
    expect(row.queryByRole("button", { name: "Запустить сессию" })).toBeNull();
    fireEvent.click(row.getByRole("button", { name: "Остановить сессию" }));
    const start = await row.findByRole("button", { name: "Запустить сессию" });
    expect(asked()).toEqual([["session.stop", { to: "docs@laptop" }]]);
    expect(row.queryByRole("button", { name: "Остановить сессию" })).toBeNull();
    fireEvent.click(start);
    fireEvent.click(await row.findByRole("button", { name: "Остановить сессию" }));
    fireEvent.click(await screen.findByRole("button", { name: "Запустить" }));
    await row.findByRole("button", { name: "Остановить сессию" });
    expect(asked().map(([name]) => name)).toEqual(["session.stop", "session.start", "session.stop", "session.start"]);
    expect(asked().every(([, input]) => JSON.stringify(input) === '{"to":"docs@laptop"}')).toBe(true);
  });

  it("6 · сессия свободна — кнопка отправки одна, молнии и «Прервать ход» нет", async () => {
    // чьё: код
    expect(mock.state.sessions["docs@laptop"].state).toBe("idle");
    const spy = vi.spyOn(apiModule.api, "call");
    await typed("docs@laptop", "Допиши раздел");
    expect(screen.getByRole("button", { name: "Отправить" })).toBeTruthy();
    for (const name of ["Отправить сейчас", "Отправить следующим", "Прервать ход"]) expect(screen.queryByRole("button", { name })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Отправить" }));
    await waitFor(() => expect(sent(spy)).toHaveLength(1));
    expect(sent(spy)[0]).toEqual({ to: "docs@laptop", text: "Допиши раздел", uuid: expect.any(String) });
  });

  it("ряд под полем ввода — значки: режим, модель, усилие, контекст и час кэша; настройки «Поля под вводом» нет; на телефоне значения меняются здесь же", async () => {
    // чьё: слово пользователя — «очень сжато, много текста перекрывает друг друга»; значение словом — в подсказке
    page(<Conversation callsign="site@laptop" />, "/work/site@laptop");
    const row = await screen.findByRole("group", { name: "Документ сессии" });
    expect(within(row).getByRole("button", { name: "Режим" }).getAttribute("title")).toBe("Режим: разрешено всё");
    expect(within(row).getByRole("button", { name: "Режим" }).textContent).toBe("");
    // кнопка «Усилие» встаёт, когда пришёл каталог модели: ступенек — сколько уровней у неё
    expect((await within(row).findByRole("button", { name: "Усилие" })).getAttribute("title")).toMatch(/^Усилие: /);
    expect(within(row).getByRole("button", { name: "Усилие" }).querySelectorAll("svg.effort rect")).toHaveLength(5);
    await waitFor(() => expect(within(row).getByLabelText("Модель").textContent).toContain("Fable 5.2"));
    expect(await within(row).findByRole("button", { name: /^Контекст \d+% · сжать$/ })).toBeTruthy();
    expect(row.querySelector("[data-cache]")).not.toBeNull();
    fireEvent.click(within(screen.getByRole("group", { name: "Действия" })).getByRole("button", { name: "Ещё" }));
    await waitFor(() => expect(screen.getByText("Выгрузить разговор в Markdown")).toBeTruthy());
    expect(screen.queryByText("Поля под вводом")).toBeNull();
  });
});
