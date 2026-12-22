// Смена модели на другой харнес: строка над полем ввода говорит, на что меняем и чего ждём; «сейчас» и «отменить».
// чьё: договор смены модели, шаг 5 — «смена ждёт тишины»; чего ждёт — по состоянию строки сессии
import { sessionCall, sessionUpdate, type SessionRow } from "@sb/protocol";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import type { Mock } from "../mock/fleet.ts";
import { useFleet } from "../store/fleet.ts";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";
import { Conversation } from "./Conversation.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

let mock: Mock;
beforeEach(async () => void (mock = await fleetUp()));
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

const next = { key: "chatgpt", model: "gpt-6.3-astra" };
const put = (c: string, patch: Partial<SessionRow>) => act(async () => useFleet.setState((f) => ({ sessions: { ...f.sessions, [c]: { ...f.sessions[c], ...patch } } })));
const wait = () => screen.findByRole("group", { name: "Ждёт смены модели" });
const sent = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.flatMap(([def, input]) => (def === sessionCall && ["taskStop", "interrupt"].includes((input as { method: string }).method) ? [[(input as { method: string }).method, (input as { args?: unknown }).args]] : def === sessionUpdate ? [(input as { patch: unknown }).patch] : []));

it("чего ждёт смена, говорит состояние сессии; смены нет или сессия стоит — нет и строки", async () => {
  page(<Conversation callsign="docs@laptop" />, "/work/docs@laptop");
  await screen.findByRole("group", { name: "Документ сессии" });
  expect(screen.queryByRole("group", { name: "Ждёт смены модели" })).toBeNull();
  for (const [state, why] of [["starting", "после хода"], ["busy", "после хода"], ["waiting", "после вашего ответа"], ["idle", "меняем"]] as const) {
    await put("docs@laptop", { state, next });
    await waitFor(async () => expect((await wait()).textContent).toMatch(new RegExp(`astra.*${why}`, "i")));
  }
  const now = async () => within(await wait()).queryByRole("button", { name: "сейчас" });
  // снимать нечего — и кнопки нет; запуск не прерывают
  expect(await now()).toBeNull();
  await put("docs@laptop", { state: "starting" });
  expect(await now()).toBeNull();
  // после подмены Host номера работы у ленты нет, а признак в строке есть: ждём её, снять нечем
  await put("docs@laptop", { state: "idle", background: true });
  expect([(await wait()).textContent?.includes("после фоновых работ"), await now()]).toEqual([true, null]);
  await put("docs@laptop", { state: "busy", background: undefined, wait: Date.now() + 3_600_000 });
  expect((await wait()).textContent).toContain("после сброса лимита");
  expect(await now()).toBeTruthy();
  await put("docs@laptop", { state: "stopped" });
  expect(screen.queryByRole("group", { name: "Ждёт смены модели" })).toBeNull();
});

it("«сейчас» снимает фоновую работу и ход; у свободной сессии прерывать нечего — уходит только снятие работы", async () => {
  page(<Conversation callsign="ingest@server" />, "/work/ingest@server");
  await screen.findByRole("group", { name: "Идут сейчас" });
  for (const [state, want] of [["busy", [["taskStop", ["bg1"]], ["interrupt", undefined]]], ["idle", [["taskStop", ["bg1"]]]]] as const) {
    await put("ingest@server", { state, next });
    if (state === "idle") expect((await wait()).textContent).toContain("после фоновых работ");
    const calls = vi.spyOn(apiModule.api, "call").mockImplementation((async () => ({})) as never);
    fireEvent.click(within(await wait()).getByRole("button", { name: "сейчас" }));
    await waitFor(() => expect(sent(calls)).toEqual(want));
    calls.mockRestore();
  }
});

it("харнес не умеет снимать работы — «сейчас» недоступна с его причиной; «отменить» выбирает нынешнюю модель", async () => {
  page(<Conversation callsign="ingest@server" />, "/work/ingest@server");
  await screen.findByRole("group", { name: "Идут сейчас" });
  await put("ingest@server", { next, unable: { taskStop: "agy работ не снимает" } });
  const row = within(await wait()), now = row.getByRole<HTMLButtonElement>("button", { name: "сейчас" });
  expect([now.disabled, now.title]).toEqual([true, "agy работ не снимает"]);
  const spy = vi.spyOn(apiModule.api, "call"), { key, model } = mock.state.sessions["ingest@server"].spec;
  fireEvent.click(row.getByRole("button", { name: "отменить" }));
  await waitFor(() => expect(sent(spy)).toEqual([{ key, model }]));
  // провайдер в документе не назван — это Claude: отмена всё равно называет обоих
  await put("ingest@server", { next, spec: { ...mock.state.sessions["ingest@server"].spec, key: undefined } });
  spy.mockClear();
  fireEvent.click(within(await wait()).getByRole("button", { name: "отменить" }));
  await waitFor(() => expect(sent(spy)).toEqual([{ key: "claude", model }]));
});

it("весь путь на моке: выбрали модель у занятой сессии — ждёт; прервали ход и фон — суть в ленте и новая модель", async () => {
  page(<Conversation callsign="ingest@server" />, "/work/ingest@server");
  await screen.findByRole("group", { name: "Идут сейчас" });
  void apiModule.api.call(sessionUpdate, { to: "ingest@server", patch: next });
  fireEvent.click(within(await wait()).getByRole("button", { name: "сейчас" }));
  await act(async () => void (await vi.advanceTimersByTimeAsync(3000)));
  const line = await screen.findByText("Claude → ChatGPT · суть разговора");
  await waitFor(() => expect(screen.queryByRole("group", { name: "Ждёт смены модели" })).toBeNull());
  expect(mock.state.sessions["ingest@server"].spec.model).toBe(next.model);
  fireEvent.click(line);
  expect(await screen.findByText(/новых зависимостей не добавлять/)).toBeTruthy();
});
