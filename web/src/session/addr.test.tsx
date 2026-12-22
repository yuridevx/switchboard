// Эталоны дизайна «Из работы в документ и обратно»: адрес документа в ленте — ссылка; нажатие открывает «Документы»
// с этой сессией справа; возврат ставит ленту на место, откуда человек ушёл. Мок флота, проект «Бот».
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, useNavigate, useParams } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

import * as apiModule from "../api.ts";
import { getLocal, setLocal } from "../lib/local.ts";
import type { Mock } from "../mock/fleet.ts";
import { Docs } from "../screens/Docs.tsx";
import { Steps } from "../shell/Page.tsx";
import { useFleet } from "../store/fleet.ts";
import { AddrOpen } from "./addr.ts";
import { Conversation } from "./Conversation.tsx";
import { Md } from "./Feed.tsx";
// Markdown лента грузит лениво: модуль в кэше заранее — текст встаёт по сигналу, а не по времени загрузки
import "./Markdown.tsx";

afterEach(cleanup);
const addrs = () => [...document.querySelectorAll<HTMLAnchorElement>("a.addr")].map((a) => [a.textContent, a.dataset.addr]);
const md = (text: string, open: ((a: string) => void) | null) => render(<MantineProvider><AddrOpen value={open}><Md text={text} /></AddrOpen></MantineProvider>);

describe("адрес документа в тексте — ссылка", () => {
  it("адрес простым текстом — ссылка: нажатие отдаёт адрес экрану, новая вкладка не открывается", async () => {
    // чьё: слово владельца 3 дек. — «сессия даёт ссылку на документ»
    const open = vi.fn();
    md("Дизайн лежит в page/d-word-card, место at/vizmem/designs.", open);
    await waitFor(() => expect(addrs()).toEqual([["page/d-word-card", "page/d-word-card"], ["at/vizmem/designs", "at/vizmem/designs"]]));
    const a = document.querySelector<HTMLAnchorElement>('a.addr[data-addr="page/d-word-card"]')!;
    expect(a.target).toBe("");
    fireEvent.click(a);
    expect(open.mock.calls).toEqual([["page/d-word-card", a]]);
  });
  it("адрес в обратных кавычках — тоже ссылка", async () => {
    // чьё: факт — 31 из 78 адресов в итогах ходов сессии написали в обратных кавычках
    md("Положила `page/backlog`, версия 4. Команда `npm test` — не адрес.", vi.fn());
    await waitFor(() => expect(addrs()).toEqual([["page/backlog", "page/backlog"]]));
    expect(document.querySelectorAll(".md code").length).toBe(2);
  });
  it("готовая ссылка Markdown на адрес ведёт туда же и держит свой текст; обычная ссылка открывается в новой вкладке", async () => {
    // чьё: код — готовая ссылка остаётся как есть
    md("См. [Бой: уклонение](page/d-dodge) и [сайт](https://example.com/page/x).", vi.fn());
    await waitFor(() => expect(addrs()).toEqual([["Бой: уклонение", "page/d-dodge"]]));
    expect(document.querySelector<HTMLAnchorElement>('a[href="https://example.com/page/x"]')!.target).toBe("_blank");
  });
  it("в блоке кода и внутри пути файла адрес остаётся текстом", async () => {
    // чьё: код — блок кода не трогается; «page/» посреди пути — не адрес документа
    md("Файл web/page/index.html и docs/at/x.\n\n```\npage/charter\n```", vi.fn());
    await waitFor(() => expect(document.querySelector(".md pre")).toBeTruthy());
    expect(addrs()).toEqual([]);
  });
  it("экран, который адреса не открывает, показывает адрес текстом", async () => {
    // чьё: код — без открывающего экрана ссылки нет
    md("Дизайн лежит в page/d-word-card.", null);
    await waitFor(() => expect(document.querySelector(".md")?.textContent).toContain("page/d-word-card"));
    expect(document.querySelectorAll(".md a").length).toBe(0);
  });
});

