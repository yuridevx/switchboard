// Строка дерева «Работы» и её карточка: состояние — одним знаком, слова — рядом с именем, справа — время.
// чьё: дизайн «иерархия сессий и спокойный список», подтверждён владельцем 23 дек. 2026; его слова — «все статусы и иконки строго одного размера, чтоб
// не мигало», «держат тикеты, свободны и так далее — это визуал поверх сессии», «отключение тикета, времени или модели должно двигать рамки текста».
import type { SessionRow, WsRow } from "@sb/protocol";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocal } from "../lib/local.ts";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";
import { Peek } from "./WorkPeek.tsx";
import { Row, type RowActs, type RowProps, saysOf, type St, ST_WORD, stateOf, STATES, timeOf } from "./WorkRow.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

const ME = "~me@x.y", MIN = 60_000, H = 60 * MIN, NOW = new Date(2026, 11, 23, 12, 0).getTime();
const one = (o: Partial<SessionRow> = {}, spec: Partial<SessionRow["spec"]> = {}): SessionRow =>
  ({ callsign: "dock@m", serial: "s-00000000-0000-4000-8000-000000000001", state: "idle", by: "pult" + ME, since: NOW - 9 * H, last: NOW - 3 * MIN, spec: { name: "dock", cwd: "~", model: "claude-opus-5-5", ...spec }, ...o });
const ask = (to = ME, o: object = {}) => ({ id: "q", kind: "question" as const, text: "Закрыть ворота?", at: 1, to, ...o });
const ticket = (id: string): WsRow => ({ id, board: "work", title: `Дело ${id}`, state: "taken", since: 1, moved: 1 });
/** По образцу на каждое состояние строки: что с сессией и связь с её машиной. */
const SAMPLE: Record<St, [Partial<SessionRow>, ("off" | "asleep")?]> = {
  ask: [{ state: "waiting", ask: ask() }], failed: [{ state: "failed", error: "второй сбой" }], done: [{ unread: [ME], result: "**Готово**: 40 из 40" }], busy: [{ state: "busy", doing: "Правит src/a.ts" }],
  back: [{ background: true, doing: "ждёт прогон" }], pack: [{ state: "busy", compacting: true }], start: [{ state: "starting" }], other: [{ state: "waiting", ask: ask("~anya@x.y") }],
  limit: [{ state: "busy", wait: NOW + 95 * MIN }], rest: [{ rest: { until: NOW + 190 * MIN, text: "проверю прогон" } }], stop: [{ state: "stopping" }], asleep: [{}, "asleep"], off: [{}, "off"], stopped: [{ state: "stopped" }], idle: [{}],
};
const acts = () => Object.fromEntries(["open", "fold", "grab", "go", "shift", "place", "root", "name", "drop", "folder"].map((k) => [k, vi.fn()])) as unknown as { [K in keyof RowActs]: ReturnType<typeof vi.fn> } & RowActs;
const ALL = { doing: true, ticket: true, model: true, when: true, call: false };
const draw = (o: Partial<RowProps> = {}, s = one(), st: St = stateOf(s, ME)) => {
  cleanup();
  const on = acts();
  page(<Row s={s} st={st} label={s.title ?? s.spec.name} depth={0} says={saysOf(s, st)} time={timeOf(s, st, NOW)} shows={ALL} on={on} {...o} />);
  return on;
};
const line = () => document.querySelector<HTMLElement>("[data-call]")!;
const at = (css: string) => line().querySelector<HTMLElement>(css);

