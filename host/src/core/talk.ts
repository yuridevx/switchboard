// Файл разговора в журнале машины: talk-<дата>.jsonl, по записи на строку. Это очередь отправки в историю флота — её везёт та же отправка, что журнал;
// и это хранилище места записи: новый Host продолжает счёт с последней записи разговора в файле.
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TALK_BLOBS, TALK_FILE, type TalkRecord } from "@sb/protocol";

export class TalkLog {
  private dir: string;

  constructor(dir: string) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true });
  }

  append(r: TalkRecord): void {
    appendFileSync(join(this.dir, `talk-${new Date(r.at).toISOString().slice(0, 10)}.jsonl`), JSON.stringify(r) + "\n");
  }

  /** Вложение записи — файлом под хэшем содержимого рядом с файлами разговора: в хранилище файлов флота его несёт отправка журнала перед строкой записи. */
  blob(body: Buffer): { hash: string; size: number } {
    const hash = createHash("sha256").update(body).digest("hex");
    const dir = join(this.dir, TALK_BLOBS);
    mkdirSync(dir, { recursive: true });
    if (!existsSync(join(dir, hash))) writeFileSync(join(dir, hash), body);
    return { hash, size: body.length };
  }

  /** Записи разговора от новых к старым: файлы читаются с конца, пока читатель не скажет «хватит». */
  private back(talk: string, each: (r: TalkRecord) => boolean | void): void {
    if (!existsSync(this.dir)) return;
    for (const name of readdirSync(this.dir).filter((n) => TALK_FILE.test(n)).sort().reverse()) {
      for (const line of readFileSync(join(this.dir, name), "utf8").split("\n").reverse()) {
        if (!line.includes(talk)) continue;
        let r: TalkRecord;
        try {
          r = JSON.parse(line) as TalkRecord;
        } catch {
          continue; // строка, недописанная при падении
        }
        if (r.talk === talk && each(r) === true) return;
      }
    }
  }

  /** Записи разговора после места seq, по порядку: зовут, когда такие записи у разговора есть. Следующей за местом записи в файлах машины нет —
   *  null: хвост уже убран, его отдаёт история. */
  after(talk: string, seq: number): TalkRecord[] | null {
    const found: TalkRecord[] = [];
    this.back(talk, (r) => (r.seq > seq ? void found.push(r) : true));
    found.reverse();
    return found[0]?.seq === seq + 1 ? found : null;
  }

  /** Запись разговора на месте seq; в файлах машины её нет — undefined. */
  at(talk: string, seq: number): TalkRecord | undefined {
    let hit: TalkRecord | undefined;
    this.back(talk, (r) => (r.seq === seq ? ((hit = r), true) : r.seq < seq));
    return hit;
  }

  /** Место входящего с этим номером сообщения. */
  find(talk: string, id: string): number | undefined {
    let at: number | undefined;
    this.back(talk, (r) => (r.kind === "in" && r.id === id ? ((at = r.seq), true) : false));
    return at;
  }

  /** Последнее место каждого из названных разговоров: файлы читаются от нового к старому, пока не найдены все. */
  last(talks: Set<string>): Map<string, number> {
    const found = new Map<string, number>();
    if (!talks.size || !existsSync(this.dir)) return found;
    for (const name of readdirSync(this.dir).filter((n) => TALK_FILE.test(n)).sort().reverse()) {
      for (const line of readFileSync(join(this.dir, name), "utf8").split("\n").reverse()) {
        if (!line) continue;
        let r: { talk?: unknown; seq?: unknown };
        try {
          r = JSON.parse(line) as { talk?: unknown; seq?: unknown };
        } catch {
          continue; // строка, недописанная при падении
        }
        if (typeof r.talk === "string" && typeof r.seq === "number" && talks.has(r.talk) && !found.has(r.talk)) found.set(r.talk, r.seq);
      }
      if (found.size === talks.size) break;
    }
    return found;
  }
}
