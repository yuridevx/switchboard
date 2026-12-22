// Запросы ядра о сессиях: открыть, изменить документ, остановить, запустить, убрать, список, проход к SDK. Родитель — здесь.
import { changedKind, fleetList, GIST, GIST_ASK, kindOf, ledgerAdd, machineOf, message, notice, peopleList, READ_MS, Refusal, say, TOOL_METHODS, type SdkMethod, type SessionRow, type Spec, type SpecEdit, type SpecPatch, type OpenCheck, type OpenSource, visible, within } from "@sb/protocol";
import { tildePath } from "./paths.ts";
import type { Ctx, Module, SessionApi } from "./contract.ts";
import type { Cut, Restored } from "./engine/engine.ts";
import { FLAGS } from "./flags.ts";
import type { Kernel } from "./kernel.ts";
import { OpenFailed, quiet, type Session } from "./session.ts";
import type { After } from "./store.ts";

/** Предел шага перечитывания: как ступень остановки сессии. */
const RELOAD_MS = 30_000;
/** Предел шага отката: как ступень остановки сессии. */
const REWIND_MS = 30_000;
/** Текст реплики человека; задача от сессии приходит в обёртке — её в поле ввода не возвращают. */
const humanText = (text?: string) => (text && !text.startsWith("<") ? text : undefined);