describe("состояние строки", () => {
  it("одно, по порядку внимания: каждое из пятнадцати узнаётся по тому, что с сессией", () => {
    for (const st of STATES) expect([st, stateOf(one(SAMPLE[st][0]), ME, SAMPLE[st][1])]).toEqual([st, st]);
  });
  it("сошлись два — видно старшее: нет связи закрывает всё, вопрос важнее сна компьютера, лимит — хода, ход — непрочитанного", () => {
    const st = (o: Partial<SessionRow>, link?: "off" | "asleep") => stateOf(one(o), ME, link);
    expect([st({ state: "waiting", ask: ask() }, "off"), st({ state: "waiting", ask: ask() }, "asleep"), st({ state: "failed" }, "asleep")]).toEqual(["off", "ask", "failed"]);
    expect([st({ state: "busy", wait: NOW + H, unread: [ME] }), st({ state: "failed", wait: NOW + H }), st({ rest: { until: NOW + H, text: "" }, wait: NOW + H })]).toEqual(["limit", "limit", "limit"]);
    expect([st({ state: "busy", unread: [ME] }), st({ unread: [ME], rest: { until: NOW + H, text: "" } }), st({ unread: ["~anya@x.y"] })]).toEqual(["busy", "done", "idle"]);
  });
  it("знак у каждого свой, одной клетки и с именем состояния: сменилось состояние — сменился рисунок", () => {
    const seen = new Set<string>();
    for (const st of STATES) {
      const s = one(SAMPLE[st][0]);
      draw({}, s, st);
      const mark = at(".st")!;
      expect([st, mark.getAttribute("data-st"), mark.getAttribute("viewBox"), mark.getAttribute("aria-label")]).toEqual([st, st, "0 0 12 12", ST_WORD[st]]);
      seen.add(mark.innerHTML);
    }
    expect(seen.size).toBe(STATES.length);
  });
  it("слова рядом с именем: вопрос, сбой, итог без разметки, фраза «сейчас» важнее слов о ходе; свободной и остановленной сказать нечего", () => {
    const says = (st: St, o: Partial<SessionRow> = {}) => saysOf(one({ ...SAMPLE[st][0], ...o }), st), now = { text: "жду весов", at: 1 };
    expect([says("ask"), says("other"), says("failed"), says("done")]).toEqual(["Закрыть ворота?", "Закрыть ворота?", "второй сбой", "Готово: 40 из 40"]);
    expect(says("ask", { ask: ask(ME, { kind: "plan", text: "длинный план" }) })).toBe("ждёт решения по плану");
    expect([says("busy"), says("busy", { now }), says("back", { now })]).toEqual(["Правит src/a.ts", "жду весов", "жду весов"]);
    expect([says("rest"), says("idle"), says("stopped")]).toEqual(["проверю прогон", undefined, undefined]);
  });
  it("справа — сколько прошло с последней работы одним словом; у ждущих лимита и отдыхающих — их час", () => {
    const ago = (ms: number) => timeOf(one({ last: NOW - ms }), "idle", NOW);
    expect([0, 3 * MIN, 59 * MIN, 5 * H, 26 * H, 13 * 24 * H, 20 * 24 * H].map(ago)).toEqual(["<1м", "3м", "59м", "5ч", "1д", "13д", "2н"]);
    expect([timeOf(one(SAMPLE.limit[0]), "limit", NOW), timeOf(one(SAMPLE.rest[0]), "rest", NOW)]).toEqual(["13:35", "15:10"]);
    // недельный лимит сбросится не сегодня: голый час соврал бы
    expect(timeOf(one({ state: "busy", wait: NOW + 3 * 24 * H + 95 * MIN }), "limit", NOW)).toBe("3д");
  });
});

