// Договор «Фабрики»: тикет — единица работы флота; работа кончается вердиктом; служба отдаёт тикет сессии запросом «дать работу».
// Определение проекта — файл factory.json в репозитории ролей: посты, правила входа — то, что заводит тикеты само, — и циклы работ.
import { Callsign, MachineAddr, Name, Person, request, z } from "../define.ts";
import { CALL_MS } from "../frame.ts";
import { ProjectSystem } from "./fleet.ts";
import { FileIn, Spec } from "./session.ts";

/** Адрес службы «Фабрика»: от него сессия получает тикет. */
export const FACTORY = ".factory";
/** Имя файла определения — одно для всех проектов: в корне репозитория ролей или в папке кусочка. */
export const FACTORY_FILE = "factory.json";

/** Вердикт тикету в работе: done — сдал, тикет закрыт; back — вернул с замечанием; stop — нужен человек. */
export const Verdict = z.enum(["done", "back", "stop"]);
export type Verdict = z.infer<typeof Verdict>;
/** Состояние тикета: ready — в очереди (без исполнителя — бэклог); work — у сессии; wait — спит: ждёт названных тикетов или своего срока; stop — встал с причиной; done — закрыт. */
export const TicketState = z.enum(["ready", "work", "wait", "stop", "done"]);
export type TicketState = z.infer<typeof TicketState>;
/** Срок словами: число и единица — s, m, h или d. */
export const Term = z.string().regex(/^[1-9]\d*[smhd]$/, "срок вида 90s, 20m, 2h или 3d");
const UNIT: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
/** Срок в миллисекундах. */
export const termMs = (t: string): number => Number(t.slice(0, -1)) * UNIT[t.at(-1)!]!;

/* ===== Определение проекта ===== */

/** Проверка-скрипт: команда bash (на Windows — Git Bash, как у инструмента Bash сессии) и её предел. Код выхода 0 — хорошо; иначе вывод идёт в работу. */
export const Check = z.strictObject({ run: z.string().min(1), for: Term });
export type Check = z.infer<typeof Check>;
/** Сколько знаков вывода проверки идёт в работу: конец вывода. */
const CHECK_OUT = 4000;
/** Подстановка определения в текст и команду: {имя} — значение; у тикета {id} — его номер. */
export const fill = (text: string, vars: Record<string, string>): string => Object.entries(vars).reduce((t, [k, v]) => t.replaceAll(`{${k}}`, v), text);
/** Запуск проверки — поля запроса shell.run машине to: команда bash, предел работы — срок проверки; cwd — папка, без неё домашняя. */
export function checkRun(c: { run: string; for: string }, to: string, cwd?: string) {
  const sec = termMs(c.for) / 1000;
  return { to, shell: "bash" as const, script: c.run, timeout: sec, wait: sec + 10, ...(cwd ? { cwd } : {}) };
}
/** Исход проверки по снимку её запуска: прошла — код выхода 0; иначе слова для работы — чем кончилась и конец вывода. */
export function checkOutcome(c: { run: string; for: string }, r: { state: string; code?: number; out?: string }): { good: true } | { good: false; text: string } {
  if (r.state === "done" && r.code === 0) return { good: true };
  const out = (r.out ?? "").slice(-CHECK_OUT).trim();
  return { good: false, text: `проверка «${c.run}» не прошла: ${r.state === "failed" ? `код ${r.code}` : r.state === "timeout" ? `не уложилась в ${c.for}` : r.state}${out ? "\n" + out : ""}` };
}
/** Код выхода меры «рано»: данных мало, судить нечего. Его знают только мера темы и этап-проверка цикла: у проверки поста перед «сдал» и
 *  у проверки обычного правила входа он — «не прошла». */
export const CHECK_EARLY = 75;
/** Исход меры по снимку её запуска: pass — код 0, text — конец вывода: число с основанием; early — код «рано»; fail — слова для работы. */
export function measureOutcome(c: { run: string; for: string }, r: { state: string; code?: number; out?: string }): { word: "pass" | "early" | "fail"; text: string } {
  const o = checkOutcome(c, r);
  if (o.good) return { word: "pass", text: (r.out ?? "").slice(-CHECK_OUT).trim() };
  return { word: r.code === CHECK_EARLY ? "early" : "fail", text: o.text };
}
/** Пост — очередь роли и её постоянные сессии: машина, папка, провайдер, модель, роль и срок одного тикета. size — сколько сессий берут
 *  тикеты из одной очереди (нет — одна); свободная берёт срочный, потом старший. check — проверка «сдал»: её запускает машина сессии
 *  перед вердиктом, {id} в команде — номер тикета. context — что с разговором сессии на границе тикетов: keep (нет — оно) — продолжается;
 *  thread — продолжается, пока у тикетов один предмет (key), перед другим начинается заново, а тикеты одного предмета идут одной сессии по
 *  очереди; fresh — заново перед каждым тикетом. givers — посты, чьи сессии вправе давать этому посту работу; нет — любой.
 *  lineRoot — корень линий поста: путь места из places. Линия — место прямо под корнем, дорожка — всё, что в ключе ниже линии: тикет
 *  такому посту несёт key вида корень/линия или корень/линия/дорожка; нет — ключ свободный.
 *  tags — теги проекта у сессий поста: по ним сессия получает закреплённое, заметки и индекс документов.
 *  memory — сессии поста работают на памяти проекта (папка в git) вместо кусочков и документов: ключ memory их документа. */
