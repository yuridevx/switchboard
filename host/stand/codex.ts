// Поддельный Codex: агент OpenAI в режиме сервера приложения (`codex app-server` — JSON-RPC строками, без поля jsonrpc в ответах) у
// поддельного держателя. Сам отвечает на initialize, thread/start, thread/resume, thread/settings/update, turn/start, turn/steer; ход ведёт
// тест: куски ответа, рассуждение, вызовы инструментов и их итоги, счёт токенов, вопросы человеку и конец хода. На turn/interrupt сам
// завершает идущий ход «interrupted»; на закрытие ввода выходит с кодом 0 (held.ts). Действия над разговором: thread/turns/list отдаёт
// ходы страницами, thread/revert убирает ходы с названного: разговор идёт дальше новым куском, thread/compact/start ведёт ход сжатия сам,
// thread/sample отвечает сбоку, mcpServerStatus/list и hooks/list — списками теста. Команда жива от начала до итога — и после конца хода:
// thread/backgroundTerminals/list называет живые, terminate кончает названную. Порядок и формы уведомлений — записи пробы на настоящем
// Codex 0.177.4 (15–16 дек. 2026). Память разговора — куски <папка данных>/sessions/…/rollout-…-<тред>[_<кусок>].jsonl, первый появляется с первым
// ходом; копия и откат называют основание — кусок и сколько его байт им принадлежит (опыт 22 дек. 2026, Codex 0.179.0). По памяти thread/resume продолжает тред — как у настоящего, неизвестный тред — ошибка JSON-RPC.
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FakeHeld } from "./held.ts";
import { signal, until } from "./signal.ts";

/** Файл codex стенда: держатель, которому заказан процесс с этой командой, поднимает поддельный Codex. Самого файла нет. */
export const CODEX_BIN = "stand-codex";

type Turn = { id: string; status: string; items: Array<Record<string, unknown>> };
type Msg = { id?: number | string; method?: string; params?: any; result?: any; error?: { code: number; message: string } };
/** Счёт токенов вызова модели, как его называет thread/tokenUsage/updated (last). */
export type CodexUsage = { inputTokens: number; outputTokens: number; cachedInputTokens?: number; reasoningOutputTokens?: number };

/** Счёт последнего ответа по номеру треда: его помнит память разговора, а не процесс. */
const COUNTS = new Map<string, { total: { totalTokens: number }; last: object; modelContextWindow: number; turnId?: string }>();

/** Первая строка куска. */
type Head = { type: "session_meta"; payload: { id: string; history_base?: { thread_id: string; end_byte_offset: number } } };
/** Папка дня внутри папки данных. */
const DAY = join("sessions", "2026", "12", "16");
let made = 0;
/** Номер треда и куска: как у настоящего, растёт со временем. */
const nextId = () => `019b0000-0000-7000-8000-${String(++made).padStart(12, "0")}`;
const nameOf = (id: string, piece?: string) => `rollout-2026-12-16T00-00-00-${id}${piece ? `_${piece}` : ""}.jsonl`;

export class FakeCodex extends FakeHeld {
  /** запросы клиента по порядку: метод и параметры */
  requests: Array<{ method: string; params: any }> = [];
  /** уведомления клиента: initialized */
  notes: Array<{ method: string; params: any }> = [];
  /** принятые ходы и ввод посреди хода: параметры turn/start и turn/steer */
  turns: Array<{ threadId: string; input: Array<{ type: string; text?: string; url?: string }>; model?: string; effort?: string; clientUserMessageId?: string }> = [];
  steers: Array<{ threadId: string; expectedTurnId: string; input: Array<{ type: string; text?: string }> }> = [];
  /** свой тред: выдан thread/start или продолжен thread/resume */
  sid = "";
  /** идущий ход */
  turn: string | undefined;
  /** на turn/interrupt ход не завершается: процесс не отвечает на прерывание */
  noInterrupt = false;
  /** запрос turn/interrupt получает отказ: ход идёт дальше */
  refuseInterrupt = false;
  /** на turn/steer — ошибка: ход успел кончиться */
  noSteer = false;
  /** ход взят, а ни ответа на turn/start, ни turn/started ещё нет; startId — номер этого запроса */
  silentStart = false;
  startId: number | string = "";
  /** память сжимается перед ходом: ход начат, а сообщение человека в него ещё не легло */
  precompact = false;
  /** ход сжатия после отметки ещё идёт: кончает его тест — end() */
  longCompact = false;
  /** ответ на turn/steer ждёт answerSteer: Host успевает смениться раньше */
  slowSteer = false;
  private steered?: () => void;
  /** принятый ввод, которого модель ещё не видела */
  private unread: any[] = [];
  /** на thread/start второго треда — ошибка; на thread/compact/start — ошибка */
  noThread = false;
  noCompact = false;
  /** список ходов отказывает этими словами */
  failTurns = "";
  /** серверы инструментов и хуки, как их отдаёт Codex */
  servers: Array<Record<string, unknown>> = [];
  hooks: Array<Record<string, unknown>> = [];
  /** ответ на побочный вопрос */
  aside = "";
  private answers = new Map<string, (r: { result?: any; error?: Msg["error"] }) => void>();
  private seq = 0;
  private items = 0;
  /** живые команды: номер элемента → команда; их вывод кусками и ход, в котором каждая начата */
  private live = new Map<string, string>();
  private outputs = new Map<string, string>();
  private ranIn = new Map<string, string | undefined>();

