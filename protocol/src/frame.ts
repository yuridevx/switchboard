// Конверт кадра, адреса, пропуск, пределы и слова отказа. Имён запросов модулей не знает.
import type { Known, RefusalWord } from "./refusals.ts";

/** Отрезок пути запроса: какая часть сколько работала. Каждая часть на обратном пути дописывает свой. */
export type Span = { part: string; ms: number };

/** Кадр. Поля владельца имени лежат рядом с конвертом. */
export type Frame = {
  type: string;
  /** у запроса: ждёт reply с тем же id */
  id?: string;
  /** адресат: сессия `site@laptop`, машина `@laptop`, человек `~a@b.c`, устройство `pult~a@b.c` */
  to?: string | string[];
  /** отправитель; ставит вход, не клиент */
  from?: string;
  /** сквозной номер запроса: рождается у того, кто начал, идёт через все части и в журналы */
  trace?: string;
  /** метка человека: запрос со страницы, за которой он сидит, — с компьютера или телефона. Ставит только она; у скриптов, проверок, инструментов и сессий метки нет */
  hand?: "pc" | "phone";
  [field: string]: unknown;
};

export type Reply = {
  type: "reply";
  id: string;
  ok: boolean;
  result?: unknown;
  /** слово отказа */
  error?: string;
  /** причина словами для человека и журнала */
  why?: string;
  /** у отказа offline: кадр адресату ушёл, а связь оборвалась до ответа — исполнен ли запрос, неизвестно, и повтор мог бы его задвоить */
  sent?: true;
  trace?: string;
  spans?: Span[];
};

export const CALL_MS = 120_000;
export const READ_MS = 10_000;
export const MAX_FRAME = 32 * 1024 * 1024;
/** Версия конверта: меняется только при несовместимой правке самого конверта. */
export const PROTO = 2;

/** Общие слова отказа; свои слова модуль называет в своём договоре. */
export const WORDS = {
  bad_frame: "кадр не разобран",
  bad_input: "ввод не подходит под схему",
  bad_key: "пропуск не принят",
  forbidden: "нет права",
  unknown_request: "такого запроса здесь нет",
  offline: "адресат не на связи",
  timeout: "ответа нет за отведённое время",
  module_failed: "ошибка в модуле",
  too_large: "кадр больше предела",
  not_found: "не найдено",
} as const;
export type Word = keyof typeof WORDS;
/** Слова, которыми закрывается соединение: слово читает другая сторона. stop — после него не переподключаются. */
export const CLOSE_WORDS = {
  /** пропуск не принят */
  bad_key: { stop: true },
  /** пропуск отозван */
  revoked: { stop: true },
  /** пропуску сюда нельзя */
  forbidden: { stop: true },
  /** конверт не той версии */
  proto: { stop: true },
  /** пришёл второй с тем же именем */
  replaced: { stop: true },
  /** первый кадр — не hello или кадр не разобран */
  bad_frame: { stop: false },
  /** соединение не представилось за отведённое время */
  hello_timeout: { stop: false },
  /** соединение молчит дольше двух тактов сигнала */
  silent: { stop: false },
  /** доступ изменился: флот отдаст новую картину новому соединению */
  access: { stop: false },
  /** клиент закрыл соединение сам */
  bye: { stop: false },
  /** клиент не дождался pong и закрыл соединение */
  ping: { stop: false },
} as const satisfies Partial<Record<RefusalWord | "bye" | "ping", { stop: boolean }>>;
export type CloseWord = keyof typeof CLOSE_WORDS;
/** Слова закрытия, после которых не переподключаются. */
export const STOP_WORDS = (Object.keys(CLOSE_WORDS) as CloseWord[]).filter((w) => CLOSE_WORDS[w].stop);

/** Отказ словом: бросается в обработчике, вход превращает его в reply. */
export class Refusal<W extends string = string> extends Error {
  word: string;
  why?: string;
  constructor(word: Known<W>, why?: string) {
    super(why ? `${word}: ${why}` : word);
    this.word = word;
    this.why = why;
  }
}

