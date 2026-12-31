// Разговоры машины: записи строками базы Host. Они — источник записей и очередь отправки в историю флота: принятое ею лежит здесь ещё трое суток
// после своего дня. Запись, место сессии в разговоре и курсор вывода ложатся одной операцией базы: кусок вывода либо записан целиком, либо придёт снова. Кусок, который держит курсор на месте
// (вопрос ещё открыт), придёт и записанным: его записи узнаются по источнику.
import { createHash } from "node:crypto";
import { mkdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CALL_MS, hiddenBy, READ_MS, Refusal, TALK_BLOBS, visible, within, type InRecord, type TalkRecord } from "@sb/protocol";
import type { Clock } from "./clock.ts";
import type { CoreRecord, Disk, Seen } from "./store.ts";

/** Раздел ядра на машину: номер последней записи, которую приняла история флота. */
const SENT = "core.sent";
/** Столько самых старых записей уборка смотрит за вызов: миллисекунды при любом размере базы. */
const DROP = 500;
/** n — порядок записи на машине; day — день записи; msg — номер сообщения у входящего; src — источник: старт держателя, номер куска вывода и номер
 *  записи в нём; lost — длиннее пачки, в историю не ушла. */
const TABLE = `
  create table if not exists record (n integer primary key autoincrement, talk text not null, seq integer not null, day text not null, msg text, src text, value text not null, lost integer, unique (talk, seq));
  create index if not exists record_msg on record (talk, msg) where msg is not null;
  create index if not exists record_src on record (src) where src is not null`;
type Row = { value: string };
/** История флота: страница разговора — его конец либо то, что раньше записи before; часы предела и сигнал остановки Host. */
export type History = { page(talk: string, before?: number): Promise<{ records: TalkRecord[]; cut?: boolean }>; clock: Clock; signal: AbortSignal };
const parsed = (r: unknown) => (r ? (JSON.parse((r as Row).value) as TalkRecord) : undefined);

export class TalkLog {
  private readonly dir: string;
  private readonly disk: Disk;
  private readonly history: History;
  private readonly q;
  private readonly place;

  constructor(dir: string, disk: Disk, history: History) {
    this.dir = dir;
    this.disk = disk;
    this.history = history;
    this.place = disk.section<number>(SENT);
    this.q = disk.table(TABLE, {
      put: "insert into record (talk, seq, day, msg, src, value) values (?, ?, ?, ?, ?, ?)",
      after: "select value from record where talk = ? and seq > ? order by seq",
      at: "select value from record where talk = ? and seq = ?",
      msg: "select seq from record where talk = ? and msg = ?",
      src: "select value from record where src = ? and talk = ?",
      end: "select n, seq from record where talk = ? order by seq desc limit 1",
      cut: "delete from record where talk = ? and seq > ?",
      leave: "delete from record where talk = ? and lost is null",
      unsent: "select n, day, value from record where n > ? order by n",
      lose: "update record set lost = 1 where n = ?",
      lost: "select seq from record where talk = ? and lost = 1",
      drop: `delete from record where n in (select n from (select n, day from record where lost is null order by n limit ${DROP}) where n <= ? and day < ?)`,
    });
  }

  /** Запись — в базу; тем же шагом — запись сессии rec с её номером: принятое историей с машины уйдёт, а счёт записей — нет. */
  append(r: TalkRecord, rec?: Seen<CoreRecord>, src?: string): void {
    this.disk.tx(() => {
      this.q.put.run(r.talk, r.seq, new Date(r.at).toISOString().slice(0, 10), (r.kind === "in" && r.id) || null, src ?? null, JSON.stringify(r));
      if (rec) this.disk.saveRecord(rec);
    });
  }

