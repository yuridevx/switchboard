/// <reference types="node" />
// «Назад» в разговор: тот же вид и то же место ленты, даже когда оно старше первой прочитанной страницы истории.
// чьё: закреплённая секция «Открытая сессия — карточка, позывной — ссылка» (слово владельца 10 дек.); случаи — проход дев-флота 22 дек.
import { sessionHistory, sessionOpen, sessionWatch, type TalkRecord } from "@sb/protocol";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { Route, Routes, useNavigate, useParams } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { useFleet } from "../store/fleet.ts";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";
import { Conversation } from "./Conversation.tsx";
// куски страницы, которые лента грузит при первом показе, загружены заранее
import "./Markdown.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

const SRC = "docs@laptop", OTHER = "site@laptop", TURNS = 12;
/** Разговор из двенадцати ходов по три записи: слово, ответ, конец. Ответ ссылается на соседнюю сессию. */
const TALK: TalkRecord[] = Array.from({ length: TURNS }, (_, i) => [
  { kind: "in", id: `m${i}`, from: "pult~me@x.y", text: `вопрос ${i}` },
  { kind: "out", harness: "claude", model: "claude-opus-5-5", parts: [{ t: "text", text: `ответ ${i}: смотри ${OTHER}` }] },
  { kind: "end", stop: "done", ms: 1000 },
]).flat().map((r, i) => ({ ...r, talk: "t", session: SRC, seq: i + 1, at: 1000 + i })) as unknown as TalkRecord[];

let asked: number[], hold: ((go: () => void) => void) | null;
beforeEach(async () => {
  await fleetUp();
  [asked, hold] = [[], null];
  // страница истории — впятеро короче просьбы: место старше первой страницы есть и у короткого разговора, а рисовать впятеро меньше
  const real = apiModule.api.call.bind(apiModule.api);
  vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o: any) => {
    if (def === sessionWatch && input.to === SRC) return { seq: TALK.length };
    if (def === sessionOpen) return { callsign: OTHER };
    if (def !== sessionHistory || input.to !== SRC) return real(def, input, o);
    if (input.before !== undefined) { asked.push(input.before); if (hold) await new Promise<void>((go) => hold!(go)); }
    const all = TALK.filter((r) => input.before === undefined || r.seq < input.before), records = all.slice(-input.limit / 5);
    return { talk: "t", records, cut: records.length < all.length };
  }) as never);
  // раскладки у теста нет: окно ленты 300 с верхом на 100, строка ленты — 200
  const tall = (box: Element) => box.querySelector(".feed-in")!.children.length * 200;
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) { return this.matches(".feed") ? 300 : 0; });
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) { return this.matches(".feed") ? tall(this) : 0; });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const row = this.closest(".feed-in > *"), box = this.closest<HTMLElement>(".feed");
    const top = row && box ? 100 + [...row.parentElement!.children].indexOf(row) * 200 - box.scrollTop : box ? 100 : 0;
    return { top, bottom: top + 200 } as DOMRect;
  });
});
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

const Talk = () => <Conversation callsign={useParams().c!} />;
const Back = () => { const go = useNavigate(); return <><button onClick={() => void go(-1)}>Вернуться</button><button onClick={() => void go(1)}>Вперёд</button></>; };
const open = () => page(<><Back /><Routes><Route path="/work/:c" element={<Talk />} /></Routes></>, `/work/${SRC}`);
const feed = () => document.querySelector<HTMLElement>(`[data-conv="${SRC}"] .feed`)!;
/** Лента длинная: поиск по ролям и тексту всей страницы стоит дорого, строка находится по своему абзацу. */
const reply = (i: number) => [...feed().querySelectorAll("[data-row] p")].find((p) => p.textContent.startsWith(`ответ ${i}:`))?.closest<HTMLElement>("[data-row]");
const off = (el: HTMLElement) => el.getBoundingClientRect().top - 100;
const scrollTo = (top: number) => { feed().scrollTop = top; fireEvent.scroll(feed()); };
const focusButton = () => document.querySelector<HTMLElement>('button[aria-label="Фокус"]')!;
/** Поставить ответ i на 40 ниже верха окна и уйти по ссылке в нём. */
async function leaveAt(i: number) {
  await waitFor(() => expect(reply(i)).toBeTruthy());
  scrollTo(feed().scrollTop + off(reply(i)!) - 40);
  fireEvent.click(reply(i)!.querySelector(`a[href="#/work/${OTHER}"]`)!);
  await waitFor(() => expect(document.querySelector(`[data-conv="${OTHER}"]`)).toBeTruthy());
}
const goBack = async () => { fireEvent.click(screen.getByText("Вернуться")); await waitFor(() => expect(reply(TURNS - 1)).toBeTruthy()); };
/** Прокрутить к началу, пока лента не дочитает до ответа i. */
const readTo = (i: number) => waitFor(() => { if (!reply(i)) { scrollTo(0); throw new Error("ещё не дочитано"); } });

