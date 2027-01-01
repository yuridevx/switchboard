/// <reference types="node" />
// Сценарии плана тестов страницы — разговор: шаг отката, очистка, машина без связи, отложенный ответ на вопрос.
import { answer, CallError, CHATGPT, CLAUDE, GEMINI, isRecord, KIMI, sessionHistory, sessionRewind, sessionWatch, type TalkRecord, visible } from "@sb/protocol";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act as flush, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { done, type Ev, peer, reply, say, seated, text } from "../mock/convo.ts";
import type { Mock } from "../mock/fleet.ts";
import { Steps } from "../lib/Page.tsx";
import { AskCard } from "./Ask.tsx";
import { Conversation } from "./Conversation.tsx";
import { fleetDown, fleetUp, refusal } from "../test-fleet.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

let mock: Mock;
// экран — тот же путь; чистку «?do=» из адреса делает оболочка по настоящему адресу окна — её держит живой сценарий live-talk
const At = () => <output data-testid="at">{useLocation().pathname}</output>;
function talkAt(callsign: string, extra?: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MantineProvider><QueryClientProvider client={qc}><MemoryRouter initialEntries={[`/work/${callsign}`]}>
      <At /><Steps />{extra}
      <Routes><Route path="/work/:c" element={<Conversation callsign={callsign} />} /></Routes>
    </MemoryRouter></QueryClientProvider></MantineProvider>,
  );
}
// разговор из мока: waitFor двигает часы теста, пока не придёт ответ
const history = (c: string) => waitFor(async () => (await apiModule.api.call(sessionHistory, { to: c, limit: 200 })).records);
const box = () => screen.getByLabelText<HTMLTextAreaElement>("Сообщение сессии");
/** Открыть шаг отката у последнего сообщения человека в ленте. */
async function openRewind() {
  const links = await screen.findAllByRole("button", { name: /^Откатить сюда/ });
  fireEvent.click(links.at(-1)!);
  await screen.findByRole("radiogroup", { name: "Что откатить" });
}
/** Подменить ответ на session.rewind: пробу (dry) или сам откат; остальное идёт в мок. */
function stubRewind(on: "dry" | "real", reply: () => unknown) {
  const real = apiModule.api.call.bind(apiModule.api);
  return vi.spyOn(apiModule.api, "call").mockImplementation(((def: any, input: any) => (def === sessionRewind && !!input.dry === (on === "dry") ? Promise.resolve().then(reply) : real(def, input))) as never);
}

beforeEach(async () => void (mock = await fleetUp("sample")));
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