  /** Вложение записи — файлом под хэшем содержимого рядом с файлами разговора: в хранилище файлов флота его несёт отправка журнала перед строкой записи. */
  blob(body: Buffer): { hash: string; size: number } {
    const hash = createHash("sha256").update(body).digest("hex");
    const dir = join(this.dir, TALK_BLOBS);
    mkdirSync(dir, { recursive: true });
    // под хэшем — только целое содержимое: запись идёт в файл рядом и встаёт на место переименованием. Файл другой длины — обрезок
    // оборванной записи: целое встаёт поверх
    if (statSync(join(dir, hash), { throwIfNoEntry: false })?.size !== body.length) {
      const part = join(dir, `${hash}.part`);
      writeFileSync(part, body);
      renameSync(part, join(dir, hash));
    }
    return { hash, size: body.length };
  }

  /** Записи разговора после места seq, по порядку: зовут, когда такие записи у разговора есть. Идут не подряд с этого места — null: чего-то на
   *  машине нет, его отдаёт история. */
  after(talk: string, seq: number): TalkRecord[] | null {
    const found = this.rows(talk, seq);
    return found.length && found.at(-1)!.seq === seq + found.length ? found : null;
  }

  /** Хвост разговора на машине после места seq, которым кончается история флота. Записей после него нет — хвост пустой. Идут не подряд —
   *  записей между ними нет нигде: отказ словом с номерами, а не разговор с дырой. */
  tail(talk: string, seq: number): TalkRecord[] {
    const found = this.rows(talk, seq), hole = found.findIndex((r, i) => r.seq !== seq + i + 1);
    if (hole >= 0) throw new Refusal("talk_gap", `разговор ${talk}: история флота кончается записью ${seq}, на машине после ${hole ? seq + hole : "неё"} следующая — ${found[hole]!.seq}; записей ${seq + hole + 1}–${found[hole]!.seq - 1} нет ни там, ни тут`);
    return found;
  }

  private rows(talk: string, seq: number): TalkRecord[] {
    return this.q.after.all(talk, seq).map((r) => parsed(r)!);
  }

  /** Записи разговора из истории флота — страницами, пока не дойдёт до места after: в ответе бывают и записи раньше него. found — дальше
   *  страницы с этой записью не идти. Не ответила — отказ словом. */
  async told(talk: string, after: number, found?: (r: TalkRecord) => boolean): Promise<TalkRecord[]> {
    const head: TalkRecord[] = [];
    // страниц сколько угодно, а предел у чтения общий — как у любого вызова; Host уходит — чтение останавливается на границе страницы
    const end = this.history.clock.now() + CALL_MS;
    for (let before: number | undefined; ; ) {
      if (this.history.signal.aborted) throw new Refusal("shutting_down");
      const left = end - this.history.clock.now();
      if (left <= 0) throw new Refusal("timeout", `история разговора ${talk}: не прочитана за ${CALL_MS / 1000} с — страницам нет конца`);
      const page = await within(this.history.page(talk, before), Math.min(READ_MS, left), `история разговора ${talk}: службы не ответили за ${READ_MS / 1000} с`, this.history.clock);
      head.unshift(...page.records);
      before = page.records[0]?.seq;
      if (!page.cut || !before || before <= after + 1 || (found && page.records.some(found))) return head;
    }
  }

  /** Записи разговора с места seq: с машины, а ушедшие с неё — из истории. */
  async recordsFrom(talk: string, seq: number): Promise<TalkRecord[]> {
    return this.after(talk, seq - 1) ?? (await this.told(talk, seq - 1)).filter((r) => r.seq >= seq);
  }

  /** Входящее с этим номером сообщения: на машине, а ушло с неё — в истории. Нет нигде или история не ответила — undefined. */
  async said(talk: string, id: string): Promise<InRecord | undefined> {
    const it = (r?: TalkRecord): r is InRecord => r?.kind === "in" && r.id === id, here = this.at(talk, this.find(talk, id) ?? 0);
    return it(here) ? here : (await this.told(talk, 0, it).catch((): TalkRecord[] => [])).find(it);
  }