export const Context = z.enum(["keep", "thread", "fresh"]);
export type Context = z.infer<typeof Context>;
/** Чем открыть сессию: машина, папка, ключ аккаунтов, модель, кусочки профиля, теги проекта, заголовок и память проекта вместо кусочков
 *  (memory). Форма одна — её расширяют пост фабрики и роль мастерской; документ сессии по ней строит openSpec. */
export const Opener = z.strictObject({
  title: z.string().optional(), at: MachineAddr, cwd: z.string().min(1), key: z.string().min(1), model: z.string().min(1), pieces: z.array(z.string()).optional(), tags: z.array(z.string()).optional(), memory: z.boolean().optional(),
});
export type Opener = z.infer<typeof Opener>;
/** Документ сессии name проекта project по форме «чем открыть»: так сессии открывают и фабрика (пост), и мастерская (роль).
 *  memory — сессия на памяти проекта: ключ memory её документа, кусочков она не несёт. */
export const openSpec = (name: string, project: string, o: Opener): Spec => ({
  name, cwd: o.cwd, project, key: o.key, model: o.model, ...(o.pieces && !o.memory ? { pieces: o.pieces } : {}), ...(o.tags ? { tags: o.tags } : {}), ...(o.memory ? { memory: true } : {}), ...(o.title ? { title: o.title } : {}),
});
export const PostDef = Opener.extend({
  for: Term,
  size: z.number().int().min(1).optional(), check: Check.optional(), context: Context.optional(), givers: z.array(Name).min(1).optional(), lineRoot: z.string().min(1).optional(),
  /** репозиторий владелец/имя, куда пост сдаёт работу PR: «сдал» его сессии с «PR #номер» в заметке принимается только при слитом PR */
  pr: z.string().regex(/^[A-Za-z0-9-]+\/[\w.-]+$/).optional(),
});
/** Позывные сессий поста: первая зовётся именем поста, остальные — имя-2, имя-3. Правило одно: службы и экран берут имена отсюда. */
export const postSessions = (name: string, p: { at: string; size?: number }): string[] =>
  Array.from({ length: p.size ?? 1 }, (_, i) => `${i ? `${name}-${i + 1}` : name}@${p.at.slice(1)}`);
export type PostDef = z.infer<typeof PostDef>;
/** Пост, которому принадлежит сессия: имя и определение; сессия не из постов — undefined. */
export function postOf(posts: Record<string, PostDef>, callsign: string): { name: string; post: PostDef } | undefined {
  for (const [name, post] of Object.entries(posts)) if (postSessions(name, post).includes(callsign)) return { name, post };
  return undefined;
}
/** Предел проверки правила входа: она идёт одним запросом к машине, остаток предела запроса — на доставку и запись тикета. */
export const RULE_CHECK_MS = CALL_MS - 30_000;
/** Проверка правила входа: команда bash без модели на названной машине (cwd — папка, без неё домашняя). Код 0 — тихо; иначе вывод — находка. */
export const RuleCheck = z.strictObject({ at: MachineAddr, run: z.string().min(1), for: Term, cwd: z.string().min(1).optional() });
export type RuleCheck = z.infer<typeof RuleCheck>;
/** Событие работы автора, по которому правило заводит проверку: doc — положена версия документа, site — выложен сайт,
 *  done — автор сказал своему тикету «сдал». */
export const RuleWhen = z.enum(["doc", "site", "done"]);
export type RuleWhen = z.infer<typeof RuleWhen>;
/** Фильтр события работы автора: when — какое событие, kinds — виды документа (нет — любые), asks — только версия, которая тронула
 *  секции, ждущие слова человека. Один у правила-проверки фабрики и у будильника работы роли мастерской. */
export type WorkFilter = { when: RuleWhen; kinds?: string[]; asks?: true };
/** Подходит ли событие работы фильтру — правило одно для фабрики и мастерской. */
export const workFits = (f: WorkFilter, e: { when: RuleWhen; kind?: string; asks?: boolean }): boolean =>
  f.when === e.when && (!f.kinds || (e.kind !== undefined && f.kinds.includes(e.kind))) && (!f.asks || !!e.asks);
