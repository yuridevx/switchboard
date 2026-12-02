// Запросы ядра о сессиях: открыть, изменить документ, остановить, запустить, убрать, список, проход к SDK. Родитель и пара — здесь.
import { fleetList, kindOf, ledgerAdd, machineOf, message, notice, peopleList, READ_MS, Refusal, sessionHistory, sessionName, sessionRemove, sessionStart, sessionStop, TOOL_METHODS, transcript, visible, type TalkRecord, type SessionRow, type Spec, type SpecPatch, type OpenCheck, type OpenSource } from "@sb/protocol";
import { limited } from "./clock.ts";
import { tildePath } from "./paths.ts";
import type { Ctx, Module, SessionApi } from "./contract.ts";
import { FLAGS } from "./flags.ts";
import type { Kernel } from "./kernel.ts";
import { quiet, type Session } from "./session.ts";

/** Ключи документа, которыми владеет ядро. */
export const CORE_KEYS = ["name", "cwd", "effort", "mode", "fast", "style", "thinking", "title", "parent", "wing", "project"] as const;

/** Имя запроса session.call → метод SDK. */
const SDK: Record<string, string> = {
  interrupt: "interrupt", contextUsage: "getContextUsage", commands: "supportedCommands", agents: "supportedAgents",
  mcpStatus: "mcpServerStatus", mcpToggle: "toggleMcpServer", mcpReconnect: "reconnectMcpServer", mcpAuthenticate: "mcpAuthenticate",
  tasks: "backgroundTasks", taskStop: "stopTask", taskOutput: "getTaskOutput", sideQuestion: "askSideQuestion",
  status: "getStatus", hooks: "getHooksListing",
  renameSession: "renameSession", getSessionInfo: "getSessionInfo", permissionRules: "listPermissionRules",
};
/** Методы, которым процесс не нужен: читают и правят файл разговора. */
const OFFLINE = new Set(["renameSession", "getSessionInfo"]);
/** Предел шага перечитывания: как ступень остановки сессии. */
const RELOAD_MS = 30_000;
/** Предел шага отката: как ступень остановки сессии. */
const REWIND_MS = 30_000;
type Said = { uuid?: string; type?: string; parent_tool_use_id?: string | null; message?: { content?: unknown } };
/** Сообщение, к которому можно откатить: реплика человека или задача от сессии, а не ответ инструмента. */
const spoken = (m: Said) => m.type === "user" && !(Array.isArray(m.message?.content) && (m.message!.content as Array<{ type?: string }>).some((b) => b.type === "tool_result"));
/** Текст реплики человека; задача от сессии приходит в обёртке — её в поле ввода не возвращают. */
function humanText(m: Said): string | undefined {
  const c = m.message?.content;
  const text = typeof c === "string" ? c : Array.isArray(c) ? (c as Array<{ type?: string; text?: string }>).filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n") : "";
  return text && !text.startsWith("<") ? text : undefined;
}
/** Имя ведомого пары. */
const wingName = (lead: string) => `${sessionName(lead)}-wing`;

const live = (s: SessionApi) => s.state === "idle" || s.state === "busy" || s.state === "waiting";
const midTurn = (s: Session) => s.state === "starting" || s.state === "busy" || s.state === "waiting";

async function sdk(s: SessionApi, method: string, ...args: unknown[]): Promise<unknown> {
  try {
    return await s.sdk(method, ...args);
  } catch (e) {
    throw new Refusal("sdk_error", `${s.callsign}: ${method} — ${(e as Error).message}`);
  }
}

