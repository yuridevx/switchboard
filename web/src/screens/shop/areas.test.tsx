// Карта — первый экран проекта: лист в рамке сайта записей, числа с досок, адрес цепочкой листов и разговор, который знает место. Дизайн — page/d-sheet.
import { CallError } from "@sb/protocol";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import * as apiModule from "../../api.ts";
import { reads } from "../../reads.ts";
import { useFleet } from "../../store/fleet.ts";
import { shopOf } from "./model.ts";
import { atlasOf, spotOf } from "./useMap.ts";
import { crown, frameOf } from "../../test-docs.tsx";
import { all, open, path, seat, seen, served, shopTests, text } from "./test-shop.tsx";

shopTests();
const still = () => waitFor(() => expect(reads.isFetching()).toBe(0)), at = () => screen.getByTestId("at").dataset.search;
/** Рамка карты: что ей сказали — лист и числа; answer — лист показан. Записи «Арены» страниц с адресом корня не имеют: карта у неё — весь словарь. */
const map = async () => {
  const f = await frameOf('iframe[name="sb-map"]'), last = (sb: string) => f.sent().findLast((m) => m.sb === sb) as any;
  f.post({ sb: "ready" });
  const sheet = () => { const { sb: _, ...m } = last("sheet"); return m; };
  return { ...f, sheet, live: () => last("live") as { self: string; of: Record<string, any> }, answer: (title: string | null, more: object = {}) => { const { page, name } = sheet(); f.post({ sb: "shown", page, name, title, ...more }); } };
};
/** Корень карты — место «game» со своей записью: у «Арены» мока корень — весь словарь, и общего листа у неё нет. */
const HOME = "../sheet.html?site=arena&page=game";
const home = () => served((def, r) => (def === "workshop.get" && r.def ? { ...r, def: { ...r.def, map: "game", places: [{ path: "game", title: "Игра" }, ...r.def.places.map((p: any) => ({ ...p, path: `game/${p.path}` }))], boards: Object.fromEntries(Object.entries<any>(r.def.boards).map(([k, b]) => [k, b.place ? { ...b, place: `game/${b.place}` } : b])) } } : def === "memory.book" ? { ...r, aims: r.aims.map((a: any) => ({ ...a, place: `game/${a.place}` })), docs: [{ id: "game", place: "game", kind: "view", title: "Игра", page: HOME }, ...r.docs.map((d: any) => (d.place && !d.shared ? { ...d, id: d.id === d.place.replaceAll("/", "-") ? `game-${d.id}` : d.id, place: `game/${d.place}` } : d))] } : r));
/** Корневая сессия «Арены»: с ней на карте говорят. */
const root = () => { seat("coder-2"); crown(apiModule.mock!, "arena", "coder-2@server"); };
describe("карта", () => {
  it("первым экраном — лист корня во весь экран; числа, цель и хозяин — по местам и записям; дел и чисел проекта на нём нет", async () => {
    home();
    open("/workshop/arena");
    const m = await map();
    expect([...document.querySelector(".mv-page")!.children].map((x) => x.className.split(" ")[0])).toEqual(["sh-head", "mv"]);
    expect([m.sheet(), new URL(m.frame.src).search, m.live().self]).toEqual([{ page: HOME, name: "" }, "?site=arena&page=game", "at/game"]);
    // чьё: пробы 24 дек. — «кто отвечает» по карте называли 3 из 3
    expect([m.live().of["at/game/fight"], m.live().of["at/game/farm"]]).toEqual([expect.objectContaining({ goal: "бой без смертей на любой карте", owner: "Хозяин боя с толпой", nobody: false }), { work: 1, wait: 1, bad: 0, nobody: true }]);
    m.answer("Как устроена игра");
    expect([text(".mv-top h2"), screen.queryByRole("link", { name: "Выше" })]).toEqual([["Как устроена игра"], null]);
  });
  it("тикет стоит в своей области: по файлам и записям в тексте; ничего не назвал — по месту доски; каждый ровно один раз", async () => {
    const of = async (area: string) => { const p = open(`/workshop/arena/boards?a=${area}`); await seen(".bd .tr[data-ticket]"); await still(); const l = all(".bd .tr[data-ticket]").map((x) => x.dataset.ticket!.split("-").at(-1)!); p.unmount(); return l; };
    const by = Object.fromEntries(await Promise.resolve().then(async () => { const l: Array<[string, string[]]> = []; for (const id of ["fight", "move", "farm"]) l.push([id, await of(id)]); return l; }));
    expect([by.fight, by.farm]).toEqual([expect.arrayContaining(["w57", "w58"]), expect.arrayContaining(["w66", "w61"])]);
    const once = Object.values(by).flat();
    expect(new Set(once).size).toBe(once.length);
  });
  // чьё: замер на рабочем флоте 24 дек. — реестр записей отвечает две секунды, доски — полсекунды (w1286)
  it("реестр записей ещё читается — «Дела» уже на экране целиком; пришёл — «Новое за неделю» встало последним и ничего не сдвинуло", async () => {
    let answer = () => {};
    const gate = new Promise<void>((go) => (answer = go)), parts = () => [...document.querySelector(".page.shop")!.children].map((x) => x.className.split(" ")[0]);
    served((def, r) => (def === "memory.book" ? gate.then(() => r) : r));
    open("/workshop/arena/deeds");
    await seen(".road");
    await waitFor(() => expect(all(".look a")).toHaveLength(3));
    const was = parts();
    expect([was.at(-1), all('[role="alert"]').length]).toEqual(["road", 0]);
    answer();
    await seen(".nw a[data-page]");
    expect(parts()).toEqual([...was, "nw"]);
  });
  // чьё: page/d-atlas, «Договор» — у области появится своя запись, и лишней фичей в ней она быть не должна
  it("запись о самом месте — не часть карты: её имя — путь места через дефис", () => {
    const doc = (id: string, place: string) => ({ id, place, kind: "view", title: id }), def = { map: "sys", places: [{ path: "sys/work", title: "Работа" }], roles: {}, boards: {} } as never, s = shopOf([], { machines: {}, sessions: {}, you: undefined } as never, Date.now());
    expect([...atlasOf(s, def, { docs: [doc("sys-work", "sys/work"), doc("boards", "sys/work")], refs: [], aims: [] }).feats.keys()]).toEqual(["boards"]);
  });
  it("сменилось состояние сессии — раскладка тикетов та же: по записям она считается один раз на реестр", async () => {
    const s = shopOf([], { machines: {}, sessions: {}, you: undefined } as never, Date.now()), def = { map: "", places: [{ path: "fight", title: "Бой" }], roles: {}, boards: {} } as never, book = { docs: [{ id: "rewind", place: "fight", kind: "feature", title: "Карточки", code: ["bot/**"] }], refs: [], aims: [] }, spot = spotOf(def, book);
    expect(atlasOf(s, def, book).feats.get("rewind")!.area).toBe("fight");
    expect([spotOf(def, book) === spot, spotOf(def, { ...book }) === spot]).toEqual([true, false]);
  });
  // чьё: дела владельца руками, 24 дек. — «253 в проде» открывало 312 сделанных, а сверху стояло 311
  it("сделанное: «в проде» — слитое и выложенное, «сделано» — остальное; открывают ровно своё, вместе — число сверху; закрытый вопрос человеку в них не входит", async () => {
    const T = Date.now(), over = (n: number, more: object) => ({ id: `arena-w${n}`, board: "problems", title: `Готово ${n}`, refs: ["page/rewind"], state: "closed", outcome: "done", since: T - 7_200_000, moved: T - 60_000, ...more });
    served((def, r) => (def === "board.get" && r.boards ? { boards: r.boards.map((b: any) => ({ ...b, ended: [...(b.ended ?? []), ...(b.name === "problems" ? [...Array.from({ length: 5 }, (_, i) => over(810 + i, { merged: T - 60_000 })), over(816, {})] : b.owner === "human" ? [over(820, { board: b.name })] : [])] })) } : r));
    open("/workshop/arena/deeds");
    const top = await waitFor(() => { const n = Number(text('.ps[aria-label="Скорость"] h2 b')[0]); expect(n).toBeGreaterThan(5); return n; }), line = await seen('.rr[data-line="all"]');
    const live = line.querySelector<HTMLAnchorElement>(".rr-live a")!, made = line.querySelector<HTMLAnchorElement>(".rr-done a.pack")!;
    expect([Number(live.textContent) + Number(made.textContent), live.getAttribute("href"), live.title, made.getAttribute("href")]).toEqual([top, "/workshop/arena/boards?p=done&d=live", `В проде за сутки: ${live.textContent}`, "/workshop/arena/boards?p=done&d=made"]);
    fireEvent.click(made);
    await seen(".bd .tr");
    expect([all(".bd .tr[data-ticket]").length, text(".bd-picks > *")]).toEqual([Number(made.textContent), ["сделано", `сделано за сутки${made.textContent}`]]);
    // чьё: проба 24 дек. — сделанное без запроса стояло «в проде», хотя прод тут ни при чём
    expect(document.querySelector('.bd .tr[data-ticket="arena-w816"]')).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Убрать отбор: сделано" }));
    await waitFor(() => expect(all(".bd .tr[data-ticket]").length).toBe(top));
  });
  // чьё: свежий взгляд и дела владельца руками, 24 дек. — «завтра 40» вело к 84, «в проде 253» к 312: число проверяли по одному, а не все
  it("каждое число карты и «Дел» открывает ровно столько тикетов, сколько обещает; отбор снимается нажатием", async () => {
    const T = Date.now(), D = 86_400_000;
    let n = 830;
    const many = (more: object) => Array.from({ length: 4 }, () => ({ id: `arena-w${n++}`, board: "problems", title: `Ход ${n}`, refs: ["page/rewind"], state: "free", since: T - 3_600_000, moved: T - 3_600_000, ...more })), due = (days: number) => ({ due: T + days * D, term: { at: T + days * D, or: "снять" } });
    const open4 = [...many({}), ...many({ stands: T - 7_200_000 }), ...many({ state: "taken", holder: "coder@server" }), ...[0.1, 1, 2, 3, 4, 9].flatMap((d) => many(due(d))), ...many({ waits: ["team/arena#1"] })];
    const over = [...many({ state: "closed", outcome: "done", merged: T - 60_000 }), ...many({ state: "closed", outcome: "done", merged: T - 9 * 3_600_000 }), ...many({ state: "closed", outcome: "done", moved: T - 30 * 3_600_000 })];
    served((def, r) => (def === "board.get" && r.boards ? { boards: r.boards.map((b: any) => (b.name === "problems" ? { ...b, tickets: [...b.tickets, ...open4], ended: [...(b.ended ?? []), ...over] } : b)) } : r));
    const links = async (css: string, of: string) => { const p = open("/workshop/arena/deeds"); await seen(css); await still(); const l = all(css).map((a) => [a.closest<HTMLElement>("[data-line], [data-place]")!.dataset[of]!, a.getAttribute("href")!, Number(a.textContent)] as const); p.unmount(); return l; };
    const first = open("/workshop/arena?at=fight"), { of } = (await map()).live(), P = { work: "work", wait: "wait+free", bad: "stuck" };
    first.unmount();
    const signs = ["fight", "move", "farm"].flatMap((a) => Object.entries(P).flatMap(([k, p]) => (of[`at/${a}`][k] ? [[a, `/workshop/arena/boards?a=${a}&p=${p}`, of[`at/${a}`][k]] as const] : []))), every = [...signs, ...await links(".road [data-line] :is(a.tmk.pack, a.rr-bar)", "line")];
    expect(new Set(signs.map(([, href]) => href.split("p=")[1]))).toEqual(new Set(["work", "wait+free", "stuck"]));
    expect(every.length).toBeGreaterThan(12);
    for (const [line, href, said] of every) {
      const p = open(href);
      await seen(".bd-picks");
      expect([line, href, all(".bd .tr[data-ticket]").length]).toEqual([line, href, said]);
      p.unmount();
    }
    open("/workshop/arena/boards?a=fight&p=wait+free");
    await seen(".bd .tr");
    const both = all(".bd .tr[data-ticket]").length;
    expect(all('.bd-picks [aria-checked="true"]').map((x) => x.textContent.replace(/\d+$/, ""))).toEqual(["никто не взял", "ждёт"]);
    fireEvent.click(screen.getByRole("button", { name: "Убрать отбор: Бой" }));
    await waitFor(() => expect(all(".bd .tr[data-ticket]").length).toBeGreaterThan(both));
  });
  it("в адресе досок область, а память не ответила — причина и «Повторить», а не ноль тикетов", async () => {
    let down = true;
    served((def, r) => { if (def === "memory.book" && down) throw new CallError("timeout", "память молчит"); return r; });
    open("/workshop/arena/boards?a=fight");
    await screen.findByText(/память молчит/);
    expect(all(".bd").length).toBe(0);
    down = false;
    fireEvent.click(screen.getByRole("button", { name: /Повторить/ }));
    await seen(".bd .tr");
    expect(screen.getByRole("button", { name: "Убрать отбор: Бой" })).toBeTruthy();
  });
  // чьё: свежий взгляд 24 дек. — листал новое, открыл запись, «Назад» — и снова верх
  it("«Назад» из записи возвращает к тому же месту «Дел», хотя всё читается заново", async () => {
    open("/workshop/arena/deeds");
    await seen(".nw");
    fireEvent.scroll(Object.assign(document.querySelector(".scroll")!, { scrollTop: 420 }));
    fireEvent.click(screen.getByRole("tab", { name: "Доски" }));
    await seen(".bd");
    // браузер не прокрутит к тому, чего на экране ещё нет: пока его нет, место остаётся нулём
    const set = vi.spyOn(HTMLElement.prototype, "scrollTop", "set").mockImplementation(function (this: HTMLElement, v: number) { this.dataset.top = this.querySelector(".nw, .bd") ? String(v) : "0"; });
    reads.clear();
    fireEvent.click(screen.getByText("назад"));
    await seen(".nw");
    expect(document.querySelector<HTMLElement>(".scroll")!.dataset.top).toBe("420");
    set.mockRestore();
  });
  // чьё: page/d-project-map — «Сказать: над картой — всему проекту»; приёмка code-front 24 дек. — слово записано, есть у проекта корневая или нет
  it("рядом с фразой — «Сказать проекту»: слово ложится тикетом и сразу стоит в «Вы просили», одним разом; на остальных разделах поля нет", async () => {
    open("/workshop/arena/deeds");
    const field = await screen.findByRole("textbox", { name: "Сказать проекту" }), spy = vi.spyOn(apiModule.api, "call");
    const said = "сначала боссы: двери подождут";
    fireEvent.change(field, { target: { value: said } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect([text(".asks .deed b")[0], text(".asks .deed small")[0], text(".asks .deed > span")[0]]).toEqual([said, "сказано сейчас", "никто не взял"]));
    expect(spy.mock.calls.filter(([d]) => ["board.do", "message"].includes((d as { name: string }).name)).map((c) => c[1])).toEqual([{ do: "post", project: "arena", title: said, line: said }]);
    fireEvent.click(screen.getByRole("tab", { name: "Доски" }));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Сказать проекту" })).toBeNull());
  });
  it("память не ответила — причина и «Повторить» на месте карты, разделы целы", async () => {
    let down = true;
    served((def, r) => { if (def === "memory.book" && down) throw new CallError("timeout", "память молчит"); return r; });
    open("/workshop/arena");
    await screen.findByText(/память молчит/);
    expect(all(".sh-head nav a").length).toBe(7);
    down = false;
    fireEvent.click(screen.getByRole("button", { name: /Повторить/ }));
    await seen(".mv");
  });
  // чьё: приёмка code-front, 24 дек. — машина проекта обновляется позже страницы: на её прежнем реестре карта падала целиком
  it.each([["схем никто не одобрил", []], ["реестр отдала машина старше страницы: списка схем в нём нет", undefined]] as const)("«Направления» нет, %s — карта стоит, целей на ней нет", async (_, aims) => {
    served((def, r) => (def === "memory.book" ? { ...r, vision: undefined, aims } : r));
    open("/workshop/arena?at=fight");
    expect((await map()).live().of["at/fight"].goal).toBeUndefined();
  });
  it("«Дела» кончаются новым за неделю: что стало иначе, ссылкой на запись; старше недели — уже не новое", async () => {
    open("/workshop/arena/deeds");
    const news = await screen.findByRole("region", { name: "Новое за неделю" });
    expect([...news.querySelectorAll("a")].map((x) => [x.getAttribute("href"), x.querySelector("span")!.textContent])).toEqual([["/docs/arena/page/work-list", "дверь на Валах поместья бот больше не ждёт"], ["/docs/arena/page/rewind", "у Лахланна кувырок больше не ведёт в стену"]]);
    served((def, r) => (def === "memory.book" ? { ...r, docs: r.docs.map((d: any) => (d.news ? { ...d, news: { ...d.news, at: Date.now() - 8 * 86_400_000 } } : d)) } : r));
    void reads.invalidateQueries();
    await waitFor(() => expect(document.querySelector(".nw")).toBeNull());
  });
  // чьё: 13 из 44 вопросов владельца о ходе sbdev за 10–23 дек. — «это уже в проде?»
  // и pmx6r0757-w1714: новость называет день, а час даёт правка записи — до неё выложено всё, значит, и новое там
  it("новое — «ещё не в проде», пока выложенное не дошло до правки записи или до конца дня новости; прода проект не назвал — ни слова", async () => {
    const DAY = 86_400_000, today = Math.floor(Date.now() / DAY) * DAY, edit = today + 100, at = (prod?: number) => (def: string, r: any) => (def === "book.get" ? { ...r, prod } : def === "memory.book" ? { ...r, docs: r.docs.map((d: any) => (d.news ? { ...d, at: edit, news: { ...d.news, at: today - (d.id === "rewind" ? 2 : 0) * DAY } } : d)) } : r);
    const soon = async () => { await screen.findByRole("region", { name: "Новое за неделю" }); await still(); return Object.fromEntries(all(".nw a[data-page]").map((x) => [x.dataset.page, x.querySelector("small")!.textContent === "ещё не в проде"])); };
    for (const [prod, want] of [[today - DAY / 2, { "work-list": true, rewind: false }], [today - 1.5 * DAY, { "work-list": true, rewind: true }], [edit - 1, { "work-list": true, rewind: false }], [edit, { "work-list": false, rewind: false }], [undefined, { "work-list": false, rewind: false }]] as const) {
      reads.clear();
      served(at(prod));
      const p = open("/workshop/arena/deeds");
      expect(await soon()).toEqual(want);
      p.unmount();
      vi.restoreAllMocks();
    }
  });
  // чьё: свежий взгляд 24 дек. — 63 карточки, на телефоне 28 экранов вбок; порядок — приёмка code-front: совсем нового в счёте пользования ещё нет
  it("нового много — первым совсем новое, за ним то, чем пользуется смотрящий, дальше свежее; видно всё: списка полнее нет; отметки нет ни у кого — список стоит и без неё", async () => {
    const T = Date.now(), DAY = 86_400_000, feat = (id: string, place: string, days: number, more: object = {}) => ({ id, place, kind: "feature", title: `Фича ${id}`, code: [], news: { at: T - days * DAY, text: `слова ${id}`, ...more } });
    const docs = [...["a", "b", "c", "d", "e", "f"].map((id, i) => feat(id, "fight", i % 3)), feat("used", "move", 5), feat("often", "farm", 6), feat("born", "move/doors", 6, { fresh: true }), feat("old", "farm", 4)];
    const use = (page: string, n: number) => ({ page, sign: "ok", stuck: 0, refused: 0, again: 0, slow: 0, left: 0, people: [{ person: useFleet.getState().you!.person, n, days: 1, phone: 0, last: T }, { person: "~anya@example.com", n: 900, days: 9, phone: 0, last: T }] });
    const names = async (list: object[]) => { reads.clear(); served((def, r) => (def === "memory.book" ? { ...r, docs: list } : def === "use.get" ? { of: 30, rows: [use("used", 2), use("often", 40)] } : r)); const p = open("/workshop/arena/deeds"); await waitFor(() => expect(all(".nw a[data-page]").length).toBeGreaterThan(0)); await still(); const got = [all(".nw a[data-page]").map((x) => x.dataset.page), text(".nw em")]; p.unmount(); vi.restoreAllMocks(); return got; };
    expect(await names(docs)).toEqual([["born", "often", "used", "a", "d", "b", "e", "c", "f", "old"], ["впервые"]]);
    expect(await names(docs.map((d) => ({ ...d, news: { ...d.news, fresh: undefined } })))).toEqual([["often", "used", "a", "d", "b", "e", "c", "f", "old", "born"], []]);
  });
  // чьё: слово владельца 24 дек. — «трудно понять … куда идем»; проба: чего хочет проект без карты, не назвал ни один из четырёх читателей
  it("определение карты не назвало — первым стоят «Дела», над ними — куда идёт проект; память не ответила — нет ни фразы, ни отказа", async () => {
    let down = false;
    served((def, r) => { if (def === "memory.book" && down) throw new CallError("no_repo", "папки нет"); return def === "workshop.get" ? { ...r, def: { ...r.def, map: undefined } } : r; });
    const first = open("/workshop/arena");
    expect((await seen(".aim")).getAttribute("href")).toBe("/docs/arena/page/direction");
    expect([text(".sh-head nav a"), all(".mv").length]).toEqual([["Документы", "Дела", "Доски", "Сессии", "Числа", "Устройство"], 0]);
    first.unmount();
    reads.clear();
    down = true;
    open("/workshop/arena");
    await seen('.road[aria-label="Роадмап"]');
    await still();
    expect(all(".aim, .bad").length).toBe(0);
  });
  // чьё: слово владельца 24 дек. — переосмыслить движок карты: сессия вкладывает лист в лист, глубина любая (page/d-sheet)
  it("шесть листов вглубь и назад: адрес — цепочка, на каждом рамка показывает его; лист уже в цепочке обрезает её; соседнее место начинает заново", async () => {
    home();
    open("/workshop/arena");
    const m = await map(), step = async (to: string, chain: string, page: string, name = "", back = false) => { m.answer("лист"); m.post({ sb: "to", to }); await waitFor(() => expect([new URLSearchParams(at()).get("at") ?? "", m.sheet()]).toEqual([chain, { page: expect.stringMatching(new RegExp(`(page=|/)${page}(\\.html)?$|page=${page}&`)), name, ...(back && { back }) }])); };
    const down = [["at/game/fight", "game/fight", "fight"], ["page/rewind", "game/fight.rewind", "rewind"], ["#side", "game/fight.rewind~side", "rewind", "side"], ["#wall", "game/fight.rewind~side~wall", "rewind", "wall"], ["page/chest", "game/fight.rewind~side~wall.chest", "chest"], ["#lid", "game/fight.rewind~side~wall.chest~lid", "chest", "lid"]] as const;
    for (const [to, chain, page, name] of down) await step(to, chain, page, name);
    for (const [, chain, page, name] of down.slice(0, -1).toReversed()) await step("up", chain, page, name, true);
    await step("up", "", "game", "", true);
    await step("at/game/fight#row", "game/fight~row", "fight", "row");
    await step("page/rewind#side", "game/fight~row.rewind~side", "rewind", "side");
    await step("page/rewind", "game/fight~row.rewind", "rewind", "", true);
    await step("at/game/fight", "game/fight", "fight", "", true);
    await step("at/game", "", "game", "", true);
  });
  // чьё: совет перед выкладкой 24 дек. (w1486) — рамка ушла на чужой сайт, и числа проекта ушли ему
  it("числа и листы — только сайту записей; чужая страница в той же рамке экран не ведёт; адрес со страницы открывается, только если он http(s)", async () => {
    home();
    open("/workshop/arena");
    const m = await map(), ours = new URL(m.frame.src).origin, tab = vi.spyOn(window, "open").mockReturnValue(null);
    expect([...new Set(m.win.postMessage.mock.calls.map((c) => c[1]))]).toEqual([ours]);
    const was = m.sent().length;
    for (const say of [{ sb: "ready" }, { sb: "to", to: "at/game/fight" }, { sb: "to", href: "https://foreign.example/" }]) m.post(say, "https://foreign.example");
    expect([at(), m.sent().length, tab.mock.calls]).toEqual(["", was, []]);
    for (const href of ["javascript:alert(1)", "data:text/html,1", "https://other.example/a"]) m.post({ sb: "to", href });
    expect(tab.mock.calls).toEqual([["https://other.example/a", "_blank", "noopener"]]);
  });
  it("перезагрузка на любом листе стоит на нём же: рамка просит его, шапка зовёт именем листа, стрелка ведёт на лист выше", async () => {
    root();
    home();
    open("/workshop/arena?at=game/fight.rewind~side");
    const m = await map();
    expect([m.sheet(), m.live().self]).toEqual([{ page: expect.stringContaining("page=rewind"), name: "side" }, "page/rewind"]);
    m.answer("Куда отойти");
    expect([text(".mv-top h2"), text(".mv-here"), document.querySelector(".mv-doc")!.getAttribute("href")]).toEqual([["Куда отойти"], ["Бой › Карточки боссов › Куда отойти"], "/docs/arena/page/rewind"]);
    fireEvent.click(screen.getByRole("link", { name: "Выше" }));
    await waitFor(() => expect([new URLSearchParams(at()).get("at"), m.sheet().back]).toEqual(["game/fight.rewind", true]));
    fireEvent.click(screen.getByText("назад"));
    await waitFor(() => expect(m.sheet()).toEqual({ page: expect.stringContaining("page=rewind"), name: "side" }));
  });
  it("листа нет — открывается сама запись; у корня — «ещё не нарисовано»; не прочёлся — причина и «Повторить», лист тот же; ответ о прежнем листе ничего не меняет", async () => {
    home();
    const first = open("/workshop/arena"), m = await map();
    m.answer(null);
    // спрятана видимостью: без размеров (hidden) лист в рамке лёг бы пустым и остался таким
    expect([text(".mv-none"), path(), m.frame.style.visibility, m.frame.hidden]).toEqual([["Здесь ещё ничего не нарисовано"], "/workshop/arena", "hidden", false]);
    m.answer("Игра");
    m.post({ sb: "to", to: "at/game/fight" });
    await waitFor(() => expect(m.sheet().page).toContain("fight.html"));
    m.post({ sb: "shown", page: HOME, name: "", title: null });
    m.answer(null, { error: "сайт ответил 502" });
    expect([all(".mv-none").length, path(), !!screen.getByText("сайт ответил 502"), m.frame.style.visibility]).toEqual([0, "/workshop/arena", true, ""]);
    const asked = m.sent().filter((x) => x.sb === "sheet").length;
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    expect(m.sent().filter((x) => x.sb === "sheet").length).toBe(asked + 1);
    m.answer(null);
    await waitFor(() => expect(path()).toBe("/docs/arena/page/game-fight"));
    first.unmount();
    open("/workshop/arena?at=game/farm.questions");
    await waitFor(() => expect(path()).toBe("/docs/arena/page/questions"));
  });
  // чьё: совет перед выкладкой 24 дек. (w1488) — сайт отказал с порога, и на карте стоял его текст без хода дальше
  it("страница корня не открылась — причина и «Повторить» открывает её заново; открылась — листу говорят и тему экрана", async () => {
    home();
    open("/workshop/arena");
    const css = 'iframe[name="sb-map"]', first = await frameOf(css);
    fireEvent.load(first.frame);
    expect([!!screen.getByText("страница карты не открылась"), first.frame.style.visibility]).toEqual([true, "hidden"]);
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    const next = await frameOf(css);
    expect([next.frame === first.frame, screen.queryByText("страница карты не открылась")]).toEqual([false, null]);
    next.post({ sb: "ready" });
    fireEvent.load(next.frame);
    expect([next.frame.style.visibility, all(".mv-bad").length, next.sent().filter((x) => x.sb === "dark")]).toEqual(["", 0, [{ sb: "dark", on: false }]]);
  });
  it("карта названа, а областей в словаре нет — так и сказано", async () => {
    served((def, r) => (def === "workshop.get" ? { ...r, def: { ...r.def, places: [] } } : r));
    open("/workshop/arena");
    await waitFor(() => expect(text(".mv-none")).toEqual(["Здесь ещё ничего не нарисовано"]));
  });
  it("лист перерисовали — рамка показывает новый; пока человек пишет комментарий, стоит прежний", async () => {
    let hash = "a1", seenHash = "";
    served((def, r) => (def === "memory.book" ? ((seenHash = hash), { ...r, docs: r.docs.map((d: any) => (d.id === "fight" ? { ...d, hash } : d)) }) : r));
    open("/workshop/arena?at=fight");
    const m = await map(), asked = () => m.sent().filter((x) => x.sb === "sheet").length, redraw = async (h: string) => { hash = h; void reads.invalidateQueries(); await still(); await waitFor(() => expect(seenHash).toBe(h)); };
    expect(asked()).toBe(1);
    m.post({ sb: "write", on: true });
    await redraw("b2");
    expect(asked()).toBe(1);
    m.post({ sb: "write", on: false });
    expect(asked()).toBe(2);
    await redraw("c3");
    expect(asked()).toBe(3);
  });
  // чьё: слово владельца 24 дек. — «справа сессия чата, которая знает, где я сейчас»
  it("слово в разговоре уходит корневой сессии с листом и выбранным элементом первой строкой; комментарий к элементу — с его местом на странице", async () => {
    root();
    open("/workshop/arena?at=fight.rewind");
    const m = await map();
    m.answer("Карточки");
    m.post({ sb: "on", text: "Босс замахнулся" });
    const real = apiModule.api.call.bind(apiModule.api), spy = vi.spyOn(apiModule.api, "call"), field = document.querySelector<HTMLTextAreaElement>(".mv-chat textarea")!, said = () => spy.mock.calls.map((c) => c[1] as { text?: string }).flatMap((x) => (x?.text ? [x.text] : []));
    fireEvent.change(field, { target: { value: "почему стоит?" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(said()).toEqual(["[Карта: Бой › Карточки боссов › Босс замахнулся · page/rewind]\nпочему стоит?"]));
    const { page } = m.sheet();
    spy.mockImplementation((async (def: any, input: any, o?: any) => (def.name === "site.db" && /SELECT/.test(input.sql) ? { rows: [{ id: 7, page, block: "whole", el: "#hit", label: "Карточки · Босс замахнулся", text: "стрелку сюда" }] } : real(def, input, o))) as never);
    void reads.invalidateQueries();
    m.post({ sb: "note", id: 7 });
    await waitFor(() => expect(said().at(-1)).toBe("[Бой / Карточки боссов · page/rewind]\n«Карточки · Босс замахнулся» (#whole #hit): стрелку сюда"));
  });
});
