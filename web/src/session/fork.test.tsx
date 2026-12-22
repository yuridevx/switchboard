/// <reference types="node" />
// «Форк отсюда» в ленте сессии: у полученного сообщения, у готового ответа и «Форк сессии» в меню «Ещё» — одно нажатие открывает
// новую сессию с копией разговора. Источник свойств — закреплённые секции дизайна «Форк сессии у сообщения» (слово владельца 11 дек.).
import { message, sessionHistory, sessionOpen, type TalkRecord } from "@sb/protocol";
import { MantineProvider } from "@mantine/core";
import { Notifications } from "@mantine/notifications";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation, useNavigate, useParams } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { usePending } from "../common.tsx";
import type { Mock } from "../mock/fleet.ts";
import { Steps } from "../shell/Page.tsx";
import { useFleet } from "../store/fleet.ts";
import { Conversation } from "./Conversation.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

let mock: Mock;
let link: { close(): void };
// разговор короткий: два сообщения и два ответа — образец «docs» с рамками сайтов рисуется дороже самих проверок
const SRC = "arch@laptop";
const At = () => <output data-testid="at">{useLocation().pathname}</output>;
const Talk = () => <Conversation callsign={useParams().c!} />;
const Back = () => { const go = useNavigate(); return <button onClick={() => void go(-1)}>Назад</button>; };
function open() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MantineProvider><Notifications /><QueryClientProvider client={qc}><MemoryRouter initialEntries={[`/work/${SRC}`]}>
      <At /><Back /><Steps />
      <Routes><Route path="/work/:c" element={<Talk />} /></Routes>
    </MemoryRouter></QueryClientProvider></MantineProvider>,
  );
}
const history = (c: string) => waitFor(async () => (await apiModule.api.call(sessionHistory, { to: c, limit: 200 })).records);
const box = () => screen.getByLabelText<HTMLTextAreaElement>("Сообщение сессии");
/** Запросы открытия, которые ушли со страницы. */
function opens() {
  const real = apiModule.api.call.bind(apiModule.api), sent: any[] = [];
  vi.spyOn(apiModule.api, "call").mockImplementation(((def: any, input: any) => (def === sessionOpen && sent.push(input), real(def, input))) as never);
  return sent;
}
const at = () => screen.getByTestId("at").textContent;

beforeEach(async () => {
  apiModule.connect();
  mock = apiModule.mock!;
  // страница слушает флот всё время: новая сессия приходит ей кадром
  await waitFor(() => new Promise<void>((done) => { link = mock.transport.open("page", { onFrame: (f) => (useFleet.getState().apply(f), done()) }); }));
  usePending.setState({ items: {} });
  localStorage.clear();
});
afterEach(() => (cleanup(), vi.restoreAllMocks(), link.close(), mock.stop()));