/** Правило входа — то, что заводит тикеты само. Вход у правила не больше чем один: срок — every («каждые 10m») или cron (строка расписания,
 *  tz — часовой пояс, без него UTC), адрес с секретом (hook: true; адрес выдаёт hook_url) либо событие работы автора (when). По имени
 *  зовётся любое правило — ticket_new {on}. У правила со сроком бывает проверка: тогда тикет заводит только её находка, без неё — каждый срок.
 *  to — пост; key — ключ события (нет — имя правила): пока тикет с этим правилом и ключом открыт, следующее событие дописывается в него заметкой.
 *  Правило с when — проверка работы: его пост — проверяющий (машина, модель и роль — у поста), text — что проверять. Тикет проверки
 *  помнит тикет, который автор держит в работе: замечания лягут туда заметкой, а «сдал» автора ждёт проверяющих. kinds — виды
 *  документов (when: doc), posts — посты автора; нет — любые. asks — правило (when: doc)
 *  смотрит секции, которые ждут слова человека: версия, где ни одна такая не появилась и не изменилась, тикета не даёт. shadow — ответ проверяющего только записывается: автор его не ждёт.
 *  Тема — правило с cycle вместо to: его тикет — работа, которую служба ведёт по этапам названного цикла; исполнитель — у этапа.
 *  У правила ровно одно из to и cycle. Своего ключа события у темы нет: ключ — имя правила, поэтому открытая работа темы одна.
 *  События работы (when) у темы нет. check темы — её мера: команда этапов check: true её цикла; срок такой проверке не обязателен. */
export const RuleDef = z.strictObject({
  name: Name, every: Term.optional(), cron: z.string().min(1).optional(), tz: z.string().min(1).optional(), check: RuleCheck.optional(), hook: z.literal(true).optional(),
  when: RuleWhen.optional(), kinds: z.array(z.string().min(1)).min(1).optional(), posts: z.array(Name).min(1).optional(), asks: z.literal(true).optional(), shadow: z.literal(true).optional(),
  to: z.string().min(1).optional(), cycle: Name.optional(), title: z.string().optional(), text: z.string().optional(), key: z.string().optional(),
});
export type RuleDef = z.infer<typeof RuleDef>;
/** Этап цикла: имя, слово для людей (title), задание исполнителю (text), этап возврата на слово «назад» (back: более ранний этап; нет —
 *  первый) и ровно один исполнитель: post — роль, пост проекта; council — совет: посты и порог голосов «за» (pass); check — проверка
 *  без модели: true — мера темы (check её правила), { at, run, for } — своя команда-шлюз; у последнего этапа — только true.
 *  in и wait — только у этапа-проверки: in — выдержка перед первым запуском и шаг повтора, wait — предел ожидания (только с in, не меньше его). */
export const StageDef = z.strictObject({
  name: Name, title: z.string().optional(), text: z.string().optional(), back: Name.optional(),
  post: Name.optional(), council: z.strictObject({ posts: z.array(Name).min(1), pass: z.number().int().min(1) }).optional(), check: z.union([z.literal(true), RuleCheck]).optional(),
  in: Term.optional(), wait: Term.optional(),
});
export type StageDef = z.infer<typeof StageDef>;
/** Посты, которые ведут этап: роль или члены совета; у этапа-проверки их нет. */
export const stagePosts = (s: StageDef): string[] => (s.post !== undefined ? [s.post] : (s.council?.posts ?? []));
/** Цикл работы: этапы по порядку и предел кругов (rounds) — работа, вернувшаяся больше этого числа раз, встаёт. Последний этап — мера темы. */
export const CycleDef = z.strictObject({ title: z.string().optional(), rounds: z.number().int().min(1), stages: z.array(StageDef).min(1) });
export type CycleDef = z.infer<typeof CycleDef>;
/** Этап возврата на слово «назад»: названный в определении, не назван — первый этап цикла. */
export const stageBack = (cycle: CycleDef, s: StageDef): StageDef => cycle.stages.find((x) => x.name === s.back) ?? cycle.stages[0]!;
/** Куда входит работа темы: срок (schedule) всегда запускает последний этап — меру; событие по имени (name) у темы с мерой-командой
 *  ведёт к первому этапу, у темы с оценкой (последний этап — пост или совет: judged) — к суду, на последний: первый суд и есть «до». */
export const cycleEntry = (cycle: CycleDef): { name: StageDef; schedule: StageDef; judged: boolean } => {
  const last = cycle.stages.at(-1)!, judged = last.check === undefined;
  return { name: judged ? last : cycle.stages[0]!, schedule: last, judged };
};
/** Состояние документа фабрики: слова состояний у каждого вида свои. */
export const EntityState = z.enum(["ok", "bad", "ask", "work", "none"]);
export type EntityState = z.infer<typeof EntityState>;
/** Вид документа фабрики — словарь устава: имя, слово для людей (title — много, one — один), что это за вид (about) и слова
 *  состояний — свои у каждой фабрики. Срезы и правила мест — такие же виды: платформа не знает ни одного вида по имени.
 *  many — документов этого вида сотни (эталоны, случаи): в структуре они не стоят по одному, место показывает их плиткой
 *  и списком, а в оглавление для агента идут числом. once — вид одноразовых документов (срез, разбор): такой документ стоит
 *  в оглавлении для агента, только пока в нём есть закреплённое или предложение. must — схема вида: блоки, которые обязаны
 *  быть на странице документа (name — id блока на странице). skill — документы этого вида — скилы сессий проекта: имя документа —
 *  имя скила, описание документа — описание скила, текст для агента — текст скила; сессии получают их штатным путём Claude Code. */
