// Запросы ядра о сессиях: открыть, изменить документ, остановить, запустить, убрать, список, проход к SDK. Место в дереве — здесь.
import { UNDELIVERED, aboveOf, atBefore, atLast, boardDo, CALL_MS, changedKind, fleetList, GIST, GIST_ASK, HIRE, inTurn, isReady, isUp, kindOf, ledgerAdd, machineOf, message, modeOn, notice, overOf, peersOf, peopleList, type Place, RAM, READ_MS, Refusal, say, TOOL_METHODS, type SdkMethod, type SessionRow, type Spec, type SpecEdit, type WordAt, type SpecPatch, type OpenSource, unkeyed, visible, within } from "@sb/protocol";
import { tildePath } from "./paths.ts";
import { type Ctx, type Module, type OpenAsk, ownKid, type SessionApi, shared, unseen } from "./contract.ts";
import type { Cut, Restored } from "./engine/engine.ts";
import { FLAGS } from "./flags.ts";
import type { Kernel } from "./kernel.ts";
import { moveWords, OpenFailed, quiet, type Session } from "./session.ts";
import type { After } from "./store.ts";
type Move = NonNullable<After["move"]>;

/** Ключи документа, которых живой процесс не берёт: они для людей, а папка — только новому. */
const ASIDE = new Set(["title", "human", "under", "at", "cwd"]);
/** Сколько правка ждёт поднимающуюся сессию: дольше предела готовности процесса и короче предела запроса. */
const RISE_MS = 90_000;
/** Дольше этого от начала вызова открытие первой точки не ждёт: ответ должен успеть раньше предела вызова. */
const ANSWER_MS = CALL_MS - 30_000;
/** Предел шага отката: как ступень остановки сессии. */
const REWIND_MS = 30_000;
/** Текст реплики человека; задача от сессии приходит в обёртке — её в поле ввода не возвращают. */
const humanText = (text?: string) => (text && !text.startsWith("<") ? text : undefined);

/** Отказ харнеса словом доходит как есть; прочая его ошибка — sdk_error с позывным и методом. */
async function harness<T>(callsign: string, method: string, asked: Promise<T>): Promise<T> {
  try {
    return await asked;
  } catch (e) {
    if (e instanceof Refusal) throw e;
    throw new Refusal("sdk_error", `${callsign}: ${method} — ${(e as Error).message}`);
  }
}
const sdk = (s: SessionApi, method: string, ...args: unknown[]): Promise<unknown> => harness(s.callsign, method, s.sdk(method, ...args));

/** Модуль ядра и то, что он даёт самому ядру: after — исполнить отложенную операцию сессии, чей ход кончился. */
export type CoreModule = Module & { after(s: Session, op: After): void };

