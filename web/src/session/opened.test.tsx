// Лента: карточка сессии, открытой ходом; позывной живой сессии — ссылка; модель субагента в строке вызова.
// чьё: дизайн «неймспейсы, поиск и переходы между сессиями» (слово владельца 10 дек.: «делай и в прод»). Мок флота с большим проектом.
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, useNavigate, useParams } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fleetDown, fleetUp } from "../test-fleet.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still&farm");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

import { agentModel, fold } from "../chat/fold.ts";
import { done, type Ev, got, reply, say, seated, text, trouble, use } from "../mock/convo.ts";
import { useFleet } from "../store/fleet.ts";
import { AddrOpen, ticketPath } from "./addr.ts";
import { Conversation } from "./Conversation.tsx";
import { Running } from "./Dock.tsx";
import { Md, Rows } from "./Feed.tsx";
// Markdown лента грузит лениво: модуль в кэше заранее — текст встаёт по сигналу, а не по времени загрузки
import "./Markdown.tsx";

const T = Date.UTC(2026, 11, 10, 12, 30);
const CTO = "poe2-cto-chat@server";
const At = () => <output data-testid="at">{useLocation().pathname}</output>;
const Back = () => { const go = useNavigate(); return <button onClick={() => void go(-1)}>Назад</button>; };
const Talk = () => { const c = useParams().callsign!; return <Conversation key={c} callsign={c} />; };
const app = (to: string) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<MantineProvider env="test"><QueryClientProvider client={qc}><MemoryRouter initialEntries={[to]}><At /><Back />
    <Routes><Route path="/work/:callsign" element={<Talk />} /></Routes>
  </MemoryRouter></QueryClientProvider></MantineProvider>);
};
const at = () => screen.getByTestId("at").textContent;
const inFeed = (sel: string) => waitFor(() => { const el = document.querySelector<HTMLElement>(sel); expect(el).toBeTruthy(); return el!; });
const feed = (...events: Ev[]) => fold(seated(events, CTO));
const rows = (v: ReturnType<typeof fold>) => render(<MantineProvider><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Rows rows={v.rows} view={v} /><Running callsign={CTO} view={v} /></QueryClientProvider></MantineProvider>);
const md = (t: string, open: ((a: string) => void) | null) => render(<MantineProvider><AddrOpen value={open}><Md text={t} /></AddrOpen></MantineProvider>);
const calls = () => [...document.querySelectorAll<HTMLAnchorElement>("a.addr")].map((a) => a.dataset.addr);
const card = (callsign: string) => [...document.querySelectorAll<HTMLElement>(".opened")].find((x) => x.querySelector(".sub .mono")?.textContent === callsign)!;
const drop = (callsign: string) => { const { [callsign]: _, ...rest } = useFleet.getState().sessions; useFleet.setState({ sessions: rest }); };

beforeEach(() => fleetUp("sample"));
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

