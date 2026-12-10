// Объект машины: соединения её Host, Keeper и зрителей; доставка кадров и ответов. Один на машину; своих записей не ведёт:
// в хранилище — только будильник сверки молчания.
import { DurableObject } from "cloudflare:workers";
import { CALL_MS, contract, deliverTo, fail, PING_MS, type Frame, hello, isReply, kindOf, machineAddr, machineHello, machineOf, parseFrame, parsePass, PROTO, type Reply, sessionState } from "@sb/protocol";
import { type Card, cardOf, type Drop, type Env, fleetStub, health, helloLimit, log, machineStub, send, shut } from "./env.ts";

type Live = Extract<Card, { kid: string }>;
type Waiting = { resolve: (r: Reply) => void; role: "host" | "keeper"; timer: ReturnType<typeof setTimeout> };

/** Соединение Host или Keeper молчит дольше — машина ушла: два такта сигнала, за которые живая машина сама бы уже переподключилась. */
const SILENT_MS = 2 * PING_MS;
/** Как часто будильник сверяет молчание, пока у машины есть соединение Host или Keeper: к мёртвой машине могут не обращаться часами. */
const SWEEP_MS = 60_000;

/** Запросы, которые зритель шлёт своим соединением: уходят Host с адресом зрителя. */
const WATCHER_ASKS = new Set(["session.watch", "session.unwatch", "session.read"]);

