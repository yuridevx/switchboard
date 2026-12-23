// Записи модуля: объект с SQLite, отдельный на модуль и флот (у архива — на машину). Исполняет только короткие запросы;
// обработчики модулей и сеть живут в Worker'е. Схему модуля применяет при первом обращении. С ответом отдаёт, сколько строк прочитал и записал.
// У объекта один будильник: модуль ставит его на свой ближайший срок, срок пришёл — объект зовёт обработчик модуля.
import { DurableObject } from "cloudflare:workers";
import { Refusal, within } from "@sb/protocol";
import type { Env } from "./env.ts";

type Value = string | number | null;
export type Op = [sql: string, ...params: Value[]];
type Row = Record<string, Value>;
/** Счёт строк базы: сколько прочитано и записано. Его ведёт тот, кто начал работу, — вход за запрос, часы за срок; складывают записи модулей. */
export type Spent = { read: number; written: number };

/** Записи модуля глазами обработчика. */
export interface Db {
  all<T = Row>(sql: string, ...params: Value[]): Promise<T[]>;
  first<T = Row>(sql: string, ...params: Value[]): Promise<T | null>;
  run(sql: string, ...params: Value[]): Promise<void>;
  batch(ops: Op[]): Promise<Row[][]>;
  /** Та же пачка с условием в ней же: запрос stop вернул строки — не исполнен ни один, ответ — эти строки. Между сверкой и записью никто не встанет. */
  batchUnless(stop: Op, ops: Op[]): Promise<{ stopped: Row[] } | { rows: Row[][] }>;
  /** Будильник объекта: at — когда разбудить (мс), null — снять. */
  alarm(at: number | null): Promise<void>;
  /** Стереть объект целиком: таблицы, будильник. */
  wipe(): Promise<void>;
  /** Счёт строк, прочитанных и записанных через этот вход: по нему хозяин чужого запроса (база сайта) узнаёт, была ли запись. */
  spent: Spent;
}

/** Срок будильника пришёл: записи того же объекта — через db(схема), без обращения к себе по сети. */
export type Bell = (env: Env, fleet: string, db: (schema: string[]) => Db, scope?: string) => Promise<void>;
const BELLS = new Map<string, Bell>();
/** Обработчик будильника модуля: записывается хозяином при загрузке; у модуля один обработчик. */
export function onAlarm(module: string, run: Bell): void {
  if (BELLS.has(module)) throw new Error(`будильник модуля ${module}: второй обработчик`);
  BELLS.set(module, run);
}

/** Вход записей поверх одной пачки: run — пачка объекта с её счётом строк; счёт складывается во входе. */
const dbOf = (run: (ops: Op[], stop?: Op) => Promise<{ rows: Row[][]; stopped?: Row[] } & Spent>, alarm: (at: number | null) => Promise<void>, wipe: () => Promise<void>): Db => {
  const spent: Spent = { read: 0, written: 0 };
  const counted = async (ops: Op[], stop?: Op) => {
    const r = await run(ops, stop);
    spent.read += r.read;
    spent.written += r.written;
    return r;
  };
  const batch = async (ops: Op[]) => (await counted(ops)).rows;
  return {
    batch,
    batchUnless: async (stop, ops) => {
      const { stopped, rows } = await counted(ops, stop);
      return stopped ? { stopped } : { rows };
    },
    alarm,
    wipe,
    spent,
    all: async <T>(sql: string, ...params: Value[]) => (await batch([[sql, ...params]]))[0] as T[],
    first: async <T>(sql: string, ...params: Value[]) => ((await batch([[sql, ...params]]))[0]![0] ?? null) as T | null,
    run: async (sql, ...params) => void (await batch([[sql, ...params]])),
  };
};

/** Имя объекта записей: флот, модуль и, если есть, область. */
const nameOf = (fleet: string, module: string, scope?: string) => (scope ? `${fleet}/${module}/${scope}` : `${fleet}/${module}`);

