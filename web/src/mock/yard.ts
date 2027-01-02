// Мок проекта на Верфи — «Лавка» (адрес страницы: ?yard): магазин с картой из трёх листов, тридцать целей, дела во всех состояниях, два вопроса человеку, город за городом —
// одно число на четырнадцать. Содержание вымышлено. Отвечает формой договора и меняется: ответили, сняли, подняли — видно сразу.
import { type Dictionary, hasWords, HUMAN, MEMORY_WRITERS, type OutputOf, Refusal, type SessionRow, type YardAsk, type YardCase, type YardCell, type YardGoal, type yardDo, type yardGet, type YardRow } from "@sb/protocol";
import type { Entity } from "./registry.ts";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, AT = "@server";
export const YARD_PROJECT = "lavka";
const TOP = "lavka", P = `${YARD_PROJECT}-`;
const AREAS: Array<[path: string, title: string]> = [["catalog", "Каталог"], ["search", "Поиск"], ["cart", "Корзина"], ["pay", "Оплата"], ["delivery", "Доставка"], ["speed", "Скорость"], ["letters", "Письма"], ["stock", "Остатки"]];
export const YARD_WORDS: Dictionary = {
  kinds: [{ name: "feature", title: "Части", one: "часть", about: "Что умеет лавка" }], places: [{ path: TOP, title: "Лавка", about: "Магазин целиком" }, ...AREAS.map(([path, title]) => ({ path: `${TOP}/${path}`, title, about: title }))],
  tags: [{ name: "delivery", title: "Доставка", about: "Всё о доставке" }], asks: ["Что держит заказы"], writers: MEMORY_WRITERS, map: TOP, yard: true,
};
export const yardDocs = (T: number): Entity[] => {
  const page = (id: string, place: string, title: string, about: string, drawn = true): Entity => ({ id, place, kind: "feature", title, about, rev: 1, at: T - DAY, ...(drawn ? { drawn: T - DAY, page: `../../mock-site/${YARD_PROJECT}/${id}.html` } : {}) });
  return [page(TOP, TOP, "Лавка", "Магазин целиком"), page(`${TOP}-delivery`, `${TOP}/delivery`, "Доставка", "Как посылка доходит до двери"), page("couriers", `${TOP}/delivery`, "Курьеры", "Кто и когда везёт"), page("points", `${TOP}/delivery`, "Пункты выдачи", "Где заказ ждёт человека", false), page("cities", `${TOP}/delivery`, "Города", "Куда возим", false)];
};
type Seat = { name: string; title: string; under?: string } & Partial<SessionRow>;
export const yardSeats = (T: number): Seat[] => [
  { name: "lavka-lead", title: "лавка · ведущая", state: "idle", last: T - 20 * MIN, now: { text: "заказы держит доставка: она первой, поиск — следом", at: T - 20 * MIN } },
  { name: "delivery", title: "ведущая: Доставка", state: "busy", doing: "читает сводку", by: ".yard", under: "lavka-lead", now: { text: "курьеры ждут адреса двора — чиним карту подъездов", at: T - 9 * MIN } },
  { name: "pay", title: "ведущая: Оплата", state: "idle", by: ".yard", under: "lavka-lead", last: T - 3 * HOUR },
  { name: `${P}y14`, title: "работник: Курьер не находит подъезд", state: "busy", doing: "Правит карту подъездов", by: ".yard", under: "delivery" }, { name: `${P}y15-judge`, title: "приёмка: Поиск не знает синонимов: кеды и кроссовки — разные полки", state: "busy", doing: "смотрит правку", by: ".yard", under: "lavka-lead" }, { name: `${P}y16`, title: "работник: Опечатка прячет товар", state: "idle", by: ".yard", under: "lavka-lead", last: T - 30 * MIN },
];