describe("шаг отката", () => {
  it("1 · откат идёт в том же окне: адрес прежний, записей после выбранного сообщения нет, в ленте строка отката, текст — в поле ввода", async () => {
    // источник: слово пользователя «тут важно чтобы то же окно откатилось до сообщения»
    talkAt("docs@laptop");
    const before = await history("docs@laptop");
    await openRewind();
    await screen.findByText(/Из разговора уйдёт ходов/);
    fireEvent.click(screen.getByRole("button", { name: "Откатить" }));
    await waitFor(() => expect(screen.queryByRole("radiogroup", { name: "Что откатить" })).toBeNull());
    await waitFor(() => expect(screen.getByTestId("at").textContent).toBe("/work/docs@laptop"));
    await waitFor(() => expect(box().value.length).toBeGreaterThan(0));
    const after = await history("docs@laptop");
    expect(after.length).toBeLessThan(before.length);
    // текст вернувшегося сообщения в разговоре больше не стоит: оно и всё после него ушло
    expect(after.some((r) => r.kind === "in" && r.text === box().value)).toBe(false);
    // откат — отметка разговора: записи после выбранного сообщения скрыты ею, сама отметка — последняя запись
    expect(after.at(-1)).toMatchObject({ kind: "mark", what: "open", upto: after.at(-2)!.seq });
    await waitFor(() => expect(screen.getByText(/^Откат к «/)).toBeTruthy());
  });

  it("2 · шаг показывает, что уйдёт, до нажатия: текст сообщения, число записей, при «Разговор и файлы» — файлы и строки; разговор цел", async () => {
    // источник: слово пользователя «видеть превью»
    talkAt("docs@laptop");
    const before = (await history("docs@laptop")).length;
    await openRewind();
    const cut = await screen.findByText(/Из разговора уйдёт ходов/);
    expect(Number(within(cut).getByText(/^\d+$/).textContent)).toBeGreaterThan(0);
    expect(screen.queryByText("src/components/Header.tsx")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Разговор и файлы" }));
    expect(await screen.findByText("src/components/Header.tsx")).toBeTruthy();
    expect(screen.getByText("+41")).toBeTruthy();
    expect(screen.getByText("−17")).toBeTruthy();
    expect((await history("docs@laptop")).length).toBe(before);
  });

  it("3 · вариантов два — «Только разговор» и «Разговор и файлы»; «только файлы» нет", async () => {
    // источник: слово пользователя «Вариант “только файлы” … убрать»
    talkAt("docs@laptop");
    await openRewind();
    const group = screen.getByRole("radiogroup", { name: "Что откатить" });
    expect(within(group).getAllByRole("radio").map((r) => (r as HTMLInputElement).labels?.[0]?.textContent ?? r.getAttribute("aria-label"))).toEqual(["Только разговор", "Разговор и файлы"]);
  });

  it("4 · «Разговор и файлы»: откат уходит с files: true, строка отката в ленте называет число возвращённых файлов", async () => {
    // источник: слово пользователя «откатить файл и чат»
    talkAt("docs@laptop");
    await openRewind();
    await screen.findByText(/Из разговора уйдёт ходов/);
    const spy = vi.spyOn(apiModule.api, "call");
    fireEvent.click(screen.getByRole("radio", { name: "Разговор и файлы" }));
    await screen.findByText("src/components/Header.tsx");
    fireEvent.click(screen.getByRole("button", { name: "Откатить" }));
    await waitFor(() => expect(screen.getByText(/файлы возвращены: 3/)).toBeTruthy());
    const sent = spy.mock.calls.filter(([def, input]) => def === sessionRewind && !input.dry).map(([, input]) => input);
    expect(sent).toMatchObject([{ to: "docs@laptop", files: true }]);
    await waitFor(() => expect(screen.getByTestId("at").textContent).toBe("/work/docs@laptop"));
  });

  it("5 · откат посреди хода предупреждает, что ход прервётся; у свободной сессии строки нет", async () => {
    // источник: дизайн отката, находка критика принята
    talkAt("site@laptop");
    await openRewind();
    await screen.findByText(/Из разговора уйдёт ходов/);
    expect(screen.getByText("Текущий ход прервётся")).toBeTruthy();
    cleanup();
    talkAt("docs@laptop");
    await openRewind();
    await screen.findByText(/Из разговора уйдёт ходов/);
    expect(screen.queryByText("Текущий ход прервётся")).toBeNull();
  });

  it("6 · снимка файлов нет — вариант «Разговор и файлы» недоступен, причина названа", async () => {
    // источник: устав «система ловит»: отказать и назвать причину
    stubRewind("dry", () => ({ gone: 3, text: "проверь ссылки", nofiles: "снимка файлов у этого сообщения нет" }));
    talkAt("docs@laptop");
    await openRewind();
    expect(await screen.findByText("Файлы к этому сообщению не вернуть: снимка файлов у этого сообщения нет")).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>("radio", { name: "Разговор и файлы" }).disabled).toBe(true);
    expect(screen.getByRole<HTMLInputElement>("radio", { name: "Только разговор" }).disabled).toBe(false);
  });

  it("6а · показ ещё грузится — «Разговор и файлы» не выбрать: иначе «Откатить» получила бы полный отказ; пришёл — можно, если файлы вернутся", async () => {
    // источник: факт — машина отказывает откату с файлами целиком, если снимка файлов нет (host/src/core/sessions.ts, rewind)
    const both = () => screen.getByRole<HTMLInputElement>("radio", { name: "Разговор и файлы" }), talk = () => screen.getByRole<HTMLInputElement>("radio", { name: "Только разговор" });
    for (const nofiles of ["снимка файлов нет", undefined]) {
      let come!: (r: object) => void;
      const spy = stubRewind("dry", () => new Promise((r) => (come = r)));
      talkAt("docs@laptop");
      await openRewind();
      expect([both().disabled, talk().checked, screen.getByRole<HTMLButtonElement>("button", { name: "Откатить" }).disabled]).toEqual([true, true, true]);
      flush(() => come({ gone: 3, text: "проверь ссылки", ...(nofiles ? { nofiles } : { files: [] }) }));
      await screen.findByText(/Из разговора уйдёт ходов/);
      expect([both().disabled, talk().checked]).toEqual([!!nofiles, true]);
      cleanup();
      spy.mockRestore();
    }
  });

  it("7 · откат отклонён — шаг остаётся открытым, разговор и поле ввода прежние", async () => {
    // источник: чьё: код (act вернул пусто — onDone не зовётся)
    talkAt("docs@laptop");
    const before = (await history("docs@laptop")).length;
    await openRewind();
    await screen.findByText(/Из разговора уйдёт ходов/);
    const spy = stubRewind("real", () => { throw new CallError("busy", "ход не прервался за 30 с"); });
    fireEvent.click(screen.getByRole("button", { name: "Откатить" }));
    // барьер: отказ отката дошёл до страницы
    const rewound = spy.mock.calls.findIndex(([def, input]) => def === sessionRewind && !(input as { dry?: boolean }).dry);
    await flush(() => (spy.mock.results[rewound].value as Promise<unknown>).catch(() => undefined));
    expect(screen.getByRole("radiogroup", { name: "Что откатить" })).toBeTruthy();
    expect(box().value).toBe("");
    expect((await history("docs@laptop")).length).toBe(before);
  });

  it("7а · откатить нельзя — в форме одна фраза машины: что случилось и что делать; «Откатить» не нажать", async () => {
    // источник: слово code-front 23 дек. (w1024); дев-флот: форма отвечала «Не найдено: session.rewind имя: сообщения 235075ec-… среди начал его ходов нет»
    const why = "Codex режет разговор только по началу хода, а этим сообщением ход не начат: выберите то, с которого он начался";
    stubRewind("dry", () => { throw new CallError("not_found", why); });
    talkAt("docs@laptop");
    await openRewind();
    expect(await screen.findByText(why)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Откатить" }).disabled).toBe(true);
  });

  it("7б · ход кончился — открытая форма спрашивает снова: отказ «дождитесь конца хода» сменяется показом", async () => {
    // источник: факт — Gemini посреди хода отказывает (host/src/core/engine/agy.ts), дев-флот 23 дек.
    const wait = "Gemini находит место в разговоре только между ходами: дождитесь конца хода или остановите его";
    let going = true;
    stubRewind("dry", () => { if (going) throw new CallError("not_supported", wait); return { gone: 3 }; });
    talkAt("site@laptop");
    await openRewind();
    await screen.findByText(wait);
    going = false;
    flush(() => mock.setRow("site@laptop", { state: "idle", ask: null }));
    await screen.findByText(/Из разговора уйдёт ходов/);
    expect(screen.queryByText(wait)).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Откатить" }).disabled).toBe(false);
  });

  // источник: факт — Gemini и Codex режут память по началу хода (host/src/core/engine: agy.ts, codex-turns.ts); отказ у человека 24 дек. 2026
  it.each([[GEMINI, false], [CHATGPT, false], [CLAUDE, true], [KIMI, true]])("7д · аккаунт %s: у сообщений, начавших ход, «Откатить сюда» есть; у взятых посреди хода — %s", async (key, mid) => {
    const c = "docs@laptop", T = Date.now() - 60_000, ends = (stop: "interrupted" | "error"): Ev => ({ kind: "end", stop, at: T });
    const talk: Ev[] = [
      say("начало 1", T), reply([text("берусь")], T), say("вставка 1", T), peer("site@laptop", "вставка 2", T), reply([text("учёл")], T), done(T, 1),
      peer("site@laptop", "начало 2", T), say("вставка 3", T), ends("interrupted"),
      say("начало 3", T), ends("error"),
      // ход без сообщения: модель заговорила сама — кончилась фоновая работа
      reply([text("сборка готова")], T), say("вставка 4", T), done(T, 1),
      // процесс сменился посреди хода: конца у хода нет, а следующее сообщение начинает новый
      say("начало 4", T), { kind: "mark", what: "open", harness: "agy", way: "history", at: T }, say("начало 5", T), reply([text("идёт")], T), say("вставка 5", T),
    ];
    const records = seated(talk, c).filter(isRecord) as TalkRecord[], real = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation(((def: any, input: any, o: any) => (def === sessionHistory ? Promise.resolve({ talk: `talk-${c}`, records: visible(records), cut: false }) : def === sessionWatch ? Promise.resolve({ seq: records.length }) : real(def, input, o))) as never);
    mock.setRow(c, { spec: { ...mock.state.sessions[c]!.spec, key } });
    talkAt(c);
    await screen.findByText("вставка 5");
    const at = (word: string) => [...document.querySelectorAll(".me, .pcard")].filter((x) => within(x as HTMLElement).queryByRole("button", { name: word })).map((x) => /(начало|вставка) \d/.exec(x.textContent!)![0]);
    const all = records.flatMap((r) => (r.kind === "in" ? [r.text] : []));
    expect(at("Откатить сюда")).toEqual(mid ? all : all.filter((w) => w.startsWith("начало")));
    expect(at("Форк отсюда")).toEqual(all);
  });

  it("7г · откат нажат, сессия поднимается заново — в форме прежний показ, а не отказ: новой пробы у неё не спрашивают", async () => {
    // источник: факт — дев-флот 23 дек.: после «Откатить» форма 440 мс показывала «session.rewind …: сессия starting», хотя откат шёл
    let dry = 0, done!: (r: object) => void;
    const real = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any) => {
      if (def !== sessionRewind) return real(def, input);
      if (!input.dry) return new Promise((r) => (done = r));
      if (dry++) throw new CallError("stopped", "сессия starting");
      return { gone: 3 };
    }) as never);
    talkAt("docs@laptop");
    await openRewind();
    await screen.findByText(/Из разговора уйдёт ходов/);
    fireEvent.click(screen.getByRole("button", { name: "Откатить" }));
    await flush(() => mock.setRow("docs@laptop", { state: "starting" }));
    expect([dry, !!screen.queryByText(/Из разговора уйдёт ходов/), screen.queryByText(/starting/)]).toEqual([1, true, null]);
    await flush(() => done({ gone: 3 }));
    await waitFor(() => expect(screen.queryByRole("radiogroup", { name: "Что откатить" })).toBeNull());
  });

  it("7в · форму открыли снова — прежнего счёта в ней нет: пока ответ не пришёл, «Откатить» не нажать", async () => {
    // источник: факт — после ещё одного хода форма показывала прежнее число ходов из кэша чтений (дев-флот 23 дек.)
    const come: Array<(r: object) => void> = [];
    stubRewind("dry", () => new Promise((r) => come.push(r)));
    talkAt("docs@laptop");
    await openRewind();
    flush(() => come[0]({ gone: 1 }));
    await screen.findByText(/Из разговора уйдёт ходов/);
    fireEvent.click(screen.getByRole("button", { name: "Отмена" }));
    await openRewind();
    expect(screen.queryByText(/Из разговора уйдёт ходов/)).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Откатить" }).disabled).toBe(true);
    flush(() => come[1]({ gone: 2 }));
    expect((await screen.findByText(/Из разговора уйдёт ходов/)).textContent).toContain("ходов: 2");
  });
});

