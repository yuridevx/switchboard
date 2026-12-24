// Строка о проекте под его именем на «Работе». чьё: дизайн 24 дек. — владелец живёт в этом списке, а как идёт проект, видно только на его странице; условия — приёмка code-front.
import { act, fireEvent, waitFor } from "@testing-library/react";
import { Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";
import * as apiModule from "../../api.ts";
import { setLocal } from "../../lib/local.ts";
import { page } from "../../test-fleet.tsx";
import { Work } from "../Work.tsx";
import { Workshop } from "./Shop.tsx";
import { path, seat, seen, served, shopTests, text } from "./test-shop.tsx";
import { useLocation } from "react-router";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});
vi.mock("../../session/Conversation.tsx", () => ({ Conversation: () => null }));
shopTests();

const HOUR = 3_600_000, At = () => <output data-testid="at">{useLocation().pathname}</output>;
const HEAD = '[data-drop-group="arena"] > .grp', LINE = `${HEAD} .proj-says`, said = () => text(`${LINE} > span`);
/** «Арена» на «Работе»: её корневая — lead, работает она или нет — more. */
const work = (more: Parameters<typeof seat>[1] = {}) => {
  seat("lead", { doing: "сверяет двери", ...more });
  apiModule.mock!.state.projects.find((p) => p.id === "arena")!.root = apiModule.mock!.state.sessions["lead@server"].serial;
  setLocal("work.filter", "all" as never);
  return page(<><At /><Routes><Route path="/work/:callsign?" element={<Work />} /><Route path="/workshop/:project/:tab?" element={<Workshop />} /></Routes></>, "/work/docs@laptop");
};
/** Доски «Арены» — эти тикеты, дела за сутки и пауза. */
const boards = (tickets: object[], o: object = {}) => served((def, r) => (def === "board.get" && r.boards?.some((b: any) => b.name === "problems") ? { boards: r.boards.map((b: any) => ({ ...b, tickets: b.name === "problems" ? tickets : [], ...(b.ended ? { ended: [] } : {}) })), ...o } : r));
const t = (n: number, more: object = {}) => ({ id: `arena-w${n}`, board: "problems", title: `Кусок ${n}`, state: "free", since: Date.now() - HOUR, moved: Date.now() - HOUR, ...more });
const queue = () => [t(1, { title: "Дизайн «Сейф»: значение не видит никто", behind: 2, waits: ["team/arena#1"] }), ...[2, 3].map((n) => t(n, { root: "arena-w1", waits: ["arena-w1"] }))], over = (...hours: number[]) => hours.map((h, i) => ({ id: `arena-w${70 + i}`, at: Date.now() - h * HOUR }));