/** Причина отказа или ошибки словами — для строки журнала и чужого отказа. */
export const say = (e: unknown): string => (e as Refusal).why ?? (e as Error).message ?? String(e);

export const ok = (id: string, result?: unknown): Reply => (result === undefined ? { type: "reply", id, ok: true } : { type: "reply", id, ok: true, result });
export const fail = <W extends string>(id: string, error: Known<W>, why?: string): Reply => (why ? { type: "reply", id, ok: false, error, why } : { type: "reply", id, ok: false, error });
export const isReply = (f: Frame): f is Reply => f.type === "reply" && typeof f.id === "string" && typeof f.ok === "boolean";

/** Разбор текста кадра; не кадр — null. */
export function parseFrame(text: string): Frame | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const f = v as Frame;
  if (typeof f.type !== "string" || !f.type) return null;
  if (f.id !== undefined && typeof f.id !== "string") return null;
  return f;
}

let seq = 0;
/** Короткий случайный номер: для id запроса и trace. */
export function newId(prefix = ""): string {
  const r = crypto.getRandomValues(new Uint8Array(9));
  let s = "";
  for (const b of r) s += b.toString(36).padStart(2, "0");
  return prefix + s.slice(0, 12) + (seq++ % 36).toString(36);
}

/* ===== Адреса =====
   служба `.archive` · keeper машины `.keeper@laptop` · машина `@laptop` · сессия `site@laptop` · человек `~a@b.c` · устройство `pult~a@b.c` */

export type AddrKind = "service" | "keeper" | "machine" | "session" | "person" | "device";

/** Правило имени: флот, машина, сессия, служба, устройство, проект. */
export const NAME = /^[a-z0-9][a-z0-9_-]{0,62}$/i;
const EMAIL = /^[^\s@~]+@[^\s@~]+\.[^\s@~]+$/;

export function kindOf(a: unknown): AddrKind | null {
  if (typeof a !== "string" || !a) return null;
  const tilde = a.indexOf("~");
  if (tilde >= 0) {
    const dev = a.slice(0, tilde), mail = a.slice(tilde + 1);
    if (!EMAIL.test(mail)) return null;
    if (!dev) return "person";
    return NAME.test(dev) ? "device" : null;
  }
  const at = a.indexOf("@");
  if (a.startsWith(".")) {
    if (at < 0) return NAME.test(a.slice(1)) ? "service" : null;
    return a.slice(1, at) === "keeper" && NAME.test(a.slice(at + 1)) ? "keeper" : null;
  }
  if (at < 0) return null;
  const name = a.slice(0, at), machine = a.slice(at + 1);
  if (!NAME.test(machine)) return null;
  if (!name) return "machine";
  return NAME.test(name) ? "session" : null;
}

/** Модуль-хозяин запросов службы по её адресу: `.prefs` → prefs, объект флота `.fleet` → fleet; не служба — null.
 *  Имя службы и есть owner её запросов: по нему страница узнаёт, чьи ответы устарели после кадра changed. */
export const serviceOf = (a: unknown): string | null => (kindOf(a) === "service" ? (a as string).slice(1) : null);

/** Машина адреса: у сессии, машины и keeper; иначе null. */
export function machineOf(a: string): string | null {
  const k = kindOf(a);
  return k === "session" || k === "machine" || k === "keeper" ? a.slice(a.indexOf("@") + 1) : null;
}

/** Человек адреса: `~почта` у человека и устройства; иначе null. */
export function personOf(a: string): string | null {
  const k = kindOf(a);
  return k === "person" || k === "device" ? a.slice(a.indexOf("~")) : null;
}

/** Адрес человека: он сам или его устройство. */
export const isHuman = (a: unknown): a is string => typeof a === "string" && personOf(a) !== null;

export const sessionName = (callsign: string): string => callsign.slice(0, callsign.indexOf("@"));
export const machineAddr = (machine: string): string => "@" + machine;
export const keeperAddr = (machine: string): string => ".keeper@" + machine;

/* ===== Пропуск =====
   `флот:номер:секрет`. Кто за ним стоит, знает только объект флота; хранится хэш секрета. Приглашение — той же формы. */

