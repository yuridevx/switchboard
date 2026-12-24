// «Дела»: что осталось у каждого, что вышло из просьб, что готово за сутки. чьё: свежий взгляд 24 дек. — из 273 вопросов владельца 48 % об одном деле.
import { fireEvent, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ME } from "../../mock/convo.ts";
import { reads } from "../../reads.ts";
import { all, open, path, seat, seen, served, shopTests, text } from "./test-shop.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});
shopTests();

const HOUR = 3_600_000;
/** Доски «Арены» — только эти тикеты. */
const boards = (tickets: object[], ended: object[]) => served((def, r) => (def === "board.get" && r.boards ? { boards: r.boards.map((b: any) => (b.name === "problems" ? { ...b, tickets, ended } : { ...b, tickets: [], ended: [] })) } : r));
const t = (n: number, more: object = {}) => ({ id: `arena-w${n}`, board: "problems", title: `Кусок ${n}`, state: "taken", holder: "coder-2@server", since: Date.now() - HOUR, moved: Date.now() - HOUR, ...more }), id = (n: number) => `arena-w${n}`;
const done = (n: number) => t(n, { state: "closed", outcome: "done", holder: undefined }), deed = (n: number, title: string, pieces: number[], more: object = {}) => t(n, { title, pieces: { all: pieces.map(id) }, ...more });
/** Строка дела: имя и что осталось. */
const rows = () => all('.road .rr[data-line^="arena-w"]').map((x) => [x.querySelector(".rr-name b")!.textContent, x.querySelector(".rr-when > span")!.textContent]);

describe("что осталось у дела", () => {
  // чьё: свежий взгляд 24 дек. — «сегодня» у дела читали как «сегодня готово», а это час проверки: из 13 дел ни одно в свой день не кончалось; зелёное «готово» стояло у открытого дела
  it("что осталось и чего ждут, дня нет; открытое дело готовым не бывает", async () => {
    seat("coder", { state: "busy" });
    seat("coder-2");
    const T = Date.now();
    boards([
      deed(900, "Готовое дело", [1, 2]), deed(901, "Дело с мерой: части кончились", [3, 4], { waits: ["check:after"], due: T + 24 * HOUR, term: { at: T + 24 * HOUR, or: "проверить" } }),
      deed(902, "Стоячее дело", [5, 6], { holder: undefined, state: "free" }), t(6, { holder: undefined, state: "free", stands: T - 2 * HOUR }),
      deed(903, "Дизайн «Щит»: держит удар", [7, 8, 9]), t(8, { holder: "coder@server" }), t(9, { holder: undefined, state: "free" }),
    ], [...[1, 2, 3, 4, 7].map(done), { ...done(5), moved: T - 30 * HOUR }]);
    open("/workshop/arena/deeds");
    await seen(".road");
    expect(rows()).toEqual([["Щит", "в работе: Кусок 8"], ["Стоячее дело", "стоит: никто не берёт 1 ч"], ["Дело с мерой", "осталось: проверить итог"], ["Готовое дело", "ждёт итога"]]);
  });
  // чьё: снимок рабочего флота 24 дек. — дело с открытым вопросом владельцу стояло «готово» при 2 частях из 3
  it("осталась одна часть — вопрос человеку: дело ждёт его, а не готово", async () => {
    served((def, r) => (def === "board.get" && r.boards ? { boards: r.boards.map((b: any) => ({ ...b, tickets: b.name === "problems" ? [deed(905, "Архив", [11, 12])] : b.name === "human" ? [t(12, { board: "human", holder: undefined, state: "free", asker: "coder@server", due: Date.now() + 72 * HOUR, term: { at: Date.now() + 72 * HOUR, or: "оставляю как есть" } })] : [], ended: b.name === "problems" ? [done(11)] : [] })) } : r));
    open("/workshop/arena/deeds");
    await seen(".road");
    expect(rows()).toEqual([["Архив", "ждёт вас: Кусок 12"]]);
  });
  it("все части ждут чужого тикета — назван он, а не части: у пяти дел это бывает одна выкладка; ждёт только часть — названо, что осталось", async () => {
    const T = Date.now(), held = (n: number) => t(n, { waits: [id(50)], root: id(50), due: T + 24 * HOUR });
    boards([deed(906, "Сейф", [21, 22]), held(21), held(22), deed(907, "Карта", [23, 24]), held(23), t(24, { due: T + 2 * HOUR, term: { at: T + 2 * HOUR, or: "спрошу" } }), t(50, { title: "Выкладка: карта и сейф", due: T + 24 * HOUR, term: { at: T + 24 * HOUR, or: "выложить" } })], []);
    open("/workshop/arena/deeds");
    await seen(".road");
    expect(Object.fromEntries(rows())).toEqual({ Сейф: "ждёт «Выкладка»", Карта: "осталось: Кусок 23 и ещё 1" });
  });
});