  /** Записи разговора, которых модель не видела: видимые, после места after (0 — весь разговор) и до upto включительно. Разговор копии начинается
   *  записями исходного: его называет её отметка «открыт». stale — отметка отката или очистки скрыла записи и до места after: память, которая
   *  до него дошла, негодна, и записи — с начала. История не ответила — отказ словом.
   *  Место upto дальше записей машины — разговор продолжали на другой: целиком он только в истории; нет его и там — отказ, а не начало. */
  async past(talk: string, { after, upto = Infinity }: { after: number; upto?: number }): Promise<{ records: TalkRecord[]; stale: boolean }> {
    let records = this.after(talk, after);
    const whole = (list: TalkRecord[]) => upto === Infinity || upto <= after || list.at(-1)!.seq >= upto;
    if (!records || !whole(records)) {
      const head = await this.told(talk, after), known = head.filter((r) => r.seq > after), tail = this.tail(talk, head.at(-1)?.seq ?? after);
      if (!tail.length && !known.length) throw new Refusal("no_history", `записей разговора ${talk} нет ни на машине, ни в истории флота`);
      records = [...known, ...tail];
      if (!whole(records)) throw new Refusal("talk_gap", `разговор ${talk} известен до записи ${records.at(-1)!.seq}, а нужен до ${upto}: машина, где он шёл дальше, ещё не дослала его — повторите`);
    }
    records = records.filter((r) => r.seq <= upto);
    if (hiddenBy(records).some(([from]) => from < after)) return { ...(await this.past(talk, { after: 0, upto })), stale: true };
    const shown = visible(records), first = after === 0 ? shown[0] : undefined;
    const source = first?.kind === "mark" && first.what === "open" && first.from && first.from !== talk ? await this.past(first.from, { after: 0, upto: first.upto }) : undefined;
    return { records: [...(source?.records ?? []), ...shown], stale: false };
  }

  /** Запись разговора на месте seq; на машине её нет — undefined. */
  at(talk: string, seq: number): TalkRecord | undefined {
    return parsed(this.q.at.get(talk, seq));
  }

  /** Место входящего с этим номером сообщения. */
  find(talk: string, msg: string): number | undefined {
    return (this.q.msg.get(talk, msg) as { seq: number } | undefined)?.seq;
  }

  /** Запись разговора с этим источником: кусок вывода её уже дал. */
  from(talk: string, src: string): TalkRecord | undefined {
    return parsed(this.q.src.get(src, talk));
  }

  /** Последняя запись разговора на машине: место и ушла ли она в историю; записей нет — место 0. */
  end(talk: string): { seq: number; sent: boolean } {
    const r = this.q.end.get(talk) as { n: number; seq: number } | undefined;
    return { seq: r?.seq ?? 0, sent: (r?.n ?? 0) <= this.sentTo };
  }

  /** Разговор идёт на этой машине с места seq. Записи после него — след сорванной посадки. Кончаются раньше него — дальше разговор вели не здесь: в другой
   *  сборке или на другой машине; начало без продолжения выдало бы себя за весь разговор, и целиком его отдаёт история. */
  cut(talk: string, seq: number): void {
    this.q.cut.run(talk, seq);
    const end = this.end(talk);
    if (end.seq < seq && end.sent) this.q.leave.run(talk);
  }

  private get sentTo(): number {
    return this.place.get() ?? 0;
  }

  /** Записи, которых история флота ещё не приняла, старшие первыми. */
  unsent(): Iterable<{ n: number; day: string; value: string }> {
    return this.q.unsent.iterate(this.sentTo) as Iterable<{ n: number; day: string; value: string }>;
  }

  /** История приняла записи по n включительно, кроме lost: они длиннее пачки, в историю не уйдут и остаются на машине. */
  sent(n: number, lost: number[]): void {
    this.disk.tx(() => {
      for (const x of lost) this.q.lose.run(x);
      this.place.set(n);
    });
  }

  /** Место записи разговора, которой история флота не получила. */
  lost(talk: string): number | undefined {
    return (this.q.lost.get(talk) as { seq: number } | undefined)?.seq;
  }

  /** Принятые историей записи дней раньше day — с машины, частью за вызов: день занятой машины одним удалением останавливал бы Host на секунды. */
  drop(day: string): void {
    this.q.drop.run(this.sentTo, day);
  }
}