describe("ряд под полем ввода", () => {
  it("8 · «Очистить» — страница подтверждения; до подтверждения разговор цел, после — в ленте «Разговор очищен»", async () => {
    // источник: слово пользователя «возможностью очистить»; подтверждение страницей — «против попапов»
    talkAt("docs@laptop");
    const before = (await history("docs@laptop")).length;
    fireEvent.click(await screen.findByRole("button", { name: "Очистить" }));
    const head = await screen.findByRole("heading", { name: "Очистить разговор docs@laptop?" });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect((await history("docs@laptop")).length).toBe(before);
    const step = head.closest("section") ?? document.body;
    fireEvent.click(within(step).getByRole("button", { name: /^Очистить/ }));
    await waitFor(() => expect(screen.getByText("Разговор очищен")).toBeTruthy());
  });

  it("9 · машина без связи — поля ввода нет, «Инспектор» и «Ещё» на месте", async () => {
    // источник: чьё: код
    talkAt("crawler@base2");
    const acts = await screen.findByRole("group", { name: "Действия" });
    expect(screen.queryByLabelText("Сообщение сессии")).toBeNull();
    for (const name of ["Инспектор", "Ещё"]) expect(within(acts).getByRole("button", { name })).toBeTruthy();
    expect(screen.getByText(/без связи с/)).toBeTruthy();
  });
});