type G = Partial<YardGoal> & Pick<YardGoal, "tag" | "title" | "state">;
/** Цели: число — [имя, что меряет, значение, цель]. */
function goalsOf(T: number): YardGoal[] {
  const at = (p: string) => `${TOP}/${p}`, n = (number: string, what: string, value: number, goal: string) => ({ number, what, value, goal, at: T - 12 * MIN });
  const cities = [["Тверь", 61], ["Псков", 68], ["Казань", 74], ["Самара", 79], ["Омск", 83], ["Тула", 86], ["Пермь", 91], ["Уфа", 92], ["Сочи", 93], ["Томск", 94], ["Рязань", 95], ["Курск", 96], ["Вологда", 97], ["Калуга", 98]] as const;
  const queue: Array<[string, string, number, string]> = [["yards", "Дворы и подъезды", 71, "≥ 95 %"], ["big", "Крупное", 22, "≤ 10 %"], ["return", "Возврат", 6, "≤ 3 дн"], ["cold", "Холодное", 4, "= 0"], ["evening", "Вечерние часы", 58, "≥ 80 %"], ["pickup", "Самовывоз", 31, "≥ 50 %"], ["gift", "Подарки", 12, "≤ 5 %"], ["far", "Дальние посёлки", 40, "≥ 70 %"]];
  const all: G[] = [
    { tag: "project", title: "весь проект", state: "go", ...n("orders", "Заказов в день", 412, "≥ 600"), lead: `lavka-lead${AT}`, day: 11, rules: { worker: { key: "claude", model: "claude-opus-5-6" }, judge: { key: "openai", model: "gpt-6.2-astra" }, ready: ["правка слита", "0 замечаний чужой сессии"] } },
    { tag: "delivery", title: "Доставка", about: "Посылка у двери в обещанный час", place: at("delivery"), state: "go", ...n("late", "Опозданий", 14, "≤ 5 %"), lead: `delivery${AT}`, day: 22, waits: T - 26 * HOUR, rules: { ready: ["проба заказа дошла"], pace: { early: "3d", size: 3 } } },
    { tag: "search", title: "Поиск", about: "Нужное — на первой странице", place: at("search"), state: "go", ...n("found", "Нашли с первого раза", 61, "≥ 80 %") },
    { tag: "pay", title: "Оплата", about: "Платёж проходит сразу", place: at("pay"), state: "stands", ...n("fails", "Отказов", 3.4, "≤ 1 %"), lead: `pay${AT}`, day: 4, waits: T - 7 * HOUR },
    { tag: "cart", title: "Корзина", about: "Собрал — оформил", place: at("cart"), state: "waits", ...n("done", "Дошли до оплаты", 38, "≥ 55 %") },
    { tag: "speed", title: "Скорость", about: "Ничего не ждать", place: at("speed"), state: "waits" },
    { tag: "letters", title: "Письма", about: "Не лишнее", place: at("letters"), state: "paused", ...n("spam", "Отписок", 2.1, "≤ 1 %"), rules: { pace: { size: 0 } } },
    { tag: "catalog", title: "Каталог", about: "Карточка отвечает на все вопросы", place: at("catalog"), state: "won", ...n("cards", "Полных карточек", 98, "≥ 95 %") },
    { tag: "stock", title: "Остатки", about: "Что видно, то и есть", place: at("stock"), state: "won", ...n("ghost", "Полка отстаёт от склада", 0.01, "≤ 1 дн") },
    { tag: "couriers", title: "Курьеры", about: "Находят дверь с первого раза", place: at("delivery.couriers"), up: "delivery", state: "go", ...n("lost", "Не нашли двери", 9, "≤ 4 %") },
    { tag: "cities", title: "Города", about: "Везде одинаково вовремя", place: at("delivery.cities"), up: "delivery", state: "go", ...n("cities", "Вовремя", cities.filter(([, v]) => v >= 90).length, "≥ 90 %"), parts: cities.map(([key, value], i) => ({ key, value, ...(value < 90 ? { out: true } : {}), ...(i ? {} : { case: `${P}y21` }) })) },
    { tag: "points", title: "Пункты выдачи", place: at("delivery.points"), up: "delivery", state: "blank" },
    { tag: "night", title: "Ночные заказы", about: "К утру — у двери", place: at("delivery.couriers~night"), up: "couriers", state: "won", ...n("night", "К семи утра", 96, "≥ 90 %") },
    ...queue.map(([tag, title, value, goal], i): G => ({ tag, title, up: "delivery", state: "waits", queue: 6 + i * 2, ...n(tag, title, value, goal) })),
    ...Array.from({ length: 6 }, (_, i): G => ({ tag: `fresh-${i}`, title: `Новая полка ${i + 1}`, up: "catalog", state: i ? "won" : "blank", ...(i ? n(`fresh-${i}`, "Заполнена", 96, "≥ 95 %") : {}) })),
  ];
  return all.map((g): YardGoal => ({ hands: 0, cases: 0, ...(g.tag === "project" ? {} : { up: "project" }), ...(g.tag === "cart" ? { queue: 2 } : g.tag === "speed" ? { queue: 3 } : {}), ...g }));
}
const cellsOf = (T: number): YardCell[] => ([
  ["search-time", "Ответ поиска", "search", "speed", 900, "≤ 300 мс"], ["cart-time", "Корзина открывается", "cart", "speed", 2.1, "≤ 1 с"], ["pay-time", "Платёж идёт", "pay", "speed", 6, "≤ 3 с"], ["map-time", "Карта пунктов", "delivery", "speed", 4, "≤ 2 с"], ["card-time", "Карточка", "catalog", "speed", 0.8, "≤ 1 с"],
  ["yard-map", "Подъезд на карте", "couriers", "stock", 71, "≥ 95 %"], ["letter-late", "Письмо о задержке", "delivery", "letters", 58, "≥ 90 %"], ["words", "Слова без ответа", "search", "catalog", 11, "≤ 5 %"], ["typo", "Опечатка не мешает", "search", "search", 97, "≥ 95 %"],
] as Array<[string, string, string, string, number, string]>).map(([number, title, tag, place, value, goal]) => ({ number, title, tag, place: `${TOP}/${place}`, ...(place === tag ? {} : { from: place }), value, at: T - 12 * MIN, goal, ...(["typo", "card-time"].includes(number) ? {} : { out: true }), ...(number === "yard-map" ? { case: `${P}y14` } : {}) }));

