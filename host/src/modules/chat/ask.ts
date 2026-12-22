// Вопросы человеку: AskUserQuestion, разрешение инструмента, план и формы серверов MCP. Вопрос живёт в строке сессии; первый ответ выигрывает.
import { ACTION_WORD, ASK_ACTIONS, fleetList, kindOf, notice, personOf, reachSend, READ_MS, Refusal, type Ask, within } from "@sb/protocol";
import type { DecideOpts, HostApi, PermissionResult, SessionApi } from "../../core/contract.ts";

const PLAN_ALWAYS = [{ type: "setMode", mode: "acceptEdits", destination: "session" }];

/** Ответы на форму и вход на сервер — действия протокола MCP. */
const FORM_ACTIONS = ["accept", "decline", "cancel"];

/** Названное действие ответа: строкой — именем или подписью кнопки (words) — или полем action. Не из списка — отказ: молчание и мусор
 *  ничего не разрешают. */
function actionOf<T extends object>(id: string, answer: unknown, names: readonly string[], words: Record<string, string> = {}): T & { action: string } {
  const a = (typeof answer === "string" ? { action: names.find((n) => words[n] === answer) ?? answer } : answer && typeof answer === "object" ? answer : {}) as T & { action: string };
  if (!names.includes(a.action)) throw new Refusal("bad_input", `${id}: ответ не распознан — назовите действие: ${names.join(", ")}`);
  return a;
}

type Q = { question?: string; multiSelect?: boolean; header?: string; options?: Array<{ label?: string; description?: string }> };
type Pending = { ask: Ask; settle(answer: unknown, by: string, via?: "push"): void };

/** Правило, которое ляжет навсегда: «Bash(npm test)», режим или папки — одной строкой. */
export function ruleOf(suggestions: unknown[] | undefined): string | undefined {
  const line = ((suggestions ?? []) as Array<{ type?: string; mode?: string; directories?: string[]; rules?: Array<{ toolName?: string; ruleContent?: string }> }>)
    .map((s) => (s.type === "setMode" ? `режим ${s.mode}` : s.type === "addDirectories" ? (s.directories ?? []).join(", ") : (s.rules ?? []).map((r) => (r.ruleContent ? `${r.toolName}(${r.ruleContent})` : String(r.toolName))).join(", ")))
    .filter(Boolean)
    .join("; ");
  return line || undefined;
}
/** Почему Claude спросил: строка как есть или поле reason. */
const reasonOf = (r: unknown): string | undefined => (typeof r === "string" && r ? r : typeof (r as { reason?: unknown })?.reason === "string" ? ((r as { reason: string }).reason || undefined) : undefined);

const isHuman = (a: string) => kindOf(a) === "device" || kindOf(a) === "person";

/** Ответы на вопросы: на единственный годится слово или список выбранного; на несколько — только {answers} с ответом на каждый: одно слово
 *  не ложится ответом на вопрос, которого человек не видел. */
function answersOf(id: string, qs: Q[], given: unknown): Record<string, string> {
  const only = typeof given === "string" ? given : Array.isArray(given) ? given.join(", ") : undefined;
  if (only !== undefined && qs.length > 1) throw new Refusal("bad_input", `вопросов ${qs.length}: нужен ответ на каждый — откройте сессию и ответьте там (${id}: {answers: {"текст вопроса": "ответ"}})`);
  const answers = only !== undefined ? { [qs[0]?.question ?? ""]: only } : ((given as { answers?: Record<string, string> } | null | undefined)?.answers ?? {});
  const left = qs.find((q) => !answers[q.question ?? ""]?.trim());
  if (left) throw new Refusal("bad_input", `нет ответа на вопрос «${left.question ?? ""}»`);
  return answers;
}

/** Вопрос дочери во вводе сессии-родителя: текст и варианты; номер вопроса и отправитель — в теге. */
const asText = (qs: Q[]): string =>
  [...(qs.length > 1 ? [`Вопросов ${qs.length}, ответь на каждый: answer — {answers: {"текст вопроса": "ответ"}}`] : []), ...qs.flatMap((q) => [`${q.question ?? ""}${q.multiSelect ? " (можно несколько — через запятую)" : ""}`, ...(q.options ?? []).map((o) => `· ${o.label}${o.description ? ` — ${o.description}` : ""}`)])].join("\n");
const KIND_WORDS: Record<Ask["kind"], string> = { question: "вопрос", plan: "план", permission: "разрешение", form: "форма сервера", url: "вход на сервер" };

/** answered — итог вопроса: отметка в разговоре сессии, её пишет ядро */
type Feed = { viewers(cs: string): string[]; answered(s: SessionApi, m: { id: string; by?: string; asked: { q: Ask; answer: unknown; via?: "push" } }): void; /** весть родителю сессии */ news(s: SessionApi, text: string): void };