// чьё: 61 из 273 вопросов владельца за 10–23 дек. — «готово ли», «что с моей просьбой»; свежий взгляд 24 дек. — ответа на экране не было вовсе
describe("вы просили", () => {
  const ask = (n: number, title: string, text: string, more: object = {}) => t(n, { title, asked: { at: Date.now() - n * 60_000, by: ME, text }, ...more });
  const asks = () => all(".asks .deed").map((x) => [x.querySelector("b")!.textContent, x.querySelector("small")!.textContent, x.querySelector(":scope > span")!.textContent]);
  it("просьба — именем тикета, и что из неё вышло; его слов на экране нет; ещё не готовое первым; чужие просьбы здесь не стоят", async () => {
    boards([
      ask(20, "Дизайн «Щит»: держит удар", "сделай щит", { pieces: { all: [id(7), id(9)] } }), t(9), ask(21, "Чужое", "и мне", { asked: { at: Date.now(), by: "~other@example.com", text: "и мне" } }),
    ], [done(7), ask(10, "Дизайн «Меч»: точится сам", "наточи меч", { state: "closed", outcome: "done", holder: undefined, merged: Date.now() - 30 * HOUR, said: { at: Date.now(), by: "coder@server", text: "Меч точится сам" } })]);
    open("/workshop/arena/deeds");
    await seen(".asks .deed");
    expect(text(".asks h2")).toEqual(["Вы просили · 1 из 2 ещё не готово"]);
    expect(asks()).toEqual([["Дизайн «Щит»: держит удар", "в работе: Кусок 9", "в работе"], ["Дизайн «Меч»: точится сам", "Меч точится сам", "в проде"]]);
    expect(document.querySelector(".asks")!.outerHTML).not.toMatch(/сделай щит|наточи меч/);
  });
  it("просьб много — пять, на своём списке все; ничего не просил — раздела нет", async () => {
    boards([...Array.from({ length: 9 }, (_, i) => ask(30 + i, `Просьба ${i}`, `слова ${i}`))], []);
    const first = open("/workshop/arena/deeds");
    await seen(".asks .deed");
    expect([asks().length, text(".asks .deed-more")]).toEqual([5, ["ещё 4"]]);
    expect([".asks h2 a", ".asks .deed-more"].map((x) => document.querySelector(x)!.getAttribute("href"))).toEqual(["/workshop/arena/boards?p=asked", "/workshop/arena/boards?p=asked"]);
    fireEvent.click(document.querySelector(".asks .deed-more")!);
    await waitFor(() => expect(asks().length).toBe(9));
    expect(all('[role="radio"]').map((x) => x.textContent)).toContain("вы просили9");
    first.unmount();
    vi.restoreAllMocks();
    reads.clear();
    boards([t(9)], []);
    open("/workshop/arena/deeds");
    await seen(".road");
    expect(document.querySelector(".asks")).toBeNull();
  });
});

