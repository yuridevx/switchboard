// Страница тикета «Мастерской»: что с делом, чего ждёт и кто ждёт за ним, хронология — и действия человека по правилам службы. Дизайн — page/d-shop.
import { type boardDo, CallError, type InputOf, WorkshopDef } from "@sb/protocol";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../../api.ts";
import { day as dayOf } from "../../lib/time.ts";
import { reads } from "../../reads.ts";
import { FailedBar } from "../../shell/FailedBar.tsx";
import { useFleet } from "../../store/fleet.ts";
import { fleetDown, fleetUp, page, refusal } from "../../test-fleet.tsx";
import { seat } from "./test-shop.tsx";
import { WorkshopTicket } from "./Ticket.tsx";
import { Words } from "./Words.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

beforeEach(async () => {
  // полдень: строки мока «минут назад» ложатся в одни и те же дни в любой час запуска
  vi.setSystemTime(new Date(2026, 11, 10, 12, 0, 0));
  await fleetUp();
});
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

const open = (n: number) => page(<Routes><Route path="/workshop/:project/t/:id" element={<WorkshopTicket />} /></Routes>, `/workshop/arena/t/arena-w${n}`);
const at = (css: string) => document.querySelector(css);
const text = (css: string) => at(css)?.textContent;
const read = (css = ".tp") => waitFor(() => { const el = at(css); expect(el).toBeTruthy(); return el!; });
const field = () => screen.getByLabelText<HTMLInputElement>("Слово к тикету");
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const type = (v: string) => fireEvent.change(field(), { target: { value: v } });
/** Ответы служб: change правит ответ чтения, stop — отказ действия. sent — что страница просила у доски. */
function served(change: (def: string, r: any, input: any) => any = (_d, r) => r, stop?: () => Error | undefined) {
  const call = apiModule.api.call.bind(apiModule.api), sent: Array<InputOf<typeof boardDo>> = [];
  vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o?: any) => {
    if (def.name === "board.do") { sent.push(input); const no = stop?.(); if (no) throw no; }
    return change(def.name, await call(def, input, o), input);
  }) as never);
  return sent;
}
/** Тикет w41 таким, каким его прислала бы служба: и на доске, и сам. */
const asked = (more: object) => (def: string, r: any) => def !== "board.get" ? r : r.ticket ? { ticket: { ...r.ticket, ...(r.ticket.id === "arena-w41" ? more : {}) } } : { boards: r.boards.map((b: any) => ({ ...b, tickets: b.tickets.map((t: any) => (t.id === "arena-w41" ? { ...t, ...more } : t)) })) };

// чьё: проход кандидата по дев-флоту 24 дек. (pmx6r0757-w1382) — три полосы и ещё раз то же на месте тикета, в каждой все проекты флота
it("тикет проекта, которого во флоте нет: одно слово на экране, полос нет, перечня проектов нет", async () => {
  page(<><FailedBar /><Routes><Route path="/workshop/:project/t/:id" element={<WorkshopTicket />} /></Routes></>, "/workshop/utf8/t/utf8-w3");
  await waitFor(() => expect(document.body.textContent).toContain("Проекта utf8 нет"));
  await act(() => vi.advanceTimersByTimeAsync(1_000));
  expect([text(".pane-head h1"), document.querySelectorAll(".banner").length, document.body.textContent.match(/проекта utf8 нет/gi)?.length]).toEqual(["utf8-w3", 0, 1]);
  expect(document.body.textContent).not.toContain("Switchboard");
});

