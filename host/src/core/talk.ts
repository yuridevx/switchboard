// Разговоры машины: записи строками базы Host. Они — источник записей и очередь отправки в историю флота: принятое ею лежит здесь ещё трое суток
// после своего дня. Запись, место сессии в разговоре и курсор вывода ложатся одной операцией базы: кусок вывода либо записан целиком, либо придёт снова. Кусок, который держит курсор на месте
// (вопрос ещё открыт), придёт и записанным: его записи узнаются по источнику.
import { createHash } from "node:crypto";
import { mkdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Refusal, TALK_BLOBS, type TalkRecord } from "@sb/protocol";
import type { CoreRecord, Disk } from "./store.ts";

export class TalkLog {
  private dir: string;
  private disk: Disk;

  constructor(dir: string, disk: Disk) {
    this.dir = dir;
    this.disk = disk;
    mkdirSync(dir, { recursive: true });
  }

  /** Запись — в базу; тем же шагом — запись сессии rec с её номером: принятое историей с машины уйдёт, а счёт записей — нет. */
  append(r: TalkRecord, rec?: CoreRecord, src?: string): void {
    this.disk.tx(() => {
      this.disk.putTalk(r, src);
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

  /** Записи разговора после места seq, по порядку: зовут, когда такие записи у разговора есть. Следующей за местом записи на машине нет —
   *  null: она уже убрана, её отдаёт история. */
  after(talk: string, seq: number): TalkRecord[] | null {
    const found = this.disk.talkAfter(talk, seq);
    return found[0]?.seq === seq + 1 ? found : null;
  }

  /** Хвост разговора на машине после места seq, которым кончается история флота. Записей после него нет — хвост пустой. Первая — не
   *  следующая за ним: записей между историей и машиной нет нигде — отказ словом с номерами, а не обрезанный разговор. */
  tail(talk: string, seq: number): TalkRecord[] {
    const found = this.disk.talkAfter(talk, seq), first = found[0]?.seq;
    if (first !== undefined && first !== seq + 1) throw new Refusal("talk_gap", `разговор ${talk}: история флота кончается записью ${seq}, на машине следующая — ${first}; записей ${seq + 1}–${first - 1} нет ни там, ни тут`);
    return found;
  }
}
