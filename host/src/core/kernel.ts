// Ядро Host: реестр модулей, старт и остановка, связь, вход запросов и кадров, сборка опций запуска, Host глазами модуля.
import { Spec as SessionDoc, within } from "@sb/protocol";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  CALL_MS, contract, createApi, errFields, fail, httpTransport, isReply, kindOf, machineOf, newId, newSerial, ok, PROTO, proxyCalled, proxyChanged, proxyProbe, proxySeat, proxySecret, proxySessions, READ_MS, Refusal, replyLevel, sessionHistory, socketLink, stopwatch, visible,
  type Api, type Frame, type Halt, type Link, type LinkState, type Logger, type LogLine, type ProxySession, type Reply, type RequestDef, type SessionRow, type Spec, type TalkRecord, type Transport,
} from "@sb/protocol";
import { realClock, waitOr, type Clock } from "./clock.ts";
import { type Ctx, type DecideOpts, type HostApi, type Image, type Module, type ModulePoints, NotYet, type PermissionResult, type PointName, type QueryPart, type SessionApi, type Store } from "./contract.ts";
import { Holders, type HolderApi, type HoldFile } from "./holders.ts";
import { hostLogger } from "./journal.ts";
import { meter } from "./meter.ts";
import { clientPath, realDir } from "./paths.ts";
import { fileDial, proxyLink, type Dial, type ProxyLink } from "./proxy.ts";
import { AGY, CODEX, HALT_WORD, harnessOf, hiddenBy, isUp, ledgerAdd, say, TOOLS_LACK, toolName, turnEnd, type Changed, type CheckedFrameDef, type Ready } from "@sb/protocol";
import { agyEngine, type AgyOpts } from "./engine/agy.ts";
import { codexEngine } from "./engine/codex.ts";
import { hookDoor, type HookDoor } from "./engine/door.ts";
import { claudeEngine, type ClaudeSdk } from "./engine/claude.ts";
import type { Engine } from "./engine/engine.ts";
import { fleetPrompt } from "./prompt.ts";
import { cutLater, cutOf } from "./broken.ts";
import { OpenFailed, Session, quiet, type Parts } from "./session.ts";
import { MODES } from "./flags.ts";
import { coreModule, type CoreModule } from "./sessions.ts";
import { landed, shoot } from "./image.ts";
import { Raise } from "./raise.ts";
import { Removed } from "./removed.ts";
import { Roots } from "./root.ts";
import { begun, Disk, SEATED, StoreError, uncarried, type CoreRecord, type Rows, type Seen, type Waiting } from "./store.ts";
import { TalkLog } from "./talk.ts";

/** Почему закрылось соединение с флотом: слова провода — словами журнала; остальное закрывшая сторона назвала сама. */
const LINK_WHY: Record<string, string> = { ping: "на ping нет ответа: молчала сеть или стоял главный поток Host", open: "соединение не открылось за два такта" };
/** Предел вызова модуля на старте и при сборке опций. */
const MODULE_MS = 12_000;
const SHUTDOWN_MS = 30_000;
/** Сон компьютера: дослать историю и снимки. Меньше, чем ждёт ответа служба: отказ должен дойти. */
const DOZE_MS = 90_000;
const KILL_MS = 30_000;
/** Окружение машины, которое доходит до claude; остальное про Claude подброшено мимо Host. */
const OWN_ENV = /^(CLAUDE|ANTHROPIC)_/i;
const KEPT_ENV = new Set(["CLAUDE_CODE_GIT_BASH_PATH", "CLAUDE_CONFIG_DIR"]);
/** Сколько знаков первого сообщения идёт в заголовок. */
const TITLE_MAX = 80;
const POINTS: PointName[] = ["before", "end"];
/** Посредник машины в адресах кадров и строках журнала: часть машины. */
const PROXY = ".proxy";
/** Кадры посредника в Host: приёмник сверяет каждый схемой договора. */
const PROXY_FRAMES = new Map<string, CheckedFrameDef>([proxyCalled, proxySeat, proxyProbe].map((d) => [d.name, d as CheckedFrameDef]));

/** SDK машины: что нужно движку Claude и команда claude без сессии. */
export type Sdk = ClaudeSdk & { cli(args: string[], env: Record<string, string | undefined>, input?: string): Promise<{ code: number | null; out: string }> };

export type KernelOptions = {
  home: string;
  /** папка журнала машины: общая с Keeper; без неё — journal в папке данных */
  journal?: string;
  machine: string;
  fleet: string;
  /** адрес флота: https://… */
  base: string;
  /** пропуск машины: с ним Host говорит с флотом; до процессов сессий он не доходит */
  key: string;
  /** файл двери посредника машины: по нему Host открывает канал с ним */
  door: string;
  /** соединение канала с посредником; по умолчанию — настоящее, по файлу двери */
  dial?: Dial;
  build: number;
  sdkVersion: string;
  modules: Module[];
  sdk: Sdk;
  /** файл agy закреплённой версии на машине; нет — сессии на аккаунтах Antigravity не запускаются */
  agy?: () => string | undefined;
  /** файл программы codex закреплённой версии: его называет Keeper; нет — сессии на аккаунтах ChatGPT не запускаются */
  codex?: () => string | undefined;
  holders: HolderApi;
  /** соединение с объектом машины; по умолчанию — настоящее */
  connect?: (o: { onFrame: (f: Frame) => void; onState: (s: LinkState, why?: string) => void }) => Link;
  /** провод к службам; по умолчанию — POST /call */
  transport?: Transport;
  clock?: Clock;
  exit?: (code: number) => void;
  /** куда сказать «готов»: строка в stdout процесса, её читает Keeper */
  ready?: (line: Ready) => void;
};

export class StartError extends Error {
  readonly reasons: string[];
  constructor(reasons: string[]) {
    super(reasons.join("; "));
    this.reasons = reasons;
  }
}

