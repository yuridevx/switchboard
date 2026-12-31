// Мок флота — «Мастерская»: проект «Арена» ведёт мастерская. Три доски с тикетами во всех состояниях и исходах:
// свободные, срочный, взятые, со счётчиком повторов события, закрытые четырьмя исходами. Панель работы: работники ролей с фразой «сейчас»,
// роль без сессии и сессия вне ролей, которая держит тикет. Книга: числа в цели и вне цели, с тикетом и без, мера-команда и число, чья база
// не отвечает, — у него прошлый снимок. Человек действует сам, и мок отвечает по правилам службы: слово закрывает вопрос сессии, дело — «сделано».
import { briefDef, MEMORY_WRITERS, type boardDo, type boardGet, type bookGet, type bookHistory, type Dictionary, forHuman, hasWords, HUMAN, type InputOf, kindOf, type OutputOf, type PanelRow, type panelGet, pileOf, Refusal, type sitesFresh, termMs, type WorkshopDef, type workshopGet, type WsBoard, type WsPause, type WsPieces, type WsRow, type WsTicket } from "@sb/protocol";
import { BOT_KINDS, BOT_PLACES, BOT_TAG_DEFS, SB_KINDS, SB_PLACES, SB_TAG_DEFS } from "./registry.ts";
import type { MockCtx } from "./screens.ts";

type H = Record<string, (f: any) => unknown>;
const MIN = 60_000, HOUR = 60 * MIN;
/** Сутки в минутах: строки хронологии тикета у двери лежат в двух днях. */
const DAY = 24 * 60;
export const WORKSHOP_PROJECT = "arena";
/** Словарь документов «Арены» — часть определения мастерской: по нему кладутся её документы и строится структура на экране «Документы». */
export const ARENA_WORDS: Dictionary = {
  kinds: [{ name: "feature", title: "Умения", one: "умение", about: "Что бот умеет" }, { name: "rules", title: "Правила", one: "правила", about: "Как принято в этом месте" }],
  places: [{ path: "fight", title: "Бой", about: "Как бот бьётся и чем бьёт", owner: "crowd-owner" }, { path: "move", title: "Движение", about: "Как бот ходит по карте", owner: "move-owner" }, { path: "farm", title: "Ферма", about: "Окна, сборка и числа" }, { path: "move/doors", title: "Двери арены", about: "Проход через двери без остановок" }],
  tags: [{ name: "бот", title: "Бот", about: "Всё о боте арены" }],
  asks: ["Какое число за это отвечает"],
  map: "",
  writers: MEMORY_WRITERS,
};
/** Словари документов по проектам: экран «Документы» у «Бота» и Switchboard — на настоящем размере словаря. */
export const DICTIONARIES: Record<string, Dictionary> = {
  [WORKSHOP_PROJECT]: ARENA_WORDS,
  bot: { kinds: BOT_KINDS, places: BOT_PLACES, tags: BOT_TAG_DEFS, asks: ["Кто от этого зависит", "Как сюда приходит работа"], writers: MEMORY_WRITERS },
  sb: { kinds: SB_KINDS, places: SB_PLACES, tags: SB_TAG_DEFS, asks: ["Как идёт запрос"], writers: MEMORY_WRITERS },
};

