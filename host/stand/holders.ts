// Поддельные держатели: у каждого поддельного процесса — свой TCP на 127.0.0.1 с протоколом держателя (кадры, held.ts).
// Команда — файл agy стенда: поднимается поддельный agy (agy.ts); любая другая — поддельный claude.
// Рычаги: «обрыв Host» — cut() здесь и у процесса (held.ts), вход держателей на одно ядро — view(); «перезагрузка» — reboot().
import { createHash, randomUUID } from "node:crypto";
import net from "node:net";
import { seen, type HoldFile, type HoldSeen, type HolderApi } from "../src/core/holders.ts";
import { AGY_BIN, FakeAgy } from "./agy.ts";
import { CODEX_BIN, FakeCodex } from "./codex.ts";
import { FakeHeld, type HeldBy } from "./held.ts";
import { unknownKind } from "./pinned.ts";
import { shape, type Scenario } from "./recorded.ts";
import { marks, signal, until } from "./signal.ts";
import type { Wire } from "./wire.ts";

export { FakeAgy, FakeHeld };

/** Ответ точки хода харнесу: тексты в контекст по порядку, причина запрета действия, слова возврата хода. */
export type PointAnswer = { deny?: string; back?: string };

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
  /** жива фоновая работа: с ней процесс по закрытию ввода не выходит — ждёт её конца. После прерывания выходит, сняв её сам */
  background = false;
  /** фоновая работа — субагент: пока он жив, конец хода приходит без «свободна». Прерывание снимает его, если SDK при запуске не объявил,
   *  что работы снимают по одной */
  helper = false;
  private stops = false;
  private halted = false;
  /** сообщения, о которых процесс уже сказал «взято» */
  private started = new Set<string>();
  /** ввод, взятый прежними ходами */
  private past = 0;
  /** не отвечать на initialize: процесс выйдет до готовности */
  failInit = false;
  /** состояние хода, как его показал тест: на interrupt процесс сам отдаёт result и idle */
  busy = false;
  /** свой разговор процесса: его называет SDK при запуске и подключении */
  session?: string;
  private asks = new Map<string, { tool: string; input: Record<string, unknown>; opts?: Record<string, unknown>; resolve: (r: any) => void }>();
  private waits = new Map<string, (r: any) => void>();
  private seq = 0;
  private listeners: Array<(w: Wire) => void> = [];

  protected override held(): boolean {
    return this.background && !this.halted;
  }

  protected line(x: Wire): void {
    signal();
    for (const l of this.listeners) l(x);
    if (x.$ === "initialize") {
      this.initializes++;
      this.hookEvents = x.hooks;
      this.stops ||= !!x.stops;
      this.session = x.session ?? this.session;
      if (this.failInit) return;
      // ждущие вопросы разрешения — в ответе на приветствие, с тем же toolUseID, без новой строки запроса (запись attach-ask)
      this.write({ $: "initialized", pending: [...this.asks].map(([toolUseID, a]) => ({ tool: a.tool, input: a.input, toolUseID, ...(a.opts ? { opts: a.opts } : {}) })) });
    } else if (x.$ === "user") {
      this.order.push("user");
      this.halted = false;
      this.inputs.push(x.message as FakeProc["inputs"][number]);
    } else if (x.$ === "interrupt") {
      this.order.push("interrupt");
      this.interrupts++;
      this.halted = true;
      if (this.helper && !this.stops) {
        this.helper = this.background = false;
        this.send({ type: "system", subtype: "background_tasks_changed", tasks: [], session_id: this.session });
      }
      if (this.busy && !this.noInterrupt) {
        // итог прерванного хода называет прерывание сам (запись interrupt)
        this.play("interrupt", (m) => m.type === "result");
        if (!this.helper) this.play("interrupt", (m) => m.subtype === "session_state_changed" && m.state === "idle");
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

  /** Ответить на initialize, на который процесс молчал (failInit): готовность называет тест. */
  init(): void {
    this.failInit = false;
    this.write({ $: "initialized", pending: [] });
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

  /** Сообщение процесса в форме записи настоящего движка: поля — как у настоящего, свои — только разговор, номер сообщения и put. */
  play(name: Scenario, pick: (m: Record<string, any>) => boolean, put: Record<string, unknown> = {}): void {
    this.send(shape(name, pick, { session_id: this.session, uuid: randomUUID(), ...put }));
  }

  /** Ход взял сообщение (запись настоящей программы 0.3.357). */
  start(id: string): void {
    this.started.add(id);
    this.write({ type: "command_lifecycle", command_uuid: id, state: "started", uuid: randomUUID(), session_id: this.session });
  }

  /** О взятом процесс сказал раньше, прежней сборке: она этого события не читала, и номер остался только в списке на кадрах хода. */
  told(ids: string[]): void {
    for (const id of ids) this.started.add(id);
  }

  /** Сообщение SDK из процесса (system, assistant, result…). Вид, которого закреплённая версия SDK не знает, — ошибка стенда. */
  send(msg: Record<string, unknown>): void {
    // как настоящий процесс: о каждом взятом сообщении — своё событие, раньше ответа или итога, который его называет
    for (const id of (msg.user_message_uuids as string[] | undefined) ?? []) if (!this.started.has(id)) this.start(id);
    const off = unknownKind(msg);
    if (off) throw new Error(`стенд: вида сообщения «${off}» нет в закреплённой версии SDK`);
    if (msg.type === "system" && msg.subtype === "session_state_changed") this.busy = msg.state !== "idle";
    // ход кончен: прерывать нечего, и прерывание итога не даёт
    if (msg.type === "result") this.busy = false;
    this.write(msg);
  }

  /** Ход берёт всё, что процесс принял с прошлого раза, — номера этих сообщений. */
  take(): { user_message_uuids?: string[] } {
    const uuids = this.inputs.slice(this.past).map((i) => i.uuid).filter((u): u is string => typeof u === "string");
    this.past = this.inputs.length;
    return uuids.length ? { user_message_uuids: uuids } : {};
  }

  /** Барьер: метка тем же путём, что сообщения процесса; пришла — ядро взяло всё, что процесс написал до неё. */
  settle(): Promise<void> {
    // набор пришедших меток один на все процессы: с одним номером у двух сессий вторая ждала бы вечно
    const id = `${this.id} m${++this.seq}`;
    this.write({ $: "mark", id });
    return until(() => marks.delete(id), `метка ${this.id}`).then(() => {});
  }

  /** Модель вызвала инструмент, которому нужно разрешение: ответ canUseTool. */
  ask(tool: string, input: Record<string, unknown>, toolUseID = `toolu_${++this.seq}`): Promise<any> {
    return new Promise((resolve) => {
      this.asks.set(toolUseID, { tool, input, resolve });
      this.write({ type: "control_request", request_id: toolUseID, $: "can_use_tool", tool, input, toolUseID });
    });
  }

  /** То же с опциями canUseTool от SDK: suggestions, blockedPath, title, decisionReason. */
  askWith(tool: string, input: Record<string, unknown>, opts: Record<string, unknown>, toolUseID = `toolu_${++this.seq}`): Promise<any> {
    return new Promise((resolve) => {
      this.asks.set(toolUseID, { tool, input, opts, resolve });
      this.write({ type: "control_request", request_id: toolUseID, $: "can_use_tool", tool, input, toolUseID, opts });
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
      this.write({ type: "control_request", request_id: id, $: "hook", id, event, input: { hook_event_name: event, ...input }, toolUseID });
    });
  }

  /** Точка хода у харнеса: событие хука и что его обработчики вместе ответили — глазами модели, без формы харнеса. Сколько у события
   *  обработчиков и как движок разложил по ним ответ, тест модуля не знает. */
  async point(event: string, input: Record<string, unknown> = {}): Promise<PointAnswer> {
    const out = (await this.hook(event, input)) as Array<{ decision?: string; reason?: string; hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string } } | undefined>;
    const deny = out.find((o) => o?.hookSpecificOutput?.permissionDecision === "deny")?.hookSpecificOutput?.permissionDecisionReason;
    const back = out.find((o) => o?.decision === "block")?.reason;
    return { ...(deny !== undefined ? { deny } : {}), ...(back !== undefined ? { back } : {}) };
  }

  elicit(request: Record<string, unknown>): Promise<any> {
    const id = `e${++this.seq}`;
    return new Promise((resolve) => {
      this.waits.set(id, resolve);
      this.write({ type: "control_request", request_id: id, $: "elicit", id, request });
    });
  }
}

/** Постоянный номер сессии стенда, заведённой до старта ядра: один на позывной. */
export const serialOf = (callsign: string): string => {
  const h = createHash("md5").update(callsign).digest("hex");
  return `s-${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
};

/** Поддельные держатели: то, что ядро берёт от ОС. */
export class FakeHolders implements HolderApi {
  procs = new Map<string, FakeProc>();
  /** поддельные процессы agy по позывным */
  agys = new Map<string, FakeAgy>();
  /** поддельные процессы Codex по позывным */
  codexes = new Map<string, FakeCodex>();
  /** подключения и кадры Host: attach, close_input, kill */
  ops: Array<Record<string, unknown>> = [];
  /** запуски держателей */
  spawns: Array<{ id: string; program: { name: string; version: string }; command: string; args: string[]; cwd?: string; env?: Record<string, string | undefined> }> = [];
  /** процессы записи по позывным: настоящая программа или её запись (programs.ts) */
  programs = new Map<string, FakeHeld>();
  /** рычаг: процесс программы вместо поддельного */
  program?: (k: HeldBy, id: string, pid: number, o: { command: string; args: string[]; cwd?: string; env?: Record<string, string | undefined>; serial: string; program: { name: string; version: string } }) => FakeHeld;
  /** следующий процесс agy молчит на session/new: ответ — по его releaseNew() */
  /** каждый новый процесс agy отказывает открыть разговор этими словами */
  agyFailNew = "";
  agyHoldNew = false;
  /** рычаг: ответы каждого нового agy на просьбу открыть разговор — тесту */
  agyOpening?: (answer: () => void) => void;
  /** столько следующих spawn — процессы, которые не ответят на initialize */
  failInitNext = 0;
  /** метка нынешней загрузки: её несут записи новых держателей, с ней Host сверяет записи */
  boot = "boot-1";
  /** часы стенда: время старта держателя — по ним, у каждого держателя своё */
  now: () => number = () => 1_796_300_000_000;
  /** позывной сессии по её постоянному номеру: ставит стенд — по позывному процесс находит тест */
  who: (serial: string) => string | undefined = () => undefined;
  /** записи о процессах, которых после перезагрузки нет: держатель свою не убрал, под тем же id её заменит новый */
  dead = new Map<string, Record<string, unknown>>();
  /** чужой слушатель стенда на порту одной из таких записей: сколько соединений принял и что в них пришло */
  foreign: { port: number; conns: number; got: Buffer[]; listening: boolean } | null = null;
  private stranger: { server: net.Server; socks: net.Socket[] } | null = null;
  /** рычаг: у программ машины идёт счёт памяти */
  counted = false;
  /** сессии, чей процесс рождён до счёта: группы со счётом у него нет — по постоянному номеру */
  uncounted = new Set<string>();
  /** занято сессией, байты; пределы, которые Host поставил, по порядку */
  used = 0;
  limits: Array<{ callsign: string | undefined; start: number; gb: number }> = [];
  private pids = 1000;
  private started = 0;
  private boots = 1;

  /** Вход держателей для одного ядра стенда: тот же, что у всех, пока ядро не оборвано; после cut() — заглушён: запуск отвергнут,
   *  записей не видно. Так прежнее ядро, оставшееся на своей папке, к держателям нового не вернётся. */
  view(): HolderApi & { cut(): void } {
    let cut = false;
    return {
      spawn: (s) => (cut ? Promise.reject(new Error("стенд: этот Host оборван")) : this.spawn(s)),
      records: () => (cut ? [] : this.records()),
      counts: () => this.counts(),
      group: (id, start) => this.group(id, start),
      cut: () => void (cut = true),
    };
  }

  counts(): boolean {
    return this.counted;
  }
  group(id: string, start: number) {
    if (!this.counted || this.uncounted.has(id)) return undefined;
    return { used: () => this.used, limit: (bytes: number) => void this.limits.push({ callsign: this.who(id), start, gb: bytes / 2 ** 30 }) };
  }

  /** Все процессы у держателей, чьи бы они ни были. */
  private all(): FakeHeld[] {
    return [...this.procs.values(), ...this.agys.values(), ...this.codexes.values(), ...this.programs.values()];
  }

  /** Рычаг «обрыв Host» с этого момента: все держатели перестают слышать нынешних хозяев. */
  cut(): void {
    for (const p of this.all()) p.cut();
  }

  /** Рычаг «перезагрузка»: процессов и держателей больше нет — без выхода и прощания; их записи остались: у держателя по договору —
   *  с меткой прежней загрузки, у прежнего — как есть. Метка загрузки новая. На порту первой записи слушает чужой слушатель стенда:
   *  кто придёт к нему по старой записи, найдёт не держатель. */
  async reboot(): Promise<void> {
    const gone = this.all();
    for (const p of gone) {
      this.dead.set(String(p.file.id), p.file);
      p.alive = false;
      await p.close();
    }
    this.procs.clear();
    this.agys.clear();
    this.codexes.clear();
    this.programs.clear();
    this.boot = `boot-${++this.boots}`;
    const port = gone[0]?.port;
    if (port !== undefined) {
      const f: NonNullable<FakeHolders["foreign"]> = (this.foreign = { port, conns: 0, got: [], listening: true });
      const socks: net.Socket[] = [];
      const server = net.createServer((sock) => {
        f.conns++;
        socks.push(sock);
        sock.on("error", () => {});
        sock.on("data", (b) => (f.got.push(b), signal()));
        signal();
      });
      server.on("close", () => (f.listening = false));
      this.stranger = { server, socks };
      await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
    }
    signal();
  }

  /** Время старта нового держателя: не повторяется. */
  start(): number {
    return this.now() + this.started++;
  }

  /** Держатель сессии: запись — под её постоянным номером, тест находит процесс по позывному. */
  async spawn(s: { id: string; program: { name: string; version: string }; cwd?: string; env?: Record<string, string | undefined>; command: string; args: string[] }): Promise<HoldFile> {
    this.dead.delete(s.id);
    const id = this.who(s.id) ?? s.id;
    this.spawns.push({ ...s, id });
    this.ops.push({ op: "spawn", id });
    if (this.program) {
      const p = await this.program(this, id, ++this.pids, { ...s, serial: s.id }).listen();
      this.programs.set(id, p);
      signal();
      return p.file as HoldFile;
    }
    if (s.command === AGY_BIN) {
      const a = await new FakeAgy(this, id, ++this.pids, { ...s, serial: s.id }).listen();
      a.holdNew = this.agyHoldNew;
      this.agyHoldNew = false;
      a.failNew = this.agyFailNew;
      a.opening = this.agyOpening;
      this.agys.set(id, a);
      signal();
      return a.file as HoldFile;
    }
    if (s.command === CODEX_BIN) {
      const c = await new FakeCodex(this, id, ++this.pids, { ...s, serial: s.id }).listen();
      this.codexes.set(id, c);
      signal();
      return c.file as HoldFile;
    }
    const p = await new FakeProc(this, id, ++this.pids, { ...s, serial: s.id }).listen();
    if (this.failInitNext > 0) {
      this.failInitNext--;
      p.failInit = true;
    }
    this.procs.set(id, p);
    signal();
    return p.file as HoldFile;
  }

  /** Записи procs/, как они лежат на диске: живых держателей и тех, кого сняла перезагрузка. */
  files(): Array<Record<string, unknown>> {
    return [...this.all().map((p) => p.file), ...this.dead.values()];
  }

  /** Записи procs/ глазами Host: сверены с договором и нынешней загрузкой тем же правилом, что у настоящих. */
  records(): HoldSeen[] {
    return this.files().flatMap((f) => seen(f, this.boot) ?? []);
  }

  /** Процесс вышел и отдал выход Host: держателя больше нет. */
  gone(p: FakeHeld): void {
    // под тем же позывным уже мог встать новый процесс: уходит только сам вышедший
    if (this.agys.get(p.id) === p) this.agys.delete(p.id);
    else if (this.codexes.get(p.id) === p) this.codexes.delete(p.id);
    else if (this.programs.get(p.id) === p) this.programs.delete(p.id);
    else if (this.procs.get(p.id) === p) this.procs.delete(p.id);
  }

  /** Процесс, оставшийся от прежнего Host: запись — под номером сессии стенда с этим позывным; old — у держателя прежнего протокола. */
  async addProcess(id: string): Promise<FakeProc> {
    const p = await new FakeProc(this, id, ++this.pids, { serial: serialOf(id) }).listen();
    this.procs.set(id, p);
    return p;
  }

  async close(): Promise<void> {
    for (const p of this.all()) await p.close();
    const x = this.stranger;
    this.stranger = null;
    if (x) {
      for (const sock of x.socks) sock.destroy();
      await new Promise<void>((r) => x.server.close(() => r()));
    }
  }
}
