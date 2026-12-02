// Поддельные держатели: у каждого поддельного процесса — свой TCP на 127.0.0.1 с протоколом держателя (кадры, held.ts).
// Команда — файл agy стенда: поднимается поддельный agy (agy.ts); любая другая — поддельный claude.
import type { HoldFile, HolderApi } from "../src/core/holders.ts";
import { AGY_BIN, FakeAgy } from "./agy.ts";
import { FakeHeld } from "./held.ts";
import { marks, signal, until } from "./signal.ts";
import type { Wire } from "./wire.ts";

export { FakeAgy, FakeHeld };

/** Ответ точки хода харнесу: тексты в контекст по порядку, причина запрета действия, слова возврата хода. */
export type PointAnswer = { texts: string[]; deny?: string; back?: string };

/** Поддельный процесс claude: ход ведёт тест, сообщения SDK идут через держатель кадрами. */
export class FakeProc extends FakeHeld {
  /** сколько раз SDK слал initialize: второй и дальше — attach */
  initializes = 0;
  /** события хуков, которые SDK передал в последнем initialize */
  hookEvents: string[] = [];
  /** ввод сессии: сообщения user от SDK */
  inputs: Array<{ message: { content: unknown }; priority?: string; [k: string]: unknown }> = [];
  interrupts = 0;
  /** в каком порядке SDK отдал процессу ввод и прерывания */
  order: Array<"user" | "interrupt"> = [];
  /** процесс не отвечает на прерывание итогом хода */
  noInterrupt = false;
  /** не отвечать на initialize: процесс выйдет до готовности */
  failInit = false;
  /** состояние хода, как его показал тест: на interrupt процесс сам отдаёт result и idle */
  busy = false;
  private asks = new Map<string, { tool: string; input: Record<string, unknown>; resolve: (r: any) => void }>();
  private waits = new Map<string, (r: any) => void>();
  private seq = 0;
  private listeners: Array<(w: Wire) => void> = [];

  protected line(x: Wire): void {
    signal();
    for (const l of this.listeners) l(x);
    if (x.$ === "initialize") {
      this.initializes++;
      this.hookEvents = x.hooks;
      if (this.failInit) return;
      this.write({ $: "initialized" });
      // ждущие разрешения — заново, с тем же toolUseID (опыт 20)
      for (const [toolUseID, a] of this.asks) this.write({ $: "can_use_tool", tool: a.tool, input: a.input, toolUseID });
    } else if (x.$ === "user") {
      this.order.push("user");
      this.inputs.push(x.message as FakeProc["inputs"][number]);
    } else if (x.$ === "interrupt") {
      this.order.push("interrupt");
      this.interrupts++;
      if (this.busy && !this.noInterrupt) {
        // как настоящий SDK 0.3.321: итог прерванного хода называет прерывание сам
        this.send({ type: "result", subtype: "error_during_execution", is_error: true, terminal_reason: "aborted_streaming", num_turns: 1, total_cost_usd: 0, session_id: "s" });
        this.send({ type: "system", subtype: "session_state_changed", state: "idle", session_id: "s" });
      }
    } else if (x.$ === "permission") {
      const a = this.asks.get(x.toolUseID);
      this.asks.delete(x.toolUseID);
      a?.resolve(x.result);
    } else if (x.$ === "mark") {
      marks.add(x.id);
    } else if (x.$ === "hook_result" || x.$ === "elicit_result") {
      const w = this.waits.get(x.id);
      this.waits.delete(x.id);
      w?.(x.result);
    }
  }

  /** Подождать служебную строку от SDK. */
  next(kind: Wire["$"]): Promise<Wire> {
    return new Promise((res) => {
      const l = (w: Wire) => {
        if (w.$ !== kind) return;
        this.listeners = this.listeners.filter((x) => x !== l);
        res(w);
      };
      this.listeners.push(l);
    });
  }

  /** Сообщение SDK из процесса (system, assistant, result…). */
  send(msg: Record<string, unknown>): void {
    if (msg.type === "system" && msg.subtype === "session_state_changed") this.busy = msg.state !== "idle";
    this.write(msg);
  }

  /** Барьер: метка тем же путём, что сообщения процесса; пришла — ядро взяло всё, что процесс написал до неё. */
  settle(): Promise<void> {
    const id = `m${++this.seq}`;
    this.write({ $: "mark", id });
    return until(() => marks.delete(id), `метка ${this.id}`).then(() => {});
  }

