// Окружение Worker'а платформы и общие мелочи двух объектов.
import { env as bound, waitUntil } from "cloudflare:workers";
import { b64url, type CloseWord, consoleSink, type Frame, logger, type LogLine, type Reply, type SessionRow, sha256 } from "@sb/protocol";
import type { FleetObject } from "./fleet.ts";
import type { MachineObject } from "./machine.ts";

export interface Env {
  FLEET: DurableObjectNamespace<FleetObject>;
  MACHINE: DurableObjectNamespace<MachineObject>;
  /** список заведённых флотов: ключ — имя флота. Пишет заведение флота, читает вход платформы (listed) */
  FLEETS: KVNamespace;
  /** очередь журнала флота: строки warn и error платформы; получатель — службы, они пишут строку в историю флота */
  LOG: Queue<LogLine>;
  /** секрет заведения флота (`POST /boot`) */
  BOOT?: string;
  /** отпечаток кода, из которого выложен Worker: ставит выкладка, по нему она решает, тронута ли часть */
  DIGEST?: string;
  /** предел ожидания первого сообщения соединения, мс; по умолчанию HELLO_MS */
  HELLO_MS?: string;
  /** предел ответа машины на запрос, мс; по умолчанию CALL_MS договора */
  CALL_MS?: string;
}

/** Ответ об отпечатке кода — один у Worker'а и у обоих объектов: каждый говорит за код, которым отвечает сам. После выкладки объект ещё
 *  минуты идёт прежним кодом, когда Worker уже новый, — выкладка ждёт, пока новый отпечаток назовут все. */
export const health = (env: Env): Response => Response.json({ ok: true, part: "platform", digest: env.DIGEST });

/** Соединение, которое не представилось за это время, закрывается. */
export const HELLO_MS = 10_000;

/** Вход в объект — один у флота и машины: соединение с карточкой «ещё не представилось»; без `hello` до предела оно не висит. Запрос без подъёма до
 *  WebSocket — вопрос об отпечатке кода: так выкладка видит, что объект уже отвечает новым. */
export function entry(ctx: DurableObjectState, env: Env, request: Request, card: Omit<Extract<Card, { role: "new" }>, "role">): Response {
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return health(env);
  const { 0: webSocket, 1: ws } = new WebSocketPair();
  ctx.acceptWebSocket(ws);
  ws.serializeAttachment({ role: "new", ...card } satisfies Card);
  setTimeout(() => {
    try {
      if (cardOf(ws).role === "new") shut(ws, "hello_timeout");
    } catch {
      // соединение уже закрыто
    }
  }, Number(env.HELLO_MS) || HELLO_MS);
  return new Response(null, { status: 101, webSocket });
}

/** Проверочное слово PKCE: base64url от SHA-256. */
export const s256 = async (text: string): Promise<string> => b64url(await sha256(text));

/** Журнал платформы. Каждая строка идёт в консоль Cloudflare; warn и error с именем флота — ещё и в очередь журнала флота, откуда службы
 *  кладут их в историю: там их находит запрос журнала. Строка без флота остаётся в консоли: в истории у строки без флота нет читателя.
 *  Отправка не держит ответ и доставку кадров; очередь отказала — строка об этом в консоли, повторов и запаса нет. */
export const log = logger("platform", (l) => {
  consoleSink(l);
  if (l.level === "info" || !l.fleet) return;
  // send зовётся внутри обещания: и его синхронный отказ (очередь не привязана) — строка в консоли, а не падение того, кто писал в журнал
  waitUntil(Promise.resolve().then(() => (bound as unknown as Env).LOG.send(l)).catch((e: unknown) => console.warn(JSON.stringify({ t: Date.now(), level: "warn", part: "platform", msg: "строка журнала не ушла в очередь", why: e instanceof Error ? e.message : String(e) }))));
});

export const fleetStub = (env: Env, fleet: string) => env.FLEET.get(env.FLEET.idFromName(fleet));
export const machineStub = (env: Env, fleet: string, machine: string) => env.MACHINE.get(env.MACHINE.idFromName(fleet + "/" + machine));

/** Что объект машины сообщает картине флота. */
export type RowsChange =
  | { kind: "snapshot"; build?: number; sdk?: string; os?: string; sessions: SessionRow[] }
  | { kind: "delta"; callsign: string; row: SessionRow | null }
  | { kind: "offline" }
  | { kind: "keeper"; on: boolean; /** система компьютера из hello Keeper */ os?: string };

/** Кого отключить после отзыва пропуска или смены доступа. */
export type Drop = { kids?: string[]; persons?: string[] };

/** Карточка соединения: переживает усыпление объекта. */
export type Card =
  | { role: "new"; fleet?: string; machine?: string; to?: string }
  | { role: "page" | "host" | "keeper" | "watch"; kid: string; addr: string; person: string; fleet: string; machine?: string; /** сессия, чью ленту слушает зритель */ to?: string; /** когда вошло: точка отсчёта молчания до первого сигнала */ at?: number };

export const cardOf = (ws: WebSocket): Card => (ws.deserializeAttachment() as Card | null) ?? { role: "new" };

export function send(ws: WebSocket, f: Frame): void {
  try {
    ws.send(JSON.stringify(f));
  } catch {
    // соединение уже закрыто — его уберёт webSocketClose
  }
}

/** Ответ с отрезком пути платформы: сколько он шёл с t0. */
export const spanned = (r: Reply, f: Frame, t0: number): Reply => ({ ...r, trace: r.trace ?? f.trace, spans: [...(r.spans ?? []), { part: "platform", ms: Date.now() - t0 }] });

/** Закрыть соединение словом; слово читает клиент и решает, переподключаться ли. */
export function shut(ws: WebSocket, word: CloseWord): void {
  try {
    ws.close(word === "replaced" || word === "bye" ? 1000 : 1008, word);
  } catch {
    // уже закрыто
  }
}

/** Ответить на закрытие тем же кодом: у спящего соединения объекта ответ шлёт не среда, а код — без него другая сторона конца не дождётся. */
export function closeBack(ws: WebSocket, code: number, reason: string): void {
  try {
    ws.close(code === 1005 || code === 1006 ? 1000 : code, reason);
  } catch {
    // уже закрыто
  }
}

const ALPHA = "abcdefghijklmnopqrstuvwxyz0123456789";
export function randomText(n: number): string {
  const r = crypto.getRandomValues(new Uint8Array(n));
  let s = "";
  for (const b of r) s += ALPHA[b % ALPHA.length];
  return s;
}
