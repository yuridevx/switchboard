// Файлы разговора: содержимое человека едет в хранилище по ссылке, а сессии уходят имя, хэш и размер; отправленное сессией стоит карточкой в ответе.
import type { FeedEvent } from "@sb/protocol";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { connect } from "./api.ts";
import { blobOf } from "./files.ts";
import { openFleet } from "./fleet.ts";
import { TalkPage } from "./Talk.tsx";
import { fold, type Item } from "./talk.ts";
import { C, rec, testWire } from "./test-wire.ts";

let wire: ReturnType<typeof testWire>, puts: Array<{ url: string; body: unknown }>, storage: (url: string) => Response | Promise<Response>;
vi.mock("./mock/wire.ts", () => ({ mockWire: () => wire.transport }));

beforeEach(async () => {
  localStorage.clear();
  (wire = testWire()), (puts = []), (storage = () => new Response("ok"));
  wire.state.on["files.put"] = (f) => ({ upload: Object.fromEntries(f.files.map((x: { hash: string }) => [x.hash, `store:${x.hash}`])) });
  wire.state.on["files.get"] = (f) => ({ url: `store:${f.hash}` });
  vi.stubGlobal("fetch", async (url: string, o: RequestInit) => (o.method === "PUT" && puts.push({ url, body: o.body }), storage(url)));
  await connect();
  openFleet();
  wire.picture();
});
afterEach(() => (cleanup(), vi.unstubAllGlobals()));

const HELLO = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"; // sha256("hello")
const hello = () => new File(["hello"], "image.png", { type: "image/png" });
const field = () => screen.getByLabelText("Написать");
const paste = (...files: File[]) => act(async () => void fireEvent.paste(field(), { clipboardData: { files } }));
const press = (name: string) => act(async () => void fireEvent.click(screen.getByText(name)));
/** Хэш считает среда вне очереди теста: ждём сам запрос. */
const asked = (n: number) => waitFor(() => expect(wire.asked("message").length).toBe(n));
const open = () => act(async () => void render(<TalkPage callsign={C} />));

test("снимок из буфера уходит без слов: байты — в хранилище по ссылке, сессии — имя, хэш и размер", async () => {
  await open();
  await paste(hello());
  await press("Отправить");
  await asked(1);
  expect(puts).toEqual([{ url: `store:${HELLO}`, body: expect.any(File) }]);
  expect(wire.asked("message")[0]).toMatchObject({ to: C, text: "", files: [{ name: "image.png", hash: HELLO, size: 5 }] });
});

test("содержимое, которое в хранилище уже есть, второй раз не едет", async () => {
  wire.state.on["files.put"] = () => ({ upload: {} });
  await open();
  await paste(hello());
  await press("Отправить");
  await asked(1);
  expect(puts).toEqual([]);
});

test("хранилище отказало — слово не ушло и стоит с причиной; «Ещё раз» отправляет его с теми же файлами", async () => {
  storage = () => new Response("", { status: 503 });
  await open();
  await paste(hello());
  await press("Отправить");
  await screen.findByText("Хранилище ответило 503");
  expect(wire.asked("message")).toEqual([]);
  storage = () => new Response("ok");
  await press("Ещё раз");
  await asked(1);
  expect(wire.asked("message")[0]).toMatchObject({ files: [{ name: "image.png", hash: HELLO }] });
});

test("слово, сказанное следом, не обгоняет то, чей файл ещё грузится", async () => {
  let loaded = (_: Response) => {};
  storage = () => new Promise((r) => (loaded = r));
  await open();
  await paste(hello());
  await press("Отправить");
  await waitFor(() => expect(puts.length).toBe(1));
  fireEvent.change(field(), { target: { value: "вот здесь криво" } });
  await press("Отправить");
  expect(wire.asked("message")).toEqual([]);
  loaded(new Response("ok"));
  await asked(2);
  expect(wire.asked("message").map((f) => [f.text, f.files?.length])).toEqual([["", 1], ["вот здесь криво", undefined]]);
});

