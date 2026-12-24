// Лента глазами человека: не прыгает, не мелькает и не молчит. Случаи — из замера страницы в браузере (прыжки, лишнее, молчание).
import { type Frame, type Live, message, sessionCall, sessionHistory, type TalkRecord } from "@sb/protocol";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { Route, Routes, useNavigate, useParams } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { fold, type View } from "../chat/fold.ts";
import { type Ev, reply, say, seated, text } from "../mock/convo.ts";
import type { Mock } from "../mock/fleet.ts";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";
import { type Anchor, mark, toEnd } from "./anchor.ts";
import { Conversation } from "./Conversation.tsx";
import { Rows, Tail } from "./Feed.tsx";
import { Md } from "./Md.tsx";
import { useTalks } from "./talk.ts";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});
const C = "design@anya-pc", OTHER = "backup@base2", T = 1_800_000_000_000;
const folded = (...e: Ev[]): View => fold(seated(e, C));
const delta = (part: "text" | "think", words: string): Live => ({ t: "delta", part, text: words });

// Стоит первым в файле: проверяется самый первый показ.
// чьё: замер 23 дек. — первый разговор рисовался текстом и через кадр перерисовывался разметкой: лента прыгала на 54–107 точек
it("разметка уже здесь — первый же показ размечен", async () => {
  await import("./Markdown.tsx");
  render(<MantineProvider env="test"><Md text="**готово**" /></MantineProvider>);
  expect(document.querySelector("strong")?.textContent).toBe("готово");
  cleanup();
});

describe("низ ленты", () => {
  // чьё: замер 23 дек. — у низа лента съезжала вниз на высоту каждой ушедшей строки: «Сжимаю», карточка вопроса, блок «Идут сейчас», «уходит…»
  it("внизу что-то ушло — прочитанное не едет вниз; место занимает следующее; без якоря столбец по содержимому", () => {
    const VIEW = 600, TOP = 100, box = document.createElement("div"), rows = document.createElement("div"), h = new Map<Element, number>();
    const add = (height: number) => { const el = document.createElement("div"); h.set(el, height); rows.append(el); return el; };
    const tall = () => Math.max([...rows.children].reduce((n, el) => n + h.get(el)!, 0), parseFloat(rows.style.minHeight) || 0);
    let scroll = 0;
    const at = () => (scroll = Math.max(0, Math.min(scroll, tall() - VIEW)));
    Object.defineProperties(box, { scrollTop: { get: at, set: (v: number) => void ((scroll = v), at()) }, scrollHeight: { get: tall }, clientHeight: { get: () => VIEW } });
    document.body.append(box);
    box.append(rows);
    box.getBoundingClientRect = () => ({ top: TOP }) as DOMRect;
    rows.getBoundingClientRect = () => ({ top: TOP - at() }) as DOMRect;
    const top = (el: Element) => [...rows.children].slice(0, [...rows.children].indexOf(el)).reduce((n, x) => n + h.get(x)!, TOP - at());
    for (let i = 0; i < 20; i++) { const el = add(100); el.getBoundingClientRect = () => ({ top: top(el), bottom: top(el) + h.get(el)! }) as DOMRect; }
    const card = add(230), seen = rows.children[17];
    toEnd(box, rows, null);
    let a: Anchor = mark(box, rows)!;
    const was = top(seen);
    card.remove();
    toEnd(box, rows, a);
    expect(top(seen)).toBe(was);
    a = mark(box, rows)!;
    // следующее встаёт на пустое место: пока оно не занято, никто не двигается
    add(130);
    toEnd(box, rows, a);
    expect(top(seen)).toBe(was);
    a = mark(box, rows)!;
    add(150);
    toEnd(box, rows, a);
    expect(top(seen)).toBe(was - 50);
    toEnd(box, rows, null);
    expect(rows.style.minHeight).toBe("");
  });
});