type Full = YardCase & { ask?: Omit<YardAsk, keyof YardRow> };
function casesOf(T: number): Full[] {
  const ready = (text: string, ask: string, word?: "yes" | "no" | "early", note?: string) => ({ text, ask, ...(word ? { word, at: T - HOUR } : {}), ...(note ? { note } : {}) });
  const c = (n: number, tag: string | undefined, title: string, state: YardRow["state"], step: string, o: Partial<Full> = {}): Full => ({ id: `${P}y${n}`, ...(tag ? { tag } : {}), title, state, step, since: T - (n % 9 + 2) * 3 * HOUR, moved: T - (n % 7 + 1) * 11 * MIN, gist: "", by: `lavka-lead${AT}`, links: [], ready: [], tasks: [], lines: [], ...o });
  const did = (kind: "plan" | "do" | "judge" | "ask", who: string, text: string, o: object = {}) => ({ kind, who, text, at: T - 3 * HOUR, ...o }), over = (end: "done" | "no" | "lost", line: string, h: number) => ({ end, line, over: T - h * HOUR });
  return [
    c(14, "couriers", "Курьер не находит подъезд", "go", "делает", { stage: "work", who: `${P}y14${AT}`, place: `${TOP}/stock`, also: ["delivery"], gist: "Адрес есть, а подъезда на карте нет: звонит покупателю.", ready: [ready("правка слита", "pr"), ready("проба заказа дошла", "session"), ready("Подъезд на карте: ≥ 95 %", "number:yard-map")], tasks: [did("do", `${P}y14${AT}`, "сделай дело: верни число в цель")], lines: [{ at: T - 2 * HOUR, by: `delivery${AT}`, text: "Начни с новостроек: там подъездов нет чаще всего." }] }),
    c(15, "search", "Поиск не знает синонимов: кеды и кроссовки — разные полки", "go", "принимает: 0 замечаний чужой сессии", { stage: "judge", plan: true, who: `${P}y15-judge${AT}`, gist: "«Кроссовки» и «кеды» — разные полки.", links: ["acme/lavka#118"], ready: [ready("правка слита", "pr", "yes", "acme/lavka#118"), ready("0 замечаний чужой сессии", "session")], tasks: [did("do", `${P}y15${AT}`, "сделай дело", over("done", "словарь на 400 пар, выдача не хуже", 1)), did("judge", `${P}y15-judge${AT}`, "0 замечаний чужой сессии")] }),
    c(16, "search", "Опечатка прячет товар", "wait", "правка слита — «рано»: acme/lavka#121: открыт", { stage: "judge", ready: [ready("правка слита", "pr", "early", "acme/lavka#121: открыт")], tasks: [did("do", `${P}y16${AT}`, "сделай дело", over("done", "готово", 0.5))] }),
    c(17, "pay", "Банк отвечает через раз", "stuck", "круги вышли — проба оплаты: 2 из 20 не прошли", { stage: "judge", ready: [ready("проба оплаты", "check:pay", "no", "2 из 20 не прошли")], tasks: [did("do", `${P}y17${AT}`, "сделай дело", over("done", "повтор через минуту", 9))] }),
    c(18, "pay", "Второй банк на случай отказа", "you", "ждёт вас: Подключать второй банк?", { stage: "judge", asker: `pay${AT}`, tasks: [did("ask", HUMAN, "Подключать второй банк?", { or: "подключаю на время отказов" })], ask: { question: 31, text: "Подключать второй банк? Он берёт на 0,3 % больше, а отказов станет втрое меньше.", options: ["Подключать", "Пока нет"], or: "подключаю на время отказов" }, till: T + 5 * HOUR }),
    c(19, "delivery", "Час доставки обещают наугад", "next", "ждёт рук", { stage: "work", queue: 4, gist: "Обещание не смотрит на пробки." }), c(20, "delivery", "Письмо о задержке приходит после курьера", "next", "«нет» — письмо раньше курьера: пришло позже в 3 из 10", { stage: "work", queue: 1, ready: [ready("письмо раньше курьера", "session", "no", "пришло позже в 3 из 10")] }),
    c(21, "cities", "Вовремя · Тверь", "go", "делает", { stage: "work", who: `${P}y21${AT}`, ready: [ready("Вовремя · Тверь: ≥ 90 %", "number:cities/Тверь")] }),
    c(22, "project", "Новая главная", "you", "ждёт вас: главная нравится", { stage: "judge", ready: [ready("главная нравится", "human")], tasks: [did("do", `${P}y22${AT}`, "сделай дело", over("done", "главная собрана: поиск сверху, под ним заказы недели", 1)), did("ask", HUMAN, "главная нравится")], ask: { question: 32, text: "главная нравится", accept: true, said: "заказы недели — только свои" } }),
    c(23, "delivery", "Ночью заказ терялся между сменами", "watch", "под присмотром", { stage: "watch", till: T + 2 * DAY }), c(24, "delivery", "Курьер ждал оплату у двери", "over", "сделано", { end: "done", moved: T - 4 * HOUR }), c(25, "search", "Пустая выдача без подсказки", "over", "сделано", { end: "done", moved: T - 6 * HOUR }), c(26, "project", "Кнопка «Купить» на телефоне", "over", "сделано", { end: "done", moved: T - 9 * HOUR }),
    c(28, "pay", "Чек приходит на почту", "wait", "отложено", { stage: "work", till: T + 2 * DAY }),
    c(27, undefined, "Посчитай возвраты за неделю", "go", "у исполнителя", { was: `${P}w9`, asker: `delivery${AT}`, who: `pay${AT}` }),
  ];
}

