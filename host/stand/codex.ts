// Поддельный Codex: агент OpenAI в режиме сервера приложения (`codex app-server` — JSON-RPC строками, без поля jsonrpc в ответах) у
// поддельного держателя. Сам отвечает на initialize, thread/start, thread/resume, thread/settings/update, turn/start, turn/steer; ход ведёт
// тест: куски ответа, рассуждение, вызовы инструментов и их итоги, счёт токенов, вопросы человеку и конец хода. На turn/interrupt сам
// завершает идущий ход «interrupted»; на закрытие ввода выходит с кодом 0 (held.ts). Действия над разговором: thread/turns/list отдаёт
// ходы страницами, thread/revert убирает ходы с названного, thread/compact/start ведёт ход сжатия сам,
// thread/sample отвечает сбоку, mcpServerStatus/list и hooks/list — списками теста. Команда жива от начала до итога — и после конца хода:
// thread/backgroundTerminals/list называет живые, terminate кончает названную. Порядок и формы уведомлений — записи пробы на настоящем
// Codex 0.177.4 (15–16 дек. 2026). Память разговора — файл хода <папка данных>/sessions/…/rollout-…-<тред>.jsonl: появляется с первым ходом,
// по ней thread/resume продолжает тред — как у настоящего, неизвестный тред — ошибка JSON-RPC.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FakeHeld } from "./held.ts";
import { signal, until } from "./signal.ts";

/** Файл codex стенда: держатель, которому заказан процесс с этой командой, поднимает поддельный Codex. Самого файла нет. */
export const CODEX_BIN = "stand-codex";