/** Значение одной строкой, ключи объектов по алфавиту: отпечаток не зависит от порядка, в котором модули назвали свои вклады. */
const stable = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(stable).join(",")}]` : v && typeof v === "object" ? `{${Object.keys(v).filter((k) => (v as Record<string, unknown>)[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}` : JSON.stringify(v) ?? "null";

/** Отпечаток набора запуска по вкладам модулей: с ним сверяется набор, с которым поднят процесс, переживший подмену Host. */
export const launchPrint = (parts: Record<string, unknown>): string => createHash("sha256").update(stable(parts)).digest("hex").slice(0, 16);

/** Отказ запросу: сказанный словом или отказ ОС — нет файла, прав, места (у такой ошибки назван вызов ОС). Папку и файл называет вызывающий, и меняются
 *  они под рукой: это о них, а не об ошибке кода модуля. */
const refused = (e: unknown): Refusal | undefined =>
  e instanceof Refusal ? e : typeof (e as NodeJS.ErrnoException)?.syscall === "string" ? new Refusal("bad_dir", `ОС отказала: ${(e as Error).message}`) : undefined;

export type OpenOpts = {
  by: string; /** заголовок до первого слова SDK: начало первой задачи */ title?: string; mkdir?: boolean; /** имя занято — к нему первый свободный номер */ number?: boolean;
  /** прошлое разговора — память харнеса с номером id на этой машине. copy — открыть её копией: у копии свой разговор харнеса, исходный не трогается;
   *  upto — номер сообщения харнеса, которым память кончается */
  memory?: { id: string; copy?: boolean; upto?: string };
  /** отметка открытия в разговоре: способ (own — своя память харнеса на этой машине, memory — память из снимка), исходный разговор копии
   *  и место, до которого он взят */
  opened?: { way: "own" | "memory" | "history"; from?: string; upto?: number; /** место читается в момент отметки, перед самым запуском процесса: копия памяти харнеса берёт разговор источника, какой он в этот миг */ at?: () => number | undefined; was?: string; /** что это за разговор, словами человеку; нет — копия */ text?: string };
  /** строка сессии, которая открывает эту: её номер встаёт в запись, по её документу хозяева ставят неназванные ключи. Читается один раз */
  opener?: () => Promise<SessionRow | undefined>;
  /** отказать больше нечему, процесса ещё нет: положить файлы модулей под постоянным номером сессии. Не легли — отказ, и сессии нет */
  files?: (serial: string) => void;
  /** раздел модуля owner у новой сессии: хранилище знает, из какого снимка она встала */
  note?: { owner: string; value: unknown };
  /** открыть остановленной: процесса нет, пока её не запустят */
  stopped?: boolean;
};
/** Сессия, снятая на другом компьютере: её строки и то, что здесь у неё своё. lay — положить её память и файлы модулей на диск, ответ — номер разговора харнеса, под которым память встала; at — место
 *  снимка в разговоре флота; spec — правки документа; moved — прежняя машина её отпустила, а не умерла; by и point — кто и из
 *  какого снимка её сажает. */
export type Landing = { rows: Rows; cwd: string; lay: () => Promise<string>; at?: number; spec?: Partial<Spec>; moved?: boolean; by: string; /** что это за разговор, словами человеку */ text: string; point: string };

/** Дела, которые ведёт один модуль набора, словами отказа. */
const SOLE = { decide: "решения", archive: "архив сессий", proxied: "строка снимка посреднику", elicit: "формы" } as const;

/** У имени запроса, кадра, ключа документа и каждого дела — один хозяин: кто чем владеет и чем набор негоден (why пуст — годен). */
function owners(mods: Module[]) {
  const o = { requests: new Map<string, Module>(), frames: new Map<string, Module>(), specs: new Map<string, Module>(), fills: new Map<string, Module>(), sole: new Map<string, Module>(), why: [] as string[] };
  const claim = (map: Map<string, Module>, name: string, what: string, m: Module) => {
    const first = map.get(name);
    if (first) o.why.push(`${what}: два хозяина — ${first.name} и ${m.name}`);
    else map.set(name, m);
  };
  for (const m of mods) {
    for (const name of Object.keys(m.requests ?? {})) {
      claim(o.requests, name, `запрос ${name}`, m);
      if (!contract.request(name)) o.why.push(`запрос ${name} (${m.name}): нет в договоре`);
    }
    for (const name of Object.keys(m.frames ?? {})) claim(o.frames, name, `кадр ${name}`, m);
    for (const name of Object.keys(m.spec ?? {})) claim(o.specs, name, `ключ документа ${name}`, m);
    for (const name of Object.keys(m.fill ?? {})) claim(o.fills, name, `неназванный ключ документа ${name}`, m);
    for (const [name, what] of Object.entries(SOLE)) if (m[name as keyof typeof SOLE]) claim(o.sole, name, what, m);
  }
  return o;
}

/** Проверка набора без запуска: пустой список — годен. Ядро не строится — хранилище и журнал не открываются, на диск ничего не идёт.
 *  Модуль ядра называет свои имена без ядра: к ядру он обращается только в обработчиках. */
export const checkModules = (modules: Module[]): string[] => owners([coreModule(undefined as never), ...modules]).why;

export class Kernel {
  readonly sessions = new Map<string, Session>();
  readonly mods: Module[];
  readonly holders: Holders;
  readonly disk: Disk;
  /** файл разговора в журнале машины: записи разговоров сессий */
  readonly talk: TalkLog;
  readonly clock: Clock;
  readonly sdk: Sdk;
  /** движки сессий: харнес — по провайдеру документа сессии */
  private readonly engines: { claude: Engine; agy: Engine; codex: Engine };
  private readonly hooks: HookDoor;
  readonly version: string;
  readonly machine: string;
  readonly log: Logger;
  /** папка журнала машины */
  readonly journalDir: string;
  /** счётчики окна: сбои и возобновления процессов, время провайдера — модуль машины отдаёт их службе наблюдения */
  readonly meter = meter();
  /** очередь запусков: конец последнего занятого оборота цикла событий */
  private lane: Promise<void> = Promise.resolve();
  readonly o: KernelOptions;
  shutting: Promise<void> | undefined;
  /** хозяева имён и дел набора */
  private readonly own: ReturnType<typeof owners>;
  /** канал с посредником машины */
  private via: ProxyLink | null = null;
  /** снимок сессий посреднику: идущий и следующий за ним */
  private snapping: Promise<void> | null = null;
  private snapNext: Promise<void> | null = null;
  private abort = new AbortController();
  /** Host останавливается: старт и ожидания запуска кончаются */
  readonly stopped = new Promise<null>((r) => this.abort.signal.addEventListener("abort", () => r(null), { once: true }));
  /** сколько раз рвался канал с посредником */
  private drops = 0;
  private inflight = new Set<Promise<unknown>>();
  private link: Link | null = null;
  /** объект машины принял соединение (hello.ok): до него кадры не идут */
  private accepted = false;
  /** компьютер засыпает: Host отвечает, как машина без связи, — просьба подождёт, пока компьютер встанет. saved — всё сохранено, связь закрывается */
  private dozing: "saving" | "saved" | null = null;
  /** строки сессий, которые ещё ложатся в картину: номер кадра → кто ждёт ответа платформы */
  private pending = new Map<string, (r: Reply) => void>();
  private api: Api;
  /** имена сессий и номера разговоров харнеса, которые открываются прямо сейчас */
  private opening = new Set<string>();
  /** убранные сессии, чья память ещё на диске */
  readonly removed: Removed;
  /** корневые сессии проектов: отказы и подъём упавшей */
  readonly roots = new Roots(this);
  /** сессии с прошлым из архива: копия, перенос, новый компьютер */
  readonly raise = new Raise(this);
  /** модуль ядра: запросы о сессиях */
  readonly core: CoreModule;
  /** строка журнала прямо сейчас уходит в ленту сессии */
  private showing = false;

  constructor(o: KernelOptions) {
    this.o = o;
    this.machine = o.machine;
    this.clock = o.clock ?? realClock;
    this.sdk = o.sdk;
    this.version = o.sdkVersion;
    this.holders = new Holders(o.holders, this.clock);
    this.journalDir = o.journal ?? join(o.home, "journal");
    this.log = hostLogger(this.journalDir, o.machine, o.fleet, () => this.clock.now(), (l) => this.show(l));
    // дверь событий хуков — одна на Host: её берут движки, чьи харнесы дают точки хода хук-командами
    this.hooks = hookDoor({ file: join(o.home, "hook-door.port"), warn: (why) => this.log.warn("agy_hooks", { why }) });
    const agy: AgyOpts = { bin: o.agy ?? (() => undefined), dir: join(o.home, AGY), door: this.hooks, clock: this.clock };
    this.engines = { claude: claudeEngine(o.sdk, o.sdkVersion, this.clock, this.log), agy: agyEngine(agy), codex: codexEngine({ bin: o.codex ?? (() => undefined), dir: join(o.home, CODEX), door: this.hooks, clock: this.clock }) };
    try {
      this.disk = new Disk(join(o.home, "store"));
      this.removed = new Removed(this);
    } catch (e) {
      // причина — в журнал машины: при лежащем Host агент читает её оттуда
      if (e instanceof StoreError) this.log.error("store", { word: "check_failed", why: e.message });
      throw e instanceof StoreError ? new StartError([e.message]) : e;
    }
    this.talk = new TalkLog(this.journalDir, this.disk);
    this.core = coreModule(this);
    this.mods = [this.core, ...o.modules];
    this.own = owners(this.mods);
    this.api = createApi(o.transport ?? httpTransport({ base: o.base, key: o.key }));
  }

  /** Беда сессии — на виду: строка журнала уровня warn или error, названная сессией этой машины, уходит живым куском trouble в её ленту —
   *  той же дорогой, что куски движка. Правило одно и здесь: кто бы ни написал строку, человек видит её там же, где разговор.
   *  Строка, рождённая самим показом (сбой модуля на этом событии), в ленту не идёт: круга нет. */
  private show(l: LogLine): void {
    if (l.level === "info" || this.showing || typeof l.callsign !== "string") return;
    const s = this.sessions.get(l.callsign);
    if (!s) return;
    this.showing = true;
    try {
      s.tell({ t: "trouble", level: l.level, msg: l.msg, ...(typeof l.why === "string" && l.why ? { why: l.why } : {}), at: l.t });
    } finally {
      this.showing = false;
    }
  }

  // ───────────────────────── реестр и вызов модулей ─────────────────────────

  /** Модуль набора, который ведёт это дело один. */
  sole(name: keyof typeof SOLE): Module | undefined {
    return this.own.sole.get(name);
  }

  /** Вызов кода модуля вне запроса: ошибка — строка журнала, модуль работает дальше; ядро и остальные модули её не чувствуют. */
  private guard<T>(m: Module, where: string, s: Session | undefined, fn: () => T): T | undefined {
    const callsign = s?.callsign;
    const failed = (e: unknown) => {
      if (e instanceof Refusal) this.log.warn(where, { module: m.name, callsign, word: e.word, why: e.why });
      else this.log.error(where, { module: m.name, callsign, word: "module_failed", ...errFields(e) });
      return undefined;
    };
    try {
      const r = fn();
      return (r instanceof Promise ? r.catch(failed) : r) as T;
    } catch (e) {
      return failed(e);
    }
  }

  /** Вызов всем модулям сессии по порядку списка. */
  each(s: Session, where: string, fn: (mod: Module, view: SessionApi) => unknown): void {
    for (const m of this.mods) this.guard(m, where, s, () => fn(m, s.facade(m)));
  }

  rowsOf(s: Session): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const m of this.mods) if (m.row) Object.assign(out, this.guard(m, "row", s, () => m.row!(s.facade(m))) ?? {});
    for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
    return out;
  }

  changed(c: Changed): void {
    this.toProxy(c);
    for (const m of this.mods) this.guard(m, "on.changed", undefined, () => m.on?.changed?.(c));
  }

  /** Слово службы «изменилось» — посреднику: ключи и лестница, правила замены, «обновить лимиты». Канала нет — слово не уходит:
   *  открытие канала для посредника и значит «изменилось всё». */
  private toProxy(c: Changed): void {
    if (!this.via?.door()) return;
    const word = c.kind === "keys" || c.kind === "rewrite" ? { what: c.kind } : c.kind === "limits" ? { what: c.kind, at: c.at ?? this.clock.now() } : undefined;
    if (word) void this.via.call(proxyChanged, word).catch((e: unknown) => this.log.warn("proxy_changed", { word: (e as Refusal).word ?? "no_proxy", why: `слово «${c.kind}» посреднику не передано: ${say(e)}` }));
  }

  // ───────────────────────── опции запуска ─────────────────────────

  private env(extra?: Record<string, string>): Record<string, string | undefined> {
    // свой таймер Claude Code в сессиях флота выключен: расписание живёт в определении проекта и в стуках мастерской, а не в разговоре
    return { ...process.env, ...extra, DISABLE_UPDATES: "1", CLAUDE_CODE_HARBOR_KITE: "0", CLAUDE_CODE_DISABLE_CRON: "1" };
  }

  /** Вклады модулей в query(): у ключа один хозяин, второй — конфликт. */
  /** doc — документ, для которого собрать запуск вместо документа записи: проверка правки до того, как она легла в запись. */
  async parts(s: Session, ms?: number): Promise<Parts> {
    const conflicts: string[] = [];
    const env: Record<string, string> = {};
    let servers: Record<string, unknown> = {};
    const settings: Record<string, unknown> = {};
    const options: Record<string, unknown> = {};
    const proxy: { window?: number } = {};
    const holders = new Map<string, string>();
    const claim = (word: string, target: Record<string, unknown>, from: Record<string, unknown> | undefined, who: string) => {
      for (const [k, v] of Object.entries(from ?? {})) {
        if (v === undefined) continue;
        const first = holders.get(`${word} ${k}`);
        if (first) conflicts.push(`${word} ${k}: два хозяина — ${first} и ${who}`);
        holders.set(`${word} ${k}`, who);
        target[k] = v;
      }
    };
    const subs: Array<{ m: Module; p: ModulePoints }> = [];
    const live = this.mods.filter((m) => m.compose);
    let wait: NotYet | undefined;
    /** вклады модулей, которые идут в отпечаток запуска */
    const printed: Record<string, unknown> = {};
    const got = await Promise.all(
      live.map((m) => {
        // вклад, которого ядро больше не ждёт, модуль останавливает по сигналу: работы без хозяина после отказа не остаётся
        const late = new AbortController();
        return waitOr<QueryPart | undefined>(this.clock, Promise.resolve().then(() => m.compose!(s.facade(m), AbortSignal.any([late.signal, this.abort.signal]))), MODULE_MS, () => {
          late.abort();
          conflicts.push(`${m.name}: compose не вернулся за ${MODULE_MS / 1000} с`);
          return undefined;
        }).catch((e: unknown) => {
          if (e instanceof NotYet) return void (wait = e);
          conflicts.push(`${m.name}: ${e instanceof Refusal ? `${e.word}${e.why ? ` — ${e.why}` : ""}` : errFields(e).why}`);
          return undefined;
        });
      }),
    );
    live.forEach((m, i) => {
      const part = got[i];
      if (!part) return;
      const { env: e, settings: st, points, window, ...rest } = part;
      // отпечаток набора запуска: что модули дали процессу и чего на ходу ему не сменить. Вклада ядра в нём нет: режим и настройки документа
      // ядро применяет живому процессу само, а чего харнес на ходу не умеет — перезапуском после хода. Модели тоже нет: её меняет на ходу
      // хозяин пары. Нет и окружения самого Host: оно своё у каждой сборки
      if (m !== this.core) {
        const { model: _model, ...options } = rest;
        const own = Object.entries({ env: e, settings: st, options }).filter(([, v]) => v !== undefined && Object.keys(v as object).length);
        // модуль без такого вклада в отпечатке не стоит: новый модуль без вклада в запуск процессов не перезапускает
        if (own.length) printed[m.name] = Object.fromEntries(own);
      }
      if (window) claim("окно", proxy, { window }, m.name);
      claim("env", env, e, m.name);
      claim("settings", settings, st, m.name);
      claim("опция", options, rest, m.name);
      if (points) subs.push({ m, p: points });
    });
    // секреты запуска подписывает посредник: секрет сессии — по её постоянному номеру, остальные называет движок харнеса. Host их не хранит.
    // Сервер инструментов флота — дверь посредника: пропуск машины и позывной ставит он, у процесса сессии — только её секрет
    let door = "", safe = "";
    const secrets: Record<string, string> = {};
    if (!conflicts.length && !wait) {
      const ids = [s.rec.serial, ...(this.engine(s.rec.spec).secrets ?? [])];
      const got = await this.onProxy(() => ((door = this.via!.door()!), Promise.all(ids.map((who) => this.via!.call(proxySecret, { who })))), ms);
      ids.forEach((who, i) => (secrets[who] = got[i]!.secret));
      // дверь для команды sb: секрет сессии — в адресе, как его читает команда
      safe = door.replace("://", `://${secrets[s.rec.serial]}@`);
      servers = { fleet: { type: "http", url: `${door}/mcp`, headers: { Authorization: `Bearer ${secrets[s.rec.serial]}`, ...(this.engine(s.rec.spec).able.turnEnd === true ? {} : { [TOOLS_LACK]: toolName(turnEnd.name) }) } } };
    }
    // общее для харнесов — отдельно; остальное — вклады в форме опций Claude Code: их понимает только его движок
    const { model, ...other } = options;
    const launch: Parts["launch"] = {
      env: this.env(safe ? { ...env, SB_DOOR: safe } : env), servers, append: fleetPrompt(s.callsign, this.engine(s.rec.spec).able.serverWords === true), proxy: door, secrets,
      ...(typeof model === "string" ? { model } : {}), ...(proxy.window ? { window: proxy.window } : {}), mode: s.rec.spec.mode ?? "all",
      decide: (tool, input, opts) => this.decide(s, tool, input, opts), elicit: (request, opts) => this.elicit(s, request, opts),
      points: this.points(s, subs),
    };
    return { launch, options: { ...other, ...(Object.keys(settings).length ? { settings } : {}) }, conflicts, print: launchPrint(printed), ...(wait ? { wait } : {}) };
  }

  /** Дело с посредником ради запуска сессии: канала нет или он оборвался под делом — дело ждёт следующего и идёт заново. ms — предел ожидания
   *  канала, когда спросивший ждёт ответа. Сессия, которая уже есть, предела не имеет: канал восстанавливает посредник, а сбой по часам снял бы
   *  её принятые сообщения и на холодном старте машины уронил бы все разом. Ожидание кончают остановка сессии и Host. */
  async onProxy<T>(work: () => Promise<T>, ms?: number): Promise<T> {
    for (;;) {
      if (!this.via!.door()) {
        const open = Promise.race([this.via!.open(), this.stopped]);
        await (ms ? within(open, ms, () => new Refusal("no_proxy", `посредник машины не на связи за ${ms / 1000} с — сессию не запустить`), this.clock) : open);
      }
      if (this.shutting) throw new Refusal("shutting_down");
      const was = this.drops;
      try {
        return await work();
      } catch (e) {
        if (was === this.drops) throw e;
      }
    }
  }

  /** Точки хода сессии — одна пара из точек вкладов всех модулей: точки, на которую никто не подписан, в ней нет. Подписчиков точки ядро зовёт
   *  по порядку списка модулей: у before выигрывает первый запрет, у end — первые слова возврата — дальше не зовём.
   *  Ошибка модуля — как любая его ошибка в сессии: строка журнала, точка идёт без его вклада. Предел точки — наибольший из названных. */
  private points(s: Session, subs: Array<{ m: Module; p: ModulePoints }>): ModulePoints {
    /** слова первого подписчика, кому есть что сказать; остальных не зовём */
    const word = async (name: PointName, call: (p: ModulePoints) => ReturnType<NonNullable<ModulePoints["before"]>>): Promise<string | undefined> => {
      for (const { m, p } of subs) {
        const r = p[name] && (await this.guard(m, `points.${name}`, s, () => call(p)));
        if (r) return r;
      }
    };
    const has = (name: PointName) => subs.some(({ p }) => p[name]);
    const limits = Object.fromEntries(POINTS.map((n) => [n, Math.max(0, ...subs.map(({ p }) => p.limits?.[n] ?? 0))]).filter(([, max]) => max));
    return {
      ...(has("before") ? { before: (call) => word("before", (p) => p.before!(call)) } : {}),
      // служебный ход — просьба самого Host: модули его конца не судят
      ...(has("end") ? { end: () => (s.rec.turn?.service ? undefined : word("end", (p) => p.end!())) } : {}),
      limits,
    };
  }

  /** Вклад самого ядра: режим и настройки из документа, опции движка Claude Code. Модель — у хозяина пары «провайдер · модель»; сервер инструментов флота встаёт при сборке запуска. */
  corePart(s: SessionApi): QueryPart & Record<string, unknown> {
    const { effort, mode, fast, style, thinking } = s.spec;
    const settings = { ...(fast !== undefined ? { fastMode: fast } : {}), ...(style ? { outputStyle: style } : {}), ...(thinking !== undefined ? { alwaysThinkingEnabled: thinking } : {}) };
    return {
      enableFileCheckpointing: true,
      includePartialMessages: true,
      permissionMode: MODES[mode ?? "all"],
      ...(effort ? { effort } : {}),
      ...(Object.keys(settings).length ? { settings } : {}),
    };
  }

  private async decide(s: Session, tool: string, input: Record<string, unknown>, opts: Record<string, unknown>): Promise<PermissionResult> {
    const m = this.sole("decide");
    if (!m) return (s.rec.spec.mode ?? "all") === "all" ? { behavior: "allow", updatedInput: input } : { behavior: "deny", message: "нет модуля вопросов" };
    const answer = await this.guard(m, "decide", s, () => m.decide!(s.facade(m), input, { ...opts, tool } as DecideOpts));
    return answer ?? { behavior: "deny", message: "module_failed" };
  }

  private async elicit(s: Session, request: Record<string, unknown>, opts: { signal: AbortSignal; requestId: string }): Promise<unknown> {
    const m = this.sole("elicit");
    const answer = m ? await this.guard(m, "elicit", s, () => m.elicit!(s.facade(m), request, opts)) : undefined;
    return answer ?? { action: "decline" };
  }

  /** Запуски процессов сессий — по одному на оборот цикла событий: между двумя запусками Host доходит до сокетов и таймеров. Сессии,
   *  поднятые разом (смена Host), иначе запускаются одной цепочкой: подключения к держателям, их приветствия и ответы служб ждут её
   *  конца, а пределы судят чужой ответ по часам стоящего Host. */
  turn(): Promise<void> {
    return (this.lane = this.lane.then(() => new Promise<void>((r) => setImmediate(r))));
  }

  // ───────────────────────── старт ─────────────────────────

  /** Только свои переменные: подброшенное на машине не доходит до процессов; папка Claude — своя. */
  private ownEnv(): void {
    const dropped = Object.keys(process.env).filter((k) => OWN_ENV.test(k) && !KEPT_ENV.has(k));
    for (const k of dropped) delete process.env[k];
    if (dropped.length) this.log.info("env_dropped", { why: `стёрто из окружения: ${dropped.join(", ")}` });
    process.env.CLAUDE_CONFIG_DIR = join(this.o.home, "claude");
    mkdirSync(process.env.CLAUDE_CONFIG_DIR, { recursive: true });
  }

  private refuseStart(reasons: string[]): void {
    if (!reasons.length) return;
    for (const why of reasons) this.log.error("gate", { word: "check_failed", why });
    throw new StartError(reasons);
  }

  async start(): Promise<void> {
    this.log.info("host_start", { build: this.o.build, sdk: this.version, modules: this.mods.map((m) => m.name) });
    this.ownEnv();
    this.refuseStart(this.own.why);
    // записи о процессах: к держателю этой загрузки и этого протокола подключаются; запись прежней загрузки — процесс мёртв; запись другого
    // протокола (Host вернули на прежнюю сборку) — процесс может быть жив, но подключаться нельзя: второй рядом не пускает замок держателя
    const seen = this.holders.records();
    const files = seen.flatMap((r) => r.file ?? []);
    for (const r of seen) if (r.off) this.log.warn("holder_skipped", { serial: r.id, word: r.off.word, why: `${r.off.why} — к держателю не подключаюсь` });
    const recs = this.disk.records();
    // сессий в базе нет, а живы процессы, которых она не знает: стёртая или неперенесённая база — Host принял бы их за чужие и снял. Процесс
    // убранной сессии знаком: прежний Host упал между её уборкой и уходом держателя
    const left = new Set(this.disk.removedAll().map((r) => r.session.serial)), alive = seen.filter((r) => r.off?.word !== "stale" && !left.has(r.id));
    if (!recs.length && alive.length) this.refuseStart([`в базе нет ни одной сессии, а у держателей живые процессы (${alive.map((r) => r.id).join(", ")}): хранилище стёрто или не перенесено — процессы не тронуты, чинит агент`]);
    // сессию убирали, когда прежний Host ушёл: удаление доводится после снятия её процесса — он снимается как процесс без хозяина
    const leaving: Array<Seen<CoreRecord>> = recs.filter((rec) => rec.remove !== undefined);
    for (const rec of recs) {
      if (rec.remove !== undefined) continue;
      // позывной сессии — имя@машина этого Host. Запись с чужой машиной (машину переименовали, базу перенесли) флот не увидит и не
      // достанет: она не поднимается, записи код не правит — чинит агент
      if (machineOf(rec.callsign) !== this.machine) {
        this.log.error("foreign_record", { callsign: rec.callsign, word: "foreign_machine", why: `запись сессии ${rec.callsign}: машина позывного ${machineOf(rec.callsign)}, машина Host ${this.machine} — сессия не поднята, запись не тронута; чинит агент` });
        continue;
      }
      if (rec.talk) this.talk.cut(rec.talk, (rec.seq = Math.max(rec.seq ?? 0, this.talk.end(rec.talk).seq)));
      this.sessions.set(rec.callsign, new Session(this, rec));
    }
    // остановка во время старта: старт возвращается — соединение не открывается, сессии не поднимаются
    const { stopped } = this;
    for (const m of this.mods) {
      if (this.shutting) return;
      if (!m.start) continue;
      const why = await waitOr<string | null>(this.clock, Promise.race([Promise.resolve().then(() => m.start!(this.hostFacade(m))).then(() => null), stopped]), MODULE_MS, () => `start не вернулся за ${MODULE_MS / 1000} с`).catch((e: unknown) => errFields(e).why);
      if (why) this.refuseStart([`${m.name}: ${why}`]);
    }
    if (this.shutting) return;
    const shut = await this.hooks.open().then(() => null, (x: unknown) => errFields(x).why);
    if (shut) this.refuseStart([shut]);
    for (const e of Object.values(this.engines)) {
      const why = await Promise.resolve(e.open?.()).then(() => null, (x: unknown) => errFields(x).why);
      if (why) this.refuseStart([`${e.harness}: ${why}`]);
    }
    // канал с посредником: без него сессии не поднять — ни секрета, ни двери для вызовов
    const via = (this.via = proxyLink({
      dial: this.o.dial ?? fileDial(this.o.door), clock: this.clock, log: this.log,
      // снимок — первым делом: до него дверь посредника даёт сессиям временный отказ
      opened: () => void this.snapshot().catch((e: unknown) => this.log.warn("proxy_snapshot", { word: (e as Refusal).word ?? "no_proxy", why: `снимок сессий после открытия канала не принят: ${say(e)}` })),
      closed: () => {
        this.drops++;
        for (const s of this.sessions.values()) s.torn();
      },
      frame: (f) => this.proxyFrame(f),
    }));
    await Promise.race([via.tried, stopped]);
    if (this.shutting) return;
    // «готов» — о самой машине: модули стартовали; связи с флотом и сессий строка не ждёт
    this.o.ready?.({ type: "ready", part: "host", build: this.o.build, pid: process.pid });
    const seated = this.disk.section<boolean>(SEATED);
    if (!seated.get()) {
      if (!recs.length) await Promise.race([this.raise.claim(), stopped]).catch((e: unknown) => this.refuseStart([`сессии машины не забраны: ${say(e)}`]));
      if (this.shutting) return;
      seated.set(true);
    }
    // сессию убирали, когда прежний компьютер погиб: просьба приехала с её строками и доводится здесь
    for (const { rec } of [...this.sessions.values()].filter((s) => s.rec.remove !== undefined)) this.sessions.delete(rec.callsign), leaving.push(rec);
    const live = [...this.sessions.values()].filter((s) => !s.rec.stopped && s.state !== "failed");
    // подъём начат раньше связи: просьба, пришедшая первой, застаёт запуск и решает его исход, а не гонится с ним. Канала с посредником ещё нет
    // (Host стартует раньше него на каждом холодном старте машины) — запуск ждёт его сам
    const work = live.map(async (s) => {
      const held = files.find((f) => f.id === s.rec.serial);
      // процесс прежнего харнеса: перевод разговора записан, а прежний Host ушёл раньше, чем снял процесс, — к такому не подключаются:
      // он снимается, новый харнес начинает свой разговор
      const alien = !!held && held.programs.length > 0 && !held.programs.some((p) => p.name === this.engine(s.rec.spec).harness);
      const live = held && !alien;
      quiet(s.begin(live ? "attach" : "resume", { why: live ? "attach" : "boot" }, undefined, alien ? "процесс прежнего харнеса: разговор переведён на другой" : undefined));
      await s.settled();
      // сессия не поднялась на процессе, пережившем подмену Host: процесс без хозяина снимается — запуск начнёт с разговора
      if (live && !isUp(s.state)) await this.clear(held.id, "сессия не поднялась");
    });
    this.connect();
    // процесс убираемой сессии не вышел: удаление стоит — память под живым процессом не убирается, следующий старт доведёт
    work.push(...files.filter((f) => !live.some((s) => s.rec.serial === f.id)).map(async (f) => {
      if (!(await this.killOrphan(f))) for (const rec of leaving.filter((r) => r.serial === f.id)) leaving.splice(leaving.indexOf(rec), 1);
    }));
    await Promise.race([Promise.all(work), stopped]);
    if (this.shutting) return;
    for (const rec of leaving) this.erase(rec, "удаление, начатое прежним Host, доведено");
    this.log.info("ready", { build: this.o.build });
    // упавшие до этого старта сами не поднимаются — кроме корневых
    for (const s of this.sessions.values()) if (s.state === "failed") this.roots.fell(s);
  }

  /** Процесс без хозяина — его нет в списке сессий или сессия на нём не поднялась: kill, старт ждёт его выхода с пределом. */
  private async killOrphan(f: HoldFile, why = "не в списке сессий"): Promise<boolean> {
    const callsign = [...this.sessions.values()].find((s) => s.rec.serial === f.id)?.callsign;
    this.log.warn("orphan_kill", { stop: true, by: `@${this.machine}`, serial: f.id, ...(callsign ? { callsign } : {}), why: `процесс ${callsign ?? f.id} (pid ${f.pid}): ${why} — kill` });
    const h = this.holders.connect(f);
    h.destroy();
    // выход подтверждается: держатель уходит сразу, а не ждёт хозяина до своего срока
    const out = await waitOr<boolean>(this.clock, h.exited.then((x) => (x.seq !== undefined && h.ack(x.seq), !x.lost)), KILL_MS, () => (this.log.warn("orphan_late", { serial: f.id, why: `держатель ${f.id} не вышел за ${KILL_MS / 1000} с после kill` }), false));
    h.detach();
    return out;
  }

  /** Снять прежний процесс сессии и дождаться его выхода: да — процесса нет. */
  async clear(serial: string, why: string): Promise<boolean> {
    const f = this.holders.records().find((r) => r.id === serial)?.file;
    return !f || (await this.killOrphan(f, why));
  }

  // ───────────────────────── связь ─────────────────────────

  private connect(): void {
    const { base, fleet, key } = this.o;
    const onFrame = (f: Frame) => this.onFrame(f);
    const onState = (st: LinkState, why?: string) => this.onLink(st, why);
    this.link = this.o.connect
      ? this.o.connect({ onFrame, onState })
      : socketLink({ url: `${base.replace(/^http/, "ws")}/m/${fleet}/${this.machine}`, hello: { type: "hello", proto: PROTO, key, role: "host" }, onFrame, onState });
  }

  private onLink(state: LinkState, why?: string): void {
    if (state !== "open") this.accepted = false;
    // соединение закрыто — с правом переподключения или без: ответа ждущие строки уже не получат
    if (state === "closed" || state === "stopped") for (const [id, done] of [...this.pending]) done(fail(id, "offline", "соединение оборвалось"));
    if (this.shutting) return;
    if (state === "open") {
      this.log.info("link_open");
    } else if (state === "closed") {
      this.log.info("link_closed", { why: LINK_WHY[why ?? ""] ?? why });
    } else if (state === "stopped") {
      this.log.error("link_stopped", { why: "пропуск машины не принят или этот Host вытеснен другим — Host не переподключается" });
      void this.shutdown("соединение с флотом закрыто без права переподключения");
    }
  }

  /** Кадр в соединение; нет соединения — не уходит: строки сессий уйдут снимком при открытии. */
  send(f: Frame): boolean {
    if (!this.link || !this.accepted) return false;
    return this.link.send(f);
  }

  private onFrame(f: Frame): void {
    if (isReply(f)) return void this.pending.get(f.id)?.(f);
    if (f.type === "hello.ok") {
      // соединение принято — снимок машины: заменяет её строки в картине
      this.accepted = true;
      this.link!.send({ type: "machine.hello", build: this.o.build, sdk: this.version, os: process.platform, sessions: [...this.sessions.values()].map((s) => s.hello()) });
      // слово службы могло потеряться, пока связи не было: посредник перечитывает ключи и правила на каждую принятую связь
      this.toProxy({ kind: "keys" });
      this.toProxy({ kind: "rewrite" });
      // Host останавливается: модули уже сворачиваются — принятое соединение их не будит
      if (!this.shutting) for (const m of this.mods) this.guard(m, "on.linked", undefined, () => m.on?.linked?.());
      return;
    }
    if (f.id) {
      const work = this.begun(f, true).then((r) => {
        // соединение оборвалось, пока запрос исполнялся: ответ не уходит — спросивший получит отказ своим пределом
        if (!this.link?.send({ ...r, to: f.from })) this.log.warn("reply_lost", { why: `ответ на ${f.type} не ушёл: соединения с флотом нет`, trace: f.trace });
        if (this.dozing === "saved") this.link?.close();
      });
      // ответ тоже уходит до stop модулей
      void this.begin(work);
      return;
    }
    const owner = this.own.frames.get(f.type);
    const handler = owner?.frames?.[f.type];
    if (!handler) return void this.log.warn("frame", { type: f.type, from: f.from, word: "unknown_request", why: `кадр ${f.type}: хозяина нет` });
    if (this.shutting) return;
    this.guard(owner, `frames.${f.type}`, undefined, () => handler(f, this.ctx(owner, f)));
  }

  /** Кадр посредника — хозяину кадра на этой машине: итог вызова, место сессии, просьба о пробе. */
  private proxyFrame(f: Frame): void {
    const owner = this.own.frames.get(f.type), handler = owner?.frames?.[f.type], def = PROXY_FRAMES.get(f.type);
    if (!handler || !def) return void this.log.warn("frame", { type: f.type, from: `${PROXY}@${this.machine}`, word: "unknown_request", why: `кадр посредника ${f.type}: хозяина нет` });
    const parsed = def.payload.safeParse(f);
    if (!parsed.success) return void this.log.warn("frame", { type: f.type, from: `${PROXY}@${this.machine}`, word: "bad_input", why: `кадр посредника ${f.type}: ${parsed.error.issues[0]?.path.join(".")} — ${parsed.error.issues[0]?.message}` });
    if (this.shutting) return;
    this.guard(owner, `frames.${f.type}`, undefined, () => handler({ ...(parsed.data as object), type: f.type }, this.ctx(owner, { ...f, from: `${PROXY}@${this.machine}` })));
  }

  /** Снимок живых сессий посреднику: сессии, у которых есть или поднимается процесс и известна пара. Обещание — посредник применил снимок,
   *  начатый после этого вызова: идущий снимок перемены ещё не видел — за ним уходит ещё один. Места из ответа — хозяину кадра proxy.seat:
   *  форма та же, что у кадра. Канала нет или посредник молчит — отказ словом. */
  snapshot(): Promise<void> {
    if (!this.snapping) return (this.snapping = this.snap().finally(() => (this.snapping = null)));
    return (this.snapNext ??= this.snapping.catch(() => {}).then(() => ((this.snapNext = null), this.snapshot())));
  }

  private async snap(): Promise<void> {
    if (!this.via) throw new Refusal("no_proxy", "посредник машины не на связи");
    const m = this.sole("proxied");
    const sessions: ProxySession[] = [...this.sessions.values()].filter((s) => s.state !== "stopped" && s.state !== "failed").flatMap((s) => {
      const line = m && this.guard(m, "proxied", undefined, () => m.proxied!(s.facade(m)));
      return line ? [{ serial: s.rec.serial, callsign: s.callsign, ...(s.rec.spec.project ? { project: s.rec.spec.project } : {}), harness: s.harness, pair: line.pair, ...(line.seat ? { seat: line.seat } : {}), ...(line.wait !== undefined ? { wait: line.wait } : {}) }] : [];
    });
    const { seats } = await this.via.call(proxySessions, { sessions });
    for (const seat of seats) this.proxyFrame({ ...seat, type: "proxy.seat" });
  }

  /** Сессия ушла из живых: посредник должен применить снимок без неё. Канала нет — снимок уйдёт первым делом при его открытии. */
  async settle(callsign: string): Promise<void> {
    if (!this.via?.door()) return void this.log.info("proxy_snapshot", { callsign, why: `${callsign}: посредник не на связи — снимок без неё уйдёт при открытии канала` });
    await this.snapshot().catch((e: unknown) => this.log.warn("proxy_snapshot", { callsign, word: (e as Refusal).word ?? "no_proxy", why: `${callsign}: снимок без неё посредник не подтвердил — ${say(e)}; уйдёт при открытии канала` }));
  }

  private ctx(m: Module, f: Frame): Ctx {
    return { from: f.from ?? `@${this.machine}`, trace: f.trace, log: this.log.with({ module: m.name, trace: f.trace }), signal: this.abort.signal };
  }

  /** Начатый запрос — из соединения и от модуля: остановка ждёт его раньше stop модулей. */
  private begun(f: Frame, fresh = false): Promise<Reply> {
    return this.begin(this.serve(f, fresh));
  }

  /** Начатое: остановка и сон ждут его конца. Отказом оно не кончается. */
  begin<T>(work: Promise<T>): Promise<T> {
    this.inflight.add(work);
    void work.finally(() => this.inflight.delete(work));
    return work;
  }

  /** Запрос хозяину на этой машине: из соединения и от модуля — одна дорога. На каждый — строка журнала и отрезок host. fresh — просьба пришла
   *  соединением: уходящий Host и засыпающий компьютер новых не берут, а начатое доводят со всем, что оно просит у этой же машины. */
  private async serve(f: Frame, fresh: boolean): Promise<Reply> {
    const id = f.id ?? newId("r");
    const lap = stopwatch();
    const to = typeof f.to === "string" ? f.to : undefined;
    const done = (r: Reply, module?: string): Reply => {
      const ms = lap();
      this.log[replyLevel(r)]("request", { type: f.type, from: f.from, to, ms, ok: r.ok, word: r.error, why: r.why, trace: f.trace, module });
      return { ...r, ...(f.trace ? { trace: f.trace } : {}), spans: [{ part: "host", ms }] };
    };
    if (fresh && this.shutting) return done(fail(id, "shutting_down", "Host останавливается"));
    // сохранено — перемен на этом компьютере уже никто не увидит
    if (this.dozing && (fresh || this.dozing === "saved")) return done(fail(id, "offline", "компьютер засыпает"));
    const def = contract.request(f.type);
    const m = this.own.requests.get(f.type);
    const handler = m?.requests?.[f.type];
    if (!def || !m || !handler) return done(fail(id, "unknown_request", `${f.type}: такого запроса на этой машине нет`));
    const parsed = def.input.safeParse(f);
    if (!parsed.success) return done(fail(id, "bad_input", `${f.type}: ${parsed.error.issues.map((i) => `${i.path.join(".")} — ${i.message}`).join("; ")}`), m.name);
    if (def.target === "session" && !this.sessions.has(to ?? "")) return done(fail(id, "not_found", `${f.type}: сессии ${String(f.to)} нет на ${this.machine}`), m.name);
    if (def.target === "machine" && machineOf(to ?? "") !== this.machine) return done(fail(id, "not_found", `${f.type}: ${String(f.to)} — не эта машина`), m.name);
    if (def.hidden?.includes("to") && f.from !== to) return done(fail(id, "not_self", `${to}: ${f.type} — только о себе, зовёт сама сессия (${f.from})`), m.name);
    const s = def.target === "session" ? this.sessions.get(to ?? "") : undefined;
    try {
      return done(ok(id, await handler(parsed.data, this.ctx(m, f))), m.name);
    } catch (e) {
      const no = refused(e), { why, stack } = errFields(e);
      // отказать мог и диск самого Host, и запуск программы: слово запросу говорит о папке, а место в коде остаётся в журнале
      if (no && no !== e) this.log.warn("os_refused", { module: m.name, callsign: s?.callsign, type: f.type, trace: f.trace, why, stack });
      if (no) return done(fail(id, no.word, no.why), m.name);
      this.log.error("module_failed", { module: m.name, callsign: s?.callsign, type: f.type, trace: f.trace, why, stack });
      return done(fail(id, "module_failed", `${m.name}: ${why}`), m.name);
    }
  }

  /** Уснуть: нового не брать, довести начатое и сохранить своё у флота. Занят — остаётся как был; force — уснуть и под ходом: он продолжится на новом
   *  компьютере со своего снимка. Не сохранилось — отказ, и Host работает дальше. */
  async doze(force: boolean): Promise<{ saved: true } | { busy: string }> {
    // сама эта просьба встаёт в список начатых позже
    const begun = [...this.inflight];
    this.dozing = "saving";
    const work = async (): Promise<{ saved: true } | { busy: string }> => {
      await Promise.allSettled(begun);
      const held = force ? undefined : [...this.sessions.values()].find((s) => s.occupied);
      if (held) return { busy: `${held.callsign}: ${held.occupied}` };
      for (const m of this.mods) await m.save?.();
      return { saved: true };
    };
    try {
      const got = await within(work(), DOZE_MS, `не сохранился за ${DOZE_MS / 1000} с`, this.clock);
      this.dozing = "saved" in got ? "saved" : null;
      this.log.info("doze", "saved" in got ? { why: "сохранено — ухожу со связи" } : { why: got.busy });
      return got;
    } catch (e) {
      this.dozing = null;
      throw e;
    }
  }

  /** Запрос договора от ядра и модулей: своей сессии и машине — у себя, посреднику — каналом с ним, остальное — входом служб: и чужой машине, и
   *  Keeper. Права считает только он. Просит сессия этой машины — от её имени; служебное (machineOnly) и прочее — от имени машины. */
  async call<I, O>(def: RequestDef<I, O>, input: I, opts: { from?: string; trace?: string } = {}): Promise<O> {
    const trace = opts.trace ?? newId("t"), from = opts.from ?? `@${this.machine}`;
    if (def.target === "proxy") {
      if (!this.via) throw new Refusal("no_proxy", `${def.name}: посредник машины не на связи`);
      return this.via.call(def, input);
    }
    if ((def.target === "session" || def.target === "machine") && machineOf(String((input as { to?: unknown }).to ?? "")) === this.machine) {
      const r = await this.begun({ ...(input as object), type: def.name, id: newId("r"), trace, from });
      if (!r.ok) throw new Refusal(r.error ?? "module_failed", r.why);
      return r.result as O;
    }
    const own = !def.machineOnly && kindOf(from) === "session" && machineOf(from) === this.machine;
    return this.api.call(def, input, { trace, ...(own ? { as: from } : {}) });
  }

  /** Строка сессии легла в картину флота. Строка идёт соединением, запрос службе — своей дорогой, и под нагрузкой он строку обгонял: служба
   *  отвечала «такой сессии нет» (дев-флот, 23 дек. 2026, четыре раза за полминуты). Зовут перед запросом, который ищет сессию в картине. */
  async known(s: Session): Promise<void> {
    const id = newId("r"), laid = new Promise<Reply>((res) => this.pending.set(id, res));
    const r = !this.send({ type: "session.state", id, callsign: s.callsign, row: s.hello() }) ? fail(id, "offline", "нет соединения с флотом")
      : await waitOr<Reply>(this.clock, laid, READ_MS, () => fail(id, "timeout", `нет ответа за ${READ_MS / 1000} с`));
    this.pending.delete(id);
    if (!r.ok) throw new Refusal(r.error ?? "module_failed", `строка сессии ${s.callsign} во флот не легла: ${r.why ?? r.error}`);
  }

  // ───────────────────────── сессии ─────────────────────────

  /** Проверка и заполнение ключей документа у модуля — с пределом вклада и старта: не вернулся — отказ словом. Применение правки (applied)
   *  сюда не входит: смена модели у живого процесса ждёт его 30 с своим пределом и сама возвращает прежнее (эталон 24). */
  bounded<T>(m: Module, what: string, fn: () => T | Promise<T>): Promise<T> {
    return within(Promise.resolve().then(fn), MODULE_MS, `${m.name}: ${what} не вернулся за ${MODULE_MS / 1000} с`, this.clock);
  }

  /** Ключи документа проверяют их хозяева: негодное значение — отказ словом хозяина. */
  /** dropped — ключи, которые правка снимает (null): документ проверки — уже без них, и хозяева видят их среди изменённых. */
  async checkSpec(patch: Record<string, unknown>, s: Session | null, dropped: string[] = []): Promise<void> {
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      const owner = this.own.specs.get(key);
      if (!owner) throw new Refusal("bad_spec", `ключ ${key}: хозяина нет на этой машине`);
      await this.bounded(owner, `spec.${key}`, () => owner.spec![key]!(value, s ? s.facade(owner) : null));
    }
    const whole = Object.fromEntries(Object.entries({ ...s?.rec.spec, ...patch }).filter(([key]) => !dropped.includes(key))) as Spec;
    const keys = [...Object.keys(patch).filter((key) => patch[key] !== undefined), ...dropped];
    for (const m of this.mods) if (m.doc) await this.bounded(m, "doc", () => m.doc!(whole, keys));
  }

  /** Движок, который ведёт харнес сессии с таким документом. */
  engine(spec: Pick<Spec, "key">): Engine {
    return this.engines[harnessOf(spec.key)];
  }

  /** Рабочая папка на этой машине; make — нет её — создаётся пустой. */
  folder(cwd: string, make?: boolean): string {
    const dir = clientPath(cwd, homedir());
    if (dir && make) mkdirSync(dir, { recursive: true });
    if (!dir) throw new Refusal("bad_dir", `папка ${JSON.stringify(cwd)} не от ~ и не полная`);
    if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Refusal("bad_dir", `папки ${cwd} нет на ${this.machine}`);
    return realDir(dir);
  }

  /** Записи разговора из истории флота — страницами, пока не дойдёт до места after: в ответе бывают и записи раньше него. found — дальше
   *  страницы с этой записью не идти. Не ответила — отказ словом. */
  private async told(talk: string, after: number, found?: (r: TalkRecord) => boolean): Promise<TalkRecord[]> {
    const head: TalkRecord[] = [];
    // страниц сколько угодно, а предел у чтения общий — как у любого вызова; Host уходит — чтение останавливается на границе страницы
    const end = this.clock.now() + CALL_MS;
    for (let before: number | undefined; ; ) {
      if (this.abort.signal.aborted) throw new Refusal("shutting_down");
      const left = end - this.clock.now();
      if (left <= 0) throw new Refusal("timeout", `история разговора ${talk}: не прочитана за ${CALL_MS / 1000} с — страницам нет конца`);
      const page = await within(this.call(sessionHistory, { talk, limit: 200, ...(before ? { before } : {}) }), Math.min(READ_MS, left), `история разговора ${talk}: службы не ответили за ${READ_MS / 1000} с`, this.clock);
      head.unshift(...page.records);
      before = page.records[0]?.seq;
      if (!page.cut || !before || before <= after + 1 || (found && page.records.some(found))) return head;
    }
  }

  /** Записи разговора с места seq: с машины, а ушедшие с неё — из истории. */
  async recordsFrom(talk: string, seq: number): Promise<TalkRecord[]> {
    return this.talk.after(talk, seq - 1) ?? (await this.told(talk, seq - 1)).filter((r) => r.seq >= seq);
  }

  /** Место входящего с этим номером сообщения: на машине, а ушло с неё — в истории. Нет нигде или история не ответила — undefined. */
  async placeOf(talk: string | undefined, id: string): Promise<number | undefined> {
    if (!talk) return undefined;
    const it = (r: TalkRecord) => r.kind === "in" && r.id === id;
    return this.talk.find(talk, id) ?? (await this.told(talk, 0, it).catch(() => [])).find(it)?.seq;
  }

  /** Документ входит в ядро по договору, откуда бы он ни пришёл — из запроса, из точки архива или правила обращений: ключа, которого в договоре
   *  нет, в документе сессии здесь не будет. Снятое названо в журнале: потеря не молчаливая. */
  private document(given: object): Spec {
    const doc = SessionDoc.safeParse(given);
    if (!doc.success) throw new Refusal("bad_spec", doc.error.issues.map((i) => `${i.path.join(".")} — ${i.message}`).join("; "));
    const spec = doc.data;
    const dropped = Object.keys(given).filter((key) => !(key in spec));
    if (dropped.length) this.log.warn("doc_keys", { callsign: `${spec.name}@${this.machine}`, keys: dropped, why: `ключей ${dropped.join(", ")} нет в договоре документа сессии — в документ новой сессии они не вошли` });
    return spec;
  }

  /** Записи разговора, которых модель не видела: видимые, после места after (0 — весь разговор) и до upto включительно. Берутся у машины (файл
   *  разговора — очередь истории: в нём и то, чего история ещё не приняла); начала там уже нет — оно читается из истории флота. Разговор
   *  копии начинается записями исходного: его называет её отметка «открыт». stale — отметка отката или очистки скрыла записи и до места after:
   *  память, которая до него дошла, негодна, и записи — с начала. История не ответила — отказ словом.
   *  Место upto дальше записей машины — разговор продолжали на другой: целиком он только в истории; нет его и там — отказ, а не начало. */
  async past(talk: string, { after, upto = Infinity }: { after: number; upto?: number }): Promise<{ records: TalkRecord[]; stale: boolean }> {
    let records = this.talk.after(talk, after);
    const whole = (list: TalkRecord[]) => upto === Infinity || upto <= after || list.at(-1)!.seq >= upto;
    if (!records || !whole(records)) {
      const head = await this.told(talk, after), known = head.filter((r) => r.seq > after), tail = this.talk.tail(talk, head.at(-1)?.seq ?? after);
      if (!tail.length && !known.length) throw new Refusal("no_history", `записей разговора ${talk} нет ни на машине, ни в истории флота`);
      records = [...known, ...tail];
      if (!whole(records)) throw new Refusal("talk_gap", `разговор ${talk} известен до записи ${records.at(-1)!.seq}, а нужен до ${upto}: машина, где он шёл дальше, ещё не дослала его — повторите`);
    }
    records = records.filter((r) => r.seq <= upto);
    if (hiddenBy(records).some(([from]) => from < after)) return { ...(await this.past(talk, { after: 0, upto })), stale: true };
    const shown = visible(records), first = after === 0 ? shown[0] : undefined;
    const source = first?.kind === "mark" && first.what === "open" && first.from && first.from !== talk ? await this.past(first.from, { after: 0, upto: first.upto }) : undefined;
    return { records: [...(source?.records ?? []), ...shown], stale: false };
  }

  async open(given: Spec, o: OpenOpts): Promise<Session> {
    if (this.shutting) throw new Refusal("shutting_down");
    const taken = (name: string) => this.sessions.has(`${name}@${this.machine}`) || this.opening.has(`${name}@${this.machine}`);
    let spec = this.document(given);
    if (o.number) for (let n = 1; taken(spec.name); n++) spec = { ...spec, name: `${given.name}-${n}` };
    const callsign = `${spec.name}@${this.machine}`;
    if (taken(spec.name)) throw new Refusal("name_taken", `${callsign} уже есть`);
    const cwd = this.folder(spec.cwd, o.mkdir);
    const mem = o.memory;
    const copy = mem?.copy ? mem.id : undefined;
    // один разговор харнеса — одна сессия: занятый продолжается только копией
    const talk = mem && !copy ? mem.id : undefined;
    const holder = talk ? this.holding(talk) : undefined;
    if (holder) throw new Refusal("conversation_taken", `разговор ${talk} ведёт ${holder.callsign}`);
    // разговор занят на всё время открытия, как позывной: второе открытие той же памяти, пришедшее посреди проверок, получает отказ
    if (talk && this.opening.has(talk)) throw new Refusal("conversation_taken", `разговор ${talk} прямо сейчас открывает другая сессия`);
    // заголовок до первого слова SDK: сессии, не названной в документе, — начало первой задачи
    const title = !spec.title && o.title ? o.title.trim().split(/\r?\n/)[0]!.slice(0, TITLE_MAX) : undefined;
    const rec: CoreRecord = { serial: newSerial(), callsign, spec, cwd, sessionId: mem && !copy ? mem.id : randomUUID(), sdk: this.version, stopped: false, ...(o.stopped ? { fresh: true as const } : {}), by: o.by, since: this.clock.now(), ...(copy ? { fork: copy, base: copy } : {}), ...(mem?.upto ? { upto: mem.upto } : {}),
      // прошлое вёл другой харнес либо в памяти его нет: запуск даст вид с начала — разговор называет отметка «открыт»
      ...(o.opened?.way === "history" ? { view: { after: 0 } } : {}), ...(title ? { title } : {}) };
    // открыта своей памятью харнеса: кэш провайдера тот же, что у прошлого разговора — его называет источник
    const pastTalk = o.opened && o.opened.way !== "history" ? o.opened.from : undefined;
    const pastUpto = o.opened?.at?.() ?? o.opened?.upto;
    let s: Session, parts: Parts | undefined;
    this.opening.add(callsign);
    if (talk) this.opening.add(talk);
    try {
      // неназванный ключ документа ставит модуль, который знает его значение: оно записано в документ, а не подразумевается.
      // Правило одно для всех ключей: модуль видит документ открываемой сессии и документ сессии, которая её открывает
      const opener = await o.opener?.();
      if (opener?.serial) rec.openerSerial = opener.serial;
      for (const [key, owner] of this.own.fills) {
        if ((spec as Record<string, unknown>)[key] !== undefined) continue;
        const value = await this.bounded(owner, `fill.${key}`, () => owner.fill![key]!(spec, opener?.spec));
        if (value !== undefined) (spec as Record<string, unknown>)[key] = value;
      }
      await this.checkSpec(spec, null);
      s = new Session(this, rec);
      // разговор флота у новой сессии и у копии свой
      s.talkId();
      if (pastTalk) s.follows(pastTalk, pastUpto);
      // остановленной части запуска не нужны: их соберёт её первый запуск
      if (!o.stopped) parts = await this.parts(s, READ_MS);
      if (parts?.conflicts.length) throw new Refusal("open_failed", parts.conflicts.join("; "));
      o.files?.(rec.serial);
    } catch (e) {
      this.gone(rec, () => this.disk.dropSession(rec.serial));
      throw e;
    } finally {
      this.opening.delete(callsign);
      if (talk) this.opening.delete(talk);
    }
    this.sessions.set(callsign, s);
    this.disk.tx(() => {
      s.save();
      if (o.note) this.disk.section(o.note.owner, rec.serial).set(o.note.value);
    });
    this.log.info("open", { callsign, cwd, from: o.by });
    s.sync();
    // разговор открыт с прошлым: отметка — чем и откуда; у копии ею начинается её разговор. Пишется до запуска процесса, вместе с записью сессии
    if (o.opened) {
      const upto = o.opened.at?.() ?? o.opened.upto;
      if (pastTalk && upto !== undefined) s.follows(pastTalk, upto);
      s.record({ kind: "mark", what: "open", harness: s.harness, way: o.opened.way, ...(o.opened.was ? { was: o.opened.was } : {}), by: o.by, ...(o.opened.from ? { from: o.opened.from } : {}), ...(upto !== undefined ? { upto } : {}), ...(o.opened.text ? { text: o.opened.text } : {}) });
    }
    if (o.stopped) return (await s.stop({ why: "folder", by: o.by }), s);
    try {
      await s.begin(copy ? "fork" : mem ? "resume" : "spawn", { why: "open", by: o.by }, parts);
    } catch (e) {
      // сессия создана и ведёт свой сбой сама: отказ называет её — открывший знает позывной
      throw new OpenFailed(say(e), s);
    }
    return s;
  }

  /** Кто ведёт этот разговор харнеса или носит этот постоянный номер. */
  private holding(talk: string, serial?: string): Session | undefined {
    return [...this.sessions.values()].find((x) => x.rec.sessionId === talk || x.rec.serial === serial);
  }

  /** Сессии с другого компьютера встают на своих строках, все или ни одной. Здешнее — позывной, папка, разговор харнеса; процесса, его хода,
   *  работ и сбоя здесь не было: что оборвал переезд, сессия узнаёт от нового процесса. Память проекта и прочее, что отдано разговору, даётся заново: файлы и пути тут другие (replaced).
   *  Файлы ложатся, когда отказать уже нечему: под тем же номером здесь могла стоять живая. */
  async seat(list: Landing[]): Promise<Session[]> {
    const held: string[] = [];
    try {
      return await this.seated(list, (...names) => names.forEach((x) => (held.push(x), this.opening.add(x))));
    } finally {
      for (const x of held) this.opening.delete(x);
    }
  }
  private async seated(list: Landing[], hold: (callsign: string, talk: string) => void): Promise<Session[]> {
    const ready: Array<Pick<Landing, "by" | "text" | "point" | "lay"> & { rec: CoreRecord; cut: Halt | undefined; section: Record<string, unknown>; input: Array<[string, Waiting]> }> = [];
    for (const { rows, cwd, lay, at = 0, spec: patch = {}, moved, by, text, point } of list) {
      const old = rows.session, { turn, broken } = old, { session: was, section } = landed({ session: old, section: rows.section });
      // снимок мог сделать Host прежней сборки: ключей, которых в договоре больше нет, документ не несёт
      const spec = this.document({ ...was.spec, ...patch }), callsign = `${spec.name}@${this.machine}`;
      if (this.sessions.has(callsign) || this.opening.has(callsign)) throw new Refusal("name_taken", `${callsign} уже есть`);
      // сессия вернулась на машину, где прежняя её запись осталась неубранной
      const { sessionId: sid } = was, holder = this.holding(sid, was.serial);
      if (holder) throw new Refusal("conversation_taken", `разговор ${sid} ведёт ${holder.callsign}`);
      if (this.opening.has(sid)) throw new Refusal("conversation_taken", `разговор ${sid} прямо сейчас открывает другая сессия`);
      hold(callsign, sid);
      if (moved) await this.checkSpec(spec, null);
      // компьютер погиб после снимка — разговор мог уйти дальше: номера записей продолжаются с последнего, который приняла история, а взятое ею
      // сообщение второй раз не идёт. Отпущенная сессия снята уже остановленной
      const talk = was.talk && !moved ? await this.told(was.talk, at) : [], later = talk.filter((r) => r.seq > at);
      const taken = new Set(later.flatMap((r) => (r.kind === "in" && r.id ? [r.id] : [])));
      // ход оборван на прежнем компьютере: идущим его застал снимок либо после снимка его начало последнее входящее, а конца в истории нет
      const beat = later.findLast((r) => !r.under && (r.kind === "in" || r.kind === "end"));
      // вложения дал прежний компьютер: здесь их дадут заново, а письма не даст никто — они остаются; отданное прежнему процессу и не взятое им в ход —
      // снова в очереди
      const input = rows.input.flatMap(([id, { given: _given, carry = [], ...w }]): Array<[string, Waiting]> => [[id, w] as [string, Waiting], ...carry.map((a): [string, Waiting] => [a.id, uncarried(a)])])
        .filter(([id, w]) => (!w.opts?.attach || w.letter) && !taken.has(id));
      // вид, который модель ещё не взяла, остаётся; иначе память кончается местом снимка
      const view = was.view && was.view.msg === undefined ? was.view : was.talk ? { after: at } : undefined;
      ready.push({
        cut: (beat ? beat.kind === "in" : begun(turn)) ? { why: moved ? "move" : "died", by: `@${this.machine}`, ...(moved ? {} : { text: "прежнего компьютера больше нет" }) } : undefined,
        rec: { ...was, callsign, spec, cwd, ran: was.ran ?? was.cwd, replaced: true, broken: { ...(moved ? (broken ?? cutOf(old, "")) : cutLater(old, talk, at, input.map(([, w]) => w))), moved: moved ? "asked" : "lost", told: undefined }, ...(was.talk ? { seq: Math.max(at, later.at(-1)?.seq ?? 0) } : {}), view, ...(moved ? { stopped: false } : {}) },
        section, input, by, text, point, lay,
      });
    }
    for (const r of ready) r.rec.sessionId = await r.lay();
    this.disk.tx(() => {
      for (const r of ready) {
        this.disk.seat(r.rec, r.section, r.input);
        if (r.rec.talk) this.talk.cut(r.rec.talk, r.rec.seq ?? 0);
      }
    });
    return ready.map(({ rec, cut, by, text, point }) => {
      const s = new Session(this, rec);
      // кэш провайдера — тот же, что у прошлого разговора: он и продолжается
      if (rec.talk) s.follows(rec.talk);
      this.sessions.set(rec.callsign, s);
      // отметка «с человеком» приехала с документом, а журнал ведёт её по позывному, и он здесь новый: по этой строке её находит мера забытых сессий
      if (rec.spec.human) this.log.info("update", { callsign: rec.callsign, keys: ["human"] });
      if (cut) s.cut(cut);
      s.record({ kind: "mark", harness: s.harness, what: "open", way: "memory", by, text });
      this.log.info("raise", { callsign: rec.callsign, sid: rec.sessionId, point, why: "сессия с другого компьютера" });
      s.sync();
      return s;
    });
  }

  /** Сессии больше нет — одно место на уборку по просьбе, доведённую стартом и отказ в открытии: строки уходят, и модули убирают своё. */
  private gone({ callsign, serial }: Pick<CoreRecord, "callsign" | "serial">, drop: () => void): void {
    const own = this.disk.sections(serial);
    drop();
    for (const m of this.mods) void this.guard(m, "on.removed", undefined, () => m.on?.removed?.(callsign, serial, own[m.name]));
  }

  /** Процесса у сессии нет — уходят строки базы, а с диска потом и разговоры харнеса, которые она вела (слово пользователя 22 дек.: «удалять с
   *  диска»): архив мог последней точки не принять, и до того строки ждут — дописать её больше не из чего. */
  private erase(rec: Seen<CoreRecord>, why?: string, moving?: boolean): void {
    this.gone(rec, () => this.removed.add(rec, moving));
    this.log.info("remove", { callsign: rec.callsign, stop: true, word: "remove", by: rec.remove || `@${this.machine}`, why: why ?? HALT_WORD.remove });
    // событие флота — отсюда: удаление по запросу и удаление, доведённое стартом после подмены Host, кончаются здесь; по нему выкладка
    // отличает убранную сессию от пропавшей
    quiet(this.call(ledgerAdd, { what: "session.removed", machine: this.machine, callsign: rec.callsign, text: `${rec.callsign} убрана` }).catch((e: unknown) => this.log.warn("ledger", { callsign: rec.callsign, what: "session.removed", why: `журнал событий флота не принял запись: ${(e as Error).message}` })));
  }

  /** Сессия убрана: записи и разделов нет, из картины снята. */
  forget(s: Session): void {
    this.sessions.delete(s.callsign);
    this.erase(s.rec, undefined, s.moving);
    this.send({ type: "session.state", callsign: s.callsign, row: null });
  }

  /** Файлы сессии у всех модулей — пути от папки данных Host. */
  files(serial: string): string[] {
    return this.mods.flatMap((x) => this.guard(x, "files", undefined, () => x.files?.(serial)) ?? []);
  }

  // ───────────────────────── Host глазами модуля ─────────────────────────

  /** Снимок живой сессии модулю owner. Отпущенная на другую машину едет и с памятью субагентов: иначе эта дописывала бы их своей точкой, когда сессия уже
   *  идёт там. */
  async shot<T>(owner: string, { callsign, serial }: Pick<CoreRecord, "callsign" | "serial">, work: (i: Image) => Promise<T>): Promise<T> {
    const s = this.sessions.get(callsign);
    if (s?.rec.serial !== serial) throw new Refusal("not_found", `${callsign}: сессии уже нет — снимать нечего`);
    const { rec } = s, files = this.files(serial);
    // убирают посреди переноса: точка отсюда встала бы в архиве новее той, с которой сессия идёт на другой машине
    if (s.moving && rec.remove !== undefined) throw new Refusal("not_found", `${callsign}: сессию убирают`);
    return shoot({ session: rec, section: this.disk.sections(rec.serial), input: this.disk.inputs(rec.serial) }, { owner, engine: this.engine(rec.spec), home: this.o.home, files, kids: s.moving && s.state === "stopped" }, work);
  }
  /** Раздел модуля по постоянному номеру сессии. Живая она или убранная, решает миг обращения: убрать её могли посреди работы. */
  private note<T>(owner: string, serial: string): Store<T> {
    const at = () => ([...this.sessions.values()].some((s) => s.rec.serial === serial) ? this.disk.section<T>(owner, serial) : this.removed.section<T>(serial, owner));
    return { get: () => at().get(), set: (v) => at().set(v), update: (fn) => at().update(fn) };
  }

  hostFacade(m: Module): HostApi {
    const { home } = this.o;
    return {
      machine: this.machine,
      dataDir: home,
      journalDir: this.journalDir,
      log: this.log.with({ module: m.name }),
      signal: this.abort.signal,
      door: () => {
        const door = this.via?.door();
        if (!door) throw new Refusal("no_proxy", "посредник машины не на связи");
        return door;
      },
      proxied: () => this.snapshot(),
      session: (callsign) => this.sessions.get(callsign)?.facade(m),
      sessions: () => [...this.sessions.values()].map((s) => s.facade(m)),
      open: async (spec, o) => (await this.open(spec, o)).facade(m),
      image: (s, work) => this.shot(m.name, s, work),
      note: (serial) => this.note(m.name, serial),
      call: (def, input, o) => this.call(def, input, o) as never,
      emit: (f) => void this.send(f),
      store: <T>() => this.disk.section<T>(m.name),
      cli: (args, o = {}) => this.sdk.cli(args, this.env(o.env), o.input),
      module: <T>(name: string) => this.mods.find((x) => x.name === name)?.api as T | undefined,
      clean: () => quiet(this.removed.clean()),
      talk: this.talk,
      clock: this.clock,
      meter: this.meter,
    };
  }

  // ───────────────────────── остановка ─────────────────────────

  /** Штатная остановка: повторный сигнал получает ту же. Сессии остаются в держателях. */
  shutdown(why: string): Promise<void> {
    if (!this.shutting) {
      let done = () => {};
      this.shutting = new Promise((r) => (done = r));
      void this.down(why).then(done);
    }
    return this.shutting;
  }

  private async down(why: string): Promise<void> {
    this.roots.stop();
    this.log.info("shutdown", { stop: true, by: `.keeper@${this.machine}`, why: `остановка: ${why}` });
    this.abort.abort();
    let waits = "начатое";
    const work = async () => {
      await Promise.allSettled(this.inflight);
      for (const m of [...this.mods].reverse()) {
        if (!m.stop) continue;
        waits = `stop() модуля ${m.name}`;
        await this.guard(m, "stop", undefined, () => m.stop!());
      }
      return 0;
    };
    const code = await waitOr(this.clock, work(), SHUTDOWN_MS, () => {
      this.log.error("shutdown_late", { why: `остановка не успела за ${SHUTDOWN_MS / 1000} с: ждёт ${waits} — жёсткий выход 1 · ${why}` });
      return 1;
    });
    this.link?.close();
    this.via?.close();
    this.hooks.close();
    this.holders.close();
    this.disk.close();
    if (code === 0) this.log.info("exit", { stop: true, by: `.keeper@${this.machine}`, why: `выход 0 · ${why}` });
    this.o.exit?.(code);
  }
}
