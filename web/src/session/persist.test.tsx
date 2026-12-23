/// <reference types="node" />
// Непрерывный режим на странице: знак ∞ со сроком, строка и сводка над вводом, отдых в ленте, лампа, поле формы.
// чьё: дизайн «Непрерывный режим», закреплён словом владельца 22 дек. 2026.
import { sessionOpen, sessionSheet, sessionUpdate } from "@sb/protocol";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Route, Routes, useParams } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { resetWord as till } from "../lib/time.ts";
import { NewForm } from "../shell/NewSession.tsx";
import { useFleet } from "../store/fleet.ts";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";
import { deedOf, Sum } from "../screens/WorkTop.tsx";
import { cellOf, CELLS, handsOf } from "../lib/worklist.ts";
import { Conversation } from "./Conversation.tsx";
import "./Markdown.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still&persist");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

const RESTS = "shop-deploy@server", WORKS = "bench@server", CUT = "crawl@server", PLAIN = "docs@laptop", HOUR = 3_600_000;
let calls: Array<{ def: unknown; input: any }>;
beforeEach(async () => {
  await fleetUp("sample");
  calls = [];
  const real = apiModule.api.call.bind(apiModule.api);
  vi.spyOn(apiModule.api, "call").mockImplementation(((def: any, input: any, o: any) => (calls.push({ def, input }), real(def, input, o))) as never);
});
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

const Talk = () => <Conversation callsign={useParams().c!} />;
const open = (c: string) => page(<Routes><Route path="/work/:c" element={<Talk />} /></Routes>, `/work/${c}`);
const asked = (def: unknown) => calls.filter((c) => c.def === def).map((c) => c.input);
const row = (c: string) => useFleet.getState().sessions[c];
const bar = () => screen.queryByRole("group", { name: "Непрерывный режим" });
/** Кадр картины: у сессии сменилось названное. */
const set = (c: string, o: object) => act(() => useFleet.setState((f) => ({ sessions: { ...f.sessions, [c]: { ...f.sessions[c], ...o } } })));
const pick = async (word: RegExp) => { fireEvent.click(screen.getByRole("button", { name: "Непрерывно" })); fireEvent.click(await screen.findByRole("menuitem", { name: word })); };

