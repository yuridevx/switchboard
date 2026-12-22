// Содержание мока: проекты, сессии, доски, разговоры. Все имена и события вымышлены.
import type { Ask, BookNumber, Kind } from "@sb/protocol";

type Seat = { name: string; title: string; busy?: true; off?: true; unread?: true; later?: string[]; fail?: string; now?: string; result?: string; ask?: Omit<Ask, "id" | "at">; model?: { key: string; model: string; effort?: string }; /** отдыхает до своего часа: часов до него и что проверит */ rest?: [number, string]; /** смена модели ждёт */ next?: { key: string; model: string } };
type Ticket = { title: string; age: number; gist?: string; ready?: string; holder?: string; urgent?: true; /** ссылка вида =заголовок — на тикет того же проекта */ waits?: string[]; /** срок: через сколько часов и что будет сделано */ term?: { in: number; or: string }; round?: number };
type Role = { title: string; duties: string; boards?: string[]; wake?: object; size?: number };
export type House = {
  id: string; name: string; machine: string; cwd: string; key?: string; model?: string; quiet?: number; asleep?: true; seats: Seat[]; /** толпа: начало имени и сколько таких */ crowd?: Array<[string, number]>;
  boards?: Array<{ name: string; title: string; owner: string; tickets: Ticket[] }>; numbers?: BookNumber[]; roles?: Record<string, Role>;
};
const ASTRA = { key: "chatgpt", model: "gpt-6.3-astra", effort: "high" }, NEON = { key: "gemini", model: "gemini-4-neon-high" }, FABLE = { key: "claude", model: "claude-fable-5-2" };
const at = Date.now() - 600_000;

