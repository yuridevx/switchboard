// Вопросы человеку: AskUserQuestion, разрешение инструмента, план и формы серверов MCP. Вопрос живёт в строке сессии; первый ответ выигрывает.
import { ACTION_WORD, ASK_ACTIONS, fleetList, isHuman, kindOf, personOf, reachSend, READ_MS, Refusal, toolWord, type Ask, within } from "@sb/protocol";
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

/** О чём спрашивают — целиком: команда всеми строками, путь, у инструмента сервера — все поля. Сокращать нельзя: разрешают ровно то, что
 *  прочли; уведомление режет по своему пределу и ставит «…» само. */
function wholeOf({ act }: DecideOpts): string {
  const { kind, input = {} } = act ?? {}, one = input.command ?? input.path ?? input.url ?? input.query;
  if (kind !== "other") return typeof one === "string" ? one : "";
  return Object.entries(input).map(([name, v]) => `${name}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join("\n");
}
/** Почему Claude спросил: строка как есть или поле reason. */
const reasonOf = (r: unknown): string | undefined => (typeof r === "string" && r ? r : typeof (r as { reason?: unknown })?.reason === "string" ? ((r as { reason: string }).reason || undefined) : undefined);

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

/** Все слова ответа: он — строка, список выбранного или запись по вопросам. Ключи записи — слова самих вопросов, их не трогают. */
export async function inside(answer: unknown, over: (text: string) => Promise<string>): Promise<unknown> {
  if (typeof answer === "string") return over(answer);
  if (!answer || typeof answer !== "object") return answer;
  const out: Record<string, unknown> | unknown[] = Array.isArray(answer) ? [...answer] : { ...answer };
  for (const [k, v] of Object.entries(answer)) (out as Record<string, unknown>)[k] = await inside(v, over);
  return out;
}

const KIND_WORDS: Record<Ask["kind"], string> = { question: "вопрос", plan: "план", permission: "разрешение", form: "форма сервера", url: "вход на сервер" };

/** Вопрос словами: всё, о чём спросили, и варианты. */
export function askWords(ask: Ask): string {
  const qs = ask.kind === "question" ? (((ask.input as { questions?: Q[] } | undefined)?.questions ?? []).map((q) => ({ text: q.question ?? "", options: (q.options ?? []).map((o) => o.label ?? "") }))) : [];
  return (qs.length ? qs : [{ text: ask.text, options: (ask.options ?? []).map((o) => o.label) }]).map(({ text, options }) => `— ${text}${options.length ? ` Варианты: ${options.join(" · ")}` : ""}`).join("\n");
}

/** answered — итог вопроса: отметка в разговоре сессии, её пишет ядро; asked — вопрос, который ждёт ответа, в раздел сессии: процесс умрёт —
 *  вопрос останется. Снял его сигнал — раздел не тронут: так же он снимается и смертью процесса */
type Feed = { viewers(cs: string): string[]; asked(s: SessionApi, ask: Ask | undefined): void; answered(s: SessionApi, m: { id: string; by?: string; asked: { q: Ask; answer: unknown; via?: "push" } }): void };

export function questions(host: () => HostApi, asker: (s: SessionApi) => string | undefined, feed: Feed) {
  const open = new Map<string, Map<string, Pending>>();
  const closed = new Map<string, Set<string>>();
  const of = (cs: string) => open.get(cs) ?? open.set(cs, new Map()).get(cs)!;
  /** Первый ждущий вопрос сессии. */
  const first = (cs: string): Ask | null => open.get(cs)?.values().next().value?.ask ?? null;
  const done = (cs: string) => closed.get(cs) ?? closed.set(cs, new Set()).get(cs)!;

  /** Владелец этой машины: машина его у себя не хранит — спрашивает флот, когда нужно. */
  async function owner(): Promise<string | undefined> {
    const h = host();
    return (await within(h.call(fleetList, { machine: h.machine }), READ_MS, "нет ответа", h.clock)).machines.find((m) => m.name === h.machine)?.owner;
  }

  /** Позвать того, кто решает, — человека: давшего задачу, а если её дала сессия или служба — владельца машины. Звать ли его на самом деле,
   *  решает служба. */
  async function call(s: SessionApi, ask: Ask, qs?: Q[]): Promise<void> {
    const who = asker(s);
    const human = who && isHuman(who) ? personOf(who)! : await owner();
    if (!human) return void host().log.warn("ask_call", { callsign: s.callsign, why: "вопрос не дошёл никому: владелец машины не найден" });
    if (!(who && isHuman(who))) {
      // вопрос адресован человеку, а не сессии, давшей задачу: это видно в строке сессии
      ask.to = human;
      s.sync();
    }
    // кнопки — только там, где одно нажатие и есть весь ответ: у нескольких вопросов, выбора нескольких, формы и входа на сервер их нет, отвечают в сессии
    const options = (qs?.length ?? 1) > 1 || ask.multi ? [] : (ask.options ?? []).map((o) => o.label);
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
        // вопрос уже снят вместе с процессом
        if (!of(cs).has(ask.id)) return resolve(cancelled);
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
          feed.asked(s, first(cs) ?? undefined);
          host().log.info("answered", { callsign: cs, ask: ask.id, from: by, ...(via ? { via } : {}) });
          // итог вопроса — отметкой в разговоре: кто ответил, чем и откуда (кнопкой уведомления — via: push);
          // отметка несёт сам вопрос: из него страница собирает карточку ответа
          feed.answered(s, { id: ask.id, by, asked: { q: ask, answer, ...(via ? { via } : {}) } });
          resolve(result);
        },
      });
      feed.asked(s, first(cs) ?? undefined);
      s.sync();
      void call(s, ask, qs).catch((e: unknown) => host().log.warn("ask_call", { callsign: cs, ask: ask.id, why: (e as Error).message }));
    });
  }

  function question(s: SessionApi, input: Record<string, unknown>, opts: DecideOpts): PermissionResult | Promise<PermissionResult> {
    // задачу дала сессия: за неё человек не отвечает, а сама она вопроса с вариантами не увидит
    const who = asker(s);
    if (who && kindOf(who) === "session") return { behavior: "deny", message: `спроси ${who} сам: верни поручение со словами вопроса, а поручения нет — message` };
    const qs = (input.questions ?? []) as Q[];
    const first = qs[0] ?? {};
    const ask: Ask = {
      id: opts.toolUseID, kind: "question", title: first.header, text: first.question ?? "",
      options: (first.options ?? []).map((o) => ({ label: o.label ?? "", ...(o.description ? { about: o.description } : {}) })),
      ...(first.multiSelect ? { multi: true } : {}), input, at: host().clock.now(),
    };
    return put<PermissionResult>(s, ask, opts.signal, (answer) => ({ behavior: "allow", updatedInput: { ...input, answers: answersOf(ask.id, qs, answer) } }), { behavior: "deny", cancelled: true }, qs);
  }

  function permission(s: SessionApi, input: Record<string, unknown>, opts: DecideOpts): Promise<PermissionResult> {
    const plan = opts.tool === "ExitPlanMode", words = ACTION_WORD[plan ? "plan" : "permission"];
    // действие — словами ленты: имени инструмента у харнеса человек не знает. Но решает он о самой команде, а не о её пересказе: команду, что
    // заодно читает скил, лента зовёт скилом, а вопрос — командой
    const word = toolWord(opts.tool, opts.act?.kind);
    // запоминать разрешение умеет не всякий харнес и не о всяком вызове: нечего запомнить — и действия такого нет
    const actions = ASK_ACTIONS.filter((a) => a !== "allow_always" || plan || opts.suggestions?.length);
    const ask: Ask = {
      id: opts.toolUseID, kind: plan ? "plan" : "permission", title: word,
      text: plan ? String(input.plan ?? "") : (wholeOf(opts) || opts.description || opts.title || word),
      options: actions.map((a) => ({ label: words[a] })), input, at: host().clock.now(),
      // что запишет «Разрешать всегда», какой путь задет и почему спросили — как это назвал сам Claude
      ...(!plan && opts.rule ? { rule: opts.rule } : {}),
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
    first,
    /** Процесс сессии сменился или её больше нет: прежние вопросы и отметки ответов не про неё. */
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
    /** Ответ на вопрос — поля формы сервера, а не слова сессии. */
    fields: (cs: string, id: string): boolean => open.get(cs)?.get(id)?.ask.kind === "form",
    /** Запрос answer: первый ответ выигрывает. */
    answer(cs: string, id: string, answer: unknown, from: string, via?: "push"): void {
      const p = open.get(cs)?.get(id);
      if (!p) throw done(cs).has(id) ? new Refusal("already_answered", "на вопрос уже ответили") : new Refusal("unknown_question", "вопрос уже снят: ждущего вопроса с таким номером нет");
      if (p.ask.kind !== "question" && !isHuman(from)) throw new Refusal("not_client", `${id}: это решает человек, а не ${from}`);
      p.settle(answer, from, via);
    },
  };
}