describe("знак ∞", () => {
  it("включается только со сроком: «8 часов» ставит час конца; «Выключить» снимает; выключить выключенное нельзя", async () => {
    open(PLAIN);
    await screen.findByRole("button", { name: "Непрерывно" });
    expect(bar()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Непрерывно" }));
    expect((await screen.findAllByRole("menuitem")).map((x) => x.textContent)).toEqual(["8 часов", "сутки", "трое суток", "неделя"]);
    const from = Date.now();
    fireEvent.click(screen.getByRole("menuitem", { name: "8 часов" }));
    await waitFor(() => expect(bar()).toBeTruthy());
    const { persist } = asked(sessionUpdate)[0].patch;
    expect(persist).toBeGreaterThanOrEqual(from + 8 * HOUR);
    expect(persist).toBeLessThanOrEqual(Date.now() + 8 * HOUR);
    expect(screen.getByRole("button", { name: "Непрерывно" }).textContent).toBe(`до ${till(persist)}`);
    // отдых поставила машина: причины у него нет — и разделителя перед ней тоже
    expect(bar()!.querySelector(".trunc")!.textContent).toBe(`отдыхает до ${till(row(PLAIN).rest!.until)}`);
    await pick(/^Выключить · стоит до /);
    await waitFor(() => expect(bar()).toBeNull());
    expect(asked(sessionUpdate)[1].patch).toEqual({ persist: null });
  });
  it("поле формы новой сессии: выбран срок — час конца уходит в документ; не выбран — ключа нет", async () => {
    page(<NewForm />, "/new?machine=laptop&cwd=" + encodeURIComponent("~/projects/site"));
    const send = () => screen.getByRole<HTMLButtonElement>("button", { name: /^Открыть|открыть$/ });
    await waitFor(() => expect(send().disabled).toBe(false));
    fireEvent.click(screen.getByRole("combobox", { name: "Непрерывно" }));
    fireEvent.click(await screen.findByRole("option", { name: "сутки" }));
    const from = Date.now();
    fireEvent.click(send());
    await waitFor(() => expect(asked(sessionOpen).filter((x) => !x.dry)).toHaveLength(1));
    expect(asked(sessionOpen).find((x) => !x.dry).spec.persist).toBeGreaterThanOrEqual(from + 24 * HOUR);
  });
});

describe("строка над вводом", () => {
  // чьё: стык двух дизайнов — смена модели ждёт тишины, а отдых переживает смену: час и причина прежние
  it("у отдыхающей меняют модель: обе строки говорят одно — ждут фона, час отдыха тот же; сменилась — ушла только строка смены", async () => {
    open(RESTS);
    const hour = till(row(RESTS).rest!.until), switching = () => screen.queryByRole("group", { name: "Ждёт смены модели" });
    await waitFor(() => expect(bar()!.textContent).toContain(`до ${hour}`));
    expect(switching()).toBeNull();
    set(RESTS, { background: true, next: { key: "chatgpt", model: "gpt-6.3-astra" } });
    await waitFor(() => expect(switching()!.textContent).toMatch(/astra.*после фона/i));
    expect(bar()!.textContent).toContain(`идёт фоновая работа · отдых до ${hour}`);
    set(RESTS, { background: undefined, next: undefined });
    await waitFor(() => expect(switching()).toBeNull());
    expect(bar()!.textContent).toContain(`до ${hour}`);
    expect(bar()!.textContent).not.toContain("фоновая");
  });
  it("отдыхает — до какого часа и зачем проснётся; сколько ушло токенов; лампа и шапка говорят «отдыхает»", async () => {
    open(RESTS);
    await waitFor(() => expect(bar()).toBeTruthy());
    const until = till(row(RESTS).rest!.until);
    expect(bar()!.textContent).toBe(`отдыхает до ${until} · держится ли правка4,1 млн`);
    const head = document.querySelector<HTMLElement>(".conv-head")!;
    expect(within(head).getByRole("img", { name: "отдыхает" })).toBeTruthy();
    expect(head.textContent).toContain(`отдыхает до ${until}`);
  });
  it("работает — её фраза «сейчас»; прервана человеком — так и сказано, а не «работает»", async () => {
    const { unmount } = open(WORKS);
    await waitFor(() => expect(bar()!.textContent).toContain("круг 12: три правила срока сводит к одному"));
    unmount();
    open(CUT);
    await waitFor(() => expect(bar()!.textContent).toContain("прервана · ждёт сообщения"));
  });
  // чьё: слепой архитектор 22 дек. — слово о сессии одно на все места
  it("останавливается и сжимает контекст — строка говорит то же, что шапка, а не «прервана»", async () => {
    open(CUT);
    await waitFor(() => expect(bar()).toBeTruthy());
    const head = document.querySelector<HTMLElement>(".conv-head")!;
    for (const [o, word] of [[{ state: "stopping" }, "останавливается"], [{ state: "busy", compacting: true }, "сжимает контекст"]] as const) {
      set(CUT, o);
      expect([bar()!.querySelector(".trunc")!.textContent, head.textContent.includes(word)]).toEqual([word, true]);
    }
  });
  it("упёрлась в лимит — час сброса, а не отдых и не «прервана»: продолжит она с ним", async () => {
    open(RESTS);
    await waitFor(() => expect(bar()!.textContent).toContain("отдыхает до"));
    const wait = Date.now() + HOUR / 2, limited = (o: object) => set(RESTS, { wait, ...o });
    limited({});
    expect(bar()!.textContent).toContain(`ждёт сброса лимита до ${till(wait)}`);
    // шапка и лампа говорят то же, в счёт отдыхающих она не идёт
    const head = document.querySelector<HTMLElement>(".conv-head")!;
    expect(head.textContent).toContain(`ждёт сброса лимита до ${till(wait)}`);
    expect(within(head).queryByRole("img", { name: "отдыхает" })).toBeNull();
    expect(cellOf(row(RESTS), "~me@x.y")).toBe("free");
    limited({ rest: undefined });
    expect(bar()!.textContent).toContain(`ждёт сброса лимита до ${till(wait)}`);
  });
  // чьё: слово хозяйки доски 22 дек. — порядок один на все места: сброс лимита, работа, отдых
  it("ход кончен, а фон идёт — «работает» везде: лампа, шапка, строка, список; час отдыха стоит в строке рядом", async () => {
    open(RESTS);
    await waitFor(() => expect(bar()!.textContent).toContain("отдыхает до"));
    set(RESTS, { background: true });
    expect(bar()!.textContent).toContain(`идёт фоновая работа · отдых до ${till(row(RESTS).rest!.until)}`);
    const head = document.querySelector<HTMLElement>(".conv-head")!;
    expect(head.textContent).toContain("идёт фоновая работа");
    expect(head.textContent).not.toContain("отдыха");
    expect(within(head).getByRole("img", { name: "работает" })).toBeTruthy();
    expect([cellOf(row(RESTS), "~me@x.y"), deedOf(row(RESTS), "~me@x.y").text]).toEqual(["run", "идёт фоновая работа"]);
  });
  it("ждёт ответа человека — строка говорит о вопросе; фраза «сейчас» стоит со своим возрастом", async () => {
    open(WORKS);
    await waitFor(() => expect(bar()!.textContent).toContain("круг 12: три правила срока сводит к одному · 9 мин"));
    set(WORKS, { state: "waiting", ask: { id: "q", kind: "question", text: "Удалять ли старый разбор?", at: Date.now() } });
    expect(bar()!.textContent).toContain("ждёт ответа: Удалять ли старый разбор?");
    // у плана текст — он сам целиком: строка говорит то же, что список
    set(WORKS, { ask: { id: "p", kind: "plan", text: "## План\n\n1. Снести разбор", at: Date.now() } });
    expect(bar()!.querySelector(".trunc")!.textContent).toBe("ждёт решения по плану");
  });
  it("условие отдыха названо рядом с часом", async () => {
    open(RESTS);
    await waitFor(() => expect(bar()).toBeTruthy());
    set(RESTS, { rest: { ...row(RESTS).rest!, when: "ошибок больше нуля" } });
    expect(bar()!.textContent).toContain(`отдыхает до ${till(row(RESTS).rest!.until)} или ошибок больше нуля · держится ли правка`);
  });
  it("сводка читается, только когда раскрыта, и перечитывается с концом хода; сводки ещё нет — так и сказано", async () => {
    const { unmount } = open(WORKS);
    await waitFor(() => expect(bar()).toBeTruthy());
    expect(asked(sessionSheet)).toEqual([]);
    fireEvent.click(within(bar()!).getByRole("button"));
    await waitFor(() => expect(bar()!.textContent).toContain("31 → 19"));
    expect(asked(sessionSheet)).toEqual([{ to: WORKS }]);
    set(WORKS, { last: row(WORKS).last! + 1 });
    await waitFor(() => expect(asked(sessionSheet)).toHaveLength(2));
    // сменился отдых, а ход не кончался — файл тот же, машину не спрашивают
    set(WORKS, { rest: { until: Date.now() + HOUR, text: "" } });
    await act(async () => {});
    expect(asked(sessionSheet)).toHaveLength(2);
    unmount();
    // раскрытое помнит устройство
    open(CUT);
    await waitFor(() => expect(bar()!.textContent).toContain("Сводки ещё нет"));
  });
});

it("лента: названный отдых — строкой «отдых 1 ч · зачем»; отказанный — обычной строкой вызова", async () => {
  open(RESTS);
  const naps = () => [...document.querySelectorAll(".feed .sysline")].map((x) => x.textContent.trim()).filter((x) => x.startsWith("отдых"));
  await waitFor(() => expect(naps()).toEqual(["отдых 2 мин · все три машины встали?", "отдых 1 ч · держится ли правка"]));
  expect([...document.querySelectorAll(".feed .tool")].map((x) => x.textContent)).toEqual([expect.stringContaining("fleet · session_rest")]);
});

// чьё: слово хозяйки доски 22 дек. — отдыхающая не свободна, но и не «работает»; отдых стоящего тикета не оправдывает («Не встаёт молча»)
it("в счёте и на карте отдыхающая — свой вид после работающих, со словами отдыха; взятый тикет у неё стоит, как у всех", () => {
  const s = row(RESTS), me = "~me@x.y", ticket = { id: "t", board: "b", title: "t", state: "taken" as const, since: 1, moved: 1, holder: RESTS };
  // стоит ли тикет, говорят службы
  const hands = (o: object) => handsOf([{ name: "b", title: "", about: "", owner: "lead", closed: {}, tickets: [{ ...ticket, ...o }] }], { [RESTS]: s }).get(RESTS);
  expect([cellOf(s, me), cellOf(s, me, hands({ waits: ["x#1"] })), cellOf(s, me, hands({ stands: 1 }))]).toEqual(["rest", "rest", "stuck"]);
  expect(CELLS.indexOf("rest")).toBe(CELLS.indexOf("run") + 1);
  expect(deedOf(s, me).text).toBe(`отдыхает до ${till(s.rest!.until)} · держится ли правка`);
  // прерванная сама не продолжит — свободна
  expect(cellOf(row(CUT), me)).toBe("free");
});
// чьё: слово владельца 23 дек. — «связать концептуально session_now с её именем»
it("подпись сессии: вопрос, сбой, лимит и отдых, непрочитанный итог, её фраза «сейчас», чем занят ход — первое, что есть", () => {
  const me = "~me@x.y", hour = Date.now() + HOUR, all = { ...row(PLAIN), rest: undefined, now: { text: "жду весов", at: 1 }, result: "Готово", unread: [me], doing: undefined };
  const ask = { id: "q", kind: "question" as const, text: "Куда?", at: 1, to: me }, rest = { until: hour, text: "держится ли" };
  expect(deedOf({ ...all, state: "waiting", ask }, me)).toEqual({ text: "Куда?" });
  expect(deedOf({ ...all, state: "failed", error: "нет входа" }, me)).toEqual({ text: "нет входа" });
  expect(deedOf({ ...all, wait: hour }, me).text).toContain(till(hour));
  expect(deedOf({ ...all, rest }, me)).toEqual({ text: `отдыхает до ${till(hour)} · держится ли` });
  expect(deedOf(all, me)).toEqual({ text: "Готово" });
  const read = { ...all, unread: [] }, busy = { state: "busy" as const, doing: "правит src/a.ts" };
  // возраст — только у фразы, которую пишет сама сессия: она могла устареть
  expect([deedOf(read, me), deedOf({ ...read, ...busy }, me)]).toEqual([read.now, read.now]);
  expect([deedOf({ ...read, now: undefined, ...busy }, me), deedOf({ ...read, now: undefined }, me).text]).toEqual([{ text: busy.doing }, undefined]);
});
it("шапка разговора: фраза «сейчас» с возрастом — в ходе вместо слов о нём, у стоящей — за словом состояния; вопрос, сбой, лимит, отдых, сжатие и нет связи говорят сами", async () => {
  open(PLAIN);
  const under = () => document.querySelector<HTMLElement>(".conv-head .undername")!, hour = Date.now() + HOUR;
  await waitFor(() => expect(under()).toBeTruthy());
  const calm = { state: "idle", doing: undefined, ask: undefined, error: undefined, wait: undefined, rest: undefined, compacting: undefined, background: undefined };
  const says = (o: object) => (set(PLAIN, { ...calm, ...o }), under().textContent);
  expect(says({ now: undefined })).toBe(`${PLAIN} · свободна`);
  expect(says({ now: { text: "жду весов", at: Date.now() - 7 * 60_000 } })).toBe(`${PLAIN} · свободна · жду весов · 7 мин`);
  expect(says({ state: "busy", doing: "правит src/a.ts" })).toBe(`${PLAIN} · жду весов · 7 мин`);
  expect(says({ background: true })).toBe(`${PLAIN} · жду весов · 7 мин`);
  expect(says({ state: "stopped" })).toBe(`${PLAIN} · остановлена · жду весов · 7 мин`);
  const ask = { id: "q", kind: "question", text: "Куда?", at: 1, to: row(PLAIN).by };
  for (const o of [{ state: "waiting", ask }, { state: "failed", error: "нет входа" }, { wait: hour }, { rest: { until: hour, text: "держится ли" } }, { state: "busy", compacting: true }]) {
    expect(says(o)).not.toContain("весов");
    expect(under().querySelector(".aged")).toBeNull();
  }
  expect(says({ wait: hour })).toContain(`ждёт сброса лимита до ${till(hour)}`);
  // слова о родителе — последними: места мало — обрезаются первыми
  set(PLAIN, { spec: { ...row(PLAIN).spec, parent: WORKS } });
  expect(says({ state: "busy", doing: "правит src/a.ts" })).toBe(`${PLAIN} · жду весов · 7 мин · задача от ${WORKS}`);
  expect([...under().children].map((x) => x.className)).toEqual(["trunc", "aged", "trunc who"]);
  act(() => useFleet.setState((f) => ({ machines: { ...f.machines, laptop: { ...f.machines.laptop, online: false } } })));
  expect(under().textContent).toBe(`${PLAIN} · нет связи · было: правит src/a.ts · задача от ${WORKS}`);
});
it("счёт и карта: отдыхающие — своим числом и своей клеткой, среди работающих их нет", () => {
  page(<Sum project="site" rows={[RESTS, WORKS, CUT].map(row)} hands={new Map()} me="~me@x.y" count map onPick={() => {}} />);
  expect(document.querySelector(".pcount")!.textContent).toBe("работают 1отдыхают 1свободны 1");
  expect(document.querySelector(`.pmap [data-of="${RESTS}"]`)!.getAttribute("data-cell")).toBe("rest");
});