export const HOUSES: House[] = [
  { id: "shop", name: "Магазин", machine: "hz-1", cwd: "~/shop", quiet: 2,
    seats: [
      { name: "shop-lead", title: "Ведущая: доски и релиз", unread: true, now: "жду слова по порядку миграции", result: "**Релиз 4.2** на стенде. Оплата картой прошла 40 из 40, возвраты — 12 из 12. Осталось ваше слово: выкладываем в четверг или ждём отчёт по нагрузке?" },
      { name: "shop-pay", title: "Оплата: двойное списание", ask: { kind: "question", text: "Повторный платёж приходит через 3 секунды после первого. Отбивать по номеру заказа или по ключу запроса?", options: [{ label: "По ключу запроса", about: "Покупатель может оплатить один заказ двумя картами" }, { label: "По номеру заказа", about: "Проще, но оплата частями перестанет работать" }] } },
      { name: "shop-code", title: "Кодер: корзина", busy: true, now: "свожу две формы адреса в одну, жду проверку запроса 412" },
      { name: "shop-code-2", title: "Кодер: поиск", busy: true, now: "индекс по артикулу, прогон на копии базы", model: ASTRA },
      { name: "shop-judge", title: "Приёмка: оплата и возвраты", result: "Приняла возвраты: 12 случаев, отобранных до правки, все сошлись с банком.", model: NEON },
      { name: "shop-design", title: "Дизайн: быстрый заказ", unread: true, later: ["build", "style"], result: "Прототип готов: заказ в два нажатия вместо шести. Показала три состояния — пустая корзина, одна карта, оплата не прошла." },
      { name: "shop-price", title: "Прайс: сверка с поставщиком", ask: { kind: "question", to: "shop-lead@hz-1", text: "В прайсе 14 позиций без цены. Пропустить их или остановить загрузку?", options: [{ label: "Пропустить" }, { label: "Остановить" }] } },
      { name: "shop-load", title: "Нагрузка: распродажа", busy: true, now: "третий прогон, 1 800 заказов в минуту" },
    ], crowd: [["shop-probe", 11], ["shop-job-import", 6], ["shop-job-mail", 5]],
    boards: [
      { name: "human", title: "Ждёт вас", owner: "human", tickets: [{ title: "Показывать ли цену без скидки в письме", age: 20, gist: "В письме о заказе две цены. Половина обращений за неделю — вопрос, почему сумма другая.\nРекомендую одну, со скидкой.", ready: "вы сказали, какую цену показывать" }] },
      { name: "code", title: "Код", owner: "shop-lead", tickets: [
        { title: "Корзина теряет товар при входе в аккаунт", age: 5, holder: "shop-code", urgent: true, gist: "За сутки 31 покупатель вошёл с товаром и увидел пустую корзину.", ready: "потерянных корзин за сутки — 0" },
        { title: "Поиск не находит артикул с дефисом", age: 9, holder: "shop-code-2", waits: ["acme/shop#412"] },
        { title: "Письмо о возврате уходит дважды", age: 30, holder: "shop-code", waits: ["check:after"], round: 2 },
        { title: "Адрес из профиля не подставляется в заказ", age: 14 }, { title: "Скидка считается до доставки, а не после", age: 22 }, { title: "Карточка товара прыгает, пока грузятся фото", age: 41 }] },
      { name: "perf", title: "Числа", owner: "shop-load", tickets: [{ title: "Заказ открывается дольше двух секунд", age: 3, holder: "shop-load" }] },
    ],
    numbers: [
      { name: "paid", title: "Заказов оплачено с первого раза", owner: "shop-lead", goal: "≥ 95 %", every: "1h", value: 97.4, at, main: true },
      { name: "open-time", title: "Заказ открывается, 95-й перцентиль", owner: "shop-load", goal: "≤ 2 с", every: "1h", value: 2.7, at, out: true },
      { name: "lost-carts", title: "Потерянных корзин за сутки", owner: "shop-code", goal: "= 0", every: "1h", value: 31, at, out: true },
    ],
    roles: {
      "shop-lead": { title: "Ведущая: доски и релиз", duties: "Доски не стареют, релиз выходит по четвергам.", boards: ["code"], wake: { every: "30m" } }, "shop-code": { title: "Кодер: куски с доски", duties: "Берёт кусок, правит запросом на слияние, берёт следующий.", boards: ["code"], wake: { every: "10m", pr: true }, size: 2 },
      "shop-judge": { title: "Приёмка: оплата и возвраты", duties: "Принимает правку не автором.", boards: ["code"], wake: { every: "1h" } }, "shop-load": { title: "Нагрузка", duties: "Держит время открытия заказа.", boards: ["perf"], wake: { numbers: ["open-time"] } },
    } },
  { id: "maps", name: "Карты", machine: "hz-2", cwd: "~/maps", quiet: 3,
    seats: [
      { name: "maps-lead", title: "Ведущая: сборка тайлов", busy: true, now: "сверяю дороги двух источников, осталось 4 региона из 11" },
      { name: "maps-route", title: "Маршруты: пешком через парк", busy: true, now: "перебираю веса дорожек по 200 живым трекам", model: FABLE, next: { key: ASTRA.key, model: ASTRA.model } },
      { name: "maps-route-judge", title: "Судья маршрутов", result: "Из 200 маршрутов 183 не длиннее того, как люди ходят на самом деле. Было 141." , unread: true, model: ASTRA },
      { name: "maps-tiles", title: "Тайлы: ночная сборка", fail: "Диск полон: сборка остановлена на регионе 7 из 11" },
      { name: "maps-labels", title: "Подписи улиц", result: "Подписи больше не ложатся на реку: 0 случаев на 5 000 тайлов.", rest: [3, "проверю подписи после ночной сборки"] },
    ], crowd: [["maps-region", 11], ["maps-qa", 7]],
    boards: [
      { name: "human", title: "Ждёт вас", owner: "human", tickets: [] },
      { name: "code", title: "Код", owner: "maps-lead", tickets: [
        { title: "Маршрут ведёт через закрытую калитку", age: 7, holder: "maps-route", term: { in: 6, or: "посчитать на живых треках" } }, { title: "Парк без дорожек на севере", age: 12 }, { title: "Сборка не чистит прошлые тайлы", age: 2, urgent: true }] }],
    numbers: [{ name: "walk", title: "Маршрутов не длиннее живых", owner: "maps-route", goal: "≥ 90 %", every: "6h", value: 91.5, at, main: true }, { name: "disk", title: "Свободно на диске сборки", owner: "maps-lead", goal: "≥ 20 ГБ", every: "10m", value: 3, at, out: true }] },
  { id: "arena", name: "Арена", machine: "hz-2", cwd: "~/arena", key: "gemini", model: "gemini-4-neon-high", quiet: 30,
    seats: [{ name: "arena-lead", title: "Ведущий: баланс и турниры", now: "жду решения о втором сезоне" }, { name: "arena-art", title: "Арт: существа и обложки", model: ASTRA }, { name: "arena-bots", title: "Боты: тренировка" }, { name: "arena-web", title: "Сайт турнира" }],
    crowd: [["arena-match", 9]], boards: [{ name: "code", title: "Код", owner: "arena-lead", tickets: [{ title: "Бот сдаётся на последнем ходу", age: 60 }, { title: "Таблица турнира не обновляется сама", age: 75 }] }], numbers: [] },
  { id: "farm", name: "Ферма", machine: "hz-1", cwd: "~/farm", asleep: true, quiet: 140,
    seats: [{ name: "farm-arch", title: "Архитектор", off: true }, { name: "farm-critic", title: "Критик вне команды", off: true, model: ASTRA }],
    crowd: [["farm-delo", 13], ["farm-gear", 10], ["farm-job", 9], ["farm-own", 8], ["farm-judge-boss", 4], ["farm-judge-path", 3], ["farm-duty", 3]] },
  { id: "brand", name: "Бренд", machine: "hz-1", cwd: "~/brand", quiet: 5,
    seats: [{ name: "brand-lead", title: "Ведущая: темы и черновики", unread: true, result: "Пять черновиков ждут слова. Первый — про то, как мы убрали 40 % кода и ничего не сломали: в нём есть число и история." }, { name: "brand-research", title: "Поиск: случаи из истории", result: "Нашла четыре случая с числами. Самый сильный — сбой, который заметила сессия, а не человек." }, { name: "brand-photo", title: "Обложки" }], crowd: [["brand-memcheck", 2]] },
  { id: "reports", name: "Отчёты", machine: "win-1", cwd: "D:/reports", quiet: 8,
    seats: [{ name: "reports-month", title: "Отчёт за месяц", ask: { kind: "permission", text: "Удалить папку с черновиками прошлого месяца", tool: "Bash", input: { command: "rm -r drafts/2026-11" } } }, { name: "reports-tax", title: "Сверка счетов", busy: true, now: "сверяю 214 счетов с выпиской" }], crowd: [["reports-scan", 6]] },
  // большой живой проект: 88 сессий, работают 16 — размер, на котором список обязан читаться
  { id: "stock", name: "Склад", machine: "hz-2", cwd: "~/stock", quiet: 6,
    seats: [
      ...([["own-dock", "Хозяин: приёмка", "сводит правку в общую ветку"], ["own-dock-case", "Паллеты без метки", "ждёт конца прогона"], ["own-dock-scan", "Сканер читает дважды", "читает журнал смены"], ["own-pick", "Хозяин: сборка заказа", "сверяет путь с картой зала"], ["own-pick-case", "Лишний круг по залу", "пишет сторожа"], ["own-pack", "Хозяин: упаковка", "мерит коробки по 300 заказам"], ["own-pack-case", "Коробка не по размеру", "второй прогон"], ["own-ship", "Хозяин: отгрузка", "ждёт расписания машин"], ["own-ship-case", "Опоздавшая машина", "правит окно приёма"], ["judge-dock", "Судья: приёмка", "смотрит 40 случаев"], ["judge-pick", "Судья: сборка", "смотрит 25 случаев"], ["judge-pack", "Судья: упаковка", "пересчитывает число"], ["test-night", "Испытатель: ночь", "прогон 3 из 5"], ["arch", "Архитектор", "делит модуль остатков"], ["arch-plan", "План деления остатков", "пишет куски"], ["data", "Остатки: сверка", "61 полка из 90"]] as const).map(([name, title, now]): Seat => ({ name: `stock-${name}`, title, now, busy: true })),
      { name: "stock-duty", title: "Дежурная", now: "смена сдана" }, { name: "stock-job", title: "Кодер", now: "свободна, жду куска" }, { name: "stock-own-return", title: "Хозяин: возвраты" }, { name: "stock-lead", title: "Ведущая", unread: true, result: "Приёмка быстрее на треть: 41 паллета в час против 31. Держится вторые сутки." },
      ...["Критик", "Совет: первый", "Совет: второй", "Оператор", "Оператор ночи", "Дизайн процесса", "Разговор"].map((title, i): Seat => ({ name: `stock-${["critic", "sage", "elder", "operator", "nightshift", "design", "talk"][i]}`, title })),
    ], crowd: [["stock-own-help", 22], ["stock-job", 17], ["stock-judge-old", 11], ["stock-delo", 11]],
    boards: [
      { name: "human", title: "Ждёт вас", owner: "human", tickets: [{ title: "Закрывать ли приёмку на обед", age: 6, gist: "В обед приёмка стоит 50 минут, машины ждут на улице.\nРекомендую не закрывать: смена делится пополам.", ready: "вы сказали, закрывать или нет" }] },
      { name: "work", title: "Зал", owner: "stock-lead", tickets: [
        { title: "Возврат висит без места двое суток", age: 26, holder: "stock-own-return", gist: "Возвращённый товар лежит у ворот: места ему не назначили. За неделю 14 паллет." }, { title: "Смена не видит срочный заказ", age: 11, holder: "stock-duty" },
        { title: "Лишний круг по залу", age: 4, holder: "stock-own-pick-case" }, { title: "Метка печатается на пустой полке", age: 8, holder: "stock-own-dock", waits: ["=Не путать пустую полку с непрочитанной"], round: 2 },
        { title: "Полка 14 пропадает из карты", age: 16 }, { title: "Весы не сходятся с накладной", age: 31 }, { title: "Собрать склад к распродаже: дело целиком", age: 90, holder: "stock-lead", waits: ["=Довести сборку до одного круга", "=Показать остаток в телефоне сборщика", "=Проверить распродажу на копии склада"] }] },
      { name: "sale", title: "Распродажа", owner: "stock-arch", tickets: [
        { title: "Не путать пустую полку с непрочитанной", age: 30, holder: "stock-arch", urgent: true, gist: "Сканер молчит — склад считает полку пустой. На этом ошибаются шесть других дел.", ready: "пустая и непрочитанная — разные состояния, 0 ошибок за сутки" },
        { title: "Считать остаток один раз, а не в трёх местах", age: 44, holder: "stock-data" },
        { title: "Довести сборку до одного круга", age: 40, holder: "stock-job-1", waits: ["=Не путать пустую полку с непрочитанной"] }, { title: "Подсказать замену, когда товара нет", age: 38, holder: "stock-job-2", waits: ["=Не путать пустую полку с непрочитанной"] },
        { title: "Заказать пополнение до того, как кончится", age: 37, holder: "stock-job-3", waits: ["=Не путать пустую полку с непрочитанной", "=Считать остаток один раз, а не в трёх местах"] }, { title: "Показать остаток в телефоне сборщика", age: 36, holder: "stock-job-4", waits: ["=Считать остаток один раз, а не в трёх местах"] },
        { title: "Сверить остаток с кассой", age: 35, holder: "stock-job-5", waits: ["=Считать остаток один раз, а не в трёх местах"] }, { title: "Проверить распродажу на копии склада", age: 33, holder: "stock-job-6", waits: ["=Довести сборку до одного круга", "=Подсказать замену, когда товара нет"] },
        { title: "Разметить коридоры под тележки", age: 21, term: { in: 30, or: "померить новые тележки" } }, { title: "Переставить стойки у ворот", age: 20, term: { in: 30, or: "померить новые тележки" } }, { title: "Посчитать смену на распродажу", age: 12 }] },
      { name: "perf", title: "Числа", owner: "stock-lead", tickets: [{ title: "Ошибок сборки: 1,9 % при цели ≤ 1", age: 9, holder: "stock-own-pick" }] }],
    numbers: [
      { name: "dock", title: "Паллет принято в час", owner: "stock-own-dock", goal: "≥ 40", every: "1h", value: 41, at, main: true }, { name: "pick-errors", title: "Ошибок сборки", owner: "stock-own-pick", goal: "≤ 1 %", every: "1h", value: 1.9, at, out: true },
      { name: "truck", title: "Машина ждёт у ворот", owner: "stock-own-ship", goal: "≤ 20 мин", every: "1h", value: 34, at, out: true }, { name: "pack", title: "Коробка по размеру", owner: "stock-own-pack", goal: "≥ 90 %", every: "6h", value: 93, at }, { name: "free-age", title: "Старший свободный тикет ждёт", owner: "stock-lead", goal: "≤ 48 ч", every: "1h", value: 31, at },
    ],
    roles: {
      "stock-lead": { title: "Ведущая: доски и вопросы", duties: "Доски не стареют: новое разобрано, дубли слиты, срочное названо роли, которая его делает. Вопрос владельцу не лежит молча.", boards: ["work", "perf"], wake: { every: "30m", numbers: ["free-age"] } },
      "stock-arch": { title: "Архитектор: деление модулей", duties: "Делит модуль остатков на части и режет работу кусками на доску «Распродажа».", boards: ["sale"], wake: { every: "1h", pr: true } },
      "stock-job": { title: "Кодер: куски с досок", duties: "Берёт кусок с доски, правит запросом на слияние, на проверке не стоит — берёт следующий.", boards: ["sale", "work"], wake: { every: "10m", pr: true }, size: 6 },
      "stock-own-dock": { title: "Хозяин: приёмка", duties: "Держит число «паллет принято в час» и всё, что его двигает.", wake: { numbers: ["dock"] } }, "stock-own-pick": { title: "Хозяин: сборка заказа", duties: "Держит число ошибок сборки.", wake: { numbers: ["pick-errors"] } },
      "stock-own-pack": { title: "Хозяин: упаковка", duties: "Держит долю коробок по размеру.", wake: { numbers: ["pack"] } }, "stock-own-ship": { title: "Хозяин: отгрузка", duties: "Держит ожидание машин у ворот.", wake: { numbers: ["truck"] } },
      "stock-judge-dock": { title: "Судья: приёмка", duties: "Выносит приговор правке не автором: считает на случаях, отобранных до правки.", wake: { every: "2h" } }, "stock-duty": { title: "Дежурная: смена", duties: "Следит за сменой и первой видит, что встало.", boards: ["work"], wake: { every: "20m", hook: "сигнал" } },
    } },
  { id: "phone", name: "Телефония", machine: "hz-2", cwd: "~/phone", quiet: 200, asleep: true, seats: [{ name: "phone-root", title: "Корневая: разговор с владельцем", off: true }], crowd: [["phone-line", 9]] },
  { id: "infra", name: "Инфраструктура", machine: "hz-1", cwd: "~/infra", quiet: 1,
    seats: [{ name: "infra-watch", title: "Дежурная: серверы и сроки", busy: true, now: "переношу резервные копии, 61 из 90 ГБ" }, { name: "infra-certs", title: "Сертификаты", result: "Продлила три сертификата. Ближайший срок — 14 марта." }] },
  { id: "learn", name: "Учебник", machine: "hz-2", cwd: "~/learn", quiet: 52, seats: [{ name: "learn-ch3", title: "Глава 3: циклы" }, { name: "learn-ch4", title: "Глава 4: функции" }, { name: "learn-tests", title: "Задачи с проверкой" }] },
];