describe("из ленты в документ и обратно", () => {
  let mock: Mock;
  let link: { close(): void } | null = null;
  const At = () => <output data-testid="at">{useLocation().pathname}</output>;
  const Talk = () => <Conversation callsign={useParams().callsign!} />;
  const Walk = () => { const go = useNavigate(); return <><button onClick={() => void go(-1)}>Назад</button><button onClick={() => void go("/work/lead@laptop")}>к lead</button></>; };
  const app = (to: string) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<MantineProvider env="test"><QueryClientProvider client={qc}><MemoryRouter initialEntries={[to]}><At /><Walk /><Steps />
      <Routes>
        <Route path="/work/:callsign" element={<Talk />} />
        {["/docs/:project?", "/docs/:project/at/*", "/docs/:project/page/:page"].map((p) => <Route key={p} path={p} element={<Docs />} />)}
      </Routes>
    </MemoryRouter></QueryClientProvider></MantineProvider>);
  };
  const at = () => screen.getByTestId("at").textContent;
  const inFeed = (sel: string) => waitFor(() => { const el = document.querySelector<HTMLElement>(sel); expect(el).toBeTruthy(); return el!; });
  beforeEach(async () => {
    apiModule.connect();
    mock = apiModule.mock!;
    await waitFor(() => new Promise<void>((done) => { link = mock.transport.open("page", { onFrame: (f) => (useFleet.getState().apply(f), done()) }); }));
    localStorage.clear();
  });
  afterEach(() => (vi.restoreAllMocks(), link?.close(), mock.stop()));

  it("нажатие на адрес в ленте открывает документ в «Документах» проекта сессии, и эта сессия встаёт справа", async () => {
    // чьё: слово владельца 3 дек. — «переходя по ней, справа сессия, а слева документ, как и обычно»
    setLocal("docs.chat.bot", "cto@server");
    app("/work/show@server");
    fireEvent.click(await inFeed('.feed a.addr[data-addr="page/flow-bug"]'));
    await waitFor(() => expect(at()).toBe("/docs/bot/page/flow-bug"));
    await inFeed('.tchat .feed a.addr[data-addr="page/flow-bug"]');
    expect(getLocal("docs.chat.bot", "")).toBe("show@server");
    // возврат на телефоне — ссылка в шапке документа на ту же сессию
    expect(document.querySelector<HTMLAnchorElement>(".tphead [data-back]")!.dataset.back).toBe("show@server");
  });
  it("возврат в работу ставит ленту на тот же ответ с тем же сдвигом, даже если лента выросла, — один раз", async () => {
    // чьё: слово владельца 3 дек. — «быстрый переход обратно в работу»
    app("/work/show@server");
    const a = await inFeed('.feed a.addr[data-addr="page/flow-bug"]');
    // раскладки у теста нет: где стоит строка ответа и окно ленты, говорит тест. Уходя, человек видел ответ на 200 ниже верха
    // окна; пока он читал документ, лента выросла, и тот же ответ лежит на 400 ниже
    let rowTop = 300;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return { top: this.matches("[data-row]") ? rowTop : this.matches(".feed") ? 100 : 0 } as DOMRect;
    });
    fireEvent.click(a);
    rowTop = 500;
    await waitFor(() => expect(at()).toBe("/docs/bot/page/flow-bug"));
    fireEvent.click(await inFeed(".tchat a.tfull"));
    await waitFor(() => expect(at()).toBe("/work/show@server"));
    await waitFor(() => expect((document.querySelector<HTMLElement>(".feed")!).scrollTop).toBe(200));
    // второй раз место не навязывается: лента, открытая заново, встаёт на последнее сообщение
    cleanup();
    app("/work/show@server");
    await inFeed('.feed a.addr[data-addr="page/flow-bug"]');
    expect(document.querySelector<HTMLElement>(".feed")!.scrollTop).toBe(0);
  });
  // чьё: закреплённая секция «Открытая сессия — карточка, позывной — ссылка»: действует на экранах «Работа» и «Документы» (слово владельца 10 дек.)
  it("из колонки «Документов» в другой разговор и назад: колонка встаёт на то же место; у «Работы» место своё", async () => {
    setLocal("docs.chat.bot", "lead@laptop");
    app("/docs/bot/page/flow-bug");
    const a = await inFeed(".tchat .feed a.pcard-from");
    let rowTop = 300;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return { top: this.matches("[data-row]") ? rowTop : this.matches(".feed") ? 100 : 0 } as DOMRect;
    });
    fireEvent.click(a);
    rowTop = 500;
    await waitFor(() => expect(at()).toBe(`/work/${a.textContent}`));
    // та же сессия на «Работе» на место колонки не встаёт
    fireEvent.click(screen.getByText("к lead"));
    await waitFor(() => expect(at()).toBe("/work/lead@laptop"));
    await inFeed(".feed a.pcard-from");
    expect(document.querySelector<HTMLElement>(".feed")!.scrollTop).toBe(0);
    fireEvent.click(screen.getByText("Назад"));
    fireEvent.click(screen.getByText("Назад"));
    await waitFor(() => expect(at()).toBe("/docs/bot/page/flow-bug"));
    await inFeed(".tchat .feed a.pcard-from");
    await waitFor(() => expect(document.querySelector<HTMLElement>(".tchat .feed")!.scrollTop).toBe(200));
  });
  it("у сессии без проекта адрес остаётся текстом", async () => {
    // чьё: код — документы живут в проекте; без проекта открывать нечего
    const s = useFleet.getState().sessions["show@server"]!;
    useFleet.setState({ sessions: { ...useFleet.getState().sessions, "show@server": { ...s, spec: { ...s.spec, project: undefined } } } });
    app("/work/show@server");
    await waitFor(() => expect(document.querySelector(".feed")?.textContent).toContain("page/flow-bug"));
    expect(document.querySelectorAll(".feed a.addr").length).toBe(0);
  });
});