describe("строка о проекте", () => {
  it("слово и счёт — те же, что на его странице; строка ведёт туда, имя — в разговор корневой", async () => {
    boards(queue(), { over: over(1, 5) });
    work({ state: "busy" });
    await waitFor(() => expect(said()).toEqual(["идёт", "2 дела за сутки", "2 тикета ждут «Сейф»"]));
    fireEvent.click(document.querySelector(`${HEAD} .name`)!);
    expect(path()).toBe("/work/lead@server");
    fireEvent.click(document.querySelector(LINE)!);
    expect(path()).toBe("/workshop/arena");
    await seen(".sh-word");
    expect([text(".sh-word"), text('.pulse [aria-label="Скорость"] h2')]).toEqual([["идёт"], ["2 дела готовы за сутки"]]);
  });
  // чьё: приёмка страницы 24 дек. — «„идёт“ рядом с „0 сессий работает“ — спор двух слов на одном экране»
  it("работает сессия вне ролей и без тикета — на странице «идёт» и «1 сессия работает»; кончила — ни того, ни другого", async () => {
    boards([t(1)], { made: Date.now() - 5.5 * HOUR });
    work({ state: "busy" });
    await waitFor(() => expect(said()).toEqual(["идёт"]));
    fireEvent.click(document.querySelector(LINE)!);
    await seen(".sh-word");
    const now = () => [text(".sh-word")[0], text('.pulse [aria-label="Сессии"] h2')[0].replace(/ из .*/, "")];
    expect(now()).toEqual(["идёт", "1 сессия работает"]);
    act(() => void apiModule.mock!.setRow("lead@server", { state: "idle", doing: undefined }));
    await waitFor(() => expect(now()).toEqual(["стоит 5 ч", "0 сессий работают"]));
  });
  it("проект на паузе — это первым; всё сделано — тикетов нет, а дела за сутки есть; у свёрнутого строка та же", async () => {
    boards([], { over: over(1), paused: { at: Date.now() - 3.5 * HOUR, by: "~yuri@example.com" } });
    const first = work({ state: "busy" });
    await waitFor(() => expect(said()).toEqual(["на паузе 3 ч", "1 дело за сутки"]));
    first.unmount();
    vi.restoreAllMocks();
    apiModule.mock!.setRow("lead@server", { state: "idle" });
    boards([], { over: over(1) });
    setLocal("work.closed", ["arena"] as never);
    const { reads } = await import("../../reads.ts");
    reads.clear();
    work();
    await waitFor(() => expect(said()).toEqual(["всё сделано", "1 дело за сутки"]));
  });
  it("доски читаются — ни строки, ни слов корневой; прочитаны, а тикетов нет — слова корневой; отказ — тоже они", async () => {
    let answer!: (ok: boolean) => void;
    const wait = new Promise<boolean>((r) => (answer = r)), call = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o: any) => {
      if (def.name !== "board.get") return call(def, input, o);
      if (!(await wait) && input.project === "site") throw new Error("служба не ответила");
      return { boards: [] };
    }) as never);
    apiModule.mock!.setRow("docs@laptop", { state: "busy", doing: "сверяет ссылки" });
    const site = apiModule.mock!.state.projects.find((p) => p.id === "site")!;
    site.root = apiModule.mock!.state.sessions["docs@laptop"].serial;
    work({ state: "busy" });
    const words = () => ["arena", "site"].map((p) => text(`[data-drop-group="${p}"] > .grp .said`));
    await seen(HEAD);
    expect(words()).toEqual([[], []]);
    await act(async () => answer(false));
    await waitFor(() => expect(words()).toEqual([["сверяет двери"], ["сверяет ссылки"]]));
  });
  it("никто не работает — стоит с последнего сделанного, хотя открытый тикет двигали позже: час тот же, что на его странице", async () => {
    boards([t(1)], { made: Date.now() - 5.5 * HOUR });
    work();
    await waitFor(() => expect(said()).toEqual(["стоит 5 ч"]));
    fireEvent.click(document.querySelector(LINE)!);
    await seen(".sh-word");
    expect(text(".sh-word")).toEqual(["стоит 5 ч"]);
  });
  // чьё: page/d-session-tree — у каждой вещи в списке свой выключатель
  it("выключили «Чем занята» — ушла и она", async () => {
    boards(queue());
    work();
    await seen(LINE);
    act(() => setLocal("work.shows", { doing: false } as never));
    await waitFor(() => expect(document.querySelector(LINE)).toBeNull());
    expect(document.querySelector(HEAD)).toBeTruthy();
  });
  // чьё: приёмка договора 24 дек. — «у проекта на паузе или ночью изменений нет, и „14 дел за сутки“ простоит до утра»
  it("сутки дела вышли — из счёта оно ушло само: досок никто заново не читал", async () => {
    boards(queue(), { over: [...over(1), { id: "arena-w79", at: Date.now() - 24 * HOUR + 90_000 }] });
    work();
    await waitFor(() => expect(said()[1]).toBe("2 дела за сутки"));
    const asked = () => vi.mocked(apiModule.api.call).mock.calls.filter(([d]) => (d as { name: string }).name === "board.get").length, was = asked();
    await act(() => vi.advanceTimersByTimeAsync(180_000));
    expect([said()[1], asked()]).toEqual(["1 дело за сутки", was]);
  });
});
