// Мок флота: провод договора в памяти страницы. Живой: занятые сессии пишут события, ответ на вопрос меняет состояние, записи видны сразу.
import {
  type ArchPoint, type ArchSession, type Ask, type DeviceRow, type Frame, type KeyRow, type LedgerEvent, type Link, type LogLine, type FleetLine, type MachineRow,
  type ObsRow, type PassRow, type PersonRow, type Project, type Reply, type SessionRow, type Span, type Transport, contract, fail, machineOf, newId, ok, Refusal,
  type CallReply,
  accountLimits, ACTION_WORD, CHATGPT, CLAUDE, GEMINI, GEMINI_CHANNELS, KINDS, resourceName, WINDOWS, channelOf, isAccount, KIMI, type AccountKind, type AccountSeen, type Channel, type FeedEvent, isRecord, kindOf, type Kind, type Live, type OpenSource, type TalkHit, type TalkRecord, toolLine, type TroubleAt, visible,
  MEMORY_WRITERS, type Model, effortsOf, GIST, harnessOf, inTurn, isUp, type Mode, modeOn, aboveOf, atBefore, atLast, overOf, peersOf, type Place,
  changedWhat, UNDELIVERED,
} from "@sb/protocol";
import { iter2Handlers } from "./iter2.ts";
import { iter4Handlers } from "./iter4.ts";
import { docsMock } from "./docs.ts";
import { memoryMock } from "./memory.ts";
import { useOf } from "./registry.ts";
import { persistPatch, persistSeats, persistTalk, sheetOf } from "./persist.ts";
import { hireMock } from "./hire.ts";
import { STOCK_PROJECT, stockHandlers, stockSeats } from "./stock.ts";
import { DICTIONARIES, WORKSHOP_PROJECT, workshopHandlers } from "./workshop.ts";
import { type Account, screenHandlers } from "./screens.ts";
import { strategyHandlers } from "./strategy.ts";
import { secretsMock } from "./secrets.ts";
import { done, type Ev, got, isRec, liveSteps, ME, MY_ADDR, peer, type Rec, reply, researchTurn, say, seated, shortTurn, siteTurn, text, trouble, uid, use } from "./convo.ts";
import { BLOBS, goneTurn, showTurn } from "./show.ts";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
/** Окно модели, пока каталог провайдера его не назвал. */
const WINDOW = 200_000;
/** Сколько последних записей разговора помнит машина мока: о более ранних подписка отвечает gap. */
const KEPT = 200;
/** Занятое в контексте в строке сессии: доля окна модели → токены по последнему ответу. */
const filled = (share: number, until = 0, window = WINDOW) => ({ until, size: Math.round(share * window) });
const ANYA = "~anya@example.com", OLEG = "~oleg@example.com";

/** Суть разговора, которую прежняя модель пишет новой. */
const BRIEF = "**Задача.** Шапка и подвал сайта на узких экранах: на 390 px ссылки складываются в столбик, прокрутки вбок нет.\n\n**Правило человека:** «новых зависимостей не добавлять».\n\n**Решено.** Меню кнопкой до 640 px — `src/components/MenuButton.tsx`; медиазапросы отвергли: шапку рисует и печать.\n\n**Осталось.** Подвал — `src/components/Footer.tsx`, потом снимки на 390 и 1440.";

/** Ход, который идёт сейчас: шаги по одному на такт мока. */
type Turn = { steps: Array<() => Ev[]>; then?: () => void };
type Task = Extract<Live, { t: "task" }>;
/** Субагент или фоновая команда начались: кусок ленты, как его строит движок. */
const started = (id: string, title: string, at: number, o: { call?: string; agent?: boolean; bg?: boolean } = {}): Task => ({ t: "task", id, title, at, bg: !!o.bg, ...(o.call ? { call: o.call } : {}), ...(o.agent ? { agent: true } : {}) });

export type MockOptions = { now?: () => number; live?: boolean; latency?: number; /** большой проект с неймспейсами в позывных (адрес страницы: ?farm) */ farm?: boolean; /** сессии непрерывного режима (адрес страницы: ?persist) */ persist?: boolean; /** проект на 88 сессий с досками мастерской (адрес страницы: ?stock) */ stock?: boolean; /** заказанные машины и места (адрес страницы: ?hired) */ hired?: boolean; /** машина проекта не отвечает о памяти в git (адрес страницы: ?nomemory) */ noMemory?: boolean; /** сейф «Арены»: секреты и две просьбы (адрес страницы: ?safe) */ safe?: boolean };

/** Записи мока, о которых хозяин говорит страницам «изменилось», — как объект флота и службы: модуль → запросы, что пишут его записи.
 *  Документы и база сайта говорят сами, там, где пишут (docs.ts): у них запись бывает и вне запроса — в ходе сессии. */
const SAYS: Record<string, string> = Object.fromEntries(Object.entries({
  fleet: ["invite", "redeem", "consent", "revoke", "people.set", "people.remove", "project.set", "project.remove"],
  prefs: ["prefs.set"],
  // срок оплаты и запись подписки ресурса — запись ключей: о них говорят они
  keys: ["keys.set", "keys.remove", "keys.route", "keys.pool", "strategy.set"],
  strategy: ["strategy.bill"],
  github: ["github.setup", "repos.set"],
  rewrite: ["rewrite.set"],
  obs: ["alerts.set"],
  analytics: ["prices.set"],
  archive: ["points.put", "points.delete", "points.save"],
  reach: ["reach.subscribe", "reach.remove", "reach.telegram"],
  sites: ["sites.put", "site.remove", "site.publish"],
  workshop: ["workshop.pause", "board.do"],
  secrets: ["secret.put", "secret.deny", "secret.remove"],
}).flatMap(([module, names]) => names.map((n) => [n, module])));

/** Скилы памяти: столько же, сколько у живой сессии проекта, — меню длиннее окна списка. */
const SKILLS = [["acceptance", "Проверяет чужую работу и выносит приговор правке не автором"], ["artifacts", "Страница для владельца: собрать, проверить, выложить"], ["base-connection", "Подключить базу к книге метрик"], ["board-owner", "Ведёт доску как её роль-хозяин"], ["book-number", "Заводит, правит и снимает число книги"], ["council", "Совет трёх моделей: оценка и круги до согласия"], ["deliver", "Довести принятое до конца"], ["job-lead", "Ведёт одно дело от причины до результата"], ["lines", "Линии кода: что взять и куда отдать находку"], ["own-workshop", "Завести мастерскую своего проекта"], ["owner-word", "Принимает слово владельца и доводит его без пересказа"], ["retro", "Ретро процесса: одна измеримая правка"], ["session-close", "Сдаёт работу сессии и закрывает её"], ["ticket-post", "Заводит тикет на доску: наблюдение с числом"], ["world-mark", "Ведёт смену мира, в котором работает проект"]] as const;