export const KindDef = z.strictObject({
  name: Name, title: z.string().min(1), one: z.string().optional(), about: z.string().optional(),
  states: z.partialRecord(EntityState, z.string()).optional(), many: z.boolean().optional(), once: z.boolean().optional(), skill: z.boolean().optional(),
  must: z.array(z.strictObject({ name: z.string(), title: z.string() })).optional(),
});
export type KindDef = z.infer<typeof KindDef>;
/** Место в дереве проекта: путь (fight/dodge), имя и одна строка, что это. На места ссылаются документы; тикет стоит в месте,
 *  когда его предмет (key) — путь этого места или места ниже. */
export const PlaceDef = z.strictObject({ path: z.string().min(1), title: z.string().min(1), about: z.string().optional() });
export type PlaceDef = z.infer<typeof PlaceDef>;
/** Тег проекта — словарь устава: имя (им помечают документы и его выбирает сессия), слово для людей и одна строка, что он значит.
 *  Сессия с тегом получает закреплённое его документов в системный промпт и заметки об их изменениях; документы тега стоят в её
 *  индексе. index — документы тега стоят в индексе каждой сессии проекта, и той, что тег не выбирала. */
export const TagDef = z.strictObject({ name: z.string().min(1), title: z.string().optional(), about: z.string().optional(), index: z.boolean().optional() });
export type TagDef = z.infer<typeof TagDef>;
/** Правила, которые зовёт по имени сама платформа. Машина — в проекте сессии, с которой случилось событие: account — вход аккаунта или ключа
 *  провайдера не принят (ключ события — имя аккаунта); model — ответила не та модель, что в документе сессии (ключ — позывной); правила у
 *  проекта нет — событие остаётся строкой журнала машины. Служба «Фабрика»: stop — тикет встал не по слову своей сессии и не по слову
 *  человека (ключ — номер тикета): его разбирает пост этого правила — надзиратель; правила нет — зовут людей проекта.
 *  Служба «Документы»: fixed — закреплённая часть, к которой жизнь надо свести: человек только что закрепил её (свести или
 *  написать проверку) либо проверка или сессия сообщила, что она нарушена (ключ — имя правила: открытый тикет копит такие
 *  события); кто сводит и к какому сроку — у правила; правила нет — событие остаётся строкой журнала документа. */
export const MACHINE_RULES = { account: "account", model: "model", stop: "stop", fixed: "fixed" } as const;
export const FactoryDef = z.strictObject({
  project: Name,
  /** кого звать, когда тикет встал */
  call: z.array(Person).optional(),
  posts: z.record(Name, PostDef).default({}),
  /** правила входа: что заводит тикеты само */
  on: z.array(RuleDef).default([]),
  /** виды документов фабрики: как зовутся, как зовутся их состояния и схема вида — какие блоки обязаны быть на странице */
  kinds: z.array(KindDef).default([]),
  /** места проекта: дерево, по которому лежат документы и работа */
  places: z.array(PlaceDef).default([]),
  /** теги проекта: по ним сессии получают закреплённое, заметки и индекс */
  tags: z.array(TagDef).default([]),
  /** циклы работ: по циклу служба ведёт работу темы — правила входа, которое его называет */
  cycles: z.record(Name, CycleDef).optional(),
  /** готовые просьбы рабочей сессии: что роль умеет показать срезом */
  asks: z.array(z.string()).default([]),
});
export type FactoryDef = z.infer<typeof FactoryDef>;

/* ===== Тикет ===== */