export function coreModule(k: Kernel): CoreModule {
  const self: CoreModule = { name: "host", after: (s, op) => after(s, op) };
  const session = (callsign: string) => k.sessions.get(callsign)!;
  const ledger = (what: string, callsign: string, text: string) => void k.call(ledgerAdd, { what, machine: k.machine, callsign, text }).catch((e: unknown) => k.log.warn("ledger", { callsign, what, why: `журнал событий флота не принял запись: ${(e as Error).message}` }));
  const text = (v: unknown) => {
    if (typeof v !== "string" || !v) throw new Refusal("bad_spec", "значение — непустая строка");
  };
  /** Проект сессии — номер из списка проектов флота: у одного понятия одно имя. Список хранит флот; машина спрашивает его при каждой проверке и у себя не держит.
   *  Проекта нет — отказ называет «номер — имя»; флот не ответил — отказ словом: открытия «без проверки» нет. */
  async function project(v: unknown): Promise<void> {
    text(v);
    const { projects } = await within(k.call(peopleList, {}), READ_MS, `проект ${String(v)} не проверен: флот не ответил за ${READ_MS / 1000} с`, k.clock);
    if (!projects.some((p) => p.id === v)) throw new Refusal("no_project", `проекта ${String(v)} нет; есть: ${projects.map((p) => `${p.id} — ${p.name}`).join(", ") || "ни одного"}`);
  }

  /** Предел памяти назван там, где его нечем держать. Документ, приехавший с другой машины, не отказ: предела у сессии здесь просто нет. */
  function countsRam(): void {
    if (!k.holders.counts()) throw new Refusal("not_supported", `предел памяти сессии (ram) на ${k.machine} не поставить: счёта памяти у программ здесь нет — он есть на Windows и на Linux у службы systemd`);
  }

  /** Строка сессии: своей — из записи ядра, чужой — с картины флота. Ищут позывным, а не машиной: на машину, которой во флоте уже нет, картина
   *  отвечает отказом, а строки просто нет. */
  async function rowOf(callsign: string): Promise<SessionRow | undefined> {
    const here = k.sessions.get(callsign);
    if (here) return here.row();
    const { sessions } = await within(k.call(fleetList, { q: callsign, full: true }), READ_MS, `строка ${callsign} не прочитана: флот не ответил за ${READ_MS / 1000} с`, k.clock);
    return (sessions as SessionRow[]).find((x) => x.callsign === callsign);
  }

  /* ===== Место в дереве: правило — place.ts протокола, соседи — строки проекта ===== */
  /** Сессии проекта: свои — из записей ядра (картина могла ещё не догнать), чужие — с картины флота. Своя сессия, чья прежняя запись ещё стоит на
   *  машине, с которой её перенесли, — одна: здешняя. me — та, которую ставят: она в счёте и тогда, когда в проект только переходит. */
  async function mates(project: string | undefined, me?: Session): Promise<SessionRow[]> {
    const { sessions } = await within(k.call(fleetList, { ...(project ? { project } : {}), full: true }), READ_MS, `соседи не прочитаны: флот не ответил за ${READ_MS / 1000} с`, k.clock);
    const own = [...k.sessions.values()].map((x): SessionRow => (x === me ? { ...x.row(), spec: { ...x.rec.spec, project } } : x.row())), mine = new Set(own.map((x) => x.serial));
    return [...(sessions as SessionRow[]).filter((x) => machineOf(x.callsign) !== k.machine && !(x.serial && mine.has(x.serial))), ...own].filter((x) => x.spec?.project === project);
  }
  type Spot = Pick<Spec, "under" | "at">;
  /** Место запроса — в поля документа. me — сессия, которую ставят; у новой её нет. Верхняя и сосед — того же проекта; под саму себя и под тех, кто стоит
   *  под ней, не ставят. */
  async function spotOf({ under, before }: Place, project: string | undefined, me?: Session): Promise<Spot> {
    const rows = await mates(project, me), over = overOf(rows), self = me && rows.find((x) => x.serial === me.rec.serial);
    const find = (callsign: string): SessionRow => {
      const row = rows.find((x) => x.callsign === callsign);
      if (!row) throw new Refusal("not_found", `${callsign}: такой сессии в ${project ? `проекте ${project}` : "корне без проекта"} нет — место бывает только в своём проекте`);
      return row;
    };
    const next = before ? find(before) : undefined, top = next ? over(next) : under ? find(under) : undefined;
    if (next && next === self) throw new Refusal("bad_input", `${before}: перед самой собой не встать`);
    if (self && top && (top === self || aboveOf(rows, top).includes(self))) throw new Refusal("bad_input", `${top.callsign} ${top === self ? "сама под собой не стоит" : `стоит под ${self.callsign}`}: кольца в дереве не бывает`);
    const peers = peersOf(rows, top).filter((x) => x !== self);
    return { ...(top ? { under: top.serial } : {}), at: next ? atBefore(peers, next) : atLast(peers, k.clock.now()) };
  }
  /** Копия встаёт рядом с исходной: под той же верхней, сразу после неё. Исходной во флоте уже нет — без места. Места копии никто не просил: картина
   *  не прочитана — копия встаёт в корень, причина в журнале. */
  const nearby = (callsign: string, project?: string): Promise<Spot> => besides(callsign, project).catch((e: unknown) => (k.log.warn("place", { callsign, why: `копия встанет в корень, а не рядом с исходной: ${say(e)}` }), {}));
  async function besides(callsign: string, project?: string): Promise<Spot> {
    const src = await rowOf(callsign);
    if (!src || (project !== undefined && project !== src.spec.project)) return {};
    const rows = await mates(src.spec.project), own = rows.find((x) => x.callsign === callsign);
    if (!own) return {};
    const top = overOf(rows)(own), peers = peersOf(rows, top), next = peers[peers.indexOf(own) + 1];
    return { under: top?.serial, at: next ? atBefore(peers, next) : atLast(peers, k.clock.now()) };
  }

  /** Документ, который берёт копия живой сессии: имя и заголовок тоже остаются у источника. */
  const copied = ({ name: _name, title: _title, ...same }: Spec) => shared(same);

  /** Запросы, которые правят одну сессию (документ, откат), идут по одному: следующий начинается, когда прежний ответил. */
  const lines = new Map<string, Promise<unknown>>();
  function inLine<T>(callsign: string, work: () => Promise<T>): Promise<T> {
    const mine = (lines.get(callsign) ?? Promise.resolve()).then(work, work);
    const tail = mine.catch(() => {});
    lines.set(callsign, tail);
    void tail.then(() => lines.get(callsign) === tail && lines.delete(callsign));
    return mine;
  }

  /** Отложенная операция сессии сработала: ход кончился (или процесса больше нет). */
  const after = (s: Session, { remove, move }: After): void => {
    /** Просившей сессии ответ уже ушёл — «позже»: отказа она иначе не узнает. */
    const tell = (to: string, why: string): void => {
      if (kindOf(to) === "session") quiet(k.call(notice, { to, kind: "news", text: `${s.callsign}: ${why}` }).catch((no: unknown) => k.log.warn("news", { callsign: s.callsign, to, why: say(no) })));
    };
    if (remove) {
      const by = remove.by ?? `@${k.machine}`;
      // с просьбы прошёл ход, и корневой за него могли назначить эту сессию: спрашиваем в миг ухода. Ввод до ответа придержан, просьба стоит
      return void quiet(k.roots.keep(s, "убрать").then(() => (s.leaves ? s.remove(by) : s.changed())).catch((e: unknown) => {
        const why = `убрать после хода не вышло — ${say(e)}`;
        k.log.warn("remove_after", { callsign: s.callsign, word: (e as Refusal).word ?? "module_failed", why });
        tell(by, why);
        s.stay(true);
        s.changed();
      }));
    }
    // перевод на другой харнес, переход в папку и смена модели, ждавшая сжатия, — та же правка документа, теперь у свободной сессии
    const op = move!, ctx: Ctx = { from: op.by ?? `@${k.machine}`, trace: op.trace, log: k.log.with({ module: self.name, trace: op.trace }), signal: new AbortController().signal };
    quiet(Promise.resolve().then(() => {
      // смена ждала сжатия, а процесса больше нет: сжатие не дошло, и окно новой модели проверить нечем — документ прежний
      if (op.prior === "compact" && (s.state === "stopped" || s.state === "failed")) throw new Refusal("too_long", "процесс остановлен до конца сжатия разговора");
      return self.requests!["session.update"]!({ to: s.callsign, patch: op.patch, ...(op.prior ? { prior: op.prior } : {}) }, ctx);
    })
      .finally(() => s.changed())
      .catch((e: unknown) => {
        const why = `${moveWords(op.patch)} не состоялось — ${say(e)}`;
        // процесс не встал — причину уже сказала сама сессия, когда вернулась на прежнее
        if ((e as Refusal).word !== "open_failed") k.log.error("harness_move", { callsign: s.callsign, word: (e as Refusal).word ?? "module_failed", why: `${s.callsign}: ${why}` });
        tell(ctx.from, why);
      }));
  };

  /** Место в памяти харнеса, которым кончается копия «до записи upto»: запись после неё — входящее, память берётся до него. Его номер у флота
   *  и у харнеса один. undefined — своей памяти до этого места нет: сообщение брал другой харнес, перед ним в памяти пусто или здесь харнес
   *  не режет (посреди хода, после субагента, во время хода) — прошлое копия возьмёт из записей разговора. */
  async function keptUpto(src: Session, upto: number): Promise<string | undefined> {
    const { talk } = src.rec, next = talk && upto < (src.rec.seq ?? 0) ? (k.talk.at(talk, upto + 1) ?? (await k.recordsFrom(talk, upto + 1))[0]) : undefined;
    if (next?.kind !== "in" || !next.id) throw new Refusal("bad_input", `${src.callsign}: копия до записи ${upto} — следующая за ней запись должна быть входящим: разговор режется перед ним`);
    // с этим сообщением модель взяла вид: то, что в нём пересказано, до него в её памяти не стоит
    if (src.rec.view?.msg === next.id) return undefined;
    try {
      return (await pointOf(src, next.id)).kept;
    } catch (e) {
      if (["not_found", "bad_input", "not_supported"].includes((e as Refusal).word)) return undefined;
      throw e;
    }
  }

  const pointOf = (s: Session, id: string | undefined): Promise<Cut> =>
    within(sdk(s.facade(self), "rewindPoint", id) as Promise<Cut>, REWIND_MS, () => new Refusal("sdk_error", `${s.callsign}: rewindPoint — харнес не ответил за ${REWIND_MS / 1000} с`), k.clock);

  /** Место сообщения в памяти харнеса. Харнес его не знает, а в разговоре флота с него начат ход — его брал другой харнес: в памяти нынешнего
   *  места нет, что уйдёт — по записям разговора. */
  async function cutAt(s: Session, id: string | undefined): Promise<Cut> {
    try {
      return await pointOf(s, id);
    } catch (e) {
      const { talk } = s.rec, at = id && (e as Refusal).word === "not_found" ? await k.placeOf(talk, id) : undefined;
      if (!talk || !at) throw e;
      const rows = await k.recordsFrom(talk, Math.max(1, at - 1)), before = at > 1 ? rows.shift() : undefined, after = visible(rows).filter((r) => r.kind === "in"), first = after[0];
      // сообщение, пришедшее посреди хода, местом не бывает
      if (!first || (before && before.kind !== "end" && before.kind !== "mark")) throw e;
      return { gone: after.length, text: first.text };
    }
  }

  /** Открыть разговор с прошлым. Источник — сессия этой машины, точка не названа: копия. Её память — копия памяти харнеса источника, когда харнес
   *  тот же и до места копии она полна; иначе копия начинает свой разговор харнеса, и прошлое даёт ей запуск видом. Прошлое из точки берёт
   *  поставщик — модуль, который держит память харнеса снимками: он кладёт её на место и открывает сессию. Памяти нет — отказ словом. */
  async function openFrom(ask: OpenSource, spec: Partial<Spec>, o: Omit<OpenAsk, "source" | "spec">, ctx: Ctx): Promise<{ callsign: string }> {
    if (!ask.session && !ask.talk) throw new Refusal("bad_input", "source: назовите session — позывной сессии — или talk — номер разговора");
    const src = ask.session ? k.sessions.get(ask.session) : [...k.sessions.values()].find((x) => x.rec.talk === ask.talk);
    if (src) {
      if (ask.move) throw new Refusal("bad_input", `${src.callsign} уже на этой машине: перенос — на другую машину`);
      const { rec } = src, doc = { ...copied(rec.spec), ...spec, name: spec.name ?? rec.spec.name };
      // источник посреди хода: разговор режется по границе хода — копия берётся до входящего, которым ход начат. Память харнеса тогда
      // кончается названным сообщением, и отметка называет то же место: что источник допишет, пока копия открывается, в неё не попадает
      const since = rec.turn?.since, begun = ask.upto === undefined && since !== undefined && rec.talk ? k.talk.at(rec.talk, since) : undefined;
      const cut = ask.upto ?? (begun?.kind === "in" && begun.id ? since! - 1 : undefined);
      // вид, который источник ещё не взял, в его памяти не стоит
      const same = k.engine(doc).harness === src.harness && !unseen(rec);
      const kept = same && cut !== undefined ? await keptUpto(src, cut) : undefined;
      // целиком копируется только память, которая есть: у источника без единого хода и у пропавших файлов её нет. Место в памяти уже ищут в ней самой
      const own = same && (cut === undefined ? await src.remembers() : kept !== undefined);
      const copy = await k.open(doc, {
        by: ctx.from, title: o.title, mkdir: o.mkdir, number: o.number ?? !spec.name, ...(o.opener ? { opener: o.opener } : {}),
        ...(own ? { memory: { id: rec.sessionId, copy: true, upto: kept ?? rec.upto } } : {}),
        // место копии в разговоре источника; не названо — его последняя запись: её читают перед самым запуском, который и копирует память.
        // У разговора без счёта записей места нет: лента читает его весь
        opened: { way: own ? "own" : "history", ...(k.engine(doc).harness === src.harness ? {} : { was: src.harness }), ...(rec.seq === 0 ? {} : { from: rec.talk }), ...(cut !== undefined ? { upto: cut } : { at: () => rec.seq }) },
      });
      return { callsign: copy.callsign };
    }
    const m = k.sole("source");
    if (!m) throw new Refusal("no_memory", "памяти этого разговора на машине нет, а модуля, который взял бы её из архива, в этом Host нет");
    return m.source!({ source: ask, spec, ...o }, ctx);
  }

  /** Правка документа сессии. Порядок: проверка у хозяев ключей → запись документа одной строкой → согласие хозяев (applied) → и только после
   *  него настройки живому процессу. Отказ хозяина возвращает документ одной записью; процесс и заголовок при этом не тронуты. */
  async function update(s: Session, { patch: given, prior }: { patch: SpecEdit; /** ход прежней модели, который правка уже попросила: называет его только отложенная операция */ prior?: Move["prior"] }, ctx: Ctx) {
    const to = s.callsign;
    // null — снять поле: в документ null не идёт, ключ из него уходит
    const dropped = Object.keys(given).filter((key) => (given as Record<string, unknown>)[key] === null);
    const patch = Object.fromEntries(Object.entries(given).filter(([, v]) => v !== null)) as SpecPatch;
    const keys = [...Object.keys(patch).filter((key) => (patch as Record<string, unknown>)[key] !== undefined), ...dropped];
    await k.checkSpec(patch, s, dropped);
    if (patch.ram !== undefined) countsRam();
    if (keys.includes("ram")) s.fits(patch.ram ?? RAM);
    const cwd = patch.cwd === undefined ? s.rec.cwd : k.folder(patch.cwd);
    // провайдер другого харнеса — смена: прежний харнес снимается, разговор продолжает новый. Другая папка — тоже новый процесс, на том же разговоре:
    // правила и скилы рядом с кодом программа читает от своей рабочей папки.
    // Смена ждёт конца хода и фоновых работ, как перезапуск: до неё документ прежний — вызовы идут прежнему провайдеру. Ожидание — отложенная операция
    // в записи сессии: она переживает подмену Host и сработает, когда сессия освободится
    const turning = s.moves(patch), moving = turning || cwd !== s.rec.cwd;
    const wait = (asked = prior) => (s.later({ move: { by: ctx.from, patch: given, ...(ctx.trace ? { trace: ctx.trace } : {}), ...(asked ? { prior: asked } : {}) } }), { now: [], later: keys });
    // другой выбор вместо ждавшей смены: модель, которая встаёт на ходу, или нынешняя папка — свою половину они и снимают
    if (!turning && (patch.key !== undefined || patch.model !== undefined)) s.unmove("model");
    if (patch.cwd !== undefined && cwd === s.rec.cwd) s.unmove("cwd");
    if (moving && !s.free) return wait();
    // процесс поднимается, и что он успел взять из документа, неизвестно: правка ждёт, пока он встанет
    if (s.state === "starting" && keys.some((key) => !ASIDE.has(key))) {
      const stopped = new Promise<boolean>((r) => (ctx.signal.aborted ? r(false) : ctx.signal.addEventListener("abort", () => r(false), { once: true })));
      const up = await Promise.race([s.settled(RISE_MS), stopped]);
      if (ctx.signal.aborted) throw new Refusal("shutting_down", "Host останавливается");
      if (!up) throw new Refusal("timeout", `сессия поднимается дольше ${RISE_MS / 1000} с, правка не принята: повторите, когда она встанет`);
    }
    // пока ждали очередь, картину или подъём, сессию могли убрать
    if (k.sessions.get(to) !== s) throw new Refusal("not_found", `session.update: сессии ${to} нет на ${k.machine}`);
    const before = s.memo();
    // снятые ключи уходят из документа.
    const next = Object.fromEntries(Object.entries({ ...before.spec, ...patch }).filter(([key]) => !dropped.includes(key))) as Spec;
    // последним своим ходом прежняя модель пишет суть того, что новая дословно не получит; смена — после него. Просят её один раз: ход прерван,
    // кончился сбоем или лимитом — смена идёт без сути. Процесса нет — просить некого
    if (turning && !prior && s.state === "idle" && s.untold(next)) {
      if (await s.brief(`<fleet kind="${GIST}">\n${GIST_ASK}\n</fleet>`)) {
        ctx.log.info("update_gist", { callsign: to, keys, why: `${to}: прежняя модель пишет суть разговора, смена — после неё` });
        return wait("gist");
      }
      // просьба хода не начала, а пока её ждали, мог начаться другой
      if (!s.free) return wait("gist");
    }
    // пришедшее с этого места берёт новая модель; отпускает ввод конец правки либо, когда просят суть, — конец смены
    if (moving) s.pause("move", true);
    // живой процесс берёт правку на ходу: при смене его снимают, а у стоящей сессии документ возьмёт следующий
    const alive = !moving && s.live;
    /** Правка живого процесса не принята: назад идут ключи, которые она меняла, и только они — остальное за это время могло уйти вперёд. */
    const undo = (names: string[]) => s.edit(() => (s.rec.spec = { ...s.rec.spec, ...Object.fromEntries(names.map((key) => [key, before.spec[key as keyof Spec]])) }));
    // смена папки: документ и папка — одной записью, разговор прежний. Смена харнеса: новый документ, номер разговора харнеса и место его памяти ложатся в строку сессии одной записью — и только потом
    // прежний процесс снимается. Прежний харнес на новом документе не поднимется, новый на старом разговоре — тоже
    const launched = moving ? quiet(s.renew(ctx.from, () => (turning ? s.handOver(next, cwd, ctx.from) : s.goTo(next, cwd)))) : undefined;
    // имя, данное человеком, живёт только в документе сессии (spec.title) и в разговор харнеса не пишется: снятое имя (title: null)
    // уходит из документа, и заголовок снова даёт харнес — прежнему имени вернуться неоткуда. Строка в картину уйдёт после согласия хозяев
    if (!moving) s.edit(() => void (s.rec.spec = next), false);
    // что вступит в силу только с новым процессом
    const later = new Set<string>();
    try {
      // проект — в строке сессии у посредника (подключение проекта к аккаунтам): правка не закончена, пока он не применил снимок
      if (keys.includes("project") && isUp(s.state)) await k.snapshot();
      // хозяин ключа отвечает, какие ключи ждут нового процесса. Отказать может один — хозяин пары «провайдер · модель»: он первый, и остальные
      // отказанной правки не видели
      const pair = k.sole("proxied");
      for (const m of new Set([...(pair ? [pair] : []), ...k.mods])) for (const key of (await m.applied?.(s.facade(m), keys)) ?? []) later.add(key);
    } catch (e) {
      // хозяин ключа отказал применить правку: запись возвращает ядро — разом, одним правилом для любого хозяина; своё хозяин вернул сам.
      // Смена харнеса не состоялась — прежний поднимается на своей памяти. Посредник мог принять снимок с отказанной правкой: за откатом уходит
      // снимок с прежним документом
      if (moving) await s.renew(ctx.from, () => (Object.assign(s.rec, before), void quiet(k.snapshot())), true).catch(() => {});
      else undo(keys), void quiet(k.snapshot());
      // разговор живой сессии не входит в окно новой модели (отказ хозяина пары): сначала сжатие прежней моделью, правка — после него.
      // Документ до тех пор прежний. Идёт ход — правка ждёт его конца и приходит сюда снова, к свободной сессии; сжатие просят один раз
      if (alive && !prior && e instanceof Refusal && e.word === "too_long") {
        if (inTurn(s.state)) return wait();
        await s.act("compact", ["now"]).catch((no: unknown) => { throw new Refusal("too_long", `${e.why}; сжать разговор не вышло — ${(no as Refusal).why ?? (no as Error).message}`); });
        if (!(await s.began())) throw new Refusal("too_long", `${e.why}; сжатие разговора не началось`);
        ctx.log.info("update_squeeze", { callsign: to, keys, why: `${e.why}: сначала сжатие, правка — после него` });
        return wait("compact");
      }
      throw e;
    }
    // режим и настройки живой сессии применяет её движок: сразу или — чего харнес не умеет на ходу — с новым процессом
    // снятый уровень усилия (effort: null) живой процесс тоже получает: движок возвращает уровень модели по умолчанию, а не держит прежний
    const unset = dropped.includes("effort") && before.spec.effort !== undefined;
    const tuned = [...(Object.keys(FLAGS) as Array<keyof typeof FLAGS>), "mode" as const].filter((key) => patch[key] !== undefined || (key === "effort" && unset));
    if (tuned.length && alive) {
      const applied = await s.tune(Object.fromEntries(tuned.map((key) => [key, patch[key] ?? null]))).catch((e: unknown) => {
        // харнес отказал настройке: её ключи в документе — прежние, остальная правка принята
        undo(tuned);
        if (e instanceof Refusal) throw e;
        throw new Refusal("sdk_error", `${to}: ${tuned.join(", ")} — ${(e as Error).message}`);
      });
      if (!applied) for (const key of tuned) later.add(key);
    }
    if (alive) {
      if (keys.includes("ram") && !s.confine()) later.add("ram");
      // снятый стиль живой процесс держит до конца: стиль по умолчанию встанет с новым процессом
      if (dropped.includes("style") && before.spec.style) later.add("style");
      // перезапуска правка не ставит: ключи ждут нового процесса в записи сессии — подмену Host запись переживает
      // провайдер и модель ждут парой: назвали одно — ответ хозяина о паре целиком
      if (later.size || s.rec.waits) s.await(keys.includes("model") || keys.includes("key") ? [...keys, "model", "key"] : keys, [...later]);
    } else later.clear();
    // новый харнес не встал — сессия уже продолжает на прежнем: просивший получает причину
    await launched;
    s.sync();
    // dropped — снятые ключи: по строке журнала история флота знает, стоит ли ключ (отметку «с человеком» читает мера мастерской)
    ctx.log.info("update", { callsign: to, keys, ...(dropped.length ? { dropped } : {}) });
    return { now: keys.filter((key) => !later.has(key)), later: [...later] };
  }

  /** Откат разговора в той же сессии: показать → прервать ход → файлы → перезапуск на обрезанном разговоре → сказать. Без upto — очистка: харнес начинает разговор заново. */
  /** waited — сообщения, которые ждали во вводе, когда откат попросили. */
  async function rewind({ to, upto, files, dry }: { to: string; upto?: string; files?: boolean; dry?: boolean }, ctx: Ctx, waited: string[] = []) {
      const s = session(to);
      const api = s.facade(self);
      if (!isReady(api.state)) throw new Refusal("stopped", "сессия не работает: запустите её и повторите");
      const step = <T>(name: string, asked: Promise<unknown>) =>
        within(harness(to, name, asked) as Promise<T>, REWIND_MS, () => new Refusal("sdk_error", `${to}: ${name} — харнес не ответил за ${REWIND_MS / 1000} с`), k.clock);
      // место отката и возврат файлов готовит движок: форму памяти харнеса знает он
      const cut = await cutAt(s, upto);
      const text = humanText(cut.text);
      const { gone, kept } = cut;
      const at = upto ? await k.placeOf(s.rec.talk, upto) : undefined;
      // с этим сообщением модель взяла вид, а места его в разговоре машина уже не знает: что было до него, не вернуть, и очистка вместо отката стёрла бы всё
      if (upto && !kept && s.rec.view && !at) throw new Refusal("no_history", "записи этого сообщения нет ни на машине, ни в истории — вернуть разговор до него нельзя");
      // харнес, который файлов не возвращает вовсе, отвечает тем же, что и сообщение без снимка: причина — о файлах, разговор откатывается
      const back = (dryRun: boolean) => step<Restored>("restoreFiles", s.act("restoreFiles", [upto, dryRun]).catch((e: unknown) => {
        if (e instanceof Refusal && e.word === "not_supported") return { no: e.why };
        throw e;
      }));
      // из-за файлов не отказывают ни показ, ни откат: разговор откатить можно и без них — причина уходит в ответ и в отметку отката
      const probe = upto && files ? await back(true) : undefined;
      const changed = probe && !("no" in probe) ? probe : undefined, nofiles = probe && "no" in probe ? probe.no : undefined;
      const out = { gone, ...(text ? { text } : {}), ...(nofiles !== undefined ? { nofiles } : {}), ...(changed ? { files: changed.files.map((f) => tildePath(f)), plus: changed.plus, minus: changed.minus } : {}) };
      if (dry) return out;
      const cutTalk = async () => {
        // перед первым сообщением разговора ничего нет: откат к нему — та же очистка
        if (!upto || (!kept && (at ?? 1) === 1)) {
          // разговор начинается заново действием движка — событие сброса придёт от харнеса
          await step("clear", s.act("clear", []));
          return out;
        }
        await s.rewind(kept, upto, at ?? 1, ctx.from);
        const words = `Откат к ${text ? `«${text.slice(0, 60)}»` : "полученной задаче"}${changed ? ` · файлы возвращены: ${changed.files.length}` : nofiles !== undefined ? ` · файлы не возвращены: ${nofiles}` : ""}`;
        // след отката — отметка в разговоре: записи после неё история и лента больше не показывают
        s.rewound(at, ctx.from, words);
        // ждавшие сообщения — к разговору, которого больше нет; откат не состоялся — они остаются. Пришедшие после просьбы — уже к новому
        s.lose(waited, "разговор откатили раньше, чем ход его взял");
        k.log.info("rewind", { callsign: to, gone, files: !!changed });
        return out;
      };
      if (!(await s.halt({ why: "rewind", by: ctx.from }))) throw new Refusal("busy", `ход не прервался за ${REWIND_MS / 1000} с — откат не начат`);
      if (changed) {
        // снимок был, а возврат сорвался — сбой: разговор ещё не тронут
        const r = await back(false);
        if ("no" in r) throw new Refusal("no_checkpoint", `файлы к этому сообщению не вернуть — ${r.no}`);
      }
      return cutTalk();
  }

  self.requests = {
    async "session.open"({ spec, prompt, word, mkdir, number, source, place, stopped }: { spec: Partial<Spec>; prompt?: string; word?: WordAt; mkdir?: boolean; number?: boolean; source?: OpenSource; place?: Place; stopped?: boolean }, ctx) {
      // сессия, открытая сессией, — её дочь. Чего дочери не назвали, ставят хозяева ключей по документу открывшей:
      // проект — ядро, теги — память; выдумывать проект модели не приходится
      if (spec.ram !== undefined) countsRam();
      const bySession = kindOf(ctx.from) === "session", t0 = k.clock.now();
      let row: Promise<SessionRow | undefined> | undefined;
      const mother = () => (row ??= rowOf(ctx.from)), ask = bySession ? { opener: mother } : {};
      if (stopped && (prompt !== undefined || source)) throw new Refusal("bad_input", "stopped — сессия без процесса: задачу (prompt) ей не взять, а прошлого (source) у неё нет");
      // место: названное; у дочери, и у копии тоже, — под открывшей, последней; форк человека — рядом с исходной; у переезжающей — прежнее
      const forked = !bySession && source && !source.move ? source.session : undefined;
      /** Проект, в котором ищут место: названный; у копии и переноса — исходной сессии, у новой — открывшей. */
      const field = async (): Promise<string | undefined> => {
        if (spec.project !== undefined) return spec.project;
        if (!source) return bySession ? (await mother())?.spec.project : undefined;
        const own = [...k.sessions.values()].find((x) => x.callsign === source.session || (!!source.talk && x.rec.talk === source.talk)), from = own?.row() ?? (source.session ? await rowOf(source.session) : undefined);
        if (!from) throw new Refusal("bad_input", "исходной сессии во флоте нет, и проекта, в котором искать место, она не называет: назовите его — spec.project");
        return from.spec.project;
      };
      // новая в корне — последняя по часу открытия: картина ей не нужна
      const spot: Spot = place ? (place.under === null ? {} : await spotOf(place, await field())) : forked ? await nearby(forked, spec.project) : bySession && !source?.move ? { under: (await mother())?.serial } : {};
      const child: Partial<Spec> = { ...spec, ...spot };
      // первая строка задачи — заголовок сессии: он встаёт раньше, чем задача дойдёт сообщением и ключ из неё уйдёт в сейф
      const title = bySession ? prompt : prompt && unkeyed(prompt, () => "[ключ]");
      // прошлое разговора — одна операция: откуда его взять, говорит source; без него сессия начинает с чистого листа
      // сессия создана, а что-то после этого не вышло (запуск, доставка задачи): ответ несёт позывной и причину —
      // сессия есть и поднимается сама, повтор открытия дал бы name_taken
      let failed: string | undefined;
      let opened: { callsign: string; saved?: Promise<unknown> };
      try {
        opened = source
          ? await openFrom(source, child, { mkdir, number, title, ...(place ? { placed: true } : {}), ...ask }, ctx)
          : { callsign: (await k.open(child as Spec, { by: ctx.from, title, mkdir, number, ...(stopped ? { stopped } : {}), ...ask })).callsign };
      } catch (e) {
        if (!(e instanceof OpenFailed)) throw e;
        opened = { callsign: e.session.callsign };
        failed = `процесс не поднялся: ${say(e)}`;
      }
      const s = session(opened.callsign);
      ledger("session.opened", s.callsign, `${s.callsign} открыта · ${s.rec.spec.cwd}`);
      // задача своей — поручение: тикет сразу у неё, она вернёт его с ответом. От человека, в корень проекта, под другую сессию, вне проекта и в чужой
      // проект задача идёт тем же путём, что любое сообщение
      const give = async (text: string): Promise<string | undefined> => {
        const { project } = s.rec.spec, by = bySession ? await mother() : undefined;
        if (project && by && ownKid(s.rec, by)) {
          await k.known(s);
          return (await k.call(boardDo, { do: "post", project, to: s.callsign, asker: ctx.from, title: s.title ?? s.callsign, ready: "ответ на задачу", machine: text, ...(word ? { word } : {}) }, { trace: ctx.trace })).id;
        }
        // ключ из задачи ляжет в сейф от имени самой сессии: флот должен её уже знать
        if (title !== prompt) await k.known(s);
        await k.call(message, { to: s.callsign, text }, { from: ctx.from, trace: ctx.trace });
        return undefined;
      };
      const ticket = prompt ? await give(prompt).catch((e: unknown) => /* важнее сорванного запуска: его ядро повторит само, а слова повторит только человек */ void (failed = UNDELIVERED + say(e))) : undefined;
      // после задачи: пока точка пишется, сессия может уйти, а позывной — занять другая. Перенос уже удался: большая память допишется и после ответа
      if (opened.saved) await within(opened.saved, t0 + ANSWER_MS - k.clock.now(), "", k.clock).catch(() => {});
      return { callsign: s.callsign, ...(ticket ? { ticket } : {}), ...(failed ? { failed } : {}) };
    },

    "session.update"({ to, patch, place, ...input }: { to: string; patch: SpecEdit; place?: Place }, ctx) {
      const s = session(to);
      return inLine(to, async () => {
        // смена модели ждёт конца хода, сути прежней модели или сжатия, а с ней и проект: место в нём заняла бы сессия, которой там ещё нет
        const turned = (["key", "model"] as const).some((x) => patch[x] !== undefined && patch[x] !== s.rec.spec[x]);
        if (patch.project !== undefined && (patch.project ?? undefined) !== s.rec.spec.project) await k.roots.keep(s, "увести в другой проект");
        if (place && patch.project !== undefined && turned) throw new Refusal("bad_input", "смена ждёт конца хода: место назови отдельным вызовом после неё");
        // место проверено до правки и ложится с ней одной записью; рядом со сменой модели — своей, следом: ждать её месту незачем. Сменили проект без места — under остаётся: ветка переезжает по одной, и в новом проекте
        // она складывается снова, когда доедет верхняя; до того нижние видны в корне (правило overOf)
        const spot = place && (await spotOf(place, patch.project === undefined ? s.rec.spec.project : patch.project ?? undefined, s));
        const seat = (spot ? { under: spot.under ?? null, at: spot.at } : {}) as SpecEdit;
        // конца хода ждёт одна папка: остальное из той же правки — сразу. Харнес назван тем же запросом — смена одна. Папки нет — отказ до первой правки
        const { cwd, ...rest } = patch, solo = cwd !== undefined && k.folder(cwd) !== s.rec.cwd && !s.moves(patch);
        const steps: SpecEdit[] = [{ ...(solo ? rest : patch), ...(turned ? {} : seat) }, ...(turned ? [seat] : []), ...(solo ? [{ cwd }] : [])];
        const done = { now: [] as string[], later: [] as string[] };
        for (const edit of steps) {
          if (!Object.keys(edit).length) continue;
          const got = await update(s, { patch: edit, ...input }, ctx);
          done.now.push(...got.now);
          done.later.push(...got.later);
        }
        return spot ? { ...done, now: [...done.now.filter((x) => x !== "under" && x !== "at"), "place"] } : done;
        // ввод, придержанный сработавшей сменой, отпускает любой исход правки, и отказ до первой из них тоже
      }).finally(() => s.pause("move", false));
    },

    "machine.sleep"({ force }: { force?: boolean }, ctx) {
      if (ctx.from !== HIRE) throw new Refusal("forbidden", "компьютер усыпляет только служба заказа");
      return k.doze(!!force);
    },

    async "session.stop"({ to }: { to: string }, ctx) {
      await k.roots.keep(session(to), "остановить");
      await session(to).stop({ why: "stop", by: ctx.from });
      return {};
    },

    async "session.start"({ to }: { to: string }, ctx) {
      await session(to).start(ctx.from);
      return {};
    },

    async "session.remove"({ to, after_turn: afterTurn }: { to: string; after_turn?: boolean }, ctx) {
      const s = session(to);
      await k.roots.keep(s, "убрать");
      // starting: после подмены Host ход идёт у держателя, вызов инструмента приходит до готовности
      if (afterTurn && inTurn(s.state)) {
        s.later({ remove: { by: ctx.from } });
        return { after_turn: true };
      }
      await s.remove(ctx.from);
      return {};
    },

    /** Откат разговора в той же сессии: показать → прервать ход → файлы → перезапуск на обрезанном разговоре → сказать. Без upto — очистка: харнес начинает разговор заново. */
    "session.rewind"(input: { to: string; upto?: string; files?: boolean; dry?: boolean }, ctx) {
      // показ ничего не правит; сам откат идёт в ряду правок сессии
      return input.dry ? rewind(input, ctx) : inLine(input.to, async () => {
        // прерывание хода и возврат файлов идут живым процессом вне очереди сессии: на это время новый ввод процессу не отдаётся —
        // пришедшее сообщение начало бы ход поверх возврата. Сам откат — одно событие очереди с готовыми данными
        const s = session(input.to), waited = s.messages();
        s.pause("rewind", true);
        try {
          return await rewind(input, ctx, waited);
        } finally {
          s.pause("rewind", false);
        }
      });
    },
    async "session.call"({ to, method, args }: { to: string; method: SdkMethod; args?: unknown }, ctx) {
      const s = session(to);
      if (!isReady(s.state)) throw new Refusal("stopped", `session.call ${to}: ${method} — сессия ${s.state}`);
      // сессия зовёт у другой сессии только действия из закрытого списка
      if (kindOf(ctx.from) === "session" && !(TOOL_METHODS as readonly string[]).includes(method)) throw new Refusal("forbidden", `session.call ${to}: ${method} — сессии доступны ${TOOL_METHODS.join(", ")}`);
      // перезапуск — просьба ядру, а не харнесу: она ждёт тишины, ответ — «принято»
      if (method === "restart") return void quiet(s.restart(ctx.from)), {};
      return harness(to, method, s.act(method, args === undefined ? [] : Array.isArray(args) ? args : [args], ctx.from));
    },
  };

  self.spec = {
    name: text,
    cwd: (v) => void k.folder(v as string),
    effort: () => {},
    mode: () => {},
    fast: () => {},
    style: text,
    thinking: () => {},
    title: text,
    ram() {},
    under: () => {},
    at: () => {},
    project,
  };

  /** Режим — из тех, что держит харнес сессии: молча он стал бы другим режимом. Смена провайдера меняет и харнес. */
  self.doc = (spec, keys) => {
    const can = keys.includes("mode") || keys.includes("key") ? modeOn(spec.key, spec.mode ?? "all") : true;
    if (can !== true) throw new Refusal("not_supported", can);
  };

  /** Проект не назван — дочь встаёт в проект сессии, которая её открыла. */
  self.fill = { project: (_doc, opener) => opener?.project };

  /** «Изменилось» от служб — всем модулям: каждый перечитывает своё. */
  self.frames = {
    changed(f) {
      const c = changedKind(f.what);
      if (!c) return void k.log.warn("frame", { type: f.type, from: f.from, word: "bad_input", why: `кадр changed: what «${String(f.what)}» вне объявленных видов` });
      k.changed(typeof f.at === "number" ? { ...c, at: f.at } : c);
    },
  };

  self.compose = (s) => k.corePart(s);

  self.on = {
    // режим сменили в самой сессии — документ следует за ней
    live(s, l) {
      if (l.t !== "mode") return;
      const own = k.sessions.get(s.callsign);
      if (!own || (own.rec.spec.mode ?? "all") === l.mode) return;
      // и картина: строка уходит сразу, состояния сессия при этом не меняет
      own.edit(() => (own.rec.spec = { ...own.rec.spec, mode: l.mode as Spec["mode"] }));
    },
  };
  return self;
}
