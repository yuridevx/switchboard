/// <reference types="node" />
// Эталоны страницы шага «открыть разговор» дизайна «Gemini во флоте: один разговор, любые харнесы»: подъём, перенос, копия и откат к точке —
// один вход session.open с source; проверка папки — он же с dry; у копии свой разговор, и начинается он отметкой открытия.
import { message, pointsList, sessionHistory, sessionOpen, type ArchSession, type Frame } from "@sb/protocol";
import { MantineProvider } from "@mantine/core";
import { Notifications } from "@mantine/notifications";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act as flush, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { useUi } from "../common.tsx";
import type { Mock } from "../mock/fleet.ts";
import { Conversation } from "../session/Conversation.tsx";
import { Steps } from "../shell/Page.tsx";
import { useFleet } from "../store/fleet.ts";
import { Fire } from "./archive/Fire.tsx";
import { Raise, type RaiseKind } from "./archive/Raise.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

let mock: Mock;
let link: { close(): void };
// Mantine в режиме тестов (его штатный способ): без переходов
function page(ui: ReactNode, at = "/") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<MantineProvider env="test"><Notifications /><QueryClientProvider client={qc}><MemoryRouter initialEntries={[at]}><Steps /><Routes><Route path="*" element={ui} /></Routes></MemoryRouter></QueryClientProvider></MantineProvider>);
}
/** Сессия архива, как её отдаёт архив вместе с точками: с разговором флота, если архив его знает. */
const archived = async (callsign: string): Promise<ArchSession> => {
  const { sessions } = await waitFor(() => apiModule.api.call(pointsList, {}));
  const sid = sessions.find((s) => s.callsign === callsign)!.sid;
  return (await waitFor(() => apiModule.api.call(pointsList, { sid }))).sessions[0]!;
};
/** Запросы, как они ушли моку: кадры одного имени без служебных полей. */
const sent = (spy: { mock: { calls: unknown[][] } }, name: string) => spy.mock.calls.map(([f]) => f as Frame).filter((f) => f.type === name).map(({ type: _type, id: _id, trace: _trace, ...input }) => input);
/** Окно подъёма: нажать кнопку действия и дождаться позывного открытой сессии. */
async function raise(kind: RaiseKind, s: ArchSession, button: string, point?: string): Promise<string> {
  let got = "";
  const view = page(<Raise kind={kind} s={s} point={point} onDone={(c) => (got = c)} onClose={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: button }));
  await waitFor(() => expect(got).not.toBe(""));
  view.unmount();
  return got;
}

beforeEach(async () => {
  apiModule.connect();
  mock = apiModule.mock!;
  // картина страницы следует за моком, как на странице: новая сессия встаёт в неё кадром машины
  link = mock.transport.open("page", { onFrame: (f) => flush(() => useFleet.getState().apply(f)) });
  await waitFor(() => expect(useFleet.getState().sessions["site@laptop"]).toBeTruthy());
  localStorage.clear();
  useUi.setState({ inspector: false });
});
afterEach(() => (cleanup(), vi.restoreAllMocks(), link.close(), mock.stop()));

