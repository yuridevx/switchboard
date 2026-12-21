// Модель сессии: пара «провайдер · модель» документа сессии и всё, что Host знает о ней сам, — имя модели для процесса и окружение запуска,
// смена модели у живого процесса, кэш разговора и его сжатие, короткие разовые запуски программы модели и строка сессии.
// Ключей и аккаунтов флота здесь нет: значения ключей, лестницу аккаунтов и место сессии на аккаунте держит посредник машины
// (договор — protocol/src/contracts/proxy.ts). Модуль называет посреднику пару сессии строкой снимка, помнит место, которое тот назвал
// (чтобы вернуть его посреднику, который о сессии не знает), и по его кадрам пишет прерванному ходу «Продолжай».
// Привязка едет с разговором: разговор открыт с прошлым (копия, перенос, подъём из точки) — аккаунт и срок кэша называет его последний ответ
// в истории флота; место уходит посреднику в первом же снимке. История не ответила — обычный выбор посредника.
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { channelOf, CLAUDE, effortCarry, effortPick, effortsOf, findModels, isAccount, isProvider, KINDS, keysList, keysModels, MACHINE_RULES, proxyRun, READ_MS, Refusal, sessionHistory, ticketNew, type Channel, type Model, type Offer, type Protocol, type ProxyPair, type ProxySeat, type SessionState, type TalkRecord, within } from "@sb/protocol";
import type { HostApi, Module, QueryPart, SessionApi } from "../../core/contract.ts";
import { big, cacheOf, hours, launchEnv, launchSig, wireModel, type Cache, type Pair } from "./pair.ts";

export const MODEL_MODULE = "host-model";
/** Место сессии на аккаунте, как его назвал посредник: at — час, когда аккаунт места сменился. */
type Place = { account: string; at: number };
/** Запись сессии — всё о паре «провайдер · модель» в одном месте. seat — место у посредника: Host помнит его только чтобы вернуть в снимке;
 *  wait — годных аккаунтов нет: час ближайшего сброса, мс (0 — час неизвестен); broken — её вызов оборван либо отказан без годного аккаунта:
 *  ход, возможно, прерван — удачный вызов пометку снимает, простой с пометкой получает «Продолжай».
 *  pair — что известно о паре документа: пишется при смене и при запуске; ran — подпись окружения, с которым поднят процесс;
 *  cache — кэш разговора у модели, которая ответила; answers — ответила не та модель. */
type Seat = { seat?: Place; wait?: number; broken?: true; pair?: Pair; ran?: string; cache?: Cache; answers?: string };

export type ModelApi = {
  /** Модели всех провайдеров флота: для «/model слова» из сообщения. Имя модели — имя для документа сессии. */
  offers(): Promise<Offer[]>;
  /** Граница работ сессии: большой разговор сжимается — «/compact» встаёт во ввод за идущим ходом, следующий ввод придёт после него.
   *  Порог тот же, что у сжатия при простое. Ответ — ушла ли команда. */
  squeeze(s: SessionApi): Promise<boolean>;
  /** Правка смены модели на key/model для документа spec: уровень усилия — по правилу договора (effortCarry): тот же, если он у новой модели есть,
   *  иначе снят (effort: null). Уровня у сессии нет — только key и model. Машина, меняя модель сама («/model», модель роли), зовёт это, а не шлёт голую пару. */
  move(spec: { effort?: string }, key: string, model: string): Promise<{ key: string; model: string; effort?: string | null }>;
};

const CONTINUE = "Продолжай";
/** Сколько последних записей разговора читается, чтобы узнать аккаунт и кэш его последнего ответа. */
const CARRY = 20;
/** Настройки ключа провайдера из списка ключей флота: значения ключа в нём нет. */
type KeyConfig = { protocol: string; env?: Record<string, string>; settings?: Record<string, unknown>; cache?: number };
/** Предел шага смены: сколько ждём, пока живой процесс примет новую модель, — как у остальных шагов сессии. */
const SWAP_MS = 30_000;
const NAME = /^[A-Za-z0-9_-]+$/;
const CHECK_PROMPT = "Ответь одним словом: ok";
/** Канал Fable у Claude: проба идёт его моделью — её ответ называет и неделю, и окно Fable. */
const FABLE: Channel = "fable";
/** Статус итога у вызова, снятого до ответа: отказом провайдера он не был. */
const CUT = 499;