type H = Record<string, (f: any) => unknown>;
/** Верфь «Лавки»: о ней отвечает этот файл — доски отказом с её именем, — об остальных проектах прежние. */
export function yardHandlers(T: number, was: H): H {
  const goals = goalsOf(T), cells = cellsOf(T), cases = casesOf(T), row = ({ gist: _g, by: _b, links: _l, ready: _r, tasks: _t, lines: _s, ask: _a, machine: _m, was: _w, pace: _p, ...r }: Full): YardRow => r;
  const open = () => cases.filter((c) => c.state !== "over"), counted = (): YardGoal[] => goals.map((g) => ({ ...g, cases: open().filter((c) => c.tag === g.tag).length, hands: open().filter((c) => c.tag === g.tag && c.state === "go").length }));
  const asks = (): YardAsk[] => open().flatMap((c) => (c.state === "you" && c.ask ? [{ ...row(c), ...c.ask }] : [])), find = (id: string) => { const c = cases.find((x) => x.id === id || x.id === P + id || x.was === id); if (!c) throw new Refusal("no_ticket", `дела ${id} нет`); return c; };
  const no = () => { throw new Refusal("other_model", `проект ${YARD_PROJECT} — на Верфи: вместо досок yard_get и yard_do`); };
  const mine: H = {
    "board.get": no, "workshop.get": no, "panel.get": no,
    "yard.get": (f: { ticket?: string; find?: string; page?: boolean }): OutputOf<typeof yardGet> => {
      if (f.ticket) { const { ask: _a, ...c } = find(f.ticket); return { case: c }; }
      if (f.find !== undefined) return { cases: cases.filter((c) => hasWords(`${c.title} ${c.gist} ${c.id}`, f.find!)).map((c) => ({ id: c.id, title: c.title, state: c.state, step: c.step, moved: c.moved })) };
      if (f.page) return { page: { goals: counted(), cells, cases: cases.filter((c) => c.tag && (!c.end || c.end === "done")).map(row), asks: asks(), at: T - DAY, commit: "083fb20" } };
      return { mine: asks().map(({ id, title, state, step }) => ({ id, title, state, step })), goals: counted().filter((g) => !g.up || g.up === "project").map(({ tag, title, state }) => ({ tag, title, state, ...(tag === "project" ? { number: "412 при цели ≥ 600", day: 3, cases: open().length } : {}) })) };
    },
    "yard.do": (f: { do: string; ticket: string; line?: string; no?: boolean; urgent?: boolean; question?: number; all?: boolean }): OutputOf<typeof yardDo> => {
      const c = find(f.ticket), now = Date.now();
      if (f.do === "done" && !f.all && f.question !== c.ask?.question) throw new Refusal("changed", "вопрос уже решён: возражений нет");
      if (f.do === "edit") { c.urgent = f.urgent; c.queue = 1; }
      else if (f.do === "say") c.lines.push({ at: now, by: "~yuri@example.com", text: f.line! });
      else if (f.do === "drop") Object.assign(c, { state: "over", step: "снято", end: "dropped", queue: undefined });
      else if (f.all) Object.assign(c, { state: "over", step: "сделано", end: "done", queue: undefined, ask: undefined });
      else {
        const t = c.tasks.findLast((x) => x.kind === "ask");
        if (t) Object.assign(t, { end: f.no ? "no" : "done", over: now, line: f.line });
        for (const r of c.ready) if (r.ask === "human") Object.assign(r, { word: f.no ? "no" : "yes", note: f.line });
        Object.assign(c, f.no ? { state: "next", stage: "work", step: `«нет» — ${f.line}`, queue: 1 } : c.ready.length ? { state: "over", step: "сделано", end: "done" } : { state: "next", stage: "work", step: "ждёт рук", queue: 1 }, { ask: undefined, till: undefined });
      }
      c.moved = now;
      return { id: c.id, state: c.state, step: c.step };
    },
    "book.history": () => ({ points: Object.fromEntries(goals.flatMap((g) => (g.number && g.value !== undefined ? [[g.number, Array.from({ length: 40 }, (_, i): [number, number] => [T - (39 - i) * 2.4 * HOUR, Number((g.value! * (1 + ((39 - i) / 39) * (g.state === "won" ? -0.12 : 0.35) * (g.goal!.startsWith("≥") ? -1 : 1) + Math.sin(i * 1.7) * 0.02)).toFixed(2))])]] : []))) }),
  };
  return Object.fromEntries(Object.entries(mine).map(([name, h]) => [name, (f: { project?: string; ticket?: string }) => (f.project === YARD_PROJECT || f.ticket?.startsWith(`${P}y`) ? h(f) : was[name] ? was[name](f) : h({ ...f, project: YARD_PROJECT }))]));
}
