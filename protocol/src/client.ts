// Общий клиент флота: один типизированный вызов для страницы, Host, служб и скриптов; соединение с переподключением.
import type { InputOf, OutputOf, RequestDef } from "./define.ts";
import { fetched, type Frame, isReply, machineOf, newId, parseFrame, parsePass, PROTO, Refusal, type Reply, type Span, STOP_WORDS } from "./frame.ts";
import { whyOf } from "./log.ts";
import { type RefusalWord, sayWord } from "./refusals.ts";

/** Провод: как кадр-запрос доходит до входа и как открыть соединение. Настоящий — httpTransport; у страницы в прототипе — мок. */
export interface Transport {
  /** запрос: кадр с id → ответ. as — от имени какой своей сессии просит машина: вход служб судит и доставляет от неё */
  call(f: Frame, as?: string): Promise<Reply>;
  /** соединение: role page — картина флота; watch — лента сессии to: пока оно стоит, устройство — её зритель */
  /** onState: why — слово закрытия у stopped (revoked, bad_key, proto…); у closed — что решил сам клиент: open — сокет не открылся, ping — замолчал; onPause — сколько мс до следующей попытки подключиться */
  open(role: "page" | "watch", opts: { to?: string; onFrame: (f: Frame) => void; onState?: (s: LinkState, why?: string) => void; onPause?: (ms: number) => void }): Link;
}

export type LinkState = "connecting" | "open" | "closed" | "stopped";
export interface Link {
  /** кадр в открытое соединение; соединения нет — кадр не уходит, ответ false: что с ним делать, решает вызывающий */
  send(f: Frame): boolean;
  /** проверить сейчас: стоит — спросить ping, ждёт паузы — подключиться. Повод знает хозяин: сеть вернулась, компьютер проснулся */
  wake?(): void;
  close(): void;
}

export class CallError extends Refusal {
  trace?: string;
  spans?: Span[];
  constructor(word: string, why: string | undefined, trace?: string, spans?: Span[]) {
    super(word, why);
    this.trace = trace;
    this.spans = spans;
  }
}

/** Отказы, причина которых написана машинам — имя поля, слова среды: человеку её не показывают, она в журнале. */
const MACHINE_WHY = new Set<string>(["module_failed", "records_failed", "old_workshop"] satisfies RefusalWord[]);
/** Ошибка запроса — человеку: слово отказа по-русски и причина. offline без отрезков частей сказал не вход, а сам провод: до флота запрос не
 *  дошёл или ответ потерялся. */
export function sayError(e: unknown): string {
  if (!(e instanceof CallError)) return e instanceof Error ? e.message : String(e);
  if (e.word === "offline" && !e.spans) return "Нет связи с флотом";
  return sayWord(e.word) + (e.why && !MACHINE_WHY.has(e.word) ? `: ${e.why}` : "");
}

export interface Api {
  /** вызвать запрос договора; отказ — исключение CallError со словом */
  call<D extends RequestDef<any, any>>(def: D, input: InputOf<D>, opts?: { trace?: string; as?: string }): Promise<OutputOf<D>>;
  transport: Transport;
}

export function createApi(transport: Transport): Api {
  return {
    transport,
    async call(def, input, opts) {
      const f: Frame = { ...(input as object), type: def.name, id: newId("r"), trace: opts?.trace ?? newId("t") };
      const r = await transport.call(f, opts?.as);
      if (!r.ok) throw new CallError(r.error ?? "module_failed", r.why, r.trace ?? f.trace, r.spans);
      return r.result as never;
    },
  };
}

export type SocketLike = { send(data: string): void; close(code?: number, reason?: string): void; addEventListener(type: string, fn: (e: any) => void): void; readyState: number };

/** Ping соединения: текст "ping", relay отвечает "pong" автоответом; pong не пришёл до следующего ping — соединение мёртвое. */
export const PING_MS = 10_000;

/** Соединение с переподключением: пауза растёт и разбросана, чтобы после обновления платформы все не пришли разом.
 *  Молчаливый обрыв (сеть перестала подтверждать, закрытия нет) ловит ping: за PING_MS без pong — закрыть и подключиться снова. */
