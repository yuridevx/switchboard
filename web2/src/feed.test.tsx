// Лента разговора: история флота, за ней подписка у машины; своё сообщение — одной строкой. Провод — тестовый: история и машина в нём
// разные места, как на флоте, и ответ приходит тогда, когда его отпустил тест.
import type { TalkRecord } from "@sb/protocol";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { connect } from "./api.ts";
import { openFleet } from "./fleet.ts";
import { TalkPage } from "./Talk.tsx";
import { useTalk } from "./talk.ts";
import { C, MY, rec, testWire } from "./test-wire.ts";

let wire: ReturnType<typeof testWire>;
vi.mock("./mock/wire.ts", () => ({ mockWire: () => wire.transport }));

beforeEach(async () => {
  localStorage.clear();
  wire = testWire();
  await connect();
  openFleet();
  wire.picture();
});
afterEach(cleanup);

const word = (seq: number, id = `m${seq}`, text = `слово ${seq}`): TalkRecord => rec(seq, { kind: "in", id, from: MY, text });
const words = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => word(from + i));
/** Дать дойти всем ответам, которые уже отпущены. */
const settle = () => act(async () => {});
async function talk() {
  const { result } = renderHook(() => useTalk(C));
  await settle();
  return { get now() { return result.current; }, texts: () => result.current.items.map((x) => ("text" in x ? x.text : "")) };
}
const range = (from: number, to: number) => words(from, to).map((r) => (r as { text: string }).text);

test("история и то, что машина знает сверх неё, — одной лентой", async () => {
  wire.state.history = words(1, 3), wire.state.machine = words(1, 5);
  const t = await talk();
  expect(t.texts()).toEqual(range(1, 5));
  expect(t.now.loading).toBe(false);
});

test("кадр по порядку дописывается без чтения заново, повтор записи — не вторая строка", async () => {
  wire.state.history = wire.state.machine = words(1, 2);
  const t = await talk();
  await act(async () => wire.feed(word(3), word(4)));
  await act(async () => wire.feed(word(4), word(5)));
  expect(t.texts()).toEqual(range(1, 5));
  expect(wire.asked("session.history").length).toBe(1);
});

test("дыра в местах — разговор прочитан заново, без пропуска и без повторов", async () => {
  wire.state.history = words(1, 2), wire.state.machine = words(1, 2);
  const t = await talk();
  // кадр с третьей записью потерян; пока лента читает заново, приходит ещё один
  wire.state.machine.push(word(3));
  wire.state.history = words(1, 3);
  await act(async () => (wire.feed(word(4)), wire.feed(word(5))));
  expect(t.texts()).toEqual(range(1, 5));
  expect(wire.asked("session.history").length).toBe(2);
});

test("записей нет ни в истории, ни у машины — одно чтение заново, затем слова о пропуске", async () => {
  wire.state.history = words(1, 2), wire.state.machine = words(8, 9), wire.state.gap = true;
  const t = await talk();
  expect(wire.asked("session.history").length).toBe(2);
  expect(t.now.error).toBe("История отстала от машины: записей с 3 по 9 здесь нет");
  expect(t.texts()).toEqual(range(1, 2));
});

test("«Раньше», нажатое дважды, дочитывает отрезок один раз", async () => {
  wire.state.history = wire.state.machine = words(1, 100);
  const t = await talk();
  expect([t.texts().length, t.now.more]).toEqual([80, true]);
  await act(async () => (t.now.older(), t.now.older()));
  expect(t.texts()).toEqual(range(1, 100));
  expect(t.now.more).toBe(false);
});

const copy = (from: string, upto: number) => rec(1, { kind: "mark", what: "open", harness: "claude", way: "own", from, upto });
test("копия показывает прошлое источника до места копии, и источника источника — тоже; откатить оттуда нельзя", async () => {
  wire.state.talks = { a: words(1, 90), b: [copy("a", 85), ...words(2, 5)] };
  // отметку копии принёс кадр: история о свежей копии ещё не знает
  const t = await talk();
  await act(async () => wire.feed(copy("b", 3)));
  expect(t.texts()).toEqual(range(2, 3));
  await act(async () => wire.feed(word(2, "own", "своё")));
  await act(async () => t.now.older());
  expect(t.texts()).toEqual([...range(6, 85), ...range(2, 3), "своё"]);
  await act(async () => t.now.older());
  expect(t.texts()).toEqual([...range(1, 85), ...range(2, 3), "своё"]);
  expect(t.now.more).toBe(false);
  expect(t.now.items.map((x) => !!x.past)).toEqual([...Array(87).fill(true), false]);
  expect(new Set(t.now.items.map((x) => x.key)).size).toBe(88);
});

