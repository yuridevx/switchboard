// Действия человека в разговоре, которые должны дойти до флота: прервать ход, отправить снова то, что не ушло, разрешить; и та же
// «Работа» на узком экране. чьё: основные ветки страницы — разметка тестов pmx6r0757-w588: до неё нажатий этих кнопок не проверял никто.
import { ACTION_WORD, answer, type Ask, message, sessionCall } from "@sb/protocol";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useLocation } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { usePending } from "../common.tsx";
import { setLocal } from "../lib/local.ts";
import { Work } from "../screens/Work.tsx";
import { AskCard } from "../session/Ask.tsx";
import { Conversation } from "../session/Conversation.tsx";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

/** Адрес страницы: куда увело нажатие. */
const At = () => <output data-testid="at">{useLocation().pathname}</output>;
const BUSY = "site@laptop", FREE = "docs@laptop";
/** запросы страницы флоту по порядку; refuse — запрос, которому мок отказывает словом */
let calls: Array<{ def: unknown; input: any }>, refuse: unknown;

beforeEach(async () => {
  await fleetUp();
  calls = [];
  refuse = undefined;
  const real = apiModule.api.call.bind(apiModule.api);
  vi.spyOn(apiModule.api, "call").mockImplementation(((def: unknown, input: any, o: any) => {
    calls.push({ def, input });
    return def === refuse ? Promise.reject(new Error("Машина не на связи")) : real(def as never, input as never, o);
  }) as never);
});
afterEach(() => (fleetDown(), vi.restoreAllMocks()));
const sent = (def: unknown) => calls.filter((c) => c.def === def).map((c) => c.input);
/** Своё сообщение ленты с этим текстом. */
const mine = (text: string) => [...document.querySelectorAll<HTMLElement>(".me")].filter((x) => x.textContent?.includes(text));

it("«Прервать ход»: нажатие просит эту сессию прервать ход — один запрос; у свободной сессии кнопки нет", async () => {
  page(<Conversation callsign={BUSY} />);
  fireEvent.click(await screen.findByRole("button", { name: "Прервать ход" }));
  const asked = () => sent(sessionCall).filter((i) => i.method === "interrupt");
  await waitFor(() => expect(asked()).toEqual([{ to: BUSY, method: "interrupt" }]));
  cleanup();
  page(<Conversation callsign={FREE} />);
  await screen.findByLabelText("Сообщение сессии");
  expect(screen.queryByRole("button", { name: "Прервать ход" })).toBeNull();
});

/** Сообщение, которое флот не принял: строка «не ушло» в ленте. */
async function lost(text: string) {
  page(<Conversation callsign={FREE} />);
  const box = await screen.findByLabelText("Сообщение сессии");
  refuse = message;
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
  await waitFor(() => expect(mine(text)[0]?.textContent).toContain("не ушло: Машина не на связи"));
}

it("сообщение не ушло: строка с причиной; «Отправить ещё раз» шлёт тот же текст, строка остаётся одна", async () => {
  await lost("Проверь подвал");
  refuse = undefined;
  fireEvent.click(within(mine("Проверь подвал")[0]).getByRole("button", { name: "Отправить ещё раз" }));
  await waitFor(() => expect(sent(message).map((m) => [m.to, m.text])).toEqual([[FREE, "Проверь подвал"], [FREE, "Проверь подвал"]]));
  await waitFor(() => expect(mine("не ушло")).toEqual([]));
  expect(mine("Проверь подвал")).toHaveLength(1);
});

it("сообщение не ушло: «Убрать» снимает строку, второго запроса нет", async () => {
  await lost("И шапку");
  fireEvent.click(within(mine("И шапку")[0]).getByRole("button", { name: "Убрать" }));
  expect(mine("И шапку")).toEqual([]);
  expect(sent(message)).toHaveLength(1);
});

it("разрешение: «Разрешить», «Разрешать всегда» и «Отклонить» уходят сессии её вопросу — своим действием", async () => {
  const ask: Ask = { id: "p1", kind: "permission", text: "rm -rf dist", input: { command: "rm -rf dist" }, options: Object.values(ACTION_WORD.permission).map((label) => ({ label })), at: 1 };
  for (const [name, action] of [["Разрешить", "allow"], ["Разрешать всегда", "allow_always"], ["Отклонить", "deny"]] as const) {
    calls.length = 0;
    page(<AskCard callsign="deploy@server" ask={ask} />);
    fireEvent.click(screen.getByRole("button", { name }));
    // у отказа есть поле причины: ответ уходит вторым нажатием
    if (action === "deny") fireEvent.click(screen.getByRole("button", { name }));
    await act(() => vi.runAllTimersAsync());
    expect(sent(answer), name).toEqual([{ to: "deploy@server", ask: "p1", answer: { action } }]);
    cleanup();
    usePending.setState({ items: {} });
  }
});

// что прячут стили узкого экрана, видно только в браузере (web/shots); здесь — что решает код страницы
it("узкий экран: «Работа» сама разговор не открывает; нажатие ведёт в него, инспектор встаёт страницей, «Назад» возвращает к списку", async () => {
  const real = window.matchMedia.bind(window);
  vi.spyOn(window, "matchMedia").mockImplementation((q) => real(q.includes("min-width") ? "(min-width: 100000px)" : q));
  setLocal("work.filter", "all");
  page(<><At /><Work /></>, "/work", "/work/:callsign?");
  const at = () => screen.getByTestId("at").textContent;
  const row = () => document.querySelector<HTMLElement>(`[data-call="${FREE}"]`);
  await waitFor(() => expect(row()).toBeTruthy());
  // на широком экране «Работа» открывает последнюю сессию сама
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(at()).toBe("/work");
  expect(screen.queryByText("Доска")).toBeNull();
  fireEvent.click(row()!);
  expect(await screen.findByLabelText("Сообщение сессии")).toBeTruthy();
  expect(at()).toBe(`/work/${FREE}`);
  // чего нет в ряду узкого экрана, стоит в «Ещё»
  expect(screen.queryByRole("button", { name: "Фокус" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Ещё" }));
  expect(await screen.findByText("Фокус: только итоги ходов")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Инспектор" }));
  await waitFor(() => expect(document.querySelector('[data-step="info"]')).toBeTruthy());
  fireEvent.click(document.querySelector<HTMLElement>('.conv [aria-label="Назад"], .talk [aria-label="Назад"]')!);
  await waitFor(() => expect(at()).toBe("/work"));
  expect(screen.queryByLabelText("Сообщение сессии")).toBeNull();
});
