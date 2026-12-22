// Блок «Стоит» на «Обзоре» мастерской: корни цепочек и вставшие тикеты.
// чьё: дизайн ожиданий (docs/designs/deadlock/contract.md, принят 22 дек.) и стык дизайнов того же дня: блок один, красное — только то, что стоит.
import type { SessionRow, WsRow } from "@sb/protocol";
import { cleanup, render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { standing, Stands } from "./WorkshopStands.tsx";

const H = 3_600_000, NOW = new Date(2026, 11, 22, 18, 0).getTime();
const row = (id: string, o: Partial<WsRow> = {}): WsRow => ({ id, board: "work", title: `Дело ${id}`, state: o.holder ? "taken" : "free", since: NOW - 30 * H, moved: NOW - 20 * H, ...o });
const session = (o: Partial<SessionRow>): SessionRow => ({ callsign: "a@m", state: "idle", by: "~me@x.y", since: 1, spec: { name: "a", cwd: "~" }, ...o });
const ids = (tickets: WsRow[], sessions: Record<string, SessionRow> = {}) => standing(tickets, sessions).map(({ t, since }) => `${t.id}${since === undefined ? "" : "!"}`);
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => (cleanup(), vi.useRealTimers()));

describe("что стоит", () => {
  it("в блоке — вставшие и корни, за которыми ждут; звено цепочки — нет; выше тот, за кем ждут больше, потом кто стоит дольше", () => {
    const tickets = [row("one", { stands: NOW - 3 * H }), row("link", { root: "head", behind: 1 }), row("calm"), row("old", { stands: NOW - 40 * H }), row("go", { behind: 1 }), row("head", { stands: NOW - H, behind: 4 })];
    expect(ids(tickets)).toEqual(["head!", "go", "old!", "one!"]);
  });
  it("держатель взялся за дело — тикет уже не стоит, хотя доска этого ещё не знает; ждёт ответа или лимита — стоит, как сказала служба", () => {
    const held = [row("t", { holder: "a@m", stands: NOW - 5 * H })], with_ = (o: Partial<SessionRow>) => ids(held, { "a@m": session(o) });
    expect([with_({ state: "idle" }), with_({ state: "stopped" }), ids(held)]).toEqual([["t!"], ["t!"], ["t!"]]);
    expect([with_({ state: "busy" }), with_({ background: true })]).toEqual([[], []]);
    expect(with_({ state: "waiting", ask: { id: "q", kind: "question", text: "?", at: 1, to: "~me@x.y" } })).toEqual(["t!"]);
    expect(with_({ state: "busy", wait: NOW + H })).toEqual(["t!"]);
    // за ним ждут — остаётся в блоке, но уже не красным
    expect(ids([row("t", { holder: "a@m", stands: NOW - 5 * H, behind: 2 })], { "a@m": session({ state: "busy" }) })).toEqual(["t"]);
  });
  it("строка: сколько стоит и с какого часа, сколько за ним, кто ведёт; не стоит — часа и красного нет", () => {
    const rows = standing([row("head", { stands: NOW - 26 * H, behind: 4 }), row("day", { stands: NOW - 2 * H }), row("go", { behind: 1 })], {});
    render(<MemoryRouter><Stands rows={rows} to={(id) => `/t/${id}`} says={(t) => <i>{t.holder ?? "никто не взял"}</i>} /></MemoryRouter>);
    const text = (id: string) => [...document.querySelectorAll(`[data-stands="${id}"] .wwall-h > *`)].map((x) => x.textContent);
    expect(text("head")).toEqual(["Дело head", "стоит с 21 дек. 16:00", "за ним 4"]);
    expect(text("day")).toEqual(["Дело day", "стоит с 16:00"]);
    expect(text("go")).toEqual(["Дело go", "за ним 1"]);
    expect(document.querySelectorAll(".why")).toHaveLength(2);
    expect(document.querySelector('[data-stands="head"]')!.getAttribute("href")).toBe("/t/head");
  });
  it("счёт у заголовка — только стоящие, держащие — рядом; стоящих нет — блок зовётся «Держат других»", () => {
    const head = (tickets: WsRow[]) => { cleanup(); render(<MemoryRouter><Stands rows={standing(tickets, {})} to={() => ""} says={() => null} /></MemoryRouter>); return [...document.querySelectorAll("header > *")].map((x) => x.textContent); };
    expect(head([row("a", { stands: NOW - H, behind: 2 }), row("b", { behind: 1 })])).toEqual(["Стоит", "1", "держат других 2"]);
    expect(head([row("a", { stands: NOW - H })])).toEqual(["Стоит", "1"]);
    expect(head([row("b", { behind: 1 })])).toEqual(["Держат других", "1"]);
  });
  it("ничего не стоит — блока нет", () => {
    render(<MemoryRouter><Stands rows={standing([row("calm")], {})} to={() => ""} says={() => null} /></MemoryRouter>);
    expect(document.querySelector("section")).toBeNull();
  });
});
