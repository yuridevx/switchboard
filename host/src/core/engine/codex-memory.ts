// Память разговоров Codex на диске (опыты 22 дек. 2026, Codex 0.179.0). Разговор — цепочка кусков, файлов sessions/<день>/rollout-<час>-<разговор>.jsonl
// и rollout-<час>-<разговор>_<кусок>.jsonl; номер первого куска — номер разговора. Кусок только растёт. Откат и копия файла не переписывают:
// откат начинает новый кусок того же разговора, копия — свой первый кусок, и оба называют в первой строке основание (history_base) — чужой или
// прежний свой кусок и сколько его байт от начала к ним относится. Дальше разговор пишется в голову — последний кусок. Без любого куска цепочки
// Codex разговор не поднимает.
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync } from "node:fs";
import { join, relative } from "node:path";
import { Refusal } from "@sb/protocol";
import type { MemoryFile } from "../contract.ts";

type Piece = { path: string; talk: string; id: string };
const NAME = /-([0-9a-f-]{36})(?:_([0-9a-f-]{36}))?\.jsonl$/;
const pieceOf = (path: string): Piece[] => {
  const m = NAME.exec(path);
  return m ? [{ path, talk: m[1]!, id: m[2] ?? m[1]! }] : [];
};
/** Голова разговора: последний кусок после откатов, а без них — первый. Номера кусков растут со временем (UUIDv7). */
const headOf = (all: Piece[], talk: string): Piece | undefined => {
  const own = all.filter((p) => p.talk === talk);
  return own.filter((p) => p.id !== talk).sort((a, b) => (a.id < b.id ? -1 : 1)).at(-1) ?? own[0];
};

/** Первая строка файла: кусок бывает в сотни мегабайт, а основание названо в ней. */
function firstLine(file: string): string {
  const fd = openSync(file, "r"), parts: Buffer[] = [];
  try {
    for (;;) {
      const buf = Buffer.alloc(1 << 16), n = readSync(fd, buf), nl = buf.subarray(0, n).indexOf(0x0a);
      parts.push(buf.subarray(0, nl < 0 ? n : nl));
      if (nl >= 0 || !n) return Buffer.concat(parts).toString("utf8");
    }
  } finally {
    closeSync(fd);
  }
}

/** Память разговоров в папке данных Codex dir. */
export function codexMemory(dir: string) {
  const sessions = join(dir, "sessions");
  const pieces = (): Piece[] =>
    existsSync(sessions) ? readdirSync(sessions, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).flatMap((e) => pieceOf(relative(dir, join(e.parentPath, e.name)).split("\\").join("/"))) : [];

  /** Цепочка разговора от головы к началу: у оснований — только относящееся к нему начало. lost — кусок, которого на диске нет. */
  function chain(talk: string): { files: MemoryFile[]; talks: Set<string>; lost?: string } {
    const all = pieces(), files: MemoryFile[] = [], talks = new Set<string>();
    let at = headOf(all, talk), bytes: number | undefined;
    while (at) {
      files.push({ path: at.path, ...(bytes === undefined ? {} : { bytes }) });
      talks.add(at.talk);
      const base = (JSON.parse(firstLine(join(dir, at.path))) as { payload?: { history_base?: { thread_id: string; end_byte_offset: number } } }).payload?.history_base;
      if (!base) break;
      at = all.find((p) => p.id === base.thread_id);
      bytes = base.end_byte_offset;
      if (!at) return { files, talks, lost: base.thread_id };
    }
    return { files, talks };
  }

  return {
    has: (talk: string) => pieces().some((p) => p.talk === talk),
    files(talk: string): MemoryFile[] {
      const { files, lost } = chain(talk);
      if (lost) throw new Error(`память разговора ${talk} не целая: куска ${lost}, на котором она стоит, на диске нет`);
      return files;
    },
    /** Чужие разговоры, на кусках которых стоит этот. */
    under: (talk: string): string[] => [...chain(talk).talks].filter((t) => t !== talk),
    /** Что из файлов снимка лечь на диск: голова — всегда, она и есть место снимка. Остальные куски общие с другими разговорами машины: кусок,
     *  в котором нужное начало уже есть, не трогается — исходный разговор мог уйти дальше. */
    fresh(talk: string, files: Map<string, Buffer>): Map<string, Buffer> {
      const head = headOf([...files.keys()].flatMap(pieceOf), talk)?.path;
      return new Map([...files].filter(([path, data]) => {
        const file = join(dir, path);
        if (path === head || !existsSync(file)) return true;
        const here = readFileSync(file), both = Math.min(here.length, data.length);
        if (!here.subarray(0, both).equals(data.subarray(0, both))) throw new Refusal("bad_point", `${path}: на этой машине у исходного разговора другое продолжение — память из снимка легла бы поверх него`);
        return here.length < data.length;
      }));
    },
  };
}