  /** Увидит ли первый ход треда инструменты сервера, который поднимается ms: ход ждёт не дольше отсрочки из настроек треда, без неё — секунду,
   *  и до конца хода набор не меняется (опыт 23 дек. 2026 на Codex 0.179.0). */
  sees(ms: number): boolean {
    const opened = this.requests.findLast((r) => ["thread/start", "thread/resume", "thread/fork"].includes(r.method));
    return ms <= (opened?.params.config.mcp_optional_startup_grace_ms ?? 1000);
  }
  /** Сервер инструментов поднялся или отказал — через ms от начала. */
  toolServer(status: "ready" | "failed", ms: number, error: string | null = null): void {
    this.note("mcpServer/startupStatus/updated", { threadId: this.sid, name: "fleet", environmentId: null, status, durationMs: ms, error, failureReason: null });
  }

  /** Папка данных Codex — CODEX_HOME окружения процесса. */
  get dir(): string {
    return String(this.env.CODEX_HOME);
  }

  /** Куски треда: имена их файлов, голова — последний. */
  private pieces(id: string): string[] {
    mkdirSync(join(this.dir, DAY), { recursive: true });
    const own = readdirSync(join(this.dir, DAY)).filter((f) => f.includes(`-${id}.jsonl`) || f.includes(`-${id}_`));
    return own.sort((a, b) => Number(a.includes("_")) - Number(b.includes("_")) || (a < b ? -1 : 1));
  }

  private known(id: string): boolean {
    return this.pieces(id).length > 0;
  }

  /** Цепочка куска от начала разговора: ходы и где каждый кончается — кусок и байт. Нет куска или в нём меньше нужного — ошибка, как у настоящего. */
  private trail(file: string, upto = Infinity): Array<{ turn: Turn; piece: string; end: number }> {
    const buf = readFileSync(join(this.dir, DAY, file)), own: Array<{ turn: Turn; piece: string; end: number }> = [];
    if (upto !== Infinity && upto > buf.length) throw new Error("cutoff byte offset is past the source rollout");
    const [first, ...lines] = buf.toString("utf8").split("\n").filter(Boolean);
    const base = (JSON.parse(first!) as Head).payload.history_base;
    let end = Buffer.byteLength(first!) + 1;
    for (const l of lines) {
      end += Buffer.byteLength(l) + 1;
      if (end <= upto) own.push({ turn: JSON.parse(l) as Turn, piece: file.slice(-42, -6), end });
    }
    if (!base) return own;
    const under = readdirSync(join(this.dir, DAY)).find((f) => f.endsWith(`${base.thread_id}.jsonl`));
    if (!under) throw new Error(`invalid paginated history lineage for ${base.thread_id}: missing source rollout`);
    return [...this.trail(under, base.end_byte_offset), ...own];
  }

  /** Новый кусок: копия или разговор после отката — на первых ходах цепочки, которые к нему относятся. */
  private branch(name: string, id: string, on: Array<{ piece: string; end: number }>): void {
    const last = on.at(-1);
    this.lay(name, { type: "session_meta", payload: { id, ...(last ? { history_base: { thread_id: last.piece, end_byte_offset: last.end } } : {}) } }, []);
  }

