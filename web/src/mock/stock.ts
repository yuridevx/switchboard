// Мок большого проекта «Склад» (адрес страницы: ?stock): 88 сессий, работают 17, три доски мастерской; у двоих работа встала, двое держат
// тикет, который ждёт. Имена и доли — по образцу живого проекта, содержание вымышлено.
import { hasWords, HUMAN, type SessionRow, type WorkshopDef, type WsBoard, type WsRow, type WsTicket } from "@sb/protocol";

const MIN = 60_000, HOUR = 60 * MIN, AT = "@server";
export const STOCK_PROJECT = "stock";
type Seat = { name: string; title: string; under?: string } & Partial<SessionRow>;

const BUSY: Array<[string, string, string, string?]> = [
  ["own-dock", "склад · хозяин приёмки: паллеты, метки и окно приёма · Fable", "сводит правку в общую ветку", "lead"], ["own-dock-tags", "склад · кодер: паллеты без метки приходят ночью", "ждёт конца прогона", "own-dock"], ["own-dock-scan", "склад · кодер: сканер читает одну паллету дважды", "читает журнал смены", "own-dock"],
  ["own-pick", "склад · хозяин сборки: путь по залу и лишние круги", "сверяет путь с картой зала", "lead"], ["own-pick-lap", "склад · кодер: лишний круг по залу у длинных заказов", "пишет сторожа", "own-pick"], ["own-pack", "склад · хозяин упаковки: коробка по размеру, бой и возвраты", "мерит коробки по 300 заказам", "lead"],
  ["own-pack-size", "склад · кодер: коробка не по размеру", "второй прогон", "own-pack"], ["own-ship", "склад · хозяин отгрузки: расписание машин", "ждёт расписания машин", "lead"], ["own-ship-late", "склад · кодер: опоздавшая машина и окно приёма", "правит окно приёма", "own-ship"],
  ["judge-dock", "склад · судья: приёмка глазами, 40 случаев", "смотрит 40 случаев", "own-dock"], ["judge-pick", "склад · судья: сборка заказа", "смотрит 25 случаев", "own-pick"], ["judge-pack", "склад · судья: упаковка и бой", "пересчитывает число", "own-pack"],
  ["test-night", "склад · испытатель: ночные прогоны зала", "прогон 3 из 5"], ["arch", "склад · архитектор: модуль остатков и границы служб", "Правит src/stock/index.ts"], ["arch-plan", "склад · план деления модуля остатков на куски", "пишет куски", "arch"], ["data", "склад · сверка остатков: полки против накладных", "61 полка из 90"],
];
const NOW: Record<string, string> = { arch: "делю модуль остатков, жду ответа по весам", "arch-plan": "режу план на куски: весы, полки, ночная сверка — жду слова по весам" };
const FREE: Array<[string, string]> = [["critic", "склад · критик вне команды"], ["sage", "склад · совет: критик и судья · Fable"], ["elder", "склад · совет: критик и судья · Fable"], ["nightshift", "склад · оператор ночной смены"], ["design", "склад · дизайн процесса: доски, роли и побудки"], ["talk", "Разговор с владельцем · склад"]];
const CROWD: Array<[string, string, number]> = [["own-old", "Прежний круг", 22], ["job", "Кодеры", 16], ["judge-old", "Судьи прежних смен", 11], ["delo", "Дела", 11]];

export function stockSeats(T: number, me: string): Seat[] {
  const last = (i: number) => T - (20 + ((i * 37) % 900)) * MIN;
  const seats: Seat[] = [
    ...BUSY.map(([name, title, doing, under], i): Seat => ({ name, title, doing, state: "busy", ...(NOW[name] ? { now: { text: NOW[name], at: T - 9 * MIN } } : {}), last: T - (1 + i) * MIN, ...(under ? { under } : {}) })),
    { name: "duty", title: "склад · дежурная: зал встал, срочный заказ, весы", state: "idle", last: T - 11 * HOUR, now: { text: "сдала смену, жду утреннего расписания машин", at: T - 11 * HOUR } }, { name: "own-return", title: "склад · хозяин возвратов: место на полке за двое суток", state: "idle", last: T - 26 * HOUR },
    { name: "job", title: "склад · кодер: тикеты с доски зала", state: "idle", last: T - 3 * HOUR }, 
    // ход кончен, а прогон идёт: признака фоновой работы у строки сессии ещё нет (w595) — мок держит её работающей
    { name: "operator", title: "склад · оператор: прогоны и стенды", state: "busy", doing: "ждёт свой прогон", last: T - 50 * MIN }, { name: "judge-ship", title: "склад · судья: отгрузка по средам", state: "idle", last: T - 5 * HOUR },
    { name: "lead", title: "склад · ведущая: доски, порядок работ и вопросы владельцу", state: "idle", last: T - 40 * MIN, unread: [me], result: "**Приёмка** быстрее на треть: 41 паллета в час против 31.\n\n- сканер `dock` больше не читает дважды" },
    ...FREE.map(([name, title], i): Seat => ({ name, title, state: "idle", last: last(i + 7), ...(name === "critic" ? { now: { text: "разбор распродажи сдан, свободна", at: last(i + 7) } } : {}) })),
    // папки — сессии, которых не запускали: хода у них не было
    { name: "crowd", title: "Прошлый сезон", state: "stopped", last: undefined, fresh: true },
    ...CROWD.map(([name, title]): Seat => ({ name: `all-${name}`, title, state: "stopped", under: "crowd", last: undefined, fresh: true })),
    ...CROWD.flatMap(([name, title, n], k) => Array.from({ length: n }, (_, i): Seat => ({ name: `${name}-${i + 2}`, title: `склад · ${title.toLowerCase()}: дела с доски прошлого сезона · ${name === "judge-old" ? "Sonnet" : name === "own-old" ? "Fable" : "Opus"}`, state: "idle", under: `all-${name}`, last: last(k * 31 + i) }))),
  ];
  return seats.map((s) => ({ ...s, name: "stock-" + s.name, ...(s.under ? { under: `stock-${s.under}${AT}` } : {}) }));
}

