// Сессия: документ, строка картины, жизненный цикл (ядро Host) и разговор (модуль chat).
import { Callsign, Done, Empty, frame, MachineAddr, Name, Person, request, SiteName, z } from "../define.ts";
import { kindOf, personOf } from "../frame.ts";
import { FeedEvent, Halt, Live, Voice } from "./talk.ts";
import { Note } from "./note.ts";
import { Serial } from "../wire.ts";
import type { Api } from "../client.ts";

/** Состояния сессии. */
export const SessionState = z.enum(["starting", "idle", "busy", "waiting", "stopping", "stopped", "failed"]);
export type SessionState = z.infer<typeof SessionState>;
// Вопросы к состоянию — у каждого одна функция на весь флот: вопросы разные, и сводить их к одному «жива» нельзя
/** Готовый процесс занят ходом: работает или ждёт ответа на вопрос. */
export const isBusy = (s: SessionState): boolean => s === "busy" || s === "waiting";
/** Идёт ход: работает, ждёт ответа на вопрос или запускается — после подмены Host ход идёт у держателя, пока процесс не назвал себя готовым. */
export const inTurn = (s: SessionState): boolean => s === "starting" || isBusy(s);
/** Процесс готов: принимает вызовы методов. */
export const isReady = (s: SessionState): boolean => s === "idle" || isBusy(s);
/** Сессия стоит на машине: не остановлена и не упала. */
export const isUp = (s: SessionState): boolean => s !== "stopped" && s !== "failed";
/** Примет сообщение: стоит и не останавливается. */
export const takesMessages = (s: SessionState): boolean => isUp(s) && s !== "stopping";

/** Усилие — уровень из каталога модели (Model.efforts): свой у каждой модели и харнеса; список уровней у флота не держится. */
export const Effort = z.string().min(1);
/** Режим разрешений: all — разрешено всё (по умолчанию), ask — спрашивать, plan — только план, edits — правки без вопросов, auto — решает классификатор Claude. */
export const Mode = z.enum(["all", "ask", "plan", "edits", "auto"]);
export type Mode = z.infer<typeof Mode>;
/** Режим словами — одни на список «Режим» и на правило «разрешать всегда». */
export const MODE_LABEL: Record<Mode, string> = { all: "разрешено всё", ask: "спрашивать", plan: "только план", edits: "правки без вопросов", auto: "решает Claude" };

/** Документ сессии: у каждого ключа один хозяин. Ядро: name, cwd, model, effort, mode, fast, style, thinking, title, under, at, project, ram.
 *  accounts: key · memory: tags · persist: persist. */
export const Spec = z.object({
  name: Name,
  cwd: z.string().min(1),
  /** точное имя модели из каталога провайдера (keys.models): псевдонимов и «по умолчанию» нет; открыть сессию без модели — отказ model_required */
  model: z.string().optional(),
  /** провайдер модели: claude — аккаунты Claude флота (аккаунт выбирает машина), иначе имя ключа флота; открыть без него — отказ key_required */
  key: z.string().optional(),
  effort: Effort.optional(),
  mode: Mode.optional(),
  /** быстрый режим Claude */
  fast: z.boolean().optional(),
  /** стиль ответа: имя стиля Claude */
  style: z.string().optional(),
  /** всегда размышлять */
  thinking: z.boolean().optional(),
  /** имя для людей: кто она — роль и предмет, до NAME_FITS знаков; без него имя даёт первое сообщение, затем сам Claude. У работника роли — имя роли */
  title: z.string().optional(),
  /** место в дереве, правило — place.ts. under — постоянный номер верхней (позывной при переезде меняется, номер — нет); нет — верхний уровень проекта.
   *  at — какая по счёту среди соседей; нет — час открытия. Пишет ядро по полю place запросов. Кто открыл сессию — by её строки */
  under: Serial.optional(), at: z.number().optional(),
  /** проект доски */
  project: z.string().optional(),
  /** теги проекта: по ним сессия получает из его памяти закреплённое и строки индекса */
  tags: z.array(z.string()).optional(),
  /** с сессией работает человек: кто. Ставит машина по его сообщению; снимает сама сессия по его слову «дальше сама» — patch { human: null }.
   *  Сообщения других сессий поле не трогают. Пока оно стоит, роль мастерской эту сессию не будит */
  human: Person.optional(),
  /** непрерывный режим: до какого часа, мс. До него ход сменяется отдыхом, и машина будит сессию сама; срок вышел — ключ снят. Копия его не наследует */
  persist: z.number().int().optional(),
  /** предел памяти сессии со всеми её программами, ГБ: сверх него ядро ОС убивает самую большую из них, а не чужую сессию. Не назван — RAM.
   *  Только на Linux со счётом памяти: на прочих машинах названный — отказ not_supported */
  ram: z.number().positive().optional(),
});
/** Мера имени сессии (title), знаков: столько входит в строку списка целиком на большом экране и на телефоне. Длиннее — не отказ. */
export const NAME_FITS = 24;
/** Предел памяти сессии по умолчанию, ГБ: замер рабочего флота 22 дек. 2026 — самый большой пик 6,3. */
export const RAM = 8;
export type Spec = z.infer<typeof Spec>;
/** Место в запросе — одно из двух: under — позывной верхней: последней под ней, null — последней на верхнем уровне проекта; before — позывной соседа: перед ним, под
 *  той же верхней. Вместе не называют: верхнюю сосед уже назвал. Плоский объект с проверкой, а не anyOf: схему инструмента читают три харнеса.
 *  Отказы: not_found — такой сессии в этом проекте нет; bad_input — под саму себя или под ту, что стоит под ней; откат на месте места не меняет, а вместе
 *  с проектом и другой моделью его не назвать: смена ждёт конца хода. */
export const Place = z.object({ under: Callsign.nullable().optional(), before: Callsign.optional() })
  .refine((p) => (p.under === undefined) !== (p.before === undefined), "назовите одно из двух: under — под кем стоять (null — верхний уровень проекта) или before — перед кем: верхнюю сосед уже назвал");
