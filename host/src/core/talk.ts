// Файл разговора в журнале машины: talk-<дата>.jsonl, по записи на строку. Файл — источник записей и очередь отправки в историю флота:
// её везёт та же отправка, что журнал, она же убирает доставленный файл через трое суток после его дня. Индекс в базе Host — производный: указатель
// «разговор, номер записи → файл, место, длина». Чтение идёт по указателю и сверяет прочитанное; на старте индекс достраивается по файлам.
import { createHash } from "node:crypto";
import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Refusal, TALK_BLOBS, TALK_FILE, type TalkRecord } from "@sb/protocol";
import { srcKey, type CoreRecord, type Disk, type TalkPtr } from "./store.ts";

const NL = 0x0a;

export class TalkLog {
  private dir: string;
  private disk: Disk;

  constructor(dir: string, disk: Disk) {
    this.dir = dir;
    this.disk = disk;
    mkdirSync(dir, { recursive: true });
  }

  /** Запись — строкой в файл дня, затем указатель на неё в базу. Тем же шагом базы — запись сессии rec с номером последней записи:
   *  номер не производный, файл дня уйдёт в историю и с машины исчезнет. Упал между файлом и базой — указатель достроит старт.
   *  Внутри операции базы (шаг куска вывода) указатель ложится вместе с ней: файл — сразу, база — одной операцией с курсором. */
  append(r: TalkRecord, rec?: CoreRecord): void {
    const file = `talk-${new Date(r.at).toISOString().slice(0, 10)}.jsonl`;
    const line = Buffer.from(JSON.stringify(r) + "\n");
    const fd = openSync(join(this.dir, file), "a");
    let pos: number;
    try {
      pos = fstatSync(fd).size;
      appendFileSync(fd, line);
    } finally {
      closeSync(fd);
    }
    this.disk.tx(() => {
      this.disk.putPtr({ talk: r.talk, seq: r.seq, file, pos, len: line.length - 1, ...(r.kind === "in" && r.id ? { msg: r.id } : {}), ...(r.src ? { src: srcKey(r.src) } : {}) });
      this.disk.putTalkFile(file, pos + line.length);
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

  /** Достройка индекса на старте Host: файла уже нет — его строки убраны; файл длиннее учтённого — дочитан хвост; короче — индекс файла заново. */
  sync(): void {
    const known = this.disk.talkFiles();
    const names = readdirSync(this.dir).filter((n) => TALK_FILE.test(n));
    for (const file of known.keys()) if (!names.includes(file)) this.disk.dropTalkFile(file);
    for (const file of names) {
      const size = statSync(join(this.dir, file)).size, had = known.get(file) ?? 0;
      if (size < had) this.disk.dropTalkFile(file);
      if (size !== had) this.index(file, size < had ? 0 : had);
    }
  }

  /** Строки файла дня с места from — в индекс. Последняя строка, недописанная при падении, закрывается переводом строки: следующая запись
   *  к ней не приклеится. Строка, которая не читается, указателя не получает. Достройка восстанавливает только указатели: строку ввода
   *  взятого сообщения снимает операция базы с курсором — кусок вывода, записанный в файл без неё, придёт снова. */
  private index(file: string, from: number): void {
    const path = join(this.dir, file);
    const fd = openSync(path, "r");
    let tail: Buffer;
    try {
      tail = Buffer.alloc(fstatSync(fd).size - from);
      readSync(fd, tail, 0, tail.length, from);
    } finally {
      closeSync(fd);
    }
    const torn = tail.length > 0 && tail[tail.length - 1] !== NL;
    if (torn) appendFileSync(path, "\n");
    this.disk.tx(() => {
      for (let start = 0, end = 0; start < tail.length; start = end + 1) {
        end = tail.indexOf(NL, start);
        if (end < 0) end = tail.length;
        let r: Partial<TalkRecord>;
        try {
          r = JSON.parse(tail.toString("utf8", start, end)) as Partial<TalkRecord>;
        } catch {
          continue; // пустая строка или недописанная при падении
        }
        if (typeof r?.talk !== "string" || typeof r.seq !== "number") continue;
        const msg = r.kind === "in" && r.id ? r.id : undefined;
        const src = r.src && typeof r.src.start === "number" && typeof r.src.seq === "number" && typeof r.src.i === "number" ? srcKey(r.src) : undefined;
        this.disk.putPtr({ talk: r.talk, seq: r.seq, file, pos: from + start, len: end - start, ...(msg ? { msg } : {}), ...(src ? { src } : {}) });
      }
      this.disk.putTalkFile(file, from + tail.length + (torn ? 1 : 0));
    });
  }

  /** Записи по указателям, каждая одним чтением по месту. Прочитанное сверяется с указателем: чужая запись не отдаётся. Файла уже нет
   *  (доставлен и убран) — его строки из индекса уходят; на месте не та запись — индекс файла строится заново. В обоих случаях указатели
   *  берутся снова; файл, который не сошёлся и после перестройки, — ошибка. */
  private read(query: () => TalkPtr[]): TalkRecord[] {
    const rebuilt = new Set<string>();
    again: for (;;) {
      const fds = new Map<string, number>();
      try {
        const out: TalkRecord[] = [];
        for (const p of query()) {
          let fd = fds.get(p.file);
          if (fd === undefined) {
            try {
              fd = openSync(join(this.dir, p.file), "r");
            } catch (e) {
              if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
              this.disk.dropTalkFile(p.file);
              continue again;
            }
            fds.set(p.file, fd);
          }
          const buf = Buffer.alloc(p.len);
          const n = readSync(fd, buf, 0, p.len, p.pos);
          let r: TalkRecord | undefined;
          try {
            r = JSON.parse(buf.toString("utf8", 0, n)) as TalkRecord;
          } catch {
            // на месте не запись
          }
          if (r?.talk !== p.talk || r.seq !== p.seq) {
            if (rebuilt.has(p.file)) throw new Error(`индекс разговора: ${p.file} не сходится с указателем записи ${p.talk}:${p.seq} и после перестройки`);
            rebuilt.add(p.file);
            this.disk.dropTalkFile(p.file);
            this.index(p.file, 0);
            continue again;
          }
          out.push(r);
        }
        return out;
      } finally {
        for (const fd of fds.values()) closeSync(fd);
      }
    }
  }

  /** Записи разговора после места seq, по порядку: зовут, когда такие записи у разговора есть. Следующей за местом записи в файлах машины нет —
   *  null: хвост уже убран, его отдаёт история. */
  after(talk: string, seq: number): TalkRecord[] | null {
    const found = this.read(() => this.disk.ptrs(talk, seq));
    return found[0]?.seq === seq + 1 ? found : null;
  }

  /** Хвост разговора на машине после места seq, которым кончается история флота. Записей после него нет — хвост пустой. Первая — не
   *  следующая за ним: записей между историей и машиной нет нигде — отказ словом с номерами, а не обрезанный разговор. */
  tail(talk: string, seq: number): TalkRecord[] {
    const found = this.read(() => this.disk.ptrs(talk, seq));
    const first = found[0]?.seq;
    if (first !== undefined && first !== seq + 1) throw new Refusal("talk_gap", `разговор ${talk}: история флота кончается записью ${seq}, на машине следующая — ${first}; записей ${seq + 1}–${first - 1} нет ни там, ни тут`);
    return found;
  }

  /** Запись разговора на месте seq; в файлах машины её нет — undefined. */
  at(talk: string, seq: number): TalkRecord | undefined {
    return this.read(() => [this.disk.ptr(talk, seq)].filter((p) => !!p))[0];
  }

  /** Запись разговора с этим источником: кусок вывода уже дал её — она в файле. */
  from(talk: string, src: { start: number; seq: number; i: number }): TalkRecord | undefined {
    return this.read(() => [this.disk.ptrSrc(talk, srcKey(src))].filter((p) => !!p))[0];
  }

  /** Место входящего с этим номером сообщения. */
  find(talk: string, id: string): number | undefined {
    return this.read(() => [this.disk.ptrMsg(talk, id)].filter((p) => !!p))[0]?.seq;
  }

  /** Файлы дня, где ещё лежат записи разговора. Ушедший в историю целиком через три дня убирают: чего здесь нет, то она приняла. */
  files(talk: string): string[] {
    return [...new Set(this.disk.ptrs(talk, 0).map((p) => p.file))];
  }

  /** Последняя запись разговора в файлах машины: место и где её строка лежит. Файл убран — история приняла его целиком, и здесь записи нет. */
  end(talk: string): TalkPtr | undefined {
    const p = this.disk.ptr(talk, this.last(talk));
    return p && existsSync(join(this.dir, p.file)) ? p : undefined;
  }

  /** Место последней записи разговора в файлах машины; записей нет — 0. */
  last(talk: string): number {
    return this.disk.ptrLast(talk);
  }
}