describe("форк сессии из ленты", () => {
  it("у полученного сообщения, мышью: одно нажатие — новая сессия открыта, в ней разговор до сообщения, его текст стоит в поле ввода неотправленным; исходная цела", async () => {
    open();
    const before = await history(SRC);
    const sent = opens();
    const links = await screen.findAllByRole("button", { name: "Форк отсюда" });
    // последнее полученное сообщение разговора: копия — до записи перед ним
    const last = before.filter((r) => r.kind === "in" && !r.under).at(-1)!;
    const mine = links.filter((b) => b.closest(".me, .peer, .pcard")).at(-1)!;
    await userEvent.setup({ delay: null }).click(mine);
    await waitFor(() => expect(at()).not.toBe(`/work/${SRC}`));
    // запрос называет источник и место, заголовок и «без родителя» — и ничего больше: остальное машина берёт у исходной
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "@laptop", source: { session: SRC, upto: last.seq - 1 } });
    expect(Object.keys(sent[0].spec).sort()).toEqual(["parent", "title"]);
    expect(sent[0].spec.parent).toBeNull();
    const made = decodeURIComponent(at().slice("/work/".length));
    expect(made).toMatch(/^arch-\d+@laptop$/);
    await waitFor(() => expect(box().value).toBe((last as Extract<TalkRecord, { kind: "in" }>).text));
    // новая сессия начинается отметкой: из какого разговора и до какого места; сообщение не отправлено
    const copy = await history(made);
    expect(copy[0]).toMatchObject({ kind: "mark", what: "open", upto: last.seq - 1 });
    expect(copy.some((r) => r.kind === "in")).toBe(false);
    expect((await history(SRC)).length).toBe(before.length);
  });

  // чьё: приёмка сессии дизайна на дев-флоте 11 дек. — лента форка была пуста: прежнего разговора в ней не видно
  it("лента форка показывает разговор исходной до места — выше отметки копии, только для чтения: «Откатить сюда» и «Форк отсюда» у прошлого нет; копия копии — вся цепочка", async () => {
    open();
    const before = await history(SRC);
    const ins = before.filter((r): r is Extract<TalkRecord, { kind: "in" }> => r.kind === "in" && !r.under);
    const last = ins.at(-1)!, earlier = ins.at(-2)!;
    const links = await screen.findAllByRole("button", { name: "Форк отсюда" });
    fireEvent.click(links.filter((b) => b.closest(".me, .peer, .pcard")).at(-1)!);
    await waitFor(() => expect(at()).not.toBe(`/work/${SRC}`));
    // прошлое прочитано из истории флота: сообщение до места видно, само сообщение места — нет (оно в поле ввода)
    await screen.findByText(earlier.text);
    const feed = document.querySelector(".feed")!;
    expect(within(feed as HTMLElement).queryByText(last.text)).toBeNull();
    // отметка копии стоит ниже прошлого
    const mark = screen.getByText("Копия разговора");
    expect(screen.getByText(earlier.text).compareDocumentPosition(mark) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryAllByRole("button", { name: "Откатить сюда" })).toEqual([]);
    expect(screen.queryAllByRole("button", { name: "Форк отсюда" }).filter((b) => b.closest(".me, .peer, .pcard"))).toEqual([]);
    // в свой разговор копии прошлое не скопировано
    const made = decodeURIComponent(at().slice("/work/".length));
    expect((await history(made)).some((r) => r.kind === "in")).toBe(false);
    await waitFor(() => expect(document.querySelector('[data-edge="start"]')).toBeTruthy());
    // копия копии: «Форк сессии» у форка — в новой ленте то же прошлое исходной. Лента короче окна сама просит страницу раньше:
    // у теста раскладки нет — высоту окна ленты называем сами
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    fireEvent.click(within(await screen.findByRole("group", { name: "Действия" })).getByRole("button", { name: "Ещё" }));
    fireEvent.click(await screen.findByText("Форк сессии"));
    await waitFor(() => expect(decodeURIComponent(at())).not.toBe(`/work/${made}`));
    await screen.findByText(earlier.text);
    expect(screen.getAllByText("Копия разговора")).toHaveLength(2);
  });

  it("у полученного сообщения, пальцем: то же одно нажатие открывает новую сессию", async () => {
    open();
    const sent = opens();
    const links = await screen.findAllByRole("button", { name: "Форк отсюда" });
    const mine = links.filter((b) => b.closest(".me, .peer, .pcard")).at(-1)!;
    await userEvent.setup({ delay: null, pointerEventsCheck: 0 }).pointer([{ keys: "[TouchA]", target: mine }]);
    await waitFor(() => expect(at()).not.toBe(`/work/${SRC}`));
    expect(sent).toHaveLength(1);
  });

  it("у готового ответа: копия вместе с ответом — до записи перед следующим сообщением; у последнего ответа — весь разговор; поле ввода пустое", async () => {
    open();
    const before = await history(SRC);
    const sent = opens();
    const links = (await screen.findAllByRole("button", { name: "Форк отсюда" })).filter((b) => b.closest(".reply"));
    expect(links.length).toBeGreaterThan(0);
    fireEvent.click(links.at(-1)!);
    await waitFor(() => expect(at()).not.toBe(`/work/${SRC}`));
    expect(sent[0].source).toEqual({ session: SRC });
    expect(box().value).toBe("");
    // ответ посреди разговора: следующая за взятым запись — входящее
    if (links.length > 1) {
      cleanup();
      open();
      const mid = (await screen.findAllByRole("button", { name: "Форк отсюда" })).filter((b) => b.closest(".reply"))[0];
      fireEvent.click(mid);
      await waitFor(() => expect(sent).toHaveLength(2));
      expect(before.find((r) => r.seq === sent[1].source.upto + 1)).toMatchObject({ kind: "in" });
    }
  });

  it("«Форк сессии» в меню «Ещё» — весь разговор, без места", async () => {
    open();
    const sent = opens();
    fireEvent.click(within(await screen.findByRole("group", { name: "Действия" })).getByRole("button", { name: "Ещё" }));
    fireEvent.click(await screen.findByText("Форк сессии"));
    await waitFor(() => expect(at()).not.toBe(`/work/${SRC}`));
    expect(sent[0]).toMatchObject({ to: "@laptop", source: { session: SRC }, spec: { parent: null } });
    expect(sent[0].source.upto).toBeUndefined();
  });

  // чьё: закреплённая секция «Одно нажатие: всё как у исходной» — «Назад» возвращает в исходную на то же место ленты (слово владельца 11 дек.)
  it("«Форк сессии» из меню, нажатый посреди ленты: «Назад» ставит исходную на то же место; нажатый у конца — в конец", async () => {
    // раскладки у теста нет: окно ленты 300 с верхом на 100, строка ленты — 200
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) { return this.matches(".feed") ? 300 : 0; });
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) { return this.matches(".feed") ? this.querySelector(".feed-in")!.children.length * 200 : 0; });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const row = this.closest(".feed-in > *"), box = this.closest<HTMLElement>(".feed");
      const top = row && box ? 100 + [...row.parentElement!.children].indexOf(row) * 200 - box.scrollTop : box ? 100 : 0;
      return { top, bottom: top + 200 } as DOMRect;
    });
    open();
    const el = () => document.querySelector<HTMLElement>(".feed")!;
    const forkAndBack = async () => {
      fireEvent.click(within(screen.getByRole("group", { name: "Действия" })).getByRole("button", { name: "Ещё" }));
      fireEvent.click(await screen.findByText("Форк сессии"));
      await waitFor(() => expect(at()).not.toBe(`/work/${SRC}`));
      fireEvent.click(screen.getByText("Назад"));
      await waitFor(() => expect(at()).toBe(`/work/${SRC}`));
      await screen.findAllByRole("button", { name: "Форк отсюда" });
    };
    await screen.findAllByRole("button", { name: "Форк отсюда" });
    const end = el().scrollHeight;
    el().scrollTop = 250;
    fireEvent.scroll(el());
    await forkAndBack();
    await waitFor(() => expect(el().scrollTop).toBe(250));
    el().scrollTop = end;
    fireEvent.scroll(el());
    await forkAndBack();
    await waitFor(() => expect(el().scrollTop).toBeGreaterThanOrEqual(end - 300));
  });

  // чьё: дизайн «Паритет харнесов», кусок 3 — копию разговора Antigravity умеет: кнопки форка у его сессии те же, что у Claude
  it("у сессии Antigravity есть строка меню «Форк сессии» и кнопка «Форк отсюда» у полученного сообщения", async () => {
    const AGY = "shots-diff@laptop";
    expect(useFleet.getState().sessions[AGY].spec.key).toBe("gemini");
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MantineProvider><QueryClientProvider client={qc}><MemoryRouter initialEntries={[`/work/${AGY}`]}><Steps /><Routes><Route path="/work/:c" element={<Talk />} /></Routes></MemoryRouter></QueryClientProvider></MantineProvider>);
    fireEvent.click(within(await screen.findByRole("group", { name: "Действия" })).getByRole("button", { name: "Ещё" }));
    await screen.findByText("Выгрузить разговор в Markdown");
    expect(screen.queryByText("Форк сессии")).not.toBeNull();
    // в ленте стоит полученное сообщение, и кнопка форка у него есть
    await waitFor(() => apiModule.api.call(message, { to: AGY, text: "Сверь снимки шапки" }));
    await waitFor(() => expect(document.querySelector(".feed .me")?.textContent).toContain("Сверь снимки шапки"));
    await waitFor(() => expect(screen.queryAllByRole("button", { name: "Форк отсюда" }).length).toBeGreaterThan(0));
  });

  it("флот отказал — причина словами, страница остаётся в исходной сессии", async () => {
    open();
    const real = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation(((def: any, input: any) => (def === sessionOpen ? Promise.reject(new (class extends Error { word = "no_memory"; })("памяти до этого места нет")) : real(def, input))) as never);
    const links = await screen.findAllByRole("button", { name: "Форк отсюда" });
    fireEvent.click(links.at(-1)!);
    await screen.findByText(/памяти до этого места нет/);
    expect(at()).toBe(`/work/${SRC}`);
  });
});