  private lay(file: string, head: Head, turns: Turn[]): void {
    writeFileSync(join(this.dir, DAY, file), [head, ...turns].map((x, ordinal) => JSON.stringify({ ...x, ordinal }) + "\n").join(""));
  }

  /** Идёт ли ход. */
  get busy(): boolean {
    return this.turn !== undefined;
  }

  /** Запросы клиента с этим методом. */
  of(method: string): any[] {
    return this.requests.filter((r) => r.method === method).map((r) => r.params);
  }

  protected line(m: Msg): void {
    signal();
    // ответ клиента на запрос агента
    if (m.method === undefined) {
      const w = this.answers.get(String(m.id));
      this.answers.delete(String(m.id));
      w?.({ ...(m.error ? { error: m.error } : { result: m.result }) });
      return;
    }
    if (m.id === undefined) {
      // прерывание без номера запроса настоящий Codex не видит: это запрос, а не уведомление (схема app-server 0.177.4)
      this.notes.push({ method: m.method, params: m.params });
      return;
    }
    this.requests.push({ method: m.method, params: m.params });
    const p = m.params ?? {};
    if (m.method === "turn/interrupt" && this.refuseInterrupt) this.fail(m.id, -32600, "turn is not interruptible");
    else if (m.method === "turn/interrupt") {
      // настоящий Codex отвечает на запрос и завершает идущий ход статусом interrupted
      this.reply(m.id, {});
      // ход субагента — концом хода его треда: элемента о снятом клиентом субагенте нет, а его команды живут дальше (проба 23 дек. 2026, 0.179.0-2)
      if (p.threadId !== this.sid) this.note("turn/completed", { threadId: p.threadId, turn: { id: p.turnId, status: "interrupted" } });
      else if (this.turn !== undefined && p.turnId === this.turn && !this.noInterrupt) this.end("interrupted");
    } else if (m.method === "initialize") this.reply(m.id, { userAgent: "switchboard/0.177.4 (stand)", codexHome: this.dir, platformFamily: "unix", platformOs: "linux" });
    else if (m.method === "thread/start") {
      if (this.noThread && this.sid) return this.fail(m.id, -32603, "thread start failed");
      this.sid = nextId();
      this.reply(m.id, { thread: { id: this.sid, historyMode: p.historyMode ?? null, model: p.model ?? null } });
      this.note("thread/started", { thread: { id: this.sid } });
    } else if (m.method === "thread/resume") {
      if (!this.known(String(p.threadId))) return this.fail(m.id, -32600, `no rollout found for thread id ${p.threadId}`);
      try {
        this.mem(String(p.threadId));
      } catch (e) {
        return this.fail(m.id, -32600, (e as Error).message);
      }
      this.sid = String(p.threadId);
      this.reply(m.id, { thread: { id: this.sid } });
      // продолжив тред, Codex сам повторяет счёт его последнего ответа (дев-флот, 23 дек. 2026, 0.179.0)
      const count = COUNTS.get(this.sid);
      if (count) (this.total = count.total.totalTokens), this.note("thread/tokenUsage/updated", { threadId: this.sid, turnId: count.turnId, tokenUsage: count });
    } else if (m.method === "thread/fork") {
      if (!this.known(String(p.threadId))) return this.fail(m.id, -32600, `no rollout found for thread id ${p.threadId}`);
      this.sid = nextId();
      // ходы исходного копия берёт ссылкой, до места — по ход lastTurnId включительно
      const src = this.trail(this.pieces(String(p.threadId)).at(-1)!), at = p.lastTurnId ? src.findIndex((t) => t.turn.id === p.lastTurnId) : src.length - 1;
      this.branch(nameOf(this.sid), this.sid, src.slice(0, at + 1));
      this.reply(m.id, { thread: { id: this.sid, forkedFromId: p.threadId, turns: p.excludeTurns ? [] : this.mem(this.sid) } });
    } else if (m.method === "thread/settings/update") this.reply(m.id, {});
    else if (m.method === "thread/turns/list") {
      if (this.failTurns) return this.fail(m.id, -32600, this.failTurns);
      if (!this.known(String(p.threadId))) return this.fail(m.id, -32600, `thread ${p.threadId} is not materialized yet; thread/turns/list is unavailable before first user message`);
      // вид summary, он же по умолчанию: у хода — первое сообщение человека и последнее слово модели (проба 22 дек. 2026, codex 0.179.0)
      const brief = (t: Turn) => [t.items.find((i) => i.type === "userMessage"), t.items.findLast((i) => i.type === "agentMessage")].filter((i) => !!i);
      const all = this.mem(String(p.threadId)).map((t) => ({ ...t, items: p.itemsView === "notLoaded" ? [] : brief(t) }));
      this.page(m.id, p.sortDirection === "asc" ? all : all.reverse(), p);
    } else if (m.method === "thread/revert") {
      const id = String(p.threadId), turns = this.trail(this.pieces(id).at(-1)!), at = turns.findIndex((t) => t.turn.id === p.beforeTurnId);
      if (at < 0) return this.fail(m.id, -32600, `turn not found: ${p.beforeTurnId}`);
      this.branch(nameOf(id, nextId()), id, turns.slice(0, at));
      this.reply(m.id, { thread: { id: p.threadId } });
    } else if (m.method === "thread/compact/start") {
      if (this.noCompact) return this.fail(m.id, -32603, "compact failed");
      // настоящий Codex ведёт сжатие своим ходом: начало хода, элемент сжатия, конец хода (запись пробы 16 дек. 2026)
      this.reply(m.id, {});
      this.turn = randomUUID();
      const item = { type: "contextCompaction", id: randomUUID() };
      const turn = this.turn;
      this.edit(this.sid, (t) => t.push({ id: turn, status: "inProgress", items: [item] }));
      this.note("turn/started", { threadId: this.sid, turn: { id: this.turn, status: "inProgress" } });
      this.item("item/started", item);
      this.item("item/completed", item);
      if (!this.longCompact) this.end();
    } else if (m.method === "thread/sample") {
      const done = this.mem(String(p.threadId)).findLast((t) => t.status !== "inProgress");
      if (!done || done.id !== p.expectedTurnId) return this.fail(m.id, -32600, "sample source turn must be the latest finished turn");
      this.reply(m.id, { sourceTurnId: done.id, text: this.aside });
    } else if (m.method === "mcpServerStatus/list") this.reply(m.id, { data: this.servers, nextCursor: null });
    else if (m.method === "thread/backgroundTerminals/list") this.reply(m.id, { data: [...(p.threadId === this.sid ? this.live : (this.asides.get(p.threadId) ?? []))].map(([itemId, command]) => ({ itemId, processId: `p-${itemId}`, command, cwd: this.cwd, osPid: null })), nextCursor: null });
    else if (m.method === "thread/backgroundTerminals/terminate") {
      const his = this.asides.get(p.threadId), own = his && [...his.keys()].find((id) => `p-${id}` === p.processId);
      if (own) return void (his.delete(own), this.reply(m.id, { terminated: true }));
      const hit = [...this.live].find(([itemId]) => `p-${itemId}` === p.processId);
      if (!hit) return this.fail(m.id, -32600, "invalid background terminal process id");
      // настоящий Codex сначала отвечает, потом кончает элемент команды: статус failed, код −1 (запись пробы 16 дек. 2026)
      this.reply(m.id, { terminated: true });
      this.ran(hit[0], hit[1], this.outputs.get(hit[0]) ?? "", -1);
    } else if (m.method === "hooks/list") this.reply(m.id, { data: [{ cwd: this.cwd, hooks: this.hooks, warnings: [], errors: [] }] });
    else if (m.method === "turn/start") {
      this.turns.push(p);
      this.turn = randomUUID();
      // память треда — с первого хода
      const turn = this.turn;
      this.edit(this.sid, (t) => t.push({ id: turn, status: "inProgress", items: this.precompact ? [] : [this.user(p)] }));
      this.startId = m.id;
      if (this.silentStart) return;
      this.reply(m.id, { turn: { id: this.turn, status: "inProgress", items: [], error: null } });
      this.note("turn/started", { threadId: this.sid, turn: { id: this.turn, status: "inProgress" } });
    } else if (m.method === "turn/steer") {
      const id = m.id;
      const answer = () => {
        // ход сжатия ввода не берёт (отказ non_steerable_compact настоящей программы, 0.179.0-2)
        if (this.noSteer || this.turn === undefined || p.expectedTurnId !== this.turn || this.mem(this.sid).at(-1)?.items.some((i) => (i as { type?: string }).type === "contextCompaction")) return this.fail(id, -32600, "no active turn to steer");
        this.steers.push(p);
        this.unread.push(p);
        this.reply(id, { turnId: this.turn });
      };
      if (this.slowSteer) this.steered = answer;
      else answer();
    } else this.fail(m.id, -32601, `Method not found: ${m.method}`);
  }

