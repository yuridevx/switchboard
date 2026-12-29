// «Дела»: пульс проекта и одна сетка на дела и доски; «Посмотреть» — над ними. Дизайн — page/d-shop, слово владельца 23 дек. 2026.
import { CallError } from "@sb/protocol";
import { act as flush, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../../api.ts";
import { reads } from "../../reads.ts";
import { useFleet } from "../../store/fleet.ts";
import { all, open, seat, seen, served, shopTests, text } from "./test-shop.tsx";
import { dueWord } from "./words.ts";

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
const tile = (name: string) => screen.findByRole("region", { name }), word = () => document.querySelector(".sh-word")!.getAttribute("href");

describe("сетка", () => {
  it("куда идёт проект, страницы, пульс, весь проект, дела, доски, новое", async () => {
    open("/workshop/arena/deeds");
    await row("all");
    await still();
    expect([...document.querySelector(".page.shop")!.children].map((x) => x.className.split(" ")[0])).toEqual(["sh-head", "aim-row", "look", "pulse", "road", "nw"]);
    expect(all(".road > :is(.rr-sep, [data-line])").map((x) => x.dataset.line ?? x.textContent)).toEqual(["all", "1 дело · осталось 4 части", "arena-w52", "Доски", "problems", "perf"]);
  });
  // чьё: слово владельца 22 дек. — план и остаток видны без вопроса; свежий взгляд 24 дек. — день у дела читали как готовность, а это час проверки
  it("дело — одной строкой: в проде, сделано, в руках, ждёт, не взято; что осталось и кто ведёт; знак ведёт на тикет", async () => {
    open("/workshop/arena/deeds");
    const w52 = await row("arena-w52");
    expect([".rr-live", ".rr-done", ".rr-now", ".rr-wait", ".rr-free"].map((c) => marks(w52, c))).toEqual([["done w48"], ["done w49"], ["work w57", "work w65"], ["wait w59"], ["free w58"]]);
    expect([[...w52.querySelector(".rr-when")!.children].map((x) => x.textContent), w52.querySelector(".rr-name")!.getAttribute("href")]).toEqual([["в работе: Выстрелы в стену на Валах поместья и ещё 1", "срок — сказать рано · coder-2"], "/workshop/arena/t/arena-w52"]);
    expect([...w52.querySelectorAll(".rr-now a")].map((x) => [x.getAttribute("href"), x.getAttribute("aria-label")])[0]).toEqual(["/workshop/arena/t/arena-w57", "Выстрелы в стену на Валах поместья — в работе"]);
  });
  it("проект прода не назвал — столбца «в проде» нет, всё сделанное стоит в «сделано»", async () => {
    served((def, r) => (def === "book.get" ? { ...r, prod: undefined } : r));
    open("/workshop/arena/deeds");
    const w52 = await row("arena-w52");
    expect([document.querySelector(".rr-live"), marks(w52, ".rr-done")]).toEqual([null, ["done w48", "done w49"]]);
  });
  // чьё: та же проба — «Люмериус» с одной частью из двух стоял «готово»: час у части есть, а у дела его нет
  it("часть ещё открыта, а часа у дела нет — сказано, чего ждёт дело, а не «готово»", async () => {
    boarded((x) => (x.id === "arena-w52" ? { waits: ["arena-w59", "team/arena#7"], due: undefined, term: undefined } : x.state !== "closed" ? { due: Date.now() + 2 * H, stands: undefined } : {}));
    open("/workshop/arena/deeds");
    expect((await row("arena-w52")).querySelector(".rr-when")!.textContent).not.toMatch(/готово|^$/);
  });
  it("час назван — он стоит под тем, чего ждут: когда проверят, а не когда кончится", async () => {
    const at = new Date(2026, 11, 11, 14, 30).getTime();
    boarded((t) => ({ "arena-w58": { due: at, term: { at, or: "снять" } }, "arena-w52": { due: at } })[t.id as string] ?? {});
    open("/workshop/arena/deeds");
    expect((await row("arena-w52")).querySelector(".rr-when > small")!.textContent).toBe("проверят завтра в 14:30 · coder-2");
  });
  // чьё: вопрос владельца 22 дек. «какой прогноз по времени»; page/d-project-map, «Правда о сроках» — обычный срок по истории, истории мало — так и сказано
  describe("когда дело обычно кончается", () => {
    const PARTS = ["arena-w48", "arena-w49", "arena-w57", "arena-w58", "arena-w59", "arena-w65"];
    /** Строка дела w52 под тем, что осталось: открыты части left, последняя закрыта в closed; root — чего они ждут, due — раньше какого часа дело не кончится. */
    let is: { left: string[]; closed: number; usual?: number[]; root?: string; due?: number; /** часть — вопрос человеку */ asks?: boolean };
    const said = async (next: typeof is) => { is = next; reads.clear(); open("/workshop/arena/deeds"); const said = (await row("arena-w52")).querySelector(".rr-when > small")!.textContent.replace(/( · )?coder.*/, ""); cleanup(); return said; };
    beforeEach(() => served((def, r) => (def !== "board.get" || !r.boards ? r : {
      ...r, usual: is.usual, boards: r.boards.map((b: any) => {
        const l = [...b.tickets, ...(b.ended ?? [])].map((t: any) => (t.id === "arena-w52" ? { ...t, due: is.due, term: undefined } : !PARTS.includes(t.id) ? t : is.left.includes(t.id) ? { ...t, state: "taken", outcome: undefined, root: is.root } : { ...t, state: "closed", outcome: "done", moved: is.closed - (t.id === "arena-w49" ? 0 : H) }));
        const asked = is.asks ? { id: one[0], board: b.name, title: "Вопрос", state: "free", since: now() - H, moved: now() - H } : undefined;
        return { ...b, tickets: [...l.filter((t: any) => t.state !== "closed" && !(asked && t.id === asked.id)), ...(asked && b.owner === "human" ? [asked] : [])], ended: l.filter((t: any) => t.state === "closed") };
      }),
    })));
    const usual = [6 * H, 26 * H], one = ["arena-w57"], now = () => Date.now();
    it("срок впереди — целый час, прошёл — «дольше обычного»; известно, что раньше проверки не кончится, — считается от неё", async () => {
      expect(await said({ left: one, closed: now() - 2 * H - 60_000, usual })).toBe(`обычно до ${dueWord(Math.ceil((now() + 24 * H - 60_000) / H) * H, now())}`);
      expect(await said({ left: one, closed: now() - 27 * H, usual })).toBe("дольше обычного");
      expect(await said({ left: one, closed: now() - 2 * H, usual, due: now() + 25 * H })).toBe("дольше обычного");
    });
    it("истории мало или осталось много — «сказать рано», без числа; стоит за чужим тикетом, ждёт ответа человека или службы прежние — прогноза нет", async () => {
      expect(await said({ left: [...one, "arena-w58"], closed: now() - 2 * H, usual })).toBe("срок — сказать рано");
      expect(await said({ left: one, closed: now() - 2 * H, usual, root: "arena-w62" })).toBe("");
      expect(await said({ left: one, closed: now() - 2 * H, usual, asks: true })).toBe("move-owner");
      expect(await said({ left: one, closed: now() - 2 * H, due: now() + 2 * H })).toMatch(/^проверят /);
    });
  });
  it("доска: сколько открыто, чья она; тикетов больше, чем влезает, — пачками с числом; янтарное — первым", async () => {
    open("/workshop/arena/deeds");
    const problems = await row("problems");
    expect([marks(problems, ".rr-wait"), marks(problems, ".rr-free"), problems.querySelector(".rr-when")!.textContent]).toEqual([["stuck w62", "pack wait 4"], ["free w58"], "открыто 8move-owner"]);
    expect(problems.querySelector(".rr-name")!.getAttribute("href")).toBe("/workshop/arena/boards?b=problems");
  });
  it("правка не удержала число — точка на знаке и круг в его имени", async () => {
    open("/workshop/arena/deeds");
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
  // чьё: снимок рабочего флота 24 дек. — «Бренд» стоял 34 часа за пятью вопросами, а сверху было зелёное «Ничего не стоит»
  it("в деле никого, и держат одни вопросы человеку — сказано, сколько их и сколько за ними стоит; кто-то в деле — нет", async () => {
    served((def, r) => (def === "board.get" && r.boards ? { ...r, boards: r.boards.map((b: any) => ({ ...b, tickets: b.owner === "human" ? b.tickets.filter((t: any) => t.id === "arena-w41") : b.tickets.slice(0, 2).map((t: any) => ({ ...t, state: "free", holder: undefined, stands: undefined, term: undefined, due: undefined, waits: ["arena-w41"], root: "arena-w41" })) })) } : r));
    open("/workshop/arena/deeds");
    await row("all").catch(() => seen(".road"));
    const says = () => document.querySelector('.ps[aria-label="Стоит"] h2')!;
    await waitFor(() => expect([says().textContent, says().querySelector("a")?.getAttribute("href")]).toEqual(["1 вопрос вам держит 4 тикета", "/workshop/arena/boards?b=human"]));
    // чьё: дела владельца руками, 24 дек. — на «стоит 34 ч» нажали, ждали причину
    expect([text(".sh-word"), word()]).toEqual([["стоит 2 ч"], "/workshop/arena/boards?b=human"]);
    seat("coder-2", { state: "busy" });
    await waitFor(() => expect(says().textContent).toBe("Ничего не стоит"));
    expect([text(".sh-word"), word()]).toEqual([["идёт"], "/workshop/arena/people"]);
  });
  // чьё: взгляд на дев-флот 24 дек. — в шапке «стоит», а под ней «Ничего не стоит»
  it("открыт один вопрос человеку, работы нет — «всё сделано», и под ним ничего не стоит", async () => {
    served((def, r) => (def === "board.get" && r.boards ? { boards: r.boards.map((b: any) => ({ ...b, tickets: b.owner === "human" ? b.tickets.filter((t: any) => t.id === "arena-w41") : [] })) } : r));
    open("/workshop/arena/deeds");
    await screen.findByRole("link", { name: "1 вопрос вам" });
    await still();
    expect([text(".sh-word"), text('.ps[aria-label="Стоит"] h2')]).toEqual([["всё сделано"], ["Ничего не стоит"]]);
  });
  it("слово о проекте ведёт к ответу на «почему»: стоит — к тому, что держит, сделано всё — к сделанному", async () => {
    const { unmount } = open("/workshop/arena/deeds");
    await row("all");
    expect([text(".sh-word"), word()]).toEqual([["стоит 2 ч"], "/workshop/arena/t/arena-w62"]);
    unmount();
    open("/workshop/sb");
    await seen(".road");
    expect([text(".sh-word"), word()]).toEqual([["всё сделано"], "/workshop/sb/boards?p=done"]);
  });
  // чьё: приёмка общих файлов 23 дек. — кадров о чужих сессиях на рабочем флоте несколько в секунду
  it("шестьдесят перемен у чужой сессии — ни одной перерисовки на роадмапе и на досках; у своей — есть", async () => {
    seat("coder-2");
    for (const [at, css] of [["/workshop/arena/deeds", ".road"], ["/workshop/arena/boards", ".bd"], ["/workshop/arena/boards?b=problems", ".bd"]]) {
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

// чьё: слово владельца 24 дек. — «перестань задавать мне вопросы… задавай только когда я спрашиваю»: первым экраном они его не встречают
describe("вопросы человеку", () => {
  it("на роадмапе — только число ссылкой на их доску; ни карточек, ни полосы", async () => {
    open("/workshop/arena/deeds");
    const ask = await screen.findByRole("link", { name: "1 вопрос вам" });
    expect([ask.getAttribute("href"), ask.className]).toEqual(["/workshop/arena/boards?b=human", "sh-ask"]);
    await row("all");
    expect(document.querySelector(".page.shop")!.textContent).not.toContain("Перекач");
  });
  // чьё: стык дизайнов 22 дек. — тикет доски человека, который держит сессия, человека не ждёт
  it("взяла сессия — человека не ждёт: ссылки нет, тикет в работе у держателя", async () => {
    boarded((t) => (t.id === "arena-w41" ? { state: "taken", holder: "coder@server", term: undefined } : {}));
    open("/workshop/arena/deeds");
    await row("all");
    expect([document.querySelector(".sh-ask"), all('[data-line="all"] .rr-now .tmk').length > 0]).toEqual([null, true]);
  });
});

describe("«Посмотреть»", () => {
  it("что выложили сессии проекта — ссылками; имени нет — адресом сайта", async () => {
    open("/workshop/arena/deeds");
    await waitFor(() => expect(all(".look a")).toHaveLength(3));
    expect(all(".look a").map((x) => [x.textContent, x.getAttribute("href")])).toEqual([["Двери арены: где бот стоит40 мин", "https://doors-map.example/"], ["Карточки боссов на новых таблицах3 ч", "https://boss-cards.example/"], ["dog-fight26 ч", "https://dog-fight.example/"]]);
  });
  // чьё: приёмка code-front 23 дек. — полоса, вставшая позже досок, сдвигала бы экран под пальцем
  it("ответ идёт, а доски уже есть — место полосы занято; пришёл пустым — полосы нет", async () => {
    let free!: () => void;
    const held = new Promise<void>((ok) => void (free = ok)), call = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o?: any) => (def.name === "sites.fresh" ? (await held, { sites: [] }) : call(def, input, o))) as never);
    open("/workshop/arena/deeds");
    await row("all");
    expect([all(".look").length, all(".look a").length]).toEqual([1, 0]);
    free();
    await waitFor(() => expect(document.querySelector(".look")).toBeNull());
  });
  it("служба сайтов молчит — полосы нет, беды на странице нет", async () => {
    served((def, r) => { if (def === "sites.fresh") throw new CallError("timeout", "записи молчат"); return r; });
    open("/workshop/arena/deeds");
    await row("all");
    await waitFor(() => expect(document.querySelector(".look")).toBeNull());
    expect(screen.queryAllByRole("alert")).toEqual([]);
  });
});

describe("пульс", () => {
  // занятая с тикетом — над делом, чья он часть; порядок — по числу рук
  it("сколько сессий работает и над чем; кто не в деле — счётом; никого — проект стоит", async () => {
    for (const x of ["move-owner", "coder-2", "crowd-owner"]) seat(x, { state: x === "move-owner" ? "idle" : "busy" });
    open("/workshop/arena/deeds");
    const crew = await tile("Сессии");
    await waitFor(() => expect(crew.querySelector("h2")!.textContent).toBe("2 сессии работают из 3"));
    expect([...crew.querySelectorAll(".ps-lines > a")].map((x) => [x.textContent, x.querySelectorAll(".ps-marks > *").length])).toEqual([["Бот стоит у двери арены", 1], ["Снять запись боя с псом для разбора", 1]]);
    expect([crew.querySelector("p")!.textContent, text(".sh-word")]).toEqual(["ждут 1", ["идёт"]]);
    for (const x of ["coder-2", "crowd-owner"]) seat(x);
    expect(text(".sh-word")).toEqual(["стоит 2 ч"]);
  });
  it("за сутки: сделано, было вчера, пришло — без доски человека; больше пришло, чем сделано, — стрелкой; число ведёт в свой список", async () => {
    open("/workshop/arena/deeds");
    const speed = await tile("Скорость");
    expect(speed.querySelector("h2 a")!.getAttribute("href")).toBe("/workshop/arena/boards?p=done");
    expect([speed.querySelector("h2")!.textContent, speed.querySelector("p")!.textContent, speed.querySelector("svg")!.getAttribute("aria-label")]).toEqual(["2 сделано за сутки", "было 0 · пришло 15 ↑", "За сутки сделано 2, пришло 15"]);
  });
  it("главное число — только у проекта, где его назвали: значение, знак, цель; сколько чисел вне цели, сказано и без него", async () => {
    const named = open("/workshop/arena/deeds"), main = await tile("Главное число");
    expect([main.querySelector("h2")!.textContent, main.querySelector(".ps-off")!.textContent]).toEqual(["9 %✓ цель ≤ 10", "5 чисел вне цели"]);
    named.unmount();
    served((def, r) => (def === "book.get" ? { ...r, numbers: r.numbers.map(({ main: _m, ...n }: any) => n) } : r));
    reads.clear();
    open("/workshop/arena/deeds");
    expect([(await tile("Числа")).textContent, screen.queryByRole("region", { name: "Главное число" })]).toEqual(["5 чисел вне цели", null]);
  });
  // чьё: слово владельца 12 дек. («Обзор отвечает на вопросы владельца») и дизайн ожиданий 22 дек. — корень назван, видно, кто ведёт и чего ждёт
  it("что держит работу: сколько ждёт, чего, кто сдвинет; дальше — следующая причина", async () => {
    open("/workshop/arena/deeds");
    const holds = await tile("Стоит"), lines = () => [...holds.querySelectorAll(".ps-hold")].map((x) => [x.textContent, x.getAttribute("href")]);
    expect([holds.querySelector("h2")!.textContent, holds.querySelector("h2")!.className]).toEqual(["2 тикета ждут «Таблицы опасностей собраны на прошлой версии игры»", "hot"]);
    expect(lines()).toEqual([["никто не берёт 17 ч", "/workshop/arena/t/arena-w62"], ["ещё 3ждут «Смертей в час»проверят в 12:18", "/workshop/arena/t/arena-w60"]]);
  });
  it("никто не берёт — сказано, кто мог бы: работники этих досок, свободные первыми; без связи и остановленных нет", async () => {
    seat("move-owner", { state: "busy" }); seat("coder"); seat("coder-2", { state: "stopped" });
    boarded((t) => (t.board === "problems" ? { root: undefined, behind: undefined, waits: undefined, ...(t.holder ? {} : { stands: Date.now() - 30 * H }) } : { stands: undefined, waits: undefined }));
    open("/workshop/arena/deeds");
    const holds = await tile("Стоит");
    await waitFor(() => expect(holds.querySelector("h2")!.textContent).toMatch(/^3 тикета никто не берёт/));
    expect(holds.querySelector(".ps-hold.top")!.textContent).toBe("взять могут coder, move-owner");
  });
  // чьё: свежий взгляд 23 дек. — «50 вне цели» и «46» стояли на соседних экранах: молчащие меры считались по-разному
  it("мера главного числа молчит — значение прошлое: серым, со днём снимка, без знака; вне цели молчащие не считаются", async () => {
    served((def, r) => (def === "book.get" ? { ...r, numbers: r.numbers.map((n: any) => (n.main || n.name === "door-stuck" ? { ...n, at: new Date(2026, 11, 8, 9).getTime() } : n)) } : r));
    open("/workshop/arena/deeds");
    const main = await tile("Главное число");
    expect([main.querySelector("h2")!.textContent, main.querySelector("h2 b")!.className, main.querySelector(".ps-off")!.textContent]).toEqual(["9 % снято 8 дек.", "past", "4 числа вне цели"]);
  });
  // чьё: пример автора дизайна 23 дек. — пауза с часом обещает, что будет; час вышел, а пауза стоит — видно, что обещанного не случилось
  it("у паузы есть час — до какого и что тогда; вышел — так и сказано", async () => {
    for (const [till, words] of [[new Date(2026, 11, 10, 14).getTime(), "кто поставил — move-owner · до 14:00: снять и проверить"], [new Date(2026, 11, 10, 11).getTime(), "кто поставил — move-owner · срок вышел в 11:00: снять и проверить"]] as const) {
      reads.clear();
      served((def, r) => (def === "workshop.get" ? { ...r, paused: { at: Date.now() - 2.5 * H, by: "move-owner@server", till, or: "снять и проверить" } } : r));
      const p = open("/workshop/arena/deeds"), holds = await tile("Стоит");
      expect(holds.querySelector(".ps-hold.top")!.textContent).toBe(words);
      p.unmount();
      vi.restoreAllMocks();
    }
  });
  // чьё: разбор кода страницы 29 дек. (w1589) — чужая пауза и чужой компьютер стояли как свои
  it("паузу поставил или машину держит другой участник — он назван именем, смотрящий — «вы»", async () => {
    for (const [by, word] of [["~anya@example.com", "anya"], [useFleet.getState().you!.person, "вы"]]) {
      reads.clear();
      served((def, r) => (def === "workshop.get" ? { ...r, paused: { at: Date.now() - H, by } } : r));
      const p = open("/workshop/arena/deeds");
      expect((await tile("Стоит")).querySelector(".ps-hold.top")!.textContent).toMatch(`кто поставил — ${word}`);
      p.unmount();
      vi.restoreAllMocks();
    }
    reads.clear();
    for (const x of ["crowd-owner", "move-owner"]) seat(x);
    open("/workshop/arena/deeds");
    await row("all");
    flush(() => useFleet.setState((f) => ({ machines: { ...f.machines, server: { ...f.machines.server, owner: "~anya@example.com", online: false, since: Date.now() - 3 * H } } })));
    await waitFor(async () => expect((await tile("Стоит")).textContent).toContain("машина — anya"));
  });
  it("проект на паузе: шапка и причина говорят это, кто и когда поставил", async () => {
    seat("coder-2", { state: "stopped" });
    served((def, r) => (def === "workshop.get" ? { ...r, paused: { at: Date.now() - 2.5 * H, by: "move-owner@server" } } : r));
    open("/workshop/arena/deeds");
    const holds = await tile("Стоит");
    expect([text(".sh-word"), within(holds).getByRole("heading").textContent, holds.querySelector(".ps-hold.top")!.textContent]).toEqual([["на паузе 2 ч"], expect.stringMatching(/^\d+ тикетов стоят: проект на паузе2 ч$/), "кто поставил — move-owner · остановлены 1 из 1 сессии"]);
    // чьё: проба 24 дек. на его вопросах — нажатие на «207 тикетов стоят» открывало «Такого нет»
    const n = parseInt(within(holds).getByRole("heading").textContent, 10);
    fireEvent.click(holds.querySelector("h2 a")!);
    await waitFor(() => expect(all(".bd .tr[data-ticket]")).toHaveLength(n));
  });
  // чьё: проба читателей 23 дек. — «кто вернёт машину» понимали 0 из 12, со словами «включите её: машина ваша» — 8 из 12
  it("машина без связи: чья она и сколько сессий на ней", async () => {
    for (const x of ["crowd-owner", "move-owner"]) seat(x);
    open("/workshop/arena/deeds");
    await row("all");
    flush(() => useFleet.setState((f) => ({ machines: { ...f.machines, server: { ...f.machines.server, online: false, since: Date.now() - 3 * H } } })));
    const holds = await tile("Стоит");
    await waitFor(() => expect(holds.textContent).toContain("машина server без связи"));
    expect(holds.textContent).toMatch(/на ней 2 из 2 сессий/);
  });
});
