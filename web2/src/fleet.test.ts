// Выборки из картины флота: поиск в чужой раскладке и зов человека.
import type { MachineRow, Picture, SessionRow } from "@sb/protocol";
import { expect, test } from "vitest";
import { calls, finds, lampOf } from "./fleet.ts";
import { C, ME } from "./test-wire.ts";

test("запрос, набранный в чужой раскладке, находит то же, что в своей", () => {
  const hit = (q: string) => finds("Судья встреч", "poe2-judge-boss@server", q);
  expect([hit("судья"), hit("celmz"), hit("judge"), hit("огвпу"), hit("СУДЬЯ boss")]).toEqual([true, true, true, true, true]);
  expect([hit("кодер"), hit("rjlth"), hit("judge кодер")]).toEqual([false, false, false]);
});

test("вопрос зовёт человека, только пока машина на связи: без неё ответ не дойдёт", () => {
  const s = { callsign: C, state: "waiting", ask: { id: "q" } } as unknown as SessionRow;
  const lamp = (online: boolean, more: object = {}) => lampOf({ rev: 1, you: { addr: "", person: ME, admin: true }, machines: { box: { name: "box", online } as MachineRow }, sessions: {} } as Picture, { ...s, ...more });
  expect([lamp(true), calls(lamp(true))]).toEqual(["ask", true]);
  expect([lamp(false), calls(lamp(false))]).toEqual(["idle", false]);
  // сбой зовёт и без связи
  expect(calls(lamp(false, { ask: null, state: "failed" }))).toBe(true);
});
