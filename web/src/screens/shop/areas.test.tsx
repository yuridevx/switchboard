// Карта — первый экран проекта: поле областей со знаками, вошли — рисунок области, глубже — лист части; справа разговор, который знает место. Дизайн — page/d-atlas.
import { CallError } from "@sb/protocol";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../../api.ts";
import { reads } from "../../reads.ts";
import { useFleet } from "../../store/fleet.ts";
import { shopOf } from "./model.ts";
import { atlasOf, spotOf } from "./useMap.ts";
import { crown } from "../../test-docs.tsx";
import { all, open, seat, seen, served, shopTests, text } from "./test-shop.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});
shopTests();
beforeEach(() => { vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000); vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(800); });
const still = () => waitFor(() => expect(reads.isFetching()).toBe(0)), at = () => screen.getByTestId("at").dataset.search;
const star = (id: string) => seen(`.star[data-place="${id}"]`), signs = (el: Element) => [...el.querySelectorAll<HTMLElement>(".sg")].map((x) => [x.getAttribute("aria-label"), x.getAttribute("href")]);
/** Корневая сессия «Арены»: с ней на карте говорят. */
const root = () => { seat("coder-2"); crown(apiModule.mock!, "arena", "coder-2@server"); };
/** Выбранное: область, часть или шаг хода — и слова о нём. */
const picked = () => all(".star.on, .at-thing.on, .fl-step.on").map((x) => x.dataset.place ?? x.dataset.part ?? x.dataset.step), press = (el: Element) => fireEvent.click(el);

