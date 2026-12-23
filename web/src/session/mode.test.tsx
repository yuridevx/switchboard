// Режим разрешений — из тех, что есть у программы модели: смена модели ставит «спрашивать», когда прежнего режима у новой нет.
// чьё: договор смены модели, «Настройки» — снятый режим «спрашивать», а не «разрешено всё»; таблица режимов — договор (modeOn, modeCarry)
import { sessionOpen, sessionUpdate } from "@sb/protocol";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import type { Mock } from "../mock/fleet.ts";
import { NewForm } from "../shell/NewSession.tsx";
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

const CS = "docs@laptop", MODELS = { claude: "claude-opus-5-5", chatgpt: "gpt-6.3-astra", gemini: "gemini-4-neon-high" } as const;
type Key = keyof typeof MODELS;
/** Ряд значений сессии на провайдере key в режиме mode. */
async function row(key: Key, mode?: string) {
  Object.assign(mock.state.sessions[CS].spec, { key, model: MODELS[key], mode, effort: undefined });
  await waitFor(() => new Promise<void>((done) => { const link = mock.transport.open("page", { onFrame: (f) => (useFleet.getState().apply(f), link.close(), done()) }); }));
  page(<Conversation callsign={CS} />, `/work/${CS}`);
  return within(await screen.findByRole("group", { name: "Документ сессии" }));
}
async function pick(key: Key) {
  const list = await screen.findByRole("listbox", { name: "Модели" });
  fireEvent.click(await waitFor(() => { const el = list.querySelector(`[data-offer^="${key}/${MODELS[key].replace(/-high$/, "")}"] .mp-pick`); expect(el).toBeTruthy(); return el as HTMLElement; }));
}

it("смена модели: режима у новой программы нет — «спрашивать» тем же запросом; есть — в запросе его нет", async () => {
  for (const [from, mode, to, want] of [["claude", "plan", "chatgpt", "ask"], ["claude", "auto", "gemini", "ask"], ["claude", "plan", "gemini", undefined], ["gemini", "edits", "chatgpt", "ask"], ["chatgpt", "ask", "claude", undefined], ["claude", undefined, "chatgpt", undefined]] as const) {
    // проверяется запрос: сама правка до мока не доходит — смена одного прохода встала бы посреди следующего
    const r = await row(from, mode), real = apiModule.api.call, spy = vi.spyOn(apiModule.api, "call").mockImplementation(((d: unknown, i: never, o: never) => (d === sessionUpdate ? Promise.resolve({ now: [], later: [] }) : real(d as never, i, o))) as never);
    fireEvent.click(r.getByLabelText("Модель"));
    await pick(to);
    const sent = () => spy.mock.calls.filter((c) => c[0] === sessionUpdate).map((c) => (c[1] as { patch: { key?: string; mode?: string } }).patch);
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect([from, mode, sent()[0].key, sent()[0].mode]).toEqual([from, mode, to, want]);
    spy.mockRestore();
    cleanup();
  }
});

it("смена ждёт хода, её отменили — режим прежний: в запросе отмены его нет, документ не тронут", async () => {
  const r = await row("claude", "plan"), spy = vi.spyOn(apiModule.api, "call");
  mock.state.sessions[CS].state = "busy";
  fireEvent.click(r.getByLabelText("Модель"));
  await pick("chatgpt");
  fireEvent.click(await screen.findByRole("button", { name: "отменить" }));
  const sent = () => spy.mock.calls.filter((c) => c[0] === sessionUpdate).map((c) => (c[1] as { patch: object }).patch);
  await waitFor(() => expect(sent()).toHaveLength(2));
  expect(sent()).toMatchObject([{ key: "chatgpt", mode: "ask" }, { key: "claude", model: MODELS.claude }]);
  expect(sent()[1]).not.toHaveProperty("mode");
  await waitFor(() => expect(mock.state.sessions[CS].next).toBeUndefined());
  expect(mock.state.sessions[CS].spec).toMatchObject({ key: "claude", mode: "plan" });
});

it("список «Режим» — только режимы программы модели", async () => {
  for (const [key, want] of [["claude", ["разрешено всё", "спрашивать", "только план", "правки без вопросов", "решает Claude"]], ["gemini", ["разрешено всё", "спрашивать", "только план", "правки без вопросов"]], ["chatgpt", ["разрешено всё", "спрашивать"]]] as const) {
    fireEvent.click((await row(key)).getByLabelText("Режим"));
    expect((await screen.findAllByRole("menuitem")).map((x) => x.textContent)).toEqual(want);
    cleanup();
  }
});

it("форма новой сессии: выбранный план у Codex становится «спрашивать», у Claude возвращается", async () => {
  page(<NewForm />, "/new?machine=laptop&cwd=" + encodeURIComponent("~/projects/site"));
  const model = async (key: Key) => { fireEvent.click(await screen.findByRole("button", { name: /Модель/ })); await pick(key); };
  const mode = () => screen.getByLabelText<HTMLInputElement>("Режим", { selector: "input" });
  await model("claude");
  fireEvent.click(mode());
  fireEvent.click(await screen.findByRole("option", { name: "только план" }));
  await model("chatgpt");
  await waitFor(() => expect(mode().value).toBe("спрашивать"));
  await model("claude");
  await waitFor(() => expect(mode().value).toBe("только план"));
  await model("chatgpt");
  const spy = vi.spyOn(apiModule.api, "call");
  fireEvent.change(screen.getByLabelText("Имя"), { target: { value: "astra" } });
  fireEvent.click(screen.getByRole("button", { name: "Открыть сессию" }));
  await waitFor(() => expect(spy.mock.calls.filter((c) => c[0] === sessionOpen)).toHaveLength(1));
  expect((spy.mock.calls.find((c) => c[0] === sessionOpen)![1] as { spec: { mode?: string } }).spec.mode).toBe("ask");
});
