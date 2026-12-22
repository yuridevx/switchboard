// Состояние и проект сессии — правилами договора: где она стоит на табло, видно ли её ход, что делает «Убрать».
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { connect } from "./api.ts";
import { openFleet, useRooms } from "./fleet.ts";
import { TalkPage } from "./Talk.tsx";
import { useTalk } from "./talk.ts";
import { C, MY, rec, testWire } from "./test-wire.ts";

let wire: ReturnType<typeof testWire>;
vi.mock("./mock/wire.ts", () => ({ mockWire: () => wire.transport }));
beforeEach(async () => {
  localStorage.clear();
  wire = testWire();
  wire.state.on["people.list"] = () => ({ people: [], projects: [{ id: "shop", name: "Магазин", members: [] }] });
  await connect();
  openFleet();
});
afterEach(cleanup);

test("проект — только записанный у самой сессии: дочь без проекта стоит в «Без проекта», где бы ни был родитель", async () => {
  const seat = (name: string, spec: object) => ({ callsign: `${name}@box`, state: "idle", by: MY, since: 1, spec: { name, cwd: "~", ...spec } });
  await act(async () => wire.picture({}, {}, [seat("lead", { project: "shop" }), seat("kid", { parent: "lead@box" })]));
  const { result } = renderHook(useRooms);
  await act(async () => {});
  expect(result.current.map((r) => [r.name, r.sessions.map((x) => x.s.spec.name)])).toEqual([["Магазин", ["lead"]], ["Без проекта", ["kid"]]]);
});

test("ход виден идущим и пока сессия ждёт ответа или запускается; у свободной — нет", async () => {
  wire.state.history = wire.state.machine = [rec(1, { kind: "in", id: "m1", from: MY, text: "почини" }), rec(2, { kind: "out", harness: "claude", parts: [{ t: "call", id: "a", tool: "Bash", kind: "command", input: { command: "npm test" } }] })];
  const live: unknown[] = [];
  for (const state of ["busy", "waiting", "starting", "idle"] as const) {
    wire.picture({ state });
    const { result } = renderHook(() => useTalk(C));
    await act(async () => {});
    live.push([state, !!(result.current.items.at(-1) as { live?: boolean }).live]);
    cleanup();
  }
  expect(live).toEqual([["busy", true], ["waiting", true], ["starting", true], ["idle", false]]);
});

test("«Убрать» не рвёт ход: просит убрать после него", async () => {
  wire.picture({ state: "busy", spec: { name: "site", cwd: "~", model: "claude-opus-5-5" } });
  await act(async () => void render(<TalkPage callsign={C} />));
  const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
  await press("Opus 5.5");
  await press("Убрать");
  expect(wire.asked("session.remove")).toEqual([]);
  await press("Точно убрать");
  expect(wire.asked("session.remove").map(({ to, after_turn }) => ({ to, after_turn }))).toEqual([{ to: C, after_turn: true }]);
});