test("остановленная сессия не запустилась — слово и файлы остаются в поле; запустилась — ушли, и поле чисто", async () => {
  wire.picture({ state: "stopped" });
  wire.state.on["session.start"] = () => { throw { error: "no_account" }; };
  await act(async () => void render(<TalkPage callsign={C} />));
  const box = () => screen.getByLabelText<HTMLTextAreaElement>("Написать и запустить"), clips = () => screen.queryAllByLabelText("Убрать image.png").length;
  fireEvent.change(box(), { target: { value: "вот здесь криво" } });
  await act(async () => void fireEvent.paste(box(), { clipboardData: { files: [hello()] } }));
  await press("Отправить");
  expect([box().value, clips(), wire.asked("message").length]).toEqual(["вот здесь криво", 1, 0]);

  // запуск идёт: второе нажатие не запускает и не отправляет второй раз
  let up = (_: unknown) => {};
  wire.state.on["session.start"] = () => new Promise((r) => (up = r));
  await press("Отправить");
  await act(async () => void fireEvent.submit(box().form!));
  await act(async () => up({}));
  await asked(1);
  expect([box().value, clips(), wire.asked("session.start").length]).toEqual(["", 0, 2]);
  expect(wire.asked("message")[0]).toMatchObject({ text: "вот здесь криво", files: [{ hash: HELLO }] });
});

test("содержимое берётся один раз; не взялось — следующий читатель спросит снова", async () => {
  const hash = "a".repeat(64);
  storage = () => new Response("", { status: 404 });
  await expect(blobOf(hash)).rejects.toThrow("404");
  storage = () => new Response("текст");
  expect(await (await blobOf(hash)).text()).toBe("текст");
  await blobOf(hash);
  expect(wire.asked("files.get").length).toBe(2);
});

const gave = (events: unknown[]) => fold(events as FeedEvent[], false).find((x): x is Extract<Item, { t: "turn" }> => x.t === "turn")!;
const call = (seq: number, id: string, tool: string, input: object, kind = "other") => rec(seq, { kind: "out", harness: "claude", parts: [{ t: "call", id, tool, kind, input }] });
const answer = (seq: number, id: string, text: string, more: object = {}) => rec(seq, { kind: "tool", id, text, ...more });

test("отправленные файл и сайт — в ответе; отказ карточки не даёт, сайт, выложенный дважды, — одна", () => {
  const file = { name: "план.png", hash: HELLO, size: 5 }, site = JSON.stringify({ url: "https://a.example", files: 1, size: 2, notes: [] });
  const t = gave([
    call(1, "a", "mcp__fleet__file_send", { path: "план.png", title: "План" }), answer(2, "a", JSON.stringify(file)),
    call(3, "b", "mcp__fleet__file_send", { path: "нет.png" }), answer(4, "b", "no_file: такого файла нет", { error: true }),
    call(5, "c", "mcp__fleet__site_publish", { dir: "out" }), answer(6, "c", site), call(7, "d", "mcp__fleet__site_publish", { dir: "out", title: "Сайт плана" }), answer(8, "d", site),
  ]);
  expect(t.sent).toEqual([{ title: "План", file }, { title: "Сайт плана", url: "https://a.example" }]);
});

test("картинки подряд идущих чтений собираются в одном шаге, текст целиком — там же", () => {
  const pic = (name: string) => ({ name, hash: HELLO, size: 5 });
  const t = gave([call(1, "a", "Read", { path: "one.png" }, "read"), answer(2, "a", "", { pics: [pic("one.png")] }), call(3, "b", "Read", { path: "two.log" }, "read"), answer(4, "b", "начало", { more: pic("two.log") })]);
  expect(t.steps.map((s) => s.files?.map((f) => f.name))).toEqual([["one.png", "two.log"]]);
});