describe("карточка сессии, открытой ходом", () => {
  const opened = (result: string, error = false) => feed(say("Открой судью", T),
    reply([text("Открываю."), use("so", "mcp__fleet__session_open", "other", { to: "@server", spec: { name: "poe2-judge-boss" }, prompt: "Суди." })], T), got("so", result, T, undefined, error), done(T, 1000));

  it("в моке у разговора СТО две карточки ведут в свои сессии, третья говорит «сессии уже нет»", async () => {
    app(`/work/${CTO}`);
    await inFeed(".feed .opened");
    const all = [...document.querySelectorAll<HTMLElement>(".feed .opened")];
    expect(all.map((x) => [x.tagName, x.querySelector(".sub")!.textContent])).toEqual([
      ["A", "poe2-judge-build-opus@server · свободна"], ["A", "poe2-chat-chewbacca@server · свободна"], ["DIV", "poe2-probe@server · сессии уже нет"]]);
    expect(all[0].querySelector(".t")!.textContent).toBe("Судья билда");
    expect(all[0].querySelector(".modelmark")!.getAttribute("data-family")).toBe("Opus");
    fireEvent.click(all[0]);
    await waitFor(() => expect(at()).toBe("/work/poe2-judge-build-opus@server"));
  });
  it("состояние в карточке — нынешнее из картины флота: сессия занялась — карточка говорит, чем; убрали — «сессии уже нет» без перехода", async () => {
    rows(opened(JSON.stringify({ callsign: "poe2-judge-boss@server" })));
    expect(card("poe2-judge-boss@server").querySelector(".sub")!.textContent).toBe("poe2-judge-boss@server · свободна");
    const s = useFleet.getState().sessions["poe2-judge-boss@server"];
    useFleet.setState({ sessions: { ...useFleet.getState().sessions, [s.callsign]: { ...s, state: "busy", doing: "читает журнал боя" } } });
    await waitFor(() => expect(card(s.callsign).querySelector(".sub")!.textContent).toBe("poe2-judge-boss@server · читает журнал боя"));
    expect(card(s.callsign).getAttribute("href")).toBe("#/work/poe2-judge-boss@server");
    drop(s.callsign);
    await waitFor(() => expect(card(s.callsign).querySelector(".sub")!.textContent).toBe("poe2-judge-boss@server · сессии уже нет"));
    expect(card(s.callsign).tagName).toBe("DIV");
    expect(card(s.callsign).querySelector(".opened-go")).toBeNull();
  });
  it("сессия ждёт ответа человека — карточка говорит «ждёт вас»", () => {
    rows(opened(JSON.stringify({ callsign: "poe2-delo-gems@server" })));
    expect(card("poe2-delo-gems@server").querySelector(".sub")!.textContent).toContain("· ждёт вас");
  });
  it("неудачный вызов и вызов без ответа — обычная строка шага, карточки нет", () => {
    rows(opened("отказ bad_dir: папки нет", true));
    expect(document.querySelector(".opened")).toBeNull();
    expect(document.querySelector(".tool")).toBeTruthy();
    cleanup();
    rows(feed(say("Открой", T), reply([use("so", "mcp__fleet__session_open", "other", { to: "@server", spec: { name: "poe2-judge-boss" } })], T)));
    expect(document.querySelector(".opened")).toBeNull();
  });
  // чьё: протокол — имя сессии и машины допускает «_» и заглавные (NAME); позывной карточки — поле callsign ответа session.open
  it("позывной с «_» карточка берёт из ответа целиком и ведёт в ту же сессию", () => {
    const s = useFleet.getState().sessions["poe2-judge-boss@server"];
    useFleet.setState({ sessions: { ...useFleet.getState().sessions, "qa_one@server": { ...s, callsign: "qa_one@server" } } });
    rows(opened(JSON.stringify({ callsign: "qa_one@server" })));
    expect(card("qa_one@server").getAttribute("href")).toBe("#/work/qa_one@server");
  });
  // чьё: протокол — session.open с dry отвечает check без callsign: сессия не открыта
  it("проверка папки (dry) сессию не открывает — карточки нет, вызов стоит обычной строкой шага", () => {
    rows(opened(JSON.stringify({ check: { state: "same" } })));
    expect(document.querySelector(".opened")).toBeNull();
    expect(document.querySelector(".tool")).toBeTruthy();
  });
});

