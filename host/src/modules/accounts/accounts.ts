// Аккаунты и модели сессий машины. Аккаунт — ключ флота вида claude (годовой токен) или gemini (аккаунт Antigravity: токен доступа на час,
// его меняет служба ключей); аккаунты одного вида делят сессии одной лестницей — правила от вида не зависят (limits.ts), вид — таблица договора.
// Окна Claude приходят заголовками каждого ответа; окна Antigravity машина спрашивает сама — запросом квоты в обходе аккаунтов и после отказа 429.
// Машина держит токены только в памяти; у процесса сессии вместо токена слово-заглушка, настоящий ставит прокси.
// Новая и остывшая сессия берёт верхний аккаунт лестницы (limits.ts): режим её канала, отставание от темпа, ручной порядок. Тёплую сессию ведёт контроллер —
// то же правило на каждый её вызов: выше по лестнице появился аккаунт — следующий вызов уходит на него. Вход правила — только окна из ответов Claude,
// поэтому расход аккаунта вне флота учтён без отдельного механизма.
// Запись аккаунта (список ключей): у канала Fable и канала обычных моделей свой режим; оба выключены — токен аккаунта машина не берёт.
// Канал сессии на её аккаунте выключили или нажали «все сюда» — идущие вызовы таких сессий машина обрывает: claude повторяет вызов сам, повтор идёт на новый аккаунт.
// Числа окон — из заголовков ответов Claude; они общие для флота: машина сообщает их службе ключей и берёт оттуда то, что видели другие. Каждый вызов, решение и событие аккаунта — строка журнала машины
// (call, route, account.*): историю читают из ClickHouse, от него выбор не зависит.
// Привязка едет с разговором: разговор открыт с прошлым (копия, перенос, подъём из точки) — аккаунт и срок кэша называет его последний ответ в истории флота;
// пока кэш тёплый, сессия остаётся на том аккаунте правилом тёплой сессии. История не ответила — обычный выбор.
// Аккаунт без свежих ответов (новый, без сессий) машина пробует сама, когда её спрашивают об аккаунтах: разовый claude с ответом в одно слово
// идёт через прокси этим аккаунтом — окна приходят теми же заголовками, что у любого вызова.
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { ANTIGRAVITY, CHANNEL_WORD, CLAUDE, fetched, findModels, GEMINI, isAccount, keysLimits, keysList, keysModels, keysValue, LIMIT_WORD, MACHINE_RULES, READ_MS, Refusal, sessionHistory, ticketNew, type Account as AccountOut, type AccountKind, type Model, type Offer, type Protocol, type SessionState, type TalkRecord, within } from "@sb/protocol";
import type { HostApi, Module, QueryPart, SessionApi } from "../../core/contract.ts";
import { big, cacheOf, hours, launchEnv, launchSig, procModel, wireModel, type Cache, type Pair } from "./pair.ts";
import { channelOf, channelsOf, choose, closed, FABLE, FIVE, isOff, ladder, nextReset, open, read, refusalHeaders, routed as inRoute, shown, steer, useOf, WEEK, type Account, type Ask, type Candidate, type Route as Reach } from "./limits.ts";

/** Запись машины: окна и годность аккаунтов переживают подмену Host. order — ручной порядок траты; routes — к каким аккаунтам подключён проект: оба — из списка ключей. */
type Book = { accounts: Record<string, Account>; order?: string[]; routes?: Record<string, Reach> };
/** Запись сессии — всё о паре «провайдер · модель» в одном месте. account — привязка к аккаунту Claude, at — когда привязана;
 *  broken — годных аккаунтов не было, ход оборван: wait — час ближайшего сброса. pair — что известно о паре документа: пишется при смене и при запуске;
 *  ran — подпись окружения, с которым поднят процесс; cache — кэш разговора у модели, которая ответила; answers — ответила не та модель.
 *  held — на аккаунт её перевёл человек («все сюда»): контроллер её не уводит, пока аккаунт ей открыт и кэш тёплый. */
type Seat = { account?: string; at?: number; held?: boolean; broken?: boolean; wait?: number; pair?: Pair; ran?: string; cache?: Cache; answers?: string };

/** Куда идёт вызов модели. account и token — аккаунт Claude: токен подписки идёт только в Authorization.
 *  key — ключ провайдера; protocol — каким API с ним говорить; model — имя модели, которое слать: его решает хозяин пары, прокси только подставляет;
 *  window — окно модели по каталогу. signal — обрыв вызова аккаунтом Claude: модуль аккаунтов подаёт его, когда аккаунт сессии ей закрыли или её перевели;
 *  прокси по сигналу рвёт соединение — claude повторяет вызов сам. */
export type Route = { /** позывной сессии; у пробы аккаунта и проверки ключа сессии нет */ callsign: string; to: string; signal?: AbortSignal; protocol: Protocol; account?: string; token?: string; key?: string; name?: string; model?: string; window?: number; env?: Record<string, string> };
/** Что делать с ответом: отдать сессии; послать тот же вызов на следующий аккаунт; подождать и повторить на том же. */
export type Verdict = { act: "pass" } | { act: "next" } | { act: "wait"; ms: number };
export type Answered = { status: number; headers: Record<string, string | string[] | undefined>; path: string; ms: number; hops: number; waited: boolean; model?: string; /** сколько раз сработали правила замены в теле вызова */ rules?: number; /** что провайдер написал в отказе */ why?: string };
export type AccountsApi = {
  /** Маршрут вызова сессии. skip — аккаунты, которые этот вызов уже пробовал; asked — имя модели из вызова. Маршрут в полёте, пока не назван done. */
  route(sessionId: string, skip?: string[], asked?: string): Promise<Route>;
  /** Заголовки ответа пришли: окна аккаунта, вид отказа, строка журнала. */
  answer(route: Route, r: Answered): Verdict;
  /** Вызов кончился: ответ отдан или оборван. */
  done(route: Route): void;
  /** Адрес прокси машины: через него идут пробы аккаунтов. Называет прокси при старте. */
  proxied(url: string): void;
  /** Маршрут проверки ключа провайдера: без сессии. */
  keyRoute(name: string): Promise<Route>;
  /** Модели всех провайдеров флота: для «/model слова» из сообщения. Имя модели — имя для документа сессии. */
  offers(): Promise<Offer[]>;
  /** Граница работ сессии: большой разговор сжимается — «/compact» встаёт во ввод за идущим ходом, следующий ввод придёт после него.
   *  Порог тот же, что у сжатия при простое. Ответ — ушла ли команда. */
  squeeze(s: SessionApi): boolean;
};

const ANTHROPIC = "https://api.anthropic.com";
/** Провайдер вида словами — для причин в журнале. */
const WHO: Record<AccountKind, string> = { claude: "Claude", gemini: "Antigravity" };
const CONTINUE = "Продолжай";
/** Кэш разговора живёт час: столько же держится привязка сессии без ответов. */
const HOUR_MS = 3_600_000;
/** Короткая пауза Claude: ждём не дольше. */
const THROTTLE_MAX_S = 60;
/** Окна аккаунта во всём флоте старше этого — проба при вопросе об аккаунтах: расход вне флота виден только в ответе Claude. */
const FRESH_MS = 120_000;
/** Обход аккаунтов: раз в этот срок машина сама спрашивает у Claude окна аккаунтов, о которых флот столько же ничего не слышал, — и закрытых:
 *  сброс лимитов человеком иначе не заметить до прежнего часа. Срок — решение агента 16 нояб. (слово пользователя — «периодический перезапрос», без числа). */
const ROUND_MS = 600_000;
/** Сколько последних записей разговора читается, чтобы узнать аккаунт и кэш его последнего ответа. */
const CARRY = 20;
/** Предел пробы: ответ на account.list не ждёт дольше. */
const PROBE_MS = READ_MS - 2_000;
/** Кто делает вызов пробы: в строке журнала вместо позывного. */
const PROBE = "проба";
/** Настройки ключа провайдера из ответа службы ключей. */
type KeyConfig = { protocol: string; base?: string; env?: Record<string, string>; settings?: Record<string, unknown>; cache?: number };
/** Имя модели у записи, которую процесс написал сам (ошибка API, прерывание): модель её не давала. */
/** Предел шага смены: сколько ждём, пока живой процесс примет новую модель, — как у остальных шагов сессии. */
const SWAP_MS = 30_000;
/** Имена моделей Claude начинаются так: на пути Claude такие имена идут как есть — ими работают помощники сессии. */
const CLAUDE_NAME = `${CLAUDE}-`;
const KIND: Record<string, string> = { [WEEK]: "week", [FABLE]: "fable", [FIVE]: "five_hour" };