export function workshopHandlers(c: MockCtx): H {
  const { T, ME } = c;
  const at = (minAgo: number) => T - minAgo * MIN;
  const M = "@server";
  /** since — заведён (минут назад), moved — изменён последний раз */
  const t = (n: number, board: string, title: string, state: WsRow["state"], since: number, moved: number, r: Partial<WsTicket> = {}): WsTicket => ({
    id: `${WORKSHOP_PROJECT}-w${n}`, board, title, state, since: at(since), moved: at(moved), by: `judge-path${M}`, gist: "", ready: "", lines: [], machine: "", links: [], ...r,
  });
  const tickets: WsTicket[] = [
    t(41, "human", "Перекач +4 уровня перед Геонором: бой короче, а акт дольше — оставить или снять?", "free", 95, 95, {
      by: `move-owner${M}`,
      gist: "Герои приходят к Геонору на 4 уровня выше зоны: бой короче, но акт дольше на 39 минут.",
      ready: "ваше слово: оставить, снять или назвать цель добора",
      term: { at: T + 26 * 60 * MIN, or: "добор оставлен: акт длиннее, но бой живее" },
      lines: [{ at: at(95), by: `move-owner${M}`, text: "вопрос владельцу: добор опыта держит акт; число «в акт 2 дошли» — 35 из 50" }],
      machine: "Запрос меры: numbers/route-xp.sql\nВыборка: 50 героев, 24 ч до 13:30 UTC\nВарианты: оставить (+39 мин на попытку), снять (смертей у Геонора +9 %), цель «уровень зоны +2».",
    }),
    t(52, "problems", "Бот стоит у двери арены", "taken", DAY + 124, 48, { refs: ["bot/Falcon.Move/Doors.cs","page/work-list"],
      pieces: { done: 3, work: 2, wait: 2, ready: 1 },
      holder: `move-owner${M}`,
      gist: "За сутки бот 14 раз стоял у закрытой двери арены дольше минуты.",
      ready: "застреваний у двери за сутки — 0",
      lines: [
        { at: at(DAY + 124), by: `judge-path${M}`, text: "нашёл: 14 остановок у двери арены, все — после смерти героя" },
        { at: at(DAY + 118), by: `judge-route${M}`, text: "то же у меня: ещё 3 случая на Валах поместья" },
        { at: at(108), by: `move-owner${M}`, text: "взял", sys: true },
        { at: at(107), by: `move-owner${M}`, text: "дверь не входит в путь, пока арена запечатана" },
        { at: at(48), by: `move-owner${M}`, text: "запрос на слияние #612 открыт, проверки идут" },
      ],
      links: ["запрос на слияние #612", "число «остановки у двери»"],
      machine: "Журнал: route_seg_w, zone G1_8, 14 строк stuck>60s\nПуть: дверь арены помечена непроходимой до события arena_open — событие приходит раньше смены клетки.\nПравка: bot/Falcon.Move/Doors.cs, сцена door-sealed-01.",
    }),
    t(57, "problems", "Выстрелы в стену на Валах поместья", "taken", 70, 22, { refs: ["fight/shot-wall.sql","page/fork"],
      pieces: { work: 1, ready: 1 },
      behind: 1,
      by: `judge-crowd${M}`, holder: `coder-2${M}`, gist: "2,2 % выстрелов уходят в стену: линия огня считается без дверей арены.", ready: "выстрелов сквозь стену — около 0",
      lines: [{ at: at(70), by: `judge-crowd${M}`, text: "нашёл: ≈140 выстрелов в стену за полчаса" }, { at: at(22), by: `coder-2${M}`, text: "взял", sys: true }],
      machine: "verify/journal/fight/shot-wall.sql — 2,18 %",
    }),
    t(58, "problems", "Пёс Ферм не падает: бой дольше четырёх минут", "free", 12, 12, { refs: ["page/rewind"],
      by: `judge-boss${M}`, urgent: true, gist: "Четыре боя из семи с псом Ферм идут дольше четырёх минут; героиня умирает в двух.", ready: "побед над псом — 90 % на 10 боях",
      lines: [{ at: at(12), by: `judge-boss${M}`, text: "нашёл: 7 боёв, 2 смерти, урон 26–55 в секунду" }], machine: "boss_fight: Vargir, 7 строк",
    }),
    t(59, "problems", "Сундук открывается повторным заходом", "free", 206, 206, { refs: ["bot/Falcon.Move/Chest.cs"],
      by: `judge-town${M}`, gist: "21 % сундуков бот открывает со второго захода: первый раз уходит, не дождавшись лута.", ready: "повторных заходов — не больше 5 %",
      lines: [{ at: at(206), by: `judge-town${M}`, text: "нашёл: 21 % повторных заходов за сутки" }], links: [`${WORKSHOP_PROJECT}-w57`, "example/arena#618"],
    }),
    t(60, "perf", "Смертей в час: 8,6 при пороге 7,7", "taken", 92, 31, { refs: ["bot/Falcon.Fight/Target.cs"],
      pieces: { done: 5, work: 1 },
      by: "книга метрик", holder: `crowd-owner${M}`, count: 3,
      gist: "Смертей в час в худшей зоне — 8,6 при пороге 7,7 (Деревня Огама).", ready: "смертей в час ≤ 7,7",
      lines: [
        { at: at(92), by: "книга метрик", text: "число ушло от цели: 7,4 → 8,1", sys: true },
        { at: at(61), by: "книга метрик", text: "8,1 → 8,6", sys: true },
        { at: at(55), by: `crowd-owner${M}`, text: "взял", sys: true },
        { at: at(54), by: `crowd-owner${M}`, text: "рост — после правки выбора цели, смотрю стаи" },
        { at: at(31), by: "книга метрик", text: "8,6 → 8,6", sys: true },
      ],
      links: ["число «смертей в час»"], machine: "tools/numbers.mjs crowd-deaths — худшая зона фермы за 24 ч",
    }),
    t(61, "perf", "Окна играют 68 % при цели 100 %", "free", 74, 44, {
      by: "книга метрик", count: 2, gist: "Окна фермы играли 68 % времени за два часа.", ready: "окна играют ≥ 95 %",
      lines: [{ at: at(74), by: "книга метрик", text: "число ушло от цели: 97 % → 81 %", sys: true }, { at: at(44), by: "книга метрик", text: "81 % → 68 %", sys: true }],
    }),
    // цепочка: двое ждут по очереди, а корень лежит свободным и стоит дольше предела
    t(62, "problems", "Таблицы опасностей собраны на прошлой версии игры", "free", 1090, 1060, { refs: ["bot/Falcon.Fight/Hazards.cs"],
      by: `move-owner${M}`, gist: "Таблицы собраны на прошлой версии: части атак боссов в них нет.", ready: "таблицы собраны на версии игры", stands: at(1060), behind: 2,
      lines: [{ at: at(1090), by: `move-owner${M}`, text: "нашёл: 24 умения Зверя без программы" }],
    }),
    t(63, "problems", "Карточки боссов: перевод на новые таблицы", "taken", 1080, 1000, { refs: ["page/rewind"], by: `move-owner${M}`, holder: `fight-owner${M}`, links: [`${WORKSHOP_PROJECT}-w62`], root: `${WORKSHOP_PROJECT}-w62`, behind: 1 }),
    t(64, "problems", "Прогон десяти боссов на новых карточках", "taken", 1070, 980, { by: `move-owner${M}`, holder: `boss-run${M}`, links: [`${WORKSHOP_PROJECT}-w63`], root: `${WORKSHOP_PROJECT}-w62`, pieces: { done: 1, wait: 2, ready: 1 } }),
    // поручения: у держателя, на приёмке у поручившей, на доске человека. Поля поручения стоят только здесь
    t(65, "problems", "Проверь правку двери: бот не стоит после смерти героя", "taken", 64, 9, { refs: ["Doors.cs"],
      by: `move-owner${M}`, asker: `move-owner${M}`, holder: `coder-2${M}`, passes: 3,
      gist: "Правка двери готова второй раз: первая не держала Валы поместья.", ready: "на 10 смертях у двери ни одной остановки дольше минуты",
      lines: [
        { at: at(64), by: `move-owner${M}`, text: "поручил coder-2", sys: true },
        { at: at(41), by: `coder-2${M}`, text: "вернул — не держит: 2 остановки из 10, обе на Валах поместья", sys: true },
        { at: at(9), by: `move-owner${M}`, text: "передал coder-2 — дверь на Валах закрыта так же, проверь снова", sys: true },
      ],
    }),
    t(66, "perf", "Снять запись боя с псом для разбора", "taken", 38, 6, {
      by: `crowd-owner${M}`, asker: `crowd-owner${M}`, holder: `crowd-owner${M}`, passes: 2,
      gist: "Нужна запись одного боя целиком: разбираю, почему бой дольше четырёх минут.", ready: "запись открывается, бой виден от входа до конца",
      lines: [{ at: at(38), by: `crowd-owner${M}`, text: "поручил coder", sys: true }, { at: at(6), by: `coder${M}`, text: "вернул — запись снята, 4 мин 12 с, бой целиком", sys: true }],
    }),
    t(67, "human", "Собрать варианты цели добора для владельца", "taken", 30, 12, {
      by: `move-owner${M}`, asker: `move-owner${M}`, holder: `coder${M}`, passes: 1, gist: "Три варианта с числами: оставить, снять, цель +2 уровня.", ready: "по каждому варианту — время акта и смерти",
      lines: [{ at: at(30), by: `move-owner${M}`, text: "поручил coder", sys: true }],
    }),
    t(49, "problems", "Кувырок в стену у Лахланна", "closed", 410, 160, { refs: ["page/fork"],
      by: `judge-boss${M}`, outcome: "done", fact: "число: попаданий при кувырке 38 → 9 из 44", gist: "Кувырок «вдоль навстречу» ведёт в стену арены.", ready: "попаданий при кувырке — вдвое меньше",
      lines: [
        { at: at(410), by: `judge-boss${M}`, text: "нашёл: 38 из 44 попаданий — при кувырке" },
        { at: at(402), by: `fight-owner${M}`, text: "взял", sys: true },
        { at: at(250), by: `fight-owner${M}`, text: "запрос на слияние #604 слит" },
        { at: at(160), by: c.ME, text: "закрыл: сделано", sys: true },
      ],
    }),
    t(50, "problems", "Мельник: урона нет", "closed", 330, 300, { outcome: "dup", lines: [{ at: at(300), by: `fight-owner${M}`, text: `слил с ${WORKSHOP_PROJECT}-w44: та же причина`, sys: true }] }),
    t(51, "problems", "Тревога: сборка не дошла до окна 3", "closed", 290, 280, { by: `build${M}`, outcome: "false", lines: [{ at: at(280), by: `build${M}`, text: "ложная тревога: окно взяло сборку следующим тактом" }] }),
    t(48, "problems", "Клетка двери меняется вместе с событием арены", "closed", 700, 420, { refs: ["bot/Falcon.Move/Doors.cs"], by: `move-owner${M}`, outcome: "done", fact: "запрос на слияние слит", lines: [{ at: at(420), by: "система", text: "запрос на слияние #601 слит", sys: true }] }),
    t(47, "problems", "Вернуть обход луж на Речном берегу", "closed", 620, 500, { outcome: "dropped", lines: [{ at: at(500), by: `move-owner${M}`, text: "снято: лужи урона не дают, 0 потерь за сутки" }] }),
  ];
  const role = (title: string, duties: string, boards: string[], more: Partial<WorkshopDef["roles"][string]> = {}) => ({ title, duties, boards, at: M, cwd: "~/poe2", key: "claude", model: "claude-opus-5-5", ...more });
  let paused: WsPause | undefined;
  const def: WorkshopDef = {
    project: WORKSHOP_PROJECT,
    roles: {
      "move-owner": role("Хозяин движения", "Число «время впустую»; доска проблем не стареет", ["problems", "perf"], { tags: ["бот", "движение"], wake: { every: "30m", pr: true, hook: "game", numbers: ["idle-share", "urgent-free"] } }),
      "crowd-owner": role("Хозяин боя с толпой", "Атака в толпе и смертей в час", ["problems", "perf"], { tags: ["бот", "бой"], wake: { every: "30m", pr: true, numbers: ["crowd-deaths"] } }),
      coder: role("Кодер", "Берёт тикеты кода с доски проблем, доводит до слияния", ["problems"], { model: "claude-fable-5-2", size: 2, tags: ["бот"], wake: { every: "15m", pr: true } }),
      build: role("Сборка", "Сборка доходит до всех окон фермы", ["perf"], { tags: ["бот", "сборка"], wake: { every: "1h", numbers: ["windows-play"] } }),
    },
    boards: {
      problems: { title: "Проблемы", about: "Что болит: симптом, где, сколько раз", owner: "move-owner" },
      perf: { title: "Перформанс", about: "Числа книги, ушедшие от цели", owner: "crowd-owner", place: "farm" },
      human: { title: "Вопросы владельцу", about: "Вопросы и решения человеку", owner: HUMAN },
    },
    persist: "persist.md",
    map: ARENA_WORDS.map,
    numbers: {
      "crowd-attack": { title: "Атака в толпе, худшая зона", owner: "crowd-owner", from: "game", query: "numbers/crowd-attack.sql", goal: "≥ 60 %", every: "30m" },
      "crowd-deaths": { title: "Смертей в час, худшая зона", owner: "crowd-owner", from: "game", query: "numbers/crowd-deaths.sql", goal: "≤ 7,7", every: "30m", board: "perf" },
      "door-stuck": { title: "Остановки у двери арены за сутки", owner: "move-owner", from: "game", query: "numbers/door-stuck.sql", goal: "= 0", every: "30m" },
      "idle-share": { title: "Время впустую", owner: "move-owner", from: "game", query: "numbers/idle-share.sql", goal: "≤ 10 %", every: "30m", main: true },
      "windows-play": { title: "Окна играют", owner: "build", check: { at: M, run: "node tools/windows.mjs", for: "90s" }, goal: "≥ 95 %", every: "1h", board: "perf" },
      "urgent-free": { title: "Срочные без хозяина на доске проблем", owner: "move-owner", from: "fleet", query: "numbers/urgent-free.sql", goal: "= 0", every: "15m" },
      "take-time": { title: "Свободен → взят, медиана", owner: "move-owner", from: "fleet", query: "numbers/take-time.sql", goal: "≤ 30 мин", every: "30m" },
      "route-xp": { title: "В акт 2 дошли", owner: "move-owner", from: "stats", query: "numbers/route-xp.sql", goal: "≥ 90 %", every: "1h" },
      milestones: { title: "Вех на героя из 14", owner: "move-owner", from: "game", query: "numbers/milestones.sql", goal: "≥ 14", every: "1h", board: "perf" },
      "fix-held": { title: "Правок, которые держат, за сутки", owner: "crowd-owner", measure: "fix-held", params: { hours: "24" }, goal: "≥ 0 %", every: "1h" },
      "fix-kept": { title: "Правок, которые держат, за сутки: счёт", owner: "crowd-owner", measure: "fix-kept", params: { hours: "24" }, goal: "≥ 0", every: "1h" },
      "fix-failed": { title: "Правок, которые не держат, за сутки", owner: "crowd-owner", measure: "fix-failed", params: { hours: "24" }, goal: "≥ 0", every: "1h" },
    },
    checks: { "crowd-deaths": { title: "смертей в час после правки", at: M, run: "node tools/numbers.mjs crowd-deaths-fix {id}", for: "90s", every: "10m" } },
    connections: {
      game: { kind: "clickhouse", url: "https://game.ch.example:8443", user: "falcon_r", key: "arena-game" },
      fleet: { kind: "clickhouse", url: "https://fleet.ch.example:8443", user: "arena_history", key: "arena-fleet" },
      stats: { kind: "clickhouse", url: "https://stats.ch.example:8443", user: "stats_r", key: "arena-stats" },
    },
    ...ARENA_WORDS,
  };
  /** Снимки книги: значение, минут назад, вне цели; у route-xp мера после снимка не ответила — база stats молчит. */
  const SNAP: Record<string, { value: number; min: number; out?: true; ticket?: number; silent?: number }> = {
    "crowd-attack": { value: 71, min: 12 }, "crowd-deaths": { value: 8.6, min: 12, out: true, ticket: 60 }, "door-stuck": { value: 14, min: 12, out: true },
    "idle-share": { value: 9, min: 12 }, "windows-play": { value: 68, min: 42, out: true, ticket: 61 }, "urgent-free": { value: 1, min: 1, out: true },
    "take-time": { value: 18, min: 12 }, "route-xp": { value: 70, min: 190, silent: 10 }, milestones: { value: 6.2, min: 12, out: true, ticket: 61 }, "fix-held": { value: 67, min: 12 }, "fix-kept": { value: 4, min: 12 }, "fix-failed": { value: 2, min: 12 },
  };
  const WHY = "база не ответила за 30 с";
  /** как у служб: чего ждёт открытый тикет — его открытые ссылки, у взятого и у свободного */
  const waits: Record<string, string[]> = { [`${WORKSHOP_PROJECT}-w52`]: ["example/arena#612"], [`${WORKSHOP_PROJECT}-w63`]: [`${WORKSHOP_PROJECT}-w62`], [`${WORKSHOP_PROJECT}-w64`]: [`${WORKSHOP_PROJECT}-w63`], [`${WORKSHOP_PROJECT}-w59`]: [`${WORKSHOP_PROJECT}-w57`, "example/arena#618"], [`${WORKSHOP_PROJECT}-w60`]: ["check:crowd-deaths — рано: 12 минут из 30"] };
  /** как у служб: круг — сколько раз проверка тикета ответила «нет» после «рано» */
  const rounds: Record<string, number> = { [`${WORKSHOP_PROJECT}-w60`]: 2 };
  /** как у служб: счёт кусков — тикетов из ссылок: закрытые по исходам, открытые по стопкам, на круге — поимённо; у дел пробы он назван прямо */
  const piecesOf = (t: WsTicket): { pieces?: WsPieces } => {
    const parts = t.links.flatMap((l) => tickets.filter((x) => x.id === l)), pieces: WsPieces = {};
    if (t.pieces || !parts.length) return t.pieces ? { pieces: t.pieces } : {};
    for (const x of parts) { const k = x.outcome ?? pileOf({ state: x.state, waits: waits[x.id], term: x.term }); pieces[k] = (pieces[k] ?? 0) + 1; }
    const round = parts.filter((x) => !x.outcome && rounds[x.id]).map((x) => x.id);
    return { pieces: { ...pieces, ...(round.length ? { round } : {}) } };
  };
  const row = ({ by: _b, gist: _g, ready: _r, lines: _l, fact: _f, machine: _m, links, ...r }: WsTicket): WsRow => ({ ...r, ...piecesOf({ ...r, links } as WsTicket), ...(waits[r.id] ? { waits: waits[r.id] } : {}), ...(rounds[r.id] ? { round: rounds[r.id] } : {}) });
  /** части дела — его тикеты: полный ответ называет их поимённо */
  const PARTS: Record<string, string[]> = { [`${WORKSHOP_PROJECT}-w52`]: [48, 49, 57, 58, 59, 65].map((n) => `${WORKSHOP_PROJECT}-w${n}`) };
  /** как у служб: раньше этого часа не кончится — самый поздний из своего срока и часов всех, кого ждёт; у кого-то одного часа нет — нет и у него */
  const dueOf = (t: WsTicket): number | undefined => {
    const on = waits[t.id] ?? [], hours = [...(t.term ? [t.term.at] : []), ...on.map((w) => { const x = tickets.find((y) => y.id === w); return x ? dueOf(x) : w.startsWith("check:") ? T + 18 * MIN : undefined; })];
    return hours.length && hours.every((h) => h !== undefined) ? Math.max(...(hours as number[])) : undefined;
  };
  /** как у служб: кто спросил человека — сессия, что положила тикет на его доску; у поручения — кто поручил */
  const askerOf = (t: WsTicket) => t.asker ?? (t.state !== "closed" && forHuman({ owner: def.boards[t.board]!.owner }, t) && kindOf(t.by) === "session" ? t.by : undefined);
  /** Строка полного ответа: срок, части дела поимённо; о том, что ждёт человека, — суть и кто спросил. */
  const wide = (t: WsTicket): WsRow => {
    const all = PARTS[t.id], human = t.state !== "closed" && forHuman({ owner: def.boards[t.board]!.owner }, t), asker = askerOf(t), asked = t.lines.find((l) => !l.sys && l.by.startsWith("~") && l.at < t.since + MIN);
    return { ...row(t), due: t.state === "closed" ? undefined : dueOf(t), ...(all ? { pieces: { ...piecesOf({ ...t, pieces: undefined, links: all }).pieces, all } } : {}), ...(human ? { gist: t.gist, by: t.by } : {}), ...(asker ? { asker } : {}), ...(asked ? { asked: { at: asked.at, by: asked.by } } : {}), ...(t.outcome === "done" ? { merged: t.moved } : {}) };
  };
  const shop = (project?: string) => {
    if (project !== WORKSHOP_PROJECT) throw new Refusal("no_workshop", `у проекта ${project} определение мастерской не применено: workshop_apply {project}`);
  };
  /** как у служб: тикеты работника — взятые им с досок */
  const held = (callsign: string) => tickets.filter((x) => x.state === "taken" && x.holder === callsign).map((x) => ({ id: x.id, title: x.title, ...(x.urgent ? { urgent: true } : {}), waits: waits[x.id] ?? [], ...(x.term ? { term: x.term.at } : {}) }));
  const worker = (role: string | undefined, name: string, state: NonNullable<PanelRow["state"]>, text: string, minAgo: number): PanelRow => ({ ...(role ? { role } : {}), callsign: `${name}${M}`, state, now: { text, at: at(minAgo) }, last: at(minAgo), tickets: held(`${name}${M}`) });
  return {
    "panel.get": (f: { project?: string }): OutputOf<typeof panelGet> => {
      if (f.project !== WORKSHOP_PROJECT) return { project: f.project!, workers: [] };
      return { project: WORKSHOP_PROJECT, workers: [
        worker("move-owner", "move-owner", "idle", "жду проверок запроса #612 по двери арены", 46),
        worker("crowd-owner", "crowd-owner", "busy", "сверяю стаи Деревни Огама по сборкам до и после правки цели", 9),
        worker("coder", "coder", "idle", "собираю варианты цели добора", 12),
        worker("coder", "coder-2", "busy", "чиню линию огня через двери арены", 20),
        { role: "build", tickets: [] },
      ] };
    },
    "book.get": (f: { project?: string }): OutputOf<typeof bookGet> => {
      if (f.project !== WORKSHOP_PROJECT) return { now: T, numbers: [], connections: [] };
      const numbers = Object.entries(def.numbers).map(([name, x]) => {
        const s = SNAP[name]!, tk = tickets.find((y) => y.id === `${WORKSHOP_PROJECT}-w${s.ticket}`);
        return {
          name, title: x.title, owner: x.owner, goal: x.goal, every: x.every, ...(x.board ? { board: x.board } : {}), ...(x.main ? { main: true } : {}), value: s.value, at: at(s.min), ...(s.out ? { out: true } : {}),
          ...(s.silent ? { silent: { at: at(s.silent), why: WHY } } : {}), ...(tk ? { ticket: tk.id, ...(tk.holder ? { holder: tk.holder } : {}) } : {}),
        };
      });
      // как у служб: подключение ответило — самый свежий снимок его чисел; последняя мера по нему молчит — silent
      const connections = Object.entries(def.connections).map(([name, k]) => {
        const own = Object.entries(def.numbers).filter(([, x]) => x.from === name).map(([n]) => SNAP[n]!);
        const quiet = own.find((s) => s.silent);
        return { name, kind: k.kind, url: k.url, user: k.user, at: at(Math.min(...own.map((s) => s.min))), ...(quiet ? { silent: { at: at(quiet.silent!), why: WHY } } : {}) };
      });
      // вышло в прод три сотни минут назад: «Кувырок» слит позже и ещё не там
      return { now: T, numbers, connections, prod: at(300) };
    },
    "workshop.get": (f: InputOf<typeof workshopGet>): OutputOf<typeof workshopGet> => {
      shop(f.project);
      return { project: WORKSHOP_PROJECT, repo: "example/arena-roles", commit: "4c1e9ab72d0f", at: T - 3 * HOUR, paused, def: f.full ? def : briefDef(def) };
    },
    "workshop.pause": (f: { project?: string; on: boolean }): { paused: boolean } => {
      shop(f.project);
      paused = f.on ? { at: T, by: ME } : undefined;
      return { paused: f.on };
    },
    "book.history": (f: { project?: string }): OutputOf<typeof bookHistory> => ({
      points: f.project !== WORKSHOP_PROJECT ? {} : Object.fromEntries(Object.entries(SNAP).map(([name, x], k) => [name, Array.from({ length: 32 }, (_, i): [number, number] => [T - (31 - i) * 3 * HOUR, i === 31 ? x.value : Math.round(x.value * (1 + Math.sin(i * 0.7 + k) * 0.18 + (31 - i) * 0.004) * 10) / 10])])),
    }),
    // что сессии выложили: свежее первым
    "sites.fresh": (f: { project: string }): OutputOf<typeof sitesFresh> => ({ sites: f.project !== WORKSHOP_PROJECT ? [] : ([["doors-map", "Двери арены: где бот стоит", 40], ["boss-cards", "Карточки боссов на новых таблицах", 190], ["dog-fight", undefined, 26 * 60]] as const).map(([name, title, min]) => ({ name, ...(title ? { title } : {}), url: `https://${name}.example/`, by: `move-owner${M}`, at: at(min) })) }),
    // как у служб: действие человека. Строка закрывает вопрос сессии; новый час — оставляет его открытым; закрытому и ушедшему — отказ
    "board.do": (f: InputOf<typeof boardDo>): OutputOf<typeof boardDo> => {
      const now = c.now(), say = (x: WsTicket, text: string, sys?: true) => { x.lines.push({ at: now, by: c.ME, text, ...(sys ? { sys } : {}) }); x.moved = now; };
      if (f.do === "post") {
        shop(f.project);
        // доски человек не называет: служба кладёт на доску событий
        const n = 1 + Math.max(...tickets.map((x) => Number(x.id.split("-w").at(-1)))), id = `${WORKSHOP_PROJECT}-w${n}`, board = f.board ?? "problems", x = { ...t(n, board, f.title!, "free", 0, 0, { by: c.ME, gist: f.gist ?? "", ready: f.ready ?? "", machine: f.machine ?? "" }), since: now, moved: now };
        tickets.push(x);
        if (f.line) say(x, f.line);
        return { id, state: "free", board };
      }
      const x = tickets.find((y) => y.id === f.ticket);
      if (!x) throw new Refusal("no_ticket", `тикета ${f.ticket} нет`);
      if (x.state === "closed") throw new Refusal("closed", `тикет ${x.id} закрыт`);
      const over = (outcome: "done" | "dropped", fact?: string) => { Object.assign(x, { state: "closed", outcome, holder: undefined, ...(fact ? { fact } : {}) }); delete waits[x.id]; delete x.term; };
      const asks = forHuman({ owner: def.boards[x.board]!.owner }, x) && !!askerOf(x);
      if (f.do === "urgent") { x.urgent = f.urgent !== false; say(x, x.urgent ? "пометил срочным" : "снял срочность", true); }
      if (f.do === "close") { if (f.line) say(x, f.line); say(x, `закрыл: ${f.outcome === "done" ? "сделано" : "снято"}`, true); over(f.outcome as "done" | "dropped", f.outcome === "done" ? `подтвердил человек ${c.ME}` : undefined); }
      if (f.do === "add") {
        if (f.line) say(x, f.line);
        if (f.in) x.term = { at: now + termMs(f.in), or: f.or! };
        else if (asks && f.line) over("done", `ответил человек ${c.ME}`);
      }
      return { id: x.id, state: x.state, board: x.board };
    },
    "board.get": (f: InputOf<typeof boardGet>): OutputOf<typeof boardGet> => {
      if (f.ticket !== undefined) {
        const ticket = tickets.find((x) => x.id === f.ticket);
        if (!ticket) throw new Refusal("no_ticket", `тикета ${f.ticket} нет`);
        const { pieces, due, ...more } = wide(ticket);
        return { ticket: { ...ticket, ...more, ...piecesOf(ticket), ...(PARTS[ticket.id] ? { pieces } : {}), by: ticket.by, gist: ticket.gist, due } };
      }
      // как у служб: проект без своего определения — на встроенном
      if (f.project !== WORKSHOP_PROJECT) return { boards: [{ name: HUMAN, title: "Задачи", about: "Работа проекта", owner: HUMAN, tickets: [], closed: {} }] };
      // как у служб: доски — в порядке определения, открытые тикеты — срочные впереди, потом старшие
      const open = tickets.filter((x) => x.state !== "closed").sort((a, b) => Number(!!b.urgent) - Number(!!a.urgent) || a.since - b.since);
      const boards: WsBoard[] = Object.entries(def.boards).filter(([name]) => f.board === undefined || name === f.board).map(([name, b]) => {
        const closed: WsBoard["closed"] = {};
        for (const x of tickets) if (x.board === name && x.outcome) closed[x.outcome] = (closed[x.outcome] ?? 0) + 1;
        const mine = tickets.filter((x) => x.board === name), asked = open.filter((x) => x.board === name);
        if (f.find !== undefined) return { name, ...b, tickets: [...asked, ...mine.filter((x) => x.state === "closed")].filter((x) => hasWords(`${x.title} ${x.gist} ${x.id.split("-").at(-1)}`, f.find!.replaceAll(`${WORKSHOP_PROJECT}-`, ""))).map(wide), closed };
        return f.full ? { name, ...b, tickets: asked.map(wide), closed, ended: mine.filter((x) => x.state === "closed").sort((a, z) => z.moved - a.moved).map(wide) } : { name, ...b, tickets: asked.map(row), closed };
      });
      // дела за сутки называет служба: только у чтения всех досок, крупные первыми
      const size = (x: (typeof tickets)[number]) => wide(x).pieces?.all?.length ?? 0, parts = new Set(tickets.flatMap((x) => wide(x).pieces?.all ?? [])), late = Date.now() - DAY * MIN;
      const over = tickets.filter((x) => x.outcome === "done" && x.moved > late && size(x) && !parts.has(x.id)).sort((a, b) => size(b) - size(a) || b.moved - a.moved).map((x) => ({ id: x.id, at: x.moved }));
      return { boards, ...(paused ? { paused } : {}), ...(f.board === undefined && f.find === undefined ? { over, ...(f.full ? { usual: [6, 26, 83, 133].map((h) => h * 60 * MIN) } : {}), made: Math.max(...tickets.filter((x) => x.outcome === "done" && def.boards[x.board]!.owner !== HUMAN).map((x) => x.moved)) } : {}) };
    },
  };
}