describe("позывной живой сессии в тексте — ссылка", () => {
  it("простым текстом и в обратных кавычках — ссылка на разговор той сессии, и там, где адреса документов никто не открывает", async () => {
    md("Застревание ведёт poe2-own-boss@server, прогон гоняет `poe2-judge-path-opus@server`. Дизайн — page/d-boss.", null);
    await waitFor(() => expect(calls()).toEqual(["poe2-own-boss@server", "poe2-judge-path-opus@server"]));
    expect(document.querySelector<HTMLAnchorElement>('a.addr[data-addr="poe2-own-boss@server"]')!.getAttribute("href")).toBe("#/work/poe2-own-boss@server");
  });
  it("в блоке кода, без такой сессии и в почтовом адресе позывной остаётся текстом", async () => {
    md("Пробы poe2-probe@server уже нет, пишите на owner@example.com и ~poe2-arch@server.\n\n```\npoe2-own-boss@server\n```", vi.fn());
    await waitFor(() => expect(document.querySelector(".md pre")).toBeTruthy());
    expect(calls()).toEqual([]);
    expect(document.querySelector(".md")!.textContent).toContain("poe2-probe@server");
  });
  it("сессию убрали — ссылка становится текстом", async () => {
    md("Ведёт poe2-own-boss@server.", vi.fn());
    await waitFor(() => expect(calls()).toEqual(["poe2-own-boss@server"]));
    drop("poe2-own-boss@server");
    await waitFor(() => expect(calls()).toEqual([]));
  });
  it("позывной с «_» и заглавными — ссылка целиком", async () => {
    const s = useFleet.getState().sessions["poe2-own-boss@server"];
    useFleet.setState({ sessions: { ...useFleet.getState().sessions, "QA_one@server": { ...s, callsign: "QA_one@server" } } });
    md("Пробу ведёт QA_one@server.", null);
    await waitFor(() => expect(calls()).toEqual(["QA_one@server"]));
  });
  // чьё: слово владельца 24 дек. — «все упоминания других сессий в чате должны быть кликабельными»; границы имени без машины — code-front (w1352)
  it("имя без машины — ссылка, когда сессия с ним одна; без дефиса — только в кавычках; в пути, у файла и у двоих — текст", async () => {
    const { sessions } = useFleet.getState(), one = sessions["poe2-own-boss@server"];
    useFleet.setState({ sessions: { ...sessions, "poe2-own-boss@server": { ...one, state: "stopped" }, "lead@server": { ...one, callsign: "lead@server" }, "qa-two@server": { ...one, callsign: "qa-two@server" }, "qa-two@laptop": { ...one, callsign: "qa-two@laptop" } } });
    drop("lead@laptop");
    md("Ведёт poe2-own-boss, а lead решает; `lead` и `poe2-judge-path-opus` ждут. Не сессии: front/poe2-own-boss, poe2-own-boss/x, poe2-own-boss.ts, qa-two, no-such, [файл](poe2-own-boss).", null);
    await waitFor(() => expect(calls()).toEqual(["poe2-own-boss@server", "lead@server", "poe2-judge-path-opus@server"]));
    expect([...document.querySelectorAll("a.addr")].map((a) => a.textContent)).toEqual(["poe2-own-boss", "lead", "poe2-judge-path-opus"]);
    expect(document.querySelector('.md a:not(.addr)')!.getAttribute("href")).toBe("poe2-own-boss");
  });
  // чьё: поручение code-front 24 дек. (w1352) — номер тикета тоже ссылка, без чтения доски
  it("номер тикета — ссылка на его страницу, в тексте и в кавычках; короткий без проекта и в пути — текст; сессия с таким именем главнее", async () => {
    const { sessions } = useFleet.getState(), one = sessions["poe2-own-boss@server"];
    useFleet.setState({ sessions: { ...sessions, "judge-w2@server": { ...one, callsign: "judge-w2@server" } } });
    md("Закрыт pmx6r0757-w1352, следом `docs-test-w7`. Не ссылки: w1352, ready/site-w12, site-w0. Сессия — judge-w2.", null);
    await waitFor(() => expect(calls()).toEqual(["pmx6r0757-w1352", "docs-test-w7", "judge-w2@server"]));
    expect([...document.querySelectorAll("a.addr")].map((a) => a.getAttribute("href"))).toEqual([`#${ticketPath("pmx6r0757-w1352")}`, `#${ticketPath("docs-test-w7")}`, "#/work/judge-w2@server"]);
    cleanup();
    rows(feed(say("Что с site-w12?", T)));
    expect(document.querySelector(".me a.addr")!.getAttribute("href")).toBe(`#${ticketPath("site-w12")}`);
  });
  it("простой текст ленты: своё сообщение, строка вызова и его тело, отметка — тем же правилом; разметка в словах человека не разбирается", async () => {
    const S = "poe2-own-boss@server";
    rows(feed(say(`**Спроси** poe2-own-boss и poe2-probe@server`, T), reply([use("m1", "mcp__fleet__board_do", "other", { do: "post", to: S, title: "Проверить" })], T), got("m1", `тикет у ${S}`, T), trouble("warn", "call", `${S} не отвечает`, T)));
    const links = (sel: string) => [...document.querySelectorAll<HTMLAnchorElement>(`${sel} a.addr`)].map((a) => a.dataset.addr);
    expect([document.querySelector(".me")!.textContent, links(".me")]).toEqual(["**Спроси** poe2-own-boss и poe2-probe@server", [S]]);
    expect([document.querySelector(".tool")!.textContent, links(".tool")]).toEqual([expect.stringContaining(`post → ${S}`), [S]]);
    // ссылка строку не раскрывает и в кнопку не вложена; остальная строка и кнопка для клавиш — раскрывают
    fireEvent.click(document.querySelector(".tool a.addr")!);
    expect(document.querySelector(".tool-body")).toBeNull();
    expect(document.querySelector("button a")).toBeNull();
    fireEvent.click(document.querySelector(".tool .w")!);
    expect(links(".tool-body")).toEqual([S, S]);
    fireEvent.click(screen.getByRole("button", { name: /board_do/, expanded: true }));
    expect(document.querySelector(".tool-body")).toBeNull();
    expect(links(".sysline")).toEqual([S]);
    drop(S);
    await waitFor(() => expect(links("")).toEqual([]));
  });
  it("отправитель входящей карточки открывает его разговор; «Назад» возвращает на то же место ленты", async () => {
    app("/work/lead@laptop");
    const a = await inFeed(".feed a.pcard-from");
    let rowTop = 300;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return { top: this.matches("[data-row]") ? rowTop : this.matches(".feed") ? 100 : 0 } as DOMRect;
    });
    fireEvent.click(a);
    rowTop = 500;
    await waitFor(() => expect(at()).toBe(`/work/${a.textContent}`));
    fireEvent.click(screen.getByText("Назад"));
    await waitFor(() => expect(at()).toBe("/work/lead@laptop"));
    await inFeed(".feed a.pcard-from");
    await waitFor(() => expect(document.querySelector<HTMLElement>(".feed")!.scrollTop).toBe(200));
  });
  it("нажатие в ленте открывает разговор той сессии; «Назад» возвращает в прежнюю на то же место ленты", async () => {
    app(`/work/${CTO}`);
    const a = await inFeed('.feed a.addr[data-addr="poe2-own-boss@server"]');
    // раскладки у теста нет: уходя, человек видел ответ на 200 ниже верха окна ленты; по возвращении тот же ответ лежит на 400 ниже
    let rowTop = 300;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return { top: this.matches("[data-row]") ? rowTop : this.matches(".feed") ? 100 : 0 } as DOMRect;
    });
    fireEvent.click(a);
    rowTop = 500;
    await waitFor(() => expect(at()).toBe("/work/poe2-own-boss@server"));
    fireEvent.click(screen.getByText("Назад"));
    await waitFor(() => expect(at()).toBe(`/work/${CTO}`));
    await inFeed('.feed a.addr[data-addr="poe2-own-boss@server"]');
    await waitFor(() => expect(document.querySelector<HTMLElement>(".feed")!.scrollTop).toBe(200));
  });
});

