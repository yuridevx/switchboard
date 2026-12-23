// Журнал — одна форма строки во всех частях: Worker'ы, Host, страница. Строка — JSON; trace связывает строки одного запроса.

export type Level = "info" | "warn" | "error";

export type LogLine = {
  /** время, мс */
  t: number;
  level: Level;
  /** часть: platform, services, host, keeper, web */
  part: string;
  /** модуль внутри части */
  module?: string;
  msg: string;
  trace?: string;
  fleet?: string;
  machine?: string;
  /** запрос: имя, отправитель, адресат, длительность, исход */
  type?: string;
  from?: string;
  to?: string;
  ms?: number;
  ok?: boolean;
  word?: string;
  why?: string;
  /** строка об остановке или сбое, записанная уровнем ниже error: отметку ставит тот, кто пишет строку */
  stop?: true;
  [field: string]: unknown;
};

/** Вид строки: stop — остановки и сбои, refuse — отказы запросам, note — остальное. Отказанный запрос остаётся отказом и на уровне error. */
export const lineKind = (l: LogLine): "stop" | "refuse" | "note" => (l.msg === "request" ? (l.ok === false ? "refuse" : "note") : l.stop === true || l.level === "error" ? "stop" : "note");

export type Sink = (line: LogLine) => void;

/** Поля строки. Остановка (stop) без просившего (by) и причины (why) не собирается: «остановлено» без них не говорит ничего. */
export type LogFields = Partial<LogLine> & ({ stop?: never } | { stop: true; by: string; why: string });

export interface Logger {
  info(msg: string, fields?: LogFields): void;
  warn(msg: string, fields?: LogFields): void;
  error(msg: string, fields?: LogFields): void;
  /** тот же журнал с постоянными полями: модуль, trace, машина */
  with(fields: Partial<LogLine>): Logger;
}

/** Приёмник по умолчанию: строка — в консоль своего уровня. */
export const consoleSink: Sink = (l) => (l.level === "error" ? console.error : l.level === "warn" ? console.warn : console.log)(JSON.stringify(l));

export function logger(part: string, sink: Sink = consoleSink, base: Partial<LogLine> = {}): Logger {
  const emit = (level: Level, msg: string, fields?: Partial<LogLine>) => sink({ ...base, ...fields, t: Date.now(), level, part, msg });
  return {
    info: (m, f) => emit("info", m, f),
    warn: (m, f) => emit("warn", m, f),
    error: (m, f) => emit("error", m, f),
    with: (f) => logger(part, sink, { ...base, ...f }),
  };
}

/** Причина ошибки словами. У сбоя сети сообщение fetch одно на все случаи — «fetch failed»; что случилось (сброс, отказ, имя не найдено),
 *  говорят код и слова в cause. */
export function whyOf(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  const c = e.cause as { code?: unknown; message?: unknown } | undefined;
  const code = typeof c?.code === "string" ? c.code : "", said = typeof c?.message === "string" ? c.message : "";
  const more = said.includes(code) ? said : `${code} ${said}`.trim();
  return more ? `${e.message}: ${more}` : e.message;
}

/** Ошибку — в поля строки журнала. */
export function errFields(e: unknown): { why: string; stack?: string } {
  if (e instanceof Error) return { why: whyOf(e), stack: e.stack };
  return { why: String(e) };
}

/** Секундомер отрезка пути. */
export function stopwatch(): () => number {
  const t0 = Date.now();
  return () => Date.now() - t0;
}