describe("строка", () => {
  // клетки справа — от выключателей, а не от состояния: занятость ничего не двигает
  it("клеток справа у всех состояний поровну; тикет пришёл и ушёл — их столько же", () => {
    const shape = () => [...at(".end")!.children].map((x) => x.className.split(" ")[0]);
    for (const st of STATES) for (const more of [{}, { holds: [ticket("w1")] }, { stuck: [ticket("w1"), ticket("w2")] }]) {
      draw(more, one(SAMPLE[st][0]), st);
      expect([st, shape(), line().children.length]).toEqual([st, ["ic", "ic", "tm"], 4]);
    }
  });
  it("выключенное не держит пустого места: клетки тикета, модели и времени уходят, слова и позывной — по своему выключателю", () => {
    const s = one({ state: "busy", now: { text: "жду весов", at: 1 } }), show = (o: Partial<typeof ALL>) => { draw({ shows: { ...ALL, ...o }, holds: [ticket("w1")] }, s); return [at(".tk"), at(".modelmark"), at(".tm"), at(".said"), at(".tag")].map((x) => !!x); };
    const cells = () => at(".end")!.children.length;
    expect([show({}), cells()]).toEqual([[true, true, true, true, false], 3]);
    expect([show({ ticket: false }), cells()]).toEqual([[false, true, true, true, false], 2]);
    expect([show({ model: false }), cells()]).toEqual([[true, false, true, true, false], 2]);
    expect([show({ when: false }), cells()]).toEqual([[true, true, false, true, false], 2]);
    expect([show({ ticket: false, model: false, when: false }), cells()]).toEqual([[false, false, false, true, false], 0]);
    expect(show({ doing: false })).toEqual([true, true, true, false, false]);
    expect([show({ call: true }), at(".tag")!.textContent]).toEqual([[true, true, true, true, true], "dock@m"]);
  });
  // чьё: слово владельца 23 дек. о «● 10» — «число реально не нужно»: у знаков чисел нет, сколько под ней всего — на месте времени
  it("свёрнутая показывает справа, кто под ней зовёт и работает ли кто-то, — знаками без чисел — и сколько под ней всего", () => {
    const lit = (under: St[]) => { draw({ under, shut: true }); return [[...at(".end")!.querySelectorAll(".st")].map((x) => x.getAttribute("data-st")), at(".end")!.textContent]; };
    expect(lit(["idle", "stopped", "rest"])).toEqual([[], "3"]);
    expect(lit(["busy", "back", "idle"])).toEqual([["busy"], "3"]);
    expect(lit(["done", "failed", "ask", "busy"])).toEqual([["ask", "busy"], "4"]);
    expect([lit(["done", "failed"]), lit(["done", "idle"])]).toEqual([[["failed"], "2"], [["done"], "2"]]);
    // те же две клетки, что у тикета и модели; раскрытая — обычная строка со своим временем
    expect(at(".end")!.querySelectorAll(".ic")).toHaveLength(2);
    draw({ under: ["ask", "busy"], shut: false });
    expect([at(".end .st"), at(".tm")!.textContent]).toEqual([null, "3м"]);
  });
  // чьё: решение дизайна 23 дек. — папка есть сессия, которую ни разу не запускали: не идёт, и хода не было
  it("папка — та, которую не запускали, и пустая тоже; остановленная рабочая с нижними остаётся остановленной: знак, модель и время при ней", () => {
    const never = one({ state: "stopped", last: undefined, fresh: true }), worked = one({ state: "stopped" });
    const kind = () => [at(".st")!.getAttribute("aria-label"), !!at(".modelmark"), at(".tm")!.textContent];
    for (const more of [{}, { under: ["idle" as const] }]) { draw(more, never); expect(kind()).toEqual(["папка", false, ""]); }
    for (const more of [{}, { under: ["idle" as const] }]) { draw(more, worked); expect(kind()).toEqual(["остановлена", true, "3м"]); }
  });
  it("роль до двоеточия выделена; тёзку различает метка; непрерывный режим — знаком", () => {
    draw({ label: "хозяин: приёмка", tag: "#2" }, one({}, { persist: NOW + H }));
    expect([at(".name b")!.textContent, at(".name")!.textContent, at(".tag")!.textContent, !!at(".inf")]).toEqual(["хозяин:", "хозяин: приёмка", "#2", true]);
    draw({ label: "https: разбор очень длинного адреса, где двоеточие стоит далеко" });
    draw({ label: "приёмка" });
    expect([at(".name b"), at(".tag"), at(".inf")]).toEqual([null, null, null]);
  });
  it("тикет в руках — знаком, вставший — своим цветом и важнее остальных", () => {
    draw({ holds: [ticket("w1")] });
    expect([at(".tk")!.getAttribute("aria-label"), at(".tk")!.classList.contains("stands")]).toEqual(["держит тикет", false]);
    draw({ stuck: [ticket("w1")], holds: [ticket("w3")] });
    expect([at(".tk")!.getAttribute("aria-label"), at(".tk")!.classList.contains("stands"), line().querySelectorAll(".tk").length]).toEqual(["тикет стоит", true, 1]);
  });
  it("подсказка знака — готовые слова о тикетах", () => {
    draw({ stuck: [ticket("w1")], tells: "«Дело w1» — стоит" });
    expect(at(".tk")!.getAttribute("title")).toBe("«Дело w1» — стоит");
  });
  it("нажатие и Enter открывают; шеврон только сворачивает", () => {
    const on = draw({ under: ["idle"], shut: true });
    fireEvent.click(line());
    fireEvent.keyDown(line(), { key: "Enter" });
    expect(on.open.mock.calls).toEqual([["dock@m"], ["dock@m"]]);
    const chev = screen.getByRole("button", { name: "Раскрыть: dock" });
    expect(chev.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(chev);
    expect([on.fold.mock.calls, on.open.mock.calls.length]).toEqual([[[one().serial, true]], 2]);
  });
});

describe("карточка строки", () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
  afterEach(() => (cleanup(), void vi.useRealTimers()));
  const peek = (s: SessionRow, o: Partial<Parameters<typeof Peek>[0]> = {}) => { cleanup(); page(<Peek s={s} st={stateOf(s, ME)} above={[]} at={{ x: 0, y: 0 }} {...o} />); return document.querySelector<HTMLElement>(".peek")!; };
  const text = (card: HTMLElement, css: string) => [...card.querySelectorAll(css)].map((x) => x.textContent);
  it("говорит то, что в строку не влезло: путь, полное имя, состояние словами, фразу с возрастом, тикеты, модель и позывной", () => {
    const over = [one({ title: "Ведущая" }), one({ title: "Хозяйка приёмки" })], s = one({ title: "склад · кодер: паллеты", state: "busy", now: { text: "жду весов", at: NOW - 9 * MIN } });
    const card = peek(s, { above: over, tickets: [{ id: "w1", stuck: true, text: "Дело w1 — стоит" }, { id: "w2", stuck: false, text: "Дело w2" }] });
    expect([text(card, ".pk-path"), text(card, ".pk-name"), text(card, ".pk-st"), text(card, ".pk-says")]).toEqual([["Ведущая › Хозяйка приёмки"], ["склад · кодер: паллеты"], ["работает · 3 мин"], ["жду весов · 9 мин"]]);
    expect([...card.querySelectorAll(".pk-tk")].map((x) => [x.textContent, x.classList.contains("stands")])).toEqual([["Дело w1 — стоит", true], ["Дело w2", false]]);
    expect(text(card, ".pk-foot > span")).toEqual(["Opus 5.5", "dock@m"]);
  });
  it("фраза не повторяется дважды; у ждущей лимита — до какого часа; в корне пути нет", () => {
    const card = peek(one({ state: "waiting", ask: ask(), now: { text: "сверяю", at: NOW - MIN } }));
    expect([text(card, ".pk-path"), text(card, ".pk-says")]).toEqual([[], ["Закрыть ворота?", "сверяю · 1 мин"]]);
    expect(text(peek(one(SAMPLE.limit[0])), ".pk-st")).toEqual(["ждёт сброса лимита — 13:35 · 3 мин"]);
  });
  it("папка названа папкой: ни состояния, ни часа у неё нет; тикеты — словами, открывают их из строки и её меню", () => {
    const card = peek(one({ title: "Прошлый сезон", state: "stopped", last: undefined, fresh: true }), { tickets: [{ id: "w2", stuck: false, text: "Дело w2" }] });
    expect([text(card, ".pk-st"), text(card, ".pk-tk"), card.querySelectorAll("a, button").length]).toEqual([["папка"], ["Дело w2"], 0]);
  });
  it("чужая сессия подписана владельцем, несохранённая точка названа; у своей и целой — ни того ни другого", () => {
    const other = peek(one({ archiveError: "нет места" }), { owner: "Аня" });
    expect([text(other, ".pk-foot > span")[0], other.textContent.includes("точка не сохранилась")]).toEqual(["Opus 5.5 · Аня", true]);
    const mine = peek(one());
    expect([text(mine, ".pk-foot > span")[0], mine.textContent.includes("точка")]).toEqual(["Opus 5.5", false]);
  });
});

