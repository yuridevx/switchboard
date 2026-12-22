// Картина флота на странице: снимок и изменения машин складываются в одну.
import type { Frame } from "@sb/protocol";
import { describe, expect, it, vi } from "vitest";
import { createMock } from "../mock/fleet.ts";
import { applyFrame, emptyPicture, groupOf, isMine, waitsYou, type Picture } from "./fleet.ts";

const T = 1_800_000_000_000;
const quiet = () => createMock({ now: () => T, live: false, latency: 0 });

describe("картина флота", () => {
  const snap = async (): Promise<Picture> => {
    const m = quiet();
    let got: Frame | null = null;
    m.transport.open("page", { onFrame: (f) => (got ??= f) });
    // первый кадр мока — по часам теста
    await vi.runAllTimersAsync();
    return applyFrame(emptyPicture, got!).picture;
  };
  it("снимок заменяет картину; изменение правит строку; null убирает сессию", async () => {
    const p = await snap();
    expect(Object.keys(p.machines)).toEqual(["laptop", "server", "anya-pc", "hub", "mac", "base2"]);
    const next = applyFrame(p, { type: "roster.delta", sessions: [{ callsign: "site@laptop", row: { ...p.sessions["site@laptop"], state: "idle" } }, { callsign: "docs@laptop", row: null }] }).picture;
    expect(next.sessions["site@laptop"]).toMatchObject({ state: "idle", title: "Шапка сайта на узких экранах" });
    expect(next.sessions["docs@laptop"]).toBeUndefined();
  });
  it("лампа «ждут вас»: горит, пока есть вопрос или непрочитанное; без них гаснет", async () => {
    const p = await snap();
    expect(waitsYou(p)).toBe(true);
    const calm = Object.fromEntries(Object.entries(p.sessions).map(([k, s]) => [k, { ...s, ask: null, unread: [] }]));
    expect(waitsYou({ ...p, sessions: calm })).toBe(false);
    // вопрос дочери родителю: ждут не этого человека — лампа не горит, сессия стоит в «Работают»
    const daughter = { ...p.sessions["docs@laptop"], state: "waiting", unread: [], ask: { id: "q", kind: "question", text: "?", at: 1, to: "lead@laptop" } } as never as (typeof p.sessions)[string];
    const me = p.you!.person;
    expect(waitsYou({ ...p, sessions: { ...calm, [daughter.callsign]: daughter } })).toBe(false);
    expect([groupOf(daughter, me), groupOf({ ...daughter, ask: { ...daughter.ask!, to: me } }, me)]).toEqual(["run", "wait"]);
  });
  it("моя сессия: открыл я или сессия, которую открыл я", async () => {
    const p = await snap();
    expect(isMine(p, p.sessions["wing@laptop"])).toBe(true);
    expect(isMine(p, p.sessions["landing@anya-pc"])).toBe(false);
  });
});