it("ушли из «Фокуса» с итогового ответа — «Назад» открывает «Фокус» на том же ответе", async () => {
  open();
  await waitFor(() => expect(reply(TURNS - 1)).toBeTruthy());
  fireEvent.click(focusButton());
  await leaveAt(9);
  await goBack();
  expect(focusButton().getAttribute("aria-pressed")).toBe("true");
  await waitFor(() => expect(off(reply(9)!)).toBe(40));
});

it("место старше первой страницы истории — лента дочитывает до него и встаёт на то же место", async () => {
  open();
  await waitFor(() => expect(reply(TURNS - 1)).toBeTruthy());
  await readTo(5);
  await leaveAt(5);
  asked = [];
  await goBack();
  await waitFor(() => expect(reply(5)).toBeTruthy());
  await waitFor(() => expect(off(reply(5)!)).toBe(40));
  // одним запросом: страница дочитывания — на весь предел истории
  expect(asked).toEqual([21]);
});

it("человек прокрутил ленту сам, пока она дочитывала, — место ему не навязывается", async () => {
  open();
  await waitFor(() => expect(reply(TURNS - 1)).toBeTruthy());
  await readTo(5);
  await leaveAt(5);
  let go!: () => void;
  hold = (g) => (go = g);
  asked = [];
  await goBack();
  await waitFor(() => expect(asked).toEqual([21]));
  scrollTo(feed().scrollHeight - 1000);
  const at = reply(TURNS - 3)!, was = off(at);
  hold = null;
  await act(async () => go());
  await waitFor(() => expect(reply(6)).toBeTruthy());
  expect(asked).toEqual([21]);
  expect(off(reply(TURNS - 3)!)).toBe(was);
});

it("ушли посреди дочитывания — оно кончается, и в другой раз лента открывается в конце", async () => {
  open();
  await waitFor(() => expect(reply(TURNS - 1)).toBeTruthy());
  await readTo(5);
  await leaveAt(5);
  let go!: () => void;
  hold = (g) => (go = g);
  asked = [];
  await goBack();
  await waitFor(() => expect(asked).toEqual([21]));
  fireEvent.click(screen.getByText("Вперёд"));
  await waitFor(() => expect(document.querySelector(`[data-conv="${SRC}"]`)).toBeNull());
  hold = null;
  await act(async () => go());
  await goBack();
  expect(feed().scrollTop).toBeGreaterThanOrEqual(feed().scrollHeight - 300);
  expect(asked).toEqual([21]);
});

/** «Форк отсюда» у ответа i; ответ просьбы — соседняя сессия: в неё страница и переходит. */
const forkAt = async (i: number) => {
  fireEvent.click([...reply(i)!.querySelectorAll("button")].find((b) => b.textContent === "Форк отсюда")!);
  await waitFor(() => expect(document.querySelector(`[data-conv="${OTHER}"]`)).toBeTruthy());
};

// чьё: закреплённая секция «Одно нажатие: всё как у исходной» — «Назад» возвращает на то же место ленты, заголовок — как у исходной
it("вид и имя сменили при открытом разговоре — форк от ответа берёт новое имя, а «Назад» открывает «Фокус» на том же ответе", async () => {
  open();
  await waitFor(() => expect(reply(TURNS - 1)).toBeTruthy());
  fireEvent.click(focusButton());
  await waitFor(() => expect(focusButton().getAttribute("aria-pressed")).toBe("true"));
  const row = useFleet.getState().sessions[SRC];
  act(() => useFleet.getState().apply({ type: "roster.delta", sessions: [{ callsign: SRC, row: { ...row, spec: { ...row.spec, title: "Новое имя" } } }] }));
  scrollTo(feed().scrollTop + off(reply(9)!) - 40);
  await forkAt(9);
  expect.soft(vi.mocked(apiModule.api.call).mock.calls.find((c) => (c[0] as unknown) === sessionOpen)![1]).toMatchObject({ spec: { title: "Новое имя" } });
  await goBack();
  expect.soft(focusButton().getAttribute("aria-pressed")).toBe("true");
  await waitFor(() => expect(off(reply(9)!)).toBe(40));
});