describe("размышление и печать", () => {
  const draw = (v: View) => render(<MantineProvider env="test"><Rows rows={v.rows} view={v} /><Tail view={v} /></MantineProvider>);
  const said = () => document.body.textContent.match(/Размышляет…/g)?.length ?? 0;
  afterEach(cleanup);

  // чьё: замер 23 дек. — харнес шлёт и слова размышления, и счёт его токенов: «Размышляет…» стояло дважды
  it("«Размышляет…» — одна строка, со счётом токенов; пошёл ответ — её больше нет", () => {
    const thinking: Ev[] = [say("Проверь", T), { t: "status", thinking: 120 }];
    const { unmount } = draw(folded(...thinking));
    expect(said()).toBe(1);
    unmount();
    const both = draw(folded(...thinking, delta("think", "Надо понять"), { t: "status", thinking: 2400 }));
    expect(said()).toBe(1);
    expect(document.body.textContent).toMatch(/Размышляет… 2/);
    both.unmount();
    draw(folded(...thinking, delta("think", "Надо понять"), { t: "status", thinking: 2400 }, delta("text", "Смотрю")));
    expect(said()).toBe(0);
    expect(document.body.textContent).toContain("Надо понять");
  });

  // чьё: замер 23 дек. — шапка таблицы 120 мс стояла палками и сменялась таблицей
  it("таблица печатается строками: палок человек не видит", async () => {
    await import("./Markdown.tsx");
    const table = "Итог:\n\n| Место | Было |\n|---|---|\n| http.ts | нет |\n";
    for (let n = 8; n <= table.length; n++) {
      const { unmount } = draw(folded(say("Проверь", T), delta("text", table.slice(0, n))));
      expect(document.body.textContent, table.slice(0, n)).not.toContain("|");
      unmount();
    }
    // запись ответа — целиком
    draw(folded(say("Проверь", T), delta("text", table), reply([text(table)], T)));
    expect(document.querySelectorAll("td")).toHaveLength(2);
  });
});

// чьё: замер 23 дек. — вопрос стоял в ленте дважды: раскрытой строкой вызова и карточкой под ней
it("вопрос человеку стоит в ленте один раз — карточкой; строка вызова говорит, чем кончилось", () => {
  const q = { id: "q1", kind: "question", text: "Какую ветку?", options: [{ label: "main" }, { label: "release" }] };
  const call: Ev[] = [say("Выложи", T), reply([{ t: "call", id: "q1", tool: "AskUserQuestion", kind: "ask", input: { questions: [{ question: "Какую ветку?", options: q.options }] } }], T)];
  const draw = (v: View) => { render(<MantineProvider env="test"><Rows rows={v.rows} view={v} /></MantineProvider>); return [document.querySelectorAll(".tool-body").length, document.querySelector(".tool")!.textContent]; };
  expect(draw(folded(...call))).toEqual([0, expect.stringContaining("ждёт ответа")]);
  cleanup();
  expect(draw(folded(...call, { kind: "mark", what: "answer", id: "q1", by: "pult~yuri@example.com", asked: { q, answer: "release" }, at: T }))).toEqual([0, expect.stringContaining("отвечено: release")]);
  expect(document.querySelectorAll(".askcard")).toHaveLength(1);
  cleanup();
});

describe("сообщение, которого сессия ещё не взяла", () => {
  const words = (v: View) => v.rows.map((r) => (r.k === "me" ? r.text : r.k === "reply" ? r.parts.map((p) => ("text" in p ? p.text : "")).join("") : r.k));
  // чьё: замер 23 дек. — ждущее стояло посреди ответа, а взятое перескакивало в конец: строки над ним съезжали
  it("стоит в конце ленты, под всем, что сказано после отправки; снятое остаётся там, где сняли", () => {
    const base: Ev[] = [say("Начни", T), reply([text("Работаю")], T), { t: "queue", id: "m9", status: "queued", text: "И подвал" }, reply([text("Дальше")], T)];
    expect(words(folded(...base))).toEqual(["Начни", "Работаю", "Дальше", "И подвал"]);
    expect(words(folded(...base, say("И подвал", T, { id: "m9" }), reply([text("Взялся")], T)))).toEqual(["Начни", "Работаю", "Дальше", "И подвал", "Взялся"]);
    expect(words(folded(...base, { t: "queue", id: "m9", status: "cancelled" }, reply([text("Ещё")], T)))).toEqual(["Начни", "Работаю", "Дальше", "И подвал", "Ещё"]);
    // своя строка страницы и кусок очереди об одном сообщении — одна строка: раскрытое и место не теряются
    const mine = fold([...seated(base.slice(0, 2), C), { local: "m9", text: "И подвал", state: "sending" }]).rows.at(-1)!.key;
    expect(folded(...base).rows.at(-1)!.key).toBe(mine);
  });
});