describe("что видно", () => {
  it("заголовок стоит целиком; строки идут новыми сверху по дням, строки системы выделены, часть для машин свёрнута", async () => {
    open(52);
    await read();
    const h1 = at(".pane-head h1")!;
    expect([h1.textContent, h1.classList.contains("trunc")]).toEqual(["Бот стоит у двери арены", false]);
    expect([...document.querySelectorAll(".tp-lines li")].map((li) => li.className)).toEqual(["day", "", "", "sys", "day", "", ""]);
    expect(text(".tp blockquote")).toContain("открыт, проверки идут");
    expect(within(at(".tp-what") as HTMLElement).getByText("застреваний у двери за сутки — 0")).toBeTruthy();
    expect(at("details.tp-machine")!.hasAttribute("open")).toBe(false);
  });

  // чьё: свежий взгляд 24 дек. — дизайн и прототип названы в данных у двенадцати дел из семнадцати, а на странице дела их не было
  it("что посмотреть — под последним словом: запись по имени, страница сайта — заголовком, а неизвестный — именем без секрета; адрес, названный дважды, стоит один раз", async () => {
    const show = "https://doors-a1b2c3d4e5f6g7h8-s.example.app", old = "https://doors-old-a1b2c3d4e5f6g7h8-s.example.app";
    served((def, r) => (def === "sites.fresh" ? { sites: [{ name: "doors", title: "Двери: прототип", url: `${show}/`, by: "coder@server", at: Date.now() }] } : asked({ refs: ["bot/doors.ts", "page/rewind", "page/no-such", show, old], lines: [{ at: Date.now(), by: "coder@server", text: `вот: ${show}/` }] })(def, r)));
    open(41);
    await waitFor(() => expect([...document.querySelectorAll(".tp-links a")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Карточки боссов", "/docs/arena/page/rewind"], ["Двери: прототип", show], ["doors-old", old]]));
  });
  // чьё: page/d-shop — у дела видны его части: что сделано и что осталось
  it("у дела — его части строками, сделанные ниже; у обычного тикета их нет", async () => {
    open(52);
    await read();
    expect(screen.getByRole("heading", { name: "2 из 6 частей сделано" })).toBeTruthy();
    const rows = [...document.querySelectorAll(".tr")].map((x) => x.getAttribute("data-ticket"));
    expect([rows.length, rows.at(-1)]).toEqual([6, "arena-w48"]);
  });

  // чьё: дизайн ожиданий, 22 дек.: ждущий называет, чего ждёт, а корень — кто стоит за ним
  it("цепочка: чего ждёт — слева, кто ждёт за ним — справа; не ждёт и никого не держит — рисунка нет", async () => {
    const { unmount } = open(63);
    await read(".ch");
    expect([...document.querySelectorAll(".ch-col")].map((c) => [c.querySelector("h3")!.textContent, ...[...c.querySelectorAll(".ch-node")].map((x) => x.textContent)])).toEqual([
      ["ждёт", "Таблицы опасностей собраны на прошлой версии игры"], ["это дело", "Карточки боссов: перевод на новые таблицы"], ["за ним ждут 1", "Прогон десяти боссов на новых карточках"],
    ]);
    unmount();
    open(58);
    await read();
    expect(at(".ch")).toBeNull();
  });

  // чьё: дизайн ожиданий — «идём так: … до …»: вопрос говорит, что будет без ответа и до какого часа можно возразить
  it("вопрос со сроком называет час и что сделают без ответа", async () => {
    open(41);
    expect((await read(".ch .hour")).textContent).toBe("завтра 14:00 добор оставлен: акт длиннее, но бой живее");
    expect([text(".tp-fate"), text(".ch h3")]).toEqual(["ждёт вас 1 ч", "без ответа"]);
  });

  // чьё: разбор кода страницы 29 дек. (w1589) — слово и дело другого участника страница показывала как свои
  it("«вы» — только о смотрящем: другой участник назван именем и завёвшим, и держателем, и в «Как шло»", async () => {
    const anya = "~anya@example.com", me = useFleet.getState().you!.person, line = (by: string, ago: number) => ({ at: Date.now() - ago, by, text: "слово" });
    served(asked({ by: anya, holder: undefined, asker: undefined, lines: [line(anya, 2_000), line(`pult${me}`, 1_000)] }));
    const { unmount } = open(41);
    await read();
    expect(text(".tp-state")).toContain("завела anya");
    expect([...document.querySelectorAll(".tp-lines li:not(.day)")].map((li) => [li.className, li.querySelector("b")!.textContent])).toEqual([["you", "вы"], ["", "anya"]]);
    expect(text(".tp cite")).toMatch(/^вы, /);
    unmount();
    reads.clear();
    vi.restoreAllMocks();
    served(asked({ holder: anya, state: "taken" }));
    open(41);
    await read();
    expect([...document.querySelectorAll(".tp-state > span")].map((x) => x.textContent)).toContain("anya");
  });

  // чьё: дизайн поручения, слово владельца 22 дек.
  it("поручение: кто поручил; вернулось — кто принимает; число передач — когда их больше двух", async () => {
    const { unmount } = open(65);
    await read();
    expect([text(".tp-state")!.includes("поручил move-owner"), text(".tp-state")!.includes("передач 3")]).toEqual([true, true]);
    unmount();
    open(66);
    await read();
    expect([text(".tp-state")!.includes("принимает crowd-owner"), text(".tp-state")!.includes("передач")]).toEqual([true, false]);
  });

  // чьё: приёмка vizmem-check 23 дек. — прежняя страница называла, почему тикет стоит, и показывала все его ссылки
  it("стоит — сказано сколько и почему; держатель упал — сказано и это", async () => {
    served((def, r) => (def !== "board.get" ? r : r.ticket ? { ticket: { ...r.ticket, stands: Date.now() - 5.5 * 3_600_000 } } : { boards: r.boards.map((b: any) => ({ ...b, tickets: b.tickets.map((t: any) => (t.id === "arena-w57" ? { ...t, stands: Date.now() - 5.5 * 3_600_000 } : t)) })) }));
    open(57);
    await read();
    expect(text(".tp-fate")).toBe("стоит 5 ч: дела по нему нет, а чего ждёт, держатель не сказал");
    act(() => useFleet.setState((f) => ({ sessions: { ...f.sessions, "coder-2@server": { ...f.sessions["docs@laptop"], callsign: "coder-2@server", state: "failed", ask: null } } })));
    expect(text(".tp-fate")).toBe("ждёт: coder-2 упала");
  });

  it("ссылки: чего ждёт — в цепочке, части — в частях, остальное — отдельно: закрытый тикет, запись памяти, запрос", async () => {
    served((def, r) => (def === "board.get" && r.ticket ? { ticket: { ...r.ticket, links: ["arena-w57", "arena-w49", "page/d-arena", "example/arena#618", "example/arena#600"] } } : r));
    open(59);
    await read();
    expect([...document.querySelectorAll(".tp-refs a")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Кувырок в стену у Лахланна", "/workshop/arena/t/arena-w49"], ["d-arena", "/docs/arena/page/d-arena"], ["600", "https://github.com/example/arena/pull/600"],
    ]);
  });

  it("строка части говорит, кто поручил, сколько за ней стоит и чем кончилась снятая", async () => {
    open(52);
    await read();
    const why = (n: number) => text(`.tr[data-ticket="arena-w${n}"] .tr-why`);
    expect([why(65), why(57), why(49)]).toEqual(["поручил move-owner", "за ним 1", undefined]);
  });

  // чьё: 13 из 44 вопросов владельца о ходе sbdev за 10–23 дек. — «таска первая попала в прод?»
  it("сделанное слитым запросом — в проде оно или ещё нет; без запроса, снятое и у проекта без прода — ни слова", async () => {
    const said = async (n: number, more: object = {}, prod = true) => {
      reads.clear();
      served((def, r) => (def === "board.get" && r.ticket ? { ticket: { ...r.ticket, ...more } } : def === "book.get" && !prod ? { ...r, prod: undefined } : r));
      const p = open(n), el = await read(".tp-state");
      await waitFor(() => expect(reads.isFetching()).toBe(0));
      const words = [...el.children].map((x) => x.textContent).filter((x) => /проде/.test(x));
      p.unmount();
      vi.restoreAllMocks();
      return words;
    };
    expect([await said(48), await said(49)]).toEqual([["в проде"], ["ещё не в проде"]]);
    expect([await said(49, { merged: undefined }), await said(49, { outcome: "dropped" }), await said(49, {}, false)]).toEqual([[], [], []]);
  });
  it("закрытый: исход и факт на месте, действий нет", async () => {
    open(49);
    await read();
    expect([text(".tp-fate"), text(".tp blockquote"), at(".act")]).toEqual(["сделано 2 ч назад", "число: попаданий при кувырке 38 → 9 из 44", null]);
  });
  // чьё: приёмка 24 дек. — чем кончилось, говорит закрывшая, а вето должно быть куда сказать; прежняя рабочая строка итогом не становится
  it("закрытый словами: сверху они, а не факт машине; возразить — тут же, той, кто закрыла, а нет её — корневой сессии проекта", async () => {
    const m = apiModule.mock!;
    seat("arena");
    seat("judge-boss");
    m.state.projects.find((p) => p.id === "arena")!.root = m.state.sessions["arena@server"].serial;
    const line = (by: string, words: string) => served((def, r) => (def === "board.get" && r.ticket ? { ticket: { ...r.ticket, lines: [{ at: r.ticket.moved - 1, by, text: "на приёмке" }, ...(words ? [{ at: r.ticket.moved, by, text: words }] : []), { at: r.ticket.moved, by, text: "закрыл: сделано", sys: true }] } } : r));
    const say = async (by: string, words: string) => { line(by, words); const page = open(49); await read(); const f = await screen.findByRole("textbox"), said = vi.spyOn(apiModule.api, "call"); fireEvent.change(f, { target: { value: "верните" } }); fireEvent.keyDown(f, { key: "Enter" }); await waitFor(() => expect(said.mock.calls.some(([d]) => (d as { name: string }).name === "message")).toBe(true)); const got = [text(".tp blockquote"), f.getAttribute("aria-label"), said.mock.calls.filter(([d]) => (d as { name: string }).name === "message").map((c) => c[1])]; page.unmount(); vi.restoreAllMocks(); reads.clear(); return got; };
    const head = "[arena-w49 «Кувырок в стену у Лахланна»]\nверните";
    expect(await say("judge-boss@server", "Попаданий вчетверо меньше")).toEqual(["Попаданий вчетверо меньшеjudge-boss, 2 ч", "Сказать judge-boss", [{ to: "judge-boss@server", text: head }]]);
    expect(await say("ушла@server", "Попаданий вчетверо меньше")).toEqual(["Попаданий вчетверо меньшеушла, 2 ч", "Сказать об этом деле", [{ to: "arena@server", text: head }]]);
    expect((await say("judge-boss@server", ""))[0]).toBe("число: попаданий при кувырке 38 → 9 из 44");
  });

  // чьё: приёмка code-front 23 дек. (w979) — пока доски или определение читались, страница говорила неправду о том, чего ждёт тикет
  it.each(["board.get", "workshop.get"])("%s ещё читается — о тикете ничего не сказано; отказало — причина и «Повторить», и оно читает снова", async (name) => {
    let go!: (e?: Error) => void, gate: Promise<Error | undefined> | undefined = new Promise((yes) => (go = yes));
    const call = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o?: any) => { if (def.name === name && !input.ticket && gate) { const no = await gate; if (no) throw no; } return call(def, input, o); }) as never);
    open(59);
    await waitFor(() => expect(at(".pane-head")).toBeTruthy());
    expect(at(".tp")).toBeNull();
    go(new CallError("records_failed", "записи не ответили"));
    await screen.findByText(/Записи флота не ответили/);
    gate = undefined;
    fireEvent.click(button("Повторить"));
    await read();
  });

  // чьё: находки code-front-coder-2, приняты хозяйкой страницы 22 дек. — проект без своего определения обычен, а не сломан
  it.each([["без своего определения", false], ["с определением, где нет ни одной доски", true]])("тикет проекта %s: полосы отказа нет, вопрос говорит, что будет без ответа", async (_what, own) => {
    const t = { id: "sb-w1", board: "human", title: "Продлить домен?", state: "free", since: Date.now(), moved: Date.now(), by: "coder@server", asker: "coder@server", gist: "", term: { at: Date.now() + 60_000, or: "продлеваю на год" } };
    const call = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o?: any) => {
      if (def.name === "workshop.get" && own) return { project: "sb", repo: "acme/roles/sb", commit: "0".repeat(40), at: Date.now(), def: WorkshopDef.parse({ project: "sb" }) };
      if (def.name === "board.get" && input.ticket) return { ticket: { ...t, ready: "", lines: [], machine: "", links: [] } };
      const r: any = await call(def, input, o);
      return def.name === "board.get" ? { boards: r.boards.map((b: any) => ({ ...b, tickets: [t] })) } : r;
    }) as never);
    page(<><FailedBar /><Routes><Route path="/workshop/:project/t/:id" element={<WorkshopTicket />} /></Routes></>, "/workshop/sb/t/sb-w1");
    expect((await read(".ch .hour")).textContent).toContain("продлеваю на год");
    await waitFor(() => expect(reads.isFetching()).toBe(0));
    expect([screen.queryAllByRole("alert"), field().placeholder]).toEqual([[], "Возразить"]);
  });
});