const clock = (t: number) => new Date(t).toTimeString().slice(0, 5);
const say = (e: unknown) => (e as Refusal).why ?? (e as Error).message;

export function make(): Module {
  let host: HostApi;
  let stopping = false;
  let wake: unknown;
  let round: unknown;
  /** токены аккаунтов Claude и значения ключей провайдеров — только в памяти */
  const tokens = new Map<string, string>();
  /** Адрес Claude аккаунта — поле base его ключа флота, как адрес любого ключа; не назван — ANTHROPIC. Живёт вместе с токеном. */
  const bases = new Map<string, string>();
  const values = new Map<string, string>();
  /** до какого часа годно значение ключа: называет служба ключей, когда значение стареет (токен доступа аккаунта ChatGPT) */
  const untils = new Map<string, number>();
  /** ключи с умершим входом: отказ помнится до «ключи изменились» — один запрос к службам, одна строка журнала, одно обращение */
  const dead = new Map<string, Refusal>();
  /** идущее взятие ключа: один запрос на всех, кто ждёт */
  const taking = new Map<string, Promise<KeyConfig>>();
  /** вызовы в полёте аккаунтами Claude: по сигналу обрыва — чей и на каком аккаунте. Сколько их на аккаунте — размер списка. */
  const calls = new Map<AbortSignal, { account: string; callsign: string; stop: AbortController }>();
  const flying = (name: string) => [...calls.values()].filter((c) => c.account === name).length;
  /** «полон»: при скольких вызовах в полёте Claude отказал аккаунту */
  const full = new Map<string, number>();
  let loading: Promise<void> | null = null;
  /** номер чтения аккаунтов: кадр «ключи изменились» и восстановление связи его меняют — чтение, начатое раньше, в память и запись ничего не кладёт */
  let epoch = 0;
  /** хвост значения, под которым токен аккаунта прочитан (или в нём отказано): хвост в списке ключей другой — токен устарел */
  const tails = new Map<string, string | undefined>();
  /** когда аккаунт последний раз назвал свои окна — этой машине или, по словам службы ключей, любой машине флота */
  const seen = new Map<string, number>();
  /** когда эта машина последний раз сообщала окна аккаунта флоту */
  const reported = new Map<string, number>();
  /** идущие пробы: id разового claude → аккаунт; на аккаунт — одна */
  const probes = new Map<string, string>();
  const probing = new Map<string, Promise<void>>();
  let proxyUrl = "";
  /** кэш разговора после последнего ответа: в память на каждый ответ, в запись сессии — когда она освободилась */
  const caches = new Map<string, Cache>();
  /** таймер сжатия при простое и его час; late — о пропущенном сроке журнал уже сказал */
  const compacts = new Map<string, { timer: unknown; at: number }>();
  const late = new Set<string>();
  /** в идущем ходе модель сменили: ответ прежней модели до конца хода — не тревога */
  const swapped = new Set<string>();
  /** идущее чтение аккаунта разговора, открытого с прошлым: первый вызов сессии ждёт его */
  const carrying = new Map<string, Promise<void>>();
  /** пара, только что сверенная с каталогом: проверка документа и запись о паре читают каталог один раз */
  const fresh = new Map<string, Pair>();

  const now = () => host.clock.now();
  /** Предел по часам ядра: не успела — отказ timeout словами why. */
  const limit = <T>(p: Promise<T>, ms: number, why: string) => within(p, ms, why, host.clock);
  const shelf = () => host.store<Book>();
  const book = (): Record<string, Account> => shelf().get()?.accounts ?? {};
  const write = (fn: (all: Record<string, Account>) => void) => void shelf().update((b = { accounts: {} }) => (fn(b.accounts), b));
  const seatOf = (s: SessionApi) => s.store<Seat>();
  /** Вид аккаунтов, которыми идёт сессия: её провайдер — аккаунты флота; у сессии на ключе провайдера вида нет. */
  const kindOf = (s: SessionApi): AccountKind | undefined => (isAccount(s.spec.key) ? s.spec.key : undefined);
  const onAccount = (s: SessionApi) => !!kindOf(s);
  const alive = (s: SessionApi) => s.state !== "stopped" && s.state !== "failed";
  /** Чья сессия спрашивает маршрут: её называют номером своего разговора харнеса или позывным (дверь agy). */
  const sessionOf = (id: string) => host.sessions().find((x) => x.info.sessionId === id || x.callsign === id);
  const isFull = (name: string) => full.has(name) && flying(name) >= full.get(name)!;
  /** Чья сессия спрашивает: канал её модели, аккаунты её проекта и ручной порядок. Подключение проекта действует внутри вида аккаунта:
   *  из названных аккаунтов сессии — только аккаунты её вида; ни одного (и план — он ведёт аккаунты Claude — не её вида) — подключения для неё нет. */
  const askOf = (s: SessionApi): Ask => {
    const b = shelf().get(), kind = kindOf(s) ?? CLAUDE, named = s.spec.project ? b?.routes?.[s.spec.project] : undefined;
    const mine = named && { accounts: named.accounts.filter((n) => (b?.accounts[n]?.kind ?? CLAUDE) === kind), ...(named.strategy && kind === CLAUDE ? { strategy: true } : {}) };
    const route = mine && (mine.strategy || mine.accounts.length) ? mine : undefined;
    return { channel: channelOf(s.spec.model, kind), ...(route ? { route } : {}), ...(b?.order ? { order: b.order } : {}) };
  };

  /** Кэш разговора тёплый или привязка свежая: такая сессия держится своего аккаунта и занимает его в счёте. */
  const cacheOfSession = (s: SessionApi): Cache | undefined => caches.get(s.callsign) ?? seatOf(s).get()?.cache;
  /** До какого времени кэш разговора тёплый; срока нет — ноль. */
  const warmUntil = (s: SessionApi): number => { const c = cacheOfSession(s); return c ? (hours(c).until ?? 0) : 0; };
  const warm = (s: SessionApi, seat: Seat | undefined, t: number) => Math.max((seat?.at ?? 0) + HOUR_MS, warmUntil(s)) > t;
  /** Тёплые сессии по аккаунтам на этой машине; other — без этой сессии. */
  function warmBy(t: number, other?: string): Record<string, number> {
    const out: Record<string, number> = {};
    for (const s of host.sessions()) {
      const seat = seatOf(s).get();
      if (s.callsign === other || !onAccount(s) || !alive(s) || !seat?.account || !warm(s, seat, t)) continue;
      out[seat.account] = (out[seat.account] ?? 0) + 1;
    }
    return out;
  }

  /** Срок токена аккаунта вышел: его называет служба ключей у входа, который она меняет сама. */
  const expired = (name: string) => (untils.get(name) ?? Infinity) <= now();

  /** Аккаунты флота обоих видов: имена, режимы каналов и окна — из списка ключей, токены — в память. Токен выключенного аккаунта не берётся.
   *  Один запрос на всех, кто ждёт. */
  function load(): Promise<void> {
    if (loading) return loading;
    const mine = epoch;
    const stale = () => mine !== epoch;
    // устаревшее чтение своего не оставило: кто его ждал, ждёт чтение, начатое после смены ключей
    const next = () => (stale() ? loading ?? undefined : undefined);
    const read = (async () => {
      try {
        const { keys, order, routes } = await limit(host.call(keysList, {}), READ_MS, `список ключей флота: службы не ответили за ${READ_MS / 1000} с`);
        if (stale()) return;
        const rows = keys.filter((k) => isAccount(k.protocol));
        const kindOfRow = (k: (typeof rows)[number]) => k.protocol as AccountKind;
        // все каналы выключены — аккаунт выключен: его токен машина не берёт
        const on = rows.filter((k) => !isOff({ channels: k.channels, kind: kindOfRow(k) }));
        // токен берётся заново, когда хвост значения в списке ключей сменился или срок (аккаунт Antigravity) вышел;
        // умерший вход до смены хвоста или кадра «ключи изменились» не спрашивается
        const renewed = (k: (typeof rows)[number]) => tails.has(k.name) && tails.get(k.name) !== k.tail;
        await Promise.all(on.filter((k) => renewed(k) || (!dead.has(k.name) && (!tokens.has(k.name) || expired(k.name)))).map(async (k) => {
          try {
            const v = await limit(host.call(keysValue, { name: k.name }), READ_MS, `токен ${k.name}: службы не ответили`);
            if (stale()) return;
            tokens.set(k.name, v.value);
            tails.set(k.name, k.tail);
            dead.delete(k.name);
            if (v.base) bases.set(k.name, v.base);
            else bases.delete(k.name);
            if (v.until) untils.set(k.name, v.until);
            else untils.delete(k.name);
          } catch (e) {
            if (stale()) return;
            // отказ в токене одного аккаунта чтение остальных не срывает
            const r = e as Refusal;
            // токен прежнего хвоста уже не годен: в памяти не остаётся
            if (renewed(k)) (tokens.delete(k.name), bases.delete(k.name), untils.delete(k.name), tails.delete(k.name), dead.delete(k.name));
            if (r.word !== "bad_token") return void host.log.warn("accounts", { account: k.name, why: `токен ${k.name} не прочитан: ${say(e)}` });
            // вход аккаунта умер: аккаунт выбыл из выбора с причиной, как ключ провайдера
            const why = `${r.why ?? `${k.name}: вход не принят`} — войдите в аккаунт заново и запишите ключ во «Флоте»`;
            dead.set(k.name, new Refusal("bad_token", why));
            tails.set(k.name, k.tail);
            (tokens.delete(k.name), bases.delete(k.name), untils.delete(k.name));
            host.log.error("account.token", { account: k.name, word: "bad_token", why });
          }
        }));
        if (stale()) return;
        for (const n of [...tails.keys()]) if (!on.some((k) => k.name === n)) (tokens.delete(n), bases.delete(n), untils.delete(n), tails.delete(n), dead.delete(n));
        write((all) => {
          for (const k of rows) {
            const was = all[k.name];
            // хвост значения сменился — токен новый: аккаунт снова в выборе
            const a = (all[k.name] = { ...(was && was.tail === k.tail ? was : { limits: was?.limits ?? {}, ok: true }), kind: kindOfRow(k), channels: k.channels, strategy: !!k.strategy || undefined, paid: k.paid, tail: k.tail });
            // окна — общие для флота: что другая машина видела позже, то и верно
            if (dead.has(k.name)) Object.assign(a, { ok: false, why: "вход не принят" });
            for (const l of k.limits ?? []) {
              const at = l.at ?? 0;
              if (at > (a.limits[l.name]?.at ?? 0)) a.limits[l.name] = { used: l.used, resets: l.resets ?? 0, at };
              seen.set(k.name, Math.max(seen.get(k.name) ?? 0, at));
            }
          }
          for (const n of Object.keys(all)) if (!rows.some((k) => k.name === n)) delete all[n];
        });
        void shelf().update((b = { accounts: {} }) => ({ accounts: b.accounts, ...(order ? { order } : {}), ...(routes?.length ? { routes: Object.fromEntries(routes.map((r) => [r.project, { accounts: r.accounts, ...(r.strategy ? { strategy: true } : {}) }])) } : {}) }));
      } finally {
        if (!stale()) loading = null;
      }
    })();
    const me: Promise<void> = read.then(next, (e) => {
      if (stale()) return next();
      throw e;
    });
    return (loading = me);
  }

  /** Побудка одна на машину: на ближайший сброс закрытого окна. По ней сессии, чей ход оборвался без годного аккаунта, продолжают сами. */
  function plan(): void {
    host.clock.clearTimeout(wake);
    wake = undefined;
    if (stopping) return;
    const t = now();
    const at = Math.min(...Object.values(book()).map((a) => nextReset(a, t)), ...host.sessions().map((s) => seatOf(s).get()).filter((x) => x?.broken && x.wait && x.wait > t).map((x) => x!.wait!), Infinity);
    if (!Number.isFinite(at)) return;
    wake = host.clock.setTimeout(() => {
      revive();
      plan();
    }, Math.max(0, at - t));
    (wake as { unref?: () => void }).unref?.();
  }

  /** Обход: аккаунты с принятым токеном, о которых флот не слышал дольше срока, пробуются — открытые и закрытые. Числа уходят флоту, и другая машина их уже не пробует. */
  async function sweep(): Promise<void> {
    try {
      await load();
      const t = now();
      const quiet = Object.keys(book()).filter((n) => tokens.has(n) && book()[n]!.ok && (seen.get(n) ?? 0) < t - ROUND_MS);
      await limit(Promise.all(quiet.map(probe)), PROBE_MS, "проба не успела").catch(() => {});
      revive();
      plan();
    } catch (e) {
      host.log.warn("accounts", { why: `обход аккаунтов: ${say(e)}` });
    }
  }

  /** Следующий обход. Первый — со сдвигом по имени машины: машины флота стартуют разом, а пробовать аккаунт должна одна. */
  function rounds(first = false): void {
    if (stopping) return;
    const shift = ([...host.machine].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261) >>> 0) % ROUND_MS;
    round = host.clock.setTimeout(() => void sweep().then(() => rounds()), first ? shift : ROUND_MS);
    (round as { unref?: () => void }).unref?.();
  }

  /** Сессии с оборванным ходом: годный аккаунт появился — продолжают, когда свободны. */
  function revive(): void {
    const t = now();
    for (const s of host.sessions()) {
      const seat = seatOf(s).get();
      if (!seat?.broken || !onAccount(s) || s.state !== "idle") continue;
      if (!choose(book(), askOf(s), {}, t, (n) => !tokens.has(n)).account) continue;
      seatOf(s).update((x) => ({ ...x, broken: undefined, wait: undefined }));
      s.sync();
      s.input(CONTINUE);
    }
  }

  /** Строка решения о выборе: кандидаты со счётом — входы решения. */
  function routed(s: SessionApi, account: string | undefined, why: string, candidates: Candidate[]): void {
    const pct = (x: number) => Math.round(x * 1000) / 10;
    // годного аккаунта нет — беда сессии: строка уровня warn уходит в её ленту, человек видит причину и час сброса сразу, а не после всех повторов claude
    host.log[account ? "info" : "warn"]("route", {
      callsign: s.callsign, ...(account ? { account } : {}), model: s.spec.model, why,
      candidates: candidates.map((c) => ({ account: c.account, rem: pct(c.rem), hours: Math.round(c.hours * 10) / 10, warm: c.warm, pressure: Math.round(c.pressure * 100) / 100, score: Math.round(c.score * 100) / 100, ...(c.mode !== "auto" ? { mode: c.mode } : {}), ...(c.rank !== undefined ? { rank: c.rank + 1 } : {}) })),
    });
  }

  /** Каталог моделей провайдера: спрашивается у службы каждый раз, своей копии нет. */
  const catalog = async (key: string): Promise<Model[]> => (await limit(host.call(keysModels, { name: key }), READ_MS, `каталог ${key}: службы не ответили за ${READ_MS / 1000} с`)).models;

  /** Событие машины — правилу входа проекта, по имени: тикет заведут службы. Проекта у сессии нет или правила у проекта нет — строка журнала:
   *  само событие уже записано в журнал словом. */
  function event(rule: string, key: string, text: string, project: string | undefined): void {
    if (!project) return void host.log.warn("rule_event", { word: "no_project", why: `событие «${rule}» (${key}) правилу не отправлено: у сессии нет проекта` });
    void host.call(ticketNew, { project, on: rule, key, text }).catch((e: unknown) => host.log.warn("rule_event", { word: (e as Refusal).word ?? "offline", why: `событие «${rule}» (${key}) проект ${project} не принял: ${say(e)}` }));
  }

  /** Пара по каталогу и ключу провайдера: одно чтение каталога; значение ключа — в память. Модели в каталоге нет — отказ словом с похожими именами. */
  async function learn(key: string, model: string, project?: string): Promise<Pair> {
    const [models, opts] = await Promise.all([catalog(key), isAccount(key) ? undefined : takeKey(key, project)]);
    const m = models.find((x) => x.id === model);
    if (!m) {
      const near = findModels(model.split(/[-./]/).filter((w) => w.length > 2 && w !== CLAUDE)[0] ?? model, models.map((x) => ({ key, model: x.id }))).slice(0, 6).map((o) => o.model);
      throw new Refusal("no_model", `у провайдера ${key} нет модели ${model}${near.length ? `; похожие: ${near.join(", ")}` : ""}`);
    }
    return {
      key, model, protocol: m.protocol ?? (isAccount(key) ? key : ((opts?.protocol as Protocol | undefined) ?? "anthropic")), ...(m.window ? { window: m.window } : {}),
      ...(opts?.base ? { base: opts.base } : {}), ...(opts?.env ? { env: opts.env } : {}), ...(opts?.settings && Object.keys(opts.settings).length ? { settings: opts.settings } : {}), ...(opts?.cache ? { cache: opts.cache } : {}),
    };
  }

  /** Свежий ключ провайдера: значение — в память, настройки — ответом. Вызовы, что идут разом, ждут один запрос; умерший вход служб не спрашивает. */
  function takeKey(name: string, project?: string): Promise<KeyConfig> {
    const gone = dead.get(name);
    if (gone) return Promise.reject(gone);
    let taken = taking.get(name);
    if (!taken) taking.set(name, (taken = readKey(name, project).finally(() => taking.delete(name))));
    return taken;
  }

  async function readKey(name: string, project?: string): Promise<KeyConfig> {
    try {
      const { value, until, ...config } = await limit(host.call(keysValue, { name }), READ_MS, `ключ флота ${name}: службы не ответили за ${READ_MS / 1000} с`);
      values.set(name, value);
      if (until === undefined) untils.delete(name);
      else {
        untils.set(name, until);
        // по смене until в истории флота видно, когда вход обновился
        host.log.info("key", { key: name, until });
      }
      return config;
    } catch (e) {
      const r = e as Refusal;
      if (r.word === "bad_token") {
        // вход аккаунта умер: аккаунт — ключ флота со входом по подписке; то же событие, что у аккаунта Claude с негодным токеном
        const why = `${r.why ?? `${name}: вход не принят`} — войдите в аккаунт заново и запишите ключ во «Флоте»`;
        const refusal = new Refusal("bad_token", why);
        dead.set(name, refusal);
        host.log.error("account.token", { account: name, word: "bad_token", why });
        event(MACHINE_RULES.account, name, why, project);
        throw refusal;
      }
      throw r.word === "not_found" || r.word === "no_key" ? new Refusal("no_key", `${name}: такого ключа флота нет`) : new Refusal(r.word ?? "module_failed", `ключ флота ${name}: ${r.why ?? say(e)}`);
    }
  }

  /** Пара документа сессии: из записи, пока она о той же паре; иначе — из каталога и ключа, и в запись. */
  async function pairOf(s: SessionApi): Promise<Pair> {
    const { key, model } = s.spec;
    if (!key) throw new Refusal("key_required", `у ${s.callsign} не назван провайдер — session.update { key, model }`);
    if (!model) throw new Refusal("model_required", `у ${s.callsign} не названа модель — session.update { key, model }`);
    const known = seatOf(s).get()?.pair;
    if (known && known.key === key && known.model === model) return known;
    // пара только что сверена с каталогом при открытии: второй раз каталог не читается
    const id = `${key}/${model}`;
    const pair = fresh.get(id) ?? (await learn(key, model, s.spec.project));
    fresh.delete(id);
    seatOf(s).update((x) => ({ ...x, pair }));
    return pair;
  }

  /** Кэш из памяти — в запись сессии: когда она освободилась. */
  const flush = (s: SessionApi) => { const c = caches.get(s.callsign); if (c) seatOf(s).update((x) => ({ ...x, cache: c })); };

  /** Сжатие при простое: сессия свободна, срок кэша известен, разговор большой — за шесть минут до конца срока уходит «/compact», тем же вводом, что у человека.
   *  Срок прошёл (машина стояла) — строка журнала, догоняющего сжатия нет. Любой новый ход таймер снимает. */
  function arm(s: SessionApi): void {
    disarm(s.callsign);
    const c = cacheOfSession(s);
    const at = c ? hours(c).compact : undefined;
    if (s.state !== "idle" || !c || !at || stopping) return;
    const t = now();
    if (at <= t) {
      // строка — один раз: пока кэш ещё мог быть тёплым или только что остыл
      if (!late.has(s.callsign)) host.log.info("idle_compact_late", { callsign: s.callsign, size: c.size, why: `сжатие при простое: срок прошёл ${Math.round((t - at) / 60_000)} мин назад — разговор не сжат` });
      late.add(s.callsign);
      return;
    }
    late.delete(s.callsign);
    const timer = host.clock.setTimeout(() => {
      compacts.delete(s.callsign);
      if (s.state !== "idle" || stopping) return;
      host.log.info("idle_compact", { callsign: s.callsign, size: c.size, why: `сжатие при простое: разговор ${Math.round(c.size / 1000)} К, кэш тёплый` });
      s.input("/compact", { priority: "next" });
      s.sync();
    }, at - t);
    (timer as { unref?: () => void }).unref?.();
    compacts.set(s.callsign, { timer, at });
  }

  function disarm(callsign: string): void {
    const c = compacts.get(callsign);
    if (c) host.clock.clearTimeout(c.timer);
    compacts.delete(callsign);
  }

  /** Запись ответа модели в основном разговоре: запись кэша и сверка модели с документом. Сверяется только Claude: стороннему провайдеру модель в каждый вызов ставит машина.
   *  Счёт токенов несёт последняя запись вызова — итоговый, каким его назвал провайдер в конце. */
  function said(s: SessionApi, r: Extract<TalkRecord, { kind: "out" }>): void {
    const model = r.model;
    const pair = seatOf(s).get()?.pair;
    if (!model || !pair || pair.key !== s.spec.key || pair.model !== s.spec.model) return;
    used(s, model, pair, r.usage);
    if (pair.protocol !== CLAUDE || swapped.has(s.callsign)) return;
    const other = model === pair.model ? undefined : model;
    if (other === seatOf(s).get()?.answers) return;
    seatOf(s).update((x) => ({ ...x, answers: other }));
    s.sync();
    if (!other) return;
    // система ловит, агент чинит: строка журнала и событие правилу проекта; сама сессия модель не меняет
    const why = `${s.callsign}: в документе модель ${pair.model}, ответила ${other}`;
    host.log.error("model_drift", { callsign: s.callsign, word: "model_drift", why });
    event(MACHINE_RULES.model, s.callsign, why, s.spec.project);
  }

  /** Разговор открыт с прошлым: привязка едет с ним. Ответы разговора talk (до места upto) из истории флота называют аккаунт последнего вызова и его кэш —
   *  тем же правилом, каким его считала прежняя сессия. Модель документа другая — её кэш холодный: обычный выбор. Сессию с привязкой чтение не трогает. */
  function carry(s: SessionApi, talk: string, upto?: number): void {
    if (!onAccount(s) || seatOf(s).get()?.account || stopping) return;
    const run = (async () => {
      const { records } = await limit(host.call(sessionHistory, { talk, limit: CARRY, ...(upto !== undefined ? { before: upto + 1 } : {}) }), READ_MS, `история не ответила за ${READ_MS / 1000} с`);
      const outs = records.filter((r): r is Extract<TalkRecord, { kind: "out" }> => r.kind === "out" && !r.under && !!r.usage && !!r.model);
      const last = outs.at(-1);
      const pair = await pairOf(s);
      if (!last?.account || !isAccount(pair.key) || last.model !== pair.model || seatOf(s).get()?.account) return;
      const cache = outs.reduce<Cache | undefined>((was, r) => cacheOf(r.usage!, r.model!, pair, was, r.at), undefined)!;
      if ((hours(cache).until ?? 0) <= now()) return;
      caches.set(s.callsign, cache);
      seatOf(s).update((x) => ({ ...x, account: last.account, cache }));
      s.sync();
      host.log.info("account.carried", { callsign: s.callsign, account: last.account, talk, why: `${s.callsign}: аккаунт ${last.account} — с разговором, кэш тёплый до ${clock(hours(cache).until!)}` });
    })().catch((e: unknown) => host.log.warn("accounts", { callsign: s.callsign, why: `${s.callsign}: аккаунт разговора ${talk} не узнан — ${say(e)}; выбор по лестнице` }))
      .finally(() => carrying.delete(s.callsign));
    carrying.set(s.callsign, run);
  }

  /** Размер запроса и прочитанное из кэша — в запись кэша. Запись ответа без счёта её не трогает. */
  function used(s: SessionApi, model: string, pair: Pair, usage: Parameters<typeof cacheOf>[0] | undefined): void {
    if (!usage) return;
    const c = cacheOf(usage, model, pair, cacheOfSession(s), now());
    if (c.size > 0) caches.set(s.callsign, c);
  }

  /** Команда живому процессу с пределом шага по часам машины. */
  function swap(s: SessionApi, name: string): Promise<void> {
    return new Promise((done, fail) => {
      const timer = host.clock.setTimeout(() => fail(Object.assign(new Error(`провайдер не ответил за ${SWAP_MS / 1000} с`), { late: true })), SWAP_MS);
      s.sdk("setModel", name).then(() => done(), fail).finally(() => host.clock.clearTimeout(timer));
    });
  }

  /** Вызов уходит этим аккаунтом: он в полёте, пока не назван done. */
  const go = (callsign: string, account: string): Route => {
    const stop = new AbortController();
    calls.set(stop.signal, { account, callsign, stop });
    const kind = book()[account]?.kind ?? CLAUDE;
    return { callsign, to: bases.get(account) ?? (kind === GEMINI ? ANTIGRAVITY.base : ANTHROPIC), protocol: kind, account, token: tokens.get(account)!, signal: stop.signal };
  };

  /** Оборвать идущие вызовы сессии: claude повторит вызов сам, повтор получит новый маршрут. Ход, который после обрыва так и не возобновился, получит «Продолжай». */
  function stopCalls(s: SessionApi): void {
    const mine = [...calls.values()].filter((c) => c.callsign === s.callsign);
    if (!mine.length) return;
    seatOf(s).update((x) => ({ ...x, broken: true }));
    for (const c of mine) c.stop.abort();
  }

  /** Сессия переведена на другой аккаунт: привязка и строка истории с причиной. */
  function moved(s: SessionApi, to: string, reason: string, t: number, held = false): void {
    const from = seatOf(s).get()?.account;
    seatOf(s).update((x) => ({ ...x, account: to, at: t, wait: undefined, held: held || undefined }));
    s.sync();
    if (from && from !== to) host.log.info("account.moved", { callsign: s.callsign, account: to, from, why: `${s.callsign}: ${from} → ${to} · ${reason}` });
  }

  /** Записи аккаунтов сменились. «Все сюда»: сессии канала, привязанные раньше нажатия, переходят на названный аккаунт сразу.
   *  Канал сессии на её аккаунте выключили — её идущие вызовы оборваны, следующий выберет аккаунт заново. */
  function enforce(): void {
    const all = book(), t = now();
    for (const s of host.sessions()) {
      if (!onAccount(s) || !alive(s)) continue;
      const seat = seatOf(s).get() ?? {}, ask = askOf(s);
      // сессия, которая ещё не выбирала аккаунт, под «все сюда» не попадает: нажатие — о сессиях, что шли в тот час
      const pulled = !seat.account ? undefined : Object.keys(all).filter((n) => (useOf(all[n]!, ask.channel).pull ?? 0) > (seat.at ?? 0) && tokens.has(n) && inRoute(all[n]!, n, ask.route) && open(all[n], ask.channel, t))
        .sort((x, y) => useOf(all[y]!, ask.channel).pull! - useOf(all[x]!, ask.channel).pull!)[0];
      if (pulled) {
        if (pulled !== seat.account) stopCalls(s);
        moved(s, pulled, "все сюда", t, true);
      } else if (seat.account && all[seat.account] && useOf(all[seat.account]!, ask.channel).mode === "off") stopCalls(s);
    }
  }

  /** Проба окон аккаунта: разовый claude с ответом в одно слово через прокси машины, без инструментов и своих настроек. Одновременно на аккаунт — одна.
   *  Модель — Fable из каталога: её ответ называет и неделю, и окно Fable. Отказ пробы — строка журнала вызова, как у любого вызова. */
  function probe(name: string): Promise<void> {
    const going = probing.get(name);
    if (going) return going;
    const run = book()[name]?.kind === GEMINI ? quota(name) : (async () => {
      const models = await catalog(CLAUDE);
      const model = (models.find((m) => channelOf(m.id) === "fable") ?? models[0])?.id;
      if (!model || !proxyUrl || stopping) return;
      const sid = randomUUID();
      const dir = mkdtempSync(join(host.dataDir, "probe-"));
      probes.set(sid, name);
      try {
        const args = ["-p", "ok", "--output-format", "json", "--no-session-persistence", "--session-id", sid, "--model", model, "--system-prompt", "Ответь одним словом: ok", "--tools", "", "--strict-mcp-config", "--setting-sources", ""];
        await host.cli(args, { env: { ANTHROPIC_BASE_URL: proxyUrl, CLAUDE_CODE_OAUTH_TOKEN: host.secret(sid), CLAUDE_CONFIG_DIR: dir, CLAUDE_CODE_MAX_RETRIES: "0" } });
      } finally {
        probes.delete(sid);
        rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
      }
    })();
    const done = run.catch((e) => host.log.warn("accounts", { account: name, why: `проба окон ${name}: ${say(e)}` })).finally(() => probing.delete(name));
    probing.set(name, done);
    return done;
  }

  /** Окна аккаунта Antigravity: Google называет их только ответом на запрос квоты — в ответах на вызовы модели их нет. Запрос идёт токеном аккаунта,
   *  разговора не начинает и лимит не тратит. Окно — имя Google (gemini-weekly, gemini-5h, 3p-weekly, 3p-5h), доля — потраченное. */
  async function quota(name: string): Promise<void> {
    if (expired(name)) await load();
    const token = tokens.get(name);
    if (!token || stopping) return;
    const t = now();
    type Quota = { groups?: Array<{ buckets?: Array<{ bucketId?: string; resetTime?: string; remainingFraction?: number }> }> };
    // предел — на весь запрос вместе с телом; к пределу и после ответа запрос снят
    const { status, body: j } = await fetched(fetch, `${(bases.get(name) ?? ANTIGRAVITY.base).replace(/\/+$/, "")}/v1internal:retrieveUserQuotaSummary`, { method: "POST", headers: { "content-type": "application/json", "user-agent": ANTIGRAVITY.agent, authorization: `Bearer ${token}` }, body: JSON.stringify({ project: ANTIGRAVITY.project }) },
      async (res) => ({ status: res.status, body: res.ok ? ((await res.json()) as Quota) : undefined }), PROBE_MS, `Antigravity не ответил о квоте за ${PROBE_MS / 1000} с`, host.clock);
    if (status === 401) return void tokenRefused(name, undefined);
    if (!j) throw new Error(`Antigravity ответил о квоте ${status}`);
    const fresh: Record<string, { used: number; resets: number; at: number }> = {};
    for (const b of (j.groups ?? []).flatMap((g) => g.buckets ?? [])) {
      if (typeof b.bucketId !== "string" || typeof b.remainingFraction !== "number") continue;
      fresh[b.bucketId] = { used: Math.max(0, 1 - b.remainingFraction), resets: b.resetTime ? Date.parse(b.resetTime) || 0 : 0, at: t };
    }
    if (!Object.keys(fresh).length) throw new Error("в ответе Antigravity о квоте нет окон");
    seen.set(name, t);
    const was = book()[name];
    for (const [n, w] of Object.entries(fresh)) if (w.used >= 1 && (was?.limits[n]?.used ?? 0) < 1) host.log.warn("account.closed", { account: name, kind: n, why: `${name}: ${LIMIT_WORD[n] ?? n} выбрано${w.resets ? ` — закрыто до ${clock(w.resets)}` : ""}` });
    mark(name, (a) => void Object.assign(a.limits, fresh));
    report(name, fresh, t);
    plan();
  }

  /** Провайдер не принял токен аккаунта: аккаунт выбыл из выбора, событие — правилу проекта сессии, чей вызов это показал. */
  function tokenRefused(name: string, callsign: string | undefined): void {
    const who = WHO[book()[name]?.kind ?? CLAUDE];
    const why = `${name}: ${who} не принял токен аккаунта (401) — аккаунт выбыл из выбора; замените ${who === "Claude" ? "токен" : "вход"} во «Флоте»`;
    mark(name, (a) => void Object.assign(a, { ok: false, why: "токен не принят" }));
    host.log.error("account.token", { account: name, ...(callsign ? { callsign } : {}), word: "bad_token", why });
    event(MACHINE_RULES.account, name, why, callsign ? host.session(callsign)?.spec.project : undefined);
  }

  /** Маршрут сессии на аккаунте Claude. Новая и остывшая берёт верхний аккаунт лестницы; тёплую ведёт контроллер: держит на своём аккаунте,
   *  пока выше по лестнице нет аккаунта, на который её стоит перевести. */
  function claudeRoute(s: SessionApi, skipped: Set<string>): Route {
    const t = now();
    const all = book(), ask = askOf(s);
    const seat = seatOf(s).get() ?? {};
    // токен с вышедшим сроком, который служба ключей сейчас не отдала заново, в выбор не идёт
    const usable = (n: string) => tokens.has(n) && !expired(n);
    const bound = seat.account && all[seat.account] && usable(seat.account) ? seat.account : undefined;
    const hot = !!bound && warm(s, seat, t);
    const warmNow = warmBy(t, s.callsign);
    // тёплая сессия своего аккаунта не пропускает, даже если он полон; новая и остывшая полный обходят
    const skip = (n: string) => !usable(n) || skipped.has(n) || (isFull(n) && !(n === bound && hot));
    const pick = choose(all, ask, warmNow, t, skip);
    if (bound && hot && pick.candidates.some((c) => c.account === bound)) {
      const up = seat.held ? undefined : steer(all, ask, bound, warmNow, t, skip);
      if (!up) {
        // вызов после обрыва дошёл до маршрута — ход жив
        if (seat.broken) seatOf(s).update((x) => ({ ...x, broken: undefined, wait: undefined }));
        return go(s.callsign, bound);
      }
      seatOf(s).update((x) => ({ ...x, broken: undefined }));
      routed(s, up.account, `контроллер: ${up.why}`, pick.candidates);
      moved(s, up.account, `контроллер: ${up.why}`, t);
      return go(s.callsign, up.account);
    }
    const to = pick.account;
    if (!to) {
      seatOf(s).update((x) => ({ ...x, broken: true, ...(pick.wait ? { wait: pick.wait } : {}) }));
      s.sync();
      plan();
      const any = Object.keys(all).some((n) => inRoute(all[n]!, n, ask.route) && useOf(all[n]!, ask.channel).mode !== "off");
      const who = WHO[kindOf(s) ?? CLAUDE];
      const why = any ? `годных аккаунтов ${who} нет${pick.wait ? `: ближайший сброс в ${clock(pick.wait)}` : ""}`
        : `открытых аккаунтов ${who} нет: канал ${ask.channel === "fable" ? "Fable" : ask.channel === "other" ? "обычных моделей" : CHANNEL_WORD[ask.channel]} выключен на всех аккаунтах${ask.route ? ` проекта ${s.spec.project}` : ""}`;
      routed(s, undefined, why, pick.candidates);
      throw new Refusal("no_account", `${s.callsign}: ${why}`);
    }
    // аккаунт сессии с тёплым кэшем полон, а окна его открыты: этот вызов уходит на соседа, привязка прежняя; у новой сессии кэша нет — она переходит
    if (bound && warmUntil(s) > t && skipped.has(bound) && open(all[bound], ask.channel, t) && inRoute(all[bound]!, bound, ask.route)) {
      routed(s, to, `${bound} полон: вызов ушёл на ${to}, привязка прежняя`, pick.candidates);
      return go(s.callsign, to);
    }
    const was = seat.account ? all[seat.account] : undefined;
    const reason = !seat.account ? "новая сессия"
      : !was || !tokens.has(seat.account) ? (isOff(was) ? "аккаунт выключен" : "прежний аккаунт выбыл")
      : useOf(was, ask.channel).mode === "off" ? "канал выключен"
      : !inRoute(was, seat.account, ask.route) ? "аккаунт не подключён к проекту"
      : !hot ? "кэш остыл, выбран заново" : !was.ok ? "токен не принят" : isFull(seat.account) && skipped.has(seat.account) ? "аккаунт полон" : "лимит";
    const top = pick.candidates.find((c) => c.account === to)!;
    seatOf(s).update((x) => ({ ...x, broken: undefined }));
    routed(s, to, `${reason}${top.mode === "first" ? " · первым" : ""}`, pick.candidates);
    moved(s, to, reason, t);
    return go(s.callsign, to);
  }

  /** Окна аккаунта — флоту: так другие машины его не пробуют и не шлют на него вызов впустую. Не дошло — строка журнала, числа уйдут со следующим ответом. */
  function report(name: string, windows: Record<string, { used: number; resets: number }>, t: number): void {
    reported.set(name, t);
    const limits = Object.entries(windows).map(([n, w]) => ({ name: n, used: w.used, ...(w.resets ? { resets: w.resets } : {}), at: t }));
    void host.call(keysLimits, { name, limits }).catch((e: unknown) => host.log.warn("accounts", { account: name, why: `окна ${name} флоту не сообщены: ${say(e)}` }));
  }

  /** Аккаунт выбыл или окно закрыто: строка журнала. */
  function mark(name: string, fn: (a: Account) => void): void {
    write((all) => { if (all[name]) fn(all[name]!); });
  }

  /** Ключи флота сменили: значения забыты, аккаунты перечитаны; чтение, начатое раньше, своего не запишет. Ждавшие сессии продолжают на новом аккаунте. */
  function reread(): void {
    epoch++;
    loading = null;
    values.clear();
    untils.clear();
    dead.clear();
    tokens.clear();
    bases.clear();
    tails.clear();
    void load().then(() => (enforce(), revive(), plan()), (e) => host.log.warn("accounts", { why: `аккаунты Claude не перечитаны: ${say(e)}` }));
  }

  const api: AccountsApi = {
    squeeze(s) {
      const c = cacheOfSession(s);
      if (!c || !big(c) || stopping) return false;
      host.log.info("edge_compact", { callsign: s.callsign, size: c.size, why: `сжатие на границе работ: разговор ${Math.round(c.size / 1000)} К` });
      s.input("/compact", { priority: "later" });
      return true;
    },
    async route(sessionId, skip = [], asked) {
      // вызов пробы идёт названным аккаунтом и ни на какой другой не уходит
      const probed = probes.get(sessionId);
      if (probed) {
        if (skip.includes(probed) || !tokens.has(probed)) throw new Refusal("no_account", `проба ${probed}: аккаунт отказал`);
        return go(PROBE, probed);
      }
      const s = sessionOf(sessionId);
      if (!s) throw new Refusal("unknown_session", `сессии ${sessionId} на ${host.machine} нет`);
      // разговор открыт с прошлым: его аккаунт читается из истории — первый вызов ждёт конца чтения
      await carrying.get(s.callsign);
      const pair = await pairOf(s);
      if (isAccount(pair.key)) {
        // ключи перечитываются — маршрут ждёт конца чтения: иначе токен аккаунта сессии ещё не прочитан, и она ушла бы на соседа.
        // Срок токена аккаунта вышел — аккаунты читаются заново: служба ключей отдаст свежий
        if (loading || !tokens.size || [...tokens.keys()].some(expired)) await (loading ?? load()).catch((e) => { throw new Refusal("no_account", `аккаунты ${WHO[pair.key as AccountKind]} не прочитаны: ${say(e)}`); });
        // у Antigravity модель называет сам вызов: имя из документа в тело не подставляется
        // на пути Claude модели Claude идут как есть — ими работают помощники сессии; чужое имя (вызов, начатый до смены) — на модель документа
        return { ...claudeRoute(s, new Set(skip)), ...(pair.key === CLAUDE && asked && !asked.startsWith(CLAUDE_NAME) ? { model: wireModel(pair.model) } : {}) };
      }
      const until = untils.get(pair.key);
      // значения нет, его срок вышел или вход умер (тогда отказ — сразу, из памяти)
      if (!values.has(pair.key) || dead.has(pair.key) || (until !== undefined && now() >= until)) await takeKey(pair.key, s.spec.project);
      // стороннему провайдеру любой вызов сессии уходит на модель документа
      return { callsign: s.callsign, to: pair.base ?? ANTHROPIC, protocol: pair.protocol, key: values.get(pair.key)!, name: pair.key, model: wireModel(pair.model), ...(pair.window ? { window: pair.window } : {}) };
    },

    answer(route, r) {
      const req = r.headers["request-id"];
      // отказ несёт причину словами провайдера: строка о сессии уходит в её ленту — человек видит, что именно отклонено
      const refused = r.status >= 400 ? { why: `вызов модели отклонён (${r.status})${r.why ? `: ${r.why}` : ""}` } : {};
      const line = { ...(route.callsign === PROBE ? { probe: true } : { callsign: route.callsign }), path: r.path, status: r.status, ms: r.ms, hops: r.hops, ...(r.model ? { model: r.model } : {}), ...(r.rules ? { rules: r.rules } : {}), ...(typeof req === "string" ? { req } : {}), ...refused };
      const name = route.account;
      // итог вызова — сессии: аккаунт (или ключ провайдера), которым ушёл именно этот вызов, встаёт в запись ответа
      host.session(route.callsign)?.called(name ?? route.name ? { account: name ?? route.name } : {});
      if (!name) {
        host.log[r.status < 400 ? "info" : "warn"]("call", { ...line, key: route.name });
        return { act: "pass" };
      }
      const t = now();
      const fresh = read(r.headers, t);
      if (Object.keys(fresh).length) seen.set(name, t);
      const was = book()[name];
      // аккаунт ответил, а не отказал: пять часов, записанные выбранными, но в ответе не названные, уже не выбраны. Claude называет это окно не в каждом
      // ответе (живой случай 3 дек.: пробы обновляли неделю, пяти часов не называли), и запись «выбрано» держала отвечающий аккаунт закрытым до срока сброса
      const five = was?.limits[FIVE];
      if (r.status < 400 && Object.keys(fresh).length && !fresh[FIVE] && five && five.used >= 1) fresh[FIVE] = { used: 0, resets: five.resets, at: t };
      // на диск — только когда числа изменились: вызовов много, окна меняются редко
      const changed = !!was && Object.entries(fresh).some(([n, w]) => was.limits[n]?.used !== w.used || was.limits[n]?.resets !== w.resets);
      if (changed) mark(name, (a) => void Object.assign(a.limits, fresh));
      // флоту — когда числа изменились, и не реже порога свежести, пока аккаунт отвечает
      if (Object.keys(fresh).length && (changed || (reported.get(name) ?? 0) < t - FRESH_MS)) report(name, fresh, t);
      let kind: string | undefined;
      let verdict: Verdict = { act: "pass" };
      if (r.status === 401) {
        kind = "token";
        verdict = { act: "next" };
        tokenRefused(name, route.callsign);
      } else if (r.status === 429 && route.protocol === GEMINI) {
        // Antigravity окно в отказе не называет: вызов уходит следующему аккаунту, окна этого спрашиваются запросом квоты — один запрос на аккаунт
        kind = "limit";
        verdict = { act: "next" };
        void probe(name);
      } else if (r.status === 429) {
        const window = closed(r.headers);
        const after = Number(r.headers["retry-after"]);
        if (window) {
          kind = KIND[window.name];
          verdict = { act: "next" };
          // проба закрытого окна, которое так и осталось закрытым, — не новость: второй строки о закрытии нет
          const still = route.callsign === PROBE && was?.limits[window.name]?.used === 1 && was.limits[window.name]?.resets === window.resets;
          mark(name, (a) => void (a.limits[window.name] = { used: 1, resets: window.resets, at: t }));
          seen.set(name, t);
          report(name, { [window.name]: { used: 1, resets: window.resets } }, t);
          if (!still) host.log.warn("account.closed", { account: name, callsign: route.callsign, kind, why: `${name}: ${LIMIT_WORD[window.name]} выбрано${window.resets ? ` — закрыто до ${clock(window.resets)}` : ""}` });
          plan();
        } else if (after > 0 && after <= THROTTLE_MAX_S && !r.waited) {
          kind = "throttle";
          verdict = { act: "wait", ms: after * 1000 };
        } else {
          kind = "concurrents";
          verdict = { act: "next" };
          const n = Math.max(1, flying(name));
          full.set(name, n);
          host.log.warn("account.full", { account: name, callsign: route.callsign, kind, flying: n, why: `${name}: аккаунт полон — Claude отказал при ${n} вызовах разом; новые сессии идут на другие` });
        }
      } else if (r.status === 529) kind = "overloaded";
      host.log[r.status < 400 ? "info" : "warn"]("call", { ...line, account: name, ...(kind ? { kind } : {}), ...(r.status >= 400 ? { headers: refusalHeaders(r.headers) } : {}) });
      return verdict;
    },

    done(route) {
      const name = route.account;
      if (!name || !route.signal) return;
      calls.delete(route.signal);
      // вызовов стало меньше, чем при отказе, — аккаунт снова в выборе
      if (full.has(name) && flying(name) < full.get(name)!) full.delete(name);
    },

    proxied(url) {
      proxyUrl = url;
    },

    async keyRoute(name) {
      const [config, models] = await Promise.all([takeKey(name), catalog(name)]);
      const m = models[0];
      // разовый запуск идёт тем же одним способом, что процесс сессии: настоящий ключ ставит прокси; секрет запуска — у того, кто запускает
      return { callsign: `key.check ${name}`, to: config.base ?? ANTHROPIC, protocol: m?.protocol ?? (config.protocol as Protocol), key: values.get(name)!, name, ...(m ? { model: m.id } : {}), ...(m?.window ? { window: m.window } : {}), env: { ...config.env } };
    },

    async offers() {
      const { keys } = await limit(host.call(keysList, {}), READ_MS, `список ключей флота: службы не ответили за ${READ_MS / 1000} с`);
      const names = [...[CLAUDE, GEMINI].filter((kind) => keys.some((k) => k.protocol === kind)), ...keys.filter((k) => !isAccount(k.protocol)).map((k) => k.name)];
      // каталог одного провайдера не ответил — остальные в списке остаются
      const lists = await Promise.all(names.map((n) => catalog(n).then((ms) => ms.map((m) => ({ key: n, model: m.id, ...(m.name ? { name: m.name } : {}), ...(m.family ? { family: m.family } : {}) })), () => [])));
      return lists.flat();
    },
  };

  return {
    name: "host-accounts",
    api,
    spec: {
      key(value) {
        if (typeof value !== "string" || !value) throw new Refusal("bad_spec", "key — имя провайдера: claude или имя ключа флота");
      },
      model(value) {
        if (typeof value !== "string" || !value) throw new Refusal("bad_spec", "model — точное имя модели из каталога провайдера (keys.models)");
      },
    },
    fill: {
      /** Провайдера называют всегда: значения «по умолчанию» нет. */
      key() {
        throw new Refusal("key_required", "назовите провайдера и модель: key — claude или имя ключа флота (keys.list), model — точное имя из его каталога (keys.models)");
      },
    },
    /** Провайдер и модель согласованы: модель есть в каталоге провайдера. Нет — отказ словом, документ не меняется. */
    async doc(spec, keys) {
      if (!keys.includes("key") && !keys.includes("model")) return;
      if (!spec.key) throw new Refusal("key_required", "назовите провайдера: key — claude или имя ключа флота (keys.list)");
      if (!spec.model) throw new Refusal("model_required", `назовите модель: model — точное имя из каталога провайдера ${spec.key} (keys.models)`);
      fresh.set(`${spec.key}/${spec.model}`, await learn(spec.key, spec.model, spec.project));
    },
    /** Документ записан — пара доходит до живого процесса командой; прокси с этой секунды шлёт вызовы новой паре, и проба процесса идёт уже новому провайдеру.
     *  Отказ или молчание процесса — запись о паре возвращена, отказ словом: документ возвращает ядро. Перезапуск — только когда процессу нужно другое окружение. */
    async applied(s, keys) {
      if (!keys.includes("key") && !keys.includes("model")) return;
      const id = `${s.spec.key}/${s.spec.model}`;
      const pair = fresh.get(id) ?? (await learn(s.spec.key!, s.spec.model!, s.spec.project));
      fresh.delete(id);
      const was = seatOf(s).get();
      // та же пара, что уже в документе: ни команды, ни перезапуска
      if (was?.pair && was.pair.key === pair.key && was.pair.model === pair.model) return void seatOf(s).update((x) => ({ ...x, pair }));
      const cached = caches.get(s.callsign);
      const t0 = now();
      // кэш новой модели холодный до её первого ответа; привязка к аккаунту Claude остаётся, пока провайдер тот же
      seatOf(s).set({ ...(pair.key === was?.pair?.key ? { account: was.account, at: was.at } : {}), pair, ran: was?.ran });
      caches.delete(s.callsign);
      disarm(s.callsign);
      const live = s.state === "idle" || s.state === "busy" || s.state === "waiting";
      if (live) {
        if (s.state !== "idle") swapped.add(s.callsign);
        try {
          await swap(s, procModel(pair));
        } catch (e) {
          seatOf(s).set(was);
          if (cached) caches.set(s.callsign, cached);
          swapped.delete(s.callsign);
          // процесс молчит: что он сделал с командой, неизвестно — после хода чистый перезапуск на паре документа
          if ((e as { late?: boolean }).late) void s.restart();
          throw new Refusal("model_refused", `${id}: ${say(e).replace(/^.*setModel — /, "")}`);
        }
        const restart = launchSig(pair) !== was?.ran;
        if (restart) void s.restart();
        host.log.info("model_switch", { callsign: s.callsign, from: was?.pair ? `${was.pair.key}/${was.pair.model}` : "", to: id, protocol: pair.protocol, how: restart ? "restart" : "hot", ms: now() - t0, why: `${s.callsign}: модель ${id}${restart ? " — после хода перезапуск: другое окружение" : ""}` });
      }
      s.sync();
    },
    // один способ запуска для любого провайдера: своего входа у процесса нет, вместо секрета слово — настоящий ставит прокси.
    // Пара — из записи сессии, пока она о паре документа: на старте связи может не быть.
    async compose(s): Promise<QueryPart> {
      const pair = await pairOf(s);
      return {
        // имя модели Antigravity процессу идёт как есть: суффикс окна — правило Claude Code
        model: pair.protocol === GEMINI ? pair.model : procModel(pair),
        ...(pair.window ? { window: pair.window } : {}),
        env: { ...launchEnv(pair), CLAUDE_CODE_OAUTH_TOKEN: host.secret(s.callsign) },
        ...(pair.settings ? { defaults: { settings: pair.settings } } : {}),
      };
    },
    row(s) {
      const seat = seatOf(s).get();
      const c = cacheOfSession(s);
      const armed = compacts.get(s.callsign);
      return {
        ...(onAccount(s) && seat?.account ? { account: seat.account } : {}), ...(onAccount(s) && seat?.broken && seat.wait ? { wait: seat.wait } : {}),
        // итог, а не правило: часы кэша считает хозяин пары, страница их только показывает
        ...(c ? { cache: { ...(hours(c).until ? { until: hours(c).until } : {}), ...(armed ? { compact: armed.at } : {}), size: c.size, read: c.read } } : {}),
        ...(seat?.answers ? { answers: seat.answers } : {}),
      };
    },
    on: {
      record(s, r) {
        if (r.under) return;
        if (r.kind === "out") said(s, r);
        // открыт своей памятью харнеса: кэш провайдера тот же, что у прошлого разговора — копии называет его отметка, перенос продолжает свой
        if (r.kind === "mark" && r.what === "open" && r.way !== "history") carry(s, r.from ?? r.talk, r.upto);
        // разговор сжат: кэш написан заново, размер — после сжатия
        const c = cacheOfSession(s);
        if (r.kind === "mark" && r.what === "compact" && c) caches.set(s.callsign, { ...c, at: now(), size: r.size ?? 0 });
      },
      state(s, state: SessionState, was: SessionState) {
        // процесс поднят: с каким окружением — в запись сессии. Сборка запуска её не трогает: ядро собирает запуск и для проверки (окно новой модели)
        if (was === "starting" && state !== "stopped" && state !== "failed" && state !== "stopping") {
          const pair = seatOf(s).get()?.pair;
          if (pair && pair.key === s.spec.key && pair.model === s.spec.model) seatOf(s).update((x) => ({ ...x, ran: launchSig(pair) }));
        }
        if (state === "idle") {
          swapped.delete(s.callsign);
          flush(s);
          if (seatOf(s).get()?.broken) revive();
        }
        arm(s);
        s.sync();
      },
      removed(callsign) {
        disarm(callsign);
        caches.delete(callsign);
        carrying.delete(callsign);
        late.delete(callsign);
        swapped.delete(callsign);
      },
      changed(c) {
        if (c.kind === "keys") reread();
      },
      // связь с флотом восстановилась: кадр «ключи изменились» мог пройти мимо — значения ключей и аккаунты читаются заново
      linked: reread,
    },
    requests: {
      async "account.list"(i: { fresh?: boolean }) {
        // список аккаунтов — у службы ключей: только что добавленный виден сразу, без ожидания кадра «изменилось»
        await load().catch((e) => host.log.warn("accounts", { why: `аккаунты Claude не прочитаны: ${say(e)}` }));
        // закрытое окно само до своего сброса не откроется — его не спрашиваем; fresh — человек сбросил лимиты у Claude: спрашиваются все аккаунты
        const usable = (a: Account) => channelsOf(a).some((ch) => open(a, ch, now()));
        const stale = Object.keys(book()).filter((n) => tokens.has(n) && (i.fresh || (usable(book()[n]!) && (seen.get(n) ?? 0) < now() - FRESH_MS)));
        // ответ не ждёт пробу дольше предела: её числа придут к следующему вопросу
        await limit(Promise.all(stale.map(probe)), PROBE_MS, "проба не успела").catch(() => {});
        // окно открылось раньше своего часа — сессии с оборванным ходом продолжают, побудка считается заново
        if (i.fresh) {
          revive();
          plan();
        }
        const t = now();
        // темп — итог правила выбора: страница его только рисует
        // строки — в порядке лестницы: так их возьмёт новая сессия обычной модели без проекта
        const all = book(), order = shelf().get()?.order;
        const accounts: AccountOut[] = ladder(all, { channel: "other", ...(order ? { order } : {}) }, warmBy(t), t).map((name) => [name, all[name]!] as const).map(([name, a]) => ({ name, kind: a.kind ?? CLAUDE, ok: a.ok, ...(a.why ? { why: a.why } : {}), limits: shown(a, t), ...(isFull(name) ? { full: true } : {}) }));
        return { accounts };
      },
    },
    start(h) {
      host = h;
      // связи на старте может не быть: первый вызов сессии прочитает аккаунты сам
      void load().then(() => (revive(), plan()), (e) => host.log.warn("accounts", { why: `аккаунты Claude не прочитаны: ${say(e)}` }));
      plan();
      rounds(true);
    },
    stop() {
      stopping = true;
      host.clock.clearTimeout(wake);
      host.clock.clearTimeout(round);
      for (const callsign of [...compacts.keys()]) disarm(callsign);
    },
  };
}