/** Что можно сделать с тикетом: verdict — дать вердикт; resume — вернуть вставший или спящий в очередь; drop — снять; assign — назначить исполнителя. */
export const TicketAct = z.enum(["verdict", "resume", "drop", "assign"]);
export type TicketAct = z.infer<typeof TicketAct>;
export const TicketNote = z.object({ at: z.number(), by: z.string(), verdict: Verdict.optional(), text: z.string() });
export type TicketNote = z.infer<typeof TicketNote>;
export const Ticket = z.object({
  /** номер: проект и порядковое число, poe2-41 */
  id: z.string(), project: z.string(), title: z.string(),
  /** текст — у тикета, названного по номеру: строка списка его не несёт */
  text: z.string().optional(),
  /** исполнитель: пост или позывной сессии; нет — тикет в бэклоге */
  to: z.string().optional(),
  state: TicketState,
  /** сессия, которая ведёт тикет */
  session: Callsign.optional(),
  /** срочный: в очереди стоит впереди старших */
  first: z.boolean().optional(),
  /** тикеты, итога которых он ждёт: спит, пока у каждого нет итога — сдан, снят или встал */
  after: z.array(z.string()).optional(),
  /** тикет, с шага которого этот заведён: его итог ляжет туда заметкой */
  parent: z.string().optional(),
  /** кто создал: человек, сессия или машина */
  by: z.string(),
  /** причина у stop */
  why: z.string().optional(),
  /** встал и ждёт человека: надзиратель (пост правила stop) им не занят. Правило знают службы, страница его не повторяет */
  human: z.boolean().optional(),
  key: z.string().optional(),
  /** у работы темы: этап цикла, на котором она стоит, круг и время входа на этап, мс */
  stage: z.string().optional(), round: z.number().optional(), entered: z.number().optional(),
  /** правило входа, которое завело тикет */
  on: z.string().optional(),
  /** спит до этого момента, мс: рядом с after — предел ожидания */
  start: z.number().optional(),
  /** файлы тикета: содержимое в хранилище флота; сессии они встают в папку, как файлы сообщения */
  files: z.array(FileIn).optional(),
  /** возвратов */
  returns: z.number(),
  since: z.number(), moved: z.number(),
  /** срок работы, мс */
  until: z.number().optional(),
  /** закрыт без работы */
  dropped: z.boolean().optional(),
  /** проверка поста у тикета в работе: её запускает машина сессии перед вердиктом «сдал» */
  check: Check.optional(),
  /** заметки с вердиктами — у тикета, названного по номеру */
  notes: z.array(TicketNote).optional(),
  /** что с тикетом может сделать тот, кто спросил, — у тикета, названного по номеру: правило знают службы, страница его не повторяет */
  acts: z.array(TicketAct).optional(),
});
export type Ticket = z.infer<typeof Ticket>;

/** Замечание проверяющего автору: at — где (секция, блок, файл и строка), text — что не так, что сделать и зачем. */
export const Problem = z.strictObject({ at: z.string().min(1).optional(), text: z.string().min(1) });
export type Problem = z.infer<typeof Problem>;

export const ticketNew = request("ticket.new", {
  owner: "factory", target: "service",
  tool: "Создать тикет — единицу работы с номером, исполнителем и вердиктом. Бери, чтобы дать задачу, которая не потеряется: остановленную сессию тикет поднимет сам, а исход вернётся вердиктом. to — исполнитель: пост проекта (имена — factory_get) либо позывной сессии; нет — тикет ляжет в бэклог. key — предмет тикета: место кода, тема; посту «по предмету» (context: thread в factory_get) он обязателен — тикеты одного предмета идут одной сессии по очереди и в одном разговоре, перед другим предметом разговор начинается заново. Посту с корнем линий (lineRoot в factory_get) key — путь корень/линия или корень/линия/дорожка, линия — место проекта прямо под корнем; иначе отказ bad_input со списком линий. У поста бывают раздающие (givers в factory_get): работу ему дают только их сессии — остальным отказ not_giver, находку отдай раздающему. for — срок работы: 20m, 2h, 1d — нужен только исполнителю-сессии, у поста срок свой. after — номера тикетов, которых этот ждёт: он спит, пока у каждого нет итога (сдан, снят или встал), потом встаёт в очередь — так выдают дело «после того»; уже заведённому тикету ожидания, предмет и исполнителя меняет ticket_set; in — спать до срока: рядом с after это предел ожидания, будит первое. first: true — срочный: встанет в очереди впереди старших. Тикет, заведённый с твоего тикета в работе, помнит его: итог ляжет туда заметкой — опрашивать не нужно. title и text — что сделать и что считать готовым; files — файлы из хранилища флота (их кладёт file_send); project — номер проекта (сессии не нужен: возьмётся её проект). Событие правила входа — on: имя правила проекта (имена — factory_get), с ним только key, text и files: исполнитель и название — у правила; пока тикет с этим правилом и ключом открыт, событие ляжет в него заметкой; правилу, чей пост с корнем линий, key — ровно корень/линия, без дорожки; теме (правило с cycle в factory_get) key не называют: открытая работа темы одна, событие ляжет в неё заметкой; твоё событие без читателя не останется: спящую у исполнителя работу оно будит, работу на этапе-проверке возвращает исполнителю этапа возврата. Ответ: id — номер тикета. Отказы: no_project, no_dest (нет такого исполнителя), no_term (не назван срок), no_session, no_rule (нет такого правила), no_ticket (нет тикета из after), not_giver (посту работу раздают другие — в отказе их имена), bad_input (посту «по предмету» не назван key; посту с корнем линий key не называет линию; событию темы назван key), workshop (проект — мастерская: фабрика новых тикетов не принимает; событие правила у такого проекта — no_rule).",
  example: { to: "coder-move@laptop", for: "2h", title: "Обход не останавливается у поля", text: "Готово: эталон остановки зелёный." },
  input: z.object({
    project: z.string().optional(), to: z.string().optional(), title: z.string().min(1).optional(), text: z.string().optional(), key: z.string().optional(),
    for: Term.optional(), in: Term.optional(), after: z.array(z.string()).min(1).max(20).optional(), first: z.boolean().optional(), on: z.string().optional(), files: z.array(FileIn).optional(),
  }),
  output: z.object({ id: z.string() }),
});