// чьё: page/d-shop, «С работой человек действует на странице сам» и «Договор» → «Действия»; за девять суток до неё — ни одного действия
describe("действия человека", () => {
  it("ответ на вопрос сессии уходит сразу и закрывает его; пока запрос идёт, полоса заперта", async () => {
    const sent = served();
    open(41);
    await read();
    expect([field().placeholder, button("Отправить").disabled]).toEqual(["Возразить", true]);
    type("снять добор");
    fireEvent.click(button("Отправить"));
    expect(field().closest("fieldset")!.disabled).toBe(true);
    await waitFor(() => expect(sent.length).toBe(1));
    expect(sent).toEqual([{ ticket: "arena-w41", do: "add", line: "снять добор" }]);
    await waitFor(() => expect(text(".tp-fate")).toMatch(/^сделано/));
    expect(at(".act")).toBeNull();
  });

  // чьё: слово владельца 24 дек. (w1467); набранное одному делу другим нажатием не стирается
  // чьё: совет о поезде 85 (w1475)
  it("ушёл с тикета, пока ответ летит, и вернулся — поле заперто, второго набранного терять нечего", async () => {
    let free!: () => void;
    const held = new Promise<void>((ok) => (free = ok)), real = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o?: any) => { if (def.name === "board.do") await held; return real(def, input, o); }) as never);
    const first = open(57);
    await read();
    type("сперва дверь");
    fireEvent.click(button("Отправить"));
    first.unmount();
    open(57);
    await read();
    expect([field().value, field().closest("fieldset")!.disabled]).toEqual(["сперва дверь", true]);
    free();
    await waitFor(() => expect([field().value, field().closest("fieldset")!.disabled]).toEqual(["", false]));
  });
  it("«Срочно» набранного слова не трогает", async () => {
    const sent = served();
    open(57);
    await read();
    type("сперва дверь");
    fireEvent.click(button("Срочно"));
    await waitFor(() => expect([sent.length, field().closest("fieldset")!.disabled]).toEqual([1, false]));
    expect(field().value).toBe("сперва дверь");
  });

  // чьё: page/d-shop; факт — коробка 23 дек.: служба считает срок от минуты нажатия, «1d» сдвигал час на 23 часа. Срок вопросу без срока не дать: служба отпустит всех, кто ждёт ответа, и сама закроет вопрос
  it("«Ещё сутки» — только у вопроса со сроком: сдвигает час, вопрос остаётся", async () => {
    const sent = served();
    open(41);
    await read();
    fireEvent.click(button("Ещё сутки"));
    // час вопроса — завтра в 14:00, от полудня это 26 часов: сутки прибавляются к нему, а не к нынешней минуте
    await waitFor(() => expect(sent).toEqual([{ ticket: "arena-w41", do: "add", in: `${(26 + 24) * 60}m`, or: "добор оставлен: акт длиннее, но бой живее" }]));
    await waitFor(() => expect(text(".ch .hour")).toContain("сб 14:00"));
    expect(text(".tp-fate")).toBe("ждёт вас 1 ч");
  });
  it("у вопроса без срока «Ещё сутки» нет: просят ответа, а не возражения", async () => {
    served(asked({ term: undefined }));
    open(41);
    await read();
    expect([screen.queryByRole("button", { name: "Ещё сутки" }), field().placeholder]).toEqual([null, "Ответ — он закроет вопрос"]);
  });

  // чьё: факт — службы, services/src/modules/workshop/action.ts, answered: слово закрывает только вопрос сессии. На рабочем флоте от служб было 10 из 50
  it("дело от службы словом не закрыть: слово — строка к делу, закрывает «Сделано»; набранное становится причиной", async () => {
    const sent = served(asked({ by: ".book", asker: undefined, term: undefined }));
    open(41);
    await read();
    type("проверил сам");
    fireEvent.click(button("Сделано"));
    await waitFor(() => expect(sent.length).toBe(1));
    expect(sent).toEqual([{ ticket: "arena-w41", do: "close", outcome: "done", line: "проверил сам" }]);
  });

  it("тикет в работе: слово уходит сразу и стоит в хронологии, поле пусто; «Срочно» ставит и снимает; «Снять» спрашивает причину, без неё — «не нужно»", async () => {
    const sent = served();
    open(57);
    await read();
    expect(field().placeholder).toBe("Сказать coder-2");
    type("сперва дверь на Валах");
    fireEvent.click(button("Отправить"));
    await waitFor(() => expect(text(".tp-lines li:not(.day)")).toContain("сперва дверь на Валах"));
    expect(field().value).toBe("");
    fireEvent.click(button("Срочно"));
    await waitFor(() => expect(button("Срочно").getAttribute("aria-pressed")).toBe("true"));
    fireEvent.click(button("Снять"));
    // чьё: дела владельца руками, 24 дек. — ждал вопроса «почему», а дело закрылось с чужой причиной
    expect([field().placeholder, document.activeElement === field(), button("Снять").getAttribute("aria-pressed")]).toEqual(["Почему? Можно без причины", true, "true"]);
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(field().placeholder).toBe("Сказать coder-2");
    fireEvent.click(button("Снять"));
    expect(sent).toHaveLength(2);
    fireEvent.click(button("Снять"));
    await waitFor(() => expect(sent).toHaveLength(3));
    expect(sent.map(({ ticket: _t, ...f }) => f)).toEqual([{ do: "add", line: "сперва дверь на Валах" }, { do: "urgent", urgent: true }, { do: "close", outcome: "dropped", line: "не нужно" }]);
    await waitFor(() => expect(text(".tp-fate")).toMatch(/^снято/));
  });

  it("«Снять», причина, Enter — снято с ней", async () => {
    const sent = served();
    open(57);
    await read();
    fireEvent.click(button("Снять"));
    type("оставляем");
    fireEvent.click(button("Отправить"));
    await waitFor(() => expect(sent.map(({ ticket: _t, ...f }) => f)).toEqual([{ do: "close", outcome: "dropped", line: "оставляем" }]));
  });

  // чьё: page/d-shop, «Когда чего-то нет»: тикет закрыли из второй вкладки — отказ словами, набранное остаётся
  it("служба отказала — человеку сказано, что случилось, и набранное цело", async () => {
    let word = "closed";
    served(undefined, () => new CallError(word, "тикет arena-w57 закрыт (сделано): заведите новый — board_do {do: \"post\"}"));
    open(57);
    await read();
    type("сперва дверь");
    for (const [w, say] of [["closed", "Тикет уже закрыт"], ["changed", "Тикет изменился — нажмите ещё раз"], ["no_ticket", "Такого тикета нет"]]) {
      word = w;
      fireEvent.click(button("Сделано"));
      await waitFor(() => expect(refusal()).toBe(say));
      await waitFor(() => expect(field().closest("fieldset")!.disabled).toBe(false));
      expect(field().value).toBe("сперва дверь");
    }
  });
});