describe("модель субагента", () => {
  const agent = (input: object, ...more: Ev[]) => feed(say("Найди", T), reply([use("a1", "Task", "agent", { description: "поиск", ...input })], T), ...more);

  it("модель — из ответа субагента; до первого ответа — из запроса, а не названа — модель вызвавшего", () => {
    expect(agentModel(agent({}).tools.a1)).toBe(agent({}).model);
    expect(agentModel(agent({ model: "haiku" }).tools.a1)).toBe("haiku");
    const answered = agent({ model: "haiku" }, reply([use("g1", "Grep", "search", { query: "x" })], T, "a1", "claude-opus-5-5"), reply([text("шаг")], T, "a1", "claude-haiku-5-5"));
    expect(agentModel(answered.tools.a1)).toBe("claude-opus-5-5");
    // ответ субагента модель сессии не меняет
    expect(answered.model).not.toBe("claude-opus-5-5");
  });
  // чьё: дизайн «модель и усилие субагента», вариант А (слово владельца 12 дек.)
  // ступенек — сколько уровней у модели субагента в каталоге Claude (дизайн «Усилие у каждого харнеса»)
  it("усилие субагента — ступеньками уровней его модели, только когда сессия назвала его в вызове: high у Opus 4.6 — 3 из 4; не названо, незнакомое или модели нет в каталоге — ничего", async () => {
    const opus46 = (input: object) => agent(input, reply([use("g1", "Grep", "search", { query: "x" })], T, "a1", "claude-opus-4-6"));
    rows(opus46({ effort: "high" }));
    const mark = await inFeed(".tool .effortmark");
    expect(mark.getAttribute("aria-label")).toBe("усилие высокое");
    expect([mark.querySelectorAll("rect").length, mark.querySelectorAll("rect.on").length]).toEqual([4, 3]);
    cleanup();
    for (const v of [opus46({}), opus46({ effort: "огромное" }), agent({ effort: "high", model: "haiku" })]) {
      rows(v);
      await inFeed(".tool .modelmark");
      expect(document.querySelector(".tool .effortmark")).toBeNull();
      cleanup();
    }
  });
  it("строка субагента в ленте называет модель значком и словом", () => {
    rows(agent({}, reply([use("g1", "Grep", "search", { query: "x" })], T, "a1", "claude-opus-5-5")));
    const mark = document.querySelector<HTMLElement>(".tool .modelmark")!;
    expect([mark.dataset.family, mark.textContent]).toEqual(["Opus", "Opus 5.5"]);
  });

  /** Субагент, запущенный сразу в фоне, — как его шлёт машина: первый кусок без вызова, вызов называет второй. */
  const behind = (id: string, call: string): Ev[] => [{ t: "task", id, bg: true, title: "поиск", agent: true, at: T }, { t: "task", id, call, bg: true, title: "поиск", agent: true, at: T + 4 }, { t: "task", id, last: "Grep", steps: 2 }];
  const run = (view: ReturnType<typeof fold>) => { cleanup(); rows(view); const x = document.querySelector<HTMLElement>(".run-row")!; return [x.querySelector(".toolchip")!.textContent, x.querySelector(".modelmark")?.textContent]; };
  // чьё: слово владельца 24 дек. 2026 — «тут должна быть модель агента»; порядок кусков снят на дев-флоте
  it("«идут»: субагент в фоне назван типом и моделью с первого куска о вызове; своей строки работы в ленте у него нет", () => {
    const early = agent({ subagent_type: "general-purpose" }, ...behind("t1", "a1"));
    expect(run(early)).toEqual(["general-purpose", "Fable 5.2"]);
    expect(early.rows.some((r) => r.k === "task")).toBe(false);
    // тип без записи о модели ждёт первого ответа; ответил — модель его, а не сессии
    const own = { subagent_type: "Explore" };
    expect(run(agent(own, ...behind("t1", "a1")))).toEqual(["Explore", undefined]);
    expect(run(agent(own, ...behind("t1", "a1"), reply([text("шаг")], T, "a1", "claude-haiku-5-5")))).toEqual(["Explore", "Haiku 5.5"]);
  });
  it("«идут»: вызова в загруженной ленте нет — это всё равно субагент, а модель называют его ответы", () => {
    expect(run(feed(reply([use("g1", "Grep", "search", { query: "x" })], T, "a1", "claude-haiku-5-5"), ...behind("t1", "a1")))).toEqual(["субагент", "Haiku 5.5"]);
  });
});