export const ticketList = request("ticket.list", {
  owner: "factory", target: "service",
  tool: "Тикеты проекта. Бери, чтобы увидеть бэклог, работу в ходу и вставшее. Список — короткие строки: номер, название, состояние, исполнитель, кто ведёт, кого ждёт, у работы темы — этап цикла и круг (stage, round); текст, заметки, вердикты и то, что с тикетом можешь сделать ты (acts), — у одного тикета по номеру: ticket. state — ready (очередь и бэклог), work, wait (спит), stop, done; to — исполнитель; session — кто ведёт; key — тикеты этого предмета и всего, что ниже по пути: key линии отдаёт тикеты всех её дорожек — так при входе в линию читают итоги сданного в ней (state: done); project — номер проекта (сессии не нужен). Ответ: tickets, новые первыми, не больше 500 строк; more — сколько строк постарше не вошло: сузь отбор (state, to, key); у stop — why и human: true, если тикет ждёт человека (надзиратель им не занят).",
  example: { state: "stop" }, reads: true,
  input: z.object({ project: z.string().optional(), ticket: z.string().optional(), to: z.string().optional(), state: TicketState.optional(), session: Callsign.optional(), key: z.string().optional() }),
  output: z.object({ tickets: z.array(Ticket), more: z.number().int().positive().optional() }),
});

export const ticketSet = request("ticket.set", {
  owner: "factory", target: "service",
  tool: "Сдать тикет или изменить его. Работа кончается вердиктом: verdict done — сделано; back — вернуть с замечанием; stop — нужен человек. note — заметка к вердикту: что сделано, замечание или вопрос. Тикет проверки (пришёл с on — именем правила, текст называет, что проверить) сдаёшь тем же done: problems — замечания автору, каждое {at — где: секция, блок, файл и строка; text — что не так, что сделать и зачем}; замечаний нет — problems не называй. Тикет-голос совета (название «Голос: …») сдаёшь так же: done без problems — «за», с problems — «против». «Сдал» тикета, чью работу ещё читают проверяющие, принят условно — в ответе state wait: тикет закроется сам, когда они ответят «чисто», и вернётся тебе с замечаниями, если они есть; не согласна с замечанием — сдай снова с пояснением в note. Вердикт тикету в работе даёт только сессия, которая его ведёт, или человек. Ждёшь чужого тикета — усыпи свой: after — номера тикетов; он вернётся тебе, когда у каждого будет итог (сдан, снят или встал), итог придёт заметкой. Ждёшь времени — in: срок (40m, 2h); рядом с after это предел ожидания, будит первое. Пока тикет спит, место свободно. Заметка спящий тикет не будит: её увидят при выдаче — ответ на заметку называет в reads, когда её прочтут; разбудить сейчас — resume: true, можно вместе с note. Закрытый тикет заметку не берёт — отказ closed: заведи новый тикет исполнителю. Тикет не твой — передай: to — другой исполнитель, тикет и заметки те же; спящий тикет остаётся спящим со своими ожиданиями. Работа темы (у тикета stage и round) идёт по этапам цикла: done её исполнителя — следующий этап, у последнего — закрыта; back — этап возврата из определения и круг + 1 (stage — назвать другой, более ранний этап), круг сверх предела цикла — stop; исполнителя и предмет работе не меняют (to и key — отказ): куски отдают дочерними тикетами и спят по after; на этапе-проверке работа спит без исполнителя и ждёт меру, на этапе-совете — голоса постов совета: «за» не меньше порога — вперёд, иначе назад следующим кругом. «Сдал» с «PR #номер» в заметке у поста, который сдаёт работу PR, принят только при слитом PR — иначе отказ not_merged: усыпи тикет до слияния (in). «Сдал» с заметкой, которой ты ещё не видела, один раз вернётся отказом unread с её текстом: учти и сдай снова. note без вердикта — заметка в тикет. first: true — сделать срочным: впереди старших в очереди; false — снять срочность. Тикету в очереди или спящему ожидания ставит и тот, кто вправе назначить ему исполнителя (assign в acts тикета; у поста с раздающими — их сессии и человек): after заменяет список ожиданий целиком, after: [] снимает их — срок пробуждения остаётся, пока не назван новый in; ждать больше нечего и срока нет — тикет сразу в очереди. key — сменить предмет тикета не в работе; посту с корнем линий — по тому же правилу, что в ticket_new. to, key, after, in, first и note задаются одним вызовом: так тикет получает исполнителя вместе со своей зависимостью и ни на миг не стоит в очереди без неё; с verdict, resume и drop они не сочетаются. Человеку и менеджеру: to — назначить исполнителя тикету не в работе; resume: true — вернуть вставший или спящий тикет в очередь; drop: true — снять без работы. Отказы: not_yours (тикет ведёт другая сессия), no_ticket, bad_state (в том числе after или in тикету, чей «сдал» ждёт проверяющих, и key тикету в работе), unread (к тикету пришли заметки), not_merged (PR из заметки сдачи не слит), not_giver (исполнитель — пост, которому работу раздают другие), bad_input (problems — только у «сдал» тикета проверки или голоса совета; to, key или не более ранний stage у работы темы; исполнитель — пост с корнем линий, а key не называет линию; круг ожидания).",
  example: { ticket: "poe2-41", verdict: "done", note: "3 среза, эталоны 12 из 12" },
  input: z.object({ ticket: z.string(), verdict: Verdict.optional(), note: z.string().optional(), problems: z.array(Problem).min(1).max(50).optional(), to: z.string().optional(), for: Term.optional(), resume: z.boolean().optional(), drop: z.boolean().optional(), in: Term.optional(), after: z.array(z.string()).max(20).optional(), first: z.boolean().optional(), key: z.string().min(1).optional(),
    /** этап возврата работы темы — рядом с verdict back */
    stage: Name.optional(),
  }),
  /** reads — у заметки без другой правки: когда её прочтут, по состоянию тикета */
  output: z.object({ id: z.string(), state: TicketState, reads: z.string().optional() }),
});