  /** Ответить на придержанный turn/steer. */
  answerSteer(): void {
    this.slowSteer = false;
    this.steered?.();
  }

  /** Ходы треда — из его памяти: у хода сообщения человека с номерами клиента и ответы. Памяти нет — ходов нет. */
  mem(id: string): Turn[] {
    const head = this.pieces(id).at(-1);
    return head ? this.trail(head).map((t) => t.turn) : [];
  }

  /** Правка памяти треда — его головы: строка на ход, прежних кусков она не касается. */
  private edit(id: string, fn: (turns: Turn[]) => void): void {
    const file = this.pieces(id).at(-1) ?? nameOf(id), piece = file.slice(-42, -6), all = this.known(id) ? this.trail(file) : [];
    const head: Head = this.known(id) ? (JSON.parse(readFileSync(join(this.dir, DAY, file), "utf8").split("\n")[0]!) as Head) : { type: "session_meta", payload: { id } };
    const own = all.filter((t) => t.piece === piece).map((t) => t.turn);
    fn(own);
    this.lay(file, head, own);
  }

  /** Сообщение человека элементом хода: номер клиента — как его прислал клиент. */
  private user(p: { input?: Array<{ text?: string }>; clientUserMessageId?: string }): Record<string, unknown> {
    return { type: "userMessage", id: randomUUID(), clientId: p.clientUserMessageId ?? null, content: (p.input ?? []).filter((b) => b.text !== undefined).map((b) => ({ type: "text", text: b.text })) };
  }

