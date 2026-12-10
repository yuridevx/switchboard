// Мок флота — «Мастерская»: проект «Бот» переключён на мастерскую. Доски с тикетами во всех состояниях и исходах, панель работы,
// книга метрик с числом вне цели и мерой, которая не ответила, подключения к базам. Только чтение: страница ничего не меняет.
import { Refusal, type Workshop, type WsRow, type WsTicket } from "@sb/protocol";
import type { MockCtx } from "./screens.ts";

type H = Record<string, (f: any) => unknown>;
const MIN = 60_000, HOUR = 60 * MIN;
export const WORKSHOP_PROJECT = "bot";

export function workshopHandlers(c: MockCtx): H {
  const { T } = c;
  const at = (minAgo: number) => T - minAgo * MIN;
  const M = "@server";
  const t = (id: number, board: string, title: string, state: WsRow["state"], minAgo: number, r: Partial<WsTicket> = {}): WsTicket => ({
    id: `bot-${id}`, board, title, state, moved: at(minAgo), gist: "", ready: "", lines: [], machine: "", links: [], ...r,
  });
  const tickets: WsTicket[] = [
    t(41, "human", "Перекач +4 уровня перед Геонором — оставить или снять?", "free", 95, {
      gist: "Герои приходят к Геонору на 4 уровня выше зоны: бой короче, но акт дольше на 39 минут.",
      ready: "ваше слово: оставить, снять или назвать цель добора",
      lines: [{ at: at(95), by: `route-owner${M}`, text: "вопрос владельцу: добор опыта держит акт; число «в акт 2 дошли» — 35 из 50" }],
      machine: "Запрос меры: numbers/route-xp.sql\nВыборка: 50 героев, 24 ч до 13:30 UTC\nВарианты: оставить (+39 мин на попытку), снять (смертей у Геонора +9 %), цель «уровень зоны +2».",
    }),
    t(52, "problems", "Бот стоит у двери арены", "taken", 48, {
      holder: `move-owner${M}`, waits: "запрос на слияние #612",
      gist: "За сутки бот 14 раз стоял у закрытой двери арены дольше минуты.",
      ready: "застреваний у двери за сутки — 0",
      lines: [
        { at: at(124), by: `judge-path${M}`, text: "нашёл: 14 остановок у двери арены, все — после смерти героя" },
        { at: at(118), by: `judge-route${M}`, text: "то же у меня: ещё 3 случая на Валах поместья" },
        { at: at(108), by: `move-owner${M}`, text: "взял: дверь не входит в путь, пока арена запечатана", sys: false },
        { at: at(48), by: "система", text: "запрос на слияние #612 открыт, проверки идут", sys: true },
      ],
      links: ["запрос на слияние #612", "число «остановки у двери»"],
      machine: "Журнал: route_seg_w, zone G1_8, 14 строк stuck>60s\nПуть: дверь арены помечена непроходимой до события arena_open — событие приходит раньше смены клетки.\nПравка: bot/Falcon.Move/Doors.cs, сцена door-sealed-01.",
    }),
    t(57, "problems", "Выстрелы в стену на Валах поместья", "taken", 22, {
      holder: `coder-2${M}`, gist: "2,2 % выстрелов уходят в стену: линия огня считается без дверей арены.", ready: "выстрелов сквозь стену — около 0",
      lines: [{ at: at(70), by: `judge-crowd${M}`, text: "нашёл: ≈140 выстрелов в стену за полчаса" }, { at: at(22), by: `coder-2${M}`, text: "взял" }],
      machine: "verify/journal/fight/shot-wall.sql — 2,18 %",
    }),
    t(58, "problems", "Пёс Ферм не падает: бой дольше четырёх минут", "free", 12, {
      urgent: true, gist: "Четыре боя из семи с псом Ферм идут дольше четырёх минут; героиня умирает в двух.", ready: "побед над псом — 90 % на 10 боях",
      lines: [{ at: at(12), by: `judge-boss${M}`, text: "нашёл: 7 боёв, 2 смерти, урон 26–55 в секунду" }], machine: "boss_fight: Vargir, 7 строк",
    }),
    t(59, "problems", "Сундук открывается повторным заходом", "free", 206, {
      gist: "21 % сундуков бот открывает со второго захода: первый раз уходит, не дождавшись лута.", ready: "повторных заходов — не больше 5 %",
      lines: [{ at: at(206), by: `judge-town${M}`, text: "нашёл: 21 % повторных заходов за сутки" }], machine: "",
    }),
    t(60, "perf", "Смертей в час: 8,6 при пороге 7,7", "taken", 31, {
      holder: `crowd-owner${M}`, count: 3, waits: "число «смертей в час»",
      gist: "Смертей в час в худшей зоне — 8,6 при пороге 7,7 (Деревня Огама).", ready: "смертей в час ≤ 7,7",
      lines: [
        { at: at(92), by: "книга метрик", text: "число ушло от цели: 7,4 → 8,1", sys: true },
        { at: at(61), by: "книга метрик", text: "8,1 → 8,6", sys: true },
        { at: at(55), by: `crowd-owner${M}`, text: "взял: рост — после правки выбора цели, смотрю стаи" },
        { at: at(31), by: "книга метрик", text: "8,6 → 8,6", sys: true },
      ],
      links: ["число «смертей в час»"], machine: "tools/numbers.mjs crowd-deaths — худшая зона фермы за 24 ч",
    }),
    t(61, "perf", "Окна играют 68 % при цели 100 %", "free", 44, {
      count: 2, gist: "Окна фермы играли 68 % времени за два часа.", ready: "окна играют ≥ 95 %",
      lines: [{ at: at(74), by: "книга метрик", text: "число ушло от цели: 97 % → 81 %", sys: true }, { at: at(44), by: "книга метрик", text: "81 % → 68 %", sys: true }], machine: "",
    }),
    t(49, "problems", "Кувырок в стену у Лахланна", "closed", 160, {
      outcome: "done", fact: "число: попаданий при кувырке 38 → 9 из 44", gist: "Кувырок «вдоль навстречу» ведёт в стену арены.", ready: "попаданий при кувырке — вдвое меньше",
      lines: [
        { at: at(410), by: `judge-boss${M}`, text: "нашёл: 38 из 44 попаданий — при кувырке" },
        { at: at(402), by: `fight-owner${M}`, text: "взял" },
        { at: at(250), by: "система", text: "запрос на слияние #604 слит", sys: true },
        { at: at(160), by: "книга метрик", text: "число 38 → 9 из 44 — условие выполнено", sys: true },
      ], machine: "",
    }),
    t(50, "problems", "Мельник: урона нет", "closed", 300, { outcome: "dup", fact: "слит с bot-44", lines: [{ at: at(300), by: `fight-owner${M}`, text: "слил с bot-44: та же причина" }] }),
    t(51, "problems", "Тревога: сборка не дошла до окна 3", "closed", 280, { outcome: "false", fact: "окно обновилось через 4 мин", lines: [{ at: at(280), by: `build${M}`, text: "ложная тревога: окно взяло сборку следующим тактом" }] }),
    t(47, "problems", "Вернуть обход луж на Речном берегу", "closed", 500, { outcome: "dropped", fact: "снял хозяин движения", lines: [{ at: at(500), by: `move-owner${M}`, text: "снято: лужи урона не дают, 0 потерь за сутки" }] }),
  ];
  const row = ({ gist: _g, ready: _r, lines: _l, fact: _f, machine: _m, links: _k, ...r }: WsTicket): WsRow => r;
  const board = (name: string, title: string, about: string, owner: string) => {
    const own = tickets.filter((x) => x.board === name);
    const closed: Record<string, number> = {};
    for (const x of own) if (x.outcome) closed[x.outcome] = (closed[x.outcome] ?? 0) + 1;
    return { name, title, about, owner, tickets: own.filter((x) => x.state !== "closed").map(row), closed };
  };
  const held = (call: string) => tickets.filter((x) => x.holder === call && x.state === "taken").map((x) => x.id);
  const shop: Workshop = {
    project: WORKSHOP_PROJECT, repo: "example/sb-bot", commit: "4c1e9ab72d0f", at: T - 3 * HOUR,
    roles: [
      { name: "move-owner", title: "Хозяин движения", duties: "Число «время впустую»; доска проблем не стареет", boards: ["problems", "perf"], tags: ["бот", "движение"], model: "claude-opus-5-5", size: 1, memory: true, wake: { every: "30m", pr: true, hook: true, numbers: ["idle-share", "urgent-free"] } },
      { name: "crowd-owner", title: "Хозяин боя с толпой", duties: "Атака в толпе и смертей в час", boards: ["problems", "perf"], tags: ["бот", "бой"], model: "claude-opus-5-5", size: 1, memory: true, wake: { every: "30m", pr: true, numbers: ["crowd-deaths"] } },
      { name: "coder", title: "Кодер", duties: "Берёт тикеты кода с доски проблем, доводит до слияния", boards: ["problems"], tags: ["бот"], model: "claude-fable-5-2", size: 2, memory: true, wake: { every: "15m", pr: true } },
      { name: "judge-path", title: "Судья пути", duties: "Смотрит журнал игры, постит беды движения", boards: ["problems"], tags: ["судья", "мера"], model: "gemini-4-neon-high", size: 1, memory: false, wake: { every: "1h", numbers: ["door-stuck"] } },
      { name: "build", title: "Хозяин сборки", duties: "Окна играют; правка доходит до игры", boards: ["perf"], tags: ["бот", "сборка"], model: "claude-opus-5-5", size: 1, memory: true, wake: { every: "20m", hook: true, numbers: ["windows-play"] } },
    ],
    boards: [
      board("human", "Ждёт вас", "Вопросы и решения человеку", "человек"),
      board("problems", "Проблемы", "Что болит: симптом, где, сколько раз", "move-owner"),
      board("perf", "Перформанс", "Числа книги, ушедшие от цели", "crowd-owner"),
    ],
    workers: [
      { role: "move-owner", callsign: `move-owner${M}`, state: "idle", now: "жду проверок запроса #612 по двери арены", nowAt: at(46), tickets: held(`move-owner${M}`) },
      { role: "crowd-owner", callsign: `crowd-owner${M}`, state: "busy", now: "сверяю стаи Деревни Огама по сборкам до и после правки цели", nowAt: at(9), tickets: held(`crowd-owner${M}`) },
      { role: "coder", callsign: `coder${M}`, state: "idle", now: "тикетов нет", nowAt: at(140), tickets: [] },
      { role: "coder", callsign: `coder-2${M}`, state: "busy", now: "чиню линию огня через двери арены", nowAt: at(20), tickets: held(`coder-2${M}`) },
      { role: "judge-path", callsign: `judge-path${M}`, state: "stopped", now: "разбор остановок у двери сдан на доску", nowAt: at(120), tickets: [] },
      { role: "build", tickets: [] },
    ],
    numbers: [
      { name: "crowd-attack", title: "Атака в толпе, худшая зона", owner: "crowd-owner", from: "журнал игры", goal: "≥ 60 %", value: "71 %", was: "69 %", ok: true, at: at(12), wakes: [] },
      { name: "crowd-deaths", title: "Смертей в час, худшая зона", owner: "crowd-owner", from: "журнал игры", goal: "≤ 7,7", value: "8,6", was: "7,4", ok: false, at: at(12), wakes: ["crowd-owner"], ticket: "bot-60" },
      { name: "door-stuck", title: "Остановки у двери арены за сутки", owner: "move-owner", from: "журнал игры", goal: "= 0", value: "14", was: "11", ok: false, at: at(12), wakes: ["judge-path"], ticket: "bot-52" },
      { name: "idle-share", title: "Время впустую", owner: "move-owner", from: "журнал игры", goal: "≤ 10 %", value: "9 %", was: "25 %", ok: true, at: at(12), wakes: ["move-owner"] },
      { name: "windows-play", title: "Окна играют", owner: "build", from: "журнал игры", goal: "≥ 95 %", value: "68 %", was: "97 %", ok: false, at: at(42), wakes: ["build"], ticket: "bot-61" },
      { name: "urgent-free", title: "Срочные без хозяина на доске проблем", owner: "move-owner", from: "история флота", goal: "= 0", value: "1", was: "0", ok: false, at: at(1), wakes: ["move-owner"] },
      { name: "take-time", title: "Свободен → взят, медиана", owner: "move-owner", from: "история флота", goal: "≤ 30 мин", value: "18 мин", was: "21 мин", ok: true, at: at(12), wakes: [] },
      { name: "route-xp", title: "В акт 2 дошли", owner: "move-owner", from: "журнал игры", goal: "100 %", value: "70 %", was: "70 %", late: true, at: at(190), wakes: [] },
    ],
    bases: [
      { name: "журнал игры", kind: "ClickHouse", host: "ch.example", user: "falcon_r", ok: true, at: at(1), numbers: 6 },
      { name: "история флота", kind: "ClickHouse", host: "ch.example", user: "bot_history", ok: true, at: at(1), numbers: 2 },
    ],
  };
  return {
    "workshop.get": (f: { project?: string }) => {
      if (!f.project) return { projects: [WORKSHOP_PROJECT] };
      if (f.project !== WORKSHOP_PROJECT) throw new Refusal("no_workshop", "проект — фабрика");
      return { workshop: shop };
    },
    "workshop.ticket": (f: { ticket: string }) => {
      const x = tickets.find((y) => y.id === f.ticket);
      if (!x) throw new Refusal("no_ticket", "такого тикета нет");
      return { ticket: x };
    },
  };
}
