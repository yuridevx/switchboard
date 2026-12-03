// Хранилище Host: один файл встроенной базы store/host.db. Строка на «хозяин × сессия»: правка одной сессии пишет одну строку.
// Пишет в базу только этот Host: файл открыт с исключительным замком — второй Host на той же папке данных не стартует.
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import type { EngineRecord, SessionState, Spec } from "@sb/protocol";
import type { Store } from "./contract.ts";

/** Запись сессии у ядра: с неё начинает новый Host. fork — разговор, от которого пошла копия, пока своего файла нет. */
export type CoreRecord = {
  /** постоянный номер сессии: ключ её строк в базе; позывной — поле записи */
  sid: string;
  callsign: string;
  spec: Spec;
  /** папка на диске: spec.cwd глазами машины */
  cwd: string;
  sessionId: string;
  /** откат: запись, до которой включительно разговор читается при запуске (resumeSessionAt); снимается первым ответом после отката */
  upto?: string;
  sdk: string;
  stopped: boolean;
  state?: SessionState;
  by: string;
  since: number;
  last?: number;
  fork?: string;
  /** история разговора, переведённого с другого харнеса: ждёт первого хода нового харнеса — идёт в него вложением */
  history?: string;
  error?: string;
  /** заголовок до первого слова SDK: из документа или первого сообщения */
  title?: string;
  /** убрать после конца хода: кто просил */
  removeAfter?: string;
  /** разговор флота, который сессия ведёт, и место его последней записи: по ним пишется история разговора. Номер свой, не номер разговора харнеса:
   *  очистка и смена харнеса разговор флота не меняют; у копии он новый */
  talk?: string;
  seq?: number;
  /** очередь ввода: входящие, которые ход ещё не взял, по номеру сообщения — когда приняты и запись, которой они станут.
   *  Процесс переживает подмену Host, и взять их может уже при новом */
  waiting?: Record<string, { at: number; rec: EngineRecord }>;
};

/** Постоянный номер новой сессии. */
export const newSid = (): string => `s-${randomUUID()}`;

/** Версия схемы базы: другая — Host не стартует, базу переносит агент. */
const SCHEMA = 1;
/** Раздел модуля на машину — строка с пустым номером сессии. */
const MACHINE = "";

/** Хранилище не годится для старта: причина словами. */
export class StoreError extends Error {}

export class Disk {
  private db: DatabaseSync;
  private q: Record<"get" | "put" | "del" | "recs" | "putRec" | "delRec" | "delSections", StatementSync>;

  constructor(dir: string) {
    mkdirSync(dir, { recursive: true });
    // прежние файлы хранилища на месте: Host с пустой базой принял бы живые процессы сессий за чужие и снял их
    const old = readdirSync(dir).filter((f) => f.endsWith(".json"));
    if (old.length) throw new StoreError(`хранилище не перенесено: в ${dir} прежние файлы (${old.join(", ")}) — перенос в базу делает агент командой --move при остановленном Host`);
    this.db = new DatabaseSync(join(dir, "host.db"));
    try {
      this.db.exec("pragma locking_mode = exclusive; pragma journal_mode = wal; pragma synchronous = full");
      const { user_version: version } = this.db.prepare("pragma user_version").get() as { user_version: number };
      if (version !== 0 && version !== SCHEMA) throw new StoreError(`база ${join(dir, "host.db")}: схема ${version}, этому Host нужна ${SCHEMA}`);
      this.db.exec(`
        create table if not exists session (sid text primary key, callsign text not null unique, rec text not null) without rowid;
        create table if not exists section (owner text not null, sid text not null, value text not null, primary key (owner, sid)) without rowid;
        pragma user_version = ${SCHEMA}`);
    } catch (e) {
      this.db.close();
      // замок держит другой процесс
      if ((e as { errcode?: number }).errcode === 5 || /locked|busy/i.test((e as Error).message)) throw new StoreError(`база ${join(dir, "host.db")} занята другим Host: на папку данных — один Host`);
      throw e;
    }
    this.q = {
      get: this.db.prepare("select value from section where owner = ? and sid = ?"),
      put: this.db.prepare("insert into section (owner, sid, value) values (?, ?, ?) on conflict do update set value = excluded.value"),
      del: this.db.prepare("delete from section where owner = ? and sid = ?"),
      recs: this.db.prepare("select rec from session order by callsign"),
      putRec: this.db.prepare("insert into session (sid, callsign, rec) values (?, ?, ?) on conflict (sid) do update set callsign = excluded.callsign, rec = excluded.rec"),
      delRec: this.db.prepare("delete from session where sid = ?"),
      delSections: this.db.prepare("delete from section where sid = ?"),
    };
  }

  /** Раздел модуля: машины или сессии с номером sid. Значение — таким, каким его прочтёт следующий Host. */
  section<T>(owner: string, sid: string = MACHINE): Store<T> {
    const get = () => {
      const row = this.q.get.get(owner, sid) as { value: string } | undefined;
      return row ? (JSON.parse(row.value) as T) : undefined;
    };
    const set = (value: T | undefined) => {
      const text = value === undefined ? undefined : JSON.stringify(value);
      if (text === undefined) this.q.del.run(owner, sid);
      else this.q.put.run(owner, sid, text);
    };
    return {
      get,
      set,
      update(fn) {
        set(fn(get()));
        return get();
      },
    };
  }

  /** Сессии больше нет: её запись и разделы у всех модулей — одной операцией. */
  dropSession(sid: string): void {
    this.db.exec("begin");
    try {
      this.q.delRec.run(sid);
      this.q.delSections.run(sid);
      this.db.exec("commit");
    } catch (e) {
      this.db.exec("rollback");
      throw e;
    }
  }

  records(): CoreRecord[] {
    return (this.q.recs.all() as Array<{ rec: string }>).map((r) => JSON.parse(r.rec) as CoreRecord);
  }

  /** Запись одной сессии: одна строка. */
  saveRecord(rec: CoreRecord): void {
    this.q.putRec.run(rec.sid, rec.callsign, JSON.stringify(rec));
  }

  /** Отдать файл базы: замок снят. */
  close(): void {
    this.db.close();
  }
}
