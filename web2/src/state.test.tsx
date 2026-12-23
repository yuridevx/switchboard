// Состояние и проект сессии — правилами договора: где она стоит на табло, видно ли её ход, что делает «Убрать».
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { keysModels, peopleList } from "@sb/protocol";
import { again, connect } from "./api.ts";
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

// чьё: слово code-front 22 дек. — сессия в отдыхе и ждущая смены модели не выглядят сломанными
test("отдых, фон и сброс лимита — не «свободна»: лампа и слова говорят, чего сессия ждёт", async () => {
  const until = new Date(new Date().setHours(23, 59, 0, 0)).getTime(), seen: unknown[] = [];
  for (const row of [{ state: "idle", rest: { until, text: "сверю числа" } }, { state: "idle", background: true }, { state: "busy", wait: until }, { state: "idle" }] as const) {
    wire.picture(row);
    const { container } = render(<TalkPage callsign={C} />);
    await act(async () => {});
    seen.push([container.querySelector(".head .lamp")!.getAttribute("aria-label"), container.querySelector("[data-pause]")?.textContent]);
    cleanup();
  }
  expect(seen).toEqual([["отдыхает", "отдыхает до 23:59: сверю числа"], ["работает", undefined], ["работает", "ждёт сброса лимита до 23:59"], ["свободна", undefined]]);
});

test("смена модели ждёт: в шапке — откуда и куда, выбрана новая; выбор прежней её снимает", async () => {
  wire.state.on["keys.models"] = (f) => ({ models: f.name === "claude" ? [{ id: "claude-opus-5-5" }] : f.name === "chatgpt" ? [{ id: "gpt-6-luna" }] : [] });
  wire.picture({ state: "busy", spec: { name: "site", cwd: "~", key: "claude", model: "claude-opus-5-5" }, next: { key: "chatgpt", model: "gpt-6-luna" } });
  await act(async () => void render(<TalkPage callsign={C} />));
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Opus 5.5 → Luna 6" })));
  // список моделей у страницы один на все тесты файла: прежний ответ был пуст
  await act(async () => again(keysModels));
  expect(screen.getByText("Модель сменится после хода")).toBeTruthy();
  const model = screen.getByLabelText<HTMLSelectElement>("Модель");
  expect(model.value).toBe("chatgpt gpt-6-luna");
  await act(async () => void fireEvent.change(model, { target: { value: "claude claude-opus-5-5" } }));
  expect(wire.asked("session.update").map((f) => f.patch)).toEqual([expect.objectContaining({ key: "claude", model: "claude-opus-5-5" })]);
});

// чьё: дизайн «Корневая сессия проекта и перезапуск в другой папке», договор: ждёт одна папка — key и model в next нынешние
test("ждёт одна папка: смены модели нет — в шапке нынешняя модель, усилие на месте, «Модель сменится» не сказано", async () => {
  wire.state.on["keys.models"] = (f) => ({ models: f.name === "claude" ? [{ id: "claude-opus-5-5", efforts: ["high", "max"] }] : [] });
  wire.picture({ state: "busy", spec: { name: "site", cwd: "~/a", key: "claude", model: "claude-opus-5-5", effort: "high" }, next: { key: "claude", model: "claude-opus-5-5", cwd: "~/b" } });
  await act(async () => void render(<TalkPage callsign={C} />));
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Opus 5.5 · high" })));
  await act(async () => again(keysModels));
  expect(screen.getByLabelText<HTMLSelectElement>("Усилие").value).toBe("high");
  expect(screen.queryByText(/Модель сменится/)).toBeNull();
});

test("определение без досок — не мастерская: проект показывает сделанное, а не пустые стопки", async () => {
  wire.state.on["people.list"] = () => ({ people: [], projects: ["bare", "full"].map((id) => ({ id, name: id, members: [], repo: "acme/" + id })) });
  wire.state.on["workshop.get"] = (f) => ({ def: { boards: f.project === "full" ? { code: { title: "Код" } } : {} } });
  await act(async () => again(peopleList));
  await act(async () => wire.picture({}, {}, ["bare", "full"].map((project) => ({ callsign: `${project}@box`, state: "idle", by: MY, since: 1, spec: { name: project, cwd: "~", project } }))));
  const { result } = renderHook(useRooms);
  await act(async () => {});
  await act(async () => again(peopleList));
  expect(result.current.map((r) => [r.id, r.workshop])).toEqual([["bare", false], ["full", true]]);
});
