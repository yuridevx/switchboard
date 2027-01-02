// Договор работы проекта: что у неё общего, какой бы ни была модель — мастерская или Верфь. Словарь документов (виды, места, теги, готовые просьбы) живёт в
// применённом определении; модель проекта — у службы «Работа»: она отдаёт вопрос машины и страницы той модели, что у проекта.
import { Callsign, MachineAddr, Name, Person, request, z } from "../define.ts";
import { CALL_MS } from "../frame.ts";
import { Serial } from "../wire.ts";
import { Goal } from "./book.ts";
import { MEMORY_WRITERS } from "./models.ts";
import { SecretName } from "./secrets.ts";
import { WordAt } from "./talk.ts";

/* ===== Общие формы определений ===== */

/** Срок словами: число и единица — s, m, h или d. */
export const Term = z.string().regex(/^[1-9]\d*[smhd]$/, "срок вида 90s, 20m, 2h или 3d");
const UNIT: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
/** Срок в миллисекундах. */
export const termMs = (t: string): number => Number(t.slice(0, -1)) * UNIT[t.at(-1)!]!;

/** Предел команды: она идёт одним запросом к машине, остаток предела запроса — на доставку и запись. */
export const COMMAND_MS = CALL_MS - 30_000;
/** Команда на машине без модели: bash (на Windows — Git Bash, как у инструмента Bash сессии), её машина at, предел for и папка cwd — без неё
 *  домашняя. Код выхода 0 — «да»; код CHECK_EARLY — «рано»: данных мало, судить нечего; иначе — «нет». */
export const Command = z.strictObject({ at: MachineAddr, run: z.string().min(1), for: Term.refine((t) => termMs(t) <= COMMAND_MS, `предел команды — не больше ${COMMAND_MS / 1000}s`), cwd: z.string().min(1).optional() });
export type Command = z.infer<typeof Command>;
export const CHECK_EARLY = 75;
/** Сколько знаков вывода команды идёт в работу: конец вывода. */
const CHECK_OUT = 4000;
/** Подстановка в команду: {имя} — значение. */
export const fill = (text: string, vars: Record<string, string>): string => Object.entries(vars).reduce((t, [k, v]) => t.replaceAll(`{${k}}`, v), text);
/** Запуск команды — поля запроса shell.run её машине. */
export function checkRun(c: Command) {
  const sec = termMs(c.for) / 1000;
  return { to: c.at, shell: "bash" as const, script: c.run, timeout: sec, wait: sec + 10, ...(c.cwd ? { cwd: c.cwd } : {}) };
}
/** Исход команды по снимку её запуска: pass — «да», text — конец вывода; early — «рано»; fail — слова для работы: чем кончилась и конец вывода. */
export function checkOutcome(c: Pick<Command, "run" | "for">, r: { state: string; code?: number; out?: string }): { word: "pass" | "early" | "fail"; text: string } {
  const out = (r.out ?? "").slice(-CHECK_OUT).trim();
  if (r.state === "done" && r.code === 0) return { word: "pass", text: out };
  return { word: r.code === CHECK_EARLY ? "early" : "fail", text: `проверка «${c.run}» не прошла: ${r.state === "failed" ? `код ${r.code}` : r.state === "timeout" ? `не уложилась в ${c.for}` : r.state}${out ? "\n" + out : ""}` };
}
/** Подключение к базе: вид один — ClickHouse; url — адрес его входа HTTP, key — имя секрета проекта с паролем
 *  пользователя: в файле пароля нет. */
export const ConnectionDef = z.strictObject({ kind: z.literal("clickhouse"), url: z.url(), user: z.string().min(1), key: SecretName });
/** Число книги метрик: имя, одна мера, цель и расписание. Мера — запрос к подключению from
 *  (query — путь файла запроса от папки определения;
 *  первая колонка первой строки ответа — значение, пустой ответ и NULL — «рано») либо команда на машине (check: первое слово первой
 *  строки вывода — значение, код 75 — «рано»; вывод — оба потока по порядку: нужен чистый — ошибки уводит сама команда, 2>файл). main — главное число: его называет владелец
 *  и в чтении книги оно стоит первым. params — параметры запроса: {имя:Тип} в его тексте. */
