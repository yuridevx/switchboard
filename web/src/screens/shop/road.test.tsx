// «Роадмап»: что ждёт человека, что выложено, пульс проекта и одна сетка на дела и доски. Дизайн — page/d-shop, слово владельца 23 дек. 2026.
import { CallError } from "@sb/protocol";
import { act as flush, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import * as apiModule from "../../api.ts";
import { reads } from "../../reads.ts";
import { useFleet } from "../../store/fleet.ts";
import { all, open, seat, seen, served, shopTests, text } from "./test-shop.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});
shopTests();
const H = 3_600_000, still = () => waitFor(() => expect(reads.isFetching()).toBe(0));
/** Доски «Арены» с правкой строк: edit — новое у тикета, more — ещё тикеты доски. */
const boarded = (edit: (t: any) => object, more: Record<string, object[]> = {}) => served((def, r) => (def === "board.get" && r.boards ? { boards: r.boards.map((b: any) => ({ ...b, tickets: [...b.tickets, ...(more[b.name] ?? [])].map((t: any) => ({ ...t, ...edit(t) })) })) } : r));
const row = (id: string) => seen(`.rr[data-line="${id}"]`);
/** Знаки клетки: что с тикетом и чей; пачка — числом. */
const marks = (el: Element, css: string) => [...el.querySelectorAll<HTMLElement>(`${css} .tmk`)].map((x) => `${x.className.replace("tmk ", "")} ${x.dataset.ticket?.split("-").at(-1) ?? x.textContent}`);
const tile = (name: string) => screen.findByRole("region", { name });

describe("сетка", () => {
  it("открывается первой: что ждёт вас, что выложено, пульс, весь проект, дела, доски", async () => {
    open("/workshop/arena");
    await row("all");
    await still();
    expect([...document.querySelector(".page.shop")!.children].map((x) => x.className.split(" ")[0])).toEqual(["sh-head", "qs", "look", "pulse", "road"]);
    expect(all(".road > :is(.rr-sep, [data-line])").map((x) => x.dataset.line ?? x.textContent)).toEqual(["all", "1 дело · осталось 4 части", "arena-w52", "Доски", "problems", "perf"]);
  });
  // чьё: слово владельца 22 дек. (план и остаток без вопроса) и 23 дек. (срок — только названный час, не прогноз по темпу)
  it("дело — одной строкой: в проде, сделано, в руках, без срока; кто ведёт и почему срока нет; знак ведёт на тикет", async () => {
    open("/workshop/arena");
    const w52 = await row("arena-w52");
    expect([".rr-live", ".rr-done", ".rr-now", ".rr-none"].map((c) => marks(w52, c))).toEqual([["done w48"], ["done w49"], ["work w57", "work w65"], ["free w58", "wait w59"]]);
    expect([w52.querySelector(".rr-when")!.textContent, w52.querySelector(".rr-name")!.getAttribute("href")]).toEqual(["coder-2", "/workshop/arena/t/arena-w52"]);
    expect([...w52.querySelectorAll(".rr-now a")].map((x) => [x.getAttribute("href"), x.getAttribute("aria-label")])[0]).toEqual(["/workshop/arena/t/arena-w57", "Выстрелы в стену на Валах поместья — в работе"]);
  });
  it("проект прода не назвал — столбца «в проде» нет, всё сделанное стоит в «сделано»", async () => {
    served((def, r) => (def === "book.get" ? { ...r, prod: undefined } : r));
    open("/workshop/arena");
    const w52 = await row("arena-w52");
    expect([document.querySelector(".rr-live"), marks(w52, ".rr-done")]).toEqual([null, ["done w48", "done w49"]]);
  });
  it("час назван — часть стоит в своём дне, а дело говорит «не раньше»", async () => {
    const at = new Date(2026, 11, 11, 14, 30).getTime();
    boarded((t) => ({ "arena-w58": { due: at, term: { at, or: "снять" } }, "arena-w52": { due: at } })[t.id as string] ?? {});
    open("/workshop/arena");
    const w52 = await row("arena-w52");
    expect(marks(w52.querySelectorAll(".rr-near")[1], "")).toEqual(["wait w58"]);
    expect(w52.querySelector(".rr-when > span")!.textContent).toBe("завтра 14:30");
  });
  it("доска: сколько открыто, чья она; тикетов больше, чем влезает, — пачками с числом; янтарное — первым", async () => {
    open("/workshop/arena");
    const problems = await row("problems");
    expect([marks(problems, ".rr-none"), problems.querySelector(".rr-when")!.textContent]).toEqual([["stuck w62", "free w58", "pack wait 4"], "открыто 8move-owner"]);
    expect(problems.querySelector(".rr-name")!.getAttribute("href")).toBe("/workshop/arena/boards?b=problems");
  });
  it("правка не удержала число — точка на знаке и круг в его имени", async () => {
    open("/workshop/arena");
    const mark = (await row("perf")).querySelector('[data-ticket="arena-w60"]')!;
    expect([mark.className, mark.getAttribute("aria-label")]).toEqual(["tmk wait again", "Смертей в час: 8,6 при пороге 7,7 — ждёт, круг 2"]);
  });
  // чьё: приёмка дизайна 10 дек. — проект без своего определения — обычное состояние, а не сбой
  it("своего определения нет и работы нет — «всё сделано», ничего не стоит, полосы отказа нет", async () => {
    open("/workshop/sb");
    await seen(".road");
    await still();
    expect([text(".sh-word"), text('.ps[aria-label="Стоит"]'), screen.queryAllByRole("alert")]).toEqual([["всё сделано"], ["Ничего не стоит"], []]);
  });
  // чьё: приёмка общих файлов 23 дек. — кадров о чужих сессиях на рабочем флоте несколько в секунду
  it("шестьдесят перемен у чужой сессии — ни одной перерисовки на роадмапе и на досках; у своей — есть", async () => {
    seat("coder-2");
    for (const [at, css] of [["/workshop/arena", ".road"], ["/workshop/arena/boards", ".bd"], ["/workshop/arena/boards?b=problems", ".bd"]]) {
      let shown = 0;
      const p = open(at, () => void shown++);
      await seen(css);
      await still();
      shown = 0;
      for (let i = 0; i < 60; i++) flush(() => apiModule.mock!.setRow("docs@laptop", { state: i % 2 ? "idle" : "busy", doing: `шаг ${i}` }));
      expect(shown, at).toBe(0);
      seat("coder-2", { state: "busy" });
      expect(shown, at).toBeGreaterThan(0);
      seat("coder-2");
      p.unmount();
    }
  });
});

describe("«Ждёт вас»", () => {
  const q = (n: number, more: object = {}) => ({ id: `arena-w${n}`, board: "human", title: `Вопрос ${n}`, state: "free", since: Date.now() - n * 1000, moved: 1, asker: "move-owner@server", ...more }), cards = () => text(".you-card > a");
  it("первым — вопрос, за которым ждут больше, потом старшие; трое на виду, остальные — ссылкой на доску", async () => {
    boarded(() => ({}), { human: [q(901), q(902), q(903), q(904, { behind: 7 })] });
    open("/workshop/arena");
    await seen(".qs");
    expect([text(".qs h2 b"), cards().map((x) => x.slice(0, 10)), text(".you-more"), document.querySelector(".you-more")?.getAttribute("href")]).toEqual([["5"], ["Вопрос 904", "Перекач +4", "Вопрос 903"], ["все 5"], "/workshop/arena/boards?b=human"]);
    // чем кончится молчание: сколько работы стоит; у вопроса со сроком — что сделают и когда
    expect(text(".you-foot small").slice(0, 2)).toEqual(["без ответа стоят 7 тикетов", "без ответа — добор оставлен: акт длиннее, но бой живее, завтра 14:00"]);
  });
  // чьё: свежий взгляд 23 дек. — 16 вопросов из 50 уже решены строкой ниже, а карточка об этом молчала
  it("после вопроса сказано ещё — карточка говорит это: кто и что; встречный вопрос — разговор с автором, а не ответ", async () => {
    boarded(() => ({}), { human: [q(904, { behind: 7, gist: "Какой вариант?", by: "move-owner@server", said: { at: Date.now() - 20 * 60_000, by: "move-owner@server", text: "решили сами: второй" } })] });
    open("/workshop/arena");
    await seen(".qs");
    expect(text(".you-foot small")[0]).toBe("move-owner: решили сами: второй");
    fireEvent.click(screen.getByRole("button", { name: "Ответить" }));
    expect(text(".you-said")).toEqual(["move-owner, 20 мин: решили сами: второй"]);
    expect(screen.getByRole("link", { name: "спросить move-owner" }).getAttribute("href")).toBe("/work/move-owner@server");
    expect(screen.getByLabelText("Слово к тикету").getAttribute("placeholder")).toBe("Ответ — он закроет вопрос");
    expect(screen.getByRole("button", { name: "Уже не нужно" })).toBeTruthy();
  });
  it("есть и срок, и последнее слово — карточка говорит оба, слово первым", async () => {
    boarded((t) => (t.id === "arena-w41" ? { said: { at: Date.now() - 20 * 60_000, by: "vizmem-lead@server", text: "Владелец ответил: снять" } } : {}));
    open("/workshop/arena");
    await seen(".qs");
    expect(text(".you-foot small > span")).toEqual(["vizmem-lead: Владелец ответил: снять", "без ответа — добор оставлен: акт длиннее, но бой живее, завтра 14:00"]);
  });
  // чьё: стык дизайнов 22 дек. — тикет доски человека, который держит сессия, человека не ждёт
  it("взяла сессия — человека не ждёт: полосы нет, тикет в работе у держателя", async () => {
    boarded((t) => (t.id === "arena-w41" ? { state: "taken", holder: "coder@server", term: undefined } : {}));
    open("/workshop/arena");
    await row("all");
    expect([document.querySelector(".qs"), all('[data-line="all"] .rr-now .tmk').length > 0]).toEqual([null, true]);
  });
  it("ответ — тут же: суть, слово, вопрос ушёл сразу; служба услышала через пять секунд", async () => {
    open("/workshop/arena");
    fireEvent.click(await screen.findByRole("button", { name: "Возразить" }));
    expect(text(".you-card.open p")).toEqual(["Герои приходят к Геонору на 4 уровня выше зоны: бой короче, но акт дольше на 39 минут."]);
    const say = screen.getByLabelText("Слово к тикету"), spy = vi.spyOn(apiModule.api, "call"), sent = () => spy.mock.calls.filter(([d]) => (d as { name: string }).name === "board.do").map(([, x]) => x);
    fireEvent.change(say, { target: { value: "снимите добор" } });
    fireEvent.submit(say.closest("form")!);
    await waitFor(() => expect(document.querySelector(".qs")).toBeNull());
    expect(sent()).toEqual([]);
    await flush(() => vi.advanceTimersByTimeAsync(5000));
    expect(sent()).toEqual([{ ticket: "arena-w41", do: "add", line: "снимите добор" }]);
  });
});

describe("«Посмотреть»", () => {
  it("что выложили сессии проекта — ссылками; имени нет — адресом сайта", async () => {
    open("/workshop/arena");
    await waitFor(() => expect(all(".look a")).toHaveLength(3));
    expect(all(".look a").map((x) => [x.textContent, x.getAttribute("href")])).toEqual([["Двери арены: где бот стоит40 мин", "https://doors-map.example/"], ["Карточки боссов на новых таблицах3 ч", "https://boss-cards.example/"], ["dog-fight26 ч", "https://dog-fight.example/"]]);
  });
  // чьё: приёмка code-front 23 дек. — полоса, вставшая позже досок, сдвигала бы экран под пальцем
  it("ответ идёт, а доски уже есть — место полосы занято; пришёл пустым — полосы нет", async () => {
    let free!: () => void;
    const held = new Promise<void>((ok) => void (free = ok)), call = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o?: any) => (def.name === "sites.fresh" ? (await held, { sites: [] }) : call(def, input, o))) as never);
    open("/workshop/arena");
    await row("all");
    expect([all(".look").length, all(".look a").length]).toEqual([1, 0]);
    free();
    await waitFor(() => expect(document.querySelector(".look")).toBeNull());
  });
  it("служба сайтов молчит — полосы нет, беды на странице нет", async () => {
    served((def, r) => { if (def === "sites.fresh") throw new CallError("timeout", "записи молчат"); return r; });
    open("/workshop/arena");
    await row("all");
    await waitFor(() => expect(document.querySelector(".look")).toBeNull());
    expect(screen.queryAllByRole("alert")).toEqual([]);
  });
});