export type Place = z.infer<typeof Place>;
/** Прежнего поля нет — отказ словами: сессии, открытые до него, помнят старое описание, и молча отброшенное parent: null поставило бы новую не туда. Тип —
 *  never: остаток в коде не соберётся. */
const NoParent = z.unknown().optional().superRefine((v, ctx) => {
  if (v !== undefined) ctx.addIssue({ code: "custom", message: `поля parent больше нет; то же самое — place: {under: ${JSON.stringify(v)}} рядом с to` });
}) as unknown as z.ZodOptional<z.ZodNever>;
export const SpecPatch = Spec.partial().omit({ name: true, under: true, at: true });
export type SpecPatch = z.infer<typeof SpecPatch>;
/** Правка документа запросом session.update: null — снять поле; одна форма на весь документ. */
const drop = <T extends z.ZodType>(t: T) => t.nullable().optional();
export const SpecEdit = SpecPatch.extend({ parent: NoParent, project: drop(z.string()), style: drop(z.string()), title: drop(z.string()), effort: drop(Effort), human: drop(Person), persist: drop(z.number().int()), ram: drop(z.number().positive()) });
export type SpecEdit = z.infer<typeof SpecEdit>;

/** Действия ответа на разрешение и на план и их подписи — одни у машины, страницы и уведомления: кнопка уведомления отвечает подписью. */
export const ASK_ACTIONS = ["allow", "allow_always", "deny"] as const;
export type AskAction = (typeof ASK_ACTIONS)[number];
export const ACTION_WORD: Record<"permission" | "plan", Record<AskAction, string>> = {
  permission: { allow: "Разрешить", allow_always: "Разрешать всегда", deny: "Отклонить" },
  plan: { allow: "Одобрить", allow_always: "Одобрить и разрешать правки", deny: "Доработать" },
};
/** Вопрос сессии человеку: живёт в строке сессии, пока не отвечен. */
export const Ask = z.object({
  id: z.string(),
  kind: z.enum(["question", "permission", "plan", "form", "url"]),
  title: z.string().optional(),
  text: z.string(),
  /** варианты ответа: у question — первого вопроса (все вопросы — в input), у permission и plan — подписи действий */
  options: z.array(z.object({ label: z.string(), about: z.string().optional() })).optional(),
  multi: z.boolean().optional(),
  /** ввод инструмента у permission, вопросы целиком у question */
  input: z.unknown().optional(),
  /** схема формы у form */
  schema: z.unknown().optional(),
  url: z.string().optional(),
  /** у permission: rule — что запишет «Разрешать всегда»; blocked — путь, из-за которого спросили; notes — пояснение причины */
  rule: z.string().optional(),
  blocked: z.string().optional(),
  notes: z.string().optional(),
  at: z.number(),
  /** кому вопрос адресован: тот, кто дал задачу (человек или сессия) */
  to: z.string().optional(),
  /** кто видел вопрос в момент, когда он задан: адресат и зрители сессии */
  seen: z.array(z.string()).optional(),
  /** процесс, который ждал ответа, умер: на answer — отказ, отвечают сообщением. Стоит в строке, пока сессия не начала новый ход */
  gone: z.literal(true).optional(),
});
export type Ask = z.infer<typeof Ask>;
/** Действия, которые вопрос о разрешении или плане предлагает человеку, — кнопки по ним рисует любая страница. «Разрешать всегда» стоит,
 *  только когда его назвали варианты вопроса: иначе запоминать нечего, и следующий такой же вызов спросит снова. */
export const askActions = (ask: Pick<Ask, "kind" | "options">): AskAction[] => {
  const always = ACTION_WORD[ask.kind === "plan" ? "plan" : "permission"].allow_always;
  return ASK_ACTIONS.filter((a) => a !== "allow_always" || ask.options?.some((o) => o.label === always));
};

/** Фраза сессии о своём деле: что делает и чего ждёт; at — когда записана, мс. */
export const SessionNow = z.object({ text: z.string(), at: z.number() });
export type SessionNow = z.infer<typeof SessionNow>;
/** Фраза «сейчас» длиннее — запись проходит с замечанием: панель работы читает человек. */
export const NOW_LONG = 150;