export function questions(host: () => HostApi, asker: (s: SessionApi) => string | undefined, feed: Feed = { viewers: () => [], answered() {}, news() {} }) {
  const open = new Map<string, Map<string, Pending>>();
  const closed = new Map<string, Set<string>>();
  const of = (cs: string) => open.get(cs) ?? open.set(cs, new Map()).get(cs)!;
  const done = (cs: string) => closed.get(cs) ?? closed.set(cs, new Set()).get(cs)!;

  /** Владелец этой машины: машина его у себя не хранит — спрашивает флот, когда нужно. */
  async function owner(): Promise<string | undefined> {
    const h = host();
    return (await within(h.call(fleetList, { machine: h.machine }), READ_MS, "нет ответа", h.clock)).machines.find((m) => m.name === h.machine)?.owner;
  }

  /** Позвать того, кто решает. Вопрос с вариантами — тому, кто дал задачу: человеку — службой, сессии-родителю — во ввод видом question.
   *  Разрешение, план и форму решает только человек: давший задачу, а если её дала сессия или служба — владелец машины.
   *  Родитель при этом узнаёт вестью, что дочь ждёт человека. Звать ли человека на самом деле, решает служба. */
  async function call(s: SessionApi, ask: Ask, qs?: Q[]): Promise<void> {
    const who = asker(s);
    const parent = s.spec.parent;
    if (who && kindOf(who) === "session" && ask.kind === "question") {
      await host().call(notice, { to: who, kind: "question", text: asText(qs ?? []), ask: ask.id }, { from: s.callsign });
      return;
    }
    if (parent) feed.news(s, `Ждёт ответа человека: ${KIND_WORDS[ask.kind]} — ${(ask.title ?? ask.text).slice(0, 120)}.`);
    const human = who && isHuman(who) ? personOf(who)! : await owner();
    if (!human) return void host().log.warn("ask_call", { callsign: s.callsign, why: "вопрос не дошёл никому: владелец машины не найден" });
    if (!(who && isHuman(who))) {
      // вопрос адресован человеку, а не сессии, давшей задачу: это видно в строке сессии
      ask.to = human;
      s.sync();
    }
    // кнопки — только там, где одно нажатие и есть весь ответ: у нескольких вопросов, формы и входа на сервер их нет, отвечают в сессии
    const options = (qs?.length ?? 1) > 1 ? [] : (ask.options ?? []).map((o) => o.label);
    const title = ask.kind === "question" ? "спрашивает" : ask.kind === "form" || ask.kind === "url" ? `ждёт: ${KIND_WORDS[ask.kind]}` : "просит разрешения";
    await host().call(reachSend, { to: human, title: `${s.callsign} ${title}`, text: ask.text, callsign: s.callsign, kind: "ask", ask: ask.id, ...(options.length ? { options } : {}) });
  }

  /** Задать вопрос и ждать первого ответа; сигнал отмены хода снимает его.
   *  answered разбирает ответ и отказывает негодному словом — вопрос тогда остаётся открытым. */
  function put<T>(s: SessionApi, ask: Ask, signal: AbortSignal, answered: (answer: unknown, by: string) => T, cancelled: T, qs?: Q[]): Promise<T> {
    const cs = s.callsign;
    // кому вопрос и кто его видел, когда он задан
    const to = asker(s);
    if (to) ask.to = to;
    ask.seen = [...new Set([...(to ? [to] : []), ...feed.viewers(cs)])];
    host().log.info("ask", { callsign: cs, ask: ask.id, kind: ask.kind, to });
    return new Promise<T>((resolve) => {
      const close = () => {
        of(cs).delete(ask.id);
        done(cs).add(ask.id);
        signal.removeEventListener("abort", abort);
        s.sync();
      };
      const abort = () => {
        close();
        // ход снял вопрос — отметка без отвечавшего
        feed.answered(s, { id: ask.id, asked: { q: ask, answer: "cancelled" } });
        resolve(cancelled);
      };
      signal.addEventListener("abort", abort);
      of(cs).set(ask.id, {
        ask,
        settle(answer, by, via) {
          const result = answered(answer, by);
          close();
          host().log.info("answered", { callsign: cs, ask: ask.id, from: by, ...(via ? { via } : {}) });
          // итог вопроса — отметкой в разговоре: кто ответил, чем и откуда (кнопкой уведомления — via: push);
          // отметка несёт сам вопрос: из него страница собирает карточку ответа
          feed.answered(s, { id: ask.id, by, asked: { q: ask, answer, ...(via ? { via } : {}) } });
          resolve(result);
        },
      });
      s.sync();
      void call(s, ask, qs).catch((e: unknown) => host().log.warn("ask_call", { callsign: cs, ask: ask.id, why: (e as Error).message }));
    });
  }

  function question(s: SessionApi, input: Record<string, unknown>, opts: DecideOpts): Promise<PermissionResult> {
    const qs = (input.questions ?? []) as Q[];
    const first = qs[0] ?? {};
    const ask: Ask = {
      id: opts.toolUseID, kind: "question", title: first.header, text: first.question ?? "",
      options: (first.options ?? []).map((o) => ({ label: o.label ?? "", ...(o.description ? { about: o.description } : {}) })),
      ...(first.multiSelect ? { multi: true } : {}), tool: "AskUserQuestion", input, at: host().clock.now(),
    };
    return put<PermissionResult>(s, ask, opts.signal, (answer) => ({ behavior: "allow", updatedInput: { ...input, answers: answersOf(ask.id, qs, answer) } }), { behavior: "deny", cancelled: true }, qs);
  }

  function permission(s: SessionApi, input: Record<string, unknown>, opts: DecideOpts): Promise<PermissionResult> {
    const plan = opts.tool === "ExitPlanMode", words = ACTION_WORD[plan ? "plan" : "permission"];
    const ask: Ask = {
      id: opts.toolUseID, kind: plan ? "plan" : "permission", title: opts.title ?? opts.tool,
      text: plan ? String(input.plan ?? "") : (opts.description ?? opts.title ?? opts.tool),
      options: ASK_ACTIONS.map((a) => ({ label: words[a] })), tool: opts.tool, input, at: host().clock.now(),
      // что запишет «Разрешать всегда», какой путь задет и почему спросили — как это назвал сам Claude
      ...(!plan && ruleOf(opts.suggestions) ? { rule: ruleOf(opts.suggestions) } : {}),
      ...(opts.blockedPath ? { blocked: opts.blockedPath } : {}),
      ...(reasonOf(opts.decisionReason) ? { notes: reasonOf(opts.decisionReason) } : {}),
    };
    return put<PermissionResult>(s, ask, opts.signal, (answer) => {
      // кнопка в уведомлении или в чате отвечает подписью — она значит то же действие
      const a = actionOf<{ message?: string }>(ask.id, answer, ASK_ACTIONS, words);
      // отказ человека: причина — его словами; что сказать харнесу, знает движок
      if (a.action === "deny") return { behavior: "deny", by: "human", ...(typeof a.message === "string" && a.message ? { why: a.message } : {}) };
      const always = a.action === "allow_always" ? (plan ? PLAN_ALWAYS : opts.suggestions) : undefined;
      return { behavior: "allow", updatedInput: input, ...(always?.length ? { updatedPermissions: always } : {}) };
    }, { behavior: "deny", cancelled: true });
  }

  return {
    /** Первый ждущий вопрос сессии — в строку. */
    first: (cs: string): Ask | null => open.get(cs)?.values().next().value?.ask ?? null,
    /** Новый процесс сессии: прежние вопросы и отметки ответов не про него. */
    reset(cs: string): void {
      closed.delete(cs);
    },
    forget(cs: string): void {
      open.delete(cs);
      closed.delete(cs);
    },
    decide(s: SessionApi, input: Record<string, unknown>, opts: DecideOpts): PermissionResult | Promise<PermissionResult> {
      if (opts.tool === "AskUserQuestion") return question(s, input, opts);
      if ((s.spec.mode ?? "all") === "all") {
        // в режиме «разрешено всё» разрешает сам SDK и сюда не приходит; пришёл — это видно в журнале, человека не спрашиваем
        host().log.info("allow", { callsign: s.callsign, tool: opts.tool, why: "режим all: SDK спросил вопреки режиму" });
        return { behavior: "allow", updatedInput: input };
      }
      return permission(s, input, opts);
    },
    elicit(s: SessionApi, req: Record<string, unknown>, opts: { signal: AbortSignal; requestId: string }): Promise<unknown> {
      const url = req.mode === "url";
      const ask: Ask = {
        id: opts.requestId, kind: url ? "url" : "form", title: String(req.serverName ?? ""), text: String(req.message ?? ""),
        ...(url ? { url: String(req.url ?? "") } : { schema: req.requestedSchema }), at: host().clock.now(),
      };
      return put<unknown>(s, ask, opts.signal, (answer) => {
        const a = actionOf<{ content?: unknown }>(ask.id, answer, FORM_ACTIONS);
        return { action: a.action, ...(a.content !== undefined ? { content: a.content } : {}) };
      }, { action: "cancel" });
    },
    /** Запрос answer: первый ответ выигрывает. */
    answer(cs: string, id: string, answer: unknown, from: string, via?: "push"): void {
      const p = open.get(cs)?.get(id);
      if (!p) throw done(cs).has(id) ? new Refusal("already_answered", "на вопрос уже ответили") : new Refusal("unknown_question", "вопрос уже снят: ждущего вопроса с таким номером нет");
      if (p.ask.kind !== "question" && !isHuman(from)) throw new Refusal("not_client", `${id}: это решает человек, а не ${from}`);
      p.settle(answer, from, via);
    },
  };
}