export function coreModule(k: Kernel): Module {
  const self: Module = { name: "host" };
  const session = (callsign: string) => k.sessions.get(callsign)!;
  const ledger = (what: string, callsign: string, text: string) => quiet(k.call(ledgerAdd, { what, machine: k.machine, callsign, text }).catch(() => {}));
  /** Запрос паре: ведомый на этой или на другой машине — одна дорога. */
  const toWing = (def: typeof sessionStop, wing: string | undefined, ctx: Ctx) =>
    wing ? k.call(def, { to: wing }, { from: ctx.from, trace: ctx.trace }).catch((e: unknown) => ctx.log.warn("wing", { to: wing, type: def.name, why: (e as Error).message })) : undefined;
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
    const { projects } = await limited(k.clock, k.call(peopleList, {}), READ_MS, () => new Refusal("timeout", `проект ${String(v)} не проверен: флот не ответил за ${READ_MS / 1000} с`));
    if (!projects.some((p) => p.id === v)) throw new Refusal("no_project", `проекта ${String(v)} нет; есть: ${projects.map((p) => `${p.id} — ${p.name}`).join(", ") || "ни одного"}`);
  }

  /** Документ сессии-родителя: у себя — из записи, а если она на другой машине — полной строкой картины флота. */
  async function docOf(parent: string): Promise<Spec | undefined> {
    const here = k.sessions.get(parent);
    if (here) return here.rec.spec;
    const { sessions } = await limited(k.clock, k.call(fleetList, { machine: machineOf(parent)!, full: true }), READ_MS, () => new Refusal("timeout", `документ родителя ${parent} не прочитан: флот не ответил за ${READ_MS / 1000} с`));
    return (sessions.find((x) => x.callsign === parent) as SessionRow | undefined)?.spec;
  }

  /** Открыть ведомого: та же папка и набор, что у ведущего; задачи ему даёт ведущий. */
  async function openWing(lead: Session, ctx: Ctx): Promise<string> {
    if (lead.rec.spec.wing) throw new Refusal("has_wing", `у ${lead.callsign} уже есть ведомый ${lead.rec.spec.wing}`);
    if ([...k.sessions.values()].some((x) => x.rec.spec.wing === lead.callsign)) throw new Refusal("pair_inside", `${lead.callsign} сам ведомый: пара в паре не открывается`);
    const { name: _name, wing: _wing, parent: _parent, title: _title, ...same } = lead.rec.spec;
    const wing = await k.open({ ...same, name: wingName(lead.callsign), parent: lead.callsign }, { by: ctx.from });
    lead.rec.spec = { ...lead.rec.spec, wing: wing.callsign };
    k.save();
    lead.sync();
    wing.sync();
    ledger("session.opened", wing.callsign, `${wing.callsign} открыта ведомым ${lead.callsign}`);
    return wing.callsign;
  }

  async function remove(s: Session, ctx: Pick<Ctx, "from" | "trace" | "log">): Promise<void> {
    // снаружи пара — одна сессия: ведущий уходит вместе с ведомым, ведомый первым
    await toWing(sessionRemove, s.rec.spec.wing, ctx as Ctx);
    // ведомого убрали отдельно — ведущий остаётся без пары
    const lead = [...k.sessions.values()].find((x) => x.rec.spec.wing === s.callsign);
    await s.remove();
    if (lead) {
      const { wing: _wing, ...rest } = lead.rec.spec;
      lead.rec.spec = rest;
      k.save();
      lead.sync();
    }
    ledger("session.removed", s.callsign, `${s.callsign} убрана`);
  }

  /** Прошлое разговора для другого харнеса: его записи текстом и размер контекста последнего ответа, токены. Записи — у машины (файл разговора —
   *  очередь истории: в нём и то, чего история ещё не приняла); начала разговора на машине уже нет — оно читается из истории флота.
   *  upto — до какого места включительно. История не ответила — отказ словом: харнес при этом ещё не тронут. */
  async function pastOf(talk: string | undefined, upto?: number): Promise<{ text: string; context: number }> {
    if (!talk) return { text: "", context: 0 };
    let records = k.talk.after(talk, 0);
    if (!records) {
      const head: TalkRecord[] = [];
      for (let before: number | undefined; ; ) {
        const page = await limited(k.clock, k.call(sessionHistory, { talk, limit: 200, ...(before ? { before } : {}) }), READ_MS, () => new Refusal("timeout", `история разговора ${talk}: службы не ответили за ${READ_MS / 1000} с`));
        head.unshift(...page.records);
        if (!page.more || !page.records.length) break;
        before = page.records[0]!.seq;
      }
      const tail = k.talk.after(talk, head.at(-1)?.seq ?? 0);
      if (!tail && !head.length) throw new Refusal("no_history", `записей разговора ${talk} нет ни на машине, ни в истории флота`);
      records = [...head, ...(tail ?? [])];
    }
    const shown = visible(upto === undefined ? records : records.filter((r) => r.seq <= upto));
    const last = shown.findLast((r) => r.kind === "out" && !r.under && r.usage);
    const u = last?.kind === "out" ? last.usage : undefined;
    return { text: transcript(shown), context: u ? u.in + (u.cached ?? 0) + (u.written ?? 0) : 0 };
  }

  /** Контекст разговора входит в окно модели нового харнеса: окно называет хозяин пары в запуске сессии. Документ на время проверки — новый. */
  async function fits(s: Session, spec: Spec, context: number): Promise<void> {
    const was = s.rec.spec;
    s.rec.spec = spec;
    try {
      const { launch, conflicts } = await k.parts(s);
      if (conflicts.length) throw new Refusal("open_failed", conflicts.join("; "));
      if (launch.window && context > launch.window) throw new Refusal("too_long", `${s.callsign}: разговор — ${Math.round(context / 1000)} К токенов, окно модели ${spec.model} — ${Math.round(launch.window / 1000)} К: сожмите разговор или выберите модель с окном больше`);
    } finally {
      s.rec.spec = was;
    }
  }

  /** Номер сообщения харнеса, которым кончается память копии «до записи upto»: запись после неё — входящее, память берётся до него.
   *  Его номер у флота и у харнеса один; память кончается сообщением харнеса перед ним. */
  async function keptUpto(src: Session, upto: number): Promise<string> {
    const next = src.rec.talk ? k.talk.at(src.rec.talk, upto + 1) : undefined;
    if (next?.kind !== "in" || !next.id) throw new Refusal("bad_input", `${src.callsign}: копия до записи ${upto} — следующая за ней запись должна быть входящим: разговор режется по началу хода`);
    const said = (((await limited(k.clock, sdk(src.facade(self), "getSessionMessages", { includeSystemMessages: true }) as Promise<Said[]>, REWIND_MS, () => new Refusal("sdk_error", `${src.callsign}: харнес не отдал разговор за ${REWIND_MS / 1000} с`))) ?? []) as Said[]).filter((m) => !m.parent_tool_use_id);
    const at = said.findIndex((m) => m.uuid === next.id);
    const kept = at < 0 ? undefined : said.slice(0, at).filter((m) => m.type !== "system").at(-1)?.uuid;
    if (!kept) throw new Refusal("not_found", `${src.callsign}: в памяти харнеса нет сообщения записи ${upto + 1} или перед ним пусто`);
    return kept;
  }

  /** Открыть разговор с прошлым. Источник — сессия этой машины, точка не названа: копия своей памятью харнеса. Иначе прошлое берёт поставщик —
   *  модуль, который держит память харнеса снимками: он кладёт её на место и открывает сессию. Запасного способа нет: памяти нет — отказ словом. */
  async function openFrom(ask: OpenSource, spec: Partial<Spec>, o: { dry?: boolean; mkdir?: boolean; number?: boolean; title?: string; parent?: () => Promise<Spec | undefined> }, ctx: Ctx): Promise<{ callsign: string } | { check: OpenCheck }> {
    if (!ask.session && !ask.talk) throw new Refusal("bad_input", "source: назовите session — позывной сессии — или talk — номер разговора");
    const src = ask.session ? k.sessions.get(ask.session) : [...k.sessions.values()].find((x) => x.rec.talk === ask.talk);
    // другой харнес памяти прежнего не читает: сессия начинает свой разговор, прошлое идёт вложением в первый ход
    if (src && !ask.point && !ask.move && k.engine({ ...src.rec.spec, ...spec }) !== k.engine(src.rec.spec)) {
      if (o.dry) throw new Refusal("bad_input", "dry — проверка папки при открытии из точки: назовите point");
      const { text } = await pastOf(src.rec.talk, ask.upto);
      const { name, wing: _wing, parent: _parent, title: _title, ...same } = src.rec.spec;
      const other = await k.open({ ...same, ...spec, name: spec.name ?? name } as Spec, {
        by: ctx.from, title: o.title, mkdir: o.mkdir, number: o.number ?? !spec.name, ...(o.parent ? { parent: o.parent } : {}), ...(text ? { history: text } : {}),
        opened: { way: "history", was: src.harness, ...(src.rec.talk ? { from: src.rec.talk } : {}), ...(ask.upto !== undefined ? { upto: ask.upto } : {}) },
      });
      return { callsign: other.callsign };
    }
    if (src && !ask.point) {
      if (ask.move) throw new Refusal("bad_input", `${src.callsign} уже на этой машине: перенос — на другую машину`);
      if (o.dry) throw new Refusal("bad_input", "dry — проверка папки при открытии из точки: назовите point");
      const upto = ask.upto === undefined ? undefined : await keptUpto(src, ask.upto);
      // документ копии — документ источника с названными отличиями; пара и родитель остаются у источника
      const { name, wing: _wing, parent: _parent, title: _title, ...same } = src.rec.spec;
      const copy = await k.open({ ...same, ...spec, name: spec.name ?? name } as Spec, {
        by: ctx.from, title: o.title, mkdir: o.mkdir, number: o.number ?? !spec.name, ...(o.parent ? { parent: o.parent } : {}),
        memory: { id: src.rec.sessionId, copy: true, ...(upto ? { upto } : {}) },
        opened: { way: "own", ...(src.rec.talk ? { from: src.rec.talk } : {}), ...(ask.upto !== undefined ? { upto: ask.upto } : {}) },
      });
      return { callsign: copy.callsign };
    }
    const m = k.sourceOwner;
    if (!m) throw new Refusal("no_memory", "памяти этого разговора на машине нет, а модуля, который взял бы её из архива, в этом Host нет");
    return m.source!({ source: ask, spec, ...o }, ctx);
  }

  self.requests = {
    async "session.open"({ spec, prompt, mkdir, number, source, dry, pair }: { spec: Partial<Spec>; prompt?: string; mkdir?: boolean; number?: boolean; source?: OpenSource; dry?: boolean; pair?: boolean }, ctx) {
      if (dry && !source) throw new Refusal("bad_input", "dry — проверка папки при открытии из точки: нужен source");
      if (spec.wing && pair) throw new Refusal("bad_spec", "pair открывает нового ведомого: wing в документе при этом не называют");
      // сессия, открытая сессией, — её дочь: итог хода уйдёт родителю. Чего дочери не назвали, ставят хозяева ключей по документу родителя:
      // проект — ядро, кусочки — их модуль; выдумывать проект модели не приходится
      const bySession = kindOf(ctx.from) === "session";
      const child = { ...spec, ...(bySession && !spec.parent ? { parent: ctx.from } : {}) };
      const parent = bySession ? { parent: () => docOf(ctx.from) } : {};
      // прошлое разговора — одна операция: откуда его взять, говорит source; без него сессия начинает с чистого листа
      const opened = source
        ? await openFrom(source, child, { dry, mkdir, number, title: prompt, ...parent }, ctx)
        : { callsign: (await k.open(child as Spec, { by: ctx.from, title: prompt, mkdir, number, ...parent })).callsign };
      if ("check" in opened) return { check: opened.check };
      const s = session(opened.callsign);
      ledger("session.opened", s.callsign, `${s.callsign} открыта · ${s.rec.spec.cwd}`);
      // первая задача идёт тем же путём, что любое сообщение: от родителя — видом task, от человека — без тега; она видна в ленте
      if (prompt) await k.call(message, { to: s.callsign, text: prompt }, { from: ctx.from, trace: ctx.trace });
      const wing = pair ? await openWing(s, ctx) : undefined;
      return { callsign: s.callsign, ...(wing ? { wing } : {}) };
    },

    async "session.update"({ to, patch: given, pair }: { to: string; patch: SpecPatch & { wing?: string | null; parent?: string | null }; pair?: boolean }, ctx) {
      const s = session(to);
      const view = s.facade(self);
      // wing: null — снять ведомого, parent: null — снять родителя; в документ null не идёт
      const dropWing = given.wing === null;
      const dropParent = given.parent === null;
      // ведомый без ведущего — не пара: её снимает ведущий, вместе с сессией ведомого
      if (dropParent && [...k.sessions.values()].some((x) => x.rec.spec.wing === to)) throw new Refusal("pair_inside", `${to} — ведомый: пару снимает ведущий, patch { wing: null }`);
      const patch = Object.fromEntries(Object.entries(given).filter(([, v]) => v !== null)) as SpecPatch;
      const keys = Object.keys(patch).filter((key) => (patch as Record<string, unknown>)[key] !== undefined);
      await k.checkSpec(patch as Record<string, unknown>, s);
      const cwd = patch.cwd === undefined ? s.rec.cwd : k.folder(patch.cwd);
      // провайдер другого харнеса — перевод разговора: прежний харнес снимается, новый начинает свой разговор с историей вложением.
      // Перевод ждёт конца хода: до него документ прежний — вызовы идущего хода идут прежнему провайдеру
      const moving = patch.key !== undefined && k.engine({ ...s.rec.spec, ...patch }) !== k.engine(s.rec.spec);
      if (moving && midTurn(s)) {
        quiet(s.quiet().then((calm) => (calm ? self.requests!["session.update"]!({ to, patch: given, pair }, ctx) : Promise.reject(new Error("ход не кончился"))))
          .catch((e: unknown) => k.log.error("harness_move", { callsign: to, word: (e as Refusal).word ?? "module_failed", why: `${to}: перевод на ${patch.key} не состоялся — ${(e as Refusal).why ?? (e as Error).message}` })));
        return { now: [], later: keys };
      }
      const moved = moving ? { was: s.harness, ...(await pastOf(s.rec.talk)) } : undefined;
      if (moved) {
        await fits(s, { ...s.rec.spec, ...patch } as Spec, moved.context);
        await s.unload();
      }
      const alive = live(view);
      // режим и настройки живой сессии применяет её движок: сразу или — чего харнес не умеет на ходу — новым процессом после хода
      const tuned = [...(Object.keys(FLAGS) as Array<keyof typeof FLAGS>), "mode" as const].filter((key) => patch[key] !== undefined);
      const applied = !alive || !tuned.length || (await s.tune(Object.fromEntries(tuned.map((key) => [key, patch[key]]))).catch((e: unknown) => {
        if (e instanceof Refusal) throw e;
        throw new Refusal("sdk_error", `${to}: ${tuned.join(", ")} — ${(e as Error).message}`);
      }));
      if (patch.title !== undefined) {
        // заголовок живёт в файле разговора: файла ещё нет — он встанет с первым процессом
        await sdk(view, "renameSession", patch.title).catch((e: unknown) => ctx.log.warn("title", { callsign: to, why: (e as Error).message }));
        s.rec.title = patch.title;
      }
      const before = { spec: s.rec.spec, cwd: s.rec.cwd };
      s.rec.spec = { ...s.rec.spec, ...patch };
      s.rec.cwd = cwd;
      if (dropParent) {
        // итоги ходов и вести прежнему родителю больше не идут: их шлют по этому ключу
        const { parent: _was, ...left } = s.rec.spec;
        s.rec.spec = left;
      }
      if (dropWing && s.rec.spec.wing) {
        await toWing(sessionRemove, s.rec.spec.wing, ctx);
        const { wing: _gone, ...left } = s.rec.spec;
        s.rec.spec = left;
      }
      k.save();
      // что вступит в силу только с новым процессом: хозяин ключа попросил перезапуск после хода
      const later = new Set<string>();
      try {
        for (const m of k.mods) {
          if (!m.applied || m === self) continue;
          const asked = s.restarts;
          await m.applied(s.facade(m), keys);
          if (s.restarts > asked) for (const key of keys) if (k.specOwner(key) === m) later.add(key);
        }
      } catch (e) {
        // хозяин ключа отказал применить правку: документ возвращает ядро — одним правилом для любого хозяина; своё хозяин вернул сам
        s.rec.spec = before.spec;
        s.rec.cwd = before.cwd;
        k.save();
        s.sync();
        // перевод не состоялся: прежний харнес уже снят — он поднимается снова на своём разговоре
        if (moved) quiet(s.launch("resume"));
        throw e;
      }
      if (patch.cwd !== undefined && alive) {
        later.add("cwd");
        quiet(s.restart());
      }
      if (!applied) {
        for (const key of tuned) later.add(key);
        quiet(s.restart());
      }
      if (moved) await s.adopt(moved.text, moved.was, ctx.from);
      const wing = pair ? await openWing(s, ctx) : undefined;
      s.sync();
      ctx.log.info("update", { callsign: to, keys });
      return { now: keys.filter((key) => !later.has(key)), later: [...later], ...(wing ? { wing } : {}) };
    },

    async "session.stop"({ to }: { to: string }, ctx) {
      const s = session(to);
      await toWing(sessionStop, s.rec.spec.wing, ctx);
      await s.stop();
      return {};
    },

    async "session.start"({ to }: { to: string }, ctx) {
      const s = session(to);
      try {
        await s.start();
      } catch (e) {
        throw new Refusal("open_failed", `${to}: ${(e as Error).message}`);
      }
      await toWing(sessionStart, s.rec.spec.wing, ctx);
      return {};
    },

    async "session.remove"({ to, after_turn: afterTurn }: { to: string; after_turn?: boolean }, ctx) {
      const s = session(to);
      // starting: после подмены Host ход идёт у держателя, вызов инструмента приходит до готовности
      if (afterTurn && midTurn(s)) {
        s.rec.removeAfter = ctx.from;
        k.save();
        return { after_turn: true };
      }
      await remove(s, ctx);
      return {};
    },

    /** Откат разговора в той же сессии: показать → прервать ход → файлы → перезапуск на обрезанном разговоре → сказать. Без upto — /clear самого Claude. */
    async "session.rewind"({ to, upto, files, dry }: { to: string; upto?: string; files?: boolean; dry?: boolean }, ctx) {
      const s = session(to);
      const api = s.facade(self);
      if (!live(api)) throw new Refusal("stopped", `session.rewind ${to}: сессия ${api.state}`);
      const step = <T>(name: string, ...a: unknown[]) =>
        limited(k.clock, sdk(api, name, ...a) as Promise<T>, REWIND_MS, () => new Refusal("sdk_error", `${to}: ${name} — Claude не ответил за ${REWIND_MS / 1000} с`));
      const said = ((await step<Said[]>("getSessionMessages", { includeSystemMessages: true })) ?? []).filter((m) => !m.parent_tool_use_id);
      const at = upto ? said.findIndex((m) => m.uuid === upto) : 0;
      if (at < 0) throw new Refusal("not_found", `session.rewind ${to}: сообщения ${upto} в разговоре нет`);
      if (upto && !spoken(said[at]!)) throw new Refusal("bad_input", `session.rewind ${to}: ${upto} — не сообщение, а ответ инструмента`);
      const text = upto ? humanText(said[at]!) : undefined;
      const cut = said.slice(at).filter((m) => m.type !== "system").length;
      type Back = { canRewind?: boolean; error?: string; filesChanged?: string[]; insertions?: number; deletions?: number };
      const back = async (dryRun: boolean): Promise<Back> => {
        const r = (await step<Back>("rewindFiles", upto, { dryRun })) ?? {};
        if (r.canRewind === false) throw new Refusal("no_checkpoint", `session.rewind ${to}: файлы к этому сообщению не вернуть — ${r.error ?? "снимка нет"}`);
        return r;
      };
      // показ не отказывает из-за файлов: разговор откатить можно и без них — причина уходит в ответ
      const probe = upto && files ? await step<Back>("rewindFiles", upto, { dryRun: true }).then((r) => r ?? {}) : undefined;
      if (probe?.canRewind === false && !dry) throw new Refusal("no_checkpoint", `session.rewind ${to}: файлы к этому сообщению не вернуть — ${probe.error ?? "снимка нет"}`);
      const changed = probe && probe.canRewind !== false ? probe : undefined;
      const out = { cut, ...(text ? { text } : {}), ...(probe?.canRewind === false ? { nofiles: probe.error ?? "снимка файлов нет" } : {}), ...(changed ? { files: (changed.filesChanged ?? []).map((f) => tildePath(f)), plus: changed.insertions ?? 0, minus: changed.deletions ?? 0 } : {}) };
      if (dry) return out;
      if (!(await s.halt())) throw new Refusal("busy", `session.rewind ${to}: ход не прервался за ${REWIND_MS / 1000} с — откат не начат`);
      if (changed) await back(false);
      const kept = upto && at > 0 ? said.slice(0, at).filter((m) => m.type !== "system").at(-1)?.uuid : undefined;
      if (!kept) {
        // очистка и откат к первому сообщению: разговор начинается заново командой самого Claude — событие сброса придёт от него
        api.input("/clear", { priority: "now" });
        rewound(s, ctx.from, "Разговор очищен: начат заново.");
        return out;
      }
      try {
        await s.rewind(kept);
      } catch (e) {
        throw new Refusal("open_failed", `session.rewind ${to}: ${(e as Error).message}`);
      }
      const words = `Откат к ${text ? `«${text.slice(0, 60)}»` : "полученной задаче"}${changed ? ` · файлы возвращены: ${changed.filesChanged?.length ?? 0}` : ""}`;
      // след отката — отметка в разговоре: записи после неё история и лента больше не показывают
      s.rewound(upto!, ctx.from, words);
      rewound(s, ctx.from, `Разговор откачен${text ? ` к сообщению «${text.slice(0, 60)}»` : " к полученной задаче"}: ушло записей — ${cut}${changed ? ", файлы возвращены" : ""}.`);
      k.log.info("rewind", { callsign: to, cut, files: !!changed });
      return out;
    },

    async "session.call"({ to, method, args }: { to: string; method: string; args?: unknown }, ctx) {
      const s = session(to).facade(self);
      if (!live(s) && !OFFLINE.has(method)) throw new Refusal("stopped", `session.call ${to}: ${method} — сессия ${s.state}`);
      const list = args === undefined ? [] : Array.isArray(args) ? args : [args];
      if (method === "reload") {
        // скилы и агенты с диска, затем внешние серверы плагинов: перечитывание запущенные серверы не трогает
        const step = (name: string, ...a: unknown[]) =>
          limited(k.clock, sdk(s, name, ...a), RELOAD_MS, () => new Refusal("sdk_error", `${to}: ${name} — Claude не ответил за ${RELOAD_MS / 1000} с`));
        const { mcpServers = [] } = ((await step("reloadPlugins")) ?? {}) as { mcpServers?: Array<{ name: string; status: string }> };
        await Promise.all(mcpServers.filter((m) => m.name.startsWith("plugin:") && m.status === "connected").map((m) => step("reconnectMcpServer", m.name)));
        return {};
      }
      // сессия зовёт у другой сессии только действия из закрытого списка
      if (kindOf(ctx.from) === "session" && !(TOOL_METHODS as readonly string[]).includes(method)) throw new Refusal("forbidden", `session.call ${to}: ${method} — сессии доступны ${TOOL_METHODS.join(", ")}`);
      if (method === "compact") {
        // сжатие — команда самого Claude: идёт вводом, как её набрал бы человек
        s.input("/compact", { priority: "next" });
        return {};
      }
      if (method === "mcpStatus") {
        // у сервера флота в настройках лежит пропуск машины: заголовки и окружение серверов наружу не уходят
        const servers = (await sdk(s, "mcpServerStatus")) as Array<{ config?: Record<string, unknown> }> | undefined;
        return (servers ?? []).map((m) => {
          if (!m.config) return m;
          const { headers: _headers, env: _env, ...config } = m.config;
          return { ...m, config };
        });
      }
      return sdk(s, SDK[method]!, ...list);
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
    wing: () => {},
    project,
  };

  /** Проект не назван — дочь встаёт в проект сессии, которая её открыла. */
  self.fill = { project: (_doc, parent) => parent?.project };

  /** «Изменилось» от служб — всем модулям: каждый перечитывает своё. */
  self.frames = {
    changed(f) {
      k.changed(String(f.what));
    },
  };

  self.compose = (s) => k.corePart(s);

  self.on = {
    // режим сменили в самой сессии — документ следует за ней
    live(s, l) {
      if (l.t !== "mode") return;
      const rec = k.sessions.get(s.callsign)?.rec;
      if (!rec || (rec.spec.mode ?? "all") === l.mode) return;
      rec.spec = { ...rec.spec, mode: l.mode as Spec["mode"] };
      k.save();
    },
    state(view, state) {
      const s = k.sessions.get(view.callsign);
      if (!s) return;
      // просили убрать после хода — ход кончился
      const by = s.rec.removeAfter;
      if (by && (state === "idle" || state === "stopped" || state === "failed")) {
        s.rec.removeAfter = undefined;
        quiet(remove(s, { from: by, log: k.log }).catch((e: unknown) => k.log.warn("remove_after", { callsign: s.callsign, why: (e as Error).message })));
      }
    },
  };
  return self;
}