export type Pass = { fleet: string; kid: string; secret: string };

export function parsePass(key: unknown): Pass | null {
  if (typeof key !== "string") return null;
  const p = key.split(":");
  if (p.length !== 3) return null;
  const [fleet, kid, secret] = p as [string, string, string];
  if (!NAME.test(fleet) || !/^[a-z0-9]{6,32}$/.test(kid) || secret.length < 16) return null;
  return { fleet, kid, secret };
}

export const formatPass = (p: Pass): string => `${p.fleet}:${p.kid}:${p.secret}`;

/** Байты текстом: шестнадцатерично и base64url без дополнения. */
export const hex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const b64url = (b: Uint8Array): string => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64url = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
export const sha256 = async (data: string | ArrayBuffer | Uint8Array<ArrayBuffer>): Promise<Uint8Array> => new Uint8Array(await crypto.subtle.digest("SHA-256", typeof data === "string" ? new TextEncoder().encode(data) : data));
export const sha256hex = async (data: string | ArrayBuffer | Uint8Array<ArrayBuffer>): Promise<string> => hex(await sha256(data));

/** Что токен доступа вида JWT говорит о себе (его вторая часть); не того вида — пусто. Подпись не сверяется: токен свой. */
export function claimsOf(jwt: string): Record<string, unknown> {
  try {
    return JSON.parse(new TextDecoder().decode(unb64url(jwt.split(".")[1]!))) ?? {};
  } catch {
    return {};
  }
}

/** Кто пришёл — ответ объекта флота на пропуск. */
export type Who = {
  kid: string;
  /** адрес предъявителя: устройство, машина или сессия (машина назвала позывной) */
  addr: string;
  /** человек, от чьего имени он действует: владелец машины или хозяин устройства */
  person: string;
  admin: boolean;
  /** пришла сессия — её проект из картины флота; вне проекта или строки ещё нет — нет и поля */
  project?: string;
  /** машины, до которых достаёт */
  machines: string[];
  /** те из них, что для скриптов (один Keeper, сессий не держат); поля нет — таких нет */
  scripts?: string[];
  /** пришла машина, у которой свой адрес выхода в сеть (foreign в её строке): лестница аккаунтов даёт ей только аккаунты со своим прокси */
  foreign?: true;
};

/** Достаёт ли пришедший до машины: правило считает объект флота, здесь — только сверка со списком. */
export const canReach = (who: Pick<Who, "machines">, machine: string): boolean => who.machines.includes(machine);

/** Таймер предела: поставить и снять. Без него предел считает таймер среды; у кого свои часы — даёт их. */
export type Timer = { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void };

/** Дольше этого таймер среды не держит: срок длиннее он кончает сразу. Кто ждёт дальнего часа, ставит таймер на столько и встаёт заново. */
export const TIMER_MAX = 2 ** 31 - 1;

const envTimer: Timer = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };

/** Предел ожидания: успела — её ответ, нет — отказ timeout со словом why; функция why даёт свой отказ.
 *  Саму работу не прерывает: что прервать, знает вызывающий. Таймер снят, как только работа ответила. */
export function within<T>(p: Promise<T> | T, ms = CALL_MS, why: string | (() => Error) = "нет ответа", timer: Timer = envTimer): Promise<T> {
  return new Promise<T>((res, rej) => {
    const t = timer.setTimeout(() => rej(typeof why === "string" ? new Refusal("timeout", why) : why()), ms);
    Promise.resolve(p).then(
      (v) => (timer.clearTimeout(t), res(v)),
      (e) => (timer.clearTimeout(t), rej(e)),
    );
  });
}

/** Запрос в сеть с пределом на весь вызов вместе с чтением тела: успел — итог read, нет — отказ timeout.
 *  В обоих исходах запрос снят (abort). */
export function fetched<T>(f: typeof fetch, url: string, init: RequestInit, read: (res: Response) => Promise<T> | T, ms = CALL_MS, why = "нет ответа", timer?: Timer): Promise<T> {
  const stop = new AbortController();
  return within(f(url, { ...init, signal: stop.signal }).then(read), ms, why, timer).finally(() => stop.abort());
}
