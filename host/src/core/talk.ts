// Файл разговора в журнале машины: talk-<дата>.jsonl, по записи на строку. Это очередь отправки в историю флота — её везёт та же отправка, что журнал;
// и это хранилище места записи: новый Host продолжает счёт с последней записи разговора в файле.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { TALK_FILE, type TalkRecord } from "@sb/protocol";

export class TalkLog {
  private dir: string;

  constructor(dir: string) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true });
  }

  append(r: TalkRecord): void {
    appendFileSync(join(this.dir, `talk-${new Date(r.at).toISOString().slice(0, 10)}.jsonl`), JSON.stringify(r) + "\n");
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
