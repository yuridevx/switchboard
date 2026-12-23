// Машина: папки для выбора и журнал машины (строки Host, Keeper и держателей).
// Журнал машины и файлы разговоров уходят в историю флота (ClickHouse) пачками с места остановки: файл на машине — источник, вызовы модели отправку не ждут.
import { existsSync, readdirSync } from "node:fs";
import { type FileHandle, open, readdir, readFile, stat, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { filesPut, lineKind, TALK_BLOBS, TALK_FILE, logWrite, MAX_FRAME, obsMetrics, proxyFetch, Refusal, type HostMetrics, type InputOf, type LogLine, type TalkRecord, within } from "@sb/protocol";
import type { Window } from "../../core/meter.ts";
import type { Ctx, HostApi, Module } from "../../core/contract.ts";
import { clientPath, tildePath } from "../../core/paths.ts";
import { storePut } from "../files/contract.ts";

/** Ошибка ОС → слово договора; остальное — ошибка модуля. */
const WORDS: Record<string, string> = { ENOENT: "not_found", ENOTDIR: "not_found", ENAMETOOLONG: "not_found", EACCES: "no_access", EPERM: "no_access" };
const FILE = /^[a-z]+-(\d{4}-\d{2}-\d{2})\.jsonl$/;

type JournalQuery = { part?: string; level?: "info" | "warn" | "error"; before?: number; limit?: number; of?: string; session?: string; since?: number; kind?: "stop" | "refuse" | "note" };
const RANK = { info: 0, warn: 1, error: 2 };

/** Строки журнала машины до before, новые первыми. Чтение не держит поток Host; остановка Host его обрывает. */
async function journal(dir: string, q: JournalQuery, signal: AbortSignal): Promise<{ lines: LogLine[]; cut: boolean }> {
  const limit = q.limit ?? 200;
  const before = q.before ?? Number.MAX_SAFE_INTEGER;
  const names = await readdir(dir).catch(() => [] as string[]);
  const dayOf = (name: string) => FILE.exec(name)?.[1];
  const lastDay = q.before === undefined ? "9999" : new Date(before).toISOString().slice(0, 10);
  const days = [...new Set(names.map(dayOf))].filter((d): d is string => !!d && d <= lastDay).sort().reverse();
  const since = q.since ?? 0;
  const firstDay = q.since === undefined ? "0000" : new Date(since).toISOString().slice(0, 10);
  // строка о сессии называет её полем callsign или адресатом запроса
  const about = (l: LogLine) => l.callsign === q.session || l.to === q.session;
  const wanted = (l: LogLine) =>
    typeof l.t === "number" && l.t < before && l.t >= since && (!q.part || l.part === q.part) && (!q.level || RANK[l.level] >= RANK[q.level]) && (!q.of || l.trace === q.of) &&
    (!q.session || about(l)) && (!q.kind || lineKind(l) === q.kind);
  const found: LogLine[] = [];
  for (const day of days) {
    if (found.length > limit || day < firstDay) break;
    const lines: LogLine[] = [];
    // файл разговора — записи истории разговоров, не строки журнала
    for (const n of names.filter((x) => dayOf(x) === day && !TALK_FILE.test(x) && (!q.part || x.startsWith(`${q.part}-`)))) {
      for (const text of (await readFile(join(dir, n), { encoding: "utf8", signal })).split("\n")) {
        if (!text) continue;
        try {
          const l = JSON.parse(text) as LogLine;
          if (wanted(l)) lines.push(l);
        } catch {
          // недописанная строка — не запись
        }
      }
    }
    // строк дня бывают сотни тысяч: раскрытие в аргументы push упирается в стек
    for (const l of lines.sort((a, b) => b.t - a.t)) found.push(l);
  }
  return { lines: found.slice(0, limit), cut: found.length > limit };
}

/** Адрес службы ключей — отправителя просьбы сходить к провайдеру. */
const KEYS = ".keys";
/** Как часто Host отдаёт свои числа службе наблюдения. */
export const METRICS_MS = 60_000;
/** Как часто машина смотрит, не дописан ли журнал: отставание истории флота от файла. Пока есть что слать, пачки идут подряд. */
export const SHIP_MS = 5_000;
/** Через сколько машина шлёт пачку снова после отказа истории флота. */
export const SHIP_RETRY_MS = 60_000;
/** Срок одной пачки: служба пишет её в ClickHouse внутри запроса. */
const SHIP_CALL_MS = 60_000;
/** Сколько суток после своего дня файл разговора лежит на машине, хотя ушёл в историю целиком: база истории поднимается из ночной копии, а записи
 *  новее копии досылаются из этих файлов. */
const TALK_KEEP_DAYS = 3;
/** Пачка строк, байты файла: в кадр она идёт строками JSON (экранирование удлиняет), служба держит её в памяти Worker'а несколько раз. */
const BATCH = MAX_FRAME / 8;

/** Места отправки: файл журнала → сколько его байт пройдено отправкой. skipped — файлы, где пройденное в историю флота ушло не всё:
 *  строка длиннее пачки осталась только на диске. */
type Shipped = { sent: Record<string, number>; skipped?: string[] };
/** Кусок файла в пачке. */
type Part = { file: string; pos: number; lines: string[]; next: number };

/** Отказ службы флота — истории или хранилища файлов: строки ждут в файле. Всё остальное в отправке — сбой чтения своих файлов. */
class Declined {
  readonly cause: unknown;
  constructor(cause: unknown) {
    this.cause = cause;
  }
}
const asked = <T>(call: Promise<T>): Promise<T> => call.catch((e: unknown) => { throw new Declined(e); });

/** Следующая пачка: по куску от каждого файла, дописанного после своего места, — целые строки, вместе не больше предела; more — остаток не влез или
 *  за длинной строкой есть ещё. Файлы разговоров — раньше файлов журнала: запись конца хода ждут читатель истории и перевод на другой харнес.
 *  Строка длиннее пачки — кусок без строк с местом за концом этой строки. unread — файл не прочитан: он держит только себя. */
async function nextBatch(dir: string, sent: Record<string, number>, limit: number): Promise<{ parts: Part[]; more: boolean; unread?: string }> {
  const talkFirst = (n: string) => (TALK_FILE.test(n) ? 0 : 1);
  const names = (await readdir(dir).catch(() => [] as string[])).filter((n) => FILE.test(n)).sort((a, b) => talkFirst(a) - talkFirst(b) || (a < b ? -1 : 1));
  const parts: Part[] = [];
  let left = limit, more = false, unread: string | undefined;
  for (const file of names) {
    const pos = sent[file] ?? 0;
    try {
      const path = join(dir, file), { size } = await stat(path);
      if (size <= pos) continue;
      const fd = await open(path, "r");
      try {
        const buffer = Buffer.alloc(Math.min(left, size - pos));
        const { bytesRead } = await fd.read(buffer, 0, buffer.length, pos);
        const end = buffer.subarray(0, bytesRead).lastIndexOf(0x0a);
        if (end >= 0) {
          parts.push({ file, pos, lines: buffer.subarray(0, end).toString("utf8").split("\n"), next: pos + end + 1 });
          left -= end + 1;
        }
        // файл прочитан до конца: недописанная строка ждёт своего конца
        if (pos + bytesRead >= size) continue;
        more = true;
        // не влезло: остаток — следующей пачкой
        if (parts.length) break;
        // строка длиннее пачки: место встаёт за её конец, а не в её середину. Конца ещё нет — строка дописывается, файл ждёт
        const next = await lineEnd(fd, pos + bytesRead, limit);
        if (next) {
          parts.push({ file, pos, lines: [], next });
          break;
        }
        more = false;
      } finally {
        await fd.close();
      }
    } catch (e) {
      unread ??= `${file}: ${(e as Error).message}`;
    }
  }
  return { parts, more, ...(unread ? { unread } : {}) };
}
/** Место за концом строки, которая тянется через at; конца в файле ещё нет — undefined. */
async function lineEnd(fd: FileHandle, at: number, step: number): Promise<number | undefined> {
  const buffer = Buffer.alloc(step);
  for (let read = step; read === step; at += read) {
    ({ bytesRead: read } = await fd.read(buffer, 0, step, at));
    const nl = buffer.subarray(0, read).indexOf(0x0a);
    if (nl >= 0) return at + nl + 1;
  }
  return undefined;
}

export function make({ home = homedir(), metricsMs = METRICS_MS, shipMs = SHIP_MS, batch = BATCH }: { home?: string; metricsMs?: number; shipMs?: number; batch?: number } = {}): Module {
  let host: HostApi;
  /** закрыть окно счётчиков Host: даёт ядро перед start */
  let take: () => Window;
  let timer: unknown;
  /** Числа Host: сессии и очередь — как есть сейчас; время провайдера, сбои и возобновления — за окно. */
  const numbers = (w: Window): HostMetrics => {
    const sessions: Record<string, number> = {};
    let queue = 0;
    for (const s of host.sessions()) {
      sessions[s.state] = (sessions[s.state] ?? 0) + 1;
      queue += s.info.queue;
    }
    const p = w.times.provider;
    return {
      at: host.clock.now(), sessions, queue,
      provider: { n: p?.n ?? 0, p50: p?.p50 ?? 0, p95: p?.p95 ?? 0, failed: w.counts["provider.failed"] ?? 0, retries: w.counts["provider.retry"] ?? 0 },
      crashes: w.counts["session.crash"] ?? 0, resumes: w.counts["session.resume"] ?? 0,
    };
  };
  /** Такт: закрыть окно и отдать числа службе; служба не ответила — строка журнала, следующее окно уйдёт своим тактом. */
  const tick = async () => {
    await host.call(obsMetrics, numbers(take())).catch((e: unknown) => host.log.warn("metrics", { word: (e as { word?: string }).word ?? "offline", why: (e as Error).message }));
  };
  let stopped = false;
  let shipTimer: unknown;
  /** история флота не приняла пачку: строка журнала — одна на отказ и одна на возврат */
  let behind = false;
  /** файл журнала не прочитан: следующий проход — через минуту, а не тактом */
  let unread = false;
  /** отправка идёт: такт не ждёт; again — за это время кончился ход: после прохода нужен ещё один */
  let shipping = false, again = false;
  /** Файл разговора старше TALK_KEEP_DAYS, ушедший в историю целиком, на машине больше не нужен: хвост зрителю отдаёт история. Файлы журнала остаются —
   *  их читает журнал машины. Файл с пропущенной строкой остаётся тоже: эта запись есть только в нём. */
  const sweep = async ({ sent, skipped = [] }: Shipped) => {
    const oldest = new Date(host.clock.now() - TALK_KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
    for (const [file, pos] of Object.entries(sent)) {
      const day = TALK_FILE.exec(file)?.[1];
      if (!day || day >= oldest || skipped.includes(file)) continue;
      const path = join(host.journalDir, file);
      if ((await stat(path).catch(() => null))?.size === pos) await unlink(path);
    }
  };
  /** Вложения записей пачки — в хранилище файлов флота раньше самих записей: читатель истории находит файл по хэшу из записи.
   *  Файл вложения лежит рядом с файлами разговора, пока не ушёл; хранилище просит только то содержимое, которого у него ещё нет. */
  const attach = async (lines: string[]) => {
    const dir = join(host.journalDir, TALK_BLOBS);
    const hashes = new Set<string>();
    for (const l of lines) {
      if (!l.includes('"pics"') && !l.includes('"more"')) continue;
      const r = JSON.parse(l) as TalkRecord;
      if (r.kind !== "tool") continue;
      for (const p of r.pics ?? []) if (p.hash) hashes.add(p.hash);
      if (r.more?.hash) hashes.add(r.more.hash);
    }
    const waiting = [...hashes].filter((h) => existsSync(join(dir, h)));
    if (!waiting.length) return;
    const files = await Promise.all(waiting.map(async (hash) => ({ hash, size: (await stat(join(dir, hash))).size })));
    const { upload } = await asked(within(host.call(filesPut, { files }), SHIP_CALL_MS, `служба файлов не ответила за ${SHIP_CALL_MS / 1000} с`, host.clock));
    for (const [hash, url] of Object.entries(upload)) {
      const body = await readFile(join(dir, hash));
      await asked(storePut(url, body, AbortSignal.timeout(SHIP_CALL_MS)));
    }
    for (const hash of waiting) await unlink(join(dir, hash));
  };
  /** Запись разговора для истории флота: без src — источник записи у держателя нужен только ядру Host и живёт в файле разговора машины. */
  const abroad = (line: string): string => {
    if (!line.includes('"src"')) return line;
    const { src: _, ...r } = JSON.parse(line) as TalkRecord;
    return JSON.stringify(r);
  };
  /** Отправка журнала: пачка на все файлы разом, в полёте одна, места файлов сдвигаются только после ответа службы. Отказ — строки ждут в файлах, та же
   *  пачка уйдёт снова через минуту. Дописанное, пока шёл запрос, ждёт такта: иначе занятая машина слала бы без остановки, по строке в запросе. */
  const ship = async () => {
    const places = host.store<Shipped>();
    shipping = true;
    again = false;
    unread = false;
    try {
      for (;;) {
        const { sent, skipped = [] } = places.get() ?? { sent: {} };
        const b = await nextBatch(host.journalDir, sent, batch);
        if (stopped) break;
        if (b.parts.length) {
          const full = b.parts.filter((p) => p.lines.length), long = b.parts.filter((p) => !p.lines.length);
          for (const p of full) if (TALK_FILE.test(p.file)) await attach(p.lines).catch((e: unknown) => { throw e instanceof Declined ? e : new Error(`${p.file}: ${(e as Error).message}`); });
          const files = full.map(({ file, pos, lines }) => ({ file, pos, lines: TALK_FILE.test(file) ? lines.map(abroad) : lines }));
          if (files.length) await asked(within(host.call(logWrite, { files }), SHIP_CALL_MS, `служба не ответила за ${SHIP_CALL_MS / 1000} с`, host.clock));
          for (const p of long) host.log.error("log_ship", { word: "line_too_long", why: `${p.file}: строка с места ${p.pos} длиннее пачки ${batch} байт — в историю флота не ушла, осталась в файле` });
          // остановка оборвала запрос: места прежние, новая машина пришлёт пачку снова
          if (stopped) break;
          // мест удалённых файлов журнала в записи нет
          const live = new Set(await readdir(host.journalDir).catch(() => [] as string[]));
          places.set({
            sent: { ...Object.fromEntries(Object.entries(sent).filter(([f]) => live.has(f))), ...Object.fromEntries(b.parts.map((p) => [p.file, p.next])) },
            skipped: [...new Set([...skipped, ...long.map((p) => p.file)])].filter((f) => live.has(f)),
          });
          if (behind) host.log.info("log_ship", { why: "история флота снова принимает журнал: отправка продолжилась с места остановки" });
          behind = false;
        }
        if (b.more) continue;
        if (b.unread) throw new Error(b.unread);
        // отправлено всё — уборка. Конец хода, пришедший, пока отправка шла, — ещё проход: его записи могли лечь в файл уже после чтения
        const done = places.get() ?? { sent };
        await sweep(done);
        host.memory.clean(done.skipped ?? []);
        if (!again) break;
        again = false;
      }
    } catch (e) {
      if (e instanceof Declined) {
        const c = e.cause as { word?: string; why?: string; message?: string };
        if (!behind && !stopped) host.log.warn("log_ship", { word: c.word ?? "offline", why: `история флота не приняла журнал: ${c.why ?? c.message} — строки ждут в файле` });
        behind = true;
      } else {
        // свой сбой — своей строкой: файл журнала или вложение не прочитаны, история флота тут ни при чём
        if (!stopped) host.log.warn("log_ship", { word: "unread", why: `${(e as Error).message} — файл журнала не прочитан, отправка повторится через минуту` });
        unread = true;
      }
    }
    shipping = false;
    if (!stopped) shipTimer = host.clock.setTimeout(() => go(), behind || unread ? SHIP_RETRY_MS : shipMs);
  };
  /** идущая отправка: её конца ждёт сон компьютера */
  let run = Promise.resolve();
  const go = () => void (run = ship());
  return {
    name: "host-machine",
    window(t) {
      take = t;
    },
    start(h) {
      host = h;
      timer = host.clock.setInterval(() => void tick(), metricsMs);
      (timer as { unref?: () => void }).unref?.();
      shipTimer = host.clock.setTimeout(() => go(), shipMs);
    },
    async save() {
      host.clock.clearTimeout(shipTimer);
      if (shipping) again = true;
      else go();
      await run;
      if (behind || unread) throw new Refusal("not_saved", "история флота не приняла журнал машины");
    },
    stop() {
      stopped = true;
      host.clock.clearTimeout(timer);
      host.clock.clearTimeout(shipTimer);
    },
    compose: () => ({ env: { CLAUDE_CODE_STARTUP_FAILURE_RESULTS: "1" } }),
    requests: {
      "machine.dirs"({ path = "~" }: { path?: string }) {
        const full = clientPath(path, home);
        if (!full) throw new Refusal("bad_dir", `machine.dirs «${path}»: путь не от ~ и не полный`);
        try {
          const dirs = readdirSync(full, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name).sort();
          // недавние — папки сессий этой машины
          const recent = [...new Set(host.sessions().map((s) => tildePath(s.info.cwd, home)))];
          return { path, dirs, recent };
        } catch (e) {
          const { code } = e as NodeJS.ErrnoException;
          if (!code || !WORDS[code]) throw e;
          throw new Refusal(WORDS[code], `machine.dirs «${path}»: ${code}`);
        }
      },
      "machine.journal": (q: JournalQuery, ctx: Ctx) => journal(host.journalDir, q, ctx.signal),
      // просьба службы ключей посреднику: через Host он и доступен. Другим не исполняется — запрос носит вход аккаунта
      "proxy.fetch"(i: InputOf<typeof proxyFetch>, ctx: Ctx) {
        if (ctx.from !== KEYS) throw new Refusal("forbidden", "к провайдеру через прокси аккаунта ходит только служба ключей");
        return host.call(proxyFetch, i);
      },
    },
    on: {
      // конец хода — досылка сразу: читатель истории и перевод на другой харнес не ждут такта отправки
      record(_s, r) {
        if (r.kind !== "end" || behind || stopped) return;
        if (shipping) return void (again = true);
        host.clock.clearTimeout(shipTimer);
        go();
      },
    },
  };
}