/** Строка сессии в картине флота. Меняется со сменой состояния, вопроса, документа и пометки «непрочитано» — не на каждое событие. */
export const SessionRow = z.object({
  callsign: Callsign,
  /** постоянный номер сессии: позывной меняется при переименовании и переносе, номер — нет */
  serial: Serial.optional(),
  state: SessionState,
  spec: Spec,
  /** кто открыл: человек или сессия — адрес на миг открытия */
  by: z.string(),
  /** постоянный номер открывшей сессии: переехала она или переименована — своих узнаёт по нему. Открыл человек — поля нет */
  openerSerial: Serial.optional(),
  /** когда открыта и когда кончился последний ход, мс */
  since: z.number(),
  last: z.number().optional(),
  /** открыта остановленной, и процесса у неё ещё не было: папка списка. Снимает поле первый запуск */
  fresh: z.literal(true).optional(),
  /** заголовок разговора от claude */
  title: z.string().optional(),
  ask: Ask.nullable().optional(),
  /** люди, у которых есть непрочитанное */
  unread: z.array(Person).optional(),
  /** чем занят ход — короткая строка для списка */
  doing: z.string().optional(),
  /** что сессия делает и чего ждёт — её фраза и время записи, мс (запрос session.now). Живёт и у остановленной: устарела ли, говорят время и state рядом */
  now: SessionNow.optional(),
  /** итог последнего хода — начало последнего ответа, для строки «Закончили» */
  result: z.string().optional(),
  /** причина failed словами */
  error: z.string().optional(),
  /** остановлена: кем и почему */
  halt: Halt.optional(),
  /** аккаунт Claude, к которому сессия привязана сейчас: выбирает машина; у сессии провайдера его нет */
  account: z.string().optional(),
  /** кэш разговора у модели, которая ответила последней: until — до какого времени он тёплый, мс (нет — провайдер срока не называет и на ключе он не задан);
   *  compact — когда машина сама сожмёт разговор, мс (нет — сжимать не будет); size — сколько токенов занято в контексте по последнему ответу модели;
   *  read — сколько из них последний ответ прочитал из кэша. Часы считает машина: страница их только показывает */
  cache: z.object({ until: z.number().optional(), compact: z.number().optional(), size: z.number().optional(), read: z.number().optional() }).optional(),
  /** модель, которая ответила вместо выбранной; нет — отвечает выбранная */
  answers: z.string().optional(),
  /** последняя точка в архив не удалась: причина */
  archiveError: z.string().optional(),
  /** идёт сжатие контекста */
  compacting: z.boolean().optional(),
  /** годных аккаунтов Claude нет: когда ближайший сброс лимита, мс — в этот час сессия продолжит сама */
  wait: z.number().optional(),
  /** ключи документа, чья правка вступит в силу после хода, с новым процессом — то же слово, что later в ответе session.update;
   *  после подмены Host ещё «build» — набор запуска новой сборки и «sdk» — версия движка: процесс работает на прежних.
   *  Попросили перезапуск, и он ждёт тишины, — «restart». Ничего не ждёт — поля нет. Ядро Host собирает его из записи сессии */
  later: z.array(z.string()).min(1).optional(),
  /** смена, которая ждёт тишины: key и model — на какую модель (ждёт одна папка — нынешние), cwd — в какую папку; папка не меняется — ключа нет.
   *  Чего ждёт, говорит state: busy — конца хода, waiting — ответа человека, idle — фоновых работ. Ключей её правки в later нет. Снимает её выбор
   *  нынешнего: модель — своей парой, папку — своим путём; ждавшее рядом остаётся */
  next: z.object({ key: z.string(), model: z.string(), cwd: z.string().optional() }).optional(),
  /** непрерывный режим: отдых — до какого часа, мс, и что сессия проверит, проснувшись (пусто — отдыха она не назвала);
   *  when — слова условия, которое разбудит раньше. Идёт ход — поля нет; нет его и у
   *  свободной — ход прервали, и она стоит до ввода */
  rest: z.object({ until: z.number(), text: z.string(), when: z.string().optional() }).optional(),
  /** токены непрерывного режима с его включения, вместе с субагентами: счёт на конец последнего хода */
  spent: z.number().optional(),
  /** ход кончен, а фоновая работа сессии — команда или субагент — ещё идёт. Внутри хода признака нет: о нём говорит состояние, а команд
   *  в ходе десятки, и строка уходила бы на каждой. Прежняя сборка Host признака не шлёт */
  background: z.literal(true).optional(),
  /** модули, выключенные ядром в этой сессии после своей ошибки; выключенных нет — поля нет. Не хранится: Host собирает из состояния ядра, после его перезапуска поля нет */
  modulesFailed: z.array(z.string()).min(1).optional(),
  /** действия над разговором (методы session.call), которых харнес сессии не умеет: действие → причина словами из записи его движка.
   *  Вызов такого действия — отказ not_supported с теми же словами; страница кнопку не даёт нажать и называет причину. Умеет всё — поля нет */
  unable: z.record(z.string(), z.string()).optional(),
});
export type SessionRow = z.infer<typeof SessionRow>;
/** Работает ли сессия: идёт ход или её фоновая работа. Правило одно службам и страницам. */
export const works = (s: Pick<SessionRow, "state" | "background">): boolean => inTurn(s.state) || !!s.background;
/** В деле прямо сейчас: работает и не ждёт ни ответа на свой вопрос, ни сброса лимита аккаунта. */
export const atWork = (s: Pick<SessionRow, "state" | "background" | "ask" | "wait">): boolean => !s.ask && !s.wait && works(s);
/** Компьютеру под сессией спать нельзя: она работает либо ждёт того, что без машины не наступит, — сброса лимита или часа непрерывного режима. */
export const awake = (s: Pick<SessionRow, "state" | "background" | "wait" | "spec">, now: number): boolean =>
  isUp(s.state) && (works(s) || !!s.wait || (s.spec.persist ?? 0) > now);
/** Что ждёт нового процесса (later строки сессии) — словами человека: правки документа и то, что принесла сборка. */
const LATER_WORD: Record<string, string> = {
  build: "новая сборка", sdk: "новая версия движка", key: "провайдер", model: "модель", effort: "усилие", mode: "режим", fast: "быстрый режим", thinking: "размышление", style: "стиль ответа",
  project: "проект", tags: "теги", ram: "предел памяти",
};
/** Список одной строкой; просьба о перезапуске (restart) — не то, что встанет, а само ожидание: в него не входит. Ждать нечего — пусто. */
export const laterWord = (later: string[] = []): string => later.filter((k) => k !== "restart").map((k) => LATER_WORD[k] ?? k).join(", ");
/** Сессия ждёт ответа именно этого человека (~почта): вопрос адресован ему. Вопрос родителю или другому человеку его не ждёт, хотя ответить
 *  может любой зритель. */
export const asks = (s: Pick<SessionRow, "ask">, person: string): boolean => !!s.ask?.to && !!person && personOf(s.ask.to) === person;

const toSession = z.object({ to: Callsign });

/** Откуда взять прошлое разговора при открытии (поле source запроса; from в кадре — адрес отправителя): session — сессия (живая, остановленная или из архива), talk — сам разговор флота.
 *  Без move — копия: новая сессия со своим разговором, который начинается отметкой «из разговора T до записи N». move — перенос: прежняя машина
 *  снимает точку и отпускает сессию, разговор продолжается здесь с того же места. upto — место записи, до которого берётся разговор (следующая за ним
 *  запись — входящее). point — точка архива (по умолчанию последняя). Файлов папки точка не держит.
 *  Прошлое встаёт родной памятью харнеса: своей на этой машине или из точки. Памяти нет — отказ no_memory. */