  private reply(id: number | string, result: unknown): void {
    this.write({ id, result });
  }

  /** Страница списка: не больше двух строк, сколько ни проси, — дальше по курсору. */
  private page(id: number | string, all: unknown[], p: { cursor?: string; limit?: number }): void {
    const from = Number(p.cursor ?? 0), to = from + Math.min(p.limit ?? 2, 2);
    this.reply(id, { data: all.slice(from, to), nextCursor: to < all.length ? String(to) : null, backwardsCursor: null });
  }

  /** Отказ на запрос хода, на который процесс молчал. */
  refuseStart(why: string): void {
    this.turn = undefined;
    this.fail(this.startId, -32000, why);
  }
  private fail(id: number | string, code: number, message: string): void {
    this.write({ id, error: { code, message } });
  }

  private note(method: string, params: Record<string, unknown>): void {
    this.write({ method, params, emittedAtMs: 0 });
  }

  private item(method: "item/started" | "item/completed", item: Record<string, unknown>): void {
    this.note(method, { item, threadId: this.sid, turnId: this.turn });
  }

  /** Следующий запрос к модели: принятый посреди хода ввод — в нём, об этом — элемент хода (проба 1 янв. 2027, 0.179.0-2). */
  read(): void {
    for (const p of this.unread.splice(0)) {
      const item = this.user(p);
      this.edit(this.sid, (t) => t.at(-1)!.items.push(item));
      this.item("item/started", item);
      this.item("item/completed", item);
    }
  }

  /** Ответ модели: элемент сообщения — началом, кусками и концом. */
  say(text: string): void {
    this.read();
    const id = `msg_${++this.items}`;
    this.item("item/started", { type: "agentMessage", id, text: "" });
    this.note("item/agentMessage/delta", { threadId: this.sid, turnId: this.turn, itemId: id, delta: text });
    this.item("item/completed", { type: "agentMessage", id, text });
    this.edit(this.sid, (t) => t.at(-1)?.items.push({ type: "agentMessage", id, text }));
  }

