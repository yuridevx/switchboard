// Откат: сперва показ, потом действие; харнес, который файлов не возвращает, разговор откатить не мешает. И что ждёт нового процесса.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { connect } from "./api.ts";
import { openFleet } from "./fleet.ts";
import { laterWords, TalkPage } from "./Talk.tsx";
import { C, MY, rec, testWire } from "./test-wire.ts";

let wire: ReturnType<typeof testWire>;
vi.mock("./mock/wire.ts", () => ({ mockWire: () => wire.transport }));
beforeEach(async () => {
  localStorage.clear();
  wire = testWire();
  wire.state.history = wire.state.machine = [rec(1, { kind: "in", id: "m1", from: MY, text: "почини" }), rec(2, { kind: "end", stop: "done", text: "готово" })];
  await connect();
  openFleet();
  wire.picture();
});
afterEach(cleanup);
const press = (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
const asked = () => wire.asked("session.rewind").map(({ upto, dry, files }) => ({ upto, dry, files }));
const open = async () => (await act(async () => void render(<TalkPage callsign={C} />)), press("Откатить сюда"));

test("нажатие только показывает, что уйдёт; откат — вторым нажатием, слово возвращается в поле", async () => {
  wire.state.on["session.rewind"] = (f) => ({ gone: 3, text: "почини", ...(f.files ? { files: ["a.ts", "b.ts"] } : {}) });
  await open();
  expect(screen.getByText("Уйдёт ходов: 3")).toBeTruthy();
  expect(asked().every((x) => x.dry)).toBe(true);
  await press("Откатить");
  expect(asked().filter((x) => !x.dry)).toEqual([{ upto: "m1", dry: undefined, files: undefined }]);
  expect(screen.getByLabelText<HTMLTextAreaElement>("Написать").value).toBe("почини");
  expect(screen.queryByText("Уйдёт ходов: 3")).toBeNull();
});

test("«И файлы» откатывает вместе с файлами; «Отмена» не откатывает ничего", async () => {
  wire.state.on["session.rewind"] = (f) => ({ gone: 1, ...(f.files ? { files: ["a.ts", "b.ts"] } : {}) });
  await open();
  await press("Отмена");
  expect(asked().filter((x) => !x.dry)).toEqual([]);
  await press("Откатить сюда");
  await press("И файлы: 2");
  expect(asked().filter((x) => !x.dry)).toEqual([{ upto: "m1", dry: undefined, files: true }]);
});

test("файлы не вернуть — причина словами, разговор откатить можно: и когда флот отвечает причиной, и когда отказывает", async () => {
  for (const no of [() => ({ gone: 1, nofiles: "снимков файлов нет" }), () => { throw { error: "not_supported", why: "снимков файлов нет" }; }]) {
    wire.state.on["session.rewind"] = (f) => (f.files ? no() : { gone: 1 });
    await open();
    expect(screen.getByText("снимков файлов нет")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /И файлы/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Откатить" })).toBeTruthy();
    cleanup();
  }
});

test("пока человек решает, сессия сделала ещё ход — число в показе новое", async () => {
  let gone = 1;
  wire.state.on["session.rewind"] = () => ({ gone });
  await open();
  gone = 2;
  await act(async () => wire.picture({ last: 5000 }));
  expect(screen.getByText("Уйдёт ходов: 2")).toBeTruthy();
});

test("что ждёт нового процесса — словами; перезапуск, который ждёт тишины, — своей фразой", async () => {
  expect(laterWords(["build", "sdk", "cwd"])).toBe("С новым процессом встанет: новая сборка, новая версия движка, папка");
  expect(laterWords(["style", "restart"])).toBe("С новым процессом встанет: стиль ответа · Перезапуск ждёт тишины");
  expect(laterWords(["restart"])).toBe("Перезапуск ждёт тишины");
  await act(async () => wire.picture({ later: ["build"], spec: { name: "site", cwd: "~", model: "claude-opus-5-5" } }));
  await act(async () => void render(<TalkPage callsign={C} />));
  await press("Opus 5.5");
  expect(screen.getByText("С новым процессом встанет: новая сборка")).toBeTruthy();
});

test("пока откат идёт, показ не спрашивают заново: сессия поднимается, и отказ «starting» — не беда", async () => {
  let done = (_: unknown) => {};
  wire.state.on["session.rewind"] = (f) => (f.dry ? { gone: 1, text: "почини" } : new Promise((r) => (done = r)));
  await open();
  await press("Откатить");
  const before = asked().length;
  await act(async () => wire.picture({ state: "starting", last: 9 }));
  expect(asked()).toHaveLength(before);
  await act(async () => done({ gone: 1, text: "почини" }));
  expect(screen.queryByText("Уйдёт ходов: 1")).toBeNull();
});