test("своё сообщение — одна строка, что бы ни пришло раньше: ответ флота или слово машины", async () => {
  for (const first of ["ответ", "машина"]) {
    wire.state.history = wire.state.machine = words(1, 1);
    let reply = (_: unknown) => {};
    wire.state.on.message = () => new Promise((r) => (reply = r));
    const t = await talk();
    await act(async () => void t.now.send("почини"));
    expect(t.now.items.at(-1), first).toMatchObject({ text: "почини", wait: "sending" });
    const told = () => wire.feed({ t: "queue", id: "own", status: "queued", from: MY, text: "почини" });
    await act(async () => (first === "ответ" ? reply({ uuid: "own" }) : told()));
    await act(async () => (first === "ответ" ? told() : reply({ uuid: "own" })));
    expect(t.texts(), first).toEqual(["слово 1", "почини"]);
    expect(t.now.items.at(-1), first).toMatchObject({ wait: "queued" });
    await act(async () => wire.feed(word(2, "own", "почини")));
    expect(t.texts(), first).toEqual(["слово 1", "почини"]);
    cleanup();
  }
});

test("ответ потерялся, а сессия сообщение взяла: повтор идёт с тем же номером, строка о неушедшем уходит сама", async () => {
  wire.state.on.message = () => { throw { error: "offline" }; };
  const t = await talk();
  await act(async () => void t.now.send("почини"));
  await act(async () => t.now.again(t.now.items.at(-1)!.key));
  const [first, second] = wire.asked("message").map((x) => x.uuid);
  expect([typeof first, second]).toEqual(["string", first]);
  await act(async () => wire.feed(word(1, first as string, "почини")));
  expect(t.texts()).toEqual(["почини"]);
});

test("отказ отправки остаётся строкой с причиной; «Ещё раз» отправляет то же слово, и строка одна", async () => {
  wire.state.on.message = () => { throw { error: "stopped" }; };
  render(<TalkPage callsign={C} />);
  await settle();
  fireEvent.change(screen.getByLabelText("Написать"), { target: { value: "почини" } });
  await act(async () => void fireEvent.click(screen.getByText("Отправить")));
  expect(screen.getByText("Сессия остановлена")).toBeTruthy();
  expect(screen.getAllByText("почини").length).toBe(1);

  wire.state.on.message = () => ({ uuid: "own" });
  await act(async () => void fireEvent.click(screen.getByText("Ещё раз")));
  await act(async () => wire.feed(word(1, "own", "почини")));
  expect(wire.asked("message").map((f) => f.text)).toEqual(["почини", "почини"]);
  expect(screen.getAllByText("почини").length).toBe(1);
  expect(screen.queryByText("Сессия остановлена")).toBeNull();
  expect(screen.queryByText("Ещё раз")).toBeNull();
});

test("у сессии на машине без связи копировать и откатывать нечем: кнопок нет, разговор и «Копировать» на месте", async () => {
  wire.state.history = wire.state.machine = [word(1), rec(2, { kind: "out", harness: "claude", parts: [{ t: "text", text: "готово" }] }), rec(3, { kind: "end", stop: "done", ms: 5 })];
  const buttons = async (online: boolean) => {
    wire.picture({ spec: { name: "site", cwd: "~", title: "Сайт", model: "claude-opus-5-6" } }, { online });
    render(<TalkPage callsign={C} />);
    await settle();
    fireEvent.click(screen.getByText("Opus 5.6"));
    expect(screen.getByText("готово")).toBeTruthy();
    const n = ["Откатить сюда", "Форк отсюда", "Форк", "Копировать"].map((name) => screen.queryAllByRole("button", { name }).length);
    cleanup();
    return n;
  };
  expect(await buttons(true)).toEqual([1, 2, 1, 1]);
  expect(await buttons(false)).toEqual([0, 0, 0, 1]);
});