export const MeasureDef = z.strictObject({
  title: z.string().min(1), from: Name.optional(), query: z.string().min(1).optional(), params: z.record(Name, z.string()).optional(),
  check: Command.optional(), goal: Goal, every: Term, main: z.literal(true).optional(),
});
export type MeasureDef = z.infer<typeof MeasureDef>;
/** Проверка проекта: команда на машине, чьё «да» (код выхода 0) — факт «сделано» у тикета со ссылкой check:имя. title — имя для людей.
 *  В run подставляются {id} — номер тикета и {holder} — позывной держателя. Команду называет определение проекта, а не автор тикета:
 *  слово сессии фактом не становится. every — расписание: открытый тикет со ссылкой система спрашивает сама:
 *  код 0 — «да», тикет закрыт; код 75 — «рано», молча; иначе «нет» — сразу после «рано» это круг: строка в тикет и побудка держателю. */
export const CheckDef = Command.extend({ title: z.string().min(1), every: Term.optional() });
export type CheckDef = z.infer<typeof CheckDef>;
/** Команда срока: идёт на машине держателя, в его папке, раз в every. Код 0 — час пришёл раньше, 75 — «рано», спросят снова; другой — команда
 *  сломана, и об этом держателю тоже говорят сразу. */
export const WsWhen = CheckDef.omit({ at: true, cwd: true, title: true }).extend({ every: Term.refine((t) => termMs(t) >= 60_000, "спрашивают не чаще раза в минуту: every от 1m") });
export type WsWhen = z.infer<typeof WsWhen>;
/** Ссылка тикета на проверку проекта. */
export const checkLink = (name: string): string => `check:${name}`;

/** Вид документа — слово устава проекта: имя, слово для людей (title — много, one — один), что это за вид (about) .
 *  Срезы и правила мест — такие же виды: платформа не знает ни одного вида по имени. */
export const KindDef = z.strictObject({
  name: Name, title: z.string().min(1), one: z.string().optional(), about: z.string().optional(),
});
export type KindDef = z.infer<typeof KindDef>;
/** Место в дереве проекта: путь (fight/dodge), имя и одна строка, что это. На места ссылаются документы. owner — роль, которая за место отвечает:
 *  ей человек пишет о нём с карты; у места карты (map) это хозяин самой карты. Не назван — «никто не отвечает»: у места выше его не берут. */
export const PlaceDef = z.strictObject({ path: z.string().min(1), title: z.string().min(1), about: z.string().optional(), owner: Name.optional() });
export type PlaceDef = z.infer<typeof PlaceDef>;
/** Стоит ли место chain над местом from: место проекта (system/sessions), лист в нём (.archive) и лист в листе (~keep) — одним адресом. Пустое — над всеми. */
export const isAbove = (chain: string, from: string): boolean => from !== chain && from.startsWith(chain) && (!chain || /[/.~]/.test(from[chain.length]!));
/** Тег проекта — словарь устава: имя (им помечают документы и его выбирает сессия), слово для людей и одна строка, что он значит.
 *  Записи тега стоят в индексе сессии с этим тегом; запись, нужная каждой
 *  сессии, тегов не несёт. */
export const TagDef = z.strictObject({ name: z.string().min(1), title: z.string().optional(), about: z.string().optional() });
export type TagDef = z.infer<typeof TagDef>;

/** Окно сжатия разговора, токены. */
export const CompactAt = z.number().int().min(200_000).max(1_000_000);
/** Что в определении проекта от модели его работы не зависит: кого звать, проверки, подключения и словарь документов — виды, готовые просьбы, кто
 *  пишет память, текст непрерывного режима, окно сжатия. */