  /** Рассуждение: кусок сводки и конец элемента. Сводка — только если ход её попросил: иначе элемент пуст, как у настоящего Codex. */
  think(text: string): void {
    const id = `rs_${++this.items}`, asked = this.of("turn/start").at(-1)?.summary ?? "none";
    this.item("item/started", { type: "reasoning", id, summary: [], content: [] });
    if (asked === "none") return this.item("item/completed", { type: "reasoning", id, summary: [], content: [] });
    this.note("item/reasoning/summaryTextDelta", { threadId: this.sid, turnId: this.turn, itemId: id, delta: text, summaryIndex: 0 });
    this.item("item/completed", { type: "reasoning", id, summary: [text], content: [] });
  }

  /** идущие команды субагентов: тред → команды */
  readonly asides = new Map<string, Map<string, string>>();
  /** Субагент: запуск и конец — элементы хода главного, свой ход — события его треда (запись пробы 22 дек. 2026, 0.179.0-2). */
  helper(call: string, thread: string, name: string) {
    const aside = (method: string, p: Record<string, unknown>) => this.note(method, { ...p, threadId: thread, turnId: `turn-${thread}` });
    const activity = (id: string, kind: string) => { for (const m of ["item/started", "item/completed"] as const) this.item(m, { type: "subAgentActivity", id, kind, agentThreadId: thread, agentPath: `/root/${name}`, model: kind === "started" ? "gpt-6-luna" : null }); };
    activity(call, "started");
    this.note("turn/started", { threadId: thread, turn: { id: `turn-${thread}`, status: "inProgress" } });
    const his = new Map<string, string>();
    this.asides.set(thread, his);
    let total = 0;
    return {
      say: (text: string) => aside("item/completed", { item: { type: "agentMessage", id: `msg-${thread}`, text } }),
      run: (id: string, command: string, output: string) => { for (const method of ["item/started", "item/completed"]) aside(method, { item: { type: "commandExecution", id, command, commandActions: [], status: method === "item/started" ? "inProgress" : "completed", ...(method === "item/completed" ? { aggregatedOutput: output, exitCode: 0 } : {}) } }); },
      began: (id: string, command: string) => (his.set(id, command), aside("item/started", { item: { type: "commandExecution", id, command, commandActions: [], status: "inProgress" } })),
      ended: (id: string, command: string, output: string) => (his.delete(id), aside("item/completed", { item: { type: "commandExecution", id, command, commandActions: [], status: "completed", aggregatedOutput: output, exitCode: 0 } })),
      usage: (u: CodexUsage) => aside("thread/tokenUsage/updated", { tokenUsage: { last: { ...u, totalTokens: u.inputTokens + u.outputTokens }, total: { totalTokens: (total += u.inputTokens + u.outputTokens) } } }),
      end: () => (aside("turn/completed", { turn: { status: "completed" } }), activity(`subagent-completed-${thread}`, "completed")),
    };
  }

  /** Команда начата: жива, пока не кончена, — и после конца хода. Событие несёт номер её хода. */
  run(id: string, command: string): void {
    this.live.set(id, command);
    this.ranIn.set(id, this.turn);
    this.item("item/started", { type: "commandExecution", id, command, cwd: this.cwd, processId: `p-${id}`, status: "inProgress", aggregatedOutput: null, exitCode: null });
  }

  /** Кусок вывода идущей команды. */
  printed(id: string, delta: string): void {
    this.outputs.set(id, (this.outputs.get(id) ?? "") + delta);
    this.note("item/commandExecution/outputDelta", { threadId: this.sid, turnId: this.ranIn.get(id), itemId: id, delta });
  }

  /** Итог команды: вывод и код выхода; declined — её отклонил человек. */
  ran(id: string, command: string, output: string, exitCode = 0, status = exitCode === 0 ? "completed" : "failed"): void {
    const turnId = this.ranIn.get(id) ?? this.turn;
    this.live.delete(id);
    this.note("item/completed", { item: { type: "commandExecution", id, command, cwd: this.cwd, status, aggregatedOutput: output, exitCode }, threadId: this.sid, turnId });
  }

  /** Модель посмотрела картинку: в элементе только путь файла. */
  view(id: string, path: string): void {
    this.item("item/started", { type: "imageView", id, path });
    this.item("item/completed", { type: "imageView", id, path });
  }

