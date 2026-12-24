// Сессия на машине, до которой не достать: кнопки, чью просьбу служба всё равно отклонит, не активны и называют причину. Решает одно место — useAble.
// чьё: «сессия на спящем компьютере: восемь кнопок под полем нажимаются и всегда отказывают», 23 дек. 2026
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { useUi } from "../common.tsx";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";
import { Conversation } from "./Conversation.tsx";

vi.hoisted(() => { (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still&hired"); });

const ASLEEP = "train@night", OFF = "backup@base2", NEAR = "arch@laptop";
const WHY: Record<string, string> = { [ASLEEP]: "компьютер спит: его разбудит сообщение", [OFF]: "машина не на связи" };
const open = async (c: string) => {
  page(<Conversation callsign={c} />, "/work/" + c);
  await screen.findByRole("group", { name: "Действия" });
  await act(async () => void (await vi.advanceTimersByTimeAsync(1_500)));
};
const group = (name: string) => within(screen.getAllByRole("group", { name })[0]).getAllByRole<HTMLButtonElement>("button");
const said = (x: HTMLElement) => [x.getAttribute("aria-label") ?? x.textContent, (x as HTMLButtonElement).disabled || x.hasAttribute("data-disabled"), x.title];
const menu = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Ещё" }));
  return Object.fromEntries((await screen.findAllByRole("menuitem")).map((x) => [x.textContent, x]));
};

beforeEach(async () => { await fleetUp(); useUi.setState({ inspector: true }); });
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

describe.each([ASLEEP, OFF])("до машины не достать — %s", (c) => {
  it("значения документа, сжатие и имя — не активны, причина в подсказке", async () => {
    await open(c);
    // без связи поля ввода нет — нет и ряда значений под ним
    const values = c === OFF ? [] : group("Документ сессии").map(said);
    expect(screen.queryAllByRole("group", { name: "Документ сессии" })).toHaveLength(c === OFF ? 0 : 1);
    if (c === ASLEEP) expect(values.map(([word]) => String(word).split(" ")[0])).toEqual(expect.arrayContaining(["Режим", "Модель", "Непрерывно", "Контекст"]));
    expect(values.filter(([, off, why]) => !off || why !== WHY[c])).toEqual([]);
    expect(said(document.querySelector<HTMLElement>(".namebtn")!).slice(1)).toEqual([true, WHY[c]]);
  });
  it("остановить, перезапустить и очистить — не активны; фокус, инспектор и «ещё» — свои у страницы и работают", async () => {
    await open(c);
    const all = Object.fromEntries(group("Действия").map((x) => [x.getAttribute("aria-label"), said(x).slice(1)]));
    for (const name of ["Перезапустить сессию", "Очистить"]) expect([name, ...all[name]]).toEqual([name, true, WHY[c]]);
    expect(all["Остановить сессию"] ?? all["Запустить сессию"]).toEqual([true, WHY[c]]);
    for (const name of ["Фокус", "Инспектор", "Ещё"]) expect([name, all[name][0]]).toEqual([name, false]);
  });
  it("«Ещё»: место — не активно, выгрузка работает; убрать можно со спящего — его последнюю сессию снимает служба, а без связи нельзя", async () => {
    await open(c);
    const items = await menu();
    expect(said(items["Место в списке…"]).slice(1)).toEqual([true, WHY[c]]);
    expect([said(items["Выгрузить разговор в Markdown"])[1], said(items["Убрать сессию"])[1]]).toEqual([false, c === OFF]);
  });
  it("«Контекст» говорит, почему пуст, и машину не спрашивает; точку не сохранить", async () => {
    await open(c);
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.click(screen.getByRole("tab", { name: "Контекст" }));
    await waitFor(() => expect(document.querySelector(".insp")!.textContent).toContain(c === OFF ? "Нет связи с машиной: контекст виден у работающей" : "Компьютер спит: контекст виден у работающей"));
    await act(async () => void (await vi.advanceTimersByTimeAsync(1_500)));
    expect(spy.mock.calls.filter(([, i]) => (i as { to?: string })?.to === c)).toEqual([]);
    fireEvent.click(screen.getByRole("tab", { name: "Точки" }));
    expect(said(await screen.findByRole("button", { name: "Сохранить точку" })).slice(1)).toEqual([true, WHY[c]]);
  });
});

it("спящему написать можно — сообщение его и будит", async () => {
  await open(ASLEEP);
  expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Сообщение сессии" }).disabled).toBe(false);
});
it("машина на связи — ни одна кнопка этой причиной не закрыта", async () => {
  await open(NEAR);
  const why = Object.values(WHY);
  expect([...group("Документ сессии"), ...group("Действия"), ...Object.values(await menu())].map(said).filter(([, , x]) => why.includes(String(x)))).toEqual([]);
});