describe("пульс", () => {
  // занятая с тикетом — над делом, чья он часть; порядок — по числу рук
  it("сколько сессий работает и над чем; кто не в деле — счётом; никого — проект стоит", async () => {
    for (const x of ["move-owner", "coder-2", "crowd-owner"]) seat(x, { state: x === "move-owner" ? "idle" : "busy" });
    open("/workshop/arena");
    const crew = await tile("Сессии");
    await waitFor(() => expect(crew.querySelector("h2")!.textContent).toBe("2 сессии работают из 3"));
    expect([...crew.querySelectorAll(".ps-lines > a")].map((x) => [x.textContent, x.querySelectorAll(".ps-marks > *").length])).toEqual([["Бот стоит у двери арены", 1], ["Снять запись боя с псом для разбора", 1]]);
    expect([crew.querySelector("p")!.textContent, text(".sh-word")]).toEqual(["свободны 1", ["идёт"]]);
    for (const x of ["coder-2", "crowd-owner"]) seat(x);
    expect(text(".sh-word")).toEqual(["стоит 2 ч"]);
  });
  it("за сутки: сделано, было вчера, пришло — без доски человека; больше пришло, чем сделано, — стрелкой; число ведёт в свой список", async () => {
    open("/workshop/arena");
    const speed = await tile("Скорость");
    expect(speed.querySelector("h2 a")!.getAttribute("href")).toBe("/workshop/arena/boards?p=done");
    expect([speed.querySelector("h2")!.textContent, speed.querySelector("p")!.textContent, speed.querySelector("svg")!.getAttribute("aria-label")]).toEqual(["2 сделано за сутки", "было 0 · пришло 15 ↑", "За сутки сделано 2, пришло 15"]);
  });
  it("главное число — только у проекта, где его назвали: значение, знак, цель; не назвали — дела счётом. Сколько чисел вне цели, сказано в обоих", async () => {
    const named = open("/workshop/arena"), main = await tile("Главное число");
    expect([main.querySelector("h2")!.textContent, main.querySelector(".ps-off")!.textContent]).toEqual(["9 %✓ цель ≤ 10", "5 чисел вне цели"]);
    named.unmount();
    served((def, r) => (def === "book.get" ? { ...r, numbers: r.numbers.map(({ main: _m, ...n }: any) => n) } : r));
    reads.clear();
    open("/workshop/arena");
    const deeds = await tile("Дела");
    await waitFor(() => expect(deeds.querySelector(".ps-off")?.textContent).toBe("5 чисел вне цели"));
    expect([deeds.querySelector("h2")!.textContent, deeds.querySelector("p")!.textContent, screen.queryByRole("region", { name: "Главное число" })]).toEqual(["1 дело", "осталось 4 из 6 частей", null]);
  });
  // чьё: закреплённая секция «Обзор отвечает на вопросы владельца» и дизайн ожиданий 22 дек. — корень назван, видно, кто ведёт и чего ждёт
  it("что держит работу: сколько ждёт, чего, кто сдвинет; дальше — следующая причина", async () => {
    open("/workshop/arena");
    const holds = await tile("Стоит"), lines = () => [...holds.querySelectorAll(".ps-hold")].map((x) => [x.textContent, x.getAttribute("href")]);
    expect([holds.querySelector("h2")!.textContent, holds.querySelector("h2")!.className]).toEqual(["2 ждут «Таблицы опасностей собраны на прошлой версии игры»", "hot"]);
    expect(lines()).toEqual([["никто не берёт 17 ч", "/workshop/arena/t/arena-w62"], ["ещё 3ждут «Смертей в час»12:18", "/workshop/arena/t/arena-w60"]]);
  });
  it("никто не берёт — сказано, кто мог бы: работники этих досок, свободные первыми; без связи и остановленных нет", async () => {
    seat("move-owner", { state: "busy" }); seat("coder"); seat("coder-2", { state: "stopped" });
    boarded((t) => (t.board === "problems" ? { root: undefined, behind: undefined, waits: undefined, ...(t.holder ? {} : { stands: Date.now() - 30 * H }) } : { stands: undefined, waits: undefined }));
    open("/workshop/arena");
    const holds = await tile("Стоит");
    await waitFor(() => expect(holds.querySelector("h2")!.textContent).toMatch(/^3 тикета никто не берёт/));
    expect(holds.querySelector(".ps-hold.top")!.textContent).toBe("взять могут coder, move-owner");
  });
  // чьё: свежий взгляд 23 дек. — «50 вне цели» и «46» стояли на соседних экранах: молчащие меры считались по-разному
  it("мера главного числа молчит — значение прошлое: серым, со днём снимка, без знака; вне цели молчащие не считаются", async () => {
    served((def, r) => (def === "book.get" ? { ...r, numbers: r.numbers.map((n: any) => (n.main || n.name === "door-stuck" ? { ...n, at: new Date(2026, 11, 8, 9).getTime() } : n)) } : r));
    open("/workshop/arena");
    const main = await tile("Главное число");
    expect([main.querySelector("h2")!.textContent, main.querySelector("h2 b")!.className, main.querySelector(".ps-off")!.textContent]).toEqual(["9 % снято 8 дек.", "past", "4 числа вне цели"]);
  });
  // чьё: пример автора дизайна 23 дек. — пауза с часом обещает, что будет; час вышел, а пауза стоит — видно, что обещанного не случилось
  it("у паузы есть час — до какого и что тогда; вышел — так и сказано", async () => {
    for (const [till, words] of [[new Date(2026, 11, 10, 14).getTime(), "кто поставил — move-owner · до 14:00: снять и проверить"], [new Date(2026, 11, 10, 11).getTime(), "кто поставил — move-owner · срок вышел в 11:00: снять и проверить"]] as const) {
      reads.clear();
      served((def, r) => (def === "workshop.get" ? { ...r, paused: { at: Date.now() - 2.5 * H, by: "move-owner@server", till, or: "снять и проверить" } } : r));
      const p = open("/workshop/arena"), holds = await tile("Стоит");
      expect(holds.querySelector(".ps-hold.top")!.textContent).toBe(words);
      p.unmount();
      vi.restoreAllMocks();
    }
  });
  it("проект на паузе: шапка и причина говорят это, кто и когда поставил", async () => {
    seat("coder-2", { state: "stopped" });
    served((def, r) => (def === "workshop.get" ? { ...r, paused: { at: Date.now() - 2.5 * H, by: "move-owner@server" } } : r));
    open("/workshop/arena");
    const holds = await tile("Стоит");
    expect([text(".sh-word"), within(holds).getByRole("heading").textContent, holds.querySelector(".ps-hold.top")!.textContent]).toEqual([["на паузе 2 ч"], expect.stringMatching(/^\d+ тикетов стоят: проект на паузе2 ч$/), "кто поставил — move-owner · остановлены 1 из 1 сессии"]);
  });
  // чьё: проба читателей 23 дек. — «кто вернёт машину» понимали 0 из 12, со словами «включите её: машина ваша» — 8 из 12
  it("машина без связи: чья она и сколько сессий на ней", async () => {
    for (const x of ["crowd-owner", "move-owner"]) seat(x);
    open("/workshop/arena");
    await row("all");
    flush(() => useFleet.setState((f) => ({ machines: { ...f.machines, server: { ...f.machines.server, online: false, since: Date.now() - 3 * H } } })));
    const holds = await tile("Стоит");
    await waitFor(() => expect(holds.textContent).toContain("машина server без связи"));
    expect(holds.textContent).toMatch(/на ней 2 из 2 сессий/);
  });
});
