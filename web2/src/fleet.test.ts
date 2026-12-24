// Выборки из картины флота: поиск в чужой раскладке и зов человека.
import type { MachineRow, Picture, SessionRow } from "@sb/protocol";
import { expect, test } from "vitest";
import { byWord, calls, finds, lampOf } from "./fleet.ts";
import { C, ME } from "./test-wire.ts";

test("запрос, набранный в чужой раскладке, находит то же, что в своей", () => {
  const hit = (q: string) => finds("Судья встреч", "poe2-judge-boss@server", q);
  expect([hit("судья"), hit("celmz"), hit("judge"), hit("огвпу"), hit("СУДЬЯ boss")]).toEqual([true, true, true, true, true]);
  expect([hit("кодер"), hit("rjlth"), hit("judge кодер")]).toEqual([false, false, false]);
});

const picture = (online = true) => ({ you: { addr: "", person: ME, admin: true }, machines: { box: { name: "box", online } as MachineRow }, sessions: {} }) as Picture;
const row = (more: object) => ({ callsign: C, state: "idle", spec: { name: "site", cwd: "~" }, ...more }) as unknown as SessionRow;

test("вопрос зовёт того, кому задан, и только пока машина на связи: без неё ответ не дойдёт", () => {
  const lamp = (to: string | undefined, online = true) => lampOf(picture(online), row({ state: "waiting", ask: { id: "q", to } }));
  expect([lamp(ME), lamp("phone" + ME)]).toEqual(["ask", "ask"]);
  // задан родителю или другому человеку, без связи, адресат ещё не назван — сессия в ходе, но меня не зовёт
  expect([lamp("lead@box"), lamp("~other@example.com"), lamp(ME, false), lamp(undefined)].map((l) => [l, calls(l)])).toEqual([["busy", false], ["busy", false], ["off", false], ["busy", false]]);
  // сбой зовёт, пока до машины достать можно: без связи поднять сессию некому
  expect([true, false].map((online) => calls(lampOf(picture(online), row({ state: "failed" }))))).toEqual([true, false]);
});

test("ход идёт и пока сессия запускается; останавливается — уже не свободна", () => {
  expect((["starting", "busy", "waiting", "idle", "stopping", "stopped"] as const).map((state) => lampOf(picture(), row({ state })))).toEqual(["busy", "busy", "busy", "idle", "off", "off"]);
});

// чьё: приёмка code-front 23 дек. (w979) — прерванный ход показывал человека полным адресом с почтой
test("кто прервал ход: человек — именем, сессия — позывным, сама машина не названа", () => {
  expect(["~yuri@example.com", "phone~yuri@example.com", "lead@box", "@box"].map(byWord)).toEqual(["yuri", "yuri", "lead@box", ""]);
});
