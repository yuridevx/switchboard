// «Раньше» у журналов: журнал флота, журнал машины и журнал сессии дочитываются одинаково — страницами назад до начала.
// чьё: код — у каждого из трёх экранов чтение было своим, и «Раньше» не проверял ни один тест.
import { ledgerRead, machineJournal } from "@sb/protocol";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import type { Mock } from "../mock/fleet.ts";
import { reads } from "../reads.ts";
import { Inspector } from "../session/Inspector.tsx";
import { failedReads } from "../shell/FailedBar.tsx";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";
import { Observe } from "./Observe.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

/** По сколько записей журнал отдаёт страницу: у мока он весь входит в одну страницу экрана. */
let portion: number;
let mock: Mock, asked: Array<{ before?: number }>, refuse: boolean, ask: typeof apiModule.api.call;
beforeEach(async () => {
  mock = await fleetUp();
  [asked, refuse, portion] = [[], false, 3];
  const real = apiModule.api.call.bind(apiModule.api);
  ask = ((def: never, input: never) => waitFor(() => real(def, input)));
  vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o: any) => {
    if (def !== ledgerRead && def !== machineJournal) return real(def, input, o);
    asked.push(input);
    if (refuse) throw new Error("журнал не ответил");
    return real(def, { ...input, limit: portion }, o);
  }) as never);
});
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

const observe = (at: string) => page(<Routes><Route path="/observe/:tab?" element={<Observe />} /></Routes>, at);
const lines = () => [...document.querySelectorAll("p.mono")].filter((p) => /^\d\d:\d\d /.test(p.textContent)).length;
const JOURNALS = [
  { name: "журнал флота", open: () => observe("/observe/ledger"), shown: () => screen.queryAllByRole("row").length, all: async () => (await ask(ledgerRead, { limit: 200 })).events.map((e) => e.at) },
  { name: "журнал машины", open: () => observe("/observe/machine?m=server"), shown: lines, all: async () => (await ask(machineJournal, { to: "@server", limit: 200 })).lines.map((l) => l.t) },
  { name: "журнал сессии", open: () => page(<Inspector s={mock.state.sessions["site@laptop"]} tab="log" />), shown: lines, all: async () => (await ask(machineJournal, { to: "@laptop", session: "site@laptop", limit: 200 })).lines.map((l) => l.t) },
];
const earlier = () => screen.queryByRole("button", { name: "Раньше" });

describe.each(JOURNALS)("«Раньше»: $name", ({ open, shown, all }) => {
  it("дочитывает страницу перед прочитанным, пока не дойдёт до начала: без пропусков и повторов", async () => {
    const at = await all();
    portion = Math.ceil(at.length / 3);
    expect(portion).toBeGreaterThan(1);
    open();
    for (let n = portion; n < at.length; n += portion) {
      await waitFor(() => expect(shown()).toBe(n));
      await waitFor(() => expect(asked.at(-1)!.before).toBe(n === portion ? undefined : at[n - portion - 1]));
      fireEvent.click(earlier()!);
    }
    await waitFor(() => expect(shown()).toBe(at.length));
    expect(earlier()).toBeNull();
  });

  it("страница не пришла: прочитанное на месте, причина названа, второе нажатие её дочитывает", async () => {
    open();
    await waitFor(() => expect(shown()).toBe(portion));
    refuse = true;
    fireEvent.click(earlier()!);
    await waitFor(() => expect(failedReads(reads, []).join()).toContain("журнал не ответил"));
    expect(shown()).toBe(portion);
    refuse = false;
    fireEvent.click(earlier()!);
    await waitFor(() => expect(shown()).toBe(portion * 2));
    expect(failedReads(reads, [])).toEqual([]);
  });
});

it("журнал флота: новое событие встаёт само, дочитанное назад остаётся", async () => {
  JOURNALS[0].open();
  await waitFor(() => expect(screen.queryAllByRole("row")).toHaveLength(portion));
  fireEvent.click(earlier()!);
  await waitFor(() => expect(screen.queryAllByRole("row")).toHaveLength(portion * 2));
  const last = screen.getAllByRole("row").at(-1)!.textContent;
  await act(async () => void apiModule.api.transport.call({ type: "part.restart", id: "d", to: ".keeper@server", part: "host" }));
  await act(async () => void (await vi.advanceTimersByTimeAsync(16_000)));
  await waitFor(() => expect(screen.getAllByRole("row")[0].textContent).toContain("Host на server перезапущен"));
  expect(screen.getAllByRole("row").some((r) => r.textContent === last)).toBe(true);
});