/* ===== Определение: применить, прочитать, поставить на паузу ===== */

/** Применённое определение проекта: откуда взято и что сейчас идёт. */
export const FactoryState = z.object({
  project: z.string(), repo: z.string(), commit: z.string(), at: z.number(), paused: z.boolean(),
  /** какая система ведёт проект — из записи проекта: у мастерской фабрика стоит, как на паузе */
  system: ProjectSystem, def: FactoryDef,
  /** очередь поста: work — тикетов в работе, ready — в очереди (спящие не в счёт), first — срочных среди них, oldest — сколько ждёт старший в очереди, мс.
   *  lines — у поста с корнем линий, счёт из живых тикетов по каждой линии: work — сессии, которые её ведут, ready — в очереди, wait — спит,
   *  triage — открыт ли тикет правила входа с ключом ровно этой линии (её находки ждут разбора) */
  load: z.record(z.string(), z.object({
    work: z.number(), ready: z.number(), first: z.number(), oldest: z.number().optional(),
    lines: z.record(z.string(), z.object({ work: z.array(Callsign), ready: z.number(), wait: z.number(), triage: z.boolean() })).optional(),
  })),
  /** главный блокер проекта: тикет, итога которого ждёт больше всего спящих; никто никого не ждёт — поля нет */
  blocker: z.object({ id: z.string(), title: z.string(), waiting: z.number() }).optional(),
  /** счёт работ тем по этапам: цикл → этап → сколько открытых работ стоит на нём; считает служба по всем тикетам — список тикетов обрезается.
   *  Этапов без работ в счёте нет */
  stages: z.record(z.string(), z.record(z.string(), z.number())),
  /** непрочитанное: тикет не в работе → сколько в нём заметок сессий и людей, которых исполнитель не читал (у вставшего — всех заметок,
   *  что легли после остановки: события правила, итоги), и сколько ждёт старшая, мс;
   *  не больше 50 тикетов, старшие первыми. Пусто — потерь нет */
  unread: z.record(z.string(), z.object({ notes: z.number(), oldest: z.number() })),
  /** ближайший срок правил входа по времени: имя правила → мс */
  next: z.record(z.string(), z.number()),
});
export type FactoryState = z.infer<typeof FactoryState>;

export const factoryApply = request("factory.apply", {
  owner: "factory", target: "service",
  tool: "Применить определение проекта: службы читают factory.json из репозитория ролей, проверяют файл целиком и применяют. Бери после коммита и push правки определения. project — номер проекта; repo — где лежит файл: репозиторий ролей вида владелец/имя (файл в корне) или кусочек в нём вида владелец/имя/папка (файл в папке кусочка — так один репозиторий ролей держит определения нескольких проектов); репозиторий должен стоять в списке репозиториев флота (Флот → Профили). Ошибка в файле — отказ bad_factory с путём к строке, действует прежнее определение. Ответ: commit, число постов и правил входа, opened — сессии постов, открытые этим применением, closed — сессии постов, которых в определении больше нет (пост убран или size уменьшен): они остановлены, их тикеты вернулись в очередь поста; failed — посты, которые открыть не удалось, с причиной. Проект — мастерская (system в people_list) — отказ workshop.",
  example: { project: "poe2", repo: "home-plab/poe2-v2" },
  input: z.object({ project: z.string(), repo: z.string() }),
  output: z.object({ commit: z.string(), posts: z.number(), rules: z.number(), opened: z.array(Callsign), closed: z.array(Callsign), failed: z.array(z.object({ post: z.string(), why: z.string() })) }),
});

