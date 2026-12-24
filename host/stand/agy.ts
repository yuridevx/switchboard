// Поддельный agy: агент Google Antigravity в режиме сервера ACP (JSON-RPC 2.0, по одному JSON на строку) у поддельного держателя.
// Сам отвечает на initialize, session/new, session/fork, session/close, session/resume, session/set_model; ход ведёт тест: куски ответа, вызовы инструментов, их итоги,
// вопрос о разрешении и конец хода. На session/cancel сам завершает идущий ход «cancelled»; на закрытие ввода выходит с кодом 0 (held.ts).
// Память разговора — файл <папка данных>/antigravity-cli/conversations/<номер>.db: появляется с первым ходом, по ней session/resume
// продолжает разговор — как у настоящего, неизвестный разговор — ошибка JSON-RPC.
import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FakeHeld } from "./held.ts";
import { signal, until } from "./signal.ts";

/** Файл agy стенда: держатель, которому заказан процесс с этой командой, поднимает поддельный agy. Самого файла нет. */
export const AGY_BIN = "stand-agy";

type Msg = { jsonrpc?: string; id?: number | string; method?: string; params?: any; result?: any; error?: { code: number; message: string } };
/** Счёт токенов хода, как его называет ACP. */
export type AgyUsage = { inputTokens: number; outputTokens: number; cachedReadTokens?: number; cachedWriteTokens?: number; thoughtTokens?: number };

export class FakeAgy extends FakeHeld {
  /** версия, которую agy называет в ответе на initialize */
  version = "1.13.3";
  /** запросы клиента по порядку: метод и параметры */
  requests: Array<{ method: string; params: any }> = [];
  /** уведомления клиента: session/cancel */
  notes: Array<{ method: string; params: any }> = [];
  /** принятые ходы: параметры session/prompt */
  prompts: Array<{ sessionId: string; prompt: Array<{ type: string; text?: string }> }> = [];
  /** ссылки-номера сообщений флота принятых ходов, по порядку prompts: имя и адрес из первого блока, как их покажет agy; блока нет — пусто */
  links: string[] = [];
  /** ходы (места в prompts), где модель сказала слово */
  private spoke = new Set<number>();
  /** ходы, в которых работал субагент */
  private helped = new Map<number, string>();
  /** свой разговор: выдан session/new или продолжен session/resume */
  sid = "";
  /** счёт токенов хода, который кончил следующий session/prompt */
  cutUsage: AgyUsage | undefined;
  /** ответ на session/prompt, который сменил следующий, процесс задерживает: он уходит по releaseCut() */
  holdCut = false;
  private heldCut: Array<number | string> = [];
  /** на session/cancel ход не завершается: процесс не отвечает на прерывание */
  noCancel = false;
  /** номер идущего session/prompt: ответ на него — конец хода */
  private turn: number | string | undefined;
  /** на session/set_model процесс молчит: ответы — по releaseModel() */
  holdModel = false;
  private heldModel: Array<number | string> = [];
  /** session/new отвечает отказом с этими словами */
  failNew = "";
  /** на session/close процесс молчит */
  silentClose = false;
  /** на session/new процесс молчит, как настоящий в ожидании серверов инструментов: ответ — по releaseNew() */
  holdNew = false;
  private heldNew: Array<number | string> = [];
  /** рычаг: ответ на просьбу открыть разговор отдаёт тест — настоящий agy открывает его секундами */
  opening?: (answer: () => void) => void;
  private answers = new Map<string, (r: { result?: any; error?: Msg["error"] }) => void>();
  private seq = 0;

  /** Папка данных agy — из аргумента --gemini-dir. */
  get dir(): string {
    return this.args[this.args.indexOf("--gemini-dir") + 1]!;
  }

