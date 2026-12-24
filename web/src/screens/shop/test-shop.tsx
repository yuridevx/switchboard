// Обвязка тестов «Мастерской»: экран на моке флота, ответы служб с правкой, живые сессии «Арены».
import type { SessionRow } from "@sb/protocol";
import { act as flush, screen, waitFor } from "@testing-library/react";
import { Profiler } from "react";
import { Route, Routes, useLocation, useNavigate } from "react-router";
import { afterEach, beforeEach, expect, vi } from "vitest";
import * as apiModule from "../../api.ts";
import { reads } from "../../reads.ts";
import { FailedBar } from "../../shell/FailedBar.tsx";
import { fleetDown, fleetUp, page } from "../../test-fleet.tsx";
import { Workshop } from "./Shop.tsx";

/** Часы, флот и чистые чтения каждому тесту файла. */
export function shopTests() {
  beforeEach(async () => {
    // полдень: «минут назад» мока ложатся в один день в любой час запуска
    vi.setSystemTime(new Date(2026, 11, 10, 12, 0, 0));
    await fleetUp();
    reads.clear();
  });
  afterEach(() => (fleetDown(), vi.restoreAllMocks()));
}

const At = () => { const back = useNavigate(); const { pathname, search } = useLocation(); return <><output data-testid="at" data-search={search}>{pathname}</output><button type="button" onClick={() => void back(-1)}>назад</button></>; };
export const path = () => screen.getByTestId("at").textContent;
export const open = (at: string, shown = () => {}) => page(<><FailedBar /><At /><Routes><Route path="/workshop/:project?/:tab?" element={<Profiler id="shop" onRender={shown}><Workshop /></Profiler>} /><Route path="*" element={null} /></Routes></>, at);
export const all = <T extends Element = HTMLElement>(css: string) => [...document.querySelectorAll<T & HTMLElement>(css)], text = (css: string) => all(css).map((x) => x.textContent);
export const seen = (css: string) => waitFor(() => { const el = document.querySelector<HTMLElement>(css); expect(el).toBeTruthy(); return el!; });
/** Ответы служб с правкой: change меняет ответ чтения или бросает отказ. */
export const served = (change: (def: string, r: any) => any) => {
  const call = apiModule.api.call.bind(apiModule.api);
  vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o?: any) => change(def.name, await call(def, input, o))) as never);
};
/** Сессии «Арены»: на моке их строк нет — ставим живые, какими их прислала бы машина. */
let n = 0;
export const seat = (name: string, more: Partial<SessionRow> & { human?: string } = {}) => flush(() => {
  const m = apiModule.mock!, { human, ...row } = more, base = m.state.sessions["docs@laptop"];
  m.setRow(`${name}@server`, { ...structuredClone(base), callsign: `${name}@server`, serial: `s-22222222-2222-4222-8222-${String(++n).padStart(12, "0")}`, state: "idle", title: undefined, ask: undefined, unread: undefined, now: undefined, background: undefined, last: Date.now() - 5 * 3_600_000, spec: { name, cwd: "~", key: "claude", model: "claude-opus-5-5", project: "arena", ...(human ? { human } : {}) }, ...row });
});
