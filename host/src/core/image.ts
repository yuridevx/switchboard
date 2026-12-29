// Снимок сессии: из чего она состоит. Ответ один и здесь: живую снимают и убранную, едет она на другой компьютер или в архив.
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { Refusal, say, type Spec } from "@sb/protocol";
import type { Image, ImageFile } from "./contract.ts";
import type { Engine } from "./engine/engine.ts";
import { type CoreRecord, CURSOR, KEEP, type Rows, type Seen } from "./store.ts";

/** Поле записи сессии → садится ли оно на другом компьютере. Нет — чего здесь не было: процесса, его хода, работ и сбоя. Просьбы, которых прежний
 *  компьютер не довёл, — убрать, сделать после хода, стоять, — сказаны сессии, а не ему: едут. Поле без ответа не собирается. */
const LANDS: Record<keyof CoreRecord, boolean> = {
  serial: true, callsign: true, spec: true, cwd: true, sessionId: true, ran: true, upto: true, replaced: true, sdk: true, stopped: true, fresh: true, by: true,
  openerSerial: true, since: true, last: true, base: true, old: true, view: true, open: true, title: true, remove: true, after: true, unfit: true, halt: true,
  broken: true, lone: true, answered: true, talk: true, seq: true,
  state: false, turn: false, tasks: false, error: false, waits: false, applied: false, fork: false,
};
/** То же о разделах самого ядра: место в выводе держателя и память движка при нём — о процессе прежнего компьютера. */
const CORE: Record<typeof CURSOR | typeof KEEP, boolean> = { [CURSOR]: false, [KEEP]: false };
const only = <T extends object>(all: T, lands: (key: string) => boolean): T => Object.fromEntries(Object.entries(all).filter(([k]) => lands(k))) as T;
/** Что садится из строк снимка. Снимок несёт всё: по ходу и работам видно, что оборвано. */
export const landed = (rows: { session: CoreRecord; section: Record<string, unknown> }) => ({
  session: only(rows.session, (k) => LANDS[k as keyof CoreRecord]),
  section: only(rows.section, (k) => CORE[k.split("/")[0] as keyof typeof CORE] ?? true),
});

/** Снять сессию и отдать снимок работе. Строки, список файлов и длины — одним шагом, сразу: они об одном миге, а файлы растут дальше. Файл, который
 *  программа пишет на месте, читается копией: её делает первый, кто файл спросил, и убирает конец работы. files — файлы модулей, пути от home;
 *  kids — и память субагентов. */
export async function shoot<T>({ session: rec, section: all, input }: Rows<Seen<CoreRecord>>, o: { owner: string; engine: Engine; home: string; files: string[]; kids?: boolean; removed?: true }, work: (i: Image) => Promise<T>): Promise<T> {
  // раздел того, кто просит, — о снимках, а не о сессии: с ним каждый отличался бы от прошлого
  const { [o.owner]: _own, ...section } = all;
  let tmp: string | undefined;
  const plain = (root: string, path: string, size = statSync(join(root, path)).size): ImageFile => ({ path, size, at: async () => ({ file: join(root, path), size }) });
  // длины файлов модулей — в том же шаге: пропавший файл — такой же отказ, и снявшего он не роняет до работы
  const [memory, own] = ((): [() => ImageFile[], ImageFile[]] => {
    try {
      const own = o.files.map((path) => plain(o.home, path));
      const { root, files } = o.engine.memory.files(rec.sessionId, o.kids);
      const all = files.map(({ path, bytes, copy }): ImageFile => {
        const file = plain(root, path, bytes);
        return !copy ? file : { ...file, at: async () => {
          const to = join((tmp ??= mkdtempSync(join(tmpdir(), "sb-image-"))), basename(path));
          return await copy(to), { file: to, size: statSync(to).size };
        } };
      });
      return [() => all, own];
    } catch (e) {
      return [() => { throw new Refusal("memory_broken", say(e)); }, []];
    }
  })();
  const { sessionId: sid, callsign, serial, spec, cwd, talk, seq } = rec;
  try {
    return await work({
      who: { sid, callsign, serial, spec: spec as Spec, cwd, ...(talk && seq ? { talk, seq } : {}) },
      rows: Buffer.from(JSON.stringify({ session: rec, section, input })),
      memory, files: own, ...(o.removed ? { removed: true as const } : {}),
    });
  } finally {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  }
}