export function createMock(o: MockOptions = {}) {
  const now = o.now ?? (() => Date.now());
  const T = now();
  const latency = o.latency ?? 90;

  /* ===== Люди, проекты, машины ===== */
  const people: PersonRow[] = [
    { person: ME, name: "Юра", admin: true, projects: ["site", "infra", "research", "bot", "sb", WORKSHOP_PROJECT, ...(o.farm ? ["farm"] : []), ...(o.stock ? [STOCK_PROJECT] : [])], machines: [], at: T - 40 * DAY },
    { person: ANYA, name: "Аня", admin: false, projects: ["site"], machines: [], at: T - 21 * DAY },
    { person: OLEG, name: "Олег", admin: false, projects: ["infra"], machines: [], at: T - 9 * DAY },
  ];
  const projects: Project[] = [
    { id: "site", name: "Сайт", members: [ME, ANYA] },
    { id: "infra", name: "Инфра", members: [ME, OLEG] },
    { id: "research", name: "Исследования", members: [ME] },
    { id: "bot", name: "Бот", members: [ME], repo: "acme/projects/bot" },
    { id: "sb", name: "Switchboard", members: [ME], repo: "acme/projects/switchboard" },
    { id: WORKSHOP_PROJECT, name: "Арена", members: [ME], repo: "example/arena-roles" },
    ...(o.stock ? [{ id: STOCK_PROJECT, name: "Склад", members: [ME], repo: "example/stock" }] : []),
    ...(o.farm ? [{ id: "farm", name: "POE2", members: [ME] }] : []),
  ];
  const machines: Record<string, MachineRow> = {
    laptop: { name: "laptop", owner: ME, online: true, since: T - 5 * HOUR, build: 412, sdk: "0.3.321", os: "win32", keeper: true },
    server: { name: "server", owner: ME, online: true, since: T - 6 * DAY, build: 412, sdk: "0.3.321", os: "linux", keeper: true },
    "anya-pc": { name: "anya-pc", owner: ANYA, online: true, since: T - 2 * HOUR, build: 411, sdk: "0.3.321", os: "win32", keeper: true },
    hub: { name: "hub", owner: ME, online: true, since: T - 9 * DAY, build: 412, sdk: "0.3.321", os: "linux", keeper: true },
    // машина для скриптов: один Keeper, Host на ней нет — сборки Host и SDK у строки нет
    mac: { name: "mac", owner: ME, online: true, since: T - 4 * HOUR, os: "darwin", keeper: true, kind: "scripts" },
    base2: { name: "base2", owner: ME, online: false, since: T - 3 * HOUR, build: 410, sdk: "0.3.311", os: "linux", keeper: false },
  };

  /** Аккаунт новой сессии машины — вида её провайдера, с принятым входом: выключенный канал не берётся, «первым» — раньше остальных.
   *  У Claude мок выбирает по каналу обычных моделей, у Antigravity — по каналу модели. У ключа провайдера аккаунта нет. */
  const pickAccount = (m: string, spec: { key?: string; model?: string } = {}): string | undefined => {
    const kind = spec.key ?? CLAUDE;
    if (!isAccount(kind)) return undefined;
    const ch: Channel = kind === CLAUDE ? "other" : channelOf(spec.model, kind);
    const mode = (name: string) => keys.find((k) => k.name === name)?.channels?.[ch]?.mode ?? "auto";
    const fit = (accounts[m] ?? []).filter((a) => (a.kind ?? CLAUDE) === kind && a.ok && mode(a.name) !== "off");
    return (fit.find((a) => mode(a.name) === "first") ?? fit[0])?.name;
  };

  /* ===== Сессии ===== */
  const M = "claude-fable-5-2";
  // вопрос адресован тому, кто дал задачу; видели его те, кто смотрел сессию
  const buttons = (kind: "permission" | "plan") => Object.values(ACTION_WORD[kind]).map((label) => ({ label }));
  const ask = (a: Omit<Ask, "id" | "at">, minAgo: number): Ask => ({ id: uid("q"), at: T - minAgo * MIN, to: ME, seen: [MY_ADDR, "phone" + ME], ...a });
  // context — доля занятого контекста: в строку идёт числом токенов по последнему ответу модели; кэш у строки по умолчанию холодный
  /** окно модели сессии по каталогу её провайдера: встаёт, когда каталоги мока собраны */
  let windowOf: (spec: { key?: string; model?: string }) => number = () => WINDOW;
  const shares = new Map<string, number>();
  /** Постоянный номер новой сессии: позывной может смениться или достаться другой сессии, номер — нет. */
  let serials = 0;
  const nextSerial = (): string => `s-00000000-0000-4000-8000-${(++serials).toString(16).padStart(12, "0")}`;
  const row = (callsign: string, state: SessionRow["state"], project: string | undefined, r: Partial<SessionRow> & { cwd?: string; model?: string; mode?: SessionRow["spec"]["mode"]; context?: number } = {}): SessionRow => {
    const { cwd, model, mode, context = 0.31, ...rest } = r;
    shares.set(callsign, context);
    const name = callsign.slice(0, callsign.indexOf("@"));
    return {
      callsign, serial: nextSerial(), state, by: ME, since: T - 8 * HOUR + serials * 1000, last: T - 30 * MIN,
      spec: { name, cwd: cwd ?? `~/projects/${name}`, model: model ?? M, key: CLAUDE, effort: "high", mode: mode ?? "all", ...(project ? { project } : {}), ...(sessions[rest.by ?? ""] ? { under: sessions[rest.by!]!.serial } : {}) },
      account: "yuri@example.com", cache: filled(context, 0, windowOf({ key: CLAUDE, model: model ?? M })), ...rest,
    };
  };
  const sessions: Record<string, SessionRow> = {};
  /** Корневая проекта, как у платформы: есть, пока сессия с записанным номером стоит в этом проекте. */
  const rootIn = (p: Project) => Object.values(sessions).find((s) => !!p.root && s.serial === p.root && s.spec.project === p.id);
  /** Корневую не останавливают, не убирают и не уводят в другой проект: назначают другую. */
  const keepRoot = (s: SessionRow) => { const p = projects.find((x) => rootIn(x) === s); if (p) throw new Refusal("root", `${s.callsign} — корневая проекта ${p.name}: сначала назначьте другую`); };
  /** Корневой нет, а сессия в проекте одна, папки не в счёт, и она работает, — она корневая. */
  const crownOnly = (id?: string) => {
    const p = projects.find((x) => x.id === id), own = Object.values(sessions).filter((s) => s.spec.project === id && !(s.fresh && s.state === "stopped"));
    if (!p || rootIn(p) || own.length !== 1 || own[0]!.state === "stopped" || own[0]!.state === "failed") return;
    p.root = own[0]!.serial;
    changed("fleet");
  };
  const add = (r: SessionRow) => (sessions[r.callsign] = r);

  add(row("site@laptop", "busy", "site", { title: "Шапка сайта на узких экранах", doing: "Правит src/components/Header.tsx", last: T - 1 * MIN, context: 0.42 }));
  add(row("site-tests@laptop", "waiting", "site", { title: "Выкладка тестового стенда", last: T - 6 * MIN,
    ask: ask({ kind: "question", title: "Ветка для выкладки", text: "Какую ветку выкладывать на тестовый стенд?", options: [{ label: "main", about: "последний зелёный коммит" }, { label: "release/2.4", about: "ветка выпуска" }, { label: "Обе по очереди" }] }, 6) }));
  add(row("docs@laptop", "idle", "site", { title: "Раздел про выкладку в документации", unread: [ME], last: T - 14 * MIN, context: 0.18, result: "Дописал раздел «Выкладка»: три шага, откат и пример. Проверил ссылки в разделе — 14 из 14 открываются." }));
  add(row("lead@laptop", "busy", "research", { title: "Замена клиента оплаты", doing: "Ждёт итог от wing@laptop", last: T - 2 * MIN, spec: { name: "lead", cwd: "~/projects/billing", model: M, effort: "xhigh", mode: "all", key: CLAUDE, project: "research" } }));
  add(row("wing@laptop", "busy", "research", { title: "Поиск вызовов старого клиента", doing: "Читает src/jobs/renew.ts", by: "lead@laptop", last: T - 1 * MIN, model: "claude-sonnet-5-5", spec: { name: "wing", cwd: "~/projects/billing", model: "claude-sonnet-5-5", effort: "medium", mode: "all", key: CLAUDE, under: sessions["lead@laptop"]!.serial, project: "research" } }));
  // дочерние: сессия открыла помощников, один из них — своего; в списке они стоят под родителем и сворачиваются в его строку
  add(row("header-css@laptop", "busy", "site", { title: "Стили шапки на 390", doing: "Правит src/components/header.css", by: "site@laptop", last: T - 1 * MIN, model: "claude-sonnet-5-5", cwd: "~/projects/site" }));
  add(row("header-shots@laptop", "waiting", "site", { title: "Снимки шапки до и после", by: "site@laptop", last: T - 4 * MIN, model: "claude-sonnet-5-5", cwd: "~/projects/site",
    ask: ask({ kind: "question", title: "Ширины снимков", text: "На каких ширинах снимать шапку?", options: [{ label: "390 и 1280" }, { label: "390, 768 и 1280" }] }, 4) }));
  add(row("shots-diff@laptop", "idle", "site", { title: "Сравнение снимков по пикселям", by: "header-shots@laptop", last: T - 12 * MIN, model: "claude-haiku-5-5", cwd: "~/projects/site" }));
  add(row("ingest-check@server", "idle", "infra", { title: "Сверка строк выгрузки", by: "ingest@server", last: T - 20 * MIN, model: "claude-haiku-5-5", cwd: "~/projects/ingest" }));
  // четыре больших вопроса разом: карточка на каждый, всё прокручивается вместе с лентой
  const longQ = (about: string, n: number) => `${about}\n\n` + Array.from({ length: n }, (_, i) => `${i + 1}. ${["Проверил текущую схему и её ограничения", "Сравнил с тем, что уже лежит в репозитории", "Посчитал, сколько файлов это затронет", "Оценил, что сломается у соседних команд", "Нашёл место, где это решение уже пробовали"][i % 5]} — пункт ${i + 1} разбора, от которого зависит ответ.`).join("\n");
  add(row("survey@laptop", "waiting", "site", { title: "Перенос сайта на новую сборку", last: T - 5 * MIN,
    ask: ask({ kind: "question", title: "Перенос сайта", text: "Четыре решения перед переносом", input: { questions: [
      { header: "Сборщик", question: longQ("**Какой сборщик берём?** Ниже — что я выяснил по каждому.", 32), options: [{ label: "Vite", description: "уже стоит в соседнем проекте, сборка 3 с" }, { label: "Rspack", description: "совместим с нынешним конфигом, сборка 5 с" }, { label: "Оставить webpack", description: "ничего не трогаем, сборка 48 с" }] },
      { header: "Порядок", question: longQ("**В каком порядке переносим разделы?** Зависимости между ними:", 34), options: [{ label: "Сначала каталог", description: "самый большой, но без общих стилей" }, { label: "Сначала корзина", description: "маленькая, зато задевает оплату" }, { label: "Всё одним заходом", description: "один большой дифф на 400 файлов" }] },
      { header: "Проверки", question: longQ("**Что прогонять после каждого шага?** Можно несколько.", 31), multiSelect: true, options: [{ label: "Тесты", description: "214 штук, 40 с" }, { label: "Снимки экранов", description: "62 экрана, 3 мин" }, { label: "Проверка ссылок", description: "1 900 ссылок, 6 мин" }, { label: "Замер скорости", description: "5 страниц, 2 мин" }] },
      { header: "Откат", question: longQ("**Как откатываемся, если после переноса что-то сломалось?**", 30), options: [{ label: "Веткой", description: "старая сборка живёт в ветке до конца недели" }, { label: "Флагом", description: "обе сборки в коде, переключатель в настройках" }] },
    ] } }, 5) }));
  // «активно всё»: идёт ход с тремя субагентами и фоновой командой, и тут же ждёт разрешения
  add(row("audit@server", "waiting", "infra", { title: "Проверка прав доступа по службам", doing: "Ждёт трёх субагентов", last: T - 1 * MIN, context: 0.71,
    ask: ask({ kind: "permission", title: "Команда", text: "grep -rn \"role\" /etc/services.d", input: { command: "grep -rn \"role\" /etc/services.d", description: "Роли в настройках служб" }, rule: "Команда: grep -rn *", blocked: "/etc/services.d", notes: "Папка вне проекта", options: buttons("permission") }, 1) }));
  // беды сессии — строками журнала Host в ленте: провайдер отклонил проверку цели, сервер инструментов не поднялся, квота кончилась
  const cipher = row("cipher@server", "idle", "infra", { title: "Сверка отчёта с базой", last: T - 2 * MIN, model: "grok-4.5", result: "Сверил: 260 адресов, расхождение одно — поправил." });
  // сломанный провайдер — полоса отказа наверху; показу большого проекта она мешает
  if (!o.stock) cipher.spec.key = "xai-down";
  add(cipher);
  add(row("hotfix@laptop", "failed", "site", { title: "Срочная правка формы входа", error: "процесс claude дважды вышел до готовности: код 1, «Invalid API key»", last: T - 50 * MIN, account: "work@example.com" }));
  add(row("deploy@server", "waiting", "infra", { title: "Пересборка и выкладка статики", mode: "ask", last: T - 3 * MIN,
    ask: ask({ kind: "permission", title: "Команда", text: "rm -rf dist && npm run build", input: { command: "rm -rf dist && npm run build", description: "Чистая пересборка" }, rule: "Команда: rm -rf dist *", blocked: "~/projects/site/dist", notes: "Команда удаляет папку вне списка разрешённых правил проекта", options: buttons("permission") }, 3) }));
  add(row("api@server", "waiting", "infra", { title: "Предел запросов на входе", mode: "plan", last: T - 22 * MIN,
    ask: ask({ kind: "plan", title: "План", text: "## Предел запросов на входе\n\n1. Счётчик на адрес в памяти процесса, окно 10 секунд.\n2. Отказ `429` со словом `too_many` и временем сброса.\n3. Тесты: 3 сценария — ровно на пределе, сверх предела, после сброса.\n\nФайлы: `src/entrance.ts`, `src/limit.ts`, `test/limit.test.ts`.", options: buttons("plan") }, 22) }));
  add(row("ingest@server", "busy", "infra", { title: "Разбор ночной выгрузки", doing: "Выполняет node scripts/ingest.mjs", last: T - 1 * MIN, context: 0.67 }));
  add(row("nightcheck@server", "idle", "infra", { title: "Ночная проверка флота", wait: T + 95 * MIN, last: T - 7 * HOUR, by: "~yuri@example.com" }));
  add(row("migrate@server", "stopped", "infra", { title: "Перенос журналов в архив", halt: { why: "stop", by: "lead@laptop" }, archiveError: "архив не ответил: store_failed", last: T - 2 * DAY }));
  add(row("landing@anya-pc", "busy", "site", { title: "Новый первый экран", doing: "Собирает снимки на 390 и 1440", by: ANYA, last: T - 2 * MIN, account: "anya@example.com" }));
  add(row("design@anya-pc", "idle", "site", { title: "Палитра и сетка", by: ANYA, unread: [ME, ANYA], result: "Тёмный вариант готов: фон #0F1413, контраст 11,4 : 1. Оба варианта лежат рядом, выберите один.", last: T - 41 * MIN, account: "anya@example.com" }));
  add(row("forms@anya-pc", "waiting", "site", { title: "Форма заявки", by: ANYA, last: T - 9 * MIN, account: "anya@example.com",
    ask: ask({ kind: "form", title: "Доступ к почтовому серверу", text: "Нужны данные почтового сервера для отправки заявок.", schema: { type: "object", required: ["host", "user"], properties: { host: { type: "string", title: "Сервер" }, port: { type: "number", title: "Порт", default: 587 }, user: { type: "string", title: "Пользователь" } } } }, 9) }));
  add(row("crawler@base2", "busy", "research", { title: "Сбор цен конкурентов", doing: "Обходит каталог цен", last: T - 3 * HOUR }));
  add(row("backup@base2", "idle", "infra", { title: "Проверка резервных копий", last: T - 9 * HOUR }));
  // три сессии одного неймспейса
  add(row("coders@server", "busy", "infra", { title: "Кодер служб", doing: "Правит src/entrance.ts", last: T - 1 * MIN }));
  add(row("coders-2@server", "busy", "infra", { title: "Кодер служб", doing: "Гоняет проверки архива", last: T - 2 * MIN }));
  add(row("coders-3@server", "busy", "infra", { title: "Кодер служб", doing: "Пишет скрипт обновления", last: T - 1 * MIN }));
  // большой проект с неймспейсами в позывных: ферма и разработка Switchboard — имена по образцу живого флота
  if (o.farm) {
  const big = (c: string, st: "b" | "i" | "w", project: string, title: string, r: Parameters<typeof row>[3] = {}) => add(row(`${c}@server`, st === "b" ? "busy" : st === "w" ? "waiting" : "idle", project, { title, cwd: project === "farm" ? "~/projects/poe2" : "~/switchboard", last: T - (st === "b" ? 1 : 30 + ((c.length * 37) % 400)) * MIN, ...(st === "b" ? { doing: ["гоняет прогон на акте 1", "читает журнал боя", "сводит правку в общую ветку", "ждёт конца прогона"][c.length % 4]! } : {}), ...(st === "w" ? { ask: ask({ kind: "question", title: "Выбор", text: "Какой вариант берём?", options: [{ label: "Первый" }, { label: "Второй" }] }, 4) } : {}), ...r }));
  ([["own-boss", "i", "Хозяин: бой с боссом"], ["own-crowd", "b", "Хозяин: бой с толпой"], ["own-power", "i", "Хозяин: сила героя"], ["own-measure", "i", "Хозяин: мера и журнал"], ["own-marks", "i", "Хозяин: разметка ударов"], ["own-route", "b", "Хозяин: маршрут акта"], ["own-move", "i", "Хозяин: движение"], ["own-perf", "i", "Хозяин: производительность"],
    ["judge-boss", "i", "Судья встреч: бой с боссом"], ["judge-boss-neon", "i", "Судья встреч: бой с боссом"], ["judge-build-opus", "i", "Судья билда"], ["judge-build-neon", "i", "Судья билда"], ["judge-crowd", "i", "Судья встреч: толпа"], ["judge-marker", "i", "Судья-разметчик опасностей"], ["judge-path-neon", "i", "Судья пути героя"], ["judge-path-opus", "b", "Судья пути героя"], ["judge-route", "i", "Судья встреч: маршрут"], ["judge-town-neon", "i", "Судья встреч: город и лут"], ["judge-town-opus", "b", "Судья встреч: город и лут"],
    ["job", "b", "Дело: привязка силы"], ["job-2", "b", "Дело: исполнитель команд"], ["job-3", "b", "Дело: тесты базы"], ["job-4", "b", "Дело: память окна"], ["job-5", "i", "Дело: свободна"], ["job-6", "i", "Дело: свободна"], ["job-7", "i", "Дело: свободна"], ["job-8", "i", "Дело: свободна"], ["job-perf", "b", "Дело: такт бота"], ["job-perf-2", "i", "Дело: возраст кадра"],
    ["delo", "i", "Левелинг"], ["delo-2", "i", "Окно дела: беда владельца"], ["delo-3", "i", "Окно дела: задание"], ["delo-gems", "w", "Окно дела: лишние камни"], ["delo-act1-full", "i", "Окно дела: акт 1 целиком"],
    ["duty", "i", "Дежурная: бот не идёт дальше"], ["duty-2", "i", "Дежурная: бот не идёт дальше"], ["duty-3", "i", "Дежурная: бот не идёт дальше"],
    ["tester", "i", "Испытатель: мера и журнал"], ["tester-2", "i", "Испытатель: мера и журнал"], ["tester-3", "i", "Независимый испытатель"],
    ["cdesign-astra", "i", "Старейшина дизайна"], ["cdesign-neon", "i", "Старейшина дизайна"], ["cdesign-opus", "i", "Старейшина дизайна"],
    ["chat-tokens", "i", "Разговор: расход подписки"], ["chat-chewbacca", "i", "Разговор с Чубакой"], ["op-1", "b", "Оператор окна показа"], ["op-2", "i", "Оператор стенда"],
    ["cto", "i", "Оркестратор хозяев"], ["cto-chat", "i", "СТО, разговор с владельцем"], ["arch", "i", "Архитектор кода"], ["critic", "i", "Критик вне команды"], ["fight-ctl", "b", "Контроллер боя"], ["done-check", "i", "Проверка «сдал»"],
  ] as const).forEach(([c, st, t]) => big(`poe2-${c}`, st, "farm", t, { model: /neon/.test(c) ? "gemini-4-neon-high" : /astra/.test(c) ? "gpt-6.2-astra" : /critic|perf/.test(c) ? "gpt-6.2-sol" : /cto|fight/.test(c) ? "claude-fable-5-2" : /duty/.test(c) ? "claude-sonnet-5-5" : /tester/.test(c) ? "claude-haiku-5-5" : /delo-2/.test(c) ? "gpt-6-luna" : /delo-3/.test(c) ? "muse-wonder-1.0" : /delo-act/.test(c) ? "orca/orcacyber-zero-1.5" : /op-2/.test(c) ? "google/gemini-4-carbon" : "claude-opus-5-5" }));
  ([["code", "i", "code · кодер: задачи по тикетам"], ["code-2", "b", "code · кодер: задачи по тикетам"], ["code-dev", "b", "code · разработчик: прод и дев-флот"], ["code-triage", "i", "code · разбор: находки линий"], ["code-design-list", "i", "code · дизайнер: список сессий"], ["code-design-plan", "i", "code · дизайнер: план аккаунтов"], ["code-design-bills", "w", "code · дизайнер: счета из почты"],
    ["vizmem", "i", "vizmem · разговор с владельцем"], ["vizmem-lead", "i", "vizmem · ведущий: очередь и вопросы"], ["vizmem-analyst", "b", "vizmem · аналитик: замеры вызовов"], ["vizmem-check", "i", "vizmem · проверяющий: рисунок секции"], ["retro", "i", "Ретро недели"],
  ] as const).forEach(([c, st, t]) => big(c, st, "sb", t));
  // ветки фермы: верхняя — сессия или папка (сессия, которую не запускали)
  const under = (names: RegExp, over: string, title?: string) => {
    const top = sessions[`${over}@server`] ?? add(row(`${over}@server`, "stopped", "farm", { title, cwd: "~/projects/poe2", last: undefined, fresh: true }));
    for (const s of Object.values(sessions)) if (s !== top && !s.spec.under && names.test(s.callsign)) s.spec.under = top.serial;
  };
  under(/^poe2-judge-boss-neon/, "poe2-judge-boss"); under(/^poe2-judge-(town|path|build)-/, "poe2-judge-pairs", "Судьи парами"); under(/^poe2-judge-/, "poe2-judges", "Судьи");
  under(/^poe2-job-perf-/, "poe2-job-perf"); under(/^poe2-job/, "poe2-fight-ctl"); under(/^poe2-own-|^poe2-fight/, "poe2-cto"); under(/^poe2-duty-/, "poe2-duty"); under(/^poe2-tester-/, "poe2-tester");
  under(/^poe2-delo/, "poe2-delo-all", "Окна дела"); under(/^poe2-cdesign/, "poe2-elders", "Старейшины дизайна"); under(/^poe2-(judges|cto|delo-all|elders|chat-chewbacca)@/, "poe2-cto-chat");
  under(/^code-(2|dev|triage|design)/, "code"); under(/^vizmem-/, "vizmem-lead"); under(/^vizmem@/, "vizmem-lead");
  }

  if (o.persist) for (const { name, term, ...r } of persistSeats(T)) {
    const s = add(row(`${name}@server`, r.state!, "site", r));
    s.spec = { ...s.spec, persist: term };
  }
  if (o.stock) {
    const seats = stockSeats(T, ME);
    for (const { name, under: _under, ...r } of seats) add(row(`${name}@server`, r.state!, STOCK_PROJECT, { ...r, cwd: "~/stock", model: /judge/.test(name) ? "claude-sonnet-5-5" : /job|delo/.test(name) ? "claude-opus-5-5" : M }));
    for (const { name, under } of seats) if (under) sessions[`${name}@server`]!.spec.under = sessions[under]!.serial;
  }

  /* ===== Разговоры ===== */
  /** Разговор сессии записями: место записи — её номер по порядку, как у ядра Host. Откат и очистка записей не убирают — их скрывает отметка. */
  const talks = new Map<string, TalkRecord[]>();
  const talk = (c: string) => talks.get(c) ?? (talks.set(c, []), talks.get(c)!);
  /** Разговор флота, который ведёт сессия: свой с первой записи; перенесённая продолжает разговор прежней машины. */
  const moved = new Map<string, string>();
  const talkOf = (c: string) => moved.get(c) ?? `talk-${c}`;
  /** беды сессий — строки журнала машины; after — место записи, за которой беда встала */
  const troubles = new Map<string, TroubleAt[]>();
  /** идущие работы сессий — субагенты и фоновые команды: новому зрителю их отдаёт подписка */
  const running = new Map<string, Map<string, Task>>();
  /** напечатанное, чего в записях ещё нет: подписка отдаёт его, как машина */
  const typed = new Map<string, Array<Extract<FeedEvent, { t: "delta" }>>>();
  const watchers = new Set<{ machine: string; on: (f: Frame) => void }>();
  const watched = new Set<string>();
  /** Событие сессии: запись встаёт в разговор на следующее место, беда — в журнал, работа — в идущие; зрителям — кадр ленты с местом последней записи. */
  const emit = (c: string, given: readonly Ev[]): FeedEvent[] => {
    const events = seated(given, c, talk(c).length, talkOf(c));
    for (const e of events) {
      const print = typed.get(c) ?? [];
      if (isRecord(e)) (talk(c).push(e), (e.kind === "out" || e.kind === "end") && typed.set(c, print.filter((x) => x.under !== e.under)));
      else if (e.t === "delta") typed.set(c, [...print, e]);
      else if (e.t === "trouble") (troubles.get(c) ?? (troubles.set(c, []), troubles.get(c)!)).push({ after: talk(c).length, level: e.level, msg: e.msg, at: e.at, ...(e.why ? { why: e.why } : {}) });
      else if (e.t === "task") {
        const set = running.get(c) ?? (running.set(c, new Map()), running.get(c)!);
        if (e.end) set.delete(e.id);
        else set.set(e.id, { ...set.get(e.id), ...e });
      }
    }
    if (watched.has(c)) for (const w of watchers) if (w.machine === machineOf(c)) w.on({ type: "session.events", callsign: c, seq: talk(c).length, events });
    return events;
  };
  // ход, который открыл сессии: карточки открытых сессий и позывные-ссылки в ответе
  if (o.farm) emit("poe2-cto-chat@server", [say("Разберись, почему герой застревает у босса, и собери судей билда.", T - 50 * MIN),
    reply([text("Открываю судью билда и разговор с человеком проекта."), use("so1", "mcp__fleet__session_open", "other", { to: "@server", spec: { name: "poe2-judge-build-opus" }, prompt: "Суди исполнение записи билда." }), use("so2", "mcp__fleet__session_open", "other", { to: "@server", spec: { name: "poe2-chat-chewbacca" }, prompt: "Веди разговор." }), use("so3", "mcp__fleet__session_open", "other", { to: "@server", spec: { name: "poe2-probe" }, prompt: "Разовая проба." })], T - 49 * MIN),
    got("so1", JSON.stringify({ callsign: "poe2-judge-build-opus@server" }), T - 49 * MIN), got("so2", JSON.stringify({ callsign: "poe2-chat-chewbacca@server" }), T - 49 * MIN), got("so3", JSON.stringify({ callsign: "poe2-probe@server" }), T - 49 * MIN),
    reply([text("Застревание у босса ведёт poe2-own-boss@server, прогон сейчас гоняет `poe2-judge-path-opus@server`.\n\nВыбор по лишним камням ждёт вас у poe2-delo-gems@server. Разовой пробы poe2-probe@server уже нет.")], T - 40 * MIN), done(T - 40 * MIN, 540_000)]);
  emit("site@laptop", [...siteTurn(T - 3 * HOUR, "Шапка ломается на телефоне: меню вылезает за край. Почини и приложи снимки."), say("Теперь то же для подвала: ссылки должны складываться в столбик.", T - 2 * MIN)]);
  emit("site-tests@laptop", [...shortTurn(T - 40 * MIN, "Подними тестовый стенд из свежей сборки.", "Стенд поднят на сборке 412. Адрес — `https://stand.example.com`."), say("Выложи на него сайт.", T - 7 * MIN), reply([text("Перед выкладкой уточню ветку.")], T - 6 * MIN)]);
  emit("docs@laptop", [...showTurn(T - 3 * HOUR, "docs@laptop", "Покажи, как страница получает файл с машины, и время ответа за сутки."), ...shortTurn(T - 2 * HOUR, "Что у нас написано про откат сборки?", "В разделе «Выпуски» одна строка: откат делается той же командой с прежним номером. Примера нет."), ...siteTurn(T - 50 * MIN, "Допиши раздел про выкладку: шаги, откат, пример команды.").slice(0, 1),
    reply([text("Дописал раздел «Выкладка»: три шага, откат и пример.\n\n```bash\nnpm run deploy -- prod 412   # выложить\nnpm run deploy -- prod 411   # откатить\n```\n\nПроверил ссылки в разделе — 14 из 14 открываются.")], T - 15 * MIN), done(T - 14 * MIN, 96_000)]);
  emit("lead@laptop", [...researchTurn(T - 30 * MIN, "Надо уйти со старого клиента оплаты. Разберись, где он используется, и предложи замену."), say("Делай обёртку. Поиск оставшихся вызовов отдай помощнику.", T - 4 * MIN), reply([text("Отдал поиск помощнику `wing@laptop`, сам пишу обёртку.")], T - 3 * MIN)]);
  // родитель дал дочерней сессии задачу; до этого она сдала итог прошлого хода
  // у родителя в ленте — все виды входящего от флота: итог, сообщение соседа, весть, вернувшееся поручение, побудка
  emit("lead@laptop", [
    peer("wing@laptop", "Обёртка payments/client.ts готова: старый клиент вызывается из **трёх** мест — checkout.ts, renew.ts, refund.ts. Тесты обёртки 12 из 12.", T - 6 * MIN, "result"),
    peer("docs@laptop", "Раздел «Оплата» в документации ссылается на старый клиент — поправлю ссылки, когда обёртка встанет в main.", T - 5.5 * MIN, "message"),
    peer("wing@laptop", "Ждёт ответа человека: разрешение — Bash: git push origin payments-wrap.", T - 5.2 * MIN, "news"),
    peer("coder-2@server", "arena-w66 «Снять запись боя с псом для разбора» — вернулось тебе: запись снята, 4 минуты.", T - 5.15 * MIN, "result", { ticket: "arena-w66" }),
    peer(".workshop", "— новый на доске «События»: site-w12 «Место на диске» · срочный", T - 5.1 * MIN, "wake"),
  ]);
  emit("wing@laptop", [peer("lead@laptop", "Найди все оставшиеся вызовы payments/legacy после правки обёртки и пришли список файлов.", T - 3 * MIN, "task")]);
  emit("survey@laptop", [say("Перенеси сайт на новую сборку. Перед началом спроси, что нужно решить.", T - 9 * MIN), reply([text("Собрал четыре решения, без которых перенос не начать.")], T - 5 * MIN)]);
  // идут сейчас: три субагента с шагами и фоновая команда — блок над полем ввода
  emit("audit@server", [
    say("Проверь права доступа в трёх службах и скажи, где они шире нужного.", T - 8 * MIN),
    reply([text("Раздаю проверку трём субагентам, сам слежу за журналом входа."), use("ag1", "Agent", "agent", { description: "Права службы оплаты", subagent_type: "Explore", effort: "high", prompt: "Пройди services/billing: какие роли что могут, где права шире нужного." }), use("ag2", "Agent", "agent", { description: "Права службы каталога", subagent_type: "Explore", effort: "low", prompt: "Пройди services/catalog: роли и их права." }), use("ag3", "Agent", "agent", { description: "Сводка по ролям", subagent_type: "general-purpose", prompt: "Собери таблицу ролей по трём службам из docs/roles." })], T - 7 * MIN),
    started("t-ag1", "Права службы оплаты", T - 6 * MIN, { call: "ag1", agent: true }), started("t-ag2", "Права службы каталога", T - 5 * MIN, { call: "ag2", agent: true }), started("t-ag3", "Сводка по ролям", T - 4 * MIN, { agent: true, bg: true }), started("t-ag3", "Сводка по ролям", T - 4 * MIN, { call: "ag3", agent: true, bg: true }),
    reply([use("ag1-a", "Grep", "search", { query: "role:", path: "services/billing" })], T - 6 * MIN, "ag1"), got("ag1-a", "services/billing/src/roles.ts:14\nservices/billing/src/refund.ts:8", T - 6 * MIN + 4000, "ag1"),
    reply([use("ag1-b", "Read", "read", { path: "services/billing/src/refund.ts" })], T - 5 * MIN, "ag1"), got("ag1-b", "export const canRefund = (r: Role) => r !== \"guest\";", T - 5 * MIN + 3000, "ag1"),
    reply([use("ag2-a", "Glob", "search", { query: "services/catalog/**/*.ts" })], T - 4 * MIN, "ag2"), got("ag2-a", "services/catalog/src/index.ts\nservices/catalog/src/acl.ts", T - 4 * MIN + 2000, "ag2"),
    { t: "task", id: "t-ag1", last: "Read", steps: 12 }, { t: "task", id: "t-ag2", last: "Glob", steps: 7 }, { t: "task", id: "t-ag3", text: "сводит роли службы оплаты", steps: 3 },
    started("bg-audit", "tail -f /var/log/auth.log", T - 7 * MIN, { bg: true }),
  ]);
  // беды сессии — строками журнала машины в ленте: провайдер отклонил проверку цели, сервер инструментов не поднялся, квота кончилась
  const REJECTED = "вызов модели отклонён (400): xai rejected the request: 'required' is required to be supplied and to be an array including every key in properties. Missing 'impossible'.";
  emit("cipher@server", [
    trouble("error", "sdk.init", "серверы инструментов не поднялись: fleet", T - 14 * MIN),
    say("Сверь отчёт с базой и поправь расхождения. Работай, пока не останется остатков.", T - 13 * MIN),
    // модели Meta из флота ушли, а прошлые разговоры с ними читаются и называют модель
    reply([text("Сверил: 260 адресов, расхождение одно — поправил.")], T - 9 * MIN, undefined, "muse-spark-1.3"),
    trouble("warn", "call", REJECTED, T - 9 * MIN), trouble("warn", "call", REJECTED, T - 9 * MIN),
    trouble("warn", "sdk.notification", "Stop hook error occurred · ctrl+o to see", T - 9 * MIN),
    done(T - 9 * MIN, 240_000),
    say("Запиши второй файл со всем, что знаешь.", T - 3 * MIN),
    trouble("warn", "call", "вызов модели отклонён (429): Subscription quota exhausted. Your usage window resets at 12:52.", T - 3 * MIN),
    trouble("error", "sdk.result", "ход остановлен: API Error: Request rejected (429) · Subscription quota exhausted. Your usage window resets at 12:52.", T - 3 * MIN),
    { kind: "end", stop: "error", why: "API Error: Request rejected (429)", ms: 626, at: T - 3 * MIN },
  ]);
  if (o.persist) emit("shop-deploy@server", persistTalk(T));
  emit("hotfix@laptop", [say("Форма входа падает при пустом пароле. Почини срочно.", T - 55 * MIN)]);
  emit("deploy@server", [...shortTurn(T - 25 * MIN, "Какая сборка статики сейчас на сервере?", "На сервере сборка от вчера, 18:40, коммит `a41f9c2`."), say("Пересобери с нуля и выложи.", T - 4 * MIN),
    // вызов, о котором спрашивают разрешение: номер вопроса — номер вызова
    reply([text("Начну с чистой пересборки."), use(sessions["deploy@server"]!.ask!.id, "Bash", "command", { command: "rm -rf dist && npm run build", description: "Чистая пересборка" })], T - 3 * MIN)]);
  emit("api@server", [say("Добавь предел запросов на входе. Сначала план.", T - 26 * MIN), reply([text("Составил план, жду решения.")], T - 22 * MIN)]);
  // фоновая задача сессии: видна в доке над вводом, у неё есть вывод и «Стоп»
  emit("ingest@server", [say("Разбери ночную выгрузку и скажи, сколько строк не прошло проверку.", T - 12 * MIN), started("bg1", "npm run dev", T - 9 * MIN, { bg: true })]);
  emit("nightcheck@server", goneTurn(T - 7 * HOUR, "nightcheck@server", "Проверь флот: все ли машины на последней сборке.", "Три машины из четырёх на сборке 412. `base2` — на 410 и без связи с 02:10.\n\n"));
  emit("migrate@server", shortTurn(T - 2 * DAY, "Перенеси журналы старше 30 дней в архив.", "Перенесено 1 284 файла, 3,1 ГБ. Сессию можно останавливать."));
  emit("landing@anya-pc", [say("Собери первый экран по макету из design@anya-pc.", T - 20 * MIN)]);
  emit("design@anya-pc", [...shortTurn(T - 90 * MIN, "Предложи палитру и сетку для сайта.", "Палитра из пяти цветов и сетка на 12 колонок — в `design/tokens.json`. Контраст текста 7,2 : 1."), ...shortTurn(T - 42 * MIN, "Сделай вариант темнее.", "Тёмный вариант готов: фон `#0F1413`, контраст 11,4 : 1. Оба варианта лежат рядом, выберите один.")]);
  emit("forms@anya-pc", [say("Форма заявки должна слать письмо менеджеру.", T - 10 * MIN), reply([text("Для отправки нужны данные почтового сервера.")], T - 9 * MIN)]);
  emit("crawler@base2", [say("Собери цены конкурентов по списку из prices/sources.txt.", T - 5 * HOUR)]);
  emit("backup@base2", shortTurn(T - 9 * HOUR, "Проверь, что ночные копии читаются.", "Копии за 7 ночей читаются, размеры от 1,9 до 2,2 ГБ."));
  // сессии на машине уже нет: её разговор остался в истории флота, точки — в архиве
  emit("billing@laptop", [
    ...shortTurn(T - 5 * HOUR, "Замени клиента оплаты: старый снимают с поддержки.", "Обёртка `payments/client.ts` стоит, три вызова переведены. Тесты оплаты 12 из 12."),
    say("Проверь счёт для ООО «Ромашка»: он лежит на internal.example.com/billing", T - 3 * HOUR - 8 * MIN),
    reply([text("Открываю счёт на internal.example.com/billing."), use("bill-1", "Bash", "command", { command: "curl -s https://internal.example.com/billing/412" })], T - 3 * HOUR - 7 * MIN),
    got("bill-1", "Счёт 412 от 4 ноября, сумма 18 400 ₽, плательщик ООО «Ромашка»", T - 3 * HOUR - 7 * MIN + 2000),
    reply([text("Счёт 412 от 4 ноября на 18 400 ₽ проведён новым клиентом оплаты.")], T - 3 * HOUR - 6 * MIN),
    done(T - 3 * HOUR - 6 * MIN + 1000, 62_000),
  ]);

  const live = new Map<string, Turn>();
  /** сообщения, которые ждут конца идущего хода */
  const queue = new Map<string, Array<{ uuid: string; text: string; rec: Rec }>>();
  /** сессии, которые уберутся после хода */
  const removeAfter = new Set<string>();
  /** серверы MCP, выключенные человеком */
  const mcpOff = new Set<string>();
  /** Ход по сценарию: у рабочих сессий «Документов» ответ зависит от слов человека — его шаги даёт мок документов; у остальных ход общий. */
  let turnOf: (c: string, text: string) => Array<() => Ev[]> | undefined = () => undefined;
  const startLive = (c: string, about: string, then?: () => void, text = about) => live.set(c, { steps: turnOf(c, text) ?? liveSteps(now, about), then });
  startLive("site@laptop", "подвал сайта");
  startLive("ingest@server", "ночная выгрузка");
  startLive("landing@anya-pc", "первый экран");
  startLive("wing@laptop", "поиск вызовов");

  /* ===== Остальные записи ===== */
  // числа как у Claude: неделя целиком и окно Fable; у недели — запас для Fable (у аккаунта с флагом «беречь Fable»).
  // fable и other — сколько недели потратили Fable и остальные модели.
  const CAP = 0.5;
  const lim = (fable: number, other: number, days = 3.2): Account["limits"] => {
    const week = Math.min(1, fable + other);
    return [{ name: "seven_day", used: week, resets: T + days * DAY, at: T - 2 * MIN }, { name: "seven_day_overage_included", used: Math.min(1, fable / CAP), resets: T + days * DAY, at: T - 2 * MIN }];
  };
  const MORE = ["lab", "core", "dev", "qa", "docs", "sales", "ml", "data", "edge", "bot", "pay", "crm", "ext", "sup", "awesomeprojectmain", "awesomeprojectnight"];
  const acct = (name: string, fable: number, other: number, days: number, more: Partial<Account> = {}): Account => ({ name, kind: CLAUDE, ok: true, limits: lim(fable, other, days), ...more });
  /** Аккаунты глазами машин: числа — из ответов провайдера каждой машине; один аккаунт у двух машин — одни и те же числа. */
  const accounts: Record<string, Account[]> = {
    laptop: [acct("yuri@example.com", 0.37, 0.1, 3.2), acct("work@example.com", 0.495, 0.43, 5.4), acct("team@example.com", 0.36, 0.64, 1.9, { ok: false, why: "Claude не принял токен" })],
    server: [acct("yuri@example.com", 0.37, 0.1, 3.2), acct("ops@example.com", 0.23, 0.49, 0.9), acct("night@example.com", 0.04, 0.11, 5), acct("team@example.com", 0.36, 0.64, 1.9, { ok: false, why: "Claude не принял токен" })],
    "anya-pc": [acct("anya@example.com", 0.2, 0.49, 0.3)],
    // ещё четырнадцать аккаунтов флота: числа разные, чтобы доска была как на живом флоте в двадцать аккаунтов
    hub: MORE.map((n, k) => acct(`${n}@example.com`, ((k * 37) % 45) / 100, ((k * 53) % 50) / 100, 0.4 + ((k * 29) % 62) / 10)),
    base2: [],
  };
  /** Аккаунты Antigravity: у канала (gemini — модели Gemini, 3p — Claude и GPT) свои неделя и пять часов, имена окон — из таблицы договора.
   *  На канал: доля недели, дней до её сброса, доля пяти часов, минут до их сброса. Один аккаунт — с отозванным входом. */
  const gLim = (per: Record<(typeof GEMINI_CHANNELS)[number], [week: number, days: number, five: number, min: number]>): Account["limits"] => GEMINI_CHANNELS.flatMap((ch) => {
    const [week, days, five, min] = per[ch];
    return [{ name: WINDOWS[ch].long, used: week, resets: T + days * DAY, at: T - 3 * MIN }, { name: WINDOWS[ch].five, used: five, resets: T + min * MIN, at: T - 3 * MIN }];
  });
  const gAccounts: Account[] = [
    { name: "yuri.g@example.com", kind: GEMINI, ok: true, limits: gLim({ gemini: [0.41, 4.6, 0.72, 95], "3p": [0.08, 6.2, 0.05, 280] }) },
    { name: "lab.g@example.com", kind: GEMINI, ok: true, limits: gLim({ gemini: [0.07, 2.1, 0.12, 210], "3p": [0.63, 2.1, 1, 48] }) },
    { name: "ops.g@example.com", kind: GEMINI, ok: false, why: "Google отозвал вход: invalid_grant", limits: [] },
    // длинные имена, как почты живого флота: два аккаунта Claude с общим началом и этот — на «Плане» имя уступает место сроку
    { name: "researchlaboratory.g@example.com", kind: GEMINI, ok: true, limits: gLim({ gemini: [0.22, 3.4, 0.3, 140], "3p": [0.15, 5.3, 0.1, 200] }) },
  ];
  /** Аккаунты ChatGPT: один канал — модели GPT; неделя и пять часов, как их называют заголовки ответа подписки. Имя ресурса — «вид/почта»:
   *  почта yuri — та же, что у аккаунта Claude. */
  const cLim = (week: number, days: number, five: number, min: number): Account["limits"] => [{ name: WINDOWS.codex.long, used: week, resets: T + days * DAY, at: T - 4 * MIN }, { name: WINDOWS.codex.five, used: five, resets: T + min * MIN, at: T - 4 * MIN }];
  const cAccounts: Account[] = [
    { name: resourceName(CHATGPT, "yuri@example.com"), kind: CHATGPT, ok: true, limits: cLim(0.58, 2.6, 0.34, 170) },
    { name: resourceName(CHATGPT, "team@example.com"), kind: CHATGPT, ok: true, limits: cLim(0.12, 5.1, 1, 64) },
  ];
  /** Аккаунты Kimi: месяц подписки и пять часов; у второго пять часов выбраны. */
  const kAccounts: Account[] = ([["main", 0.146, 10.5, 0.07, 184], ["reserve", 0.62, 21, 1, 64]] as const).map(([name, month, days, five, min]) => ({
    name: resourceName(KIMI, name), kind: KIMI, ok: true, limits: [{ name: WINDOWS.kimi.long, used: month, resets: T + days * DAY, at: T - 4 * MIN }, { name: WINDOWS.kimi.five, used: five, resets: T + min * MIN, at: T - 4 * MIN }],
  }));
  for (const m of ["laptop", "server"]) accounts[m]!.push(...kAccounts.map((a) => ({ ...a })), ...gAccounts.map((a) => ({ ...a })), ...cAccounts.map((a) => ({ ...a })));
  /** Каталоги провайдеров: служба ключей спрашивает провайдера на каждый запрос списка и копии не держит. */
  const W = (id: string, window: number) => ({ id, window });
  const GPT = ["low", "medium", "high", "xhigh", "max", "ultra"];
  const catalogs: Record<string, { models: Model[] }> = {
    orca: { models: [
      W("glm-5.3", 200_000), W("glm-5.3-flash", 128_000), W("glm-abliterated", 128_000), W("deepseek-v4", 164_000), W("deepseek-r2", 164_000), W("deepseek-coder-v4", 128_000),
      W("qwen-3.5-coder", 256_000), W("qwen-3.5-max", 256_000), W("qwen-3.5-turbo", 128_000), W("kimi-k3", 256_000), W("kimi-k3-thinking", 256_000), W("minimax-m3", 200_000),
      W("gpt-5.5", 400_000), W("gpt-5.5-mini", 400_000), W("gpt-5.5-codex", 400_000), W("o5", 200_000), W("gemini-3.5-pro", 1_000_000), W("gemini-3.5-flash", 1_000_000),
      W("grok-5", 256_000), W("grok-5-fast", 256_000), W("llama-5-405b", 128_000), W("llama-5-70b", 128_000), W("mistral-large-4", 128_000), W("codestral-3", 256_000),
    ] },
    xai: { models: [W("grok-4.5", 256_000), W("grok-4.5-mini", 128_000)] },
    // каталог Antigravity — модели агента agy; уровень у agy — сама модель: строки одной линии — её уровни
    [GEMINI]: { models: ([
      ["gemini-4-neon-low", "Gemini 4 Neon", "low"], ["gemini-4-neon-medium", "Gemini 4 Neon", "medium"], ["gemini-4-neon-high", "Gemini 4 Neon", "high"], ["gemini-4-neon-xhigh", "Gemini 4 Neon", "xhigh"],
      ["gemini-4-hydrogen-low", "Gemini 4 Hydrogen", "low"], ["gemini-4-hydrogen-medium", "Gemini 4 Hydrogen", "medium"], ["gemini-4-hydrogen-high", "Gemini 4 Hydrogen", "high"],
      ["claude-sonnet-5-5-low", "Claude Sonnet 5.5", "low"], ["claude-sonnet-5-5-medium", "Claude Sonnet 5.5", "medium"], ["claude-sonnet-5-5-high", "Claude Sonnet 5.5", "high"],
    ] as const).map(([id, line, level]) => ({ id, name: `${line} (${level === "xhigh" ? "XHigh" : level[0]!.toUpperCase() + level.slice(1)})`, window: /claude/.test(id) ? 1_000_000 : 1_048_576, line: { name: line, level, ...(level === "high" ? { main: true } : {}) } })) },
    // каталог Kimi: уровни — think_efforts модели (живой каталог 24 дек.)
    [KIMI]: { models: ([["k3.1-pro", "K3.1 Pro", 262_144], ["k3.2-flash", "K3.2 Flash", 1_048_576], ["kimi-for-coding", "K2.8 Preview", 1_048_576]] as const).map(([id, name, window]) => ({ id, name, window, efforts: ["low", "high", "max"], effortDefault: "high" })) },
    // каталог Codex: уровни — supported_reasoning_levels модели
    [CHATGPT]: { models: [{ ...W("gpt-6.3-astra", 272_000), efforts: [...GPT, "persistent"], effortDefault: "low" }, { ...W("gpt-6.2-astra", 272_000), efforts: GPT, effortDefault: "low" }, { ...W("gpt-6.2-sol", 500_000), efforts: GPT, effortDefault: "low" }, { ...W("gpt-6-luna", 272_000), efforts: GPT.slice(0, 5), effortDefault: "medium" }, { ...W("gpt-5.5", 272_000), efforts: GPT.slice(0, 4), effortDefault: "medium" }] },
    // каталог Claude: уровни — capabilities.effort модели (живой каталог 21 дек.)
    [CLAUDE]: { models: ([
      ["claude-fable-5-2", "Fable 5.2", 5, 1_000_000], ["claude-fable-5-1", "Fable 5.1", 5, 1_000_000], ["claude-fable-5", "Fable 5", 5, 1_000_000],
      ["claude-opus-5-5", "Opus 5.5", 5, 1_000_000], ["claude-opus-5", "Opus 5", 5, 1_000_000], ["claude-opus-4-8", "Opus 4.8", 5, 1_000_000], ["claude-opus-4-7", "Opus 4.7", 5, 1_000_000], ["claude-opus-4-6", "Opus 4.6", 4, 1_000_000], ["claude-opus-4-5-20251101", "Opus 4.5", 3, 200_000],
      ["claude-sonnet-5-5", "Sonnet 5.5", 5, 1_000_000], ["claude-sonnet-5", "Sonnet 5", 5, 1_000_000], ["claude-sonnet-4-6", "Sonnet 4.6", 4, 1_000_000], ["claude-sonnet-4-5-20250929", "Sonnet 4.5", 0, 200_000],
      ["claude-haiku-5-5", "Haiku 5.5", 5, 1_000_000], ["claude-haiku-4-5-20251001", "Haiku 4.5", 0, 200_000],
    ] as const).map(([id, name, n, window]) => ({ id, name, window, ...(n ? { efforts: (n === 4 ? ["low", "medium", "high", "max"] : ["low", "medium", "high", "xhigh", "max"].slice(0, n)) } : {}) })) },
  };
  // час кэша разговора: until — до какого времени кэш тёплый; compact — час, когда машина сожмёт разговор сама (правило считает она, страница его не знает)
  const warm = (c: string, min: number, compact?: number, account?: string) => sessions[c] && Object.assign(sessions[c]!, { cache: { ...sessions[c]!.cache, until: T + min * MIN, ...(compact ? { compact: T + compact * MIN } : {}) }, ...(account ? { account } : {}) });
  warm("site@laptop", 58);
  warm("lead@laptop", 44, 38, "work@example.com");
  warm("wing@laptop", 59, undefined, "work@example.com");
  warm("site-tests@laptop", 54);
  warm("ingest@server", 57, 51);
  warm("landing@anya-pc", 58);
  warm("forms@anya-pc", 51);
  warm("design@anya-pc", 43, 37);
  // выбрана Fable, а последний ответ пришёл от Opus: расхождение называет машина в строке сессии
  if (sessions["docs@laptop"]) Object.assign(sessions["docs@laptop"]!, { answers: "claude-opus-5-5", cache: { ...sessions["docs@laptop"]!.cache, until: T + 46 * MIN } });
  // сессии на провайдере: аккаунта Claude у них нет
  for (const [c, model] of [["audit@server", "glm-5.3"], ["crawler@base2", "deepseek-v4"]] as const) if (sessions[c]) { sessions[c]!.spec = { ...sessions[c]!.spec, key: "orca", model }; delete sessions[c]!.account; }
  // сессии на Antigravity: аккаунт выбирает машина, как у Claude; канал — по модели: две на моделях Gemini, одна на модели Claude
  for (const [c, model, account] of [["shots-diff@laptop", "gemini-4-neon-high", "yuri.g@example.com"], ["ingest-check@server", "gemini-4-hydrogen-medium", "yuri.g@example.com"], ["header-css@laptop", "claude-sonnet-5-5-high", "lab.g@example.com"]] as const) if (sessions[c]) Object.assign(sessions[c]!, { spec: { ...sessions[c]!.spec, key: GEMINI, model, effort: undefined }, account });
  // сессия на ChatGPT: канал у вида один
  // провайдер — по модели сессии: модели Codex и линии Antigravity идут своим провайдером
  for (const x of Object.values(sessions)) if ((x.spec.key ?? CLAUDE) === CLAUDE && x.spec.model) {
    if (catalogs[CHATGPT]!.models.some((m) => m.id === x.spec.model)) x.spec = { ...x.spec, key: CHATGPT };
    else if (catalogs[GEMINI]!.models.some((m) => m.id === x.spec.model)) x.spec = { ...x.spec, key: GEMINI, effort: undefined };
  }
  if (sessions["coders-3@server"]) Object.assign(sessions["coders-3@server"]!, { spec: { ...sessions["coders-3@server"]!.spec, key: CHATGPT, model: "gpt-6.2-astra" }, account: cAccounts[0]!.name,
    // чего Codex не умеет — причинами из записи его движка: кнопки таких действий не активны
    unable: { commands: "у Codex списка команд нет: его команды — запросы протокола", tasks: "увести идущую команду в фон у Codex нечем: в фон её уводит сама модель — сроком ожидания вызова", mcpToggle: "серверы инструментов Codex получает при открытии треда: включить, переподключить и войти на сервер у живого треда нечем" } });
  // каталоги собраны: занятое в контексте — доля окна модели каждой сессии
  windowOf = (spec) => catalogs[spec.key ?? CLAUDE]?.models.find((m) => m.id === (spec.model ?? ""))?.window ?? WINDOW;
  for (const s of Object.values(sessions)) s.cache = { ...s.cache!, size: Math.round((shares.get(s.callsign) ?? 0.31) * windowOf(s.spec)) };
  for (const s of Object.values(sessions)) if (s.callsign.endsWith("@server") && s.spec.key === CLAUDE && s.account === "yuri@example.com" && s.callsign !== "ingest@server") s.account = "ops@example.com";
  const archive: ArchSession[] = [
    ["site", "laptop", 6, 1], ["docs", "laptop", 4, 14], ["billing", "laptop", 9, 3 * 60],
    ["deploy", "server", 12, 25], ["nightcheck", "server", 31, 7 * 60], ["migrate", "server", 3, 2 * 24 * 60],
    ["landing", "anya-pc", 5, 20], ["design", "anya-pc", 7, 42], ["crawler", "base2", 14, 3 * 60],
    ["auth", "laptop", 8, 5 * 24 * 60], ["search", "server", 11, 6 * 24 * 60], ["invoices", "server", 5, 9 * 24 * 60],
  ].map(([name, machine, points, minAgo], i) => ({
    sid: `s${(1000 + i * 37).toString(16)}`, machine: machine as string, callsign: `${name}@${machine}`, model: i % 4 === 3 ? "claude-sonnet-5-5" : M,
    cwd: `~/projects/${name}`, project: ["site", "site", "research", "infra", "infra", "infra", "site", "site", "research", "site", "infra", "infra"][i], points: points as number,
    last: T - (minAgo as number) * MIN, bytes: 400_000 + i * 173_000,
    // провайдер из документа точки: у трёх старых сессий — точки прежней системы, провайдера и точной модели в них нет
    ...(i < 9 ? { key: CLAUDE } : {}),
    // номер сессии, клавшей последнюю точку: у сессии на машине — её номер, у ушедшей — свой
    serial: sessions[`${name}@${machine}`]?.serial ?? nextSerial(),
  }));
  /** Строка сессии архива в картине — по постоянному номеру, как у архива; «идёт» — она есть и не остановлена. */
  const rowOf = (a: ArchSession): SessionRow | undefined => Object.values(sessions).find((s) => s.serial === a.serial);
  const liveOf = (a: ArchSession): boolean => { const s = rowOf(a); return !!s && s.state !== "stopped" && s.state !== "failed"; };
  /** Место точек сессии архива в разговоре флота, по точке: разговор и место его записи. У точек прежней системы места нет. */
  const places = new Map<string, Array<{ talk: string; seq: number }>>();
  for (const a of archive) if (a.key) places.set(a.sid, Array.from({ length: a.points }, (_, i) => ({ talk: talkOf(a.callsign), seq: Math.round(((talks.get(a.callsign)?.length ?? 0) * (i + 1)) / a.points) })));
  const POINT_LABELS = ["Задача принята, план из трёх шагов", "Найдена причина: стили меню на узких экранах", "Правка внесена, тесты 5 из 6", "Тесты 6 из 6, снимки приложены", "Ревью: два замечания исправлены", "Раздел дописан, ссылки проверены", "Откат правки: ломала вход", "Вторая попытка: тесты зелёные", "Выложено на тестовый стенд", "Готово: итог отправлен"];
  /** Точка называется тем, чем закончился ход. */
  const archPoints = (s: ArchSession): ArchPoint[] => Array.from({ length: s.points }, (_, i) => ({ point: `p${i + 1}`, at: s.last - (s.points - 1 - i) * 47 * MIN, bytes: 60_000 + i * 41_000, label: POINT_LABELS[(i + (s.points > POINT_LABELS.length ? 0 : POINT_LABELS.length - s.points)) % POINT_LABELS.length], ...places.get(s.sid)?.[i] }));
  const builds = { stable: 412 as number | null, pins: { base2: 410 } as Record<string, number>, builds: [412, 411, 410, 409].map((b, i) => ({ build: b, at: T - (i * 26 + 3) * HOUR, commit: ["9d5fdbb", "fe5e628", "19ac492", "2fb7d26"][i], files: ["host.tgz", "keeper-windows.exe", "keeper-linux"], parts: ["host.tgz", "proxy.tgz", "keeper-darwin-arm64"].map((name) => ({ name, sha256: "c".repeat(64), size: 9_400_000, print: name[0] + b, build: b, ...(name.endsWith(".tgz") ? { needs: [] } : {}) })) })) };
  const passes: PassRow[] = [
    { kid: "k1a2b3", addr: "pult" + ME, person: ME, wait: false, at: T - 40 * DAY, seen: T - MIN },
    { kid: "k4c5d6", addr: "phone" + ME, person: ME, wait: false, at: T - 38 * DAY, seen: T - 3 * HOUR },
    { kid: "k7e8f9", addr: "cli" + ME, person: ME, wait: false, at: T - 12 * DAY, seen: T - 2 * DAY },
    { kid: "kaa11b", addr: "pult" + ANYA, person: ANYA, wait: false, at: T - 21 * DAY, seen: T - 20 * MIN },
    { kid: "kbb22c", addr: "phone" + OLEG, person: OLEG, wait: false, at: T - 9 * DAY, seen: T - 4 * DAY },
    { kid: "kcc33d", addr: "pult" + OLEG, person: OLEG, wait: true, at: T - 2 * HOUR },
    { kid: "km1lap", addr: "@laptop", person: ME, wait: false, at: T - 40 * DAY, seen: T - MIN },
    { kid: "km2srv", addr: "@server", person: ME, wait: false, at: T - 39 * DAY, seen: T - MIN },
    { kid: "km3any", addr: "@anya-pc", person: ANYA, wait: false, at: T - 21 * DAY, seen: T - MIN },
    { kid: "km4bs2", addr: "@base2", person: ME, wait: false, at: T - 30 * DAY, seen: T - 3 * HOUR },
  ];
  const devices: DeviceRow[] = [
    { id: "d1", kind: "webpush", label: "Телефон, Chrome", at: T - 38 * DAY, kid: "k4c5d6" },
    { id: "d2", kind: "telegram", label: "Telegram: Switchboard", at: T - 20 * DAY },
  ];
  const YEAR = 365 * DAY;
  const claudeKey = (name: string, daysAgo: number, mode: "auto" | "first" = "auto"): KeyRow => ({ name, protocol: CLAUDE, at: T - daysAgo * DAY, tail: "…" + name.slice(0, 2) + "AA", channels: { fable: { mode }, other: { mode } }, expires: T - daysAgo * DAY + YEAR, ...(name.startsWith("night@") ? {} : { proxy: PROXY }) });
  /** Статический прокси аккаунта, как его отдаёт список ключей: без имени и пароля. Аккаунт night — без прокси. */
  const PROXY = "geo.proxy.example:12321";
  /** Ключи флота: аккаунты Claude (годовые токены), аккаунты Antigravity (вход записал инструмент флота) и провайдеры. */
  const keys: KeyRow[] = [
    claudeKey("yuri@example.com", 40), claudeKey("work@example.com", 12), claudeKey("team@example.com", 351), claudeKey("ops@example.com", 90), claudeKey("night@example.com", 3), claudeKey("anya@example.com", 200), ...MORE.map((n, k) => claudeKey(`${n}@example.com`, 5 + k * 9)),
    ...gAccounts.map((a, i): KeyRow => ({ name: a.name, protocol: GEMINI, at: T - (4 + i * 3) * DAY, tail: "…" + a.name.slice(0, 2) + "Gx", channels: { gemini: { mode: i === 0 ? "first" : "auto" }, "3p": { mode: "auto" } }, proxy: PROXY })),
    ...cAccounts.map((a, i): KeyRow => ({ name: a.name, protocol: CHATGPT, at: T - (9 + i * 5) * DAY, tail: "…" + (i ? "tm" : "yu") + "Ox", channels: { codex: { mode: "auto" } }, proxy: PROXY })),
    ...kAccounts.map((a, i): KeyRow => ({ name: a.name, protocol: KIMI, at: T - (1 + i) * DAY, tail: "…" + a.name.slice(5, 7) + "Kx", channels: { kimi: { mode: "auto" } } })),
    { name: "orca", protocol: "anthropic", base: "https://api.orca.example", at: T - 6 * DAY, tail: "…9f3c" },
    { name: "xai", protocol: "openai", base: "https://api.xai.example/v1", at: T - 2 * DAY, tail: "…a07d" },
    // провайдер, чей каталог моделей не отвечает: чтение без своего блока на экране — строкой в полосе наверху
    ...(o.stock ? [] : [{ name: "xai-down", protocol: "openai" as const, at: T - DAY, tail: "…0b1e" }]),
  ];
  /** История флота (ClickHouse): что система сделала с аккаунтами сама. */
  const moves: FleetLine[] = ([
    ["account.moved", "laptop", 14 * MIN, "docs@laptop", "ops@example.com", "docs: work → ops · неделя work выбрана, вызов перешёл"],
    ["account.moved", "anya-pc", 47 * MIN, "forms@anya-pc", "anya@example.com", "forms → anya · кэш остыл, выбран заново"],
    ["account.closed", "laptop", 3 * HOUR + 10 * MIN, undefined, "work@example.com", "work: окно Fable закрыто до сброса"],
    ["account.token", "server", 2 * DAY, undefined, "team@example.com", "team: Claude не принял токен"],
  ] as const).map(([msg, machine, agoMs, callsign, account, why]) => ({ t: T - agoMs, machine, part: "host", level: msg === "account.token" ? "error" : msg === "account.moved" ? "info" : "warn", msg, ...(callsign ? { callsign } : {}), account, kind: msg.slice(msg.indexOf(".") + 1), why }));
  // режим канала сменил человек: строка службы ключей, значок — новый режим
  moves.push({ t: T - 26 * MIN, machine: "", part: "services", level: "info", msg: "account.use", account: "work@example.com", kind: "first", why: `work · обычные: первым · ${MY_ADDR}` });
  const prefs: Record<string, unknown> = { pins: ["site@laptop"], ...(o.farm ? { projects: ["farm", "sb"] } : {}), ...(o.stock ? { projects: [STOCK_PROJECT] } : {}), view: { work: "list" }, "models.pins": ["claude/claude-fable-5-2", "orca/glm-5.3", "orca/deepseek-v4"] };
  const ledger: LedgerEvent[] = [
    ["builds.deployed", "pult" + ME, undefined, "Сборка 412 назначена флоту", 3 * HOUR], ["host.updated", "@laptop", "laptop", "Host 411 → 412", 3 * HOUR - 2 * MIN], ["host.updated", "@server", "server", "Host 411 → 412", 3 * HOUR - 3 * MIN],
    ["machine.left", "@base2", "base2", "Машина ушла со связи", 3 * HOUR], ["session.failed", "@laptop", "laptop", "hotfix@laptop: процесс claude дважды вышел до готовности", 50 * MIN],
["pass.invited", "pult" + ME, undefined, "Приглашение для pult~oleg@example.com", 2 * HOUR],
    ["host.restarted", ".keeper@laptop", "laptop", "Host перезапущен после падения", 5 * HOUR],
    ["people.set", "pult" + ME, undefined, "Олег добавлен в проект «Инфра»", 9 * DAY], ["builds.deployed", "pult" + ME, undefined, "Сборка 411 назначена флоту", 29 * HOUR], ["pass.revoked", "pult" + ME, undefined, "Отозван пропуск tablet~yuri@example.com", 6 * DAY],
  ].map(([what, who, machine, textOf, agoMs], i) => ({ id: "e" + i, at: T - (agoMs as number), what: what as string, who: who as string, ...(machine ? { machine: machine as string } : {}), text: textOf as string, trace: "t" + (0x51a7 + i * 733).toString(36) })).sort((a, b) => b.at - a.at);

  const obs: ObsRow[] = [];
  const FAILS: Array<[string, string, string, string, Span[]]> = [
    ["message", "crawler@base2", "offline", "машина base2 не на связи", [{ part: "platform", ms: 2 }, { part: "services", ms: 5 }]],
    ["builds.deploy", "", "forbidden", "нужен админ флота", [{ part: "services", ms: 2 }]],
    ["session.open", "@laptop", "bad_input", "spec.cwd: папка не найдена — ~/projects/nope", [{ part: "host", ms: 12 }, { part: "platform", ms: 14 }, { part: "services", ms: 17 }]],
    ["analytics.query", "", "analytics_unavailable", "ClickHouse не ответил за 10 с", [{ part: "services", ms: 10_004 }]],
    ["shell.run", "@server", "timeout", "Host не ответил за 120 с", [{ part: "platform", ms: 120_000 }, { part: "services", ms: 120_003 }]],
  ];
  const FROM = ["pult" + ME, "pult" + ME, "phone" + ME, "pult" + ANYA, "site@laptop", "lead@laptop", "@server"];
  // строка наблюдения есть только у отказа: восемь за последний час, дальше — раз в 26 минут на сутки назад
  for (let i = 0; i < 60; i++) {
    const [type, to, word, why, spans] = FAILS[i % FAILS.length];
    obs.push({ trace: "t" + (0x9c41 + i * 977).toString(36), at: T - (i < 8 ? i * 7 * MIN : (i - 5) * 26 * MIN), type, from: FROM[i % FROM.length], ...(to ? { to } : {}), word, why, ms: spans.at(-1)!.ms, spans });
  }
  const journal = (machine: string) => {
    const parts = ["host", "host", "keeper", "holder", "host"];
    const msgs: Array<[string, "info" | "warn" | "error", Partial<LogLine>?]> = [
      ["запрос message принят", "info"], ["сессия site: ход начат", "info"], ["план получен: сборка 412", "info"], ["процесс claude запущен, pid 18420", "info"], ["сессия site: ход окончен за 53 с", "info"],
      ["аккаунт work@example.com: вход устарел", "warn"], ["сессия hotfix: процесс вышел с кодом 1", "error"], ["сессия hotfix: второй сбой до готовности — failed", "error"], ["точка p6 сохранена: 4 блока, 212 КБ", "info"], ["правила прокси перечитаны: 3", "info"],
      // отказ запросу — строка формы запроса, как её пишет Host
      ["request", "warn", { type: "machine.dirs", from: MY_ADDR, ms: 12, ok: false, word: "bad_dir", why: "~/p/nope: папки нет" }],
    ];
    return Array.from({ length: 40 }, (_, i) => ({ t: T - i * 83_000, part: parts[i % parts.length], level: msgs[i % msgs.length][1], msg: msgs[i % msgs.length][0], ...msgs[i % msgs.length][2], machine, trace: "t" + (0x9c41 + i * 977).toString(36) }));
  };
  let analyticsDown = false;

  /* ===== Соединения ===== */
  const pages = new Set<(f: Frame) => void>();
  const snapshot = (): Frame => ({ type: "roster", you: { addr: MY_ADDR, person: ME, admin: true }, machines: Object.values(machines), sessions: Object.values(sessions) });
  const delta = (d: object) => {
    for (const p of pages) p({ type: "roster.delta", ...d });
  };
  /** Хозяин записей говорит страницам «изменилось» — раз на запись: несколько правок одного шага мока уходят одним кадром. */
  const told = new Map<string, Frame>();
  const changed = (module: string, what?: string) => {
    if (!told.size) void Promise.resolve().then(() => { for (const f of told.values()) for (const p of pages) p(f); told.clear(); });
    told.set(`${module} ${what}`, { type: "changed", from: "." + module, ...(what ? { what } : {}) });
  };
  const setRow = (c: string, patch: Partial<SessionRow> | null) => {
    if (patch === null) delete sessions[c];
    else sessions[c] = { ...sessions[c], ...patch };
    delta({ sessions: [{ callsign: c, row: patch === null ? null : sessions[c] }] });
  };
  /** Входящее от флота во ввод сессии, как у машины: отправитель — родитель адресата, значит задача; остальные виды называет отправитель. */
  const fromFleet = (c: string, from: string, body: string, kind: Kind): Rec => {
    const rec = peer(from, body, now(), kind);
    emit(c, [rec]);
    return rec;
  };
  /** Весть родителю о дочери: разговор очистил или откатил не он. */
  const news = (child: string, words: string) => {
    const parent = sessions[child]?.by;
    if (parent && sessions[parent]) fromFleet(parent, child, words, "news");
  };
  const tick = () => {
    for (const [c, l] of [...live]) {
      const s = sessions[c];
      if (!s || s.state !== "busy" || !machines[machineOf(c)!]?.online) continue;
      const step = l.steps.shift();
      if (!step) {
        live.delete(c);
        continue;
      }
      const events = step();
      emit(c, events);
      const parts = events.flatMap((e) => (isRec(e) && e.kind === "out" ? e.parts : []));
      const call = parts.findLast((p) => p.t === "call");
      if (events.some((e) => isRec(e) && e.kind === "end")) {
        live.delete(c);
        const said = parts.findLast((p) => p.t === "text")?.text;
        const next = queue.get(c)?.shift();
        if (next) {
          // очередь: ход взял следующее сообщение — оно становится записью разговора, работа продолжается
          emit(c, [{ ...next.rec, at: now() }]);
          startLive(c, next.text.slice(0, 40), undefined, next.text);
          setRow(c, { doing: "Читает сообщение из очереди", last: now() });
        } else if (removeAfter.delete(c)) setRow(c, null);
        else {
          setRow(c, { state: "idle", doing: undefined, last: now(), unread: watched.has(c) ? [] : [ME], ...(said ? { result: said.replace(/[`*#|]/g, "").slice(0, 200) } : {}) });
          emit(c, [{ t: "hint", text: "Покажи, что изменилось в файлах" }]);
        }
        l.then?.();
        turnover(c);
      } else if (call) setRow(c, { doing: toolLine({ name: call.tool, kind: call.kind, input: call.input }) });
    }
  };
  const timer = o.live === false ? null : setInterval(tick, 1600);
  // «Склад» живёт: раз в секунду одна его сессия кончает или начинает ход — на застывшем списке не видно, что он прыгает
  let beat = 0;
  const life = o.live === false || !o.stock ? null : setInterval(() => {
    const free = Object.values(sessions).filter((s) => s.spec.project === STOCK_PROJECT && !live.has(s.callsign) && (s.state === "busy" || (s.state === "idle" && !s.rest))), s = free[(beat += 37) % free.length];
    if (s) setRow(s.callsign, s.state === "busy" ? { state: "idle", doing: undefined, last: now(), unread: [ME] } : { state: "busy", doing: "Правит src/stock/index.ts", last: now(), unread: undefined });
  }, 1000);

  /** Модель другого харнеса и другая папка, как у Host: ждут тишины — конца хода, ответа, фоновых работ. Меняется харнес — прежняя модель пишет суть
   *  последним ходом, и новая встаёт; одна папка — сессия переходит сразу. */
  const briefs = new Set<string>();
  /** остальное из той же правки, что сменила модель: встаёт вместе с ней */
  const along = new Map<string, Partial<SessionRow["spec"]>>();
  const turnover = (c: string) => {
    const s = sessions[c];
    if (!s?.next || s.state !== "idle" || running.get(c)?.size || briefs.has(c)) return;
    // харнес тот же — меняется одна папка: суть писать некому и незачем
    if (harnessOf(s.next.key) === harnessOf(s.spec.key)) return change(c, s.next, true);
    briefs.add(c);
    setRow(c, { state: "busy", doing: undefined });
    emit(c, [{ ...peer("@" + machineOf(c), "Разговор продолжит другая модель: напиши ей суть.", now()), tag: { kind: GIST } }]);
    setTimeout(() => {
      briefs.delete(c);
      // ход сути прервали — смена идёт без неё
      const cut = sessions[c]?.state !== "busy";
      if (!cut) emit(c, [reply([text(BRIEF)], now(), undefined, s.spec.model), done(now(), 9_000)]);
      change(c, sessions[c]?.next, cut);
    }, 1200);
  };
  const change = (c: string, to: SessionRow["next"], whole: boolean) => {
    const s = sessions[c];
    if (!s) return;
    // смену сняли, пока писалась суть, — остаётся прежняя модель
    if (!to) return setRow(c, { state: s.state === "busy" ? "idle" : s.state });
    if (harnessOf(to.key) === harnessOf(s.spec.key)) return setRow(c, { state: s.state === "busy" ? "idle" : s.state, next: undefined, later: undefined, spec: { ...s.spec, cwd: to.cwd ?? s.spec.cwd } });
    const { effort: _effort, ...spec } = s.spec, of = visible(talk(c)).length;
    setRow(c, { state: s.state === "busy" ? "idle" : s.state, next: undefined, later: undefined, answers: undefined, spec: { ...spec, ...along.get(c), ...to }, account: pickAccount(machineOf(c) ?? "", to), cache: filled(0.09, 0, windowOf({ ...spec, ...to })) });
    emit(c, [{ kind: "mark", what: "open", way: "history", was: harnessOf(s.spec.key), harness: harnessOf(to.key), by: MY_ADDR, ...(whole ? { carried: { records: Math.min(of, 40), of } } : {}), at: now() }]);
  };

  /** Снять своё сообщение с очереди: его ещё не взял ход. */
  const cancelQueued = (c: string, uuid: unknown) => {
    const list = queue.get(c) ?? [];
    const i = list.findIndex((m) => m.uuid === uuid);
    if (i < 0) return { cancelled: false };
    const [gone] = list.splice(i, 1);
    emit(c, [{ t: "queue", id: gone!.uuid, status: "cancelled" }]);
    return { cancelled: true };
  };
  /** Сообщение в очереди ввода — живым куском: таким его видят зрители и новая подписка. */
  const queued = (m: { uuid: string; rec: Rec }): Live => {
    const r = m.rec as Extract<Rec, { kind: "in" }>;
    return { t: "queue", id: m.uuid, status: "queued", text: r.text, at: r.at, ...(r.from ? { from: r.from } : {}), ...(r.tag ? { tag: r.tag } : {}), ...(r.files ? { files: r.files } : {}), ...(r.voice ? { voice: r.voice } : {}) };
  };

  /* ===== Запросы ===== */
  const need = <T>(v: T | undefined, why: string): T => {
    if (v === undefined) throw new Refusal("not_found", why);
    return v;
  };
  /** Как Host: режима, которого у программы провайдера нет, документ не держит. */
  const hasMode = (key?: string, mode: Mode = "all") => { const can = modeOn(key, mode); if (can !== true) throw new Refusal("not_supported", can); };
  const sess = (f: Frame) => {
    const c = String(f.to);
    const s = need(sessions[c], `сессии ${c} нет`);
    if (!machines[machineOf(c)!]?.online) throw new Refusal("offline", `машина ${machineOf(c)} не на связи`);
    return { c, s };
  };
  const mach = (f: Frame) => {
    const m = String(f.to).replace(/^(\.keeper)?@/, "");
    const row = need(machines[m], `машины ${m} нет`);
    if (!row.online) throw new Refusal("offline", `машина ${m} не на связи`);
    return m;
  };
  const page = <T>(list: T[], before: number | undefined, limit: number, at: (x: T) => number) => {
    const rest = before ? list.filter((x) => at(x) < before) : list;
    return { items: rest.slice(0, limit), cut: rest.length > limit };
  };

  /** Сессия с прошлым разговора встаёт на машине: документ, первый свободный номер к имени, строка в картине. */
  const seat = (m: string, spec: SessionRow["spec"], o: { number?: boolean; title?: string }): string => {
    let name = spec.name;
    if (o.number) for (let i = 1; sessions[`${name}@${m}`]; i++) name = `${spec.name}-${i}`;
    const c = `${name}@${m}`;
    if (sessions[c]) throw new Refusal("name_taken", `сессия ${c} уже есть`);
    // как Host: провайдер и точная модель обязательны; аккаунт вида провайдера выбирает машина
    if (!spec.key) throw new Refusal("key_required", "назовите провайдера: claude или имя ключа флота");
    if (!spec.model) throw new Refusal("model_required", "назовите модель: точное имя из каталога провайдера");
    sessions[c] = { callsign: c, serial: nextSerial(), state: "idle", spec: { ...spec, name }, by: MY_ADDR, since: now(), last: now(), ...(isAccount(spec.key) ? { account: pickAccount(m, spec) } : {}), cache: filled(0.2, 0, windowOf(spec)), ...(o.title ? { title: o.title } : {}) };
    delta({ sessions: [{ callsign: c, row: sessions[c] }] });
    return c;
  };
  /** Открыть сессию с прошлым разговора, как машина. Источник — сессия этой машины, точка не названа: копия своей памятью харнеса.
   *  Иначе прошлое — из точки архива: откат на месте, копия или перенос. Копия ведёт свой разговор — он начинается отметкой открытия;
   *  перенос, который прежняя машина отпустила, продолжает её разговор. Памяти нет — отказ no_memory. */
  /** копии, чья история ещё не догнала события машины */
  const lagging = new Set<string>();
  const openSource = (m: string, source: OpenSource, given: Partial<SessionRow["spec"]>, f: { number?: boolean; prompt?: string; place?: Place }): { callsign: string } => {
    if (!source.session && !source.talk) throw new Refusal("bad_input", "source: назовите session — позывной сессии — или talk — номер разговора");
    const title = f.prompt ? String(f.prompt).slice(0, 60) : undefined;
    const open = (way: "own" | "memory" | "history", o: { from?: string; upto?: number; text?: string }) => ({ kind: "mark" as const, what: "open" as const, harness: "claude", way, by: MY_ADDR, at: now(), ...(o.from ? { from: o.from } : {}), ...(o.upto !== undefined ? { upto: o.upto } : {}), ...(o.text ? { text: o.text } : {}) });
    const here = Object.values(sessions).find((s) => machineOf(s.callsign) === m && (source.session ? s.callsign === source.session : talkOf(s.callsign) === source.talk));
    if (here && !source.point) {
      if (source.move) throw new Refusal("bad_input", `${here.callsign} уже на этой машине: перенос — на другую машину`);
      // копия «до записи N»: разговор режется по началу хода — следующая запись должна быть входящим
      if (source.upto !== undefined && talk(here.callsign)[source.upto]?.kind !== "in") throw new Refusal("bad_input", `${here.callsign}: копия до записи ${source.upto} — следующая за ней запись должна быть входящим: разговор режется по началу хода`);
      // документ копии — документ источника с названными отличиями; место — рядом с исходной, сразу после неё
      const { title: _title, under: _under, at: _at, ...same } = here.spec, mates = rowsIn(here.spec.project), top = overOf(mates)(here), peers = peersOf(mates, top), next = peers[peers.indexOf(here) + 1];
      const place: Place = f.place ?? (next ? { before: next.callsign } : { under: top?.callsign ?? null });
      const c = seat(m, { ...same, ...given, ...spotOf(place, given.project ?? here.spec.project), name: given.name ?? here.spec.name }, { number: f.number ?? !given.name, title: title ?? here.title });
      emit(c, [open("own", { from: talkOf(here.callsign), upto: source.upto })]);
      // как на флоте: история нового разговора отстаёт от событий машины — первое чтение истории копии пусто
      lagging.add(c);
      return { callsign: c };
    }
    if (source.upto !== undefined) throw new Refusal("bad_input", "upto — у копии сессии этой машины: из точки разговор берётся целиком, до самой точки");
    // сессия архива — по разговору флота или по позывному: тогда последняя с ним
    const src = [...archive].sort((a, b) => b.last - a.last).find((a) => (source.talk ? places.get(a.sid)?.some((p) => p.talk === source.talk) : a.callsign === source.session));
    const pts = src ? archPoints(src) : [], pt = source.point ? pts.find((p) => p.point === source.point) : pts.at(-1);
    if (!src || !pt) throw new Refusal("no_memory", `памяти разговора нет: ${!src ? (source.talk ? `точек разговора ${source.talk}` : `сессии ${source.session}`) : `точки ${source.point}`} в архиве нет`);
    // откат на месте: сессия этого разговора стоит на этой машине, новой не называют
    const back = !source.move && !given.name && machineOf(src.callsign) === m ? rowOf(src) : undefined;
    if (back && back.state !== "stopped" && back.state !== "failed") throw new Refusal("running", `${back.callsign} ещё идёт: остановите её перед откатом`);
    if (back) {
      // та же сессия запускается с памятью точки: отметка в её разговоре скрывает записи после точки
      setRow(back.callsign, { state: "idle", last: now(), error: undefined });
      emit(back.callsign, [{ ...open("memory", { upto: pt.seq }), text: `Откат к точке${pt.label ? ` «${pt.label}»` : ""}` }]);
      return { callsign: back.callsign };
    }
    // документ — тот, с каким сессия сохранялась, с названными отличиями: провайдер и модель точки, если их не назвали
    const was = rowOf(src);
    const name = given.name ?? src.callsign.split("@")[0]!;
    const doc: SessionRow["spec"] = { cwd: src.cwd ?? `~/projects/${name}`, mode: "all", ...(src.project ? { project: src.project } : {}), ...(src.key ? { key: src.key, model: src.model } : {}), ...given, name };
    const c = seat(m, doc, { number: f.number, title: title ?? was?.title });
    // перенос без точки: прежняя машина на связи снимает свежую точку и отпускает сессию — её разговор продолжается здесь с того же места
    const gone = !!source.move && !!was && was.callsign !== c && !!machines[machineOf(was.callsign)!]?.online;
    if (gone && !source.point) {
      live.delete(was.callsign);
      moved.set(c, talkOf(was.callsign));
      talks.set(c, talk(was.callsign));
      talks.delete(was.callsign);
      emit(c, [open("memory", { text: `Сессия перенесена с ${machineOf(was.callsign)}` })]);
    } else emit(c, [open(was && was.callsign !== c && machineOf(was.callsign) === m ? "history" : "memory", { from: pt.talk, upto: pt.seq, ...(source.move ? { text: "Сессия поднята из архива" } : {}) })]);
    // прежняя машина убирает сессию у себя, и та продолжается здесь со своим номером; не на связи — сессия остаётся на ней, её уберёт человек
    if (gone) (setRow(was.callsign, null), setRow(c, { serial: was.serial }));
    if (source.move) Object.assign(src, { machine: m, callsign: c, serial: sessions[c]!.serial });
    return { callsign: c };
  };

  /* Место в дереве — теми же правилами договора, что у Host */
  /** Сессии проекта. */
  const rowsIn = (project?: string) => Object.values(sessions).filter((s) => s.spec.project === project);
  /** Место запроса — в поля документа. me — кого ставят; у новой её ещё нет. */
  const spotOf = (place: Place, project?: string, me?: SessionRow): { under?: string; at: number } => {
    if ((place.under === undefined) === (place.before === undefined)) throw new Refusal("bad_input", "place: назовите одно из двух — under или before");
    const rows = rowsIn(project), up = overOf(rows), named = place.before ?? place.under, mate = named ? rows.find((s) => s.callsign === named) : undefined;
    if (named && !mate) throw new Refusal("not_found", `${named}: такой сессии в ${project ? `проекте ${project}` : "корне без проекта"} нет`);
    const top = place.before ? up(mate!) : mate;
    if (me && (mate === me || (top && (top === me || aboveOf(rows, top).includes(me))))) throw new Refusal("bad_input", `${named} стоит под ${me.callsign}: кольца в дереве не бывает`);
    const peers = peersOf(rows, top).filter((s) => s !== me);
    return { ...(top ? { under: top.serial } : {}), at: place.before ? atBefore(peers, mate!) : atLast(peers, now()) };
  };

  const H: Record<string, (f: any) => unknown> = {
    whoami: () => ({ addr: MY_ADDR, person: ME, admin: true, machines: Object.keys(machines) }),
    redeem: () => ({ key: "home:k1a2b3:mockmockmockmockmock", addr: MY_ADDR }),
    invite: (f) => {
      const kid = "k" + newId().slice(0, 6);
      passes.unshift({ kid, addr: f.addr, person: String(f.addr).includes("~") ? "~" + String(f.addr).split("~")[1] : ME, wait: true, at: now() });
      return { kid, invite: `home:${kid}:${newId()}${newId()}` };
    },
    passes: () => ({ passes }),
    revoke: (f) => {
      const i = passes.findIndex((p) => p.kid === f.kid);
      if (i < 0) throw new Refusal("not_found", "такого пропуска нет");
      passes.splice(i, 1);
      return {};
    },
    "people.set": (f) => {
      let p = people.find((x) => x.person === f.person);
      if (!p) people.push((p = { person: f.person, admin: false, projects: [], machines: [], at: now() }));
      if (f.name !== undefined) p.name = f.name;
      if (f.admin !== undefined) p.admin = f.admin;
      if (f.projects) {
        p.projects = f.projects;
        for (const pr of projects) pr.members = people.filter((x) => x.projects.includes(pr.id)).map((x) => x.person);
      }
      return {};
    },
    "project.set": (f) => {
      const p = projects.find((x) => x.id === f.project);
      if (p && f.root) {
        const s = sessions[String(f.root)];
        if (!s || s.spec.project !== p.id) throw new Refusal("not_found", `${f.root}: такой сессии в проекте нет`);
        if (s.state === "stopped" || s.state === "failed") throw new Refusal("stopped", `${f.root} не работает: корневая всегда живая`);
        p.root = s.serial;
      }
      if (p) Object.assign(p, { ...(f.name ? { name: f.name } : {}), ...(f.members ? { members: f.members } : {}) });
      else projects.push({ id: f.project, name: f.name, members: f.members ?? [ME] });
      return {};
    },
    "project.remove": (f) => (projects.splice(projects.findIndex((p) => p.id === f.project), 1), {}),

    "session.open": (f) => {
      const m = mach(f);
      // прошлое разговора — одна операция: откуда его взять, говорит source; без него сессия начинает с чистого листа
      if (f.source) {
        const opened = openSource(m, f.source, f.spec ?? {}, f);
        // первая задача идёт тем же путём, что любое сообщение
        if (f.prompt) H.message!({ to: opened.callsign, text: f.prompt });
        return opened;
      }
      let name = String(f.spec.name);
      if (f.number) for (let i = 1; sessions[`${name}@${m}`]; i++) name = `${f.spec.name}-${i}`;
      const c = `${name}@${m}`;
      if (sessions[c]) throw new Refusal("name_taken", `сессия ${c} уже есть`);
      if (!f.mkdir && /nope|нет-такой/.test(String(f.spec.cwd))) throw new Refusal("bad_input", `spec.cwd: папка не найдена — ${f.spec.cwd}`);
      // как Host: провайдер и точная модель обязательны; аккаунт вида провайдера выбирает машина
      if (!f.spec.key) throw new Refusal("key_required", "назовите провайдера: claude или имя ключа флота");
      if (!f.spec.model) throw new Refusal("model_required", "назовите модель: точное имя из каталога провайдера");
      hasMode(f.spec.key, f.spec.mode);
      // как Host: час последней работы встаёт с концом первого хода; открытая остановленной — запись без процесса
      const title = f.spec.title ?? (f.prompt ? String(f.prompt).slice(0, 60) : undefined);
      sessions[c] = { callsign: c, serial: nextSerial(), state: f.stopped ? "stopped" : "starting", ...(f.stopped ? { fresh: true as const } : {}), spec: { mode: "all", ...f.spec, ...(f.place ? spotOf(f.place, f.spec.project) : {}), name }, by: MY_ADDR, since: now(), ...(isAccount(f.spec.key) ? { account: pickAccount(m, f.spec) } : {}), cache: filled(0.02, 0, windowOf(f.spec)), ...(title ? { title } : {}) };
      delta({ sessions: [{ callsign: c, row: sessions[c] }] });
      crownOnly(f.spec.project);
      if (f.stopped) return { callsign: c };
      setTimeout(() => {
        if (!sessions[c]) return;
        if (f.prompt) {
          emit(c, [say(f.prompt, now())]);
          startLive(c, String(f.prompt).slice(0, 40));
          setRow(c, { state: "busy", doing: "Читает задачу" });
        } else setRow(c, { state: "idle" });
      }, 1200);
      return { callsign: c };
    },
    "session.sheet": (f) => sheetOf(sess(f).c),
    "session.update": (f) => {
      const { c, s } = sess(f);
      const patch = { ...f.patch };
      // как Host: место проверено до правки и ложится вместе с ней
      const spot = f.place && spotOf(f.place, patch.project === undefined ? s.spec.project : patch.project ?? undefined, s);
      hasMode(patch.key ?? s.spec.key, patch.mode ?? s.spec.mode);
      if (patch.project !== undefined && patch.project !== (s.spec.project ?? null)) keepRoot(s);
      // как Host: модель проверяется по каталогу провайдера; сменился провайдер — аккаунт его вида выбирает машина, у ключа провайдера аккаунта нет
      if ("model" in patch || "key" in patch) {
        const key = String(patch.key ?? s.spec.key ?? CLAUDE), model = String(patch.model ?? s.spec.model ?? "");
        if (!catalogs[key]?.models.some((x) => x.id === model)) throw new Refusal("no_model", `у провайдера ${key} нет модели ${model}`);
        if (harnessOf(key) === harnessOf(s.spec.key)) setRow(c, { account: (key === (s.spec.key ?? CLAUDE) ? s.account : undefined) ?? pickAccount(machineOf(c) ?? "", { key, model }), answers: undefined });
      }
      // как Host: папка и модель другого харнеса — одна смена «после тишины». Новая правка дополняет ждущую: названа модель — от прежней остаётся папка,
      // названа папка — остаётся модель; назвали нынешнее — ждать его больше не нужно
      const said: { now: string[]; later: string[] } = { now: [], later: [] };
      if ("model" in patch || "key" in patch || "cwd" in patch) {
        if (patch.cwd !== undefined && /nope|нет-такой/.test(String(patch.cwd))) throw new Refusal("bad_dir", `папки ${String(patch.cwd)} нет`);
        const own = { key: s.spec.key ?? CLAUDE, model: s.spec.model ?? "" }, named = "model" in patch || "key" in patch, up = isUp(s.state);
        const want = named ? { key: String(patch.key ?? own.key), model: String(patch.model ?? own.model) } : { key: s.next?.key ?? own.key, model: s.next?.model ?? own.model };
        const cwd = String(patch.cwd ?? s.next?.cwd ?? s.spec.cwd), swaps = harnessOf(want.key) !== harnessOf(own.key), moves = cwd !== s.spec.cwd;
        const next = swaps || moves ? { ...want, ...(moves ? { cwd } : {}) } : undefined;
        if (named) along.set(c, swaps && patch.mode ? { mode: patch.mode } : {});
        if (named && swaps) { said[up ? "later" : "now"].push("key", "model"); for (const k of ["key", "model", "mode", "effort"]) delete patch[k]; }
        else if (named && want.key === own.key && want.model === own.model) { said.now.push("key", "model"); delete patch.key; delete patch.model; }
        setRow(c, { next });
        if (up) turnover(c);
        else if (next) change(c, next, true);
        if (patch.cwd !== undefined) said[sessions[c]!.next?.cwd ? "later" : "now"].push("cwd");
        delete patch.cwd;
      }
      // как Host: усилие — уровень из каталога модели, параметром; у модели без уровней-параметров (линия Antigravity, ключ без уровней) — отказ
      if (patch.effort != null || "model" in patch) {
        const key = String(patch.key ?? s.spec.key ?? CLAUDE), model = String(patch.model ?? s.spec.model ?? "");
        const effort = patch.effort === null ? undefined : (patch.effort ?? s.spec.effort);
        const own = effortsOf(catalogs[key]?.models ?? [], model).filter((e) => e.model === model).map((e) => e.level);
        if (effort !== undefined && !own.includes(String(effort))) throw new Refusal("bad_effort", own.length ? `у ${model} уровни: ${own.join(", ")} — ${String(effort)} нет` : `у ${model} усилие параметром не задаётся`);
      }
      const keys = Object.keys(patch);
      // как Host: null снимает поле — в документ null не идёт, ключ из него уходит
      const gone = (["project", "style", "title", "effort", "persist", "ram"] as const).filter((key) => patch[key] === null);
      const mode = persistPatch(s, patch.persist as number | null | undefined, now());
      for (const key of gone) delete patch[key];
      // как Host: проект — номер из списка проектов флота
      if (patch.project !== undefined && !projects.some((p) => p.id === patch.project)) throw new Refusal("no_project", `проекта ${String(patch.project)} нет`);
      setRow(c, { spec: { ...sessions[c]!.spec, ...patch }, ...mode });
      if (gone.length) {
        const spec = { ...sessions[c]!.spec };
        for (const key of gone) delete spec[key];
        setRow(c, { spec });
      }
      // как Host: имя, данное человеком, — заголовок строки; снятое уходит, следующий заголовок даст разговор
      if (patch.title !== undefined || gone.includes("title")) setRow(c, { title: patch.title as string | undefined });
      // как Host: проект живой сессии ждёт нового процесса; посреди хода — ещё модель, усилие, аккаунт и настройки.
      // Перезапуска правка не ставит: что ждёт, стоит в строке сессии, пока не встанет новый процесс
      const live = s.state !== "stopped" && s.state !== "failed";
      const slow = keys.filter((k) => (live && k === "project") || (s.state === "busy" && ["model", "key", "effort", "fast", "thinking", "style"].includes(k)));
      if (slow.length) setRow(c, { later: [...new Set([...(sessions[c]!.later ?? []), ...slow])] });
      if (sessions[c]!.spec.project !== s.spec.project) for (const p of [s.spec.project, sessions[c]!.spec.project]) crownOnly(p);
      if (spot) { const { under: _under, at: _at, ...spec } = sessions[c]!.spec; setRow(c, { spec: { ...spec, ...spot } }); }
      return { now: [...said.now, ...keys.filter((k) => !slow.includes(k)), ...(spot ? ["place"] : [])], later: [...said.later, ...slow] };
    },
    "session.stop": (f) => (keepRoot(sess(f).s), setRow(sess(f).c, { state: "stopped", halt: { why: "stop", by: MY_ADDR }, doing: undefined, ask: null }), {}),
    "session.start": (f) => (setRow(String(f.to), { state: "idle", halt: undefined, error: undefined, later: undefined, fresh: undefined }), crownOnly(sessions[String(f.to)]?.spec.project), {}),
    "session.remove": (f) => {
      const c = String(f.to);
      if (sessions[c]) keepRoot(sessions[c]);
      if (f.after_turn && sessions[c] && inTurn(sessions[c].state)) return removeAfter.add(c), { after_turn: true };
      const home = sessions[c]?.spec.project;
      return setRow(c, null), crownOnly(home), {};
    },
    "session.rewind": (f) => {
      const { c, s } = sess(f);
      const all = visible(talk(c));
      // upto — номер сообщения: входящее с этим номером и всё после него уходит
      const gone = f.upto ? all.find((r) => r.kind === "in" && r.id === f.upto) : all[0];
      if (f.upto && !gone) throw new Refusal("not_found", `${c}: сообщения ${f.upto} в разговоре нет`);
      const human = gone?.kind === "in" && ["person", "device"].includes(kindOf(gone.from) ?? "");
      const text = f.upto && gone?.kind === "in" && human ? gone.text : undefined;
      const changed = ["src/components/Header.tsx", "src/components/MenuButton.tsx", "src/styles/header.css"];
      const files = f.files ? { files: changed, plus: 41, minus: 17 } : {};
      const out = { gone: gone ? all.slice(all.indexOf(gone)).filter((r) => r.kind === "in").length : 0, ...(text ? { text } : {}), ...files };
      if (f.dry) return out;
      live.delete(c);
      // записи остаются на своих местах: их скрывает отметка — «открыт до записи перед сообщением» или очистка
      if (!f.upto) emit(c, [{ kind: "mark", what: "clear", at: now() }]);
      else emit(c, [{ kind: "mark", what: "open", harness: "claude", way: "own", upto: gone!.seq - 1, by: MY_ADDR, at: now(), text: `Откат к ${text ? `«${text.slice(0, 60)}»` : "полученной задаче"}${f.files ? ` · файлы возвращены: ${changed.length}` : ""}` }]);
      setRow(c, { state: "idle", doing: undefined, ask: null, cache: filled(f.upto ? 0.2 : 0.02, s.cache?.until, windowOf(s.spec)), last: now() });
      // просил человек со страницы, а не родитель: родителю — весть
      news(c, f.upto ? `Разговор откачен${text ? ` к сообщению «${text.slice(0, 60)}»` : " к полученной задаче"}: ушло ходов — ${out.gone}${f.files ? ", файлы возвращены" : ""}.` : "Разговор очищен: начат заново.");
      return out;
    },
    "session.call": (f) => {
      const { c, s: seat } = sess(f);
      // как Host: чего программа модели не умеет, то отказ её словами
      if (seat.unable?.[f.method as string]) throw new Refusal("not_supported", seat.unable[f.method as string]);
      const args: any[] = f.args === undefined ? [] : Array.isArray(f.args) ? f.args : [f.args];
      if (f.method === "interrupt") {
        live.delete(c);
        emit(c, [{ kind: "end", stop: "interrupted", halt: { why: "asked", by: MY_ADDR }, at: now() }]);
        setRow(c, { state: "idle", doing: undefined, ask: null });
        turnover(c);
        return {};
      }
      if (f.method === "taskStop") {
        emit(c, [{ t: "task", id: String(args[0]), end: "stopped" }]);
        turnover(c);
        return {};
      }
      // ответы — в форме договора (CALL_REPLY): как их отдаёт движок на машине
      if (f.method === "contextUsage") {
        const max = windowOf(sessions[c].spec), used = sessions[c].cache?.size ?? Math.round(0.3 * max);
        const part = (name: string, share: number) => ({ name, tokens: Math.round(used * share) });
        return { used, max, parts: [part("Разговор", 0.55), part("Инструменты", 0.2), part("CLAUDE.md и память", 0.1), part("Инструменты MCP", 0.08), part("Скилы", 0.05), part("Системная подсказка", 0.02), { name: "Свободно", tokens: max - used }] } satisfies CallReply<"contextUsage">;
      }
      if (f.method === "mcpStatus") {
        const list: CallReply<"mcpStatus"> = [{ name: "fleet", status: "connected", tools: 24 }, { name: "playwright", status: "connected", tools: 21 }, { name: "github", status: "needs-auth" }, { name: "sentry", status: "failed", error: "сервер не ответил за 30 с" }];
        return list.map((s) => (mcpOff.has(s.name) ? { name: s.name, status: "disabled" as const } : s));
      }
      // как Host: просьба о перезапуске ждёт конца хода — знак в строке сессии; у свободной новый процесс встаёт сразу, и ждать больше нечего
      if (f.method === "restart") return void setRow(c, { later: sessions[c].state === "busy" ? [...new Set([...(sessions[c].later ?? []), "restart"])] : undefined }), {};
      if (f.method === "mcpToggle") return void (args[1] ? mcpOff.delete(args[0]) : mcpOff.add(args[0])), {};
      if (f.method === "mcpReconnect" || f.method === "tasks") return {};
      if (f.method === "mcpAuthenticate") return { url: "https://github.com/login/oauth/authorize?client_id=mock&state=" + args[0] } satisfies CallReply<"mcpAuthenticate">;
      if (f.method === "taskOutput") return (String(args[0]).startsWith("big") ? { text: "…\n  ➜  Local:   http://localhost:5173/\n", total: 48_000, truncated: true } : { text: "> dev\n> vite\n\n  VITE v8.3.7  ready in 412 ms\n  ➜  Local:   http://localhost:5173/\n", total: 96, truncated: false }) satisfies CallReply<"taskOutput">;
      if (f.method === "commands") return [{ name: "compact", about: "Сжать контекст" }, { name: "clear", about: "Начать разговор заново" }, { name: "review", about: "Ревью текущих правок", hint: "[что смотреть]" }, { name: "deliver", about: "Довести принятое до конца" }, { name: "design", about: "Дизайн в персоне архитектора" }] satisfies CallReply<"commands">;
      if (f.method === "agents") return [{ name: "Explore", about: "Поиск по коду: только чтение" }, { name: "critic", about: "Критик прототипа по живой странице" }] satisfies CallReply<"agents">;
      if (f.method === "status") return { rows: [{ label: "Версия", value: "2.1.321" }, { label: "Номер", value: "7c1e0a52-9d3b" }] } satisfies CallReply<"status">;
      if (f.method === "hooks") return [{ event: "PreToolUse", matcher: "Bash", text: "node .claude/hooks/gate.mjs" }, { event: "Stop", text: "node .claude/hooks/summary.mjs" }] satisfies CallReply<"hooks">;
      if (f.method === "permissionRules") return [{ behavior: "allow", source: "projectSettings", rule: "Bash(npm run *)" }, { behavior: "deny", source: "userSettings", rule: "Read(~/secrets/**)" }, { behavior: "ask", source: "session", rule: "Bash(git push *)" }] satisfies CallReply<"permissionRules">;
      if (f.method === "sideQuestion") return { text: `Коротко: «${String(args[0]).slice(0, 60)}» — да, это уже учтено в текущей правке; подробности будут в итоге хода.` } satisfies CallReply<"sideQuestion">;
      if (f.method === "compact") {
      setRow(c, { compacting: true });
      setTimeout(() => {
        if (!sessions[c]) return;
        setRow(c, { compacting: undefined, cache: filled(0.12, sessions[c].cache?.until, windowOf(sessions[c].spec)) });
        emit(c, [{ kind: "mark", what: "compact", size: 12_000, at: now(), text: "Разобрана причина: стили меню на узких экранах. Правка внесена в Header.tsx и header.css, тесты 6 из 6. Осталось: снять экран на 390 и приложить к итогу." }]);
      }, 2500);
      return {};
      }
      return {};
    },
    message: (f) => {
      const { c, s } = sess(f);
      if (s.state === "stopped" || s.state === "failed") throw new Refusal("stopped", `${c}: сессия ${s.state} — запускает session.start`);
      const uuid = String(f.uuid ?? uid("m"));
      // повтор с номером, который у сессии уже есть, второго сообщения не даёт — как у Host
      if (queue.get(c)?.some((q) => q.uuid === uuid)) return { queued: true, uuid };
      if (talk(c).some((r) => r.kind === "in" && r.id === uuid)) return { queued: false, uuid };
      // файлы человека Host кладёт в папку сессии; в записи — имя, хэш и размер
      const files = (f.files ?? []) as Array<{ name: string; hash: string; size: number }>;
      // от сессии — с тегом вида: отправитель — родитель адресата, значит задача; человек пишет без тега
      const sender = typeof f.from === "string" && kindOf(f.from) === "session" ? f.from : undefined;
      const rec: Rec = sender ? { ...peer(sender, String(f.text), now(), s.by === sender ? "task" : "message"), id: uuid } : say(String(f.text), now(), { id: uuid, ...(files.length ? { files } : {}), ...(f.voice ? { voice: f.voice } : {}) });
      if (s.state === "busy" && f.priority !== "now") {
        const waits = { uuid, text: String(f.text), rec };
        (queue.get(c) ?? (queue.set(c, []), queue.get(c)!)).push(waits);
        // сообщение в очереди видно зрителям сразу — живым куском; записью разговора оно станет, когда его возьмёт ход
        emit(c, [queued(waits)]);
        return { queued: true, uuid };
      }
      // «сейчас» во время хода: ход прерван, сообщение взято сразу; занятая сессия отвечает queued, как Host
      const waits = s.state === "busy";
      if (waits) {
        live.delete(c);
        emit(c, [{ kind: "end", stop: "interrupted", halt: { why: "message", by: MY_ADDR }, at: now() }]);
      }
      emit(c, [rec]);
      startLive(c, String(f.text).slice(0, 40), undefined, String(f.text));
      setRow(c, { state: "busy", doing: "Читает сообщение", unread: [], error: undefined, ask: null });
      return { queued: waits, uuid };
    },
    "message.cancel": (f) => cancelQueued(sess(f).c, f.uuid),
    /** Итог хода дочери, её вопрос и весть: служебный запрос машины — вид называет она. */
    notice: (f) => {
      const { c, s } = sess(f);
      if (s.state === "stopped" || s.state === "failed") throw new Refusal("stopped", `${c}: сессия ${s.state} — запускает session.start`);
      const rec = fromFleet(c, typeof f.from === "string" ? f.from : "@" + machineOf(c), String(f.text), f.kind as Kind);
      return { queued: s.state !== "idle", uuid: (rec as Extract<Rec, { kind: "in" }>).id };
    },
    /** История — запрос службы: машина сессии для чтения не нужна. Отрезок — limit записей с конца; before и after — места; после места читается от него вперёд.
     *  Отметки отката и очистки уже применены; беды отрезка стоят за своими записями. */
    "session.history": (f) => {
      if (analyticsDown) throw new Refusal("analytics_unavailable", "ClickHouse не ответил за 10 с");
      const c = f.to !== undefined ? String(f.to) : [...talks.keys()].find((x) => talkOf(x) === f.talk);
      // разговора с таким номером в истории нет: записей нет
      if (c === undefined) return { talk: String(f.talk), records: [], cut: false };
      // свежая копия: её записи до истории ещё не дошли
      if (f.to !== undefined && lagging.delete(c)) return { talk: "", records: [], cut: false };
      const all = visible(talk(c)).filter((r) => (f.before === undefined || r.seq < f.before) && (f.after === undefined || r.seq > f.after));
      const limit = Math.min(f.limit ?? 80, 200);
      const forward = f.after !== undefined && f.before === undefined;
      const records = forward ? all.slice(0, limit) : all.slice(-limit);
      const first = records[0]?.seq ?? 0, last = records.at(-1)?.seq ?? 0;
      // беда до первой записи разговора встаёт раньше неё — after: 0
      const told = records.length ? (troubles.get(c) ?? []).filter((t) => t.after <= last && (t.after >= first || (t.after === 0 && first === all[0]?.seq && !forward))) : [];
      return { talk: talkOf(c), records, cut: all.length > records.length, ...(told.length ? { troubles: told } : {}) };
    },
    /** Каталог разговоров из истории, новые первыми: у разговора — чей он, машина, последняя запись, сколько записей и заголовок — первое входящее.
     *  q — слово: разговоры, где оно есть; hit — место первой записи с ним и строка вокруг. */
    "talk.find": (f) => {
      if (analyticsDown) throw new Refusal("analytics_unavailable", "ClickHouse не ответил за 10 с");
      const q = String(f.q ?? "").trim().toLowerCase();
      const words = (r: TalkRecord) => (r.kind === "out" ? r.parts.flatMap((p) => (p.t === "text" ? [p.text] : [])).join("\n") : "text" in r ? (r.text ?? "") : "");
      const projectOf = (c: string) => sessions[c]?.spec.project ?? archive.find((a) => a.callsign === c)?.project;
      const found = [...talks].flatMap(([c, records]): TalkHit[] => {
        const last = records.at(-1);
        if (!last || (f.session && c !== f.session) || (f.project && projectOf(c) !== f.project)) return [];
        const hit = q ? records.find((r) => words(r).toLowerCase().includes(q)) : undefined;
        if (q && !hit) return [];
        const title = records.find((r) => r.kind === "in")?.text.slice(0, 120);
        const at = hit ? words(hit).toLowerCase().indexOf(q) : 0;
        return [{ talk: talkOf(c), session: c, machine: machineOf(c)!, last: last.at, records: last.seq, ...(title ? { title } : {}), ...(hit ? { hit: { seq: hit.seq, text: words(hit).slice(Math.max(0, at - 60), at + q.length + 60) } } : {}) }];
      });
      return { talks: found.sort((a, b) => b.last - a.last).slice(0, Math.min(f.limit ?? 50, 200)) };
    },
    "files.put": (f) => ({ upload: Object.fromEntries((f.files as Array<{ hash: string }>).filter((x) => !BLOBS.has(x.hash)).map((x) => [x.hash, `mock:${x.hash}`])) }),
    "files.get": (f) => {
      const blob = BLOBS.get(String(f.hash));
      if (!blob) throw new Refusal("no_file", `содержимого ${String(f.hash).slice(0, 12)}… в хранилище нет`);
      return { url: URL.createObjectURL(blob) };
    },
    "memory.skills": () => ({ skills: SKILLS.map(([name, about]) => ({ name, about })) }),
    /** Подписка: записи после места зрителя — из разговора машины; live — очередь ввода и идущие работы. Машина мока помнит последние 200 записей:
     *  следующей за местом зрителя записи у неё уже нет — gap, дочитывает история. */
    "session.watch": (f) => {
      const c = String(f.to);
      watched.add(c);
      const all = talk(c), seq = all.length;
      const going = [...(queue.get(c) ?? []).map(queued), ...(running.get(c)?.values() ?? []), ...(typed.get(c) ?? [])];
      const base = { seq, talk: talkOf(c), ...(going.length ? { live: going } : {}) };
      if (f.after === undefined || f.after >= seq) return base;
      return f.after < seq - KEPT ? { ...base, gap: true } : { ...base, events: all.slice(f.after) };
    },
    "session.unwatch": (f) => (watched.delete(String(f.to)), {}),
    "session.read": (f) => (sessions[String(f.to)]?.unread?.includes(ME) && setRow(String(f.to), { unread: (sessions[String(f.to)].unread ?? []).filter((p) => p !== ME) }), {}),
    answer: (f) => {
      const { c, s } = sess(f);
      if (!s.ask || s.ask.id !== f.ask) throw new Refusal("already_answered", "на этот вопрос уже ответили");
      if (s.ask.gone) throw new Refusal("unknown_question", "процесс сессии перезапустился, и вопрос снят: ответьте сообщением");
      const a = f.answer as any;
      // итог вопроса — отметкой разговора: кто ответил и чем
      emit(c, [{ kind: "mark", what: "answer", id: s.ask.id, by: typeof f.from === "string" ? f.from : MY_ADDR, asked: { q: s.ask, answer: a }, at: now() }]);
      const denied = a === "deny" || a?.action === "deny";
      // отказ человека — в записи результата вызова, как его ставит движок: denied и причина его словами
      if (denied && s.ask.kind !== "question") emit(c, [{ kind: "tool", id: s.ask.id, text: "The user doesn't want to proceed with this tool use.", error: true, denied: true, ...(a?.message ? { why: String(a.message) } : {}), at: now() }]);
      if (denied || a?.action === "decline" || a?.action === "cancel") (setRow(c, { state: "idle", ask: null, unread: [] }), turnover(c));
      else {
        startLive(c, s.title ?? "задача");
        setRow(c, { state: "busy", ask: null, doing: "Продолжает после ответа", unread: [] });
      }
      return {};
    },

    "machine.dirs": (f) => {
      mach(f);
      const path = f.path ?? "~/projects";
      return { path, dirs: path === "~/projects" ? ["site", "billing", "docs", "infra", "prices", "sandbox"] : ["src", "test", "scripts", "docs"], recent: ["~/projects/site", "~/projects/billing", "~/projects/docs", "~/projects/infra"] };
    },
    "builds.list": () => ({ ...builds, programs: [] }),
    "reach.devices": () => ({ devices }),
    "reach.remove": (f) => (devices.splice(devices.findIndex((d) => d.id === f.device), 1), {}),
    "use.add": () => ({}),
    "use.get": () => ({ of: 30, rows: useOf(T, ME, false) }),
    "prefs.get": (f) => ({ values: Object.fromEntries(Object.entries(prefs).filter(([k]) => !f.prefix || k.startsWith(f.prefix))) }),
    "prefs.set": (f) => {
      if (f.value === null) delete prefs[f.name];
      else prefs[f.name] = f.value;
      return {};
    },
    "github.app": () => ({ installed: true, name: "switchboard-fleet", url: "https://github.com/apps/switchboard-fleet/installations/new", repos: ["example/sb-base", "example/sb-web", "example/sb-ops"], events: false }),
    "analytics.state": () => (analyticsDown ? { on: true, ok: false, error: "ClickHouse не ответил за 10 с", machines: [] } : { on: true, ok: true, ms: 180, machines: [{ machine: "server", rows: 18_420, last: now() - 4 * 60_000 }, { machine: "laptop", rows: 9_310, last: now() - 3 * HOUR }, { machine: "anya-pc", rows: 0 }] }),
    "analytics.query": (f) => {
      if (analyticsDown) throw new Refusal("analytics_unavailable", "ClickHouse не ответил за 10 с");
      const days = Math.max(1, Math.round((Date.parse(f.until) - Date.parse(f.since)) / DAY));
      const mk = (key: string, w: number, i: number) => ({ key, calls: Math.round(w * (120 + i * 17)), input: Math.round(w * 2.1e6), output: Math.round(w * 4.2e5), cacheRead: Math.round(w * 2.6e7), cacheWrite: Math.round(w * 3.1e6), cost: Math.round(w * 38.4 * 100) / 100 });
      const KEYS: Record<string, Array<[string, number]>> = {
        model: [["claude-fable-5-2", 4.2], ["claude-sonnet-5-5", 1.6], ["claude-opus-5-5", 0.9], ["glm-abliterated", 0.3]],
        machine: [["server", 3.1], ["laptop", 2.7], ["anya-pc", 1.0], ["base2", 0.2]],
        session: [["ingest@server", 1.4], ["site@laptop", 1.2], ["lead@laptop", 0.9], ["nightcheck@server", 0.8], ["landing@anya-pc", 0.7], ["deploy@server", 0.5], ["docs@laptop", 0.4]],
        person: [["~yuri@example.com", 5.6], ["~anya@example.com", 1.2], ["~oleg@example.com", 0.2]],
        project: [["infra", 3.0], ["site", 2.8], ["research", 1.2]],
        account: [["yuri@example.com", 4.1], ["anya@example.com", 2.9]],
      };
      if (f.by === "day") {
        return { rows: Array.from({ length: days }, (_, i) => mk(new Date(Date.parse(f.since) + i * DAY).toISOString().slice(0, 10), 0.5 + ((i * 37) % 11) / 9, i)) };
      }
      return { rows: KEYS[f.by].map(([k, w], i) => mk(k, (w * days) / 7, i)) };
    },
    "obs.recent": (f) => {
      const all = obs.filter((r) => (!f.name || r.type.startsWith(f.name)) && (!f.of || r.trace === f.of));
      const p = page(all, f.before, f.limit ?? 60, (r) => r.at);
      return { rows: p.items, cut: p.cut };
    },
    "obs.stats": (f) => {
      const inRange = obs.filter((r) => r.at >= f.since && r.at <= f.until && r.type !== "report");
      const step = Math.max(MIN, (f.until - f.since) / 24);
      const buckets = Array.from({ length: 24 }, (_, i) => {
        const a = f.since + i * step;
        return { at: a, failed: inRange.filter((r) => r.at >= a && r.at < a + step).length };
      });
      return { buckets };
    },
  };

  // запросы экранов (пропуска, аккаунты, профили, архив, правила, наблюдение) — в screens.ts: ложатся поверх прежних
  /** Числа аккаунтов — общие для флота: по окну самое свежее из того, что видели машины; годность входа — по первой записи аккаунта. Порядок — порядок траты. */
  const numbers = (): Account[] => {
    const all = Object.values(accounts).flat();
    /** канал, по которому мок ставит строки вида в порядок траты */
    const LEAD: Record<AccountKind, Channel> = { claude: "other", chatgpt: "codex", gemini: "gemini", kimi: "kimi" };
    return keys.filter((k) => isAccount(k.protocol) && all.some((a) => a.name === k.name)).map((k) => {
      const kind = k.protocol as AccountKind;
      const mine = all.find((a) => a.name === k.name)!;
      const limits: typeof mine.limits = [];
      for (const l of all.filter((a) => a.name === k.name).flatMap((a) => a.limits)) {
        const was = limits.find((x) => x.name === l.name);
        if (!was) limits.push({ ...l });
        else if ((l.at ?? 0) > (was.at ?? 0) || ((l.at ?? 0) === (was.at ?? 0) && l.used > was.used)) Object.assign(was, l);
      }
      // пятичасовое окно: в тесном окне упирается первым — night на 62%, у yuri выбрано до сброса
      const five = ({ "night@example.com": [0.62, 130], "yuri@example.com": [1, 100], "ops@example.com": [0.18, 240], "anya@example.com": [0.4, 45] } as Record<string, [number, number]>)[k.name];
      if (five) limits.push({ name: "five_hour", used: five[0], resets: T + five[1] * MIN, at: T });
      // срок, темп, запас Fable и час «остынет в» у недели каждого канала — правило договора, то же, что у службы ключей; у годного аккаунта
      // неделя есть в ответе всегда — ещё не начатая идёт с нулём; вход не принят и окон флот не видел — окон нет
      if (!mine.ok && !limits.length) return { ...mine, kind, limits };
      const seen: AccountSeen = { ok: mine.ok, kind, ...(k.channels ? { channels: k.channels } : {}), ...(k.keep ? { keep: true } : {}), ...(k.paid !== undefined ? { paid: k.paid } : {}), limits: Object.fromEntries(limits.map((l) => [l.name, { used: l.used, resets: l.resets ?? 0, at: l.at ?? T }])) };
      return { ...mine, kind, limits: accountLimits(seen, now()) };
    })
      // строки вида — рядом, в порядке траты: «первым», дальше — по давлению: остаток на оставшиеся часы
      .sort((x, y) => {
        const tier = (a: typeof x) => ({ off: -1, auto: 0, first: 1 })[keys.find((k) => k.name === a.name)?.channels?.[LEAD[a.kind]]?.mode ?? "auto"];
        const week = (a: typeof x) => a.limits.find((l) => l.name === WINDOWS[LEAD[a.kind]].long);
        const need = (a: typeof x) => ((1 - (week(a)?.used ?? 0)) * 7 * DAY) / Math.max(HOUR, (week(a)?.due ?? 0) - now());
        return KINDS.indexOf(x.kind) - KINDS.indexOf(y.kind) || tier(y) - tier(x) || need(y) - need(x);
      });
  };
  const screenCtx = { now, T, ME, MY_ADDR, machines, sessions, people, projects, passes, devices, keys, accounts, numbers, catalogs, moves, archive, liveOf, places, prefs, ledger, obs, archPoints, journal, talk, talkOf, emit, need, mach, sess, delta, changed, setRow, row };
  Object.assign(H, screenHandlers(screenCtx), strategyHandlers(screenCtx));
  // запросы второй итерации экранов — поверх: iter2.ts
  Object.assign(H, iter2Handlers(screenCtx, { ...H }));
  // наблюдение первого класса и сводка архива в формах службы — поверх: iter4.ts
  Object.assign(H, iter4Handlers(screenCtx, { ...H }));
  // «Документы»: документы проектов и их суть, сайты документов и рабочие сессии, которые рисуют страницы, — docs.ts
  const docs = docsMock(screenCtx);
  turnOf = docs.turn;
  // память проекта в git: записи, слово человека и страница записи — memory.ts
  const memory = memoryMock(screenCtx, { down: o.noMemory, shelf: docs.shelf });
  Object.assign(H, workshopHandlers(screenCtx), docs.handlers, memory.handlers);
  if (o.stock) Object.assign(H, stockHandlers(T, { ...H }));
  // «Сейф»: просьбы и список; ключ, вставленный сообщением, уходит в него до разговора — как у Host
  const safe = secretsMock(screenCtx, { seeds: !!o.safe, add: (c, state, project, r) => void add(row(c, state, project, r)), run: (c, steps) => (live.set(c, { steps }), setRow(c, { state: "busy", doing: "Читает новость", unread: [] })) });
  const { message: heard, "session.open": born } = H;
  Object.assign(H, safe.handlers, {
    message: (f: Frame) => heard!({ ...f, text: safe.found(String(f.to), String(f.text)) }),
    // как Host: сейф не принял ключ из первой задачи — сессия открыта без неё, причина в ответе. Сессия «late» — запуск дольше предела: он
    // повторён, и задача доставлена
    "session.open": (f: Frame) => {
      if (!f.prompt || f.source) return born!(f);
      const spec = f.spec as SessionRow["spec"], at = `${spec.name}${String(f.to)}`;
      let prompt: string | undefined, failed = spec.name === "late" ? "процесс не поднялся: не ответил на initialize за 60 с" : undefined;
      try { prompt = safe.found(at, String(f.prompt), spec.project); } catch (e) { failed = UNDELIVERED + (e as Refusal).why; }
      return { ...(born!({ ...f, prompt }) as { callsign: string }), ...(failed ? { failed } : {}) };
    },
  });
  // заказанные компьютеры: просьба спящему ждёт его подъёма, прочее он отказывает, как у службы
  if (o.hired) {
    const hire = hireMock({ now, T, ME, MY_ADDR, machines, sessions, add: (c, state, r) => add(row(c, state, "site", r)), tell: (m) => delta({ machines: [m] }), gone: (name) => delta({ gone: [name] }), changed });
    const { "session.open": open, message, "message.cancel": cancel } = H;
    Object.assign(H, hire.handlers, {
      "session.open": (f: Frame) => {
        const name = hire.asleep(String(f.to));
        if (!name) return open!(f);
        if (!catalogs[String((f.spec as { key?: string }).key)]?.models.some((x) => x.id === (f.spec as { model?: string }).model)) throw new Refusal("no_model", "такой модели у провайдера нет");
        if (f.number) throw new Refusal("asleep", `${name} спит: имя называйте сами — занятые знает только машина`);
        const callsign = `${(f.spec as { name: string }).name}@${name}`;
        hire.wake(name, () => void open!(f), callsign);
        return { callsign, queued: true };
      },
      message: (f: Frame) => {
        const name = hire.asleep(String(f.to));
        if (!name) return message!(f);
        hire.wake(name, () => void message!(f), undefined, { id: String(f.uuid), text: String(f.text) });
        // номера в ответе нет: письмо приняла служба, а не сессия
        return { queued: true };
      },
      "message.cancel": (f: Frame) => {
        const name = hire.asleep(String(f.to));
        return name ? { cancelled: hire.unsay(name, String(f.uuid)) } : cancel!(f);
      },
    });
  } else H["hire.get"] = () => ({ orders: [], drivers: [], spent: 0, projects: [] });
  // словарь документов — из определения мастерской; определения нет — словарь пуст
  H["work.dictionary"] = (f: { project?: string }) => {
    if (!projects.some((x) => x.id === f.project)) throw new Refusal("no_project", `проекта ${String(f.project)} нет`);
    return DICTIONARIES[f.project!] ?? { kinds: [], places: [], tags: [], asks: [], writers: MEMORY_WRITERS };
  };

  const SPANS: Record<string, string[]> ={ session: ["host", "platform", "services"], machine: ["host", "platform", "services"], fleet: ["platform", "services"] };
  const call = async (f: Frame): Promise<Reply> => {
    // latency: 0 — тихий мок тестов: ответ без таймера, ждать его часам теста не нужно
    if (latency) await new Promise((r) => setTimeout(r, latency));
    const t0 = now();
    const h = H[f.type];
    const kind = typeof f.to === "string" ? (f.to.startsWith("@") || f.to.startsWith(".") ? "machine" : f.to.includes("@") && !f.to.includes("~") ? "session" : "fleet") : "service";
    // как на флоте: отрезки дописывают по дороге ответа, и время каждой части держит в себе прежние
    const spans: Span[] = (SPANS[kind] ?? ["services"]).map((part, i) => ({ part, ms: 8 + (f.type.length % 5) * 9 + i * 3 }));
    let r: Reply;
    try {
      if (!h) throw new Refusal("unknown_request", `${f.type} здесь не обслуживается`);
      // ввод — тот, что отдаёт обработчику вход служб: поля мимо договора до него не доходят, негодный — отказ
      const { type: _t, id: _i, trace: _r, hand: _h, ...fields } = f, asked = contract.request(f.type)?.input.safeParse(fields);
      if (asked && !asked.success) throw new Refusal("bad_input", asked.error.issues.map((i) => `${i.path.join(".") || "ввод"}: ${i.message}`).join("; "));
      const result = structuredClone(h(asked ? { ...(asked.data as Frame), type: f.type, id: f.id, ...(f.from === undefined ? {} : { from: f.from }) } : f)), shape = contract.request(f.type)?.output.safeParse(result);
      // ответ мимо договора — ошибка мока, а не страницы: отказ называет поле, и краснеет любой тест, который об этом спросил
      if (shape && !shape.success) throw new Error(`мок: ответ ${f.type} не по договору — ${shape.error.issues.map((i) => `${i.path.join(".") || "ответ"}: ${i.message}`).join("; ")}`);
      r = ok(f.id!, result);
    } catch (e) {
      r = e instanceof Refusal ? fail(f.id!, e.word, e.why) : fail(f.id!, "module_failed", e instanceof Error ? e.message : String(e));
    }
    r.trace = f.trace;
    r.spans = spans;
    if (r.ok && SAYS[f.type]) changed(SAYS[f.type]!, SAYS[f.type] === "workshop" ? changedWhat("workshop", String(f.project ?? String(f.ticket).replace(/-w\d+$/, ""))) : undefined);
    if (!r.ok && !f.type.startsWith("obs.")) obs.unshift({ trace: f.trace ?? newId("t"), at: t0, type: f.type, from: MY_ADDR, ...(typeof f.to === "string" ? { to: f.to } : {}), word: r.error, why: r.why, ms: spans.at(-1)!.ms, spans });
    return r;
  };

  const transport: Transport = {
    call,
    open(role, opts): Link {
      opts.onState?.("connecting");
      if (role === "page") {
        const on = opts.onFrame;
        const t = setTimeout(() => (pages.add(on), opts.onState?.("open"), on(snapshot())), 30);
        return { send: () => true, close: () => (clearTimeout(t), pages.delete(on), void 0) };
      }
      const w = { machine: opts.machine!, on: opts.onFrame };
      watchers.add(w);
      setTimeout(() => opts.onState?.("open"), 10);
      return { send: () => true, close: () => void watchers.delete(w) };
    },
  };

  return {
    transport,
    /** байты по ссылке загрузки: содержимое встаёт в хранилище мока */
    put: (url: string, body: Blob) => void BLOBS.set(url.replace(/^mock:/, ""), body),
    /** текст файла по адресу сайта: файл записи памяти проекта */
    text: memory.text,
    /** рычаги для снимков и тестов */
    tick,
    stop: () => { for (const t of [timer, life]) if (t) clearInterval(t); },
    setAnalyticsDown: (v: boolean) => (analyticsDown = v),
    /** процесс сессии умер, пока ждал ответа человека: вопрос остаётся в строке и в ленте */
    die(c: string) {
      const q = sessions[c].ask!;
      emit(c, [{ kind: "end", stop: "interrupted", halt: { why: "died", by: `@${machineOf(c)}`, text: "код null, сигнал SIGKILL" }, at: now() }, { kind: "mark", what: "answer", id: q.id, asked: { q, answer: "gone" }, at: now() }]);
      setRow(c, { state: "idle", ask: { ...q, gone: true }, doing: undefined });
    },
    /** память проекта в git не отвечает: нет машины на связи */
    /** строка сессии меняется, как от машины: кадром всем страницам */
    setRow,
    /** события ленты, как их шлёт машина: записи встают в разговор, живые куски идут одним зрителям */
    feed: (c: string, events: Ev[]) => void emit(c, events),
    /** прошлый ход разговора: что сказал человек и чем сессия ответила */
    pastTurn: (c: string, ago: number, ask: string, answer: string) => void emit(c, shortTurn(now() - ago, ask, answer)),
    setMemoryDown: memory.setDown,
    /** беда сессии — строка журнала машины: зрителям — живым куском, истории — со своим местом */
    trouble: (c: string, level: "warn" | "error", msg: string, why: string) => void emit(c, [trouble(level, msg, why, now())]),
    setMachineOnline(name: string, online: boolean) {
      machines[name] = { ...machines[name], online, since: now() };
      delta({ machines: [machines[name]] });
    },
    state: { sessions, machines, people, projects, passes, archive, obs },
  };
}

export type Mock = ReturnType<typeof createMock>;