  /** Файл памяти разговора. */
  conversation(id: string): string {
    return join(this.dir, "antigravity-cli", "conversations", `${id}.db`);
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
      // настоящий agy на прерывание завершает идущий session/prompt причиной cancelled
      if (m.method === "session/cancel" && this.turn !== undefined && !this.noCancel) this.end("cancelled");
      return;
    }
    this.requests.push({ method: m.method, params: m.params });
    const p = m.params ?? {};
    if (m.method === "initialize") this.reply(m.id, { protocolVersion: 1, agentInfo: { name: "antigravity", version: this.version }, agentCapabilities: { loadSession: true } });
    else if (m.method === "session/new" && this.failNew) this.fail(m.id, -32603, this.failNew);
    else if (m.method === "session/close" && this.silentClose) return;
    else if (m.method === "session/new") {
      this.sid = randomUUID();
      this.holdNew ? void this.heldNew.push(m.id) : this.opened(() => this.reply(m.id!, { sessionId: this.sid }));
    } else if (m.method === "session/resume") {
      if (!existsSync(this.conversation(String(p.sessionId)))) return this.fail(m.id, -32603, `Failed to read session ${p.sessionId}: conversation not found`);
      this.sid = String(p.sessionId);
      this.opened(() => this.reply(m.id!, {}));
    } else if (m.method === "session/fork") {
      // копия: новый разговор с памятью исходного; исходный жив
      if (!existsSync(this.conversation(String(p.sessionId)))) return this.fail(m.id, -32603, `Failed to fork session ${p.sessionId}: conversation not found`);
      this.sid = randomUUID();
      copyFileSync(this.conversation(String(p.sessionId)), this.conversation(this.sid));
      this.reply(m.id, { sessionId: this.sid });
    } else if (m.method === "session/load") {
      // перечитывание: прошлое разговора — событиями, как у настоящего agy; ответ — после них
      let i = 0;
      for (const [n, p0] of this.prompts.entries()) {
        if ((p0 as { sessionId?: string }).sessionId !== this.sid) continue;
        // ссылка на ресурс и текст — кусками сообщения человека, как у настоящего agy (проба 16 дек. 2026)
        if (this.links[n]) this.update({ sessionUpdate: "user_message_chunk", content: { type: "text", text: `Resource link: ${this.links[n]}\n` } });
        for (const b of p0.prompt) if (b.type === "text") this.update({ sessionUpdate: "user_message_chunk", content: { type: "text", text: b.text } });
        if (this.helped.has(n)) this.update({ sessionUpdate: "tool_call", toolCallId: `call_${n}`, name: this.helped.get(n), status: "completed", kind: "other", title: `Run ${this.helped.get(n)}` });
        // слова модели — только у хода, где они были: прерванный или молчаливый ход оставляет сообщения человека подряд
        if (this.spoke.has(n)) this.update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ок" }, messageId: `step-${i * 2 + 1}` });
        i++;
      }
      this.reply(m.id, { sessionId: this.sid });
    } else if (m.method === "session/close") {
      // разговор закрыт: следующий session/new откроет другой
      this.reply(m.id, {});
    } else if (m.method === "session/set_mode") this.reply(m.id, {});
    else if (m.method === "session/set_model") this.holdModel ? void this.heldModel.push(m.id) : this.reply(m.id, {});
    else if (m.method === "session/prompt") {
      // новый prompt посреди хода настоящий agy принимает: прежний кончает end_turn со своим счётом (проба 21 дек. 2026, agy 1.6.1)
      if (this.turn !== undefined) this.holdCut ? void this.heldCut.push(this.turn) : this.end("end_turn", this.cutUsage);
      // ссылка-номер сообщения флота стоит первым блоком: она хранится отдельно — prompts несут слова и вложения, как их кладёт тест
      const blocks = p.prompt as Array<{ type: string; uri?: string; name?: string }>;
      const link = blocks[0]?.type === "resource_link" ? blocks[0] : undefined;
      this.links.push(link ? `${link.name} (${link.uri})` : "");
      p.prompt = link ? blocks.slice(1) : blocks;
      this.prompts.push(p);
      this.turn = m.id;
      // память разговора — с первого хода
      mkdirSync(join(this.dir, "antigravity-cli", "conversations"), { recursive: true });
      if (!existsSync(this.conversation(String(p.sessionId)))) writeFileSync(this.conversation(String(p.sessionId)), "");
    } else this.fail(m.id, -32601, `Method not found: ${m.method}`);
  }

  private reply(id: number | string, result: unknown): void {
    this.write({ jsonrpc: "2.0", id, result });
  }

  private fail(id: number | string, code: number, message: string): void {
    this.write({ jsonrpc: "2.0", id, error: { code, message } });
  }

  private update(update: Record<string, unknown>): void {
    this.write({ jsonrpc: "2.0", method: "session/update", params: { sessionId: this.sid, update } });
  }

  /** Кусок текста ответа. */
  /** agy объявил свои команды: как настоящий — с первым ходом разговора. */
  commands(names: string[]): void {
    this.update({ sessionUpdate: "available_commands_update", availableCommands: names.map((name) => ({ name, description: `команда ${name}` })) });
  }

  /** В идущем ходе работал субагент: его вызов agy повторяет при перечитывании. */
  help(tool = "invoke_subagent"): void {
    this.helped.set(this.prompts.length - 1, tool);
  }

  /** agy назвал занятость окна контекста. */
  filled(used: number, size: number): void {
    this.update({ sessionUpdate: "usage_update", used, size });
  }

  say(text: string): void {
    this.spoke.add(this.prompts.length - 1);
    this.update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
  }

  /** Кусок рассуждения. */
  think(text: string): void {
    this.update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text } });
  }

  /** Вызов инструмента начат. kind — вид ACP: execute, edit, read, search, fetch, other. */
  call(id: string, name: string, kind: string, input: Record<string, unknown>): void {
    this.calls.set(id, { name, kind, rawInput: input });
    this.update({ sessionUpdate: "tool_call", toolCallId: id, name, title: name, status: "in_progress", kind, rawInput: input });
  }
  /** вызовы процесса: итог повторяет имя, вид и вход вызова, как у настоящего agy */
  private calls = new Map<string, { name: string; kind: string; rawInput: Record<string, unknown> }>();

  /** Итог инструмента: вывод — полем output; ошибка — строкой. */
  result(id: string, output: string, failed = false): void {
    this.update({ sessionUpdate: "tool_call_update", toolCallId: id, ...this.calls.get(id), status: failed ? "failed" : "completed", rawOutput: failed ? output : { output } });
  }

  /** Конец хода: ответ на идущий session/prompt. */
  end(stopReason = "end_turn", usage?: AgyUsage): void {
    if (this.turn === undefined) throw new Error(`${this.id}: хода нет — завершать нечего`);
    const id = this.turn;
    this.turn = undefined;
    this.reply(id, { stopReason, ...(usage ? { usage } : {}) });
  }

  /** Ход кончился ошибкой: на идущий session/prompt — ошибка JSON-RPC. */
  crash(message: string): void {
    if (this.turn === undefined) throw new Error(`${this.id}: хода нет — завершать нечего`);
    const id = this.turn;
    this.turn = undefined;
    this.fail(id, -32603, message);
  }

  /** Ответить на все смещённые session/prompt, чей ответ процесс задержал. */
  releaseCut(): void {
    for (const id of this.heldCut.splice(0)) this.reply(id, { stopReason: "end_turn", ...(this.cutUsage ? { usage: this.cutUsage } : {}) });
  }

  /** Ответить на все session/set_model, на которые процесс молчал. */
  releaseModel(): void {
    for (const id of this.heldModel.splice(0)) this.reply(id, {});
  }

  private opened(answer: () => void): void {
    this.opening ? this.opening(answer) : answer();
  }

  /** Ответить на session/new, на который процесс молчал. */
  releaseNew(): void {
    for (const id of this.heldNew.splice(0)) this.reply(id, { sessionId: this.sid });
  }

  /** Вопрос о разрешении: ответ клиента — выбор варианта или отмена. */
  ask(toolCall: { toolCallId: string; name: string; rawInput?: Record<string, unknown> }, options: Array<{ optionId: string; kind: string; name?: string }>): Promise<any> {
    const id = `agy-${++this.seq}`;
    return new Promise((resolve) => {
      this.answers.set(id, (r) => resolve(r.error ? { error: r.error } : r.result));
      this.write({ jsonrpc: "2.0", id, method: "session/request_permission", params: { sessionId: this.sid, toolCall, options } });
    });
  }

  /** Вопрос модели человеку — форма: на вопрос поле с вариантами и поле своих слов (запись пробы 22 дек. 2026, agy 1.6.1). */
  askUser(toolCallId: string, questions: Array<{ question: string; options: string[]; multi?: boolean }>): Promise<any> {
    const id = `agy-${++this.seq}`;
    const fields = questions.flatMap((q, i) => {
      const choices = q.options.map((title, n) => ({ const: String(n + 1), title }));
      return [[`q${i + 1}`, q.multi ? { type: "array", title: q.question, items: { anyOf: choices } } : { type: "string", title: q.question, oneOf: choices }], [`q${i + 1}_other`, { type: "string", title: "Other" }]];
    });
    return new Promise((resolve) => {
      this.answers.set(id, (r) => resolve(r.error ? { error: r.error } : r.result));
      this.write({ jsonrpc: "2.0", id, method: "elicitation/create", params: { sessionId: this.sid, toolCallId, mode: "form", message: `The agent has ${questions.length} questions.`, requestedSchema: { type: "object", properties: Object.fromEntries(fields) } } });
    });
  }

  /** Барьер: запрос агента, которого клиент не знает, — тем же путём, что события процесса; пришёл отказ — клиент разобрал всё, что было до него. */
  async settle(): Promise<void> {
    const id = `mark-${++this.seq}`;
    let back = false;
    this.answers.set(id, () => void (back = true));
    this.write({ jsonrpc: "2.0", id, method: "_stand/mark", params: {} });
    await until(() => back, `метка ${this.id}`);
  }
}