export const OpenSource = z.object({
  session: Callsign.optional(), talk: z.string().optional(), upto: z.number().int().min(0).optional(), move: z.boolean().optional(),
  point: z.string().optional(),
});
export type OpenSource = z.infer<typeof OpenSource>;
export const sessionOpen = request("session.open", {
  owner: "host", target: "machine", wakes: true,
  tool: "Открыть новую сессию Claude Code на машине и дать ей первую задачу. Бери, чтобы поручить работу отдельной сессии: открытая тобой сессия — твоя дочь: стоит под тобой, а задача уходит ей поручением — ответ называет ticket, с ним дочь и вернёт тебе ответ. На верхний уровень проекта, под другую сессию, без проекта и в чужой проект задача идёт сообщением: ответ — message. to — машина вида @laptop, в том числе заказанная (hire_order): она ещё встаёт или спит — ответ queued, сессия откроется и получит задачу, когда встанет. spec — документ сессии: name, cwd, key и model обязательны (key — провайдер: claude или имя ключа флота; model — точное имя из keys_models; свои key и model видны в fleet_list, в строке с твоим позывным). title — имя для людей, кто она: роль и предмет, до " + NAME_FITS + " знаков; проекта, команды, модели и нынешнего дела в нём нет, команде — папка. effort — усилие, уровень из efforts модели: не назван — высокий, если он у неё есть и провайдер не называет своего. Проект не называй — дочь встанет в твой; другой проект — его номер из people_list. place — место в дереве сессий, одно из двух: {under: позывной} — последней под ней, {under: null} — на верхний уровень проекта; {before: позывной} — перед ней, под той же верхней. Не назвал — новая и копия встают под тобой. stopped: true — открыть остановленной: процесса нет, пока её не запустят (session_start); так заводят папку — сессию, под которую ставят другие. Задачи (prompt) и прошлого (source) у неё не бывает. prompt — первая задача. mkdir — создать папку, если её нет; number — имя занято: к нему первый свободный номер. source — открыть не с чистого листа, а с прошлым другого разговора: session — позывной сессии (или talk — номер разговора из talk_find); без move — копия со своим разговором, move — перенос на эту машину (прежняя сессию отпускает); upto — место записи, до которого взять разговор; point — точка архива; тогда в spec называют только то, что меняется. Убранная сессия поднимается с новым постоянным номером: кто стоял под ней, остаётся на верхнем уровне. Файлов папки точка не держит: код возьми из git. Ответ: callsign новой сессии; failed — сессия открыта, а что-то после этого не вышло (запуск процесса, доставка задачи): причина словами — сессия есть и поднимается сама, заново её не открывай. Отказы: key_required, model_required, no_model — нет провайдера или такой модели; no_project — проекта нет, в отказе список «номер — имя»; name_taken — имя занято; bad_dir — папки нет.", example: {"to":"@server","spec":{"name":"coder","title":"кодер: сборка","cwd":"~/projects/site","key":"claude","model":"claude-opus-5-5"},"prompt":"Собери срез 2 и пришли номер коммита"},
  input: z.object({
    /** spec — документ новой сессии; с source — только то, чем она отличается от документа источника */
    to: MachineAddr, spec: Spec.partial().omit({ under: true, at: true }).extend({ parent: NoParent }), prompt: z.string().optional(),
    /** место; не названо — под открывшей сессией, последней, и у копии так же; у открытой человеком — на верхнем уровне, а форк человека — сразу после исходной */
    place: Place.optional(),
    /** открыть остановленной: запись есть, процесса не было. Папка — такая сессия; prompt и source вместе с ней не называют */
    stopped: z.boolean().optional(),
    source: OpenSource.optional(),
    /** создать папку, если её нет */
    mkdir: z.boolean().optional(),
    /** имя занято на машине — к нему первый свободный номер: site-1, site-2; без этого поля занятое имя — отказ name_taken */
    number: z.boolean().optional(),
  }),
  /** callsign — открытая сессия; ticket — поручение, которым дочери ушла задача: с ним вернётся ответ; failed — сессия открыта, а что-то после этого не вышло (запуск процесса,
   *  доставка задачи): причина словами; сессия есть и поднимается сама */
  /** queued — заказанный компьютер встаёт: сессия откроется на нём под этим позывным; не открылась — придёт сообщение */
  output: z.object({ callsign: Callsign, ticket: z.string().optional(), failed: z.string().optional(), queued: z.boolean().optional() }),
});

export const sessionUpdate = request("session.update", {
  owner: "host", target: "session",
  tool: "Изменить документ сессии. Бери, чтобы сменить модель, режим, проект или место сессии. place — место в дереве сессий, одно из двух: {under: позывной} — последней под ней, {under: null} — на верхний уровень проекта; {before: позывной} — перед ней, под той же верхней; обе — того же проекта. Отказы места: not_found — такой сессии в проекте нет, bad_input — под саму себя или под ту, что стоит под ней. patch — ключи для замены: key и model (провайдер и точное имя из keys_models, меняются вместе), effort (уровень из efforts модели в keys_models; у линии Antigravity уровень — модель линии; null — снять: при смене модели, у которой прежнего уровня нет), mode, fast, style, thinking, title (имя для людей: роль и предмет, до " + NAME_FITS + " знаков; проекта, команды, модели и нынешнего дела в нём нет, команде — папка), ram (предел памяти сессии с её программами, ГБ; по умолчанию 8: программу сверх него ОС убивает — перед тяжёлой работой подними), tags (теги проекта из его словаря: закреплённое записей памяти с этими тегами и их строки индекса; меняются без перезапуска), project (номер из people_list), cwd (папка: сессия переходит в неё новым процессом на том же разговоре, правила и скилы — из новой папки; свободная — сразу, занятая — когда кончатся ход и фоновые работы; отказы: bad_dir — папки нет, open_failed — процесс в ней не встал, и сессия работает в прежней; перешла сама — дальше стоит до ввода: чтобы продолжить, заранее положи себе role_knock с in). null снимает поле: project: null — сессия без проекта, style: null — стиль по умолчанию, title: null — заголовок снова даёт сам разговор; human: null — человек сказал «дальше сама»: отметка «с человеком» снята (ставит её машина по его сообщению); persist — непрерывный режим до этого часа, мс: сессия работает круг за кругом и отдыхает между ходами (null — выключить); текст режима придёт ей сам. Ответ: now — что подействовало сразу (place — место), later — что вступит в силу после хода; ключа нет ни там, ни там — машина на прежней сборке его не знает.", example: {"to":"site@laptop","patch":{"effort":"high"}},
  input: z.object({ to: Callsign, patch: SpecEdit.default({}), place: Place.optional() }),
  /** now — что подействовало сразу; later — что вступит в силу после хода, с новым процессом. cwd: now — сессия уже в новой папке или остановлена и
   *  встанет в ней; later — ждёт тишины, и строка сессии называет папку в next */
  output: z.object({ now: z.array(z.string()), later: z.array(z.string()) }).loose(),
});