describe("разговор живёт, пока открыта страница", () => {
  let mock: Mock, calls: Array<{ name: string; input: any }>, fails: (name: string) => boolean, slow: (name: string) => Promise<unknown> | undefined;
  beforeEach(async () => {
    mock = await fleetUp("sample");
    [calls, fails, slow] = [[], () => false, () => undefined];
    const call = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o: any) => {
      calls.push({ name: def.name, input });
      await slow(def.name);
      if (fails(def.name)) throw new Error("связь пропала");
      return call(def, input, o);
    }) as never);
  });
  afterEach(() => (fleetDown(), vi.restoreAllMocks()));
  const Talk = () => <Conversation callsign={useParams().c!} />;
  const To = () => { const go = useNavigate(); return <>{[C, OTHER].map((c) => <button key={c} onClick={() => void go(`/work/${c}`)}>к {c}</button>)}</>; };
  const open = () => page(<><To /><Routes><Route path="/work/:c" element={<Talk />} /></Routes></>, `/work/${C}`);
  const to = (c: string) => fireEvent.click(screen.getByText(`к ${c}`));
  const feed = () => document.querySelector(".feed-in")!.textContent;
  const watched = (n: number) => waitFor(() => expect(calls.filter((x) => x.name === "session.watch" && x.input.to === C)).toHaveLength(n));

  // чьё: замер 23 дек. — каждое возвращение к сессии начиналось с пустой ленты и знака загрузки
  it("ушёл к другой сессии и вернулся — лента на месте в тот же миг, история заново не читается; новое дочитано", async () => {
    open();
    await screen.findByText(/Оба варианта лежат рядом/);
    await watched(1);
    to(OTHER);
    await screen.findByText(/Копии за 7 ночей/);
    mock.pastTurn(C, 0, "Пока меня не было", "Ответ без меня");
    calls.length = 0;
    to(C);
    expect(feed()).toContain("Оба варианта лежат рядом");
    await screen.findByText("Ответ без меня");
    // спрошено только то, что было после последней прочитанной записи
    expect(calls.filter((x) => x.name === sessionHistory.name && x.input.after === undefined)).toEqual([]);
  });

  // чьё: замер 23 дек. — «не ушло» пропадало вместе с экраном: человек вернулся, а сообщения нет нигде
  it("не ушло, а человек сходил к другой сессии — сообщение ждёт его с «Отправить ещё раз», и оно работает", async () => {
    open();
    await screen.findByText(/Оба варианта лежат рядом/);
    await watched(1);
    fails = (name) => name === message.name;
    const box = screen.getByLabelText("Сообщение сессии");
    fireEvent.change(box, { target: { value: "Не потеряй меня" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await screen.findByText("Отправить ещё раз");
    to(OTHER);
    await screen.findByText(/Копии за 7 ночей/);
    to(C);
    fails = () => false;
    fireEvent.click(await screen.findByText("Отправить ещё раз"));
    await waitFor(() => expect(document.querySelector('.me[data-state="lost"]')).toBeNull());
    expect(feed()).toContain("Не потеряй меня");
  });

  // чьё: слово code-front 23 дек. — страница открыта сутками: прочитанное копилось бы без предела
  it("держит десять последних разговоров; неушедшее не бросает никогда", async () => {
    open();
    await screen.findByText(/Оба варианта лежат рядом/);
    await watched(1);
    const own = Object.keys(useTalks.getState())[0], held = useTalks.getState()[own];
    const old = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`t${i}`, i ? held : { ...held, events: [{ local: "l1", text: "не ушло", state: "lost" as const }] }]));
    act(() => useTalks.setState({ ...old, [own]: held }, true));
    to(OTHER);
    await screen.findByText(/Копии за 7 ночей/);
    const kept = Object.keys(useTalks.getState());
    expect([kept.length, kept.slice(0, 2), kept.at(-2)]).toEqual([11, ["t0", "t4"], own]);
  });

  // чьё: замер 23 дек. — машина моргнула связью: лента дважды собиралась заново с пустого места
  it("машина ушла со связи и вернулась — лента не пустеет ни на кадр", async () => {
    open();
    await screen.findByText(/Оба варианта лежат рядом/);
    await watched(1);
    const empty: string[] = [], seen = new MutationObserver(() => { if (!feed().includes("Оба варианта лежат рядом")) empty.push(feed().slice(0, 60)); });
    seen.observe(document.querySelector(".feed-in")!, { childList: true, subtree: true });
    for (const on of [false, true]) await act(async () => { mock.setMachineOnline("anya-pc", on); await vi.advanceTimersByTimeAsync(1000); });
    await watched(2);
    seen.disconnect();
    expect(empty).toEqual([]);
  });

  // чьё: замер 23 дек. — связь вернулась посреди ответа: прочитанные слова исчезали, печать шла с середины
  it("связь оборвалась посреди ответа — напечатанное остаётся; пришла запись — стоит она", async () => {
    let push!: (f: Frame) => void, state!: (s: "closed" | "open") => void;
    const wire = mock.transport.open.bind(mock.transport);
    vi.spyOn(mock.transport, "open").mockImplementation((role, o) => (role === "watch" && ((push = o.onFrame), (state = (s) => o.onState?.(s))), wire(role, o)));
    open();
    await screen.findByText(/Оба варианта лежат рядом/);
    await watched(1);
    const seq = Math.max(...((await act(async () => { const p = mock.transport.call({ id: "x", type: "session.history", to: C, limit: 200 }); await vi.advanceTimersByTimeAsync(1000); return p; })).result as { records: TalkRecord[] }).records.map((r) => r.seq));
    await act(async () => { push({ type: "session.events", callsign: C, seq, events: [delta("text", "Начинаю долгую работу")] }); await vi.advanceTimersByTimeAsync(50); });
    expect(feed()).toContain("Начинаю долгую работу");
    await act(async () => { state("closed"); state("open"); await vi.advanceTimersByTimeAsync(1000); });
    await watched(2);
    expect(feed()).toContain("Начинаю долгую работу");
    mock.feed(C, [reply([text("Начинаю долгую работу, она готова")], T)]);
    await screen.findByText("Начинаю долгую работу, она готова");
    expect(feed().match(/Начинаю долгую работу/g)).toHaveLength(1);
  });

  // чьё: замер 23 дек. — на медленной связи нажатие «сжать» и «Прервать» полсекунды ничего не меняло на экране
  it("нажал — видно сразу: кнопка неактивна, пока машина не ответила", async () => {
    mock.setRow(C, { state: "busy" });
    open();
    let go!: () => void;
    slow = (name) => (name === sessionCall.name ? new Promise<void>((r) => (go = r)) : undefined);
    for (const name of ["Прервать ход", /Контекст .*сжать/, "Перезапустить сессию"]) {
      const button = await screen.findByLabelText<HTMLButtonElement>(name);
      fireEvent.click(button);
      expect(button.disabled, String(name)).toBe(true);
      await act(async () => { go(); await vi.advanceTimersByTimeAsync(200); });
      if (name === "Прервать ход") act(() => mock.setRow(C, { state: "busy" }));
    }
  });
});
