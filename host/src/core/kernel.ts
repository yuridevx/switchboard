// Ядро Host: реестр модулей, старт и остановка, связь, вход запросов и кадров, сборка опций запуска, Host глазами модуля.
import { Spec as SessionDoc, within } from "@sb/protocol";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  CALL_MS, contract, createApi, errFields, fail, httpTransport, isReply, kindOf, machineOf, newId, newSerial, ok, PROTO, proxyCalled, proxyChanged, proxyProbe, proxySeat, proxySecret, proxySessions, READ_MS, Refusal, sessionHistory, socketLink, stopwatch, visible,
  type Api, type Frame, type Link, type LinkState, type Logger, type LogLine, type ProxySession, type Reply, type RequestDef, type SessionRow, type Spec, type TalkRecord, type Transport,
} from "@sb/protocol";
import { realClock, waitOr, type Clock } from "./clock.ts";
import type { Ctx, DecideOpts, HostApi, Landing, MemoryFile, Module, ModulePoints, OpenOpts, PermissionResult, PointName, QueryPart, SessionApi, Store } from "./contract.ts";
import { Holders, type HolderApi, type HoldFile } from "./holders.ts";
import { hostLogger } from "./journal.ts";
import { meter } from "./meter.ts";
import { clientPath, realDir } from "./paths.ts";
import { fileDial, proxyLink, type Dial, type ProxyLink } from "./proxy.ts";
import { AGY, CHATGPT, CODEX, fleetList, harnessOf, hiddenBy, ledgerAdd, say, type Changed, type CheckedFrameDef, type Ready } from "@sb/protocol";
import { agyEngine, type AgyOpts } from "./engine/agy.ts";
import { codexEngine } from "./engine/codex.ts";
import { hookDoor, type HookDoor } from "./engine/door.ts";
import { claudeEngine, type ClaudeSdk } from "./engine/claude.ts";
import type { Engine } from "./engine/engine.ts";
import { fleetPrompt } from "./prompt.ts";
import { OpenFailed, Session, quiet, type Parts } from "./session.ts";
import { MODES } from "./flags.ts";
import { coreModule, type CoreModule } from "./sessions.ts";
import { Disk, GONE, LEFT, SEATED, StoreError, type After, type CoreRecord, type Gone, type LeftRows, type Waiting } from "./store.ts";
import { TalkLog } from "./talk.ts";

/** Предел вызова модуля на старте и при сборке опций. */
const MODULE_MS = 12_000;
const SHUTDOWN_MS = 30_000;
/** Сколько удаление памяти и подъём ждут, пока архив примет последнюю точку убранной сессии: память бывает в сотни мегабайт. */
const KEPT_MS = 10 * 60_000;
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
  /** настройки модулей из host.json */
  /** соединение с объектом машины; по умолчанию — настоящее */
  connect?: (o: { onFrame: (f: Frame) => void; onState: (s: LinkState) => void }) => Link;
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

/** Дела, которые ведёт один модуль набора, словами отказа. */
const SOLE = { decide: "решения", window: "окно счётчиков", source: "прошлое разговора", claim: "сессии своего имени", kept: "память убранных сессий в архиве", proxied: "строка снимка посреднику", elicit: "формы" } as const;

/** У имени запроса, кадра, ключа документа и каждого дела — один хозяин: кто чем владеет и чем набор негоден (why пуст — годен). */
function owners(mods: Module[]) {
  const o = { requests: new Map<string, Module>(), frames: new Map<string, Module>(), specs: new Map<string, Module>(), sole: new Map<string, Module>(), why: [] as string[] };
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
    for (const [name, what] of Object.entries(SOLE)) if (m[name as keyof typeof SOLE]) claim(o.sole, name, what, m);
  }
  return o;
}

/** Проверка набора без запуска: пустой список — годен. Ядро не строится — хранилище и журнал не открываются, на диск ничего не идёт.
 *  Модуль ядра называет свои имена без ядра: к ядру он обращается только в обработчиках. */
export const checkModules = (modules: Module[]): string[] => owners([coreModule(undefined as never), ...modules]).why;

