// Поддельный Agent SDK: query() как у настоящего — процесс через spawnClaudeCodeProcess (канал keeper),
// initialize в начале, ввод из очереди, сообщения из вывода процесса, canUseTool, хуки и формы MCP — внутри Host.
// Методы query записываются в calls; close() закрывает ввод процесса, как настоящий SDK.
import { join } from "node:path";
import type { Options, SDKUserMessage, SpawnedProcess } from "@anthropic-ai/claude-agent-sdk";
import { PINNED } from "./pinned.ts";
import replies from "./sdk-replies.json" with { type: "json" };
import { marks, signal } from "./signal.ts";
import { lineReader } from "./wire.ts";
import type { Wire } from "./wire.ts";

type Params = { prompt: AsyncIterable<SDKUserMessage>; options?: Options };

export class FakeQuery {
  /** ждущие запросы разрешения: сигнал отмены хода */
  private asking = new Map<string, AbortController>();
  readonly options: Options;
  readonly calls: Array<{ name: string; args: unknown[] }> = [];
  proc: SpawnedProcess | null = null;
  closed = false;
  private buf: unknown[] = [];
  private wake: (() => void) | null = null;
  private ended = false;
  private broke: Error | undefined;
  private init: Promise<Record<string, unknown>>;
  private initOk!: (r: Record<string, unknown>) => void;
  private initFail!: (e: Error) => void;
  private initDone = false;
  private readonly later: string[];

  /** later — модели, вышедшие позже движка: их он отдаёт в приветствии под тем же именем */
  constructor(p: Params, later: string[] = []) {
    this.later = later;
    this.options = p.options ?? {};
    this.init = new Promise((res, rej) => {
      this.initOk = res;
      this.initFail = rej;
    });
    this.init.catch(() => {});
    const spawn = this.options.spawnClaudeCodeProcess;
    if (!spawn) {
      // проба без процесса у keeper
      this.initDone = true;
      this.initOk({});
    } else {
      const proc = spawn({ command: "claude", args: ["--output-format", "stream-json"], cwd: this.options.cwd, env: this.options.env ?? {}, signal: new AbortController().signal });
      this.proc = proc;
      proc.stdout.on("data", lineReader((x) => this.fromProc(x)));
      // как настоящий SDK: процесс вышел с кодом не 0 — поток сообщений кончается ошибкой
      proc.on("exit", (code) => {
        if (code && !this.closed) this.broke = new Error(`Claude Code process exited with code ${code}`);
        this.end();
      });
      proc.on("error", () => this.end());
      const o = this.options as { sessionId?: string; resume?: string };
      this.write({ $: "initialize", hooks: Object.keys(this.options.hooks ?? {}), session: o.sessionId ?? o.resume, ...(this.options.perTaskStopAffordance ? { stops: true } : {}) });
    }
    void (async () => {
      for await (const m of p.prompt) {
        if (this.closed) return;
        // метка барьера ввода идёт процессу тем же путём, что ввод, но вводом не становится
        const mark = (m as { mark?: string }).mark;
        this.write(mark ? { $: "mark", id: mark } : { $: "user", message: m });
      }
    })();
  }

  /** id процесса у держателя: постоянный номер сессии */
  get id(): string | undefined {
    return (this.proc as unknown as { id?: string } | null)?.id;
  }

  private write(x: Wire): void {
    if (this.proc && !this.proc.stdin.writableEnded) this.proc.stdin.write(JSON.stringify(x) + "\n");
  }

  private end(): void {
    if (this.ended) return;
    this.ended = true;
    if (!this.initDone) this.initFail(new Error("процесс claude вышел до initialize"));
    this.wake?.();
    signal();
  }

  private async fromProc(x: Record<string, any>): Promise<void> {
    const o = this.options;
    // метка барьера встаёт в ту же очередь, что сообщения: ядро дойдёт до неё, взяв всё, что было до неё
    if (!("$" in x) || x.$ === "mark") {
      this.buf.push(x);
      this.wake?.();
      return;
    }
    if (x.$ === "initialized") {
      this.initDone = true;
      const { model } = this.options;
      this.initOk({ commands: [], models: model && this.later.includes(model.replace("[1m]", "")) ? [{ value: model, resolvedModel: model, displayName: model, description: "Custom model" }] : [], account: {} });
      // ждущие вопросы разрешения процесс отдаёт в ответе на приветствие: подключившийся query() получает их без новой строки запроса
      for (const a of x.pending ?? []) void this.ask(a);
    } else if (x.$ === "can_use_tool") {
      await this.ask(x as never);
    } else if (x.$ === "can_use_tool_abort") {
      this.asking.get(x.toolUseID)?.abort();
    } else if (x.$ === "hook") {
      const out: unknown[] = [];
      for (const m of o.hooks?.[x.event as keyof NonNullable<Options["hooks"]>] ?? []) {
        if (m.matcher && !new RegExp(`^(${m.matcher})$`).test(String(x.input.tool_name ?? ""))) continue;
        for (const h of m.hooks) out.push(await h(x.input, x.toolUseID, { signal: new AbortController().signal }));
      }
      this.write({ type: "control_response", response: { request_id: x.id }, $: "hook_result", id: x.id, result: out });
    } else if (x.$ === "elicit") {
      const r = await o.onElicitation!(x.request, { signal: new AbortController().signal, requestId: x.id });
      this.write({ type: "control_response", response: { request_id: x.id }, $: "elicit_result", id: x.id, result: r });
    }
  }