export function socketLink(o: {
  url: string;
  hello: Frame;
  onFrame: (f: Frame) => void;
  onState?: (s: LinkState, why?: string) => void;
  /** пауза перед следующей попыткой, мс */
  onPause?: (ms: number) => void;
  WebSocket?: new (url: string) => SocketLike;
}): Link {
  const WS = o.WebSocket ?? ((globalThis as any).WebSocket as new (url: string) => SocketLike);
  let ws: SocketLike | null = null, closed = false, tries = 0, timer: ReturnType<typeof setTimeout> | null = null;
  let ping: ReturnType<typeof setInterval> | null = null, heard = true;
  const stopPing = () => {
    if (ping) clearInterval(ping);
    ping = null;
  };
  /** Соединение мёртвое, закрытия от сети не будет: отпустить и подключиться снова. */
  const drop = (s: SocketLike, why: string) => {
    ws = null;
    s.close(4000, why);
    lost(why);
  };
  /** Такт соединения. Пока сокет открывается — предел открытия: сеть, замолчавшая посреди подключения, закрытия не пришлёт, второй такт без него —
   *  обрыв. Открыт — живость: за прошлый такт pong не пришёл — до relay наши пакеты не доходят. */
  const beat = (s: SocketLike) => {
    let waits = 0;
    stopPing();
    ping = setInterval(() => {
      if (s.readyState === 0) return void (++waits === 2 && drop(s, "open"));
      // соединение уже закрывается: слать некуда — дальше работает событие close
      if (s.readyState !== 1) return;
      if (heard) return void ((heard = false), s.send("ping"));
      drop(s, "ping");
    }, PING_MS);
  };
  // обрыв: соединение отпущено, «нет связи», новое — после паузы
  const lost = (why?: string) => {
    stopPing();
    o.onState?.("closed", why);
    const pause = Math.min(30_000, 500 * 2 ** tries++) * (0.5 + Math.random());
    o.onPause?.(pause);
    timer = setTimeout(() => connect(), pause);
  };
  // quiet — переподключение по слову access: флот сам закрыл соединение, чтобы отдать новую картину; обрывом это не считается
  const connect = (quiet = false) => {
    if (closed) return;
    if (!quiet) o.onState?.("connecting");
    const s = (ws = new WS(o.url));
    /** вход ответил кадром: соединение принято. Открытый сокет — ещё нет: hello может быть не разобран, отклонён или ждать ответа флота */
    let accepted = false;
    beat(s);
    s.addEventListener("open", () => {
      s.send(JSON.stringify(o.hello));
      heard = true;
      beat(s);
    });
    s.addEventListener("message", (e: { data: unknown }) => {
      // живость — только pong: входящие кадры доходят и тогда, когда наши пакеты до relay уже не доходят
      if (e.data === "pong") return void (heard = true);
      const f = typeof e.data === "string" ? parseFrame(e.data) : null;
      if (!f) return;
      // сервер ответил кадром — соединение принято: отсчёт пауз с начала. Открытие сокета этого не доказывает:
      // вход, который отклоняет hello сразу за открытием, иначе получал бы клиентов без паузы
      tries = 0;
      // «на связи» — с первого кадра входа (hello.ok объекта машины, картина объекта флота), а не с открытия сокета: до него вход
      // кадров этому соединению не шлёт — подписка зрителя, ушедшая раньше, осталась бы без ленты
      if (!accepted) ((accepted = true), o.onState?.("open"));
      o.onFrame(f);
    });
    s.addEventListener("close", (e: { reason?: string; code?: number }) => {
      if (ws !== s) return;
      ws = null;
      stopPing();
      if (closed) return;
      if (e.reason && (STOP_WORDS as string[]).includes(e.reason)) {
        closed = true;
        o.onState?.("stopped", e.reason);
        return;
      }
      if (e.reason === "access") return connect(true);
      lost(e.reason || `закрыто с той стороны, код ${e.code ?? "не назван"}`);
    });
    s.addEventListener("error", () => {});
  };
  connect();
  return {
    send(f) {
      if (!ws || ws.readyState !== 1) return false;
      ws.send(JSON.stringify(f));
      return true;
    },
    wake() {
      if (closed) return;
      if (!ws) {
        if (timer) clearTimeout(timer);
        tries = 0;
        return connect();
      }
      if (ws.readyState !== 1) return;
      heard = false;
      ws.send("ping");
      beat(ws);
    },
    close() {
      closed = true;
      if (timer) clearTimeout(timer);
      stopPing();
      ws?.close(1000, "bye");
    },
  };
}

/** Слова отказа самого провода: вход не ответил кадром. Запрос при этом мог дойти и исполниться — это «нет ответа», а не отказ службы. */
export const NO_REPLY: ReadonlySet<string> = new Set(["offline", "timeout", "bad_frame"]);

/** Настоящий провод: POST /call и WebSocket на /f и /m/<машина> одного адреса флота. */
export function httpTransport(o: { base: string; key: string; fetch?: typeof fetch; WebSocket?: new (url: string) => SocketLike }): Transport {
  const f = o.fetch ?? fetch;
  const wsBase = o.base.replace(/^http/, "ws");
  return {
    async call(frame, as) {
      let got: { text: string; status: number };
      try {
        got = await fetched(f, o.base + "/call", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + o.key, ...(as ? { "x-sb-as": as } : {}) }, body: JSON.stringify(frame) }, async (res) => ({ text: await res.text(), status: res.status }));
      } catch (e) {
        return { type: "reply", id: frame.id!, ok: false, error: e instanceof Refusal ? e.word : "offline", why: whyOf(e), trace: frame.trace };
      }
      const r = parseFrame(got.text);
      if (!r || !isReply(r)) return { type: "reply", id: frame.id!, ok: false, error: "bad_frame", why: "вход ответил не кадром, HTTP " + got.status, trace: frame.trace };
      return r;
    },
    open(role, opts) {
      const fleet = parsePass(o.key)?.fleet ?? "";
      const url = role === "page" ? wsBase + "/f/" + fleet : `${wsBase}/m/${fleet}/${machineOf(opts.to!)}?to=${opts.to}`;
      return socketLink({ url, hello: { type: "hello", proto: PROTO, key: o.key, role }, onFrame: opts.onFrame, onState: opts.onState, onPause: opts.onPause, WebSocket: o.WebSocket });
    },
  };
}