export class Records extends DurableObject<Env> {
  /** схемы, уже применённые этим экземпляром */
  private applied = new Set<string>();

  /** Запросы одной пачкой, всё или ничего. Ответ — строки каждого запроса и счёт строк, прочитанных и записанных пачкой. stop вернул строки —
   *  пачка не исполнена, они в ответе stopped. */
  run(schema: string[], ops: Op[], stop?: Op): { rows: Row[][]; stopped?: Row[] } & Spent {
    const key = schema.join(";");
    if (!this.applied.has(key)) {
      for (const s of schema) this.ctx.storage.sql.exec(s);
      this.applied.add(key);
    }
    const sql = this.ctx.storage.sql;
    const spent: Spent = { read: 0, written: 0 };
    const one = ([text, ...params]: Op): Row[] => {
      const cursor = sql.exec(text, ...params);
      const got = cursor.toArray() as Row[];
      // счёт курсора полон, когда строки дочитаны
      spent.read += cursor.rowsRead;
      spent.written += cursor.rowsWritten;
      return got;
    };
    return this.ctx.storage.transactionSync(() => {
      const stopped = stop ? one(stop) : [];
      return stopped.length ? { rows: [], stopped, ...spent } : { rows: ops.map(one), ...spent };
    });
  }

  /** Стереть всё, что объект хранит; схема применится заново при следующем обращении. */
  async wipe(): Promise<void> {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.applied.clear();
  }

  /** Поставить или снять будильник. Имя объекта запоминается: срок придёт без запроса, и обработчику надо знать, чей это объект. */
  async wake(name: string, at: number | null): Promise<void> {
    if (at === null) return this.ctx.storage.deleteAlarm();
    await this.ctx.storage.put("name", name);
    await this.ctx.storage.setAlarm(at);
  }

  /** Срок пришёл: обработчик модуля. Исключение обработчика — повтор будильника средствами Cloudflare. */
  async alarm(): Promise<void> {
    const name = await this.ctx.storage.get<string>("name");
    if (!name) return;
    const [fleet, module, scope] = name.split("/");
    const run = BELLS.get(module!);
    if (!run) throw new Error(`будильник ${name}: у модуля нет обработчика в этой сборке`);
    await run(this.env, fleet!, (schema) => dbOf(async (ops, stop) => this.run(schema, ops, stop), (at) => this.wake(name, at), () => this.wipe()), scope);
  }
}

/** Предел одного обращения к записям. Обычное — доли секунды; дольше Cloudflare поднимает хранилище объекта, минуту и больше (дев-флот, 23 дек.
 *  2026, за день у трёх модулей). Меньше предела запроса: спросивший узнаёт, чьи записи молчат, а отказ успевает лечь в журнал. */
export const RECORDS_MS = 30_000;

/** Объект записей модуля во флоте; scope — машина у архива. Переполнение, сбой и молчание хранилища — отказ словом. */
export function records(env: Env, fleet: string, module: string, schema: string[], scope?: string): Db {
  const name = nameOf(fleet, module, scope);
  const stub = env.RECORDS.get(env.RECORDS.idFromName(name));
  const guard = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await within(work(), RECORDS_MS, `записи ${name} не ответили за ${RECORDS_MS / 1000} с: исполнен ли запрос, неизвестно`);
    } catch (e) {
      if (e instanceof Refusal) throw e;
      throw new Refusal("records_failed", `записи ${name}: ${e instanceof Error ? e.message : e}`);
    }
  };
  return dbOf(
    (ops, stop) =>
      guard(async () => {
        const r = await stub.run(schema, ops, stop);
        if (env.spent) ((env.spent.read += r.read), (env.spent.written += r.written));
        return { rows: r.rows, ...(r.stopped ? { stopped: r.stopped } : {}), read: r.read, written: r.written };
      }),
    (at) => guard(async () => void (await stub.wake(name, at))),
    () => guard(async () => void (await stub.wipe())),
  );
}