export const ProjectDef = {
  project: Name,
  /** кого звать, когда ждут человека; не назван — всех участников проекта */
  call: z.array(Person).optional(),
  /** проверки проекта: на них ссылаются по имени (check:имя) — «да» проверки и есть факт «сделано» */
  checks: z.record(Name, CheckDef).default({}),
  connections: z.record(Name, ConnectionDef).default({}),
  kinds: z.array(KindDef).default([]),
  /** карта проекта: место, чьи части — её области; пустая строка — области — верхние места, но хозяина такой карте не назвать; не названо — карты у проекта нет */
  map: z.string().optional(),
  /** готовые просьбы человеку на экране «Документы» */
  asks: z.array(z.string()).default([]),
  /** кто пишет память проекта: строка — слова семейства модели («gpt astra», «neon»), версия не важна; модель, не подошедшая ни одной
   *  строке, память читает. Не назван — список флота */
  writers: z.array(z.string().min(1)).default(MEMORY_WRITERS),
  /** текст непрерывного режима для сессий проекта — путь файла .md от папки определения; {till} в нём — срок режима, {sheet} — файл сводки.
   *  Не назван — текст флота */
  persist: z.string().min(1).optional(),
  /** окно, по которому сжимаются разговоры сессий Claude Code проекта, токены: само сжатие — на 33 тысячи раньше. Уже окна модели, чаще сжатие.
   *  Не названо — по окну модели. Новый процесс берёт его при запуске, живой работает на прежнем */
  compact: CompactAt.optional(),
};

/* ===== Словарь и работа проекта ===== */

/** Словарь документов проекта — из его определения; у встроенного он пуст. */
export const Dictionary = z.object({ kinds: z.array(KindDef), places: z.array(PlaceDef), tags: z.array(TagDef), asks: z.array(z.string()),
  /** кто пишет память проекта — строки-семейства из определения мастерской; не названы — список флота */
  writers: z.array(z.string()).default(MEMORY_WRITERS),
  /** текст непрерывного режима проекта; своего нет — поля нет: действует текст флота */
  persist: z.string().optional(),
  /** окно, по которому сжимаются разговоры сессий Claude Code проекта, токены; не названо — окно модели */
  compact: z.number().optional(),
  /** окна постоянных сессий проекта, имя → токены: своё сильнее общего, и у agy тоже */
  windows: z.record(z.string(), z.number()).optional(),
  /** место карты проекта; карты нет — поля нет */
  map: z.string().optional(),
  /** проект на Верфи; на мастерской поля нет */
  yard: z.literal(true).optional() });
export type Dictionary = z.infer<typeof Dictionary>;

/** Словарь документов проекта для машины и страницы — из применённого определения мастерской.
 *  project — номер проекта (сессии не нужен). Право — участник проекта, как у чтения его документов. */
export const workDictionary = request("work.dictionary", {
  owner: "work", target: "service", reads: true, uses: ["fleet", "workshop", "yard"],
  input: z.object({ project: z.string().optional() }),
  output: Dictionary,
});
/** Ход сессии кончается, или она ушла (gone — почему): что с работой в её руках. Спрашивает машина сессии; serial — её постоянный номер: у убранной позывного в
 *  картине уже нет; background — ход кончается, а фоновая работа идёт. words — ход вернуть с этими словами: задача без решения. */
export const workTurn = request("work.turn", {
  owner: "work", target: "service", machineOnly: true,
  input: z.object({ project: z.string(), serial: Serial, gone: z.string().min(1).optional(), background: z.boolean().optional() }), output: z.object({ words: z.string().optional() }),
});
/** Первая задача дочери — поручением от открывшей её сессии asker: ответ вернётся с этим номером. */
export const workGive = request("work.give", {
  owner: "work", target: "service", machineOnly: true,
  input: z.object({ project: z.string(), to: Callsign, asker: Callsign, title: z.string().min(1), text: z.string(), word: WordAt.optional() }), output: z.object({ id: z.string() }),
});
/** Что числится за сессией, которая убирает себя: how — как это сдать. staff — её открыла сама модель: такой сдавать нечего, уходит она без сверки. */
export const workOwes = request("work.owes", {
  owner: "work", target: "service", machineOnly: true, reads: true,
  input: z.object({ project: z.string(), serial: Serial }), output: z.object({ staff: z.boolean().optional(), held: z.array(z.object({ id: z.string(), title: z.string(), how: z.string() })) }),
});