  /** Вызов инструмента сервера: начало и итог одним разом. */
  mcp(id: string, server: string, tool: string, args: Record<string, unknown>, text: string, error?: string): void {
    this.item("item/started", { type: "mcpToolCall", id, server, tool, arguments: args, status: "inProgress", result: null, error: null });
    this.item("item/completed", { type: "mcpToolCall", id, server, tool, arguments: args, status: error ? "failed" : "completed", result: error ? null : { content: [{ type: "text", text }] }, error: error ? { message: error } : null });
  }

  /** Счёт токенов последнего вызова модели. */
  /** счёт треда: растёт с каждым вызовом */
  private total = 0;
  usage(u: CodexUsage): void {
    const last = { totalTokens: u.inputTokens + u.outputTokens, inputTokens: u.inputTokens, cachedInputTokens: u.cachedInputTokens ?? 0, cacheWriteInputTokens: 0, outputTokens: u.outputTokens, reasoningOutputTokens: u.reasoningOutputTokens ?? 0 };
    this.total += last.totalTokens;
    const tokenUsage = { total: { ...last, totalTokens: this.total }, last, modelContextWindow: 258_400 };
    COUNTS.set(this.sid, { ...tokenUsage, turnId: this.turn });
    this.note("thread/tokenUsage/updated", { threadId: this.sid, turnId: this.turn, tokenUsage });
  }

  /** Конец хода: статус и, у сбоя, слова ошибки. */
  end(status: "completed" | "interrupted" | "failed" = "completed", error?: string): void {
    if (this.turn === undefined) throw new Error(`${this.id}: хода нет — завершать нечего`);
    // прерванный ход непрочитанное теряет, прочий без ответа на него не кончается
    status === "interrupted" ? (this.unread = []) : this.read();
    const id = this.turn;
    this.turn = undefined;
    this.edit(this.sid, (t) => { const kept = t.find((x) => x.id === id); if (kept) kept.status = status; });
    this.note("turn/completed", { threadId: this.sid, turn: { id, status, items: [], error: error ? { message: error } : null } });
  }

  private request(method: string, params: Record<string, unknown>): Promise<any> {
    const id = `cx-${++this.seq}`;
    return new Promise((resolve) => {
      this.answers.set(id, (r) => resolve(r.error ? { error: r.error } : r.result));
      this.write({ id, method, params: { threadId: this.sid, turnId: this.turn, ...params } });
    });
  }

  /** Вопрос о разрешении команды: ответ клиента — решение. */
  askCommand(itemId: string, command: string): Promise<any> {
    return this.request("item/commandExecution/requestApproval", { itemId, command, cwd: this.cwd, startedAtMs: 0 });
  }

  /** Правка файлов начата и ждёт разрешения: вопрос называет только её номер. */
  askPatch(itemId: string, paths: string[], reason?: string): Promise<any> {
    this.item("item/started", { type: "fileChange", id: itemId, status: "inProgress", changes: paths.map((path) => ({ path, kind: { type: "update" }, diff: "@@" })) });
    return this.request("item/fileChange/requestApproval", { itemId, startedAtMs: 0, ...(reason ? { reason } : {}) });
  }

  /** Вопрос модели человеку. */
  askUser(itemId: string, questions: Array<{ id: string; header: string; question: string; options?: Array<{ label: string; description: string }> }>): Promise<any> {
    return this.request("item/tool/requestUserInput", { itemId, questions, isBlocking: true });
  }

  /** Вопрос о разрешении вызова инструмента сервера: Codex задаёт его формой сервера с пометкой (запись пробы 16 дек. 2026). */
  askMcp(server: string, tool: string, params: Record<string, unknown>): Promise<any> {
    return this.request("mcpServer/elicitation/request", { serverName: server, mode: "form", _meta: { codex_approval_kind: "mcp_tool_call", persist: ["session", "always"], tool_name: tool, tool_params: params }, message: `Allow the ${server} MCP server to run tool "${tool}"?`, requestedSchema: { type: "object", properties: {} } });
  }

  /** Барьер: запрос агента, которого клиент не знает, — тем же путём, что события процесса; пришёл отказ — клиент разобрал всё, что было до него. */
  async settle(): Promise<void> {
    const id = `mark-${++this.seq}`;
    let back = false;
    this.answers.set(id, () => void (back = true));
    this.write({ id, method: "_stand/mark", params: {} });
    await until(() => back, `метка ${this.id}`);
  }
}