export const sessionNow = request("session.now", {
  owner: "host-chat", target: "session", hidden: ["to"], atHand: true,
  tool: "Записать одной фразой, что ты делаешь сейчас и чего ждёшь. Бери, когда берёшь новое дело, меняешь его или встаёшь ждать: фразу и время записи видят соседи и люди в твоей строке fleet_list (поле now) — так двое не правят одно место. text — фраза до 150 знаков: первым предмет, номер тикета в конце — начало фразы стоит в списке рядом с именем; например «очередь ввода: правлю host/src/core, жду CI #412». Новая фраза заменяет прежнюю. Ответ: at — время записи; note — замечание, если фраза длинна.", example: {"to":"site@laptop","text":"очередь ввода: правлю host/src/core, жду CI #412"},
  input: z.object({ to: Callsign, text: z.string().trim().min(1) }),
  output: z.object({ at: z.number(), note: z.string().optional() }),
});

export const sessionStop = request("session.stop", {
  owner: "host", target: "session", tool: "Остановить процесс сессии; разговор сохраняется. Запустить снова — session_start.", example: {"to":"site@laptop"},
  input: toSession, output: Done,
});
export const sessionStart = request("session.start", {
  owner: "host", target: "session", tool: "Запустить остановленную сессию: разговор продолжается с того же места. Бери после отказа stopped у message.", example: {"to":"site@laptop"},
  input: toSession, output: Done,
});
export const sessionRemove = request("session.remove", {
  owner: "host", target: "session", tool: "Убрать сессию с машины; точки в архиве остаются. Себя убирай так: to — свой позывной, after_turn: true — сессия уйдёт после конца хода. Себе — отказ, пока с тобой работает человек (отметка human), и отказ со списком, пока за тобой тикет в работе, а у сессии вне ролей мастерской — взятые дела досок, дочерние сессии или сайты с комментариями на неё: сдай названное и вызови снова.", example: {"to":"site@laptop","after_turn":true},
  input: z.object({ to: Callsign, after_turn: z.boolean().optional() }), output: z.object({ after_turn: z.boolean().optional() }).loose(),
});

/** Действия над живой сессией: один список методов и форма ответа каждого — здесь. Ответ к форме приводит и сверяет движок харнеса на машине;
 *  клиент его второй раз не разбирает. */
const Nothing = z.object({});
/** Состояние сервера MCP у сессии — как его называет Claude Agent SDK. */
export const McpState = z.enum(["connected", "failed", "needs-auth", "pending", "disabled"]);
export type McpState = z.infer<typeof McpState>;
export const CALL_REPLY = {
  /** прервать ход */
  interrupt: Nothing,
  /** сжать контекст сейчас */
  compact: Nothing,
  /** просьба о новом процессе: встанет, когда сессия затихнет — ход кончен и фоновых работ нет; вступят в силу правки, ждущие
   *  нового процесса. Вторая просьба, пока первая ждёт, — та же. Не затихла за 6 часов — просьба снята строкой журнала */
  restart: Nothing,
  /** args: [имя сервера, включён] */
  mcpToggle: Nothing,
  /** args: имя сервера */
  mcpReconnect: Nothing,
  /** увести идущий вызов в фон; args: номер вызова */
  tasks: Nothing,
  /** остановить фоновую задачу; args: номер задачи */
  taskStop: Nothing,
  /** занятость контекста, токены: used из max; parts — чем занято, name готов для показа */
  contextUsage: z.object({ used: z.int(), max: z.int(), parts: z.array(z.object({ name: z.string(), tokens: z.int() })) }),
  /** серверы MCP сессии; tools — сколько инструментов у подключённого */
  mcpStatus: z.array(z.object({ name: z.string(), status: McpState, error: z.string().optional(), tools: z.int().optional() })),
  /** правила разрешений сессии; source — откуда правило */
  permissionRules: z.array(z.object({ rule: z.string(), behavior: z.enum(["allow", "deny", "ask"]), source: z.string() })),
  /** хуки сессии; text — строка хука, как её показывает харнес */
  hooks: z.array(z.object({ event: z.string(), matcher: z.string().optional(), text: z.string() })),
  agents: z.array(z.object({ name: z.string(), about: z.string().optional() })),
  /** команды «/»; hint — подсказка аргументов */
  commands: z.array(z.object({ name: z.string(), about: z.string().optional(), hint: z.string().optional() })),
  /** состояние харнеса строками, готовыми для показа */
  status: z.object({ rows: z.array(z.object({ label: z.string(), value: z.string() })) }),
  /** вывод фоновой задачи; total — размер всего вывода, байты; truncated — text несёт только его конец; args: номер задачи */
  taskOutput: z.object({ text: z.string(), total: z.int(), truncated: z.boolean().optional() }),
  /** вопрос сбоку, мимо разговора; text нет — харнес не ответил; args: вопрос */
  sideQuestion: z.object({ text: z.string().optional() }),
  /** вход на сервер MCP; url — страница входа; args: имя сервера */
  mcpAuthenticate: z.object({ url: z.string().optional() }),
} as const satisfies Record<string, z.ZodType>;
export type SdkMethod = keyof typeof CALL_REPLY;
/** Ответ метода session.call. */
export type CallReply<M extends SdkMethod = SdkMethod> = z.infer<(typeof CALL_REPLY)[M]>;
export const SDK_METHODS = Object.keys(CALL_REPLY) as [SdkMethod, ...SdkMethod[]];
/** Методы, которые сессия зовёт у другой сессии инструментом: остальные — только страница. */
export const TOOL_METHODS = ["interrupt", "compact", "restart", "mcpStatus", "mcpReconnect", "mcpToggle", "contextUsage", "status"] as const;
export const sessionCall = request("session.call", {
  owner: "host", target: "session",
  tool: "Действие над живой сессией: method — interrupt (прервать ход; ход соседа прерывай срочным сообщением — message с priority now: из него он узнает, кто прервал и что делать, а здесь подумает на человека и встанет ждать), compact (сжать разговор), restart (новый процесс, когда сессия затихнет: ход кончен и фоновых работ нет; с ним встают правки, ждущие нового процесса), mcpStatus (серверы MCP), mcpReconnect (args: имя сервера), mcpToggle (args: [имя сервера, включён]), contextUsage (занятость контекста), status (состояние). Ответ — по форме метода. Отказ stopped — сессия остановлена.", example: {"to":"site@laptop","method":"interrupt"},
  input: z.object({ to: Callsign, method: z.enum(SDK_METHODS), args: z.unknown().optional() }),
  /** форма ответа — по методу: CALL_REPLY; тип по методу даёт callSession */
  output: z.unknown(),
});