  /** Модель вызвала инструмент, которому нужно разрешение: ответ canUseTool. */
  ask(tool: string, input: Record<string, unknown>, toolUseID = `toolu_${++this.seq}`): Promise<any> {
    return new Promise((resolve) => {
      this.asks.set(toolUseID, { tool, input, resolve });
      this.write({ $: "can_use_tool", tool, input, toolUseID });
    });
  }

  /** То же с опциями canUseTool от SDK: suggestions, blockedPath, title, decisionReason. */
  askWith(tool: string, input: Record<string, unknown>, opts: Record<string, unknown>, toolUseID = `toolu_${++this.seq}`): Promise<any> {
    return new Promise((resolve) => {
      this.asks.set(toolUseID, { tool, input, resolve });
      this.write({ $: "can_use_tool", tool, input, toolUseID, opts });
    });
  }

  /** Ход прервали, пока запрос разрешения ждёт: сигнал опций canUseTool. */
  abortAsk(toolUseID: string): void {
    this.write({ $: "can_use_tool_abort", toolUseID });
  }

  /** Событие хука: ответы всех подходящих хуков. */
  hook(event: string, input: Record<string, unknown>, toolUseID?: string): Promise<unknown[]> {
    const id = `h${++this.seq}`;
    return new Promise((resolve) => {
      this.waits.set(id, resolve);
      this.write({ $: "hook", id, event, input: { hook_event_name: event, ...input }, toolUseID });
    });
  }

  /** Точка хода у харнеса: событие хука и что его обработчики вместе ответили — глазами модели, без формы харнеса. Сколько у события
   *  обработчиков и как движок разложил по ним ответ, тест модуля не знает. */
  async point(event: string, input: Record<string, unknown> = {}): Promise<PointAnswer> {
    const out = (await this.hook(event, input)) as Array<{ decision?: string; reason?: string; hookSpecificOutput?: { additionalContext?: string; permissionDecision?: string; permissionDecisionReason?: string } } | undefined>;
    const deny = out.find((o) => o?.hookSpecificOutput?.permissionDecision === "deny")?.hookSpecificOutput?.permissionDecisionReason;
    const back = out.find((o) => o?.decision === "block")?.reason;
    return { texts: out.flatMap((o) => o?.hookSpecificOutput?.additionalContext ?? []), ...(deny !== undefined ? { deny } : {}), ...(back !== undefined ? { back } : {}) };
  }

  elicit(request: Record<string, unknown>): Promise<any> {
    const id = `e${++this.seq}`;
    return new Promise((resolve) => {
      this.waits.set(id, resolve);
      this.write({ $: "elicit", id, request });
    });
  }
}

/** Поддельные держатели: то, что ядро берёт от ОС. */
export class FakeHolders implements HolderApi {
  procs = new Map<string, FakeProc>();
  /** поддельные процессы agy по позывным */
  agys = new Map<string, FakeAgy>();
  /** подключения и кадры Host: attach, close_input, kill */
  ops: Array<Record<string, unknown>> = [];
  /** запуски держателей */
  spawns: Array<{ id: string; command: string; args: string[]; cwd?: string; env?: Record<string, string | undefined> }> = [];
  /** столько следующих spawn — процессы, которые не ответят на initialize */
  failInitNext = 0;
  private pids = 1000;

  async spawn(s: { id: string; cwd?: string; env?: Record<string, string | undefined>; command: string; args: string[] }): Promise<HoldFile> {
    this.spawns.push(s);
    this.ops.push({ op: "spawn", id: s.id });
    if (s.command === AGY_BIN) {
      const a = await new FakeAgy(this, s.id, ++this.pids, s).listen();
      this.agys.set(s.id, a);
      signal();
      return a.file;
    }
    const p = await new FakeProc(this, s.id, ++this.pids, s).listen();
    if (this.failInitNext > 0) {
      this.failInitNext--;
      p.failInit = true;
    }
    this.procs.set(s.id, p);
    signal();
    return p.file;
  }

  files(): HoldFile[] {
    return [...this.procs.values(), ...this.agys.values()].map((p) => p.file);
  }

  /** Процесс вышел и отдал выход Host: держателя больше нет. */
  gone(p: FakeHeld): void {
    if (p instanceof FakeAgy) this.agys.delete(p.id);
    else this.procs.delete(p.id);
  }

  /** Процесс, оставшийся от прежнего Host. */
  async addProcess(id: string): Promise<FakeProc> {
    const p = await new FakeProc(this, id, ++this.pids).listen();
    this.procs.set(id, p);
    return p;
  }

  async close(): Promise<void> {
    for (const p of [...this.procs.values(), ...this.agys.values()]) await p.close();
  }
}