describe("окно подъёма — один вход", () => {
  // чьё: слово пользователя 2 дек. — session.open с source — единственный вход копии, переноса и подъёма сессии из точки архива
  const TALK = "talk-site@laptop";

  it("1 · подъём: move, точка и файлы — в source; имя, папка и модель источника в spec не повторяются", async () => {
    // сессии на машине уже нет: она только в архиве
    const s = await archived("billing@laptop");
    expect(useFleet.getState().sessions["billing@laptop"]).toBeUndefined();
    const spy = vi.spyOn(mock.transport, "call");
    expect(await raise("raise", s, "Поднять", "p3")).toBe("billing@laptop");
    expect(sent(spy, "session.open")).toEqual([{ to: "@laptop", spec: {}, source: { talk: "talk-billing@laptop", move: true, point: "p3", files: "point" } }]);
    expect(sessionOpen.input.safeParse(sent(spy, "session.open")[0]).success).toBe(true);
    expect(mock.state.sessions["billing@laptop"]).toBeTruthy();
  });

  it("2 · перенос живой сессии: move без точки на другую машину; прежняя машина сессию отпускает, разговор продолжается на новой", async () => {
    const s = await archived("site@laptop");
    const before = (await waitFor(() => apiModule.api.call(sessionHistory, { to: "site@laptop" }))).records.at(-1)!;
    const spy = vi.spyOn(mock.transport, "call");
    // машина по умолчанию — та, где уже идут сессии проекта
    expect(await raise("move", s, "Перенести")).toBe("site@anya-pc");
    expect(sent(spy, "session.open")).toEqual([{ to: "@anya-pc", spec: {}, source: { talk: TALK, move: true, files: "point" } }]);
    expect(mock.state.sessions["site@laptop"]).toBeUndefined();
    const there = await waitFor(() => apiModule.api.call(sessionHistory, { to: "site@anya-pc" }));
    expect(there.talk).toBe(TALK);
    expect(there.records.at(-1)!.seq).toBeGreaterThan(before.seq);
    expect(there.records.find((r) => r.seq === before.seq)).toEqual(before);
  });

  it("3 · копия от точки: без move, имя новой сессии — в spec; источник остаётся на месте", async () => {
    const s = await archived("site@laptop");
    const spy = vi.spyOn(mock.transport, "call");
    expect(await raise("copy", s, "Сделать копию", "p2")).toBe("site-copy@laptop");
    expect(sent(spy, "session.open")).toEqual([{ to: "@laptop", spec: { name: "site-copy" }, source: { talk: TALK, point: "p2", files: "point" } }]);
    expect(mock.state.sessions["site@laptop"]).toBeTruthy();
    expect(mock.state.sessions["site-copy@laptop"]!.spec).toMatchObject({ cwd: s.cwd, key: s.key, model: s.model });
  });

  it("4 · откат к точке: идущая сессия остановлена, тот же вход идёт на её машину с точкой и без имени", async () => {
    const s = await archived("site@laptop");
    const spy = vi.spyOn(mock.transport, "call");
    expect(await raise("rollback", s, "Откатить", "p2")).toBe("site@laptop");
    const order = spy.mock.calls.map(([f]) => (f as Frame).type).filter((t) => t === "session.stop" || t === "session.open");
    expect(order).toEqual(["session.stop", "session.open"]);
    expect(sent(spy, "session.open")).toEqual([{ to: "@laptop", spec: {}, source: { talk: TALK, point: "p2", files: "point" } }]);
    // чьё: дизайн «Gemini во флоте: один разговор, любые харнесы» — откат не убирает записи: отметка «открыт до записи N» в том же разговоре
    const talk = await waitFor(() => apiModule.api.call(sessionHistory, { to: "site@laptop" }));
    expect(talk.records.at(-1)).toMatchObject({ kind: "mark", what: "open", upto: expect.any(Number), talk: TALK });
  });

  it("5 · «Файлы не трогать» уходит в source; прежних полей входа в запросе нет", async () => {
    const s = await archived("site@laptop");
    const spy = vi.spyOn(mock.transport, "call");
    let got = "";
    page(<Raise kind="copy" s={s} point="p2" onDone={(c) => (got = c)} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("radio", { name: "Файлы не трогать" }));
    fireEvent.click(screen.getByRole("button", { name: "Сделать копию" }));
    await waitFor(() => expect(got).toBe("site-copy@laptop"));
    const [frame] = sent(spy, "session.open");
    expect(frame!.source).toEqual({ talk: TALK, point: "p2", files: "keep" });
    expect(Object.keys(frame!).sort()).toEqual(["source", "spec", "to"]);
    // запросов прежнего входа страница не шлёт
    expect(spy.mock.calls.map(([f]) => (f as Frame).type).filter((t) => t === "points.raise" || t === "points.get" || t === "machine.conversations")).toEqual([]);
  });
});

// чьё: находка разбора страницы 22 дек. — машина для скриптов сессий не держит, а окна подъёма её предлагали
describe("на какую машину поднимать", () => {
  const offered = async (label: string) => {
    fireEvent.click(screen.getAllByLabelText(label)[0]!);
    return (await screen.findAllByRole("option")).map((o) => o.textContent!.split(" ")[0]);
  };
  it("«Поднять», «Перенести» и «Пожар» предлагают машины на связи, которые держат сессии; машины для скриптов среди них нет", async () => {
    const { machines } = useFleet.getState(), scripts = Object.values(machines).filter((m) => m.online && m.kind === "scripts").map((m) => m.name);
    expect(scripts).toEqual(["mac"]);
    const s = await archived("site@laptop"), hold = Object.values(machines).filter((m) => m.online && !scripts.includes(m.name)).map((m) => m.name).sort();
    page(<Raise kind="raise" s={s} onDone={() => {}} onClose={() => {}} />);
    expect((await offered("Машина")).sort()).toEqual(hold);
    cleanup();
    page(<Raise kind="move" s={s} onDone={() => {}} onClose={() => {}} />);
    expect((await offered("Машина")).sort()).toEqual(hold.filter((m) => m !== s.machine));
    cleanup();
    page(<Fire machine="base2" onClose={() => {}} />);
    expect((await offered("Поднять на машине")).sort()).toEqual(hold);
  });
});