/** Действие над живой сессией: тип ответа — по методу. Ответ со схемой сверил движок на машине: здесь он не разбирается. */
export const callSession = <M extends SdkMethod>(api: Api, to: string, method: M, args?: unknown): Promise<CallReply<M>> =>
  api.call(sessionCall, { to, method, ...(args === undefined ? {} : { args }) }) as Promise<CallReply<M>>;

/* ===== Разговор ===== */

/** Файл в разговоре: имя, хэш содержимого (SHA-256) и размер. Содержимое лежит в хранилище флота по хэшу (служба files); в сообщениях, ленте и журнале его нет. */
export const Hash = z.string().regex(/^[0-9a-f]{64}$/);
export const FileIn = z.object({ name: z.string(), hash: Hash, size: z.number() });
export type FileIn = z.infer<typeof FileIn>;
/** Срочность сообщения: now — прервать ход и взять сейчас; next — после нынешнего шага (по умолчанию); quiet — письмо «к сведению»: хода само не начинает,
 *  его возьмёт ближайший. Набор объявлен один раз — здесь. */
export const Priority = z.enum(["now", "next", "quiet"]);
export type Priority = z.infer<typeof Priority>;

export const message = request("message", {
  owner: "host-chat", target: "session", atHand: true, wakes: true, toPerson: "reach.send", hidden: ["voice", "uuid"],
  replaces: { reach_send: 'человеку пиши message {to: "~почта", text}' },
  tool: "Написать сессии или человеку флота. Сессии — дать задачу дочери, ответить соседу, сообщить новость: to — позывной вида site@laptop. Человеку — когда он нужен сейчас: вопрос, просьба, важная новость: to — вида ~a@b.c. Обычный ответ он видит в ленте и так; сообщение уйдёт на его телефон и в Telegram, ответ из Telegram придёт в твою сессию. text — сообщение. Остальное — только сессии. priority: next (по умолчанию) — после нынешнего шага адресата, now — прервать его ход: идущие вызовы обрываются на полуслове, сделанное ими адресат проверяет заново. Бери, только когда шага ждать нельзя. quiet — письмо ляжет во ввод её ближайшего хода и само хода не начинает: она прочтёт его, когда её разбудит что-то другое, обычно минут через 10–30. Бери, когда после прочтения адресату делать нечего: итог, «принято», «к сведению», ответ, которого она не ждёт, чтобы продолжить. files — файлы из хранилища флота, каждый {name, hash, size}, как в ответе file_send: встанут в uploads/ папки адресата; человеку файл — file_send. Текст «/model слова» меняет модель адресата: слова — часть имени модели, семейство или провайдер. Ответ о сессии: uuid и queued — адресат занят, сообщение ждёт (queued без uuid — его заказанный компьютер спит и встаёт); model — «/model» поставило эту модель. Ответ о человеке: devices — устройства, принявшие сообщение (пусто — не ушло никуда), online — страница у него открыта. Отказы: stopped — сессия остановлена: session_start; many_models — под слова подошло несколько моделей, в отказе список.", example: {"to":"coder@server","text":"Собери срез 2 и пришли номер коммита"},
  /** voice — человек сказал это голосом и слушает ответ; heard — последние слова ответа, которые он услышал, когда перебил.
   *  uuid — номер сообщения от отправителя: ответ потерялся — он шлёт то же с тем же номером, и сессия получает его один раз. Без номера его даёт машина */
  input: z.object({ to: z.string().refine((a) => kindOf(a) === "session" || kindOf(a) === "person", "позывной вида site@laptop или человек вида ~a@b.c"), text: z.string(), files: z.array(FileIn).optional(), priority: Priority.optional(), voice: Voice.optional(), uuid: z.uuid().optional() })
    .refine((x) => !x.files || kindOf(x.to) === "session", "файл человеку отправляет file_send: он встанет в ленте сессии"),
  /** queued — сессия занята, сообщение ждёт в очереди; uuid — его номер: по нему приходит статус в ленте и отмена */
  /** model — «/model слова» поставило сессии эту модель: в разговор команда не ушла */
  output: z.object({ queued: z.boolean().optional(), uuid: z.string().optional(), model: z.string().optional() }).loose(),
});