  private async ask(x: { tool: string; input: Record<string, unknown>; toolUseID: string; opts?: Record<string, unknown> }): Promise<void> {
    const abort = new AbortController();
    this.asking.set(x.toolUseID, abort);
    const r = await this.options.canUseTool!(x.tool, x.input, { ...x.opts, signal: abort.signal, toolUseID: x.toolUseID } as never);
    this.asking.delete(x.toolUseID);
    this.write({ type: "control_response", response: { request_id: x.toolUseID }, $: "permission", toolUseID: x.toolUseID, result: r });
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<any, void> {
    for (;;) {
      while (this.buf.length) {
        const m = this.buf.shift() as Record<string, unknown>;
        if (m.$ === "mark") {
          marks.add(m.id as string);
          signal();
          continue;
        }
        yield m;
        // ядро попросило следующее: взятое оно уже разобрало
        signal();
      }
      if (this.broke) throw this.broke;
      if (this.ended) return;
      await new Promise<void>((r) => (this.wake = r));
      this.wake = null;
    }
  }

  initializationResult(): Promise<Record<string, unknown>> {
    return this.init;
  }

  async interrupt(): Promise<void> {
    this.calls.push({ name: "interrupt", args: [] });
    signal();
    this.write({ $: "interrupt" });
  }

  /** close: ввод процесса закрыт — keeper закрывает ввод claude, процесс выходит сам. */
  close(): void {
    this.calls.push({ name: "close", args: [] });
    signal();
    this.closed = true;
    if (this.proc) this.proc.stdin.end();
    else this.end();
  }
}

/** Ответы настоящего SDK по методам: запись с процесса claude 2.1.332 в коробке (SDK 0.3.332), длинные списки укорочены. */
export const SDK_REPLIES: Record<string, unknown> = replies;
const RECORDED = [
  "setModel", "applyFlagSettings", "getContextUsage", "supportedCommands", "supportedModels", "supportedAgents",
  "mcpServerStatus", "setPermissionMode", "listPermissionRules", "setMaxThinkingTokens", "toggleMcpServer", "reconnectMcpServer", "rewindFiles",
  "stopTask", "backgroundTasks", "renameSession", "enableRemoteControl", "claudeAuthenticate", "claudeOAuthCallback", "claudeOAuthWaitForCompletion", "accountInfo",
  "usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET", "askSideQuestion", "getTaskOutput", "cancelAsyncMessage", "mcpAuthenticate", "getStatus", "getHooksListing",
];
for (const name of RECORDED) {
  (FakeQuery.prototype as unknown as Record<string, unknown>)[name] = async function (this: FakeQuery, ...args: unknown[]) {
    this.calls.push({ name, args });
    signal();
    return structuredClone(SDK_REPLIES[name] ?? {});
  };
}

/** Папка памяти Claude Code для рабочей папки — как её называет настоящий харнес: стенд кладёт туда разговор вместо процесса claude
 *  и по ней проверяет, куда ядро положило память из точки. Папку Claude ядро назначает на старте. */
export const memoryDir = (cwd: string): string => join(process.env.CLAUDE_CONFIG_DIR!, "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));

/** Поддельный SDK: query(), функции сессии и команда claude. Всё вызванное — в журналах для проверок. */
export class FakeSdk {
  readonly version: string;
  readonly queries: FakeQuery[] = [];
  readonly fnCalls: Array<{ name: string; args: unknown[] }> = [];
  readonly cliCalls: Array<{ args: string[]; env: Record<string, string | undefined>; input?: string }> = [];
  /** путь к claude, как его находит Host */
  bin = "/opt/sdk/claude";
  /** модели, которых движок не знает */
  later: string[] = [];

  constructor(version = PINNED) {
    this.version = version;
  }

  query = (p: Params) => {
    const q = new FakeQuery(p, this.later);
    this.queries.push(q);
    signal();
    return q as never;
  };

  functions = new Proxy({}, {
    get: (_t, name: string) => async (...args: unknown[]) => {
      this.fnCalls.push({ name, args });
      signal();
      return name === "getSessionMessages" ? [] : {};
    },
  });

  cli = async (args: string[], env: Record<string, string | undefined>, input?: string) => {
    this.cliCalls.push({ args, env, ...(input !== undefined ? { input } : {}) });
    signal();
    return { code: 0, out: "" };
  };

  /** позывной сессии по её постоянному номеру: ставит стенд */
  who: (serial: string) => string | undefined = () => undefined;

  /** Все query() сессии по порядку запуска. */
  of(callsign: string): FakeQuery[] {
    return this.queries.filter((q) => q.id !== undefined && (this.who(q.id) ?? q.id) === callsign);
  }

  /** Нынешний query() сессии. */
  last(callsign: string): FakeQuery | undefined {
    return this.of(callsign).at(-1);
  }
}