export const MODELS: Record<string, unknown[]> = {
  claude: [["claude-opus-5-6", "Opus 5.6"], ["claude-opus-5-5", "Opus 5.5"], ["claude-fable-5-2", "Fable 5.2"], ["claude-sonnet-5-5", "Sonnet 5.5"]].map(([id, name]) => ({ id, name, window: 1_000_000, efforts: ["low", "medium", "high", "xhigh", "max"] })).concat([{ id: "claude-haiku-4-5", name: "Haiku 4.5", window: 200_000 } as never]),
  chatgpt: [{ id: "gpt-6.3-astra", name: "Astra 6.3", window: 1_000_000, efforts: ["low", "medium", "high", "xhigh", "ultra"] }, { id: "gpt-6.3-sol", name: "Sol 6.3", window: 1_000_000, efforts: ["low", "medium", "high"] }],
  gemini: ["low", "medium", "high"].map((level) => ({ id: `gemini-4-neon-${level}`, name: `Neon 4 ${level}`, window: 2_000_000, line: { name: "Neon 4", level, main: level === "high" } })),
};

type Call = [kind: "read" | "edit" | "search" | "command" | "agent" | "other", what: string, result?: string, error?: true];
const mockup = (card: string, w: number, h: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="sans-serif"><rect width="100%" height="100%" fill="#f3efe6"/><rect x="40" y="40" width="${w - 80}" height="${h - 80}" rx="18" fill="#fff"/><text x="72" y="98" font-size="26" font-weight="600" fill="#2b2620">Быстрый заказ</text><rect x="72" y="130" width="${w - 144}" height="86" rx="10" fill="#efe7d8"/><text x="96" y="182" font-size="21" fill="#2b2620">${card}</text><rect x="72" y="${h - 134}" width="${w - 144}" height="60" rx="30" fill="#c4512d"/><text x="${w / 2}" y="${h - 96}" font-size="21" fill="#fff" text-anchor="middle">Заказать за 1 240 ₽</text></svg>`;
/** Содержимое хранилища мока: имя файла — его текст. */
export const STORE: Record<string, string> = {
  "снимок.svg": mockup("Карта не привязана", 640, 400), "one-card.svg": mockup("Карта •• 4417", 860, 520),
  "замер.csv": "вариант;нажатий;секунд\nсейчас;6;41\nбыстрый заказ;2;9\n",
  "разбор.html": "<!doctype html><meta charset=utf-8><style>body{font:16px sans-serif;margin:32px}td{padding:6px 18px 6px 0}</style><h1>Где бросают заказ</h1><table><tr><td>Адрес<td>18 %<tr><td>Карта<td>11 %<tr><td>Подтверждение<td>4 %</table>",
};
export type Beat = { me?: string; from?: [string, string, Kind]; calls?: Call[]; said?: [string, string]; text?: string; live?: true; /** файлы слова человека; картинка, которую сессия посмотрела; отправленное человеку */ files?: string[]; looked?: string; sent?: Array<{ title: string; file?: string; site?: string }> };
export const TALKS: Record<string, Beat[]> = {
  "shop-design": [
    { me: "Вот так сейчас выглядит, когда карты нет. Сделай заказ в два нажатия", files: ["снимок.svg"] },
    { looked: "снимок.svg", calls: [["read", "src/order/quick.tsx"]], sent: [{ title: "Одна карта", file: "one-card.svg" }, { title: "Где бросают заказ", file: "разбор.html" }, { title: "Замер до и после", file: "замер.csv" }, { title: "Прототип: быстрый заказ", site: "https://quick-order.example.com/" }],
      text: "Прототип готов: заказ в два нажатия вместо шести.\n\n```mermaid\nflowchart LR\n  A[Корзина] --> B{Карта есть?}\n  B -- да --> C[Заказать]\n  B -- нет --> D[Добавить карту] --> C\n```\n\nКогда карты нет, кнопка ведёт к ней и возвращает обратно с тем же заказом." },
  ],
  "shop-lead": [
    { me: "Что с релизом?" },
    { calls: [["read", "docs/release.md"], ["read", "docs/migrations.md"], ["command", "Состояние стенда"]], text: "На стенде версия 4.2 без оплаты: ждёт приёмки возвратов. Сессия приёмки уже считает." },
    { from: ["shop-judge@hz-1", "Возвраты приняты: 12 случаев из 12 сошлись с банком. Случаи отобрала до правки.", "message"] },
    { me: "Прогони оплату и скажи, что мешает выложить" },
    { calls: [["command", "40 оплат картой на стенде", "40 из 40"], ["search", "миграция адреса"], ["read", "src/address/form.ts"], ["read", "src/address/old-form.ts"], ["agent", "Проверить порядок двух миграций"], ["other", "shop-load", '{"callsign":"shop-load@hz-1"}']],
      text: "Релиз 4.2 на стенде.\n\n| проверка | итог |\n|---|---|\n| оплата картой | 40 из 40 |\n| возвраты | 12 из 12 |\n| порядок миграций | верный, откат за 2 минуты |\n\nМешает одно: нагрузку распродажи никто не мерил. Открыла для этого сессию, отчёт будет к вечеру. Корзину параллельно ведёт shop-code@hz-1.\n\n**Осталось ваше слово:** выкладываем в четверг или ждём отчёт по нагрузке?" },
  ],
  "shop-code": [
    { from: [".workshop", "Новое на доске «Код»: корзина теряет товар при входе в аккаунт. Срочный.", "wake"] },
    { calls: [["search", "merge cart"], ["read", "src/cart/session.ts"], ["read", "src/cart/account.ts"]], text: "Причина нашлась: при входе корзина гостя затирается корзиной аккаунта, а не складывается с ней. Свожу в одно место.", live: true },
    { calls: [["edit", "src/cart/merge.ts"], ["command", "Тесты корзины", "2 failed: ожидалась одна позиция, пришло две", true], ["edit", "src/cart/merge.ts"], ["command", "Тесты корзины", "31 passed"]], live: true },
  ],
  "shop-pay": [
    { me: "Разберись с двойным списанием, жалуются третий день" },
    { calls: [["command", "Платежи с одинаковой суммой за 10 секунд", "17 пар за трое суток"], ["read", "src/pay/handler.ts"], ["read", "src/pay/retry.ts"]], text: "Нашла 17 пар за трое суток. Все одинаковы: телефон теряет связь, приложение повторяет запрос через 3 секунды, а мы принимаем его за новый платёж.", live: true },
  ],
  "maps-tiles": [{ me: "Запусти ночную сборку" }, { calls: [["command", "Сборка 11 регионов", "No space left on device", true]], text: "Сборка встала на седьмом регионе: на диске не осталось места. Прошлые тайлы занимают 180 ГБ, их никто не чистит." }],
};
