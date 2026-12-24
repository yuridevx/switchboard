// Картина флота на странице: снимок и изменения машин складываются в одну.
import type { Frame } from "@sb/protocol";
import { describe, expect, it, vi } from "vitest";
import { createMock } from "../mock/fleet.ts";
import type { SessionRow } from "@sb/protocol";
import { byUrgency, GROUP, stateOf, waitsYou } from "../lib/state.tsx";
import { applyFrame, emptyPicture, isMine, type Picture } from "./fleet.ts";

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
    expect([GROUP[stateOf(daughter, me)], GROUP[stateOf({ ...daughter, ask: { ...daughter.ask!, to: me } }, me)]]).toEqual(["run", "wait"]);
  });
  // чьё: слово хозяйки доски 22 дек. — «работает» на доске, в фильтре и в порядке списка значит то же, что у значка
  it("ход кончен, а фон идёт — работает: фильтр и порядок; отдыхающая — среди свободных", () => {
    const row = (name: string, o: object = {}) => ({ callsign: `${name}@m`, state: "idle", by: "x", since: 1, last: 1, spec: { name, cwd: "~" }, ...o }) as unknown as SessionRow;
    const bg = row("bg", { background: true }), rest = row("rest", { rest: { until: 9, text: "x" } }), free = row("free", { last: 5 });
    expect([bg, rest, free].map((s) => GROUP[stateOf(s, "~me")])).toEqual(["run", "idle", "idle"]);
    expect([free, rest, bg].sort(byUrgency({ machines: {}, you: null })).map((s) => s.spec.name)).toEqual(["bg", "free", "rest"]);
  });
  it("моя сессия: открыл я или сессия, которую открыл я", async () => {
    const p = await snap();
    expect(isMine(p, p.sessions["wing@laptop"])).toBe(true);
    expect(isMine(p, p.sessions["landing@anya-pc"])).toBe(false);
  });
  // чьё: находка хранителя фич 23 дек. — после переноса открывшей её дочери пропадали из «Моих»
  it("открывшая переехала — открытая ею всё ещё моя: её находят по номеру, а не по прежнему адресу", async () => {
    const p = await snap(), mother = { ...p.sessions["wing@laptop"], callsign: "wing@server", serial: "s-wing", by: p.you!.addr };
    const kid = (o: object) => ({ ...p.sessions["landing@anya-pc"], callsign: "kid@laptop", by: "wing@laptop", ...o });
    const moved = { ...p, sessions: { "wing@server": mother, "wing@laptop": p.sessions["landing@anya-pc"] } };
    expect([isMine(moved, kid({ openerSerial: "s-wing" })), isMine(moved, kid({ openerSerial: "s-чужая" }))]).toEqual([true, false]);
  });
});
