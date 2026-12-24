/// <reference types="node" />
// Меню «/» в поле ввода: скилы памяти сессии — у любой модели, команды программы — где они у неё есть.
// чьё: закреплённая секция «Меню и лента одинаковы у любой модели» (слово владельца 22 дек.)
import { memorySkills, message, sessionCall } from "@sb/protocol";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Route, Routes, useParams } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { reads } from "../reads.ts";
import { failedReads } from "../shell/FailedBar.tsx";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";
import { Conversation } from "./Conversation.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

const GPT = "coders-3@server", CLAUDE = "docs@laptop";
let calls: Array<{ def: unknown; input: any }>;
beforeEach(async () => {
  await fleetUp();
  calls = [];
  const real = apiModule.api.call.bind(apiModule.api);
  vi.spyOn(apiModule.api, "call").mockImplementation(((def: any, input: any, o: any) => (calls.push({ def, input }), real(def, input, o))) as never);
});
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

const Talk = () => <Conversation callsign={useParams().c!} />;
const box = () => screen.getByLabelText<HTMLTextAreaElement>("Сообщение сессии");
const open = async (c: string, typed: string) => {
  page(<Routes><Route path="/work/:c" element={<Talk />} /></Routes>, `/work/${c}`);
  await screen.findByLabelText("Сообщение сессии");
  fireEvent.change(box(), { target: { value: typed } });
};
const menu = () => within(screen.getByRole("listbox", { name: "Меню «/»" })).getAllByRole("option");
const names = () => menu().map((x) => x.textContent.split(" — ")[0]);
const asked = () => calls.filter((c) => c.def === sessionCall && c.input.method === "commands");

it("сессия GPT: меню — скилы памяти и команды страницы; списка команд у программы нет — его не спрашивают, отказа на экране нет", async () => {
  await open(GPT, "/");
  await waitFor(() => expect(names().slice(0, 2)).toEqual(["/acceptance", "/artifacts"]));
  expect(names().slice(-3)).toEqual(["/world-mark", "/btw", "/model"]);
  expect(calls.filter((c) => c.def === memorySkills).map((c) => c.input)).toEqual([{ to: GPT }]);
  expect(asked()).toEqual([]);
  expect(failedReads(reads, [])).toEqual([]);
});

it("сессия Claude: за скилами памяти — команды программы; скил, который знают оба, стоит один раз", async () => {
  await open(CLAUDE, "/");
  await waitFor(() => expect(names()).toContain("/compact"));
  await waitFor(() => expect(names()[0]).toBe("/acceptance"));
  expect(names().indexOf("/world-mark")).toBeLessThan(names().indexOf("/compact"));
  expect(names().filter((x) => x === "/deliver")).toHaveLength(1);
});

it("буквы сужают список, выбор ставит «/имя» с пробелом — нажатием и клавишей; обычный текст меню не зовёт", async () => {
  await open(GPT, "/own");
  await waitFor(() => expect(names()).toEqual(["/own-workshop", "/owner-word"]));
  fireEvent.mouseDown(menu()[1]);
  expect(box().value).toBe("/owner-word ");
  expect(screen.queryByRole("listbox", { name: "Меню «/»" })).toBeNull();
  fireEvent.change(box(), { target: { value: "/ret" } });
  await waitFor(() => expect(names()).toEqual(["/retro"]));
  fireEvent.keyDown(box(), { key: "Enter" });
  expect(box().value).toBe("/retro ");
  fireEvent.change(box(), { target: { value: "сделай ретро" } });
  expect(screen.queryByRole("listbox", { name: "Меню «/»" })).toBeNull();
});

// чьё: слово владельца 24 дек. 2026 — подсказку файлов по «@» убрать
it("«@» в тексте — просто текст: списка над полем нет, машину не спрашивают, Enter отправляет", async () => {
  await open(CLAUDE, "посмотри @src");
  const before = calls.length;
  fireEvent.change(box(), { target: { value: "посмотри @src/r" } });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(calls.slice(before).filter((c) => c.input?.q !== undefined)).toEqual([]);
  expect(screen.queryByRole("listbox")).toBeNull();
  fireEvent.keyDown(box(), { key: "Enter" });
  await waitFor(() => expect(calls.filter((c) => c.def === message).map((c) => c.input)).toMatchObject([{ to: CLAUDE, text: "посмотри @src/r" }]));
});
