// Набранное и приложенное в поле ввода не пропадает.
import { message, sessionRewind } from "@sb/protocol";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import * as store from "../lib/files.ts";
import { useFleet } from "../store/fleet.ts";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";
import { Conversation } from "./Conversation.tsx";

vi.hoisted(() => { (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still"); });
const C = "docs@laptop", box = () => screen.getByLabelText<HTMLTextAreaElement>("Сообщение сессии");
beforeEach(async () => void (await fleetUp("sample")));
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

it("откат возвращает текст сообщения в поле, а набранное там остаётся", async () => {
  const real = apiModule.api.call.bind(apiModule.api);
  vi.spyOn(apiModule.api, "call").mockImplementation(((d: any, i: any, o: any) => (d === sessionRewind ? Promise.resolve({ gone: 1, text: "прежние слова" }) : real(d, i, o))) as never);
  page(<Conversation callsign={C} />, `/work/${C}`);
  fireEvent.click((await screen.findAllByRole("button", { name: /^Откатить сюда/ })).at(-1)!);
  fireEvent.change(box(), { target: { value: "длинный черновик" } });
  await screen.findByText(/Из разговора уйдёт ходов/);
  fireEvent.click(screen.getByRole("button", { name: "Откатить" }));
  await waitFor(() => expect(box().value).toContain("прежние слова"));
  expect(box().value).toContain("длинный черновик");
});

it("машина моргнула — приложенный файл на месте, как и набранный текст", async () => {
  page(<Conversation callsign={C} />, `/work/${C}`);
  await screen.findByLabelText("Сообщение сессии");
  fireEvent.change(box(), { target: { value: "смотри файл" } });
  fireEvent.paste(box(), { clipboardData: { files: [new File(["текст"], "заметки.txt", { type: "text/plain" })] } });
  await screen.findByText("заметки.txt");
  const link = (online: boolean) => act(async () => { useFleet.setState((f) => ({ machines: { ...f.machines, laptop: { ...f.machines.laptop, online } } })); await vi.advanceTimersByTimeAsync(100); });
  await link(false);
  expect(screen.queryByLabelText("Сообщение сессии")).toBeNull();
  await link(true);
  expect(box().value).toBe("смотри файл");
  expect(screen.queryByText("заметки.txt")).toBeTruthy();
});

it("ушёл, пока файл грузится, вернулся и нажал ещё раз — сообщение одно", async () => {
  let up = () => {};
  const upload = vi.spyOn(store, "upload").mockImplementation((f) => new Promise((ok) => void (up = () => ok({ name: f.name, hash: "a".repeat(64), size: 1 })))), calls = vi.spyOn(apiModule.api, "call");
  const enter = async () => (page(<Conversation callsign={C} />, `/work/${C}`), await screen.findByLabelText("Сообщение сессии"));
  await enter();
  fireEvent.paste(box(), { clipboardData: { files: [new File(["x"], "заметки.txt")] } });
  fireEvent.change(box(), { target: { value: "вот файл" } });
  fireEvent.keyDown(box(), { key: "Enter" });
  await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
  cleanup();
  await enter();
  fireEvent.keyDown(box(), { key: "Enter" });
  up();
  await waitFor(() => expect(box().value).toBe(""));
  expect(screen.queryByText("заметки.txt")).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(calls.mock.calls.filter(([d]) => (d as unknown) === message)).toHaveLength(1);
});
