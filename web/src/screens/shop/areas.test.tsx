// Карта — первый экран проекта: области рисунками, что в них делается, куда идут и кто отвечает; вошли — сцена и работа области. Дизайн — page/d-atlas,
// «делай» архитектора 24 дек. 2026.
import { CallError } from "@sb/protocol";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import * as apiModule from "../../api.ts";
import { reads } from "../../reads.ts";
import { useFleet } from "../../store/fleet.ts";
import { shopOf } from "./model.ts";
import { atlasOf, spotOf } from "./useMap.ts";
import { all, open, seen, served, shopTests, text } from "./test-shop.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});
shopTests();
const row = (id: string) => seen(`.areas .rr[data-line="${id}"]`), still = () => waitFor(() => expect(reads.isFetching()).toBe(0));
const cell = (id: string) => seen(`.at-cell[data-place="${id}"]`), facts = (el: Element) => [...el.querySelectorAll(".ar-n a")].map((x) => [x.textContent, x.getAttribute("href")]);

describe("карта", () => {
  it("первым экраном: направление, выложенное, числа, области; порядок строк — «Весь проект», словарь мест, «Вне областей»", async () => {
    open("/workshop/arena");
    await row("all");
    await still();
    expect([...document.querySelector(".page.shop")!.children].map((x) => x.className.split(" ")[0])).toEqual(["sh-head", "aim-row", "pulse", "mp", "nw"]);
    expect(all(".mp > div > *").map((x) => x.className.split(" ")[0])).toEqual(["road", "deeds", "look"]);
    expect(all(".areas :is([data-line], [data-place])").map((x) => [x.dataset.line ?? x.dataset.place, x.querySelector(".rr-name b, .at-name")!.textContent])).toEqual([["all", "Весь проект"], ["fight", "Бой"], ["move", "Движение"], ["farm", "Ферма"], ["rest", "Вне областей"]]);
    expect([text(".aim"), document.querySelector(".aim")!.getAttribute("href")]).toEqual([["Герой проходит игру сам, а человек только смотрит, где стало лучше."], "/docs/arena/page/direction"]);
  });
  it("тикет стоит в своей области: по файлам и записям в тексте; ничего не назвал — по месту доски; каждый ровно один раз", async () => {
    const of = async (area: string) => { const p = open(`/workshop/arena/boards?a=${area}`); await seen(".bd .tr[data-ticket]"); await still(); const l = all(".bd .tr[data-ticket]").map((x) => x.dataset.ticket!.split("-").at(-1)!); p.unmount(); return l; };
    const by = Object.fromEntries(await Promise.resolve().then(async () => { const l: Array<[string, string[]]> = []; for (const id of ["fight", "move", "farm", "-"]) l.push([id, await of(id)]); return l; }));
    expect([by.fight, by.farm]).toEqual([expect.arrayContaining(["w57", "w58"]), expect.arrayContaining(["w66", "w61"])]);
    const once = Object.values(by).flat();
    expect(new Set(once).size).toBe(once.length);
  });
  // чьё: замер на рабочем флоте 24 дек. — реестр записей отвечает две секунды, доски — полсекунды (w1286)
  it("реестр записей ещё читается — кто работает, скорость и что держит уже на экране; пришёл — под ними встала карта", async () => {
    let answer = () => {};
    const gate = new Promise<void>((go) => (answer = go));
    served((def, r) => (def === "memory.book" ? gate.then(() => r) : r));
    open("/workshop/arena");
    await seen('.pulse [aria-label="Сессии"]');
    expect([all(".areas").length, all('[role="alert"]').length, all(".sh-wait").length]).toEqual([0, 0, 1]);
    answer();
    await cell("fight");
    expect(all(".sh-wait").length).toBe(0);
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
  // чьё: свежий взгляд 24 дек. — «завтра 40» вело к 84 ждущим, «Вне областей» — ко всем 135
  it("число области ведёт ровно к её тикетам: область и состояние — в адресе досок; снимаются нажатием", async () => {
    served((def, r) => (def === "board.get" && r.boards ? { boards: r.boards.map((b: any) => (b.name === "problems" ? { ...b, tickets: [...b.tickets, ...Array.from({ length: 5 }, (_, i) => ({ id: `arena-w${800 + i}`, board: "problems", title: `Ход ${i}`, refs: ["page/rewind"], state: "free", since: Date.now() - 3_600_000, moved: 1 }))] } : b)) } : r));
    open("/workshop/arena");
    const pack = await seen('[data-place="fight"] .ar-n a.free'), n = parseInt(pack.textContent);
    expect(pack.getAttribute("href")).toBe("/workshop/arena/boards?a=fight&p=free");
    fireEvent.click(pack);
    await seen(".bd .tr");
    expect(all(".bd .tr[data-ticket]").length).toBe(n);
    fireEvent.click(screen.getByRole("button", { name: "Убрать отбор: Бой" }));
    await waitFor(() => expect(all(".bd .tr[data-ticket]").length).toBeGreaterThan(n));
    expect(screen.queryByRole("button", { name: "Убрать отбор: Бой" })).toBeNull();
  });
  // чьё: дела владельца руками, 24 дек. — «253 в проде» открывало 312 сделанных, а сверху стояло 311
  it("сделанное: «в проде» — слитое и выложенное, «сделано» — остальное; открывают ровно своё, вместе — число сверху; закрытый вопрос человеку в них не входит", async () => {
    const T = Date.now(), over = (n: number, more: object) => ({ id: `arena-w${n}`, board: "problems", title: `Готово ${n}`, refs: ["page/rewind"], state: "closed", outcome: "done", since: T - 7_200_000, moved: T - 60_000, ...more });
    served((def, r) => (def === "board.get" && r.boards ? { boards: r.boards.map((b: any) => ({ ...b, ended: [...(b.ended ?? []), ...(b.name === "problems" ? [...Array.from({ length: 5 }, (_, i) => over(810 + i, { merged: T - 60_000 })), over(816, {})] : b.owner === "human" ? [over(820, { board: b.name })] : [])] })) } : r));
    open("/workshop/arena");
    const top = await waitFor(() => { const n = Number(text('.ps[aria-label="Скорость"] h2 b')[0]); expect(n).toBeGreaterThan(5); return n; }), line = await row("all");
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
  it("каждое число карты и «Дел» открывает ровно столько тикетов, сколько обещает: любое состояние, сделанное — в проде и ещё нет", async () => {
    const T = Date.now(), D = 86_400_000;
    let n = 830;
    const many = (more: object) => Array.from({ length: 4 }, () => ({ id: `arena-w${n++}`, board: "problems", title: `Ход ${n}`, refs: ["page/rewind"], state: "free", since: T - 3_600_000, moved: T - 3_600_000, ...more })), due = (days: number) => ({ due: T + days * D, term: { at: T + days * D, or: "снять" } });
    const open4 = [...many({}), ...many({ stands: T - 7_200_000 }), ...many({ state: "taken", holder: "coder@server" }), ...[0.1, 1, 2, 3, 4, 9].flatMap((d) => many(due(d))), ...many({ waits: ["team/arena#1"] })];
    const over = [...many({ state: "closed", outcome: "done", merged: T - 60_000 }), ...many({ state: "closed", outcome: "done", merged: T - 9 * 3_600_000 }), ...many({ state: "closed", outcome: "done", moved: T - 30 * 3_600_000 })];
    served((def, r) => (def === "board.get" && r.boards ? { boards: r.boards.map((b: any) => (b.name === "problems" ? { ...b, tickets: [...b.tickets, ...open4], ended: [...(b.ended ?? []), ...over] } : b)) } : r));
    const links = async (at: string, css: string) => { const p = open(at); await seen(css); await still(); const l = all(`${css} :is(a.tmk.pack:not([data-ticket]), a.rr-bar), .ar-n a`).map((a) => [a.closest<HTMLElement>(".rr, .at-cell")!.dataset.line ?? a.closest<HTMLElement>(".at-cell")!.dataset.place, a.getAttribute("href")!, Number((a.closest(".ar-n") ? a.querySelector("b")! : a).textContent)] as const); p.unmount(); return l; };
    const every = [...await links("/workshop/arena", ".areas [data-line]"), ...await links("/workshop/arena/deeds", ".road [data-line]")];
    expect(every.length).toBeGreaterThan(20);
    for (const [line, href, said] of every) {
      const p = open(href);
      await seen(".bd-picks");
      expect([line, href, all(".bd .tr[data-ticket]").length]).toEqual([line, href, said]);
      p.unmount();
    }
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
  // чьё: свежий взгляд 24 дек. — листал новое, открыл запись, «Назад» — и снова верх карты
  it("«Назад» из записи возвращает к тому же месту карты, хотя карта читается заново", async () => {
    open("/workshop/arena");
    await cell("fight");
    fireEvent.scroll(Object.assign(document.querySelector(".scroll")!, { scrollTop: 420 }));
    fireEvent.click(screen.getByRole("tab", { name: "Доски" }));
    await seen(".bd");
    // браузер не прокрутит к тому, чего на экране ещё нет: пока карты нет, место остаётся нулём
    const set = vi.spyOn(HTMLElement.prototype, "scrollTop", "set").mockImplementation(function (this: HTMLElement, v: number) { this.dataset.top = this.querySelector(".areas, .bd") ? String(v) : "0"; });
    reads.clear();
    fireEvent.click(screen.getByText("назад"));
    await cell("fight");
    expect(document.querySelector<HTMLElement>(".scroll")!.dataset.top).toBe("420");
    set.mockRestore();
  });
  // чьё: page/d-project-map — «Сказать: над картой — всему проекту»; приёмка code-front 24 дек. — слово записано, есть у проекта корневая или нет
  it("рядом с фразой — «Сказать проекту»: слово ложится тикетом и сразу стоит в «Вы просили», одним разом; на остальных разделах поля нет", async () => {
    open("/workshop/arena");
    const field = await screen.findByRole("textbox", { name: "Сказать проекту" }), spy = vi.spyOn(apiModule.api, "call");
    const said = "сначала боссы: двери подождут";
    fireEvent.change(field, { target: { value: said } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect([text(".asks .deed b")[0], text(".asks .deed small")[0], text(".asks .deed > span")[0]]).toEqual([said, "сказано сейчас", "никто не взял"]));
    expect(spy.mock.calls.filter(([d]) => ["board.do", "message"].includes((d as { name: string }).name)).map((c) => c[1])).toEqual([{ do: "post", project: "arena", title: said, line: said }]);
    fireEvent.click(screen.getByRole("tab", { name: "Доски" }));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Сказать проекту" })).toBeNull());
  });
  it("память не ответила — причина и «Повторить» на месте областей, числа и разделы целы", async () => {
    let down = true;
    served((def, r) => { if (def === "memory.book" && down) throw new CallError("timeout", "память молчит"); return r; });
    open("/workshop/arena");
    await screen.findByText(/память молчит/);
    expect([all(".pulse").length, all(".sh-head nav a").length]).toEqual([1, 7]);
    down = false;
    fireEvent.click(screen.getByRole("button", { name: /Повторить/ }));
    await cell("fight");
  });
  // чьё: приёмка code-front, 24 дек. — машина проекта обновляется позже страницы: на её прежнем реестре карта падала целиком
  it.each([["схем никто не одобрил", []], ["реестр отдала машина старше страницы: списка схем в нём нет", undefined]] as const)("«Направления» нет, %s — карта стоит, у областей — что это", async (_, aims) => {
    served((def, r) => (def === "memory.book" ? { ...r, vision: undefined, aims } : r));
    open("/workshop/arena");
    const fight = await cell("fight");
    expect([all(".aim").length, all(".at-goal").length, fight.querySelector(".at-what")!.textContent]).toEqual([0, 0, "Как бот бьётся и чем бьёт"]);
  });
  it("под картой — новое за неделю: что стало иначе, ссылкой на запись; старше недели — уже не новое", async () => {
    open("/workshop/arena");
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
      const p = open("/workshop/arena");
      expect(await soon()).toEqual(want);
      p.unmount();
      vi.restoreAllMocks();
    }
  });
  // чьё: свежий взгляд 24 дек. — 63 карточки, на телефоне 28 экранов вбок; порядок и пределы — приёмка code-front: совсем нового в счёте пользования ещё нет
  it("нового много — первым совсем новое, за ним то, чем пользуется смотрящий, дальше свежее; остальное — счётом по областям, на телефоне раньше; отметки нет ни у кого — список стоит и без неё", async () => {
    const T = Date.now(), DAY = 86_400_000, feat = (id: string, place: string, days: number, more: object = {}) => ({ id, place, kind: "feature", title: `Фича ${id}`, code: [], news: { at: T - days * DAY, text: `слова ${id}`, ...more } });
    const docs = [...["a", "b", "c", "d", "e", "f"].map((id, i) => feat(id, "fight", i % 3)), feat("used", "move", 5), feat("often", "farm", 6), feat("born", "move/doors", 6, { fresh: true }), feat("old", "farm", 4)];
    const use = (page: string, n: number) => ({ page, sign: "ok", stuck: 0, refused: 0, again: 0, slow: 0, left: 0, people: [{ person: useFleet.getState().you!.person, n, days: 1, phone: 0, last: T }, { person: "~anya@example.com", n: 900, days: 9, phone: 0, last: T }] });
    const names = async (list: object[]) => { reads.clear(); served((def, r) => (def === "memory.book" ? { ...r, docs: list } : def === "use.get" ? { of: 30, rows: [use("used", 2), use("often", 40)] } : r)); const p = open("/workshop/arena"); await waitFor(() => expect(all(".nw a[data-page]").length).toBeGreaterThan(0)); await still(); const got = [all(".nw a[data-page]").map((x) => x.dataset.page), text(".nw em"), text(".nw p"), all(".nw p a").map((x) => x.getAttribute("href"))]; p.unmount(); vi.restoreAllMocks(); return got; };
    expect(await names(docs)).toEqual([["born", "often", "used", "a", "d", "b", "e", "c"], ["впервые"], ["ещё 2: Бой 1Ферма 1"], ["/workshop/arena?at=fight", "/workshop/arena?at=farm"]]);
    expect((await names(docs.map((d) => ({ ...d, news: { ...d.news, fresh: undefined } })))).slice(0, 2)).toEqual([["often", "used", "a", "d", "b", "e", "c", "f"], []]);
    vi.spyOn(window, "matchMedia").mockImplementation(((q: string) => ({ matches: /max-width: 860px|coarse/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never);
    expect((await names(docs))[0]).toEqual(["born", "often", "used", "a", "d"]);
  });
  // чьё: слово владельца 24 дек. — «трудно понять … куда идем»; проба: чего хочет проект без карты, не назвал ни один из четырёх читателей
  it("определение карты не назвало — первым стоят «Дела», над ними — куда идёт проект; память не ответила — нет ни фразы, ни отказа", async () => {
    let down = false;
    served((def, r) => { if (def === "memory.book" && down) throw new CallError("no_repo", "папки нет"); return def === "workshop.get" ? { ...r, def: { ...r.def, map: undefined } } : r; });
    const first = open("/workshop/arena");
    expect((await seen(".aim")).getAttribute("href")).toBe("/docs/arena/page/direction");
    expect([text(".sh-head nav a"), all(".areas").length]).toEqual([["Документы", "Дела", "Доски", "Сессии", "Числа", "Устройство"], 0]);
    first.unmount();
    reads.clear();
    down = true;
    open("/workshop/arena");
    await seen('.road[aria-label="Роадмап"]');
    await still();
    expect(all(".aim, .bad").length).toBe(0);
  });
  // чьё: пробы 24 дек. — «где искать» по одним именам 6 из 10, со словом о том, что это, 10 из 10; «кто отвечает» по карте называли 3 из 3
  it("область: имя ведёт внутрь, под ним — что с ней словами, кто отвечает и куда она идёт, а не сказано — что это", async () => {
    open("/workshop/arena");
    const fight = await cell("fight"), farm = await cell("farm"), said = (el: Element) => [".at-who", ".at-what"].map((c) => el.querySelector(c)?.textContent);
    expect(fight.querySelector(".at-name")!.getAttribute("href")).toBe("/workshop/arena?at=fight");
    expect([said(fight), said(farm)]).toEqual([["Хозяин боя с толпой", "цель: бой без смертей на любой карте"], ["никто", "Окна, сборка и числа"]]);
    expect(facts(farm)).toEqual([["1 в работе", "/workshop/arena/boards?a=farm&p=work"], ["1 не взят", "/workshop/arena/boards?a=farm&p=free"]]);
  });
  // чьё: приёмка code-front 24 дек. — семь красных «никто» на первом экране читались поломкой, а это просто не записано
  it("отвечать некому — тихо; беда это, только когда в области что-то стоит", async () => {
    const T = Date.now(), alone = async (more: object) => { served((def, r) => (def === "board.get" && r.boards ? { boards: r.boards.map((b: any) => ({ ...b, ended: [], tickets: b.name === "problems" ? [{ id: "arena-w810", board: "problems", title: "Окна", refs: ["page/questions"], state: "free", since: T - 7_200_000, moved: T - 7_200_000, ...more }] : [] })) } : r)); const p = open("/workshop/arena"), red = (await cell("farm")).querySelector(".at-who")!.classList.contains("alone"); p.unmount(); vi.restoreAllMocks(); reads.clear(); return red; };
    expect([await alone({}), await alone({ stands: T - 3_600_000 })]).toEqual([false, true]);
  });
  // чьё: слепая проба 24 дек. — «где за сутки сделано больше всего» по рисункам не прочёл никто: у числа не было слов «за сутки»
  it("сделанное области — словами «за сутки», и те же два числа, что у всего проекта: выложенное отдельно", async () => {
    const T = Date.now(), over = (n: number, more: object) => ({ id: `arena-w${n}`, board: "problems", title: `Готово ${n}`, refs: ["page/chest"], state: "closed", outcome: "done", since: T - 7_200_000, moved: T - 60_000, ...more });
    served((def, r) => (def === "board.get" && r.boards ? { boards: r.boards.map((b: any) => ({ ...b, tickets: [], ended: b.name === "problems" ? [over(810, { merged: T - 9 * 3_600_000 }), over(811, {}), over(812, { moved: T - 30 * 3_600_000 })] : [] })) } : r));
    open("/workshop/arena");
    const move = await cell("move");
    expect([move.querySelector(".day")!.textContent, facts(move)]).toEqual(["за сутки:1в проде 1", [["1", "/workshop/arena/boards?a=move&p=done&d=made"], ["в проде 1", "/workshop/arena/boards?a=move&p=done&d=live"]]]);
  });
  // чьё: вход владельца 24 дек. — «перегруз стрелок»: пути видны у одной области, а словом говорят, что она даёт
  it("навели на область — видны только её пути и слово, что она даёт; ушли — снова никаких", async () => {
    open("/workshop/arena");
    const fight = await cell("fight"), ways = () => all(".at-ways").length;
    expect(ways()).toBe(0);
    fireEvent.pointerOver(fight.querySelector(".at-name")!, { pointerType: "mouse" });
    expect([ways(), document.querySelectorAll(".at-ways > path").length, text(".at-what > span"), all(".at-cell.dim").map((x) => x.dataset.place)]).toEqual([1, 1, ["говорит, куда отойти"], ["farm"]]);
    fireEvent.pointerLeave(document.querySelector(".at-map")!);
    expect(ways()).toBe(0);
  });
  // чьё: page/d-atlas, «Сцена» — страницы пишут сессии, а в адресе приложения лежит пропуск человека
  it("вошли в область: сцена стоит картинкой, а не кодом; предметы ведут к своим записям и говорят, кто над ними работает; обход идёт по порядку", async () => {
    open("/workshop/arena?at=fight");
    const things = await waitFor(() => { const l = all(".at-thing"); expect(l).toHaveLength(2); return l; });
    expect([document.querySelector<HTMLImageElement>(".at-scene > img")!.src.slice(0, 5), document.querySelector("[data-part]")]).toEqual(["blob:", null]);
    expect(things.map((x) => [x.getAttribute("href"), x.querySelector("b")!.textContent])).toEqual([["/docs/arena/page/rewind", "Карточки боссов"], ["/docs/arena/page/fork", "Выбор цели"]]);
    expect(text(".at-thing.work small, .at-thing.stuck small, .at-thing .trip")).toContain("спотыкаются");
    const lead = () => document.querySelector(".at-lead")!.textContent;
    expect(lead()).toContain("Это там, где щит стоит против стрелы");
    fireEvent.click(screen.getByRole("button", { name: "Обход" }));
    expect(lead()).toContain("1 из 2Карточки боссов Щит: на нём записано, что умеет босс");
    // записи, которой в сцене нет, место внизу, словом
    expect(text(".at-ties").join()).toMatch(/^Ещё не нарисовано: Правила: Бой/);
  });
  // чьё: page/d-aim и page/d-atlas — рядом с областью её схема и вся работа; каждое один раз
  it("рядом с областью — «Сказать», куда идёт, работа по порядку, каждый тикет один раз; под ней — только её новое; «Карта» возвращает", async () => {
    const parts = () => text(".ar-side .ab-part h3");
    open("/workshop/arena?at=fight");
    await waitFor(() => expect(parts()).toEqual(["Куда идём", "В руках", "Стоит", "Дальше", "Сделано за сутки"]));
    const ids = all(".ar-side .tr").map((x) => x.dataset.ticket);
    expect([ids.length, new Set(ids).size, all(".deeds").length, text(".scheme-say b"), text(".at-goal")]).toEqual([ids.length, ids.length, 0, ["бой без смертей на любой карте"], []]);
    expect(all(".nw a[data-page]").map((x) => x.dataset.page)).toEqual(["rewind"]);
    const field = await screen.findByRole("textbox", { name: "Сказать о «Бой»" }), spy = vi.spyOn(apiModule.api, "call");
    fireEvent.change(field, { target: { value: "сначала боссы" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(spy.mock.calls.filter(([d]) => (d as { name: string }).name === "board.do").map((c) => c[1])).toEqual([{ do: "post", project: "arena", title: "сначала боссы", line: "сначала боссы", machine: "at/fight" }]));
    fireEvent.click(screen.getByRole("link", { name: "Карта" }));
    await cell("move");
    expect(all(".deeds").length).toBeGreaterThan(0);
  });
  // чьё: проба дизайнера 24 дек. на втором проекте — одиннадцать пустых кругов читались поломкой: так карту видит любой проект в первый день
  it("сцен нет ни у одной области — карта из слов, без пустых рисунков; пути и вход на месте", async () => {
    served((def, r) => (def === "memory.book" ? { ...r, docs: r.docs.map((d: any) => (d.id === "fight" ? { ...d, drawn: undefined } : d)) } : r));
    open("/workshop/arena");
    const fight = await cell("fight");
    fireEvent.pointerOver(fight.querySelector(".at-name")!, { pointerType: "mouse" });
    expect([all(".at-pic").length, all(".at-ways").length]).toEqual([0, 1]);
    fireEvent.click(fight.querySelector(".at-name")!);
    await seen(".at-in .fc");
  });
  it("сцену области ещё не нарисовали — её записи карточками; одобренное раньше кода — в «Будет»", async () => {
    open("/workshop/arena?at=farm");
    await waitFor(() => expect(all(".at-in .fc").map((x) => x.getAttribute("href"))).toEqual(expect.arrayContaining(["/docs/arena/page/questions", "/docs/arena/page/frames"])));
    expect([all(".at-scene").length, all('.ar-side [aria-label="Будет"] .scheme').map((x) => x.dataset.aim)]).toEqual([0, ["d-loot"]]);
  });
});