describe("карточка вопроса", () => {
  it("12 · вопросы сессии стоят карточками в прокрутке ленты, а не над полем ввода", async () => {
    // источник: слово пользователя «вопросы должны быть карточками чата… раньше вылазило за экран без скролла»; высоту держит живой сценарий
    talkAt("survey@laptop");
    await waitFor(() => expect(document.querySelectorAll(".feed .askcard").length).toBeGreaterThan(1));
    expect(document.querySelectorAll(".dock .askcard")).toHaveLength(0);
  });

  it("13 · на вопрос уже ответили в другом месте — отказ словом на странице", async () => {
    // источник: устав «первый ответ выигрывает», «ошибки — словами»
    const real = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation(((def: any, input: any) => (def === answer ? Promise.reject(new CallError("already_answered", "на вопрос ответил phone~yuri")) : real(def, input))) as never);
    const ask = mock.state.sessions["site-tests@laptop"].ask!;
    render(<MantineProvider><AskCard callsign="site-tests@laptop" ask={ask} /></MantineProvider>);
    fireEvent.click(screen.getByRole("button", { name: /^main/ }));
    await waitFor(() => expect(refusal()).toMatch(/^Ответ не ушёл: .*на вопрос ответил phone~yuri/));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /^main/ }).disabled).toBe(false);
  });

  // чьё: слово владельца 24 дек. (w1467) — нажатие уходит сразу, без пяти секунд и без уведомления с отменой
  it("10 · ответ уходит сразу и один раз; пока вопрос стоит, второй раз не нажать; следующий вопрос — с кнопками", async () => {
    const spy = vi.spyOn(apiModule.api, "call"), answers = () => spy.mock.calls.filter(([def]) => (def as { name: string }).name === "answer").map(([, input]) => input);
    const ask = mock.state.sessions["site-tests@laptop"].ask!, card = (id: string) => <MantineProvider><AskCard callsign="site-tests@laptop" ask={{ ...ask, id }} /></MantineProvider>;
    const view = render(card(ask.id));
    fireEvent.click(screen.getByRole("button", { name: /^main/ }));
    expect([answers(), screen.queryByRole("button")]).toEqual([[expect.objectContaining({ to: "site-tests@laptop", ask: ask.id })], null]);
    view.rerender(card("next"));
    expect(screen.getByRole("button", { name: /^main/ })).toBeTruthy();
  });
});
