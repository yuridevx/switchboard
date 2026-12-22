// Список проекта: вставшая работа видна у сессии, что её держит, а свободные не заслоняют занятых.
import type { SessionRow, WsRow } from "@sb/protocol";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { connect } from "./api.ts";
import type { Room } from "./fleet.ts";
import { Sessions } from "./Lists.tsx";
import { testWire } from "./test-wire.ts";
import { plain } from "./ui.tsx";

let wire: ReturnType<typeof testWire>;
vi.mock("./mock/wire.ts", () => ({ mockWire: () => wire.transport }));
beforeEach(async () => {
  localStorage.clear();
  wire = testWire();
  await connect();
});
afterEach(cleanup);

const seat = (name: string, lamp: Room["sessions"][number]["lamp"]) => ({ lamp, s: { callsign: `${name}@box`, state: lamp === "busy" ? "busy" : "idle", since: 1, spec: { name, cwd: "~", title: name } } as SessionRow });
const ticket = (title: string, holder: string, more: Partial<WsRow> = {}): WsRow => ({ id: title, board: "work", title, state: "taken", holder: `${holder}@box`, since: 1, moved: 1, ...more });
const show = async (id: string, sessions: Room["sessions"], tickets: WsRow[] = []) => {
  wire.state.on["board.get"] = () => ({ boards: [{ name: "work", title: "Дела", about: "", owner: "lead", closed: {}, tickets }] });
  render(<Sessions room={{ id, name: "Склад", workshop: true, sessions }} />);
  await act(async () => {});
};
const rows = () => [...document.querySelectorAll(".list > .row b")].map((x) => x.textContent);

test("стоит — тикет, который назвала стоящим служба, пока держатель не взялся; такая сессия идёт строкой раньше работающих, а просто держащая — под складкой", async () => {
  await show("a", [seat("busy", "busy"), seat("idle", "idle"), seat("waits", "idle"), seat("free", "idle")], [ticket("стоящее", "idle", { stands: 5 }), ticket("идущее", "busy", { stands: 5 }), ticket("ждущее", "waits", { waits: ["acme/shop#1"] })]);
  expect(rows()).toEqual(["idle", "busy"]);
  expect(screen.getByText("Держат тикет").closest("details")!.textContent).toContain("ждёт: запрос 1");
  expect([...document.querySelectorAll(".stuck")].map((x) => x.textContent)).toEqual(["стоит: стоящее"]);
});

test("тикет ждёт только срока — сессия среди ждущих: до какого часа и что будет сделано", async () => {
  await show("term", [seat("busy", "busy"), seat("waits", "idle")], [ticket("замер", "waits", { term: { at: new Date(2026, 11, 22, 14, 30).getTime(), or: "снять замер суток" } })]);
  expect(screen.getByText("Держат тикет").closest("details")!.textContent).toMatch(/ждёт: до .*22.*14:30: снять замер суток/);
});

test("ход кончен, а прогон сессии ещё идёт — её тикет не стоит", async () => {
  const runs = seat("runs", "idle");
  await show("bg", [seat("busy", "busy"), { ...runs, s: { ...runs.s, background: true } }, seat("idle", "idle")], [ticket("ждёт прогон", "runs", { stands: 5 }), ticket("стоящее", "idle", { stands: 5 })]);
  expect([...document.querySelectorAll(".stuck")].map((x) => x.textContent)).toEqual(["стоит: стоящее"]);
});

test("свободные свёрнуты, пока есть занятые, и раскрыты, когда смотреть больше не на что", async () => {
  await show("b", [seat("busy", "busy"), seat("free", "idle")]);
  expect(screen.getByText("Свободны").closest("details")!.open).toBe(false);
  cleanup();
  await show("c", [seat("free", "idle"), seat("off", "off")]);
  expect(screen.getByText("Свободны").closest("details")!.open).toBe(true);
});

test("открытая законченная сессия стоит на своём месте и прочитанной; открыли другую — ушла к свободным", async () => {
  const to = (hash: string) => act(async () => { location.hash = hash; dispatchEvent(new HashChangeEvent("hashchange")); });
  const open = (id: string) => to(`#/session/${id}@box`);
  const room = (one: Room["sessions"][number]["lamp"]) => ({ id: "d", name: "Склад", workshop: true, sessions: [seat("busy", "busy"), seat("two", "new"), seat("one", one)] });
  const { rerender } = render(<Sessions room={room("new")} />);
  await open("one");
  const before = rows();
  expect(before).toEqual(["two", "one", "busy"]);
  rerender(<Sessions room={room("idle")} />);
  expect(rows()).toEqual(before);
  // назад к списку — место прежнее
  await to("#/room/d");
  expect(rows()).toEqual(before);
  await open("two");
  expect(rows()).toEqual(["two", "busy"]);
  await to("");
});

test("отдыхающая — своей строкой после работающих, с часом и делом, а не под «Свободны»", async () => {
  const until = new Date(new Date().setHours(23, 59, 0, 0)).getTime(), one = seat("rest", "rest");
  await show("rest", [{ ...one, s: { ...one.s, result: "прошлый итог", rest: { until, text: "сверю числа" } } }, seat("busy", "busy"), seat("free", "idle")]);
  expect(rows()).toEqual(["busy", "rest"]);
  expect(document.querySelector(".sum")!.textContent).toContain("отдыхают 1");
  expect(screen.getByText("отдыхает до 23:59: сверю числа")).toBeTruthy();
});

// чьё: слово code-front 22 дек. — итоги «Сделано за сутки» одной строкой без разметки; первые два — живые итоги дев-флота
test("итог без разметки: жирное, код, список, ссылка, заголовок и таблица знаков не оставляют; дефис и числа целы", () => {
  expect(plain("ограничение журнала 7 днями помогло. **Что нужно от вас:** - **Сверить заказы** п")).toBe("ограничение журнала 7 днями помогло. Что нужно от вас: Сверить заказы п");
  expect(plain("Дубликаты в `protocol` и `host` убраны. | Точные повторы | Было | Стало | |---|---|")).toBe("Дубликаты в protocol и host убраны.");
  expect(plain("## Готово: 1. правка в [очереди](src/queue.ts). 2. тест *зелёный*, mcp__fleet__message цел")).toBe("Готово: правка в очереди. тест зелёный, mcp__fleet__message цел");
  expect(plain("**Релиз** на стенде, возвраты — 12 из 12. Осталось письмо")).toBe("Релиз на стенде, возвраты — 12 из 12. Осталось письмо");
  expect(plain("Было 40 - 3 = 37, а cat a | sort цел — «кто-то» тоже")).toBe("Было 40 - 3 = 37, а cat a | sort цел — «кто-то» тоже");
});