const live = (s: SessionApi) => s.state === "idle" || s.state === "busy" || s.state === "waiting";
const midTurn = (s: Session) => s.state === "starting" || s.state === "busy" || s.state === "waiting";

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
  /** Весть родителю: разговор его дочери очистил или откатил кто-то другой — его представление о ней больше неверно. Кто просил, знает только обработчик отката. */
  const rewound = (s: Session, by: string, words: string) => {
    const parent = s.rec.spec.parent;
    if (!parent || parent === by) return;
    quiet(k.call(notice, { to: parent, kind: "news", text: words }, { from: s.callsign }).catch((e: unknown) => k.log.warn("news", { callsign: s.callsign, to: parent, why: (e as Error).message })));
  };

  /** Проект сессии — номер из списка проектов флота: у одного понятия одно имя. Список хранит флот; машина спрашивает его при каждой проверке и у себя не держит.
   *  Проекта нет — отказ называет «номер — имя»; флот не ответил — отказ словом: открытия «без проверки» нет. */
  async function project(v: unknown): Promise<void> {
    text(v);
    const { projects } = await within(k.call(peopleList, {}), READ_MS, `проект ${String(v)} не проверен: флот не ответил за ${READ_MS / 1000} с`, k.clock);
    if (!projects.some((p) => p.id === v)) throw new Refusal("no_project", `проекта ${String(v)} нет; есть: ${projects.map((p) => `${p.id} — ${p.name}`).join(", ") || "ни одного"}`);
  }

  /** Документ сессии-родителя: у себя — из записи, а если она на другой машине — полной строкой картины флота. */
  async function docOf(parent: string): Promise<Spec | undefined> {
    const here = k.sessions.get(parent);
    if (here) return here.rec.spec;
    const { sessions } = await within(k.call(fleetList, { machine: machineOf(parent)!, full: true }), READ_MS, `документ родителя ${parent} не прочитан: флот не ответил за ${READ_MS / 1000} с`, k.clock);
    return (sessions.find((x) => x.callsign === parent) as SessionRow | undefined)?.spec;
  }

  /** Документ, который берёт копия: без имени, родителя и заголовка — они остаются у источника, — без отметки «с человеком»: новой
   *  сессии человек ещё не писал, — и без непрерывного режима: его срок дан источнику. */
  const copied = ({ name: _name, parent: _parent, title: _title, human: _human, persist: _persist, ...same }: Spec) => same;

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
  const after = (s: Session, op: After): void => {
    if (op.op === "remove") return void quiet(s.remove(op.by ?? `@${k.machine}`).catch((e: unknown) => k.log.warn("remove_after", { callsign: s.callsign, why: (e as Error).message })));
    // перевод на другой харнес и смена модели, ждавшая сжатия, — та же правка документа, теперь у свободной сессии
    const ctx: Ctx = { from: op.by ?? `@${k.machine}`, trace: op.trace, log: k.log.with({ module: self.name, trace: op.trace }), signal: new AbortController().signal };
    const was = s.harness;
    quiet(Promise.resolve().then(() => {
      // смена ждала сжатия, а процесса больше нет: сжатие не дошло, и окно новой модели проверить нечем — документ прежний
      if (op.prior === "compact" && (s.state === "stopped" || s.state === "failed")) throw new Refusal("too_long", "процесс остановлен до конца сжатия разговора");
      return self.requests!["session.update"]!({ to: s.callsign, patch: op.patch, ...(op.prior ? { prior: op.prior } : {}) }, ctx);
    })
      // перезапуск, который просили вместе с переводом: перевод на другой харнес уже дал новый процесс, смена на лету — нет
      .finally(() => void (op.restart && s.harness === was && k.sessions.get(s.callsign) === s && s.later({ op: "restart", ...op.restart })))
      .catch((e: unknown) => {
        const why = `${op.patch?.key ? `перевод на ${op.patch.key}` : `смена модели на ${op.patch?.model}`} не состоялась после хода — ${say(e)}`;
        // процесс не встал — причину уже сказала сама сессия, когда вернулась на прежнее
        if ((e as Refusal).word !== "open_failed") k.log.error("harness_move", { callsign: s.callsign, word: (e as Refusal).word ?? "module_failed", why: `${s.callsign}: ${why}` });
        // просившей сессии ответ уже ушёл — «позже»: отказа она иначе не узнает
        if (kindOf(ctx.from) === "session") quiet(k.call(notice, { to: ctx.from, kind: "news", text: `${s.callsign}: ${why}` }, { from: s.callsign }).catch((no: unknown) => k.log.warn("news", { callsign: s.callsign, to: ctx.from, why: (no as Error).message })));
      }));
  };

  /** Место в памяти харнеса, которым кончается копия «до записи upto»: запись после неё — входящее, память берётся до него. Его номер у флота
   *  и у харнеса один. undefined — своей памяти до этого места нет: сообщение брал другой харнес или перед ним в памяти пусто. */
  async function keptUpto(src: Session, upto: number): Promise<string | undefined> {
    const next = src.rec.talk ? k.talk.at(src.rec.talk, upto + 1) : undefined;
    if (next?.kind !== "in" || !next.id) throw new Refusal("bad_input", `${src.callsign}: копия до записи ${upto} — следующая за ней запись должна быть входящим: разговор режется по началу хода`);
    // с этим сообщением модель взяла вид: то, что в нём пересказано, до него в её памяти не стоит
    if (src.rec.view?.msg === next.id) return undefined;
    return (await cutAt(src, next.id)).kept;
  }

  /** Место сообщения в памяти харнеса. Харнес его не знает, а в разговоре флота с него начат ход — его брал другой харнес: в памяти нынешнего
   *  места нет, что уйдёт — по записям разговора. */
  async function cutAt(s: Session, id: string | undefined): Promise<Cut> {
    try {
      return await within(sdk(s.facade(self), "rewindPoint", id) as Promise<Cut>, REWIND_MS, () => new Refusal("sdk_error", `${s.callsign}: rewindPoint — харнес не ответил за ${REWIND_MS / 1000} с`), k.clock);
    } catch (e) {
      const talk = s.rec.talk, at = id && talk && (e as Refusal).word === "not_found" ? s.place(id) : undefined;
      if (!talk || !at) throw e;
      const before = k.talk.at(talk, at - 1), after = visible(k.talk.after(talk, at - 1) ?? []).filter((r) => r.kind === "in"), first = after[0];
      // сообщение, пришедшее посреди хода, местом не бывает
      if (!first || (before && before.kind !== "end" && before.kind !== "mark")) throw e;
      return { gone: after.length, text: first.text };
    }
  }

  /** Открыть разговор с прошлым. Источник — сессия этой машины, точка не названа: копия. Её память — копия памяти харнеса источника, когда харнес
   *  тот же и до места копии она полна; иначе копия начинает свой разговор харнеса, и прошлое даёт ей запуск видом. Прошлое из точки берёт
   *  поставщик — модуль, который держит память харнеса снимками: он кладёт её на место и открывает сессию. Памяти нет — отказ словом. */
  async function openFrom(ask: OpenSource, spec: Partial<Spec>, o: { dry?: boolean; mkdir?: boolean; number?: boolean; title?: string; parent?: () => Promise<Spec | undefined> }, ctx: Ctx): Promise<{ callsign: string } | { check: OpenCheck }> {
    if (!ask.session && !ask.talk) throw new Refusal("bad_input", "source: назовите session — позывной сессии — или talk — номер разговора");
    const src = ask.session ? k.sessions.get(ask.session) : [...k.sessions.values()].find((x) => x.rec.talk === ask.talk);
    if (src && !ask.point) {
      if (ask.move) throw new Refusal("bad_input", `${src.callsign} уже на этой машине: перенос — на другую машину`);
      if (o.dry) throw new Refusal("bad_input", "dry — проверка папки при открытии из точки: назовите point");
      const { rec } = src, doc = { ...copied(rec.spec), ...spec, name: spec.name ?? rec.spec.name };
      // источник посреди хода: разговор режется по границе хода — копия берётся до входящего, которым ход начат. Память харнеса тогда
      // кончается названным сообщением, и отметка называет то же место: что источник допишет, пока копия открывается, в неё не попадает
      const since = rec.turn?.since, begun = ask.upto === undefined && since !== undefined && rec.talk ? k.talk.at(rec.talk, since) : undefined;
      const cut = ask.upto ?? (begun?.kind === "in" && begun.id ? since! - 1 : undefined);
      // вид, который источник ещё не взял, в его памяти не стоит
      const same = k.engine(doc).harness === src.harness && !(rec.view && rec.view.msg === undefined);
      const kept = same && cut !== undefined ? await keptUpto(src, cut) : undefined;
      const own = same && (cut === undefined || kept !== undefined);
      const copy = await k.open(doc, {
        by: ctx.from, title: o.title, mkdir: o.mkdir, number: o.number ?? !spec.name, ...(o.parent ? { parent: o.parent } : {}),
        ...(own ? { memory: { id: rec.sessionId, copy: true, ...(kept ? { upto: kept } : {}) } } : {}),
        // место копии в разговоре источника; не названо — его последняя запись: её читают перед самым запуском, который и копирует память.
        // У разговора без счёта записей места нет: лента читает его весь
        opened: { way: own ? "own" : "history", ...(k.engine(doc).harness === src.harness ? {} : { was: src.harness }), ...(rec.talk ? { from: rec.talk } : {}), ...(cut !== undefined ? { upto: cut } : { at: () => rec.seq }) },
      });
      return { callsign: copy.callsign };
    }
    const m = k.sourceOwner;
    if (!m) throw new Refusal("no_memory", "памяти этого разговора на машине нет, а модуля, который взял бы её из архива, в этом Host нет");
    return m.source!({ source: ask, spec, ...o }, ctx);
  }

  /** Правка документа сессии. Порядок: проверка у хозяев ключей → запись документа одной строкой → согласие хозяев (applied) → и только после
   *  него настройки живому процессу. Отказ хозяина возвращает документ одной записью; процесс и заголовок при этом не тронуты. */
  async function update({ to, patch: given, prior }: { to: string; patch: SpecEdit; /** ход прежней модели, который правка уже попросила: называет его только отложенная операция */ prior?: After["prior"] }, ctx: Ctx) {
    const s = session(to);
    const view = s.facade(self);
    // null — снять поле: в документ null не идёт, ключ из него уходит
    const dropped = Object.keys(given).filter((key) => (given as Record<string, unknown>)[key] === null);
    const patch = Object.fromEntries(Object.entries(given).filter(([, v]) => v !== null)) as SpecPatch;
    const keys = [...Object.keys(patch).filter((key) => (patch as Record<string, unknown>)[key] !== undefined), ...dropped];
    await k.checkSpec(patch, s, dropped);
    const cwd = patch.cwd === undefined ? s.rec.cwd : k.folder(patch.cwd);
    // провайдер другого харнеса — смена: прежний харнес снимается, разговор продолжает новый.
    // Она ждёт конца хода и фоновых работ, как перезапуск: до неё документ прежний — вызовы идут прежнему провайдеру. Ожидание — отложенная операция
    // в записи сессии: она переживает подмену Host и сработает, когда сессия освободится
    // харнес — тот, что ведёт сессию сейчас: у живого процесса прежней сборки он не тот, что называет ключ документа
    const moving = s.moves(patch);
    const wait = (asked = prior) => (s.later({ op: "move", by: ctx.from, patch: given, ...(ctx.trace ? { trace: ctx.trace } : {}), ...(asked ? { prior: asked } : {}) }), { now: [], later: keys });
    if (moving && !s.free) return wait();
    // другой выбор вместо ждавшей смены: прежняя модель — она и снимает её
    if (!moving && (patch.key !== undefined || patch.model !== undefined)) s.unmove();
    const before = s.memo();
    // снятые ключи уходят из документа; без родителя итоги ходов и вести ему больше не идут: их шлют по этому ключу.
    const next = Object.fromEntries(Object.entries({ ...before.spec, ...patch }).filter(([key]) => !dropped.includes(key))) as Spec;
    // последним своим ходом прежняя модель пишет суть того, что новая дословно не получит; смена — после него. Просят её один раз: ход прерван,
    // кончился сбоем или лимитом — смена идёт без сути. Процесса нет — просить некого
    if (moving && !prior && s.state === "idle" && s.untold(next)) {
      if (await s.brief(`<fleet kind="${GIST}">\n${GIST_ASK}\n</fleet>`)) {
        ctx.log.info("update_gist", { callsign: to, keys, why: `${to}: прежняя модель пишет суть разговора, смена — после неё` });
        return wait("gist");
      }
      // просьба хода не начала, а пока её ждали, мог начаться другой
      if (!s.free) return wait("gist");
    }
    // пришедшее с этого места берёт новая модель; отпускает ввод конец правки либо, когда просят суть, — конец смены
    if (moving) s.pause("move", true);
    const alive = live(view);
    // процесс поднимается: что он успел взять из документа, неизвестно — правка вступит в силу после хода, если набор запуска не совпадёт
    const rising = s.state === "starting";
    // смена харнеса: новый документ, номер разговора харнеса и место его памяти ложатся в строку сессии одной записью — и только потом
    // прежний процесс снимается. Прежний харнес на новом документе не поднимется, новый на старом разговоре — тоже
    const launched = moving ? quiet(s.renew(ctx.from, () => s.handOver(next, cwd, ctx.from))) : undefined;
    // имя, данное человеком, живёт только в документе сессии (spec.title) и в разговор харнеса не пишется: снятое имя (title: null)
    // уходит из документа, и заголовок снова даёт харнес — прежнему имени вернуться неоткуда. Строка в картину уйдёт после согласия хозяев
    if (!moving) s.edit(() => Object.assign(s.rec, { spec: next, cwd }), false);
    // что вступит в силу только с новым процессом
    const later = new Set<string>();
    try {
      // хозяин ключа отвечает, какие ключи ждут нового процесса. Хозяин пары «провайдер · модель» — последним, после согласия остальных и снимка
      // посредника: он даёт команду живому процессу, и после неё отказать некому
      const applied = async (m: Module) => {
        for (const key of (await m.applied!(s.facade(m), keys)) ?? []) later.add(key);
      };
      const owners = k.mods.filter((m) => m.applied && m !== self);
      for (const m of owners) if (!m.proxied) await applied(m);
      // проект — в строке сессии у посредника (подключение проекта к аккаунтам): правка не закончена, пока он не применил снимок
      if (keys.includes("project") && s.state !== "stopped" && s.state !== "failed") await k.snapshot();
      for (const m of owners) if (m.proxied) await applied(m);
    } catch (e) {
      // хозяин ключа отказал применить правку: запись возвращает ядро — разом, одним правилом для любого хозяина; своё хозяин вернул сам.
      // Смена харнеса не состоялась — прежний поднимается на своей памяти. Посредник мог принять снимок с отказанной правкой: за откатом уходит
      // снимок с прежним документом
      const back = () => (Object.assign(s.rec, before), void quiet(k.snapshot()));
      if (moving) await s.renew(ctx.from, back, true).catch(() => {});
      else s.edit(back);
      // разговор живой сессии не входит в окно новой модели (отказ хозяина пары): сначала сжатие прежней моделью, правка — после него.
      // Документ до тех пор прежний. Идёт ход — правка ждёт его конца и приходит сюда снова, к свободной сессии; сжатие просят один раз
      if (!moving && alive && !prior && e instanceof Refusal && e.word === "too_long") {
        if (midTurn(s)) return wait();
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
    if (tuned.length && (alive || rising) && !moving) {
      const applied = rising ? false : await s.tune(Object.fromEntries(tuned.map((key) => [key, patch[key] ?? null]))).catch((e: unknown) => {
        // харнес отказал настройке: её ключи в документе — прежние, остальная правка принята
        s.edit(() => (s.rec.spec = { ...s.rec.spec, ...Object.fromEntries(tuned.map((key) => [key, before.spec[key]])) }));
        if (e instanceof Refusal) throw e;
        throw new Refusal("sdk_error", `${to}: ${tuned.join(", ")} — ${(e as Error).message}`);
      });
      if (!applied) for (const key of tuned) later.add(key);
    }
    if (!moving && (alive || rising)) {
      if (patch.cwd !== undefined) later.add("cwd");
      // снятый стиль живой процесс держит до конца: стиль по умолчанию встанет с новым процессом
      if (dropped.includes("style") && before.spec.style) later.add("style");
      // перезапуска правка не ставит: ключи ждут нового процесса в записи сессии — подмену Host запись переживает
      if (later.size) s.await([...later]);
    } else later.clear();
    // новый харнес не встал — сессия уже продолжает на прежнем: просивший получает причину
    await launched?.catch((e: Error) => { throw new Refusal("open_failed", e.message); });
    s.sync();
    // dropped — снятые ключи: по строке журнала история флота знает, стоит ли ключ (отметку «с человеком» читает мера мастерской)
    ctx.log.info("update", { callsign: to, keys, ...(dropped.length ? { dropped } : {}) });
    return { now: keys.filter((key) => !later.has(key)), later: [...later] };
  }

  /** Откат разговора в той же сессии: показать → прервать ход → файлы → перезапуск на обрезанном разговоре → сказать. Без upto — очистка: харнес начинает разговор заново. */
  async function rewind({ to, upto, files, dry }: { to: string; upto?: string; files?: boolean; dry?: boolean }, ctx: Ctx) {
      const s = session(to);
      const api = s.facade(self);
      if (!live(api)) throw new Refusal("stopped", `session.rewind ${to}: сессия ${api.state}`);
      // откат поднимает новый процесс: у сессии на харнесе прежней сборки он встал бы другим харнесом с неоткаченной историей
      if (s.harness !== k.engine(s.rec.spec).harness) throw new Refusal("bad_input", `session.rewind ${to}: сессия идёт на харнесе ${s.harness}, а ключ её документа ведёт ${k.engine(s.rec.spec).harness} — откат после перезапуска`);
      const step = <T>(name: string, asked: Promise<unknown>) =>
        within(harness(to, name, asked) as Promise<T>, REWIND_MS, () => new Refusal("sdk_error", `${to}: ${name} — харнес не ответил за ${REWIND_MS / 1000} с`), k.clock);
      // место отката и возврат файлов готовит движок: форму памяти харнеса знает он
      const cut = await cutAt(s, upto).catch((e: unknown) => {
        throw e instanceof Refusal ? new Refusal(e.word, `session.rewind ${to}: ${e.why}`) : e;
      });
      const text = humanText(cut.text);
      const { gone, kept } = cut;
      // с этим сообщением модель взяла вид, а места его в разговоре машина уже не знает: что было до него, не вернуть, и очистка вместо отката стёрла бы всё
      if (upto && !kept && s.rec.view && s.place(upto) === undefined) throw new Refusal("no_history", `session.rewind ${to}: записи этого сообщения на машине уже нет — вернуть разговор до него нельзя`);
      // харнес, который файлов не возвращает вовсе, отвечает тем же, что и сообщение без снимка: причина — о файлах, разговор откатывается
      const back = (dryRun: boolean) => step<Restored>("restoreFiles", s.act("restoreFiles", [upto, dryRun]).catch((e: unknown) => {
        if (e instanceof Refusal && e.word === "not_supported") return { no: e.why };
        throw e;
      }));
      const noFiles = (r: Restored) => ("no" in r ? new Refusal("no_checkpoint", `session.rewind ${to}: файлы к этому сообщению не вернуть — ${r.no}`) : undefined);
      // показ не отказывает из-за файлов: разговор откатить можно и без них — причина уходит в ответ
      const probe = upto && files ? await back(true) : undefined;
      if (probe && !dry && noFiles(probe)) throw noFiles(probe)!;
      const changed = probe && !("no" in probe) ? probe : undefined;
      const out = { gone, ...(text ? { text } : {}), ...(probe && "no" in probe ? { nofiles: probe.no } : {}), ...(changed ? { files: changed.files.map((f) => tildePath(f)), plus: changed.plus, minus: changed.minus } : {}) };
      if (dry) return out;
      const cutTalk = async () => {
        // перед первым сообщением разговора ничего нет: откат к нему — та же очистка
        if (!upto || (!kept && (s.place(upto) ?? 1) === 1)) {
          // разговор начинается заново действием движка — событие сброса придёт от харнеса
          await step("clear", s.act("clear", []));
          rewound(s, ctx.from, "Разговор очищен: начат заново.");
          return out;
        }
        try {
          await s.rewind(kept, upto, ctx.from);
        } catch (e) {
          throw new Refusal("open_failed", `session.rewind ${to}: ${(e as Error).message}`);
        }
        const words = `Откат к ${text ? `«${text.slice(0, 60)}»` : "полученной задаче"}${changed ? ` · файлы возвращены: ${changed.files.length}` : ""}`;
        // след отката — отметка в разговоре: записи после неё история и лента больше не показывают
        s.rewound(upto, ctx.from, words);
        rewound(s, ctx.from, `Разговор откачен${text ? ` к сообщению «${text.slice(0, 60)}»` : " к полученной задаче"}: ушло ходов — ${gone}${changed ? ", файлы возвращены" : ""}.`);
        k.log.info("rewind", { callsign: to, gone, files: !!changed });
        return out;
      };
      // прерывание хода и возврат файлов идут живым процессом вне очереди сессии: на это время новый ввод процессу не отдаётся —
      // пришедшее сообщение начало бы ход поверх возврата. Сам откат — одно событие очереди с готовыми данными
      s.pause("rewind", true);
      try {
        if (!(await s.halt())) throw new Refusal("busy", `session.rewind ${to}: ход не прервался за ${REWIND_MS / 1000} с — откат не начат`);
        if (changed) {
          const r = await back(false);
          if (noFiles(r)) throw noFiles(r)!;
        }
        return await cutTalk();
      } finally {
        s.pause("rewind", false);
      }

  }

  self.requests = {
    async "session.open"({ spec, prompt, mkdir, number, source, dry }: { spec: Partial<Spec> & { parent?: string | null }; prompt?: string; mkdir?: boolean; number?: boolean; source?: OpenSource; dry?: boolean }, ctx) {
      if (dry && !source) throw new Refusal("bad_input", "dry — проверка папки при открытии из точки: нужен source");
      // сессия, открытая сессией, — её дочь: итог хода уйдёт родителю. Чего дочери не назвали, ставят хозяева ключей по документу родителя:
      // проект — ядро, кусочки — их модуль; выдумывать проект модели не приходится
      const bySession = kindOf(ctx.from) === "session";
      // parent: null — без родителя: ключа в документе нет, итоги ходов никому не идут; проект и кусочки всё равно ставятся по документу открывшей
      const { parent: named, ...rest } = spec;
      const child: Partial<Spec> = { ...rest, ...(named ? { parent: named } : bySession && named !== null ? { parent: ctx.from } : {}) };
      const parent = bySession ? { parent: () => docOf(ctx.from) } : {};
      // прошлое разговора — одна операция: откуда его взять, говорит source; без него сессия начинает с чистого листа
      // сессия создана, а что-то после этого не вышло (запуск, доставка задачи): ответ несёт позывной и причину —
      // сессия есть и поднимается сама, повтор открытия дал бы name_taken
      let failed: string | undefined;
      const fell = (what: string, e: unknown) => void (failed ??= `${what}: ${say(e)}`);
      let opened: { callsign: string } | { check: OpenCheck };
      try {
        opened = source
          ? await openFrom(source, child, { dry, mkdir, number, title: prompt, ...parent }, ctx)
          : { callsign: (await k.open(child as Spec, { by: ctx.from, title: prompt, mkdir, number, ...parent })).callsign };
      } catch (e) {
        if (!(e instanceof OpenFailed)) throw e;
        opened = { callsign: e.session.callsign };
        fell("процесс не поднялся", e);
      }
      if ("check" in opened) return { check: opened.check };
      const s = session(opened.callsign);
      ledger("session.opened", s.callsign, `${s.callsign} открыта · ${s.rec.spec.cwd}`);
      // первая задача идёт тем же путём, что любое сообщение: от родителя — видом task, от человека — без тега; она видна в ленте
      if (prompt) await k.call(message, { to: s.callsign, text: prompt }, { from: ctx.from, trace: ctx.trace }).catch((e: unknown) => fell("задача не доставлена", e));
      return { callsign: s.callsign, ...(failed ? { failed } : {}) };
    },

    "session.update"(input: { to: string; patch: SpecEdit }, ctx) {
      const s = session(input.to);
      return inLine(input.to, () => update(input, ctx).finally(() => {
        if (s.rec.after?.prior !== "gist") s.pause("move", false);
      }));
    },

    async "session.stop"({ to }: { to: string }) {
      await session(to).stop();
      return {};
    },

    async "session.start"({ to }: { to: string }, ctx) {
      try {
        await session(to).start(ctx.from);
      } catch (e) {
        throw new Refusal("open_failed", `${to}: ${(e as Error).message}`);
      }
      return {};
    },

    async "session.remove"({ to, after_turn: afterTurn }: { to: string; after_turn?: boolean }, ctx) {
      const s = session(to);
      // starting: после подмены Host ход идёт у держателя, вызов инструмента приходит до готовности
      if (afterTurn && midTurn(s)) {
        s.later({ op: "remove", by: ctx.from });
        return { after_turn: true };
      }
      await s.remove(ctx.from);
      return {};
    },

    /** Откат разговора в той же сессии: показать → прервать ход → файлы → перезапуск на обрезанном разговоре → сказать. Без upto — очистка: харнес начинает разговор заново. */
    "session.rewind"(input: { to: string; upto?: string; files?: boolean; dry?: boolean }, ctx) {
      // показ ничего не правит; сам откат идёт в ряду правок сессии
      return input.dry ? rewind(input, ctx) : inLine(input.to, () => rewind(input, ctx));
    },
    async "session.call"({ to, method, args }: { to: string; method: SdkMethod; args?: unknown }, ctx) {
      const s = session(to);
      if (!live(s.facade(self))) throw new Refusal("stopped", `session.call ${to}: ${method} — сессия ${s.state}`);
      // сессия зовёт у другой сессии только действия из закрытого списка
      if (kindOf(ctx.from) === "session" && !(TOOL_METHODS as readonly string[]).includes(method)) throw new Refusal("forbidden", `session.call ${to}: ${method} — сессии доступны ${TOOL_METHODS.join(", ")}`);
      // перезапуск — просьба ядру, а не харнесу: она ждёт тишины, ответ — «принято»
      if (method === "restart") return void quiet(s.restart(ctx.from)), {};
      const asked = harness(to, method, s.act(method, args === undefined ? [] : Array.isArray(args) ? args : [args]));
      // часов у движка нет: предел перечитывания держит ядро
      return method === "reload" ? within(asked, RELOAD_MS, () => new Refusal("sdk_error", `${to}: reload — харнес не ответил за ${RELOAD_MS / 1000} с`), k.clock) : asked;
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
    parent: () => {},
    project,
  };

  /** Режим — из тех, что держит харнес сессии: молча он стал бы другим режимом. Смена провайдера меняет и харнес. */
  self.doc = (spec, keys) => {
    const can = keys.includes("mode") || keys.includes("key") ? k.engine(spec).able.modes[spec.mode ?? "all"] : true;
    if (can !== true) throw new Refusal("not_supported", can);
  };

  /** Проект не назван — дочь встаёт в проект сессии, которая её открыла. */
  self.fill = { project: (_doc, parent) => parent?.project };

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