// чьё: page/d-shop — «ночью день по Гринвичу другой»: час в словах сессий переводится вместе с датой
describe("слова сессий глазами человека", () => {
  const show = (text: string) => render(<MemoryRouter><Words text={text} /></MemoryRouter>).container;
  const says = (at: number, day?: boolean) => { const d = new Date(at), two = (n: number) => String(n).padStart(2, "0"); return `${day ? `${dayOf(at)} ` : ""}${two(d.getHours())}:${two(d.getMinutes())}`; };

  it("час — местный, запрос, тикет и адрес нажимаются; точка в конце — не часть адреса", () => {
    const el = show("Жду до 2026-12-10 22:30 UTC: acme/site#612, потом arena-w57 и https://example.com/a/.");
    expect(el.textContent).toBe(`Жду до ${says(Date.UTC(2026, 11, 10, 22, 30), true)}: № 612, потом w57 и example.com/a.`);
    expect([...el.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["https://github.com/acme/site/pull/612", "/workshop/arena/t/arena-w57", "https://example.com/a/"]);
  });
  // чьё: приёмка code-front 23 дек. — «через 10 мин 14:30 UTC» читалось как «10 ноября»
  it("дата — только с месяцем: «10 мин» перед часом остаётся словами; 31 декабря ночью — уже 1 января", () => {
    expect(show("через 10 мин 14:30 UTC").textContent).toBe(`через 10 мин ${says(Date.UTC(2026, 11, 10, 14, 30))}`);
    expect(show("выложу 31 декабря 22:30 UTC").textContent).toBe(`выложу ${says(Date.UTC(2026, 11, 31, 22, 30), true)}`);
    expect(show("https://example.com/2026-12-10T22:30Z").querySelector("a")!.getAttribute("href")).toBe("https://example.com/2026-12-10T22:30Z");
    expect(show("5 мая, 09:00 UTC").textContent).toBe(says(Date.UTC(2026, 4, 5, 9), true));
  });
});