// чьё: первые слова владельца в девяти возвращениях из четырнадцати, 10–23 дек. — «какой успех за ночь, все тикеты закрыты?»; пределы и состав — приёмка code-front 24 дек.
describe("готово за сутки", () => {
  const over = (n: number, title: string, pieces: number[], more: object = {}) => deed(n, title, pieces, { state: "closed", outcome: "done", holder: undefined, ...more }), said = (text: string) => ({ said: { at: Date.now() - HOUR, by: "coder@server", text } });
  /** Доски: закрытое на «Проблемах» и на доске человека; out — сколько часов назад была выкладка; deeds — номера дел, как их назвала служба. */
  const night = (ended: any[], asks: object[] = [], out = 2, deeds: string[] = ended.filter((x) => x.pieces).map((x) => x.id)) => served((def, r) => (def === "board.get" && r.boards ? { boards: r.boards.map((b: any) => ({ ...b, tickets: b.name === "problems" ? [t(9)] : [], ended: b.name === "problems" ? ended : b.name === "human" ? asks : [] })), over: deeds.map((id) => ({ id, at: ended.find((x) => x.id === id).moved })) } : def === "book.get" ? { ...r, prod: Date.now() - out * HOUR } : r));
  const asked = (n: number, title: string, outcome: string, by: string) => t(n, { board: "human", title, state: "closed", outcome, holder: undefined, said: { at: Date.now() - HOUR, by, text: "не нужно" } });
  const strip = '[aria-label="Готово за сутки"]', lines = () => all(`${strip} > a`).map((x) => [...x.children].map((y) => y.textContent));

  it("дело — чем кончилось и дошло ли до прода, порядок — как назвала служба; чьи сутки вышли — не строка; снятый сессией вопрос человеку назван отдельно, отвеченный и снятый им самим — нет", async () => {
    const T = Date.now(), merged = (n: number, h: number) => ({ ...done(n), merged: T - h * HOUR });
    night([
      over(910, "Дизайн «форк»: копия с любого места", [11, 12], said("Копия открывается сразу")), merged(11, 5), merged(12, 3),
      over(920, "Дверь арены: бот входит с первого раза", [21, 22, 930], said("50 заходов из 50")), merged(21, 5), merged(22, 1), over(930, "Засов", [31, 32]), done(31), done(32),
      done(40), over(950, "Позавчерашнее", [51, 52], { moved: T - 30 * HOUR }),
    ], [asked(940, "Модели Meta: ключ или убрать?", "dropped", "coder@server"), asked(941, "Отвеченный", "done", "coder@server"), asked(942, "Снял сам", "dropped", "~yuri@example.com")], 2, [920, 910, 950].map(id));
    open("/workshop/arena/deeds");
    await seen(strip);
    expect(lines()).toEqual([["Дверь арены", "50 заходов из 50", "ещё не в проде"], ["Форк", "Копия открывается сразу", "в проде"]]);
    expect(all(`${strip} p a`).map((x) => [x.textContent, x.getAttribute("href")])).toEqual([["Модели Meta", "/workshop/arena/t/arena-w940"]]);
  });
  it("дел много — пять, на телефоне три, прочие счётом; счёт ведёт к списку, там все", async () => {
    const many = Array.from({ length: 8 }, (_, i) => over(1000 + i, `Дело номер ${i}`, [7, 8])), shown = () => [lines().length, text(`${strip} p`)];
    night([...many, done(7), done(8)]);
    const first = open("/workshop/arena/deeds");
    await seen(strip);
    expect(shown()).toEqual([5, ["ещё 3 дела"]]);
    fireEvent.click(document.querySelector(`${strip} p a`)!);
    await waitFor(() => expect([path(), ...shown()]).toEqual(["/workshop/arena/boards", 8, []]));
    expect(all(".bd-picks [role=radio]").filter((x) => x.getAttribute("aria-checked") === "true").map((x) => x.textContent)).toEqual(["дела готовы8"]);
    first.unmount();
    vi.spyOn(window, "matchMedia").mockImplementation(((q: string) => ({ matches: /max-width: 860px|coarse/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never);
    open("/workshop/arena/deeds");
    await seen(strip);
    expect(shown()).toEqual([3, ["ещё 5 дел"]]);
  });
  // чьё: приёмка code-front 24 дек. — доски отдают закрытое за двое суток: старой части дела страница не знает
  it("часть дела закрыта раньше, чем помнит страница: прод новее двух суток — «в проде», старше — когда кончилось, а не догадка; слитого в деле нет — тоже когда", async () => {
    const where = async (out: number, merged?: number) => { night([over(910, "Форк", [11, 12]), { ...done(11), ...(merged ? { merged: Date.now() - merged * HOUR } : {}) }], [], out); const page = open("/workshop/arena/deeds"); await seen(strip); await waitFor(() => expect(lines()[0][2]).toBeTruthy()); const [[, , said]] = lines(); page.unmount(); vi.restoreAllMocks(); reads.clear(); return said; };
    expect([await where(2, 5), await where(72, 90)]).toEqual(["в проде", "1 ч назад"]);
    // чьё: проба 24 дек. на 74 его вопросах — девять частей без запроса стояли «в проде», и карту сочли выложенной
    expect(await where(2)).toBe("1 ч назад");
  });
  it("за сутки ни дела, ни снятого вопроса — полосы нет", async () => {
    night([done(7)]);
    open("/workshop/arena/deeds");
    await seen(".road");
    expect(document.querySelector(strip)).toBeNull();
  });
});