const clock = (t: number) => new Date(t).toTimeString().slice(0, 5);
const say = (e: unknown) => (e as Refusal).why ?? (e as Error).message;

/** Ответ разового запуска: модель и время или причина словами самого claude. */
function checked(code: number | null, out: string): { ok: boolean; word: string } {
  const line = out.trim().split("\n").at(-1) ?? "";
  try {
    const r = JSON.parse(line) as { is_error?: boolean; result?: string; duration_ms?: number; modelUsage?: Record<string, unknown> };
    if (code !== 0 || r.is_error) return { ok: false, word: r.result ?? `claude вышел с кодом ${code}` };
    return { ok: true, word: `ключ принят, отвечает ${Object.keys(r.modelUsage ?? {})[0] ?? "модель"}, ${r.duration_ms} мс` };
  } catch {
    return { ok: false, word: out.trim().slice(-300) || `claude вышел с кодом ${code}` };
  }
}

export function make(): Module {
  let host: HostApi;
  let stopping = false;
  /** кэш разговора после последнего ответа: в память на каждый ответ, в запись сессии — когда она освободилась */
  const caches = new Map<string, Cache>();
  /** таймер сжатия при простое и его час; late — о пропущенном сроке журнал уже сказал */
  const compacts = new Map<string, { timer: unknown; at: number }>();
  const late = new Set<string>();
  /** в идущем ходе модель сменили: ответ прежней модели до конца хода — не тревога */
  const swapped = new Set<string>();
  /** разговор только что сжат, нового сообщения ещё не было: размер его контекста до ответа модели неизвестен — окно новой модели не помеха */
  const squeezed = new Set<string>();
  /** пара, только что сверенная с каталогом: проверка документа и запись о паре читают каталог один раз */
  const fresh = new Map<string, Pair>();
  /** идущие пробы аккаунтов: на аккаунт — одна */
  const probing = new Set<string>();

  const now = () => host.clock.now();
  /** Предел по часам ядра: не успела — отказ timeout словами why. */
  const limit = <T>(p: Promise<T>, ms: number, why: string) => within(p, ms, why, host.clock);
  const seatOf = (s: SessionApi) => s.store<Seat>();
  const onAccount = (s: SessionApi) => isAccount(s.spec.key);
  const bySerial = (serial: string | undefined) => (serial ? host.sessions().find((x) => x.serial === serial) : undefined);
  const cacheOfSession = (s: SessionApi): Cache | undefined => caches.get(s.callsign) ?? seatOf(s).get()?.cache;

  /** Каталог моделей провайдера: спрашивается у службы каждый раз, своей копии нет. */
  const catalog = async (key: string): Promise<Model[]> => (await limit(host.call(keysModels, { name: key }), READ_MS, `каталог ${key}: службы не ответили за ${READ_MS / 1000} с`)).models;

  /** Настройки ключа провайдера — строка списка ключей флота: протокол, окружение и настройки сессии, срок кэша. Значение ключа Host не читает. */
  async function keyConfig(name: string): Promise<KeyConfig> {
    const { keys } = await limit(host.call(keysList, {}), READ_MS, `список ключей флота: службы не ответили за ${READ_MS / 1000} с`);
    const k = keys.find((x) => x.name === name);
    if (!k) throw new Refusal("no_key", `${name}: такого ключа флота нет`);
    return { protocol: k.protocol, ...(k.env ? { env: k.env } : {}), ...(k.settings ? { settings: k.settings } : {}), ...(k.cache ? { cache: k.cache } : {}) };
  }

  /** Событие машины — правилу входа проекта, по имени: тикет заведут службы. Проекта у сессии нет или правила у проекта нет — строка журнала:
   *  само событие уже записано в журнал словом. */
  function event(rule: string, key: string, text: string, project: string | undefined): void {
    if (!project) return void host.log.warn("rule_event", { word: "no_project", why: `событие «${rule}» (${key}) правилу не отправлено: у сессии нет проекта` });
    void host.call(ticketNew, { project, on: rule, key, text }).catch((e: unknown) => host.log.warn("rule_event", { word: (e as Refusal).word ?? "offline", why: `событие «${rule}» (${key}) проект ${project} не принял: ${say(e)}` }));
  }

  /** Пара по каталогу и настройкам ключа провайдера: одно чтение каталога. Модели в каталоге нет — отказ словом с похожими именами.
   *  effort назван — он сверяется с уровнями модели по правилу договора: чужой уровень — отказ bad_effort со списком; свой уровень машина не подбирает. */
  async function learn(key: string, model: string, effort?: string): Promise<Pair> {
    const [models, opts] = await Promise.all([catalog(key), isAccount(key) ? undefined : keyConfig(key)]);
    const m = models.find((x) => x.id === model);
    if (!m) {
      const near = findModels(model.split(/[-./]/).filter((w) => w.length > 2 && w !== CLAUDE)[0] ?? model, models.map((x) => ({ key, model: x.id }))).slice(0, 6).map((o) => o.model);
      throw new Refusal("no_model", `у провайдера ${key} нет модели ${model}${near.length ? `; похожие: ${near.join(", ")}` : ""}`);
    }
    if (effort !== undefined && !(effortPick(models, model, effort) as { effort?: string } | undefined)?.effort) {
      const levels = effortsOf(models, model);
      throw new Refusal("bad_effort", m.line ? `у ${model} усилие параметром не задаётся: уровень — модель линии ${m.line.name} (${levels.map((l) => l.model).join(", ")})`
        : levels.length ? `у ${model} уровни: ${levels.map((l) => l.level).join(", ")} — ${effort} нет` : `у ${model} усилие параметром не задаётся`);
    }
    return {
      key, model, protocol: m.protocol ?? (isAccount(key) ? key : ((opts?.protocol as Protocol | undefined) ?? "anthropic")), ...(m.window ? { window: m.window } : {}),
      ...(opts?.env ? { env: opts.env } : {}), ...(opts?.settings && Object.keys(opts.settings).length ? { settings: opts.settings } : {}), ...(opts?.cache ? { cache: opts.cache } : {}),
    };
  }

  /** Пара документа сессии: из записи, пока она о той же паре; иначе — из каталога и настроек ключа, и в запись. */
  async function pairOf(s: SessionApi): Promise<Pair> {
    const { key, model } = s.spec;
    if (!key) throw new Refusal("key_required", `у ${s.callsign} не назван провайдер — session.update { key, model }`);
    if (!model) throw new Refusal("model_required", `у ${s.callsign} не названа модель — session.update { key, model }`);
    const known = seatOf(s).get()?.pair;
    if (known && known.key === key && known.model === model) return known;
    // пара только что сверена с каталогом при открытии: второй раз каталог не читается
    const id = `${key}/${model}`;
    const pair = fresh.get(id) ?? (await learn(key, model));
    fresh.delete(id);
    seatOf(s).update((x) => ({ ...x, pair }));
    return pair;
  }

  /** Пара глазами посредника: готовые факты — имя модели для провайдера, протокол, окно. */
  const wirePair = (p: Pick<Pair, "key" | "model" | "protocol" | "window">): ProxyPair => ({ key: p.key, model: wireModel(p.model), protocol: p.protocol, ...(p.window ? { window: p.window } : {}) });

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
      void compact(s, "next", "idle_compact", `сжатие при простое: разговор ${Math.round(c.size / 1000)} К, кэш тёплый`, c.size).then(() => s.sync());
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
   *  тем же правилом, каким его считала прежняя сессия. Модель документа другая — её кэш холодный: обычный выбор посредника. Читается до запуска процесса:
   *  место уходит посреднику в первом же снимке с этой сессией. */
  async function carry(s: SessionApi, pair: Pair, talk: string, upto?: number): Promise<void> {
    if (!isAccount(pair.key) || seatOf(s).get()?.seat) return;
    try {
      const { records } = await limit(host.call(sessionHistory, { talk, limit: CARRY, ...(upto !== undefined ? { before: upto + 1 } : {}) }), READ_MS, `история не ответила за ${READ_MS / 1000} с`);
      const outs = records.filter((r): r is Extract<TalkRecord, { kind: "out" }> => r.kind === "out" && !r.under && !!r.usage && !!r.model);
      const last = outs.at(-1);
      if (!last?.account || last.model !== pair.model) return;
      const cache = outs.reduce<Cache | undefined>((was, r) => cacheOf(r.usage!, r.model!, pair, was, r.at), undefined)!;
      if ((hours(cache).until ?? 0) <= now()) return;
      caches.set(s.callsign, cache);
      seatOf(s).update((x) => ({ ...x, seat: { account: last.account!, at: last.at }, cache }));
      host.log.info("account.carried", { callsign: s.callsign, account: last.account, talk, why: `${s.callsign}: аккаунт ${last.account} — с разговором, кэш тёплый до ${clock(hours(cache).until!)}` });
    } catch (e) {
      host.log.warn("model", { callsign: s.callsign, why: `${s.callsign}: аккаунт разговора ${talk} не узнан — ${say(e)}; выбор — у посредника` });
    }
  }

  /** Размер запроса и прочитанное из кэша — в запись кэша. Запись ответа без счёта её не трогает. */
  function used(s: SessionApi, model: string, pair: Pair, usage: Parameters<typeof cacheOf>[0] | undefined): void {
    if (!usage) return;
    const c = cacheOf(usage, model, pair, cacheOfSession(s), now());
    if (c.size > 0) caches.set(s.callsign, c);
  }

  /** Сжатие — действием сессии: как дать его харнесу, знает движок. Харнес сжатия не умеет — причина в журнал, во ввод ничего не идёт. */
  function compact(s: SessionApi, when: "next" | "later", msg: string, why: string, size: number): Promise<boolean> {
    return s.act("compact", when).then(
      () => (host.log.info(msg, { callsign: s.callsign, size, why }), true),
      (e: unknown) => (host.log.info(msg, { callsign: s.callsign, size, word: (e as Refusal).word, why: `${why} — не сжат: ${(e as Error).message}` }), false),
    );
  }

  /** Команда живому процессу с пределом шага по часам машины. Предел — здесь и только здесь: движку идёт сигнал отказа, по нему поздний ответ процесса сменой не считается. */
  function swap(s: SessionApi, pair: Pick<Pair, "model" | "window">): Promise<void> {
    return new Promise((done, fail) => {
      const gone = new AbortController();
      const timer = host.clock.setTimeout(() => (gone.abort(), fail(Object.assign(new Error(`провайдер не ответил за ${SWAP_MS / 1000} с`), { late: true }))), SWAP_MS);
      // имя — как в каталоге, окно — рядом: каким именем назвать модель процессу, знает движок харнеса
      s.sdk("setModel", pair.model, gone.signal, pair.window).then(() => done(), fail).finally(() => host.clock.clearTimeout(timer));
    });
  }

  /** «Продолжай»: ход прерван (вызов оборван при переводе либо годных аккаунтов не было), сессия свободна и место у неё есть — ровно один раз.
   *  Удачный вызов пометку снимает раньше: программа модели повторила вызов сама, ход жив. Простаивающая сессия пометки не несёт. */
  function nudge(s: SessionApi): void {
    const st = seatOf(s).get();
    if (!st?.broken || st.wait !== undefined || s.state !== "idle" || stopping) return;
    seatOf(s).update((x) => ({ ...x, broken: undefined }));
    host.log.info("turn_continue", { callsign: s.callsign, why: `${s.callsign}: ход был прерван — «${CONTINUE}»` });
    s.input(CONTINUE);
  }

  /** Место сессии от посредника — кадром proxy.seat либо строкой ответа на снимок (форма одна). Аккаунт назван — посажена или переведена,
   *  ожидание кончилось; broken — её вызов оборван; ни аккаунта, ни broken в кадре с причиной — годных аккаунтов нет до часа wait. */
  function placed(p: ProxySeat): void {
    const s = bySerial(p.serial);
    if (!s) return;
    const was = seatOf(s).get() ?? {};
    let next: Seat = was;
    if (p.account) {
      next = { ...was, seat: was.seat?.account === p.account ? was.seat : { account: p.account, at: now() }, wait: undefined, ...(p.broken ? { broken: true as const } : {}) };
    } else if (p.broken) next = { ...was, broken: true };
    else if (p.wait !== undefined || p.why) next = { ...was, wait: p.wait ?? 0, broken: true };
    if (next !== was && JSON.stringify(next) !== JSON.stringify(was)) seatOf(s).set(next);
    // годных аккаунтов нет — беда сессии: строка уровня warn уходит в её ленту, человек видит причину и час сброса сразу
    if (!p.account && !p.broken && p.why) host.log.warn("account.wait", { callsign: s.callsign, ...(p.wait ? { wait: p.wait } : {}), why: p.why });
    nudge(s);
    s.sync();
  }

  /** Разовый запуск программы модели через дверь посредника: своего входа у запуска нет — вместо токена секрет запуска, настоящий ключ ставит посредник. */
  async function once(what: string, args: string[], secret: string, env: Record<string, string> = {}): Promise<{ code: number | null; out: string }> {
    const dir = mkdtempSync(join(host.dataDir, `${what}-`));
    try {
      return await host.cli(args, { env: { ...env, ANTHROPIC_BASE_URL: host.door(), CLAUDE_CODE_OAUTH_TOKEN: secret, CLAUDE_CONFIG_DIR: dir, CLAUDE_CODE_MAX_RETRIES: "0" } });
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  }

  /** Проба окон аккаунта по просьбе посредника: разовый claude с ответом в одно слово, без инструментов и своих настроек; вызов идёт через дверь
   *  посредника названным аккаунтом — окна приходят посреднику заголовками ответа. Модель — Fable из каталога: её ответ называет и неделю, и окно Fable. */
  async function probe(p: { run: string; secret: string; account: string }): Promise<void> {
    if (probing.has(p.account) || stopping) return;
    probing.add(p.account);
    try {
      const models = await catalog(CLAUDE);
      const model = (models.find((m) => channelOf(m.id) === FABLE) ?? models[0])?.id;
      if (!model) return;
      await once("probe", ["-p", "ok", "--output-format", "json", "--no-session-persistence", "--model", model, "--system-prompt", CHECK_PROMPT, "--tools", "", "--strict-mcp-config", "--setting-sources", ""], p.secret);
    } catch (e) {
      host.log.warn("model", { account: p.account, why: `проба окон ${p.account}: ${say(e)}` });
    } finally {
      probing.delete(p.account);
    }
  }

  /** Проверка ключа провайдера: разовый запуск claude через дверь посредника, как у сессии на этом ключе; значение ключа ставит посредник —
   *  у запуска только секрет его маршрута. Модель — первая в каталоге ключа. */
  async function keyCheck(name: string): Promise<{ ok: boolean; word: string }> {
    if (!NAME.test(name)) throw new Refusal("bad_input", "имя ключа — латиница, цифры, - и _");
    const [config, models] = await Promise.all([keyConfig(name), catalog(name)]);
    const m = models[0];
    if (!m) throw new Refusal("no_model", `каталог провайдера ${name} пуст: проверять нечем`);
    const run = await host.call(proxyRun, { pair: wirePair({ key: name, model: m.id, protocol: m.protocol ?? (config.protocol as Protocol), window: m.window }) });
    const { code, out } = await once("keycheck", ["-p", CHECK_PROMPT, "--output-format", "json", "--no-session-persistence"], run.secret, config.env);
    return checked(code, out);
  }

  const api: ModelApi = {
    async move(spec, key, model) {
      if (spec.effort === undefined) return { key, model };
      return { key, model, effort: effortCarry(await catalog(key), model, spec.effort).effort };
    },
    async squeeze(s) {
      const c = cacheOfSession(s);
      if (!c || !big(c) || stopping) return false;
      return compact(s, "later", "edge_compact", `сжатие на границе работ: разговор ${Math.round(c.size / 1000)} К`, c.size);
    },
    async offers() {
      const { keys } = await limit(host.call(keysList, {}), READ_MS, `список ключей флота: службы не ответили за ${READ_MS / 1000} с`);
      const names = [...KINDS.filter((kind) => keys.some((k) => k.protocol === kind)), ...keys.filter((k) => isProvider(k.protocol)).map((k) => k.name)];
      // каталог одного провайдера не ответил — остальные в списке остаются
      const lists = await Promise.all(names.map((n) => catalog(n).then((ms) => ms.map((m) => ({ key: n, model: m.id, ...(m.name ? { name: m.name } : {}) })), () => [])));
      return lists.flat();
    },
  };

  return {
    name: MODEL_MODULE,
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
    /** Провайдер, модель и усилие согласованы: модель есть в каталоге провайдера, усилие — среди её уровней. Нет — отказ словом, документ не меняется.
     *  Смена модели без effort: null при уровне, которого у новой нет, — тоже отказ: уровень снимает тот, кто меняет модель. */
    async doc(spec, keys) {
      const pair = keys.includes("key") || keys.includes("model");
      if (!pair && !(keys.includes("effort") && spec.effort !== undefined)) return;
      if (!spec.key) throw new Refusal("key_required", "назовите провайдера: key — claude или имя ключа флота (keys.list)");
      if (!spec.model) throw new Refusal("model_required", `назовите модель: model — точное имя из каталога провайдера ${spec.key} (keys.models)`);
      const learned = await learn(spec.key, spec.model, spec.effort);
      if (pair) fresh.set(`${spec.key}/${spec.model}`, learned);
    },
    /** Документ записан — пара доходит до посредника снимком и до живого процесса командой: посредник с этой секунды шлёт вызовы новой паре,
     *  и проба процесса идёт уже новому провайдеру. Посредник не ответил, процесс отказал или молчит — запись о паре возвращена, отказ словом:
     *  документ возвращает ядро. Перезапуск — только когда процессу нужно другое окружение. */
    async applied(s, keys) {
      if (!keys.includes("key") && !keys.includes("model")) return;
      const id = `${s.spec.key}/${s.spec.model}`;
      const pair = fresh.get(id) ?? (await learn(s.spec.key!, s.spec.model!));
      fresh.delete(id);
      const was = seatOf(s).get();
      // та же пара, что уже в документе: ни команды, ни перезапуска
      if (was?.pair && was.pair.key === pair.key && was.pair.model === pair.model) return void seatOf(s).update((x) => ({ ...x, pair }));
      const live = s.state === "idle" || s.state === "busy" || s.state === "waiting";
      // разговор живой сессии больше окна новой модели: она его не прочтёт. Отказ словом — ядро сначала сжимает разговор прежней моделью
      const size = cacheOfSession(s)?.size ?? 0;
      if (live && pair.window && size > pair.window && !squeezed.has(s.callsign)) throw new Refusal("too_long", `${s.callsign}: разговор — ${Math.round(size / 1000)} К токенов, окно модели ${pair.model} — ${Math.round(pair.window / 1000)} К`);
      const cached = caches.get(s.callsign);
      const t0 = now();
      const back = () => {
        seatOf(s).set(was);
        if (cached) caches.set(s.callsign, cached);
        swapped.delete(s.callsign);
      };
      // кэш новой модели холодный до её первого ответа; место на аккаунте остаётся, пока провайдер тот же
      seatOf(s).set({ ...(pair.key === was?.pair?.key && was.seat ? { seat: was.seat } : {}), pair, ran: was?.ran });
      caches.delete(s.callsign);
      disarm(s.callsign);
      // смена не закончена, пока посредник не применил снимок с новой парой; у сессии без процесса строки в снимке нет
      if (live || s.state === "starting") {
        try {
          await host.proxied();
        } catch (e) {
          back();
          throw new Refusal((e as Refusal).word ?? "no_proxy", `${id}: посредник не принял смену модели — ${say(e)}`);
        }
      }
      let waits = false;
      if (live) {
        if (s.state !== "idle") swapped.add(s.callsign);
        try {
          await swap(s, pair);
        } catch (e) {
          back();
          throw new Refusal("model_refused", `${id}: ${say(e).replace(/^.*setModel — /, "")}`);
        }
        // модель сменена на ходу; её окружение (окно сжатия) у процесса прежнее — ждёт нового процесса
        waits = launchSig(pair) !== was?.ran;
        host.log.info("model_switch", { callsign: s.callsign, from: was?.pair ? `${was.pair.key}/${was.pair.model}` : "", to: id, protocol: pair.protocol, how: waits ? "waits" : "hot", ms: now() - t0, why: `${s.callsign}: модель ${id}${waits ? " — окружение модели ждёт нового процесса" : ""}` });
      }
      s.sync();
      if (waits) return keys.filter((key) => key === "key" || key === "model");
    },
    // Пара — из записи сессии, пока она о паре документа: на старте связи с флотом может не быть. Секрет сессии и дверь посредника процессу ставит ядро.
    async compose(s): Promise<QueryPart> {
      const pair = await pairOf(s);
      if (s.info.past) await carry(s, pair, s.info.past.talk, s.info.past.upto);
      return {
        model: pair.model,
        ...(pair.window ? { window: pair.window } : {}),
        env: launchEnv(pair),
        ...(pair.settings ? { defaults: { settings: pair.settings } } : {}),
      };
    },
    proxied(s) {
      const st = seatOf(s).get(), pair = st?.pair;
      if (!pair || pair.key !== s.spec.key || pair.model !== s.spec.model) return undefined;
      // ожидание сброса — вместе с местом: посредник после своего перезапуска о нём не знает
      return { pair: wirePair(pair), ...(st.seat && isAccount(pair.key) ? { seat: st.seat } : {}), ...(st.wait !== undefined && isAccount(pair.key) ? { wait: st.wait } : {}) };
    },
    row(s) {
      const st = seatOf(s).get();
      const c = cacheOfSession(s);
      const armed = compacts.get(s.callsign);
      return {
        ...(onAccount(s) && st?.seat ? { account: st.seat.account } : {}), ...(onAccount(s) && st?.wait ? { wait: st.wait } : {}),
        // итог, а не правило: часы кэша считает хозяин пары, страница их только показывает
        ...(c ? { cache: { ...(hours(c).until ? { until: hours(c).until } : {}), ...(armed ? { compact: armed.at } : {}), size: c.size, read: c.read } } : {}),
        ...(st?.answers ? { answers: st.answers } : {}),
      };
    },
    frames: {
      /** Итог вызова модели: удачный — аккаунт (или ключ) в запись ответа сессии, и ход жив — пометка прерванного хода снята.
       *  Отказ провайдера — строкой журнала с позывным: она уходит в ленту сессии, человек видит, что именно отклонено. */
      "proxy.called"(f) {
        const c = f as unknown as { serial?: string; account?: string; key?: string; status: number; ms: number; why?: string };
        host.meter.time("provider", c.ms);
        if (c.status >= 500 || c.status === 429) host.meter.count("provider.failed");
        const s = bySerial(c.serial);
        if (!s) return;
        if (c.status < 400) {
          s.called({ account: c.account ?? c.key });
          if (seatOf(s).get()?.broken && seatOf(s).get()?.wait === undefined) seatOf(s).update((x) => ({ ...x, broken: undefined }));
        } else if (c.status !== CUT && c.why && !c.why.startsWith("no_account")) host.log.warn("call.refused", { callsign: s.callsign, status: c.status, ...(c.account ? { account: c.account } : {}), why: c.why });
      },
      "proxy.seat": (f) => placed(f as unknown as ProxySeat),
      "proxy.probe": (f) => void probe(f as unknown as { run: string; secret: string; account: string }),
    },
    on: {
      record(s, r) {
        if (r.under) return;
        if (r.kind === "out") said(s, r);
        // разговор сжат: кэш написан заново, размер — после сжатия
        const c = cacheOfSession(s);
        if (r.kind === "mark" && r.what === "compact" && c) caches.set(s.callsign, { ...c, at: now(), size: r.size ?? 0 });
        // размер после сжатия назван — окно сверяется с ним. Не назван (Codex и Antigravity в миг сжатия знают только занятость до него
        // и в отметку её не кладут) — размер неизвестен, окно не помеха до следующего сообщения
        if (r.kind === "mark" && r.what === "compact") r.size && c ? squeezed.delete(s.callsign) : squeezed.add(s.callsign);
        // слова приказа о сжатии — тоже входящее, но без отправителя и раньше отметки: сюда приходит следующее сообщение
        else if (r.kind === "in") squeezed.delete(s.callsign);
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
          nudge(s);
        }
        arm(s);
        s.sync();
      },
      removed(callsign) {
        disarm(callsign);
        caches.delete(callsign);
        late.delete(callsign);
        swapped.delete(callsign);
        squeezed.delete(callsign);
      },
    },
    requests: {
      "key.check": ({ name }: { name: string }) => keyCheck(name),
    },
    start(h) {
      host = h;
    },
    stop() {
      stopping = true;
      for (const callsign of [...compacts.keys()]) disarm(callsign);
    },
  };
}