describe("карта", () => {
  it("первым экраном — поле во весь экран: области словаря по порядку, у каждой знаки; дел, чисел и записей на нём нет", async () => {
    open("/workshop/arena");
    const fight = await star("fight"), farm = await star("farm");
    expect([...document.querySelector(".mv-page")!.children].map((x) => x.className.split(" ")[0])).toEqual(["sh-head", "mv"]);
    expect(all(".star").map((x) => [x.dataset.place, x.querySelector(".at-name")!.textContent])).toEqual([["fight", "Бой"], ["move", "Движение"], ["farm", "Ферма"]]);
    // чьё: пробы 24 дек. — «кто отвечает» по карте называли 3 из 3
    expect(signs(fight).slice(-2)).toEqual([["Цель: бой без смертей на любой карте", null], ["Хозяин боя с толпой", null]]);
    expect(signs(farm)).toEqual([["1 в работе", "/workshop/arena/boards?a=farm&p=work"], ["1 ждёт", "/workshop/arena/boards?a=farm&p=wait+free"], ["никто", null]]);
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
    const links = async (at: string, css: string, of: string) => { const p = open(at); await seen(css); await still(); const l = all(css).map((a) => [a.closest<HTMLElement>("[data-line], [data-place]")!.dataset[of]!, a.getAttribute("href")!, Number(a.textContent)] as const); p.unmount(); return l; };
    const map = await links("/workshop/arena", ".star a.sg", "place"), every = [...map, ...await links("/workshop/arena/deeds", ".road [data-line] :is(a.tmk.pack, a.rr-bar)", "line")];
    expect(new Set(map.map(([, href]) => href.split("p=")[1]))).toEqual(new Set(["work", "wait+free", "stuck"]));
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
    await star("fight");
  });
  // чьё: приёмка code-front, 24 дек. — машина проекта обновляется позже страницы: на её прежнем реестре карта падала целиком
  it.each([["схем никто не одобрил", []], ["реестр отдала машина старше страницы: списка схем в нём нет", undefined]] as const)("«Направления» нет, %s — карта стоит, целей на ней нет", async (_, aims) => {
    served((def, r) => (def === "memory.book" ? { ...r, vision: undefined, aims } : r));
    open("/workshop/arena");
    await star("fight");
    expect(all(".sg.goal").length).toBe(0);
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
  // и свежий взгляд 24 дек.: новость называет день, а не час — в день самой выкладки ещё неизвестно, вошла ли она
  it("новое — «ещё не в проде», пока его день не кончился раньше выкладки; прода проект не назвал — ни слова", async () => {
    const DAY = 86_400_000, today = Math.floor(Date.now() / DAY) * DAY, at = (prod?: number) => (def: string, r: any) => (def === "book.get" ? { ...r, prod } : def === "memory.book" ? { ...r, docs: r.docs.map((d: any) => (d.news ? { ...d, news: { ...d.news, at: today - (d.id === "rewind" ? 2 : 0) * DAY } } : d)) } : r);
    const soon = async () => { await screen.findByRole("region", { name: "Новое за неделю" }); await still(); return Object.fromEntries(all(".nw a[data-page]").map((x) => [x.dataset.page, x.querySelector("small")!.textContent === "ещё не в проде"])); };
    for (const [prod, want] of [[today - DAY / 2, { "work-list": true, rewind: false }], [today - 1.5 * DAY, { "work-list": true, rewind: true }], [Date.now(), { "work-list": true, rewind: false }], [undefined, { "work-list": false, rewind: false }]] as const) {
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
  // чьё: слово владельца 24 дек. — «меньше текста больше графики»; наведение на карте ничего не показывает, слова — у выбранного
  it("первое нажатие выбирает — слова рядом, второе ведёт внутрь; мимо и Escape снимают; знак ведёт к тикетам только у выбранной", async () => {
    root();
    open("/workshop/arena");
    const fight = await star("fight"), farm = await star("farm"), name = (el: Element) => el.querySelector(".at-name")!;
    press(farm.querySelector("a.sg.work")!);
    expect([picked(), at()]).toEqual([["farm"], ""]);
    press(name(fight));
    expect([picked(), text(".mv-here")]).toEqual([["fight"], ["Бой"]]);
    expect(text('.fd-tip[role="status"]')[0]).toMatch(/^Как бот бьётся и чем бьёт\. .*цель: бой без смертей на любой карте · отвечает Хозяин боя с толпой$/);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(picked()).toEqual([]);
    press(name(fight));
    press(document.querySelector(".fd-box")!);
    expect(picked()).toEqual([]);
    press(name(fight));
    press(name(fight));
    await waitFor(() => expect(at()).toBe("?at=fight"));
    await waitFor(() => expect(picked()).toEqual([]));
  });
  // чьё: вход владельца 24 дек. — «перегруз стрелок»
  it("путей на поле не больше шести, у выбранной видны все её; соседи открытой области — портретами", async () => {
    const places = Array.from({ length: 9 }, (_, i) => ({ path: `p${i}`, title: `Место ${i}` })), refs = places.flatMap((a, i) => places.flatMap((b, n) => (i !== n ? [{ from: a.path, to: `at/${b.path}`, text: `${i} для ${n}` }] : [])));
    served((def, r) => (def === "workshop.get" ? { ...r, def: { ...r.def, places } } : def === "memory.book" ? { ...r, refs, docs: places.map((p) => ({ id: p.path, place: p.path, kind: "feature", title: p.title, code: [] })) } : r));
    open("/workshop/arena");
    const ways = () => all(".fd-ways > path").length;
    await star("p8");
    expect([ways() <= 6, ways() > 0]).toEqual([true, true]);
    press((await star("p8")).querySelector(".at-name")!);
    expect(all(".fd-ways > path.on").length).toBe(16);
    press((await star("p8")).querySelector(".at-name")!);
    await waitFor(() => expect([all(".fd-near .in a").length, all(".fd-near .out a").length]).toEqual([8, 8]));
  });
  // чьё: page/d-atlas, «Сцена» — страницы пишут сессии, а в адресе приложения лежит пропуск человека
  it("вошли в область: рисунок стоит картинками data:, а не кодом; часть с записью ведёт на свой лист, в шапке — что над ней делается", async () => {
    open("/workshop/arena?at=fight");
    const things = await waitFor(() => { const l = all(".at-thing"); expect(l).toHaveLength(2); return l; });
    expect([all<HTMLImageElement>(".star.open img").every((x) => x.src.startsWith("data:image/svg+xml")), document.querySelector(".mv [data-part] svg [data-part]")]).toEqual([true, null]);
    expect(things.map((x) => [x.getAttribute("href"), x.querySelector("b")!.textContent])).toEqual([["/workshop/arena?at=fight&in=rewind", "Карточки боссов"], ["/workshop/arena?at=fight&in=fork", "Выбор цели"]]);
    expect(things.flatMap((x) => [...x.querySelectorAll(".sg.bad")].map((y) => y.getAttribute("aria-label")))).toEqual([expect.stringMatching(/^люди спотыкаются: \d+$/)]);
    expect([text(".mv-top h2"), document.querySelector(".mv-back")!.getAttribute("href")]).toEqual([["Бой"], "/workshop/arena"]);
  });
  it("лист части — ход из её записи; шаг со своим листом ведёт глубже, без него — только слова; «Выше» возвращает на лист", async () => {
    root();
    open("/workshop/arena?at=fight&in=rewind");
    const step = (key: string) => seen(`.fl-step[data-step="${key}"]`), hit = (el: Element) => { el.getBoundingClientRect = () => ({ x: 0, y: 0, width: 0, height: 0 }) as DOMRect; press(el); };
    hit(await step("0 1"));
    expect([picked(), text('.fd-tip[role="status"]'), text(".mv-here")]).toEqual([["0 1"], ["Карточка узнаёт удар по первому кадру."], ["Бой › Карточки боссов › Босс замахнулся"]]);
    hit(await step("0 1"));
    expect([picked(), at()]).toEqual([[], "?at=fight&in=rewind"]);
    hit(await step("0 3"));
    hit(await step("0 3"));
    await waitFor(() => expect([at(), text(".mv-top h2"), text(".fl-head")]).toEqual(["?at=fight&in=rewind%7Eside", ["Куда отойти"], ["Куда отойти"]]));
    press(screen.getByRole("link", { name: "Выше" }));
    await waitFor(() => expect(at()).toBe("?at=fight&in=rewind"));
    expect(document.querySelector(".mv-doc")!.getAttribute("href")).toBe("/docs/arena/page/rewind");
  });
  // чьё: замечание дизайнера 24 дек. — на рисунке не видно, какой предмет раскрывается
  it("у части есть свой рисунок — показан он, а не ход; уголок стоит у предмета, который раскрывается, и второе нажатие ведёт в него", async () => {
    const real = apiModule.mock!.text.bind(apiModule.mock);
    vi.spyOn(apiModule.mock!, "text").mockImplementation((url) => (url.includes("page=chest") && url.includes(".html") ? '<svg data-sheet="" viewBox="0 0 1200 900"><g data-part="#side" data-name="Сторона" data-at="300 300 90"/><g data-part="wall" data-name="Стена" data-at="800 300 90" data-tip="Мимо неё"/><g data-part="page/work-list" data-at="600 600 90"/></svg>' : real(url)));
    open("/workshop/arena?at=move&in=chest");
    await seen(".lf .at-thing");
    expect(all(".lf .at-thing").map((x) => [x.querySelector("span > b")!.textContent, x.getAttribute("href"), !!x.querySelector(".at-more")])).toEqual([["Сторона", "/workshop/arena?at=move&in=chest%7Eside", true], ["Стена", null, false], ["Проход через двери", "/workshop/arena?at=move&in=chest.work-list", true]]);
    expect([all(".fl-step").length, all(".star.open .at-more").length]).toEqual([0, 0]);
    const wall = all(".lf .at-thing > span")[1];
    press(wall);
    expect([picked(), text('.fd-tip[role="status"]')]).toEqual([["wall"], ["Мимо неё"]]);
    for (let i = 0; i < 2; i++) press(all(".lf .at-thing > span")[0]);
    await waitFor(() => expect(at()).toBe("?at=move&in=chest%7Eside"));
  });
  // чьё: совет о поезде 83 (w1464) — запись новее рисунка области: с карты к ней было не попасть, а по ссылке ход ложился на рисунок
  it("части нет на рисунке области — она названа словом и открывается; рисунок под её листом гаснет", async () => {
    served((def, r) => (def === "memory.book" ? { ...r, docs: [...r.docs, { ...r.docs.find((d: any) => d.id === "chest"), id: "late", place: "fight", title: "Запоздалая", drawn: undefined, page: "../doc.html?site=arena&page=rewind&late=1" }] } : r));
    open("/workshop/arena?at=fight");
    const late = await waitFor(() => { const l = all(".mv-bare a").find((x) => x.textContent === "Запоздалая"); expect(l).toBeTruthy(); return l!; });
    expect(all(".at-thing > span > b").map((x) => x.textContent)).not.toContain("Запоздалая");
    press(late);
    await seen(".fl-step");
    expect([at(), all(".mv-bare").length, document.querySelector(".fd-world")!.classList.contains("deep")]).toEqual(["?at=fight&in=late", 0, true]);
  });
  it("карта названа, а областей в словаре нет — так и сказано", async () => {
    served((def, r) => (def === "workshop.get" ? { ...r, def: { ...r.def, places: [] } } : r));
    open("/workshop/arena");
    await waitFor(() => expect(text(".mv-none")).toEqual(["Здесь ещё ничего не нарисовано"]));
  });
  // чьё: слово владельца 24 дек. — «справа сессия чата, которая знает, где я сейчас»
  it("слово в разговоре уходит корневой сессии с местом первой строкой; команда — как есть", async () => {
    root();
    open("/workshop/arena?at=fight&in=rewind");
    await seen('.fl-step[data-step="0 1"]');
    const spy = vi.spyOn(apiModule.api, "call"), field = document.querySelector<HTMLTextAreaElement>(".mv-chat textarea")!, said = () => spy.mock.calls.map((c) => c[1] as { text?: string }).flatMap((x) => (x?.text ? [x.text] : []));
    fireEvent.change(field, { target: { value: "почему стоит?" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(said()).toEqual(["[Карта: Бой › Карточки боссов · page/rewind]\nпочему стоит?"]));
  });
  it("рисунка у области нет — её записи кружками; нет и записей — карта стоит; текст записи не отдали — причина и «Повторить»", async () => {
    const drop = (place: string) => served((def, r) => (def === "memory.book" ? { ...r, docs: r.docs.filter((d: any) => !String(d.place).startsWith(place)) } : r));
    const farm = open("/workshop/arena?at=farm");
    await waitFor(() => expect(text(".at-thing b:not(.at-dot):not(.sg b)")).toEqual(expect.arrayContaining(["Окна фермы", "Кадры боя"])));
    expect(all(".at-thing .at-dot").length).toBe(all(".at-thing").length);
    farm.unmount();
    reads.clear();
    drop("fight");
    const bare = open("/workshop/arena?at=fight");
    await waitFor(() => expect([text(".mv-top h2"), all(".at-thing").length, text(".mv-none")]).toEqual([["Бой"], 0, ["Здесь ещё ничего не нарисовано"]]));
    bare.unmount();
    vi.restoreAllMocks();
    reads.clear();
    const none = open("/workshop/arena?at=farm&in=questions");
    await screen.findByText("Здесь ещё ничего не нарисовано");
    none.unmount();
    vi.spyOn(apiModule.mock!, "text").mockImplementation((url) => { if (url.endsWith("art.css")) return ""; throw new Error("сайт ответил 502"); });
    open("/workshop/arena?at=fight&in=fork");
    await screen.findByText(/502/);
  });
});