describe("карточка над разговором", () => {
  beforeEach(async () => void (await fleetUp()));
  afterEach(fleetDown);
  it("встаёт у строки под мышью и уходит вместе с ней; пальцем не открывается", async () => {
    const { Work } = await import("./Work.tsx"), { Route, Routes } = await import("react-router");
    page(<Routes><Route path="/work/:callsign?" element={<Work />} /></Routes>, "/work/docs@laptop");
    const row = await waitFor(() => { const x = document.querySelector<HTMLElement>('[data-call="docs@laptop"]'); expect(x).toBeTruthy(); return x!; }), card = () => document.querySelector(".peek");
    // карточка прежнего теста снята вместе со своим экраном
    expect(card()).toBeNull();
    fireEvent.pointerOver(row, { pointerType: "touch" });
    fireEvent.pointerOver(row, { pointerType: "mouse" });
    expect(card()).toBeNull();
    await waitFor(() => expect(card()).toBeTruthy());
    expect(card()!.textContent).toContain("docs@laptop");
    // своя — без владельца; чужая подписана человеком, который её открыл
    expect(card()!.textContent).not.toContain("example.com");
    setLocal("work.filter", "all");
    const alien = await waitFor(() => { const x = document.querySelector<HTMLElement>('[data-call="landing@anya-pc"]'); expect(x).toBeTruthy(); return x!; });
    fireEvent.pointerOver(alien, { pointerType: "mouse" });
    await waitFor(() => expect(card()?.textContent).toContain("landing@anya-pc"));
    expect(card()!.querySelector(".pk-foot")!.textContent).toMatch(/· (Аня|anya)/i);
    fireEvent.pointerDown(alien);
    await waitFor(() => expect(card()).toBeNull());
  });
});