export class MachineObject extends DurableObject<Env> {
  /** кто ждёт ответ Host или Keeper по id запроса */
  private pending = new Map<string, Waiting>();
  /** вход соединения в работе: кадры, пришедшие до его конца, ждут */
  private entering = new Map<WebSocket, Promise<void>>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    // соединения переживают перезапуск объекта (выкладка платформы), а входа у них уже не будет: будильник взводит пробуждение
    void ctx.blockConcurrencyWhile(() => this.arm());
  }

  /** Взвод будильника сверки молчания: есть соединение Host или Keeper, а будильника нет. Перевзводит его сам alarm(). */
  private async arm(): Promise<void> {
    if ((this.socket("host") || this.socket("keeper")) && (await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + SWEEP_MS);
  }

  /** Соединение роли, каким бы оно ни было. */
  private socket(role: "host" | "keeper"): WebSocket | null {
    for (const ws of this.ctx.getWebSockets()) if (cardOf(ws).role === role) return ws;
    return null;
  }

  /** Живое соединение Host или Keeper. Молчащее дольше SILENT_MS уходит тем же путём, что закрытое: выключенная машина события
   *  закрытия не шлёт. Время сигнала помнит Cloudflare, время входа — карточка соединения. */
  private find(role: "host" | "keeper"): WebSocket | null {
    const ws = this.socket(role);
    if (!ws) return null;
    const c = cardOf(ws) as Live;
    const quiet = Date.now() - Math.max(this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0, c.at ?? 0);
    if (quiet <= SILENT_MS) return ws;
    // по этой строке считаются ложные уходы: та же машина вернулась сразу после неё
    log.info("соединение молчит", { fleet: c.fleet, machine: c.machine, role, word: "silent", ms: quiet });
    this.left(ws, c);
    shut(ws, "silent");
    return null;
  }

  /** Живое соединение роли для обращения. Его нет — картина узнаёт об уходе: молчащее уходит в find, а если соединения не было
   *  вовсе, запись картины могла его пережить (объект перезапущен без события закрытия) — её исправит та же весть, что при уходе. */
  private reach(fleet: string, machine: string, role: "host" | "keeper"): WebSocket | null {
    const had = !!this.socket(role);
    const ws = this.find(role);
    if (!ws && !had) this.ctx.waitUntil(this.rows(fleetStub(this.env, fleet), machine, role === "host" ? { kind: "offline" } : { kind: "keeper", on: false }));
    return ws;
  }

  /** Будильник: сверить картину с соединениями без обращений к машине. Имя объекта — «флот/машина».
   *  Соединений Host и Keeper не осталось — больше не взводится. */
  override async alarm(): Promise<void> {
    const [fleet, machine] = (this.ctx.id.name ?? "").split("/");
    // без имени молчание сверяется как прежде, не исправляется только запись, у которой соединения уже нет
    if (!fleet || !machine) log.warn("будильник без имени объекта: запись без соединения не сверена");
    this.lost = null;
    const live = (role: "host" | "keeper") => (fleet && machine ? this.reach(fleet, machine, role) : this.find(role));
    const host = live("host"), keeper = live("keeper");
    if (host || keeper) await this.ctx.storage.setAlarm(Date.now() + SWEEP_MS);
    await this.tail;
    // весть не дошла до флота — будильник падает, Cloudflare повторяет его: соединения уже нет, и reach шлёт весть заново
    if (this.lost) {
      const why = this.lost;
      this.lost = null;
      throw why;
    }
  }

  /** Отдать кадр-запрос и дождаться ответа по id; предел — CALL_MS. */
  private ask(ws: WebSocket, role: "host" | "keeper", f: Frame): Promise<Reply> {
    const id = f.id!;
    return new Promise<Reply>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve(fail(id, "timeout", "машина не ответила за отведённое время"));
      }, Number(this.env.CALL_MS) || CALL_MS);
      this.pending.set(id, { resolve, role, timer });
      send(ws, f);
    });
  }

  private settle(r: Reply): void {
    const w = this.pending.get(r.id);
    if (!w) return;
    this.pending.delete(r.id);
    clearTimeout(w.timer);
    w.resolve(r);
  }

  /** Кадр сессии, машине или keeper этой машины. С id — ждёт ответ; без id — null. Адресат не на связи — отказ offline. */
  async deliver(fleet: string, machine: string, f: Frame): Promise<Reply | null> {
    const t0 = Date.now();
    const to = typeof f.to === "string" ? f.to : "";
    const role = kindOf(to) === "keeper" ? "keeper" : "host";
    const ws = this.reach(fleet, machine, role);
    if (!ws) {
      log.info("доставка: адресат не на связи", { fleet, machine, type: f.type, trace: f.trace, to, ok: false, word: "offline" });
      return f.id ? { ...fail(f.id, "offline", (role === "keeper" ? "Keeper" : "Host") + " машины " + machine + " не на связи"), trace: f.trace, spans: [{ part: "platform", ms: Date.now() - t0 }] } : null;
    }
    if (!f.id) {
      send(ws, f);
      return null;
    }
    const r = await this.ask(ws, role, f);
    const ms = Date.now() - t0;
    log.info("доставка", { fleet, machine, type: f.type, trace: f.trace, from: f.from, to, ms, ok: r.ok, ...(r.ok ? {} : { word: r.error }) });
    return { ...r, trace: r.trace ?? f.trace, spans: [...(r.spans ?? []), { part: "platform", ms }] };
  }

  /** Кадр без ответа Host или Keeper; false — не на связи. */
  push(f: Frame, role: "host" | "keeper"): boolean {
    const ws = this.find(role);
    if (ws) send(ws, f);
    return !!ws;
  }

  /** Закрыть соединения отозванного пропуска и зрителей, у которых сменился доступ. */
  drop(d: Drop): void {
    for (const ws of this.ctx.getWebSockets()) {
      const c = cardOf(ws);
      if (c.role === "new" || c.role === "page") continue;
      const revoked = d.kids?.includes(c.kid), access = c.role === "watch" && d.persons?.includes(c.person);
      if (!revoked && !access) continue;
      this.left(ws, c);
      shut(ws, revoked ? "revoked" : "access");
    }
  }

  /** Соединение ушло: Host — машина «нет связи» и отказ ждущим; Keeper — пометка; зритель — весть Host. */
  private left(ws: WebSocket, c: Live): void {
    ws.serializeAttachment({ role: "new" } satisfies Card);
    const machine = c.machine!;
    const fleet = fleetStub(this.env, c.fleet);
    if (c.role === "host") {
      for (const [id, w] of this.pending) if (w.role === "host") this.settle(fail(id, "offline", "Host машины " + machine + " ушёл со связи"));
      this.ctx.waitUntil(this.rows(fleet, machine, { kind: "offline" }));
      log.info("Host ушёл со связи", { fleet: c.fleet, machine });
    } else if (c.role === "keeper") {
      for (const [id, w] of this.pending) if (w.role === "keeper") this.settle(fail(id, "offline", "Keeper машины " + machine + " ушёл со связи"));
      this.ctx.waitUntil(this.rows(fleet, machine, { kind: "keeper", on: false }));
    } else if (c.role === "watch") {
      const still = this.ctx.getWebSockets().some((o) => {
        const oc = cardOf(o);
        return o !== ws && oc.role === "watch" && oc.addr === c.addr;
      });
      const host = this.find("host");
      if (!still && host) send(host, { type: "watcher.gone", from: c.addr });
    }
  }

  /** Ошибка последней недошедшей вести: её читает будильник. */
  private lost: unknown = null;
  /** Хвост очереди изменений строк. */
  private tail: Promise<unknown> = Promise.resolve();
  /** Изменение строк — объекту флота строго в порядке прихода: строка идёт целиком, и обогнавшее старое изменение затёрло бы новое
   *  (так на живом флоте пропадал вопрос сессии: «ждёт» и сам вопрос приходят с разницей в миллисекунды). */
  private rows<F extends { rows(machine: string, change: never): unknown }>(fleet: F, machine: string, change: Parameters<F["rows"]>[1]): Promise<unknown> {
    const send = () => Promise.resolve(fleet.rows(machine, change));
    const next = this.tail.then(send, send);
    this.tail = next.catch((e) => void (this.lost = e));
    return next;
  }

  override async fetch(request: Request): Promise<Response> {
    // без подъёма до WebSocket объект называет отпечаток своего кода: так выкладка видит, что он уже отвечает новым
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return health(this.env);
    const [, , fleet, machine] = new URL(request.url).pathname.split("/");
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({ role: "new", fleet, machine } satisfies Card);
    helloLimit(pair[1], this.env);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  /** Первое сообщение соединения: кто это и можно ли ему сюда. */
  private async enter(ws: WebSocket, c: Extract<Card, { role: "new" }>, f: Frame): Promise<void> {
    const h = hello.payload.safeParse(f);
    if (!h.success || h.data.role === "page" || !c.fleet || !c.machine) return shut(ws, "bad_frame");
    const { role, key } = h.data;
    if (h.data.proto !== PROTO) return shut(ws, "proto");
    const pass = parsePass(key);
    if (!pass || pass.fleet !== c.fleet) return shut(ws, "bad_key");
    const who = await fleetStub(this.env, c.fleet).who(key);
    if ("error" in who) {
      log.warn("соединение не принято", { fleet: c.fleet, machine: c.machine, word: who.error, why: who.why });
      return shut(ws, who.error);
    }
    // Host и Keeper — только пропуском этой машины; зритель — устройство, которое до машины достаёт
    const allowed = role === "watch" ? kindOf(who.addr) === "device" && who.machines.includes(c.machine) : who.addr === machineAddr(c.machine);
    if (!allowed) {
      log.warn("соединение не принято", { fleet: c.fleet, machine: c.machine, from: who.addr, word: "forbidden" });
      return shut(ws, "forbidden");
    }
    if (role !== "watch") {
      const was = this.socket(role);
      if (was) {
        // второй вытесняет первого: прежний не считается ушедшим; его ответы уже не придут — ждущие узнают сразу
        for (const [id, w] of this.pending) if (w.role === role) this.settle(fail(id, "offline", (role === "keeper" ? "Keeper" : "Host") + " машины " + c.machine + " подключился заново"));
        was.serializeAttachment({ role: "new" } satisfies Card);
        shut(was, "replaced");
      }
    }
    ws.serializeAttachment({ role, kid: who.kid, addr: who.addr, person: who.person, admin: who.admin, fleet: c.fleet, machine: c.machine, at: Date.now() } satisfies Card);
    // hello.ok — первым кадром принятого соединения: с карточкой роли сокет уже находят запросы и кадры, а Keeper до hello.ok их не ждёт
    send(ws, { type: "hello.ok", addr: who.addr });
    await this.arm();
    if (role === "keeper") await this.rows(fleetStub(this.env, c.fleet), c.machine, { kind: "keeper", on: true, ...(h.data.os ? { os: h.data.os } : {}) });
    log.info("соединение принято", { fleet: c.fleet, machine: c.machine, from: who.addr, role });
  }

  override async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const entering = this.entering.get(ws);
    if (entering) await entering;
    const f = typeof data === "string" ? parseFrame(data) : null;
    const c = cardOf(ws);
    if (c.role === "new") {
      if (!f) return shut(ws, "bad_frame");
      const p = this.enter(ws, c, f).finally(() => this.entering.delete(ws));
      this.entering.set(ws, p);
      return p;
    }
    if (!f || c.role === "page") return;
    if (c.role === "watch") return this.fromWatcher(ws, c, f);
    if (isReply(f)) return this.settle(f);
    if (c.role === "host") return this.fromHost(ws, c, f);
  }

  private async fromWatcher(ws: WebSocket, c: Live, f: Frame): Promise<void> {
    if (!f.id) return;
    if (!WATCHER_ASKS.has(f.type) || typeof f.to !== "string" || kindOf(f.to) !== "session" || machineOf(f.to) !== c.machine) {
      return send(ws, { ...fail(f.id, "unknown_request", "этим соединением идут только session.watch, session.unwatch и session.read сессиям этой машины"), trace: f.trace });
    }
    const host = this.reach(c.fleet, c.machine!, "host");
    if (!host) return send(ws, { ...fail(f.id, "offline", "Host машины " + c.machine + " не на связи"), trace: f.trace });
    const t0 = Date.now();
    const r = await this.ask(host, "host", { ...f, from: c.addr });
    send(ws, { ...r, trace: r.trace ?? f.trace, spans: [...(r.spans ?? []), { part: "platform", ms: Date.now() - t0 }] });
  }

  private async fromHost(ws: WebSocket, c: Live, f: Frame): Promise<void> {
    const machine = c.machine!;
    const fleet = fleetStub(this.env, c.fleet);
    // Картина: кадр сверяется схемой договора; негодный — строка журнала, картина прежняя.
    if (f.type === "machine.hello" || f.type === "session.state") {
      const r = (f.type === "machine.hello" ? machineHello : sessionState).payload.safeParse(f);
      if (!r.success) {
        const issue = r.error.issues[0];
        log.warn("кадр картины от Host не принят", { fleet: c.fleet, machine, type: f.type, trace: f.trace, word: "bad_frame", why: `${issue?.path.join(".") ?? ""} — ${issue?.message ?? ""}` });
        return;
      }
      if ("sessions" in r.data) {
        const { build, sdk, os, sessions } = r.data;
        await this.rows(fleet, machine, { kind: "snapshot", build, sdk, os, sessions: sessions.filter((s) => machineOf(s.callsign) === machine) });
      } else if (machineOf(r.data.callsign) === machine) await this.rows(fleet, machine, { kind: "delta", callsign: r.data.callsign, row: r.data.row });
      return;
    }
    if (Array.isArray(f.to)) {
      // лента: зрителям по адресам
      const to = new Set(f.to);
      for (const o of this.ctx.getWebSockets()) {
        const oc = cardOf(o);
        if (oc.role === "watch" && to.has(oc.addr)) send(o, f);
      }
      return;
    }
    if (typeof f.to !== "string") return;
    const kind = kindOf(f.to);
    if (kind === "device" || kind === "person") {
      for (const o of this.ctx.getWebSockets()) {
        const oc = cardOf(o);
        if (oc.role === "watch" && (oc.addr === f.to || oc.person === f.to)) send(o, f);
      }
      return;
    }
    // адрес доставки — по цели запроса, как на входе служб: запрос Keeper идёт Keeper машины, названной адресом
    const to = deliverTo(contract.request(f.type)?.target ?? "machine", f.to);
    const other = machineOf(to);
    // своей машине Host отвечает сам; через флот к ней идёт только запрос её Keeper
    if (!other || (other === machine && kindOf(to) !== "keeper")) return;
    // отправитель — эта машина или её сессия, которую назвал Host
    const from = typeof f.from === "string" && machineOf(f.from) === machine ? f.from : c.addr;
    const t0 = Date.now();
    let r: Reply | null;
    // права — те же, что на входе служб: «достаёт» и право запроса по договору и записи машины
    const no = (await fleet.reaches(c.person, other)) ? await fleet.gate(c.person, f.type, other) : { word: "forbidden", why: "владелец машины " + machine + " не достаёт до " + other };
    if (no) r = f.id ? fail(f.id, no.word, no.why) : null;
    else if (other === machine) r = await this.deliver(c.fleet, machine, { ...f, to, from });
    else r = await machineStub(this.env, c.fleet, other).deliver(c.fleet, other, { ...f, to, from });
    if (r) send(ws, { ...r, trace: r.trace ?? f.trace, spans: [...(r.spans ?? []), { part: "platform", ms: Date.now() - t0 }] });
  }

  override async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    const c = cardOf(ws);
    if (c.role !== "new" && c.role !== "page") this.left(ws, c);
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, reason);
    } catch {
      // уже закрыто
    }
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    const c = cardOf(ws);
    if (c.role !== "new" && c.role !== "page") this.left(ws, c);
  }
}
