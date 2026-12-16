// Поддельный Codex: агент OpenAI в режиме сервера приложения (`codex app-server` — JSON-RPC строками, без поля jsonrpc в ответах) у
// поддельного держателя. Сам отвечает на initialize, thread/start, thread/resume, thread/settings/update, turn/start, turn/steer; ход ведёт
// тест: куски ответа, рассуждение, вызовы инструментов и их итоги, счёт токенов, вопросы человеку и конец хода. На turn/interrupt сам
// завершает идущий ход «interrupted»; на закрытие ввода выходит с кодом 0 (held.ts). Порядок и формы уведомлений — записи пробы на настоящем
// Codex 0.177.4 (15–16 дек. 2026). Память разговора — файл хода <папка данных>/sessions/…/rollout-…-<тред>.jsonl: появляется с первым ходом,
// по ней thread/resume продолжает тред — как у настоящего, неизвестный тред — ошибка JSON-RPC.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FakeHeld } from "./held.ts";
import { signal, until } from "./signal.ts";

/** Файл codex стенда: держатель, которому заказан процесс с этой командой, поднимает поддельный Codex. Самого файла нет. */
export const CODEX_BIN = "stand-codex";

type Msg = { id?: number | string; method?: string; params?: any; result?: any; error?: { code: number; message: string } };
/** Счёт токенов вызова модели, как его называет thread/tokenUsage/updated (last). */
export type CodexUsage = { inputTokens: number; outputTokens: number; cachedInputTokens?: number };

export class FakeCodex extends FakeHeld {
  /** запросы клиента по порядку: метод и параметры */
  requests: Array<{ method: string; params: any }> = [];
  /** уведомления клиента: initialized, turn/interrupt */
  notes: Array<{ method: string; params: any }> = [];
  /** принятые ходы и ввод посреди хода: параметры turn/start и turn/steer */
  turns: Array<{ threadId: string; input: Array<{ type: string; text?: string; url?: string }>; model?: string }> = [];
  steers: Array<{ threadId: string; expectedTurnId: string; input: Array<{ type: string; text?: string }> }> = [];
  /** свой тред: выдан thread/start или продолжен thread/resume */
  sid = "";
  /** идущий ход */
  turn: string | undefined;
  /** на turn/interrupt ход не завершается: процесс не отвечает на прерывание */
  noInterrupt = false;
  /** на turn/steer — ошибка: ход успел кончиться */
  noSteer = false;
  private answers = new Map<string, (r: { result?: any; error?: Msg["error"] }) => void>();
  private seq = 0;
  private items = 0;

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
      this.notes.push({ method: m.method, params: m.params });
      // настоящий Codex на прерывание завершает идущий ход статусом interrupted
      if (m.method === "turn/interrupt" && this.turn !== undefined && m.params?.turnId === this.turn && !this.noInterrupt) this.end("interrupted");
      return;
    }
    this.requests.push({ method: m.method, params: m.params });
    const p = m.params ?? {};
    if (m.method === "initialize") this.reply(m.id, { userAgent: "switchboard/0.177.4 (stand)", codexHome: this.dir, platformFamily: "unix", platformOs: "linux" });
    else if (m.method === "thread/start") {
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
      // память копии — её собственный файл хода
      mkdirSync(join(this.rollout(this.sid), ".."), { recursive: true });
      writeFileSync(this.rollout(this.sid), "");
      this.reply(m.id, { thread: { id: this.sid, forkedFromId: p.threadId } });
    } else if (m.method === "thread/settings/update") this.reply(m.id, {});
    else if (m.method === "turn/start") {
      this.turns.push(p);
      this.turn = randomUUID();
      // память треда — с первого хода
      mkdirSync(join(this.rollout(this.sid), ".."), { recursive: true });
      writeFileSync(this.rollout(String(p.threadId)), "");
      this.reply(m.id, { turn: { id: this.turn, status: "inProgress", items: [], error: null } });
      this.note("turn/started", { threadId: this.sid, turn: { id: this.turn, status: "inProgress" } });
    } else if (m.method === "turn/steer") {
      if (this.noSteer || this.turn === undefined || p.expectedTurnId !== this.turn) return this.fail(m.id, -32600, "no active turn to steer");
      this.steers.push(p);
      this.reply(m.id, { turnId: this.turn });
    } else this.fail(m.id, -32601, `Method not found: ${m.method}`);
  }

  private reply(id: number | string, result: unknown): void {
    this.write({ id, result });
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
  }

  /** Рассуждение: кусок сводки и конец элемента. */
  think(text: string): void {
    const id = `rs_${++this.items}`;
    this.item("item/started", { type: "reasoning", id, summary: [], content: [] });
    this.note("item/reasoning/summaryTextDelta", { threadId: this.sid, turnId: this.turn, itemId: id, delta: text, summaryIndex: 0 });
    this.item("item/completed", { type: "reasoning", id, summary: [text], content: [] });
  }

  /** Команда начата. */
  run(id: string, command: string): void {
    this.item("item/started", { type: "commandExecution", id, command, cwd: this.cwd, status: "inProgress", aggregatedOutput: null, exitCode: null });
  }

  /** Итог команды: вывод и код выхода; declined — её отклонил человек. */
  ran(id: string, command: string, output: string, exitCode = 0, status = exitCode === 0 ? "completed" : "failed"): void {
    this.item("item/completed", { type: "commandExecution", id, command, cwd: this.cwd, status, aggregatedOutput: output, exitCode });
  }

  /** Вызов инструмента сервера: начало и итог одним разом. */
  mcp(id: string, server: string, tool: string, args: Record<string, unknown>, text: string, error?: string): void {
    this.item("item/started", { type: "mcpToolCall", id, server, tool, arguments: args, status: "inProgress", result: null, error: null });
    this.item("item/completed", { type: "mcpToolCall", id, server, tool, arguments: args, status: error ? "failed" : "completed", result: error ? null : { content: [{ type: "text", text }] }, error: error ? { message: error } : null });
  }

  /** Счёт токенов последнего вызова модели. */
  usage(u: CodexUsage): void {
    const last = { totalTokens: u.inputTokens + u.outputTokens, inputTokens: u.inputTokens, cachedInputTokens: u.cachedInputTokens ?? 0, cacheWriteInputTokens: 0, outputTokens: u.outputTokens, reasoningOutputTokens: 0 };
    this.note("thread/tokenUsage/updated", { threadId: this.sid, turnId: this.turn, tokenUsage: { total: last, last, modelContextWindow: 258_400 } });
  }

  /** Конец хода: статус и, у сбоя, слова ошибки. */
  end(status: "completed" | "interrupted" | "failed" = "completed", error?: string): void {
    if (this.turn === undefined) throw new Error(`${this.id}: хода нет — завершать нечего`);
    const id = this.turn;
    this.turn = undefined;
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