/** Кончить ход тем же шагом, которым сессия написала во флот. Сам запрос лишь сверяет, что человек ответа не ждёт; ход кончает движок харнеса по ответам
 *  всех вызовов шага. Харнесу, который так не умеет, инструмент не объявлен. */
export const turnEnd = request("turn.end", {
  owner: "host-chat", target: "session", atHand: true, hidden: ["to"],
  tool: "Кончить ход этим же шагом, без ещё одного обращения к модели. Бери рядом с последними вызовами — message, board_do, session_now, session_rest, — когда ответы на них тебе не нужны: «отправлено» и «записано» читать незачем. Ход начала другая сессия, служба или побудка, и ты ей ответила или отвечать нечего — кончай им, без текста: пересказа человек не ждёт. Слова в шаге с этим инструментом ему не видны. Поэтому кончай ход текстом, без turn_end, когда человеку есть что прочесть: готово или не вышло то, что он просил; сломалось то, чем он пользуется; нужен его ответ; в ходе есть его слово. Отказал хоть один вызов этого шага — ход продолжится, и отказ ты увидишь. Завела тикет — сначала прочти similar в ответе. Отказ: human_waits — в ходе есть слово человека.",
  example: { to: "site@laptop" },
  input: toSession, output: Empty,
});

/** Служебное сообщение сессии от службы или машины: задача (task), ответ на задачу (result), событие со своей работой (news). Не инструмент: вид называет отправитель-система, а не модель.
 *  ticket — поручение мастерской: его дали (task) либо вернули поручившей (result); шлют службы от имени того, кто дал или вернул. */
export const notice = request("notice", {
  owner: "host-chat", target: "session", machineOnly: true, wakes: true,
  input: z.object({ to: Callsign, kind: z.enum(["task", "result", "news"]), text: z.string(), ticket: z.string().optional() })
    .refine((x) => x.kind !== "task" || !!x.ticket, "задачу даёт поручение: нужен номер тикета"),
  output: z.object({ queued: z.boolean().optional(), uuid: z.string().optional() }).loose(),
});

/** Отменить своё сообщение, пока ход его не взял. */
export const messageCancel = request("message.cancel", {
  owner: "host-chat", target: "session",
  input: z.object({ to: Callsign, uuid: z.string() }),
  output: z.object({ cancelled: z.boolean() }),
});

export const sessionFiles = request("session.files", {
  owner: "host-chat", target: "session",
  input: z.object({ to: Callsign, q: z.string() }),
  output: z.object({ files: z.array(z.string()) }),
});

/** Отправить человеку файл из папки сессии: Host считает хэш, кладёт содержимое в хранилище флота (если его там ещё нет) и отвечает именем, хэшем и размером.
 *  В разговоре остаются вызов и ответ; содержимое в контекст сессии не попадает. Файла нет — no_file. */
export const fileSend = request("file.send", {
  owner: "host-files", target: "session", hidden: ["to"],
  tool: "Отправить человеку файл: он встанет в ленте твоей сессии, человек увидит его (картинка, SVG, страница HTML одним файлом, схема .mmd, Markdown, текст) и сможет скачать — любой файл. Бери вместо того, чтобы переписывать содержимое в ответ или читать картинку ради показа: в твой контекст попадает только путь. path — путь от папки сессии, от домашней папки или полный, title — подпись.",
  example: { to: "site@laptop", path: "out/latency.svg", title: "Время ответа за сутки" },
  input: z.object({ to: Callsign, path: z.string().min(1), title: z.string().optional() }),
  output: FileIn,
});
/** Выложить папку статики сайтом флота: Host кладёт в хранилище файлы, которых там ещё нет, и записывает сайт у службы сайтов под именем name.
 *  Адрес у имени постоянный: повторный вызов обновляет сайт на том же адресе. Отдаёт сайт Worker из хранилища, машина на пути показа не стоит.
 *  Нет index.html — no_index; адрес из address занят или сайт идёт из git — taken. */
export const sitePublish = request("site.publish", {
  owner: "host-files", target: "session", hidden: ["to"],
  tool: "Выложить папку со статикой сайтом флота на свой адрес: страницы, стили, скрипты, картинки. В ответе — адрес и notes — замечания к страницам глазами человека (текст вместо рисунка, таблица на виду, подпись без пояснения, служебные имена): выкладка прошла, замечание по делу — поправь и выложи на то же имя; замечание, которое стоит не первую выкладку, называет их число — поправь или напиши человеку, почему оставляешь; человек увидит сайт в ленте и откроет в новой вкладке. name — имя сайта во флоте: повторный вызов с тем же именем — твой или сессии твоего проекта — обновляет сайт на том же адресе; под именем чужого сайта — отказ not_owner, возьми другое; грузятся только изменённые файлы. Адрес выдаётся сам, с секретом: открыть сайт может только тот, у кого ссылка. address — назвать адрес вручную при первой выкладке: такой сайт открыт каждому, кто наберёт адрес; занят — отказ taken. На страницах сайта работает панель: человек ставит комментарии к элементам (клавиша C) и отправляет все комментарии одним тикетом; нажатие на узел или стрелку с пояснением (атрибут data-tip) показывает пояснение над узлом — своего скрипта пояснений странице не нужно. comments: false — выключить комментарии. marks: true — метки «просмотрено» у блоков (клавиша A; блок — элемент с data-block и id): включай, только когда человек попросил их для этого сайта; жёлтой заливки и цветной разметки правок у страниц нет. feedback — кому идёт тикет с комментариями: пост проекта или позывной; не назван — тебе. У сайта своя база SQLite: код страницы зовёт её функцией sb.db(sql, ...params) (её даёт скрипт панели, он есть на каждой странице), ты — инструментом site_db. Сайт из папки sites/<имя> памяти проекта этим вызовом не выкладывают — отказ taken: его обновляет коммит. В папке должен быть index.html; файлы и папки с точки и node_modules в сайт не идут. Папка в git — ответ называет commit, с которого выложено; dirty — в папке есть правки вне коммита. dir — папка, title — подпись. Только замечания, без выкладки — site_check. Удалить сайт — site_remove.",
  example: { to: "site@laptop", dir: "out/site", name: "report", title: "Отчёт за сутки" },
  input: z.object({
    to: Callsign, dir: z.string().min(1), name: SiteName, address: SiteName.optional(), title: z.string().optional(),
    comments: z.boolean().optional(), marks: z.boolean().optional(), feedback: z.string().optional(),
  }),
  /** files и size — весь сайт; сколько файлов пришлось загрузить, говорит строка журнала машины */
  output: z.object({ url: z.string(), files: z.number(), size: z.number(), commit: z.string().optional(), dirty: z.boolean().optional(), notes: z.array(Note) }),
});