function stockBoards(T: number): WsBoard[] {
  let n = 40;
  /** ждут одного тикета — сборки распродажи */
  const SALE = { waits: [`${STOCK_PROJECT}-w49`], root: `${STOCK_PROJECT}-w49` };
  const t = (board: string, title: string, age: number, o: Partial<WsRow> & { by?: string } = {}): WsRow => {
    const { by, ...rest } = o;
    return { id: `${STOCK_PROJECT}-w${n++}`, board, title, state: by ? "taken" : "free", since: T - age * HOUR, moved: T - Math.min(age, 5) * HOUR, ...(by ? { holder: `stock-${by}${AT}` } : {}), ...rest };
  };
  const board = (name: string, title: string, owner: string, tickets: WsRow[]): WsBoard => ({ name, title, about: title, owner, tickets, closed: { done: 31, dropped: 4 } });
  return [
    board("human", "Ждёт вас", HUMAN, [t("human", "Закрыть старые ворота на время ремонта?", 9)]),
    board("work", "Зал", "lead", [
      t("work", "Возврат висит без места двое суток", 26, { by: "own-return", stands: T - 25 * HOUR }), t("work", "Смена не видит срочный заказ", 11, { by: "duty", stands: T - 10 * HOUR }), t("work", "Сканер ночной смены молчит", 7, { by: "duty", stands: T - 6 * HOUR, round: 3, waits: ["acme/stock#209"] }),
      t("work", "Лишний круг по залу", 4, { by: "own-pick-lap" }), t("work", "Метка печатается на пустой полке", 8, { by: "own-dock", stands: T - 2 * HOUR }), t("work", "Полка 14 пропадает из карты", 16, SALE), t("work", "Весы не сходятся с накладной", 31),
      t("work", "Окно отгрузки по средам", 12, { by: "judge-ship", waits: ["number:ship-late"] }),
    ]),
    board("sale", "Распродажа", "arch", [t("sale", "Довести сборку до одного круга", 20, { by: "job", waits: ["acme/stock#214"], behind: 2 }), t("sale", "Показать остаток в телефоне сборщика", 22, SALE), t("sale", "Проверить распродажу на копии склада", 5, { by: "operator" })]),
  ];
}

type H = Record<string, (f: any) => unknown>;
/** Мастерская «Склада»: запросы о нём отвечает этот файл, остальные — прежние. Чисел и панели у него нет. */
export function stockHandlers(T: number, was: H): H {
  const boards = stockBoards(T), tickets = boards.flatMap((b) => b.tickets);
  const def: Partial<WorkshopDef> = { project: STOCK_PROJECT, roles: {}, boards: Object.fromEntries(boards.map((b) => [b.name, { title: b.title, about: b.about, owner: b.owner }])), numbers: {}, checks: {}, connections: {} };
  const mine: H = {
    "board.get": (f: { ticket?: string; find?: string }) => {
      const t = tickets.find((x) => x.id === f.ticket);
      const full: WsTicket | undefined = t && { ...t, by: `stock-lead${AT}`, gist: t.title, ready: "владелец посмотрел", lines: [{ at: t.since, by: `stock-lead${AT}`, text: "Завела по итогам смены." }], machine: "", links: t.waits ?? [] };
      return full ? { ticket: full } : f.find === undefined ? { boards, over: Array.from({ length: 14 }, (_, i) => ({ id: `${STOCK_PROJECT}-w${i + 1}`, at: T - (i + 1) * HOUR })) } : { boards: boards.map((b) => ({ ...b, tickets: b.tickets.filter((x) => hasWords(`${x.title} ${x.id.split("-").at(-1)}`, f.find!)) })) };
    },
    "workshop.get": () => ({ project: STOCK_PROJECT, repo: "example/stock", commit: "0f1e2d3c4b5a", at: T, def }),
    "panel.get": () => ({ project: STOCK_PROJECT, workers: [] }), "book.get": () => ({ now: T, numbers: [], connections: [] }),
  };
  return Object.fromEntries(Object.entries(mine).map(([name, h]) => [name, (f: { project?: string; ticket?: string }) => (f.project === STOCK_PROJECT || f.ticket?.startsWith(STOCK_PROJECT + "-w") ? h(f) : was[name](f))]));
}