type Turn = { id: string; status: string; items: Array<Record<string, unknown>> };
type Msg = { id?: number | string; method?: string; params?: any; result?: any; error?: { code: number; message: string } };
/** Счёт токенов вызова модели, как его называет thread/tokenUsage/updated (last). */
export type CodexUsage = { inputTokens: number; outputTokens: number; cachedInputTokens?: number; reasoningOutputTokens?: number };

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
  /** ход взят, а ни ответа на turn/start, ни turn/started ещё нет */
  silentStart = false;
  /** память сжимается перед ходом: ход начат, а сообщение человека в него ещё не легло */
  precompact = false;
  /** на thread/start второго треда — ошибка; на thread/compact/start — ошибка */
  noThread = false;
  noCompact = false;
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

  /** Папка данных Codex — CODEX_HOME окружения процесса. */
  get dir(): string {
    return String(this.env.CODEX_HOME);
  }

  /** Файл памяти треда. */
  rollout(id: string): string {
    return join(this.dir, "sessions", "2026", "12", "16", `rollout-2026-12-16T00-00-00-${id}.jsonl`);
  }

  private known(id: string): boolean {
    const root = join(this.dir, "sessions");
    return existsSync(root) && readdirSync(root, { recursive: true }).some((f) => String(f).endsWith(`${id}.jsonl`));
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
      if (this.turn !== undefined && p.turnId === this.turn && !this.noInterrupt) this.end("interrupted");
    } else if (m.method === "initialize") this.reply(m.id, { userAgent: "switchboard/0.177.4 (stand)", codexHome: this.dir, platformFamily: "unix", platformOs: "linux" });
    else if (m.method === "thread/start") {
      if (this.noThread && this.sid) return this.fail(m.id, -32603, "thread start failed");
      this.sid = randomUUID();
      this.reply(m.id, { thread: { id: this.sid, historyMode: p.historyMode ?? null, model: p.model ?? null } });
      this.note("thread/started", { thread: { id: this.sid } });
    } else if (m.method === "thread/resume") {
      if (!this.known(String(p.threadId))) return this.fail(m.id, -32600, `no rollout found for thread id ${p.threadId}`);
      this.sid = String(p.threadId);
      this.reply(m.id, { thread: { id: this.sid } });
    } else if (m.method === "thread/fork") {
      if (!this.known(String(p.threadId))) return this.fail(m.id, -32600, `no rollout found for thread id ${p.threadId}`);
      this.sid = randomUUID();
      // память копии — её собственный файл хода: ходы исходного, до места — по ход lastTurnId включительно
      const src = this.mem(String(p.threadId)), at = p.lastTurnId ? src.findIndex((t) => t.id === p.lastTurnId) : src.length - 1;
      this.keep(this.sid, src.slice(0, at + 1));
      this.reply(m.id, { thread: { id: this.sid, forkedFromId: p.threadId, turns: p.excludeTurns ? [] : this.mem(this.sid) } });
    } else if (m.method === "thread/settings/update") this.reply(m.id, {});
    else if (m.method === "thread/turns/list") {
      // вид summary, он же по умолчанию: у хода — первое сообщение человека и последнее слово модели (проба 22 дек. 2026, codex 0.179.0)
      const brief = (t: Turn) => [t.items.find((i) => i.type === "userMessage"), t.items.findLast((i) => i.type === "agentMessage")].filter((i) => !!i);
      const all = this.mem(String(p.threadId)).map((t) => ({ ...t, items: p.itemsView === "notLoaded" ? [] : brief(t) }));
      this.page(m.id, p.sortDirection === "asc" ? all : all.reverse(), p);
    } else if (m.method === "thread/revert") {
      const turns = this.mem(String(p.threadId)), at = turns.findIndex((t) => t.id === p.beforeTurnId);
      if (at < 0) return this.fail(m.id, -32600, `turn not found: ${p.beforeTurnId}`);
      this.keep(String(p.threadId), turns.slice(0, at));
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
      this.end();
    } else if (m.method === "thread/sample") {
      const done = this.mem(String(p.threadId)).findLast((t) => t.status !== "inProgress");
      if (!done || done.id !== p.expectedTurnId) return this.fail(m.id, -32600, "sample source turn must be the latest finished turn");
      this.reply(m.id, { sourceTurnId: done.id, text: this.aside });
    } else if (m.method === "mcpServerStatus/list") this.reply(m.id, { data: this.servers, nextCursor: null });
    else if (m.method === "thread/backgroundTerminals/list") this.reply(m.id, { data: [...this.live].map(([itemId, command]) => ({ itemId, processId: `p-${itemId}`, command, cwd: this.cwd, osPid: null })), nextCursor: null });
    else if (m.method === "thread/backgroundTerminals/terminate") {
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
      if (this.silentStart) return;
      this.reply(m.id, { turn: { id: this.turn, status: "inProgress", items: [], error: null } });
      this.note("turn/started", { threadId: this.sid, turn: { id: this.turn, status: "inProgress" } });
    } else if (m.method === "turn/steer") {
      if (this.noSteer || this.turn === undefined || p.expectedTurnId !== this.turn) return this.fail(m.id, -32600, "no active turn to steer");
      this.steers.push(p);
      this.edit(this.sid, (t) => t.at(-1)!.items.push(this.user(p)));
      this.reply(m.id, { turnId: this.turn });
    } else this.fail(m.id, -32601, `Method not found: ${m.method}`);
  }

  /** Ходы треда — из его файла памяти: у хода сообщения человека с номерами клиента и ответы. Файла нет — ходов нет. */
  mem(id: string): Turn[] {
    const file = this.rollout(id);
    return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Turn) : [];
  }

  /** Память треда — файлом: строка на ход. */
  private keep(id: string, turns: Turn[]): void {
    mkdirSync(join(this.rollout(id), ".."), { recursive: true });
    writeFileSync(this.rollout(id), turns.map((t) => JSON.stringify(t) + "\n").join(""));
  }

  /** Правка памяти треда. */
  private edit(id: string, fn: (turns: Turn[]) => void): void {
    const turns = this.mem(id);
    fn(turns);
    this.keep(id, turns);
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

  private fail(id: number | string, code: number, message: string): void {
    this.write({ id, error: { code, message } });
  }

  private note(method: string, params: Record<string, unknown>): void {
    this.write({ method, params, emittedAtMs: 0 });
  }

  private item(method: "item/started" | "item/completed", item: Record<string, unknown>): void {
    this.note(method, { item, threadId: this.sid, turnId: this.turn });
  }

  /** Ответ модели: элемент сообщения — началом, кусками и концом. */
  say(text: string): void {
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

  /** Субагент: запуск и конец — элементы хода главного, свой ход — события его треда (запись пробы 22 дек. 2026, 0.179.0-2). */
  helper(call: string, thread: string, name: string) {
    const aside = (method: string, p: Record<string, unknown>) => this.note(method, { ...p, threadId: thread, turnId: `turn-${thread}` });
    const activity = (id: string, kind: string) => { for (const m of ["item/started", "item/completed"] as const) this.item(m, { type: "subAgentActivity", id, kind, agentThreadId: thread, agentPath: `/root/${name}`, model: kind === "started" ? "gpt-5.5" : null }); };
    activity(call, "started");
    return {
      say: (text: string) => aside("item/completed", { item: { type: "agentMessage", id: `msg-${thread}`, text } }),
      run: (id: string, command: string, output: string) => { for (const method of ["item/started", "item/completed"]) aside(method, { item: { type: "commandExecution", id, command, commandActions: [], status: method === "item/started" ? "inProgress" : "completed", ...(method === "item/completed" ? { aggregatedOutput: output, exitCode: 0 } : {}) } }); },
      usage: (u: CodexUsage) => aside("thread/tokenUsage/updated", { tokenUsage: { last: { ...u, totalTokens: u.inputTokens + u.outputTokens } } }),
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
  usage(u: CodexUsage): void {
    const last = { totalTokens: u.inputTokens + u.outputTokens, inputTokens: u.inputTokens, cachedInputTokens: u.cachedInputTokens ?? 0, cacheWriteInputTokens: 0, outputTokens: u.outputTokens, reasoningOutputTokens: u.reasoningOutputTokens ?? 0 };
    this.note("thread/tokenUsage/updated", { threadId: this.sid, turnId: this.turn, tokenUsage: { total: last, last, modelContextWindow: 258_400 } });
  }

  /** Конец хода: статус и, у сбоя, слова ошибки. */
  end(status: "completed" | "interrupted" | "failed" = "completed", error?: string): void {
    if (this.turn === undefined) throw new Error(`${this.id}: хода нет — завершать нечего`);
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