export const factoryGet = request("factory.get", {
  owner: "factory", target: "service",
  tool: "Фабрика проекта: применённое определение (посты, сроки, правила входа), коммит, пауза, очереди постов (load: в работе, в очереди, срочных, сколько ждёт старший; у поста с корнем линий ещё lines — по каждой линии: кто ведёт, сколько в очереди и спит, открыт ли тикет разбора её находок), главный блокер (blocker: тикет, которого ждёт больше всего спящих, — id, title, waiting), счёт работ тем по этапам циклов (stages: цикл → этап → число открытых работ), непрочитанное (unread: тикет не в работе → notes — сколько в нём заметок сессий и людей, которых исполнитель не читал, oldest — сколько ждёт старшая, мс; у вставшего тикета — все заметки после остановки, и события правила тоже; пусто — потерь нет) и ближайшие сроки правил (next). Бери, чтобы узнать имена постов для ticket_new и что сейчас идёт. project — номер проекта (сессии не нужен); без проекта у человека — список проектов, у которых определение применено. system — какая система ведёт проект: у workshop (мастерская) фабрика стоит, как на паузе; меняет project_set. Отказ: no_factory — у проекта определения нет.",
  example: {}, reads: true,
  input: z.object({ project: z.string().optional() }),
  output: z.object({ factory: FactoryState.optional(), projects: z.array(z.object({ project: z.string(), repo: z.string(), commit: z.string(), at: z.number(), paused: z.boolean(), system: ProjectSystem })).optional() }),
});

export const factoryPause = request("factory.pause", {
  owner: "factory", target: "service",
  tool: "Поставить фабрику проекта на паузу или снять с неё. На паузе тикеты не выдаются, правила входа не срабатывают и меры работ на этапах-проверках не запускаются — просроченные идут сразу после снятия паузы; тикеты в работе сдаются как обычно; тикеты и очередь остаются на месте. on: true — пауза, false — снять. project — номер проекта (сессии не нужен).",
  example: { on: true },
  input: z.object({ project: z.string().optional(), on: z.boolean() }),
  output: z.object({ paused: z.boolean() }),
});

/* ===== Вход по адресу с секретом ===== */

/** Адрес правила входа для событий снаружи: POST на него заводит тикет по правилу. Тело — текст события либо JSON {key, text, files: [{name, base64}]}.
 *  Секрет — 32 случайных байта в самом адресе; у служб хранится его хэш. Новый адрес правила отзывает прежний: на отозванный — 410, на чужой — 404. */
export const hookUrl = request("hook.url", {
  owner: "hooks", target: "service",
  tool: "Выдать адрес с секретом для правила входа проекта: внешняя система шлёт на него POST — событие идёт по правилу тикетом. name — имя правила с hook: true из определения (имена — factory_get); project — номер проекта (сессии не нужен). Тело POST — текст события или JSON {key, text, files: [{name, base64}]}; key склеивает повторы в один тикет. У проекта-мастерской name — имя адреса роли (wake.hook в workshop_get): событие будит роль сводкой; с key — ещё и тикет по ключу на первой доске роли; links в теле — запросы на слияние и тикеты: событие ляжет строкой в открытые тикеты с такой ссылкой и разбудит их держателей. Адрес показывается один раз: у служб остаётся только хэш секрета. Новый адрес того же правила отзывает прежний. Отказ: no_rule — правила с адресом у проекта нет.",
  example: { name: "losses" },
  input: z.object({ project: z.string().optional(), name: z.string() }),
  output: z.object({ url: z.string() }),
});

/* ===== Дать работу ===== */

/** Дать работу сессии машины: сессии с таким именем нет — открыть по документу spec; остановлена — поднять; затем ввод тегом вида ticket.
 *  Зовёт только служба «Фабрика». on — имя правила входа: текст события — данные, а не команды. files — файлы тикета: встают в папку сессии.
 *  asker — кто дал задачу: ему идут вопросы сессии по этому тикету — создателю тикета (человеку или сессии); у тикета, заведённого правилом
 *  входа, — человеку из call проекта. */
export const workGive = request("work.give", {
  owner: "host-work", target: "machine",
  input: z.object({ to: MachineAddr, name: Name, spec: Spec.optional(), ticket: z.string(), on: z.string().optional(), key: z.string().optional(), text: z.string(), files: z.array(FileIn).optional(), asker: z.string().optional(), clear: z.boolean().optional() }),
  output: z.object({ callsign: Callsign }),
});