describe("проверка папки", () => {
  it("6 · «Проверить папку» — тот же вход с dry: сессия не открывается, в окне слова проверки; другой репозиторий запирает кнопку", async () => {
    // чьё: слово пользователя 2 дек. — проверка папки (dry: true → check) — как было; слова — чьё: код
    const s = await archived("billing@laptop");
    const spy = vi.spyOn(mock.transport, "call");
    page(<Raise kind="raise" s={s} onDone={() => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Проверить папку" }));
    // в папке сессии архива на этой машине работают другие
    expect(await screen.findByText("~/projects/billing: в папке работают lead@laptop, wing@laptop — её файлы останутся как есть.")).toBeTruthy();
    expect(sent(spy, "session.open")).toEqual([{ to: "@laptop", spec: {}, source: { talk: "talk-billing@laptop", move: true, files: "point" }, dry: true }]);
    // папки нет — будет клон
    fireEvent.change(screen.getByLabelText("Папка"), { target: { value: "~/projects/empty" } });
    fireEvent.click(screen.getByRole("button", { name: "Проверить папку" }));
    expect(await screen.findByText("~/projects/empty: папки нет — будет клон репозитория на ветке sb/point.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Поднять" }) as HTMLButtonElement).disabled).toBe(false);
    // другой репозиторий — поднять нельзя
    fireEvent.change(screen.getByLabelText("Папка"), { target: { value: "~/projects/other" } });
    fireEvent.click(screen.getByRole("button", { name: "Проверить папку" }));
    expect(await screen.findByText("~/projects/other: другой репозиторий — сюда поднять нельзя, выберите другую папку.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Поднять" }) as HTMLButtonElement).disabled).toBe(true);
    expect(sent(spy, "session.open").at(-1)).toEqual({ to: "@laptop", spec: { cwd: "~/projects/other" }, source: { talk: "talk-billing@laptop", move: true, files: "point" }, dry: true });
    // три проверки — ни одной открытой сессии
    expect(sent(spy, "session.open").every((f) => f.dry === true)).toBe(true);
    expect(mock.state.sessions["billing@laptop"]).toBeUndefined();
  });
});

describe("разговор копии", () => {
  it("7 · у копии свой разговор: первая запись — отметка открытия с исходным разговором, в ленте она первой строкой своего разговора, выше — прошлое источника", async () => {
    // чьё: дизайн «Gemini во флоте: один разговор, любые харнесы» — копия: новая сессия со своим разговором, который начинается отметкой «из разговора T»
    const s = await archived("site@laptop");
    const spy = vi.spyOn(mock.transport, "call");
    // копия живой сессии без точки — своей памятью машины
    const copy = await raise("copy", s, "Сделать копию");
    expect(sent(spy, "session.open")).toEqual([{ to: "@laptop", spec: { name: "site-copy" }, source: { talk: "talk-site@laptop", files: "point" } }]);
    await waitFor(() => apiModule.api.call(message, { to: copy, text: "Продолжай с подвала" }));
    // история нового разговора отстаёт от событий машины: первое чтение пусто — ждём, пока она догонит
    const talk = await waitFor(async () => { const r = await apiModule.api.call(sessionHistory, { to: copy }); expect(r.records.length).toBe(2); return r; });
    expect(talk.talk).not.toBe("talk-site@laptop");
    expect(talk.records[0]).toMatchObject({ kind: "mark", what: "open", way: "own", from: "talk-site@laptop", seq: 1, talk: talk.talk });
    expect(talk.records[1]).toMatchObject({ kind: "in", text: "Продолжай с подвала", seq: 2 });
    page(<Conversation callsign={copy} />, `/work/${copy}`);
    const mark = (await screen.findByText("Копия разговора")).closest(".sysline")!;
    // свой разговор копии начинается отметкой: сразу за ней — её первое сообщение. Выше отметки — прошлое разговора-источника из
    // истории флота (кусок сессии дизайна форка 11 дек.: «лента форка пуста»), над ним — край ленты
    await waitFor(() => expect(document.querySelector('[data-edge="start"]')).toBeTruthy());
    const rows = [...document.querySelector(".feed-in")!.children], at = rows.indexOf(mark);
    expect(rows[0]!.getAttribute("data-edge")).toBe("start");
    expect(at).toBeGreaterThan(1);
    expect(rows[at + 1]!.textContent).toContain("Продолжай с подвала");
  });
});