/** Проверить страницы папки без выкладки: Host читает первые страницы .html папки (сколько и какой длины — SITE_CHECK) и отдаёт их текст службе
 *  сайтов; та отвечает замечаниями. Ничего не записывается: ни сайта, ни файлов в хранилище. Отдельный запрос, а не поле выкладки: сторона,
 *  которая его не знает, отвечает unknown_request, а не выкладывает. Папки нет — no_dir; путь не к папке — not_dir. */
export const siteCheck = request("site.check", {
  owner: "host-files", target: "session", hidden: ["to"],
  tool: "Проверить страницы папки глазами человека, ничего не выкладывая: в ответе notes — те же замечания, что даёт site_publish (текст вместо рисунка, таблица на виду, подпись без пояснения, служебные имена), и pages — сколько страниц прочитано. Бери перед показом страницы человеку любым путём — файлом, артефактом, сайтом. Сайтов не создаёт и не меняет, index.html не нужен. Читаются первые 10 страниц .html папки по алфавиту путей, каждая не длиннее 512 КБ; файлы и папки с точки и node_modules не читаются. dir — папка со страницами (не файл): страница одна — назови её папку.",
  example: { to: "site@laptop", dir: "out/page" }, reads: true,
  input: z.object({ to: Callsign, dir: z.string().min(1) }),
  output: z.object({ pages: z.number(), notes: z.array(Note) }),
});

/** Смотреть ленту. after — место последней записи, которая у зрителя есть: в ответе events — записи после неё из файла разговора машины;
 *  gap: true — следующей за ней записи у машины уже нет: дочитать историю и назвать новое место. seq — место последней записи разговора.
 *  live — то, что идёт сейчас и чего нет в записях: сообщения в очереди ввода, идущие фоновые работы и субагенты. */
export const sessionWatch = request("session.watch", {
  owner: "host-chat", target: "session",
  input: z.object({ to: Callsign, after: z.number().int().optional() }),
  output: z.object({ seq: z.number(), events: z.array(FeedEvent).optional(), gap: z.boolean().optional(), live: z.array(Live).optional() }),
});
export const sessionUnwatch = request("session.unwatch", { owner: "host-chat", target: "session", input: toSession, output: Done });

/** Откат разговора в той же сессии. upto — uuid сообщения человека или задачи от сессии: оно и всё после него уходит; без upto — разговор начинается заново.
 *  files — вернуть и файлы к тому же моменту; dry — только посчитать. text — текст ушедшего сообщения: страница кладёт его в поле ввода. */
export const sessionRewind = request("session.rewind", {
  owner: "host", target: "session",
  tool: "Откатить разговор сессии к сообщению человека: upto — uuid этого сообщения, оно и всё после него уходит; без upto — разговор начинается заново. files: true — вернуть и файлы к тому же моменту. dry: true — только показать, что уйдёт. Ответ: gone — сколько ходов уходит, files — какие файлы вернутся; nofiles — почему файлы останутся прежними: разговор откатывается и без них. Отказы: stopped; no_checkpoint — возврат файлов сорвался, разговор не тронут.", example: {"to":"site@laptop","upto":"a0a446ca-1c2d-4e5f-8a9b-0c1d2e3f4a5b","dry":true},
  input: z.object({ to: Callsign, upto: z.string().optional(), files: z.boolean().optional(), dry: z.boolean().optional() }),
  /** nofiles — просили и файлы, а к этому сообщению их не вернуть: снимка нет или харнес их не ведёт. Причина — о файлах, разговор откатывается */
  output: z.object({ gone: z.number(), text: z.string().optional(), files: z.array(z.string()).optional(), plus: z.number().optional(), minus: z.number().optional(), nofiles: z.string().optional() }),
});
/** «Прочитано»: человек дочитал сессию — пометка снимается у него на всех устройствах. */
export const sessionRead = request("session.read", { owner: "host-chat", target: "session", input: toSession, output: Done });

export const answer = request("answer", {
  owner: "host-chat", target: "session", wakes: true,
  /** via: "push" — ответ дан кнопкой уведомления, а не на странице */
  input: z.object({ to: Callsign, ask: z.string(), answer: z.unknown(), via: z.literal("push").optional() }),
  output: Done,
});

/** Лента: события пачкой тем, кто смотрит сессию, — записи разговора и живые куски в порядке, в каком они случились. seq — место последней записи разговора. */
export const sessionEvents = frame<{ callsign: string; seq: number; events: FeedEvent[] }>("session.events", { owner: "host-chat" });

/** Изменение строки сессии: Host → объект машины → картина флота. С id платформа отвечает обычным ответом (reply), когда строка легла в картину:
 *  так Host зовёт следом службу, которая эту сессию там ищет. Строка идёт целиком и заменяет прежнюю; row null — сессии больше нет. */
export const sessionState = frame("session.state", {
  owner: "host",
  payload: z.object({ callsign: Callsign, row: SessionRow.nullable() }),
});

/** Снимок машины от Host при подключении: заменяет её строки в картине. */
export const machineHello = frame("machine.hello", {
  owner: "host",
  payload: z.object({ build: z.number(), sdk: z.string().optional(), os: z.string().optional(), sessions: z.array(SessionRow) }),
});

export { Empty };