/** Опции query(), которые держит ядро: процесс, разговор, решения; хуки — на ход модуль подписан точками, харнесу их даёт движок. */
const CORE_OPTIONS = new Set(["mcpServers", "mcpServersDelivery", "prompt", "cwd", "resume", "resumeSessionAt", "sessionId", "forkSession", "continue", "allowDangerouslySkipPermissions", "spawnClaudeCodeProcess", "canUseTool", "onElicitation", "systemPrompt", "abortController", "pathToClaudeCodeExecutable", "title", "hooks"]);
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
  /** разговоры убранных сессий, чья память ещё на диске; owing — есть что пробовать: сессию убрали или Host только встал; cleaning — проход идёт;
   *  stay — почему память осталась: журнал говорит о причине один раз */
  private readonly gone: Store<Gone[]>;
  private owing = true;
  private cleaning = false;
  private stay = new Map<string, string>();
  /** сколько сессий открывается на памяти с диска; идущее удаление памяти. Разом они не идут: копия Codex стоит на файлах исходного разговора */
  private laying = 0;
  private wiping: Promise<unknown> | undefined;
  /** модуль ядра: запросы о сессиях */
  private readonly core: CoreModule;
  /** строка журнала прямо сейчас уходит в ленту сессии */
  private showing = false;

  constructor(o: KernelOptions) {
    this.o = o;
    this.machine = o.machine;
    this.clock = o.clock ?? realClock;
    this.sdk = o.sdk;
    // вход agy на Linux и WSL — файл в его папке данных: там Host кладёт запись-заглушку; на Windows вход — в хранилище ОС, его Host не трогает
    this.version = o.sdkVersion;
    this.holders = new Holders(o.holders, this.clock);
    this.journalDir = o.journal ?? join(o.home, "journal");
    this.log = hostLogger(this.journalDir, o.machine, o.fleet, () => this.clock.now(), (l) => this.show(l));
    // дверь событий хуков — одна на Host: её берут движки, чьи харнесы дают точки хода хук-командами
    this.hooks = hookDoor({ file: join(o.home, "hook-door.port"), warn: (why) => this.log.warn("agy_hooks", { why }) });
    const agy: AgyOpts = { bin: o.agy ?? (() => undefined), dir: join(o.home, AGY), door: this.hooks, clock: this.clock };
    this.engines = { claude: claudeEngine(o.sdk, o.sdkVersion), agy: agyEngine(agy), codex: codexEngine({ bin: o.codex ?? (() => undefined), dir: join(o.home, CODEX), door: this.hooks, clock: this.clock }) };
    try {
      this.disk = new Disk(join(o.home, "store"));
      this.gone = this.disk.section<Gone[]>(GONE);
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

  /** Модуль, который берёт прошлое разговора из своего хранилища. */
  get sourceOwner(): Module | undefined {
    return this.own.sole.get("source");
  }

  /** Ошибка модуля в сессии (не отказ словом) выключает его в ней, пока жив Host: запросам этой сессии он отказывает, его точки, события и поля
   *  строки не зовутся; в соседних сессиях работает. Причина — первая ошибка; строка сессии называет модуль в modulesFailed. В хранилище не пишется:
   *  после перезапуска Host модуль включён. Само ядро (модуль host) не выключается: без него сессию не остановить и не убрать. */
  private off(m: Module, s: Session, why: string): void {
    if (m === this.mods[0] || s.off.has(m.name)) return;
    s.off.set(m.name, why);
  }

  /** Вызов кода модуля вне запроса: ошибка — строка журнала; в сессии модуль после неё выключен, вне сессии работает дальше. Выключенного не зовёт. */
  private guard<T>(m: Module, where: string, s: Session | undefined, fn: () => T): T | undefined {
    if (s?.off.has(m.name)) return undefined;
    const callsign = s?.callsign;
    const failed = (e: unknown) => {
      if (e instanceof Refusal) this.log.warn(where, { module: m.name, callsign, word: e.word, why: e.why });
      else {
        const fields = errFields(e);
        this.log.error(where, { module: m.name, callsign, word: "module_failed", ...fields });
        if (s) {
          this.off(m, s, fields.why);
          // сборка строки сама назовёт выключенный модуль; из неё строку не шлём
          if (where !== "row") s.sync();
        }
      }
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
    if (s.off.size) out.modulesFailed = [...s.off.keys()];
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
  async parts(s: Session): Promise<Parts> {
    const conflicts: string[] = [];
    const env: Record<string, string> = {};
    let servers: Record<string, unknown> = {};
    const settings: Record<string, unknown> = {};
    const options: Record<string, unknown> = {};
    const append: string[] = [];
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
    const lower: Array<NonNullable<QueryPart["defaults"]>> = [];
    const subs: Array<{ m: Module; p: ModulePoints }> = [];
    // выключенный в сессии модуль в запуск не идёт: ни настроек, ни серверов MCP, ни точек
    const live = this.mods.filter((m) => m.compose && !s.off.has(m.name));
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
          conflicts.push(`${m.name}: ${e instanceof Refusal ? `${e.word}${e.why ? ` — ${e.why}` : ""}` : errFields(e).why}`);
          return undefined;
        });
      }),
    );
    live.forEach((m, i) => {
      const part = got[i];
      if (!part) return;
      const { env: e, settings: st, append: text, points, defaults, window, ...rest } = part;
      // отпечаток набора запуска: что модули дали процессу и чего на ходу ему не сменить. Вклада ядра в нём нет: режим и настройки документа
      // ядро применяет живому процессу само, а чего харнес на ходу не умеет — перезапуском после хода. Модели тоже нет: её меняет на ходу
      // хозяин пары. Нет окружения самого Host (оно своё у каждой сборки) и добавки к системному промпту: её изменения модуль доносит сам
      if (m !== this.core) {
        const { model: _model, ...options } = rest;
        const own = Object.entries({ env: e, settings: st, defaults, options }).filter(([, v]) => v !== undefined && Object.keys(v as object).length);
        // модуль без такого вклада в отпечатке не стоит: новый модуль без вклада в запуск процессов не перезапускает
        if (own.length) printed[m.name] = Object.fromEntries(own);
      }
      if (window) claim("окно", proxy, { window }, m.name);
      if (defaults) lower.push(defaults);
      const core = Object.keys(rest).find((k) => CORE_OPTIONS.has(k));
      if (core) return void conflicts.push(`${m.name}: опция ${core} — её держит ядро`);
      claim("env", env, e, m.name);
      claim("settings", settings, st, m.name);
      claim("опция", options, rest, m.name);
      if (text) append.push(text);
      if (points) subs.push({ m, p: points });
    });
    for (const d of lower) {
      for (const [k, v] of Object.entries(d.env ?? {})) if (!(k in env)) env[k] = v;
      for (const [k, v] of Object.entries(d.settings ?? {})) if (!(k in settings)) settings[k] = v;
    }
    // секреты запуска подписывает посредник: секрет сессии — по её постоянному номеру, остальные называет движок харнеса. Host их не хранит.
    // Сервер инструментов флота — дверь посредника: пропуск машины и позывной ставит он, у процесса сессии — только её секрет
    const door = this.via?.door() ?? "";
    const secrets: Record<string, string> = {};
    if (!conflicts.length) {
      try {
        if (!door) throw new Refusal("no_proxy", "посредник машины не на связи");
        const ids = [s.rec.serial, ...(this.engineOf(s).secrets ?? [])];
        const got = await Promise.all(ids.map((who) => this.via!.call(proxySecret, { who })));
        ids.forEach((who, i) => (secrets[who] = got[i]!.secret));
        servers = { fleet: { type: "http", url: `${door}/mcp`, headers: { Authorization: `Bearer ${secrets[s.rec.serial]}` } } };
      } catch (e) {
        conflicts.push(`секрет сессии: ${e instanceof Refusal ? `${e.word}${e.why ? ` — ${e.why}` : ""}` : errFields(e).why}`);
      }
    }
    // общее для харнесов — отдельно; остальное — вклады в форме опций Claude Code: их понимает только его движок
    const { model, ...other } = options;
    const launch: Parts["launch"] = {
      env: this.env(env), servers, ...(append.length ? { append: append.join("\n\n") } : {}), proxy: door, secrets,
      ...(typeof model === "string" ? { model } : {}), ...(proxy.window ? { window: proxy.window } : {}), mode: s.rec.spec.mode ?? "all",
      decide: (tool, input, opts) => this.decide(s, tool, input, opts), elicit: (request, opts) => this.elicit(s, request, opts),
      points: this.points(s, subs),
    };
    return { launch, options: { ...other, ...(Object.keys(settings).length ? { settings } : {}) }, conflicts, print: launchPrint(printed) };
  }

  /** Точки хода сессии — одна пара из точек вкладов всех модулей: точки, на которую никто не подписан, в ней нет. Подписчиков точки ядро зовёт
   *  по порядку списка модулей: у before выигрывает первый запрет, у end — первые слова возврата — дальше не зовём.
   *  Ошибка модуля — как любая его ошибка в сессии: строка журнала, точка идёт без его вклада, модуль в сессии выключен. Предел точки — наибольший из названных. */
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
      ...(has("end") ? { end: () => (s.rec.service ? undefined : word("end", (p) => p.end!())) } : {}),
      limits,
    };
  }

  /** Вклад самого ядра: промпт и режим из документа. Модель — у хозяина пары «провайдер · модель»; сервер инструментов флота встаёт при сборке запуска. */
  corePart(s: SessionApi): QueryPart {
    const { effort, mode, fast, style, thinking } = s.spec;
    const settings = { ...(fast !== undefined ? { fastMode: fast } : {}), ...(style ? { outputStyle: style } : {}), ...(thinking !== undefined ? { alwaysThinkingEnabled: thinking } : {}) };
    return {
      enableFileCheckpointing: true,
      includePartialMessages: true,
      permissionMode: MODES[mode ?? "all"],
      ...(effort ? { effort } : {}),
      ...(Object.keys(settings).length ? { settings } : {}),
      append: fleetPrompt(s.callsign),
    };
  }

  private async decide(s: Session, tool: string, input: Record<string, unknown>, opts: Record<string, unknown>): Promise<PermissionResult> {
    const m = this.own.sole.get("decide");
    if (!m) return (s.rec.spec.mode ?? "all") === "all" ? { behavior: "allow", updatedInput: input } : { behavior: "deny", message: "нет модуля вопросов" };
    const answer = await this.guard(m, "decide", s, () => m.decide!(s.facade(m), input, { ...opts, tool } as DecideOpts));
    return answer ?? { behavior: "deny", message: "module_failed" };
  }

  private async elicit(s: Session, request: Record<string, unknown>, opts: { signal: AbortSignal; requestId: string }): Promise<unknown> {
    const m = this.own.sole.get("elicit");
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
    // протокола (Host вернули на прежнюю сборку) — процесс может быть жив, но подключаться нельзя: сессия стоит со словом причины, рядом ничего
    // не запускается
    const seen = this.holders.records();
    const files = seen.flatMap((r) => r.file ?? []);
    const foreign = new Map(seen.flatMap((r) => (r.off?.word === "foreign" ? [[r.id, r.off.why] as const] : [])));
    for (const r of seen) if (r.off) this.log.warn("holder_skipped", { serial: r.id, word: r.off.word, why: `${r.off.why} — к держателю не подключаюсь` });
    const recs = this.disk.records();
    // база пуста, а процессы сессий живы: стёртая или неперенесённая база — Host принял бы их за чужие и снял
    const alive = seen.filter((r) => r.off?.word !== "stale");
    if (!recs.length && alive.length) this.refuseStart([`в базе нет ни одной сессии, а у держателей живые процессы (${alive.map((r) => r.id).join(", ")}): хранилище стёрто или не перенесено — процессы не тронуты, чинит агент`]);
    // индекс записей разговора достраивается по файлам дня: прежний Host мог упасть между файлом и базой. Место последней записи —
    // большее из записи сессии и индекса: файл дня мог уйти в историю, а запись в файл — не дойти до базы
    this.talk.sync();
    // сессию убирали, когда прежний Host ушёл: удаление доводится после снятия её процесса — он снимается как процесс без хозяина
    const leaving = recs.filter((rec) => rec.remove !== undefined);
    for (const rec of recs) {
      if (rec.remove !== undefined) continue;
      // позывной сессии — имя@машина этого Host. Запись с чужой машиной (машину переименовали, базу перенесли) флот не увидит и не
      // достанет: она не поднимается, записи код не правит — чинит агент
      if (machineOf(rec.callsign) !== this.machine) {
        this.log.error("foreign_record", { callsign: rec.callsign, word: "foreign_machine", why: `запись сессии ${rec.callsign}: машина позывного ${machineOf(rec.callsign)}, машина Host ${this.machine} — сессия не поднята, запись не тронута; чинит агент` });
        continue;
      }
      if (rec.talk) rec.seq = Math.max(rec.seq ?? 0, this.talk.last(rec.talk));
      this.sessions.set(rec.callsign, new Session(this, rec));
    }
    // остановка во время старта: старт возвращается — соединение не открывается, сессии не поднимаются
    const stopped = new Promise<null>((r) => (this.abort.signal.aborted ? r(null) : this.abort.signal.addEventListener("abort", () => r(null), { once: true })));
    for (const m of this.mods) {
      if (this.shutting) return;
      m.window?.(() => this.meter.take());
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
    /** сколько раз канал рвался: подъём сессии, под которым он оборвался, повторяется на новом канале */
    let drops = 0;
    const via = (this.via = proxyLink({
      dial: this.o.dial ?? fileDial(this.o.door), clock: this.clock, log: this.log,
      // снимок — первым делом: до него дверь посредника даёт сессиям временный отказ
      opened: () => void this.snapshot().catch((e: unknown) => this.log.warn("proxy_snapshot", { word: (e as Refusal).word ?? "no_proxy", why: `снимок сессий после открытия канала не принят: ${say(e)}` })),
      closed: () => {
        drops++;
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
      if (!recs.length) await Promise.race([this.claim(), stopped]).catch((e: unknown) => this.refuseStart([`сессии машины не забраны: ${say(e)}`]));
      if (this.shutting) return;
      seated.set(true);
    }
    const live = [...this.sessions.values()].filter((s) => !s.rec.stopped && s.state !== "failed");
    this.connect();
    // посредника ещё нет (Host стартует раньше него на каждом холодном старте машины): сессии поднимаются, когда канал открылся в первый
    // раз; до этого процессы, пережившие подмену Host, не трогаются — их вызовы посредник везёт и без Host
    await Promise.race([via.open(), stopped]);
    if (this.shutting) return;
    const work = [
      ...files.filter((f) => !live.some((s) => s.rec.serial === f.id)).map(async (f) => {
        // процесс убираемой сессии не вышел: удаление стоит — память под живым процессом не убирается, следующий старт доведёт
        if (!(await this.killOrphan(f))) for (const rec of leaving.filter((r) => r.serial === f.id)) leaving.splice(leaving.indexOf(rec), 1);
      }),
      ...live.map(async (s) => {
        const held = files.find((f) => f.id === s.rec.serial);
        const why = held ? undefined : foreign.get(s.rec.serial);
        if (why) return s.fail(`${why}: процесс её держателя не тронут, новый рядом не запущен — машину переводит агент`);
        // процесс прежнего харнеса: перевод разговора записан, а прежний Host ушёл раньше, чем снял процесс, — к такому не подключаются:
        // он снимается, новый харнес начинает свой разговор
        // процесс Claude Code у сессии на аккаунте ChatGPT — не перевод: прежняя сборка вела такие сессии на Claude Code, нынешняя — на Codex.
        // Обновление процесс не снимает: он идёт дальше на своём движке, Codex встанет с новым процессом по просьбе
        const before = !!held && s.rec.spec.key === CHATGPT && held.programs.some((p) => p.name === this.engines.claude.harness);
        if (before) s.keepOn(this.engines.claude);
        const alien = !!held && !before && held.programs.length > 0 && !held.programs.some((p) => p.name === this.engine(s.rec.spec).harness);
        if (alien && !(await this.killOrphan(held, "процесс прежнего харнеса: разговор переведён на другой"))) return s.fail("процесс прежнего харнеса не снят — рядом с ним новый не поднимается");
        const live = held && !alien;
        // сборка подменяет Host и посредника друг за другом: канал, открытый к уходящему посреднику, рвётся под сбором частей запуска —
        // секрета сессии не взять. Это не сбой сессии: части собираются заново на канале к новому посреднику, процесс под ней не тронут
        let parts: Parts, was: number;
        // способ подъёма назван до сбора частей запуска: модуль видит его в своём вкладе
        s.launched = live ? "attach" : "resume";
        do {
          await Promise.race([via.open(), stopped]);
          if (this.shutting) return;
          was = drops;
          parts = await this.parts(s);
        } while (was !== drops);
        quiet(s.begin(live ? "attach" : "resume", { why: live ? "attach" : "boot" }, parts));
        await s.settled();
        // сессия не поднялась на процессе, пережившем подмену Host: процесс без хозяина снимается — запуск начнёт с разговора
        if (live && s.state === "failed") await this.killOrphan(held, "сессия не поднялась");
      }),
    ];
    await Promise.race([Promise.all(work), stopped]);
    if (this.shutting) return;
    for (const rec of leaving) this.erase(rec, "удаление, начатое прежним Host, доведено");
    this.log.info("ready", { build: this.o.build });
  }

  /** Процесс без хозяина — его нет в списке сессий или сессия на нём не поднялась: kill, старт ждёт его выхода с пределом. */
  private async killOrphan(f: HoldFile, why = "не в списке сессий"): Promise<boolean> {
    const callsign = [...this.sessions.values()].find((s) => s.rec.serial === f.id)?.callsign;
    this.log.warn("orphan_kill", { stop: true, serial: f.id, ...(callsign ? { callsign } : {}), why: `процесс ${callsign ?? f.id} (pid ${f.pid}): ${why} — kill` });
    const h = this.holders.connect(f);
    h.destroy();
    // выход подтверждается: держатель уходит сразу, а не ждёт хозяина до своего срока
    const out = await waitOr<boolean>(this.clock, h.exited.then((x) => (x.seq !== undefined && h.ack(x.seq), !x.lost)), KILL_MS, () => (this.log.warn("orphan_late", { serial: f.id, why: `держатель ${f.id} не вышел за ${KILL_MS / 1000} с после kill` }), false));
    h.detach();
    return out;
  }

  /** Снять процесс сессии, чьего выхода никто не видел, и дождаться выхода: да — процесса нет. */
  async clear(serial: string): Promise<boolean> {
    const f = this.holders.records().find((r) => r.id === serial)?.file;
    return !f || (await this.killOrphan(f, "выхода прежнего процесса не видно, а нужен новый"));
  }

  // ───────────────────────── связь ─────────────────────────

  private connect(): void {
    const { base, fleet, key } = this.o;
    const onFrame = (f: Frame) => this.onFrame(f);
    const onState = (st: LinkState) => this.onLink(st);
    this.link = this.o.connect
      ? this.o.connect({ onFrame, onState })
      : socketLink({ url: `${base.replace(/^http/, "ws")}/m/${fleet}/${this.machine}`, hello: { type: "hello", proto: PROTO, key, role: "host" }, onFrame, onState });
  }

  private onLink(state: LinkState): void {
    if (state !== "open") this.accepted = false;
    // соединение закрыто — с правом переподключения или без: ответа ждущие строки уже не получат
    if (state === "closed" || state === "stopped") for (const [id, done] of [...this.pending]) done(fail(id, "offline", "соединение оборвалось"));
    if (this.shutting) return;
    if (state === "open") {
      this.log.info("link_open");
    } else if (state === "closed") {
      this.log.warn("link_closed");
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
      const work = this.begun(f).then((r) => {
        // соединение оборвалось, пока запрос исполнялся: ответ не уходит — спросивший получит отказ своим пределом
        if (!this.link?.send({ ...r, to: f.from })) this.log.warn("reply_lost", { why: `ответ на ${f.type} не ушёл: соединения с флотом нет`, trace: f.trace });
        if (this.dozing === "saved") this.link?.close();
      });
      // ответ тоже уходит до stop модулей
      this.inflight.add(work);
      void work.finally(() => this.inflight.delete(work));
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
    const m = this.own.sole.get("proxied");
    const sessions: ProxySession[] = [...this.sessions.values()].filter((s) => s.state !== "stopped" && s.state !== "failed").flatMap((s) => {
      const line = m && this.guard(m, "proxied", s, () => m.proxied!(s.facade(m)));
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
  private begun(f: Frame): Promise<Reply> {
    const work = this.serve(f);
    this.inflight.add(work);
    void work.finally(() => this.inflight.delete(work));
    return work;
  }

  /** Запрос хозяину на этой машине: из соединения и от модуля — одна дорога. На каждый — строка журнала и отрезок host. */
  async serve(f: Frame): Promise<Reply> {
    const id = f.id ?? newId("r");
    const lap = stopwatch();
    const to = typeof f.to === "string" ? f.to : undefined;
    const done = (r: Reply, module?: string): Reply => {
      const ms = lap();
      const line = { type: f.type, from: f.from, to, ms, ok: r.ok, word: r.error, why: r.why, trace: f.trace, module };
      if (r.ok) this.log.info("request", line);
      else if (r.error === "module_failed") this.log.error("request", line);
      else this.log.warn("request", line);
      return { ...r, ...(f.trace ? { trace: f.trace } : {}), spans: [{ part: "host", ms }] };
    };
    if (this.shutting) return done(fail(id, "shutting_down", "Host останавливается"));
    if (this.dozing) return done(fail(id, "offline", "компьютер засыпает"));
    const def = contract.request(f.type);
    const m = this.own.requests.get(f.type);
    const handler = m?.requests?.[f.type];
    if (!def || !m || !handler) return done(fail(id, "unknown_request", `${f.type}: такого запроса на этой машине нет`));
    const parsed = def.input.safeParse(f);
    if (!parsed.success) return done(fail(id, "bad_input", `${f.type}: ${parsed.error.issues.map((i) => `${i.path.join(".")} — ${i.message}`).join("; ")}`), m.name);
    if (def.target === "session" && !this.sessions.has(to ?? "")) return done(fail(id, "not_found", `${f.type}: сессии ${String(f.to)} нет на ${this.machine}`), m.name);
    if (def.target === "machine" && machineOf(to ?? "") !== this.machine) return done(fail(id, "not_found", `${f.type}: ${String(f.to)} — не эта машина`), m.name);
    const s = def.target === "session" ? this.sessions.get(to ?? "") : undefined;
    const first = s?.off.get(m.name);
    if (first !== undefined) return done(fail(id, "module_failed", `${m.name}: выключен в сессии ${s!.callsign} после ошибки — ${first}`), m.name);
    try {
      return done(ok(id, await handler(parsed.data, this.ctx(m, f))), m.name);
    } catch (e) {
      if (e instanceof Refusal) return done(fail(id, e.word, e.why), m.name);
      const { why, stack } = errFields(e);
      this.log.error("module_failed", { module: m.name, callsign: s?.callsign, type: f.type, trace: f.trace, why, stack });
      if (s) {
        this.off(m, s, why);
        s.sync();
      }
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

  folder(cwd: string): string {
    const dir = clientPath(cwd, homedir());
    if (!dir) throw new Refusal("bad_dir", `папка ${JSON.stringify(cwd)} не от ~ и не полная`);
    if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Refusal("bad_dir", `папки ${cwd} нет на ${this.machine}`);
    return realDir(dir);
  }

  /** Движок, который ведёт сессию сейчас: по имени её харнеса — у живого процесса прежней сборки он не тот, что называет ключ. */
  private engineOf(s: { harness: string }): Engine {
    return Object.values(this.engines).find((e) => e.harness === s.harness)!;
  }

  /** Записи разговора из истории флота — страницами, пока не дойдёт до места after: в ответе бывают и записи раньше него. Не ответила — отказ словом. */
  private async told(talk: string, after: number): Promise<TalkRecord[]> {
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
      if (!page.cut || !before || before <= after + 1) return head;
    }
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
   *  память, которая до него дошла, негодна, и записи — с начала. История не ответила — отказ словом. */
  async past(talk: string, { after, upto = Infinity }: { after: number; upto?: number }): Promise<{ records: TalkRecord[]; stale: boolean }> {
    let records = this.talk.after(talk, after);
    if (!records) {
      const head = await this.told(talk, after), known = head.filter((r) => r.seq > after), tail = this.talk.tail(talk, head.at(-1)?.seq ?? after);
      if (!tail.length && !known.length) throw new Refusal("no_history", `записей разговора ${talk} нет ни на машине, ни в истории флота`);
      records = [...known, ...tail];
    }
    records = records.filter((r) => r.seq <= upto);
    if (hiddenBy(records).some(([from]) => from < after)) return { ...(await this.past(talk, { after: 0, upto })), stale: true };
    const shown = visible(records), first = after === 0 ? shown[0] : undefined;
    const source = first?.kind === "mark" && first.what === "open" && first.from && first.from !== talk ? await this.past(first.from, { after: 0, upto: first.upto }) : undefined;
    return { records: [...(source?.records ?? []), ...shown], stale: false };
  }

  open(given: Spec, o: OpenOpts): Promise<Session> {
    return o.memory ? this.laid(() => this.opened(given, o)) : this.opened(given, o);
  }

  /** Открытие на памяти с диска — от её файлов до записи сессии, которая их называет: удаление памяти убранных сессий в это время не
   *  начинается, начатое — дожидается. */
  async laid<T>(work: () => Promise<T>): Promise<T> {
    this.laying++;
    try {
      if (this.wiping) await within(this.wiping, READ_MS, `память убранной сессии ещё удаляется с диска — ${READ_MS / 1000} с ожидания вышли, откройте снова`, this.clock);
      return await work();
    } finally {
      this.laying--;
    }
  }

  private async opened(given: Spec, o: OpenOpts): Promise<Session> {
    if (this.shutting) throw new Refusal("shutting_down");
    // канал с посредником подключается (холодный старт машины: Host на связи с флотом раньше посредника; обрыв и подмена посредника):
    // открытие ждёт канал по его сигналу, с пределом, а не отказывает. Ждёт до проверок имени: между ними и записью сессии ожиданий нет
    if (this.via && !this.via.door()) {
      const stopped = new Promise<void>((r) => this.abort.signal.addEventListener("abort", () => r(), { once: true }));
      await waitOr<void>(this.clock, Promise.race([this.via.open(), stopped]), READ_MS, () => {});
      if (this.shutting) throw new Refusal("shutting_down");
    }
    const taken = (name: string) => this.sessions.has(`${name}@${this.machine}`) || this.opening.has(`${name}@${this.machine}`);
    let spec = this.document(given);
    if (o.number) for (let n = 1; taken(spec.name); n++) spec = { ...spec, name: `${given.name}-${n}` };
    const callsign = `${spec.name}@${this.machine}`;
    if (taken(spec.name)) throw new Refusal("name_taken", `${callsign} уже есть`);
    // без посредника процессу сессии некуда слать вызовы и нечем себя назвать: отказ до записи сессии
    if (!this.via?.door()) throw new Refusal("no_proxy", `${callsign}: посредник машины не на связи за ${READ_MS / 1000} с — сессию не запустить`);
    if (o.mkdir) {
      const dir = clientPath(spec.cwd, homedir());
      if (dir) mkdirSync(dir, { recursive: true });
    }
    const cwd = this.folder(spec.cwd);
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
    const rec = { serial: newSerial(), callsign, spec, cwd, sessionId: mem && !copy ? mem.id : randomUUID(), sdk: this.version, stopped: false, by: o.by, since: this.clock.now(), ...(copy ? { fork: copy, base: copy } : {}), ...(mem?.upto ? { upto: mem.upto } : {}),
      // прошлое вёл другой харнес либо в памяти его нет: запуск даст вид с начала — разговор называет отметка «открыт»
      ...(o.opened?.way === "history" ? { view: { after: 0 } } : {}), ...(title ? { title } : {}) };
    const s = new Session(this, rec);
    // разговор флота у новой сессии и у копии свой
    s.talkId();
    // открыта своей памятью харнеса: кэш провайдера тот же, что у прошлого разговора — его называет источник
    const pastTalk = o.opened && o.opened.way !== "history" ? o.opened.from : undefined;
    const pastUpto = o.opened?.at?.() ?? o.opened?.upto;
    if (pastTalk) s.past = { talk: pastTalk, ...(pastUpto !== undefined ? { upto: pastUpto } : {}) };
    let parts: Parts;
    this.opening.add(callsign);
    if (talk) this.opening.add(talk);
    try {
      // неназванные ключи документа ставят их хозяева: значение записано в документ, а не подразумевается.
      // Правило одно для всех ключей: хозяин видит документ открываемой сессии и документ сессии, которая её открывает
      let parent: Promise<Spec | undefined> | undefined;
      for (const [key, owner] of this.own.specs) {
        if ((spec as Record<string, unknown>)[key] !== undefined || !owner.fill?.[key]) continue;
        const from = await (parent ??= o.parent?.() ?? Promise.resolve(undefined));
        const value = await this.bounded(owner, `fill.${key}`, () => owner.fill![key]!(spec, from));
        if (value !== undefined) (spec as Record<string, unknown>)[key] = value;
      }
      await this.checkSpec(spec, null);
      parts = await this.parts(s);
      if (parts.conflicts.length) throw new Refusal("open_failed", parts.conflicts.join("; "));
    } catch (e) {
      this.disk.dropSession(rec.serial);
      throw e;
    } finally {
      this.opening.delete(callsign);
      if (talk) this.opening.delete(talk);
    }
    this.sessions.set(callsign, s);
    this.disk.tx(() => (s.save(), this.taken(rec.sessionId)));
    this.log.info("open", { callsign, cwd, from: o.by });
    s.sync();
    // разговор открыт с прошлым: отметка — чем и откуда; у копии ею начинается её разговор. Пишется до запуска процесса, вместе с записью сессии
    if (o.opened) {
      const upto = o.opened.at?.() ?? o.opened.upto;
      if (s.past && upto !== undefined) s.past = { ...s.past, upto };
      s.record({ kind: "mark", what: "open", harness: s.harness, way: o.opened.way, ...(o.opened.was ? { was: o.opened.was } : {}), by: o.by, ...(o.opened.from ? { from: o.opened.from } : {}), ...(upto !== undefined ? { upto } : {}) });
    }
    try {
      await s.begin(copy ? "fork" : mem ? "resume" : "spawn", { why: "open", by: o.by }, parts);
    } catch (e) {
      // сессия создана и ведёт свой сбой сама: отказ называет её — открывший знает позывной
      throw new OpenFailed(errFields(e).why, s);
    }
    return s;
  }

  /** Кто ведёт этот разговор харнеса или носит этот постоянный номер. */
  private holding(talk: string, serial?: string): Session | undefined {
    return [...this.sessions.values()].find((x) => x.rec.sessionId === talk || x.rec.serial === serial);
  }

  /** Сессии с другого компьютера встают на своих строках, все или ни одной. Здешнее — позывной, папка, разговор харнеса; процесса, его хода,
   *  работ и сбоя здесь не было. Память проекта и прочее, что отдано разговору, даётся заново: файлы и пути тут другие (replaced). */
  async seat(list: Landing[]): Promise<Session[]> {
    const ready: Array<{ rec: CoreRecord; section: Record<string, unknown>; input: Array<[string, Waiting]> }> = [];
    for (const { rows, cwd, memory, at = 0, spec: patch = {}, moved } of list) {
      const { turn: _turn, tasks: _tasks, error: _error, state: _state, waits: _waits, applied: _applied, service: _service, fork: _fork, ...was } = rows.session as CoreRecord;
      // снимок мог сделать Host прежней сборки: ключей, которых в договоре больше нет, документ не несёт
      const spec = this.document({ ...was.spec, ...patch }), callsign = `${spec.name}@${this.machine}`;
      if (this.sessions.has(callsign) || this.opening.has(callsign)) throw new Refusal("name_taken", `${callsign} уже есть`);
      // сессия вернулась на машину, где прежняя её запись осталась неубранной
      const holder = this.holding(memory, was.serial);
      if (holder) throw new Refusal("conversation_taken", `разговор ${memory} ведёт ${holder.callsign}`);
      if (moved) await this.checkSpec(spec, null);
      // компьютер погиб после снимка — разговор мог уйти дальше: номера записей продолжаются с последнего, который приняла история, а взятое ею
      // сообщение второй раз не идёт. Отпущенная сессия снята уже остановленной
      const later = was.talk && !moved ? (await this.told(was.talk, at)).filter((r) => r.seq > at) : [];
      const taken = new Set(later.flatMap((r) => (r.kind === "in" && r.id ? [r.id] : [])));
      // вложения дал прежний компьютер: здесь их дадут заново; отданное прежнему процессу и не взятое им в ход — снова в очереди
      const input = (rows.input as Array<[string, Waiting]>).flatMap(([id, { given: _given, carry: _carry, ...w }]): Array<[string, Waiting]> => (w.opts?.attach || taken.has(id) ? [] : [[id, w]]));
      // вид, который модель ещё не взяла, остаётся; иначе память кончается местом снимка
      const view = was.view && was.view.msg === undefined ? was.view : was.talk ? { after: at } : undefined;
      ready.push({
        rec: { ...was, callsign, spec, cwd, sessionId: memory, replaced: true, ...(was.talk ? { seq: Math.max(at, later.at(-1)?.seq ?? 0) } : {}), view, ...(moved ? { stopped: false } : {}) },
        section: rows.section, input,
      });
    }
    this.disk.tx(() => {
      for (const r of ready) {
        this.disk.seat(r.rec, r.section, r.input);
        this.taken(r.rec.sessionId);
      }
    });
    return ready.map(({ rec }) => {
      const s = new Session(this, rec);
      // кэш провайдера — тот же, что у прошлого разговора: он и продолжается
      if (rec.talk) s.past = { talk: rec.talk };
      this.sessions.set(rec.callsign, s);
      s.sync();
      return s;
    });
  }

  /** Компьютер под именем машины новый: сессии, которые стоят под ним во флоте, встают здесь — до связи: первый же снимок картины без них стёр
   *  бы их строки. Прервалось — следующий старт начинает заново. */
  private async claim(): Promise<void> {
    const keeper = this.mods.find((m) => m.claim), rows = await within(this.call(fleetList, { machine: this.machine, full: true }), READ_MS, `картина флота не ответила за ${READ_MS / 1000} с`, this.clock);
    if (rows.sessions.length) await keeper?.claim!(rows.sessions as SessionRow[]);
  }

  /** Отложенная операция сессии сработала: убрать и перевести ведут запросы ядра о сессиях. */
  after(s: Session, op: After): void {
    this.core.after(s, op);
  }

  /** Процесса у сессии нет — уходят строки базы, а разговоры харнеса, которые она вела, встают в список на удаление с диска (слово пользователя
   *  22 дек.: «удалять с диска») вместе со строками: архив мог последней точки не принять, и дописать её будет не из чего. */
  private erase(rec: CoreRecord, why?: string): void {
    const { serial, callsign, talk, seq } = rec, gone = (x: { id: string; key?: string }): Gone => ({ ...x, callsign, serial, talk, seq });
    // от нынешнего к первому: Codex держит разговор, пока на нём стоит более поздний
    const own = [...(rec.old ?? []), { id: rec.sessionId, key: rec.spec.key }].reverse().map(gone);
    // исходный разговор копии: своей сессии у него может не быть — его положили на диск из точки архива
    const base = rec.base ? [gone({ id: rec.base, key: rec.spec.key })] : [];
    const rows: LeftRows = { session: rec, section: this.disk.sections(serial), input: this.disk.inputs(serial) };
    this.disk.tx(() => {
      this.disk.dropSession(serial);
      this.left(serial).set(rows);
      this.gone.update((was = []) => {
        const rest = was.filter((g) => !own.some((o) => o.id === g.id));
        return [...rest, ...own, ...base.filter((b) => !rest.some((g) => g.id === b.id))];
      });
    });
    this.owing = true;
    this.log.info("remove", { callsign: rec.callsign, ...(why ? { why } : {}) });
    // событие флота — отсюда: удаление по запросу и удаление, доведённое стартом после подмены Host, кончаются здесь; по нему выкладка
    // отличает убранную сессию от пропавшей
    quiet(this.call(ledgerAdd, { what: "session.removed", machine: this.machine, callsign: rec.callsign, text: `${rec.callsign} убрана` }).catch((e: unknown) => this.log.warn("ledger", { callsign: rec.callsign, what: "session.removed", why: `журнал событий флота не принял запись: ${(e as Error).message}` })));
  }

  private left(serial: string): Store<LeftRows> {
    return this.disk.section<LeftRows>(`${LEFT}/${serial}`);
  }

  /** Убранную сессию подняли, и разговор снова ведёт живая: в списке на удаление его больше нет, и дописывать за убранную нечего. */
  private taken(id: string): void {
    for (const g of (this.gone.get() ?? []).filter((x) => x.id === id)) {
      const rest = this.gone.update((was = []) => was.filter((x) => x.id !== id));
      if (g.serial && !rest?.some((x) => x.serial === g.serial)) this.left(g.serial).set(undefined);
    }
  }

  /** Память разговоров убранных сессий — с диска. Проход один на удаление сессии и на старт Host: что осталось (архив не подтвердил, нужно
   *  живой копии, история не полна, удаление не вышло), пробует следующий. */
  private async clean(): Promise<void> {
    if (!this.owing || this.cleaning) return;
    this.owing = false;
    this.cleaning = true;
    const list = [...(this.gone.get() ?? [])];
    for (const g of list) {
      if (this.shutting) break;
      // ушёл раньше своей очереди — вместе с разговором, который на нём стоял
      if (!this.gone.get()?.some((x) => x.id === g.id)) continue;
      try {
        const under = await this.wipe(g);
        if (!under) continue;
        // разговоры, на памяти которых стоял этот, — следом: своей сессии у них может не быть, а прежде их держал он
        const freed = under.map((id): Gone => this.gone.get()?.find((x) => x.id === id) ?? { id, key: g.key, callsign: g.callsign, serial: g.serial });
        const now = this.gone.update((was = []) => [...was.filter((x) => x.id !== g.id && !under.includes(x.id)), ...freed]);
        if (g.serial && !now?.some((x) => x.serial === g.serial)) this.left(g.serial).set(undefined);
        list.push(...freed);
        this.stay.delete(g.id);
        this.log.info("memory_drop", { callsign: g.callsign, why: `память разговора ${g.id} убрана с диска` });
      } catch (e) {
        const why = say(e);
        if (this.stay.get(g.id) !== why) this.log.warn("memory_drop", { callsign: g.callsign, word: "memory_kept", why: `память разговора ${g.id} осталась на диске: ${why}` });
        this.stay.set(g.id, why);
      }
    }
    this.cleaning = false;
  }

  /** Убрать память одного разговора; ответ — разговоры, на памяти которых он стоял. undefined — её называет живая сессия (ведёт этот разговор
   *  или она его копия) либо на памяти с диска сейчас открывают. */
  private async wipe(g: Gone): Promise<string[] | undefined> {
    const busy = () => (this.laying ? (this.owing = true) : this.disk.records().some((r) => r.sessionId === g.id || r.base === g.id || r.old?.some((o) => o.id === g.id)));
    if (busy()) return undefined;
    if (g.talk && g.seq) {
      const { records } = await within(this.call(sessionHistory, { talk: g.talk, limit: 1 }), READ_MS, `история флота не ответила за ${READ_MS / 1000} с`, this.clock);
      const at = records.at(-1)?.seq ?? 0;
      if (at < g.seq) throw new Error(`в истории флота нет конца разговора: последняя запись ${at}, а у сессии была ${g.seq}`);
    }
    await this.kept(g);
    // пока архив отвечал, на этой памяти могли начать открывать
    if (busy()) return undefined;
    const drop = this.engine({ key: g.key }).memory.drop(g.id);
    this.wiping = drop.catch(() => {}).finally(() => (this.wiping = undefined));
    return await drop;
  }

  /** Все файлы разговора — в точках архива; нет — отказ с причиной. */
  private async kept(g: Gone): Promise<void> {
    const m = this.own.sole.get("kept"), left = g.serial ? this.left(g.serial) : undefined;
    let got: { root: string; files: MemoryFile[] };
    try {
      got = this.engine({ key: g.key }).memory.files(g.id, true);
    } catch (e) {
      throw new Refusal("memory_broken", say(e));
    }
    const { root, files } = got;
    if (!m) {
      if (files.length) throw new Error("подтвердить, что разговор лежит в архиве, некому");
      return;
    }
    await within(m.kept!({
      id: g.id, callsign: g.callsign, serial: g.serial, root, files, rows: left?.get(),
      update: (owner, value) => void left?.update((r) => (r ? { ...r, section: { ...r.section, [owner]: value } } : r)),
    }), KEPT_MS, `архив не принял последнюю точку за ${KEPT_MS / 60_000} мин`, this.clock);
  }

  private async settled({ talk, session }: { talk?: string; session?: string }): Promise<void> {
    for (const g of this.gone.get() ?? []) {
      const rec = g.serial ? this.left(g.serial).get()?.session : undefined;
      if (rec?.sessionId !== g.id || !(talk ? rec.talk === talk : rec.callsign === session)) continue;
      await this.kept(g).catch((e: unknown) => {
        // память на диске не читается: беречь и дописывать нечего, сессия поднимается из того, что в архиве есть
        if (!(e instanceof Refusal) || e.word !== "memory_broken") throw e;
        this.log.warn("memory_drop", { callsign: g.callsign, word: "memory_broken", why: `память разговора ${g.id} на диске не читается: ${e.why} — подъём идёт из последней точки архива` });
      });
    }
  }

  /** Сессия убрана: записи и разделов нет, из картины снята. */
  forget(s: Session): void {
    this.erase(s.rec);
    this.sessions.delete(s.callsign);
    this.send({ type: "session.state", callsign: s.callsign, row: null });
    // уборку своего по сессии получает и выключенный в ней модуль: сессии уже нет, выключать его негде
    for (const m of this.mods) void this.guard(m, "on.removed", undefined, () => m.on?.removed?.(s.callsign, s.rec.serial));
  }

  // ───────────────────────── Host глазами модуля ─────────────────────────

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
      seat: async (list) => (await this.seat(list)).map((s) => s.facade(m)),
      files: (s) => this.mods.flatMap((x) => this.guard(x, "files", undefined, () => x.files?.(s)) ?? []),
      harness: (key) => this.engine({ key }).harness,
      call: (def, input, o) => this.call(def, input, o) as never,
      emit: (f) => void this.send(f),
      store: <T>() => this.disk.section<T>(m.name),
      cli: (args, o = {}) => this.sdk.cli(args, this.env(o.env), o.input),
      module: <T>(name: string) => this.mods.find((x) => x.name === name)?.api as T | undefined,
      // раскладку памяти знает движок харнеса: у живой сессии — её движок, у разговора из снимка — движок провайдера его документа
      memory: { of: (s, kids) => this.engineOf(s).memory.files(s.info.sessionId, kids), place: (id, cwd, files, key) => ([...this.sessions.values()].find((s) => s.rec.sessionId === id)?.replaced(), this.engine({ key }).memory.place(id, cwd, files)), laid: (work) => this.laid(work), settled: (named) => this.settled(named), clean: () => quiet(this.clean()) },
      clock: this.clock,
      meter: { count: (name, n) => this.meter.count(name, n), time: (name, ms) => this.meter.time(name, ms) },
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
    this.log.info("shutdown", { stop: true, why: `остановка: ${why}` });
    this.abort.abort();
    let waits = "начатые запросы";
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
    if (code === 0) this.log.info("exit", { stop: true, why: `выход 0 · ${why}` });
    this.o.exit?.(code);
  }
}
