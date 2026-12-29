// Точка сессии: снимок → блоки → архив (points.put двумя шагами, блоки по ссылкам), новая заменяет прежнюю; и последний снимок — обратно. Что в снимке и
// что с ним делать, знает ядро.
// Точка — место в разговоре флота, память харнеса и строки сессии в базе Host; сам разговор точка не хранит — его отдаёт история флота. Файлов папки
// в ней нет: код живёт в git (слово пользователя 22 дек.: «хранить нужно только сессию, без файлов»). Какие файлы — память, говорит движок.
// Блок — часть файла до 1 МиБ под именем SHA-256 своего содержимого; разговор режется по переводу строки. Тело блока идёт в хранилище сжатым (gzip), имя — хэш несжатого.
import { type FileHandle, open } from "node:fs/promises";
import { homedir } from "node:os";
import { setImmediate as nextTurn } from "node:timers/promises";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { sha256, storePut } from "../files/contract.ts";
import { isBusy, pointsGet, pointsList, pointsPut, Refusal, HOST_DIR, isMemory, SESSION_FILE } from "@sb/protocol";
import type { HostApi, Image, Module, Saved, SessionApi } from "../../core/contract.ts";
import { tildePath } from "../../core/paths.ts";
import { download } from "./files.ts";

const NAME = "host-points";
const BLOCK = 1 << 20;
/** Сессия изменилась — снимок не позже этого времени; не удался — следующий через него же. */
export const SAVE_MS = 2 * 60_000;
const zip = promisify(gzip);
type PointFile = { path: string; blocks: string[]; size: number };
/** Блоки точки: хэш → откуда взять содержимое. */
type Blocks = Map<string, () => Buffer | Promise<Buffer>>;
/** Раздел сессии: последняя точка, отпечаток её файлов и место в разговоре; saved — отпечаток памяти в ней, без строк сессии, size — сколько в этой памяти байт;
 *  error — причина сбоя последней точки. */
type Mark = { point?: string; digest?: string; seq?: number; error?: string; saved?: string; size?: number };
/** Память точки — файлы харнеса и модулей: отпечаток — пути, размеры и блоки — и сколько в ней байт. */
const memoOf = (files: PointFile[]) => {
  const memory = files.filter((f) => f.path !== SESSION_FILE);
  return { saved: sha256(Buffer.from(JSON.stringify(memory.map((f) => [f.path, f.size, f.blocks]).sort()))), size: memory.reduce((n, f) => n + f.size, 0) };
};
/** Имя точки; same — прошлая несёт то же, и новая не записана. */
type Written = { point: string; same?: boolean };

async function readAt(f: FileHandle, at: number, size: number): Promise<Buffer> {
  const buf = Buffer.alloc(size);
  let n = 0;
  for (let got = 1; n < size && got; n += got) got = (await f.read(buf, n, size - n, at + n)).bytesRead;
  return buf.subarray(0, n);
}

/** Начало файла длиной size — блоками; читается кусками: память сессии бывает в гигабайт, а цикл событий у Host один. Содержимое в памяти Host не
 *  держится: блок, которого в хранилище нет, читается с диска ещё раз. Разговор — по последний перевод строки: хвост ещё дописывается. */
export async function toBlocks(file: string, path: string, size: number, blocks: Blocks): Promise<PointFile> {
  const lines = path.endsWith(".jsonl"), list: string[] = [], f = await open(file);
  let off = 0;
  try {
    for (;;) {
      let part = await readAt(f, off, Math.min(BLOCK, size - off));
      if (lines) {
        // каждая строка блока — целая запись; строка длиннее блока — целиком
        let nl = part.lastIndexOf(0x0a);
        while (nl < 0 && off + part.length < size) {
          const more = await readAt(f, off + part.length, Math.min(BLOCK, size - off - part.length));
          if (!more.length) break;
          const at = more.indexOf(0x0a);
          if (at >= 0) nl = part.length + at;
          part = Buffer.concat([part, more]);
        }
        part = part.subarray(0, nl + 1);
      }
      if (!part.length) return { path, size: off, blocks: list };
      const hash = sha256(part), at = off, len = part.length;
      list.push(hash);
      blocks.set(hash, () => again(file, hash, at, len));
      off += len;
    }
  } finally {
    await f.close();
  }
}

/** Блок с диска ещё раз — для загрузки. */
async function again(file: string, hash: string, at: number, len: number): Promise<Buffer> {
  const f = await open(file);
  try {
    const part = await readAt(f, at, len);
    if (sha256(part) !== hash) throw new Error(`${file}: переписан, пока снималась точка`);
    return part;
  } finally {
    await f.close();
  }
}

/** Что модуль отдаёт соседям: точка сессии сейчас; ответ — архив её принял. */
export type PointsApi = { save(s: SessionApi): Promise<unknown> };

export function make(): Module {
  let host: HostApi;
  let down = false;
  /** сессии, которые изменились и ждут снимка: с какого часа, таймер, пришёл ли срок */
  type Due = { at: number; timer?: unknown; ripe?: true };
  const due = new Map<string, Due>();
  /** снимки, о которых не просили, идут по одному на машину, короткие раньше: после выкладки их ждут все сессии разом */
  let line = Promise.resolve();
  /** точки одной сессии идут по очереди: постоянный номер → последняя недописанная. Сессию убрали — её точка всё ещё здесь */
  const queue = new Map<string, Promise<unknown>>();
  const written = () => Promise.allSettled(queue.values());
  const markOf = (s: { serial: string }) => host.note<Mark>(s.serial);

  const sizeOf = (s: SessionApi) => markOf(s).get()?.size ?? Infinity;
  /** Сессия изменилась: снимок — через ms от первой несохранённой перемены; пока он ждёт очереди машины, второй срок не ставится. */
  function changed(s: SessionApi, ms = SAVE_MS): void {
    const { callsign } = s;
    if (down || due.has(callsign)) return;
    const mine: Due = { at: host.clock.now() };
    const turn = () => {
      mine.ripe = true;
      // срок у многих приходит в один миг: выбирают, когда он назван всем. Длина — у прошлой точки; точки нет — последней
      line = line.then(() => nextTurn()).then(() => {
        const [next] = [...due].flatMap(([name, d]) => (d.ripe ? (host.session(name) ?? calm(name) ?? []) : [])).sort((a, b) => sizeOf(a) - sizeOf(b));
        return next && auto(next);
      });
    };
    due.set(callsign, mine);
    if (ms) mine.timer = host.clock.setTimeout(turn, ms);
    else turn();
  }
  const calm = (callsign: string) => {
    host.clock.clearTimeout(due.get(callsign)?.timer);
    due.delete(callsign);
  };

  /** Снимок — в архив: назвать блоки, загрузить недостающие по ссылкам, записать точку. С прошлой точки ничего не изменилось — новая не пишется;
   *  об убранной довольно того, что прошлая несёт всю её память. */
  async function write(image: Image): Promise<Written> {
    const { who } = image, blocks: Blocks = new Map(), files: PointFile[] = [], was = markOf(who).get();
    for (const f of [...image.memory(), ...image.files.map((x) => ({ ...x, path: HOST_DIR + x.path }))]) {
      files.push(await f.at().then(({ file, size }) => toBlocks(file, f.path, size, blocks)).catch((e: unknown) => { throw new Refusal("memory_broken", `${f.path}: ${(e as Error).message}`); }));
    }
    const rows = sha256(image.rows);
    blocks.set(rows, () => image.rows);
    files.push({ path: SESSION_FILE, size: image.rows.length, blocks: [rows] });
    const digest = sha256(Buffer.from(JSON.stringify(files))), memory = memoOf(files);
    if (was?.point && (was.digest === digest || (image.removed && was.saved === memory.saved))) return { point: was.point, same: true };
    // имена точек только растут: по ним архив отличает новую от прежней. Часы ушли назад — имя следующее за прежним
    const point = `p${Math.max(Date.now(), was?.point ? parseInt(was.point.slice(1), 36) + 1 : 0).toString(36)}`;
    const frame = { ...who, cwd: tildePath(who.cwd, homedir()), ...(who.spec.project ? { project: who.spec.project } : {}), point, files };
    const first = await host.call(pointsPut, frame);
    if (!first.done) {
      for (const [hash, url] of Object.entries(first.upload)) await storePut(url, await zip(await blocks.get(hash)!()));
      const second = await host.call(pointsPut, { ...frame, commit: true });
      if (!second.done) throw new Refusal("store_failed", `${who.callsign}: архив не записал точку — не хватает блоков: ${Object.keys(second.upload).length}`);
    }
    markOf(who).update((m) => ({ ...m, point, digest, seq: who.seq ?? 0, ...memory }));
    return { point };
  }

  /** Точка не вышла: причина — в строке журнала и в отметке, снимок — ещё раз своим сроком. */
  function failed(who: Pick<SessionApi, "callsign" | "serial">, e: unknown, times: object = {}): void {
    const error = (e as Error).message;
    host.log.warn("point", { callsign: who.callsign, word: e instanceof Refusal ? e.word : "module_failed", why: error, ...times });
    noted(who, error);
    const s = host.session(who.callsign);
    if (s) changed(s);
  }
  /** Причина сбоя последней точки — в отметку: её показывает строка сессии. */
  function noted(who: Pick<SessionApi, "callsign" | "serial">, error?: string): void {
    if (markOf(who).get()?.error === error) return;
    markOf(who).update((m) => ({ ...m, error }));
    host.session(who.callsign)?.sync();
  }

  /** Снимок — в архив, по очереди сессии. Что изменится после снимка, — следующей точке. */
  function put(image: Image): Promise<Written> {
    const { who, removed } = image, before = queue.get(who.serial);
    if (removed) return last(image, before);
    const turn = (async () => {
      const t0 = host.clock.now(), since = due.get(who.callsign)?.at;
      calm(who.callsign);
      // сколько перемена ждала снимка и сколько он шёл
      const times = () => ({ ...(since === undefined ? {} : { waited: t0 - since }), ms: host.clock.now() - t0 });
      await before?.catch(() => {});
      try {
        const r = await write(image);
        host.log.info("point", { callsign: who.callsign, point: r.point, ...times(), ...(r.same ? { why: "то же, что прошлая" } : {}) });
        noted(who);
        return r;
      } catch (e) {
        failed(who, e, times());
        throw e;
      }
    })();
    queue.set(who.serial, turn);
    return turn.finally(() => queue.get(who.serial) === turn && queue.delete(who.serial));
  }
  /** Последняя точка убранной сессии. Архив уже несёт всю её память — новая не пишется. В общую очередь не встаёт: остановка Host её не ждёт. */
  async function last(image: Image, before?: Promise<unknown>): Promise<Written> {
    await before?.catch(() => {});
    const r = await write(image);
    if (!r.same) host.log.info("point", { callsign: image.who.callsign, point: r.point, why: "последняя точка убранной сессии дописана" });
    return r;
  }

  const save = (s: SessionApi) => host.image(s, put);
  /** Точка по правилу машины: сбой — в журнале, запрашивать некому. */
  async function auto(s: SessionApi): Promise<void> {
    if (down) return calm(s.callsign);
    await save(s).catch(() => {});
  }

  /** Последний снимок — из архива. Файлы качаются, когда их спросят. */
  async function get({ serial, ...ask }: { talk?: string; session?: string; serial?: string; move?: true; by?: string }): Promise<Saved> {
    const none = (why: string) => new Refusal("no_memory", `памяти разговора нет: ${why}`);
    const [found] = serial ? (await host.call(pointsList, { serial })).sessions : [];
    if (serial && !found) throw none(`в архиве нет точек сессии ${serial}`);
    // точек нет — памяти харнеса взять неоткуда; запасного способа нет. Названную списком архив обязан отдать: не отдал — отказ его словами
    const got = await (found ? host.call(pointsGet, { sid: found.sid }) : host.call(pointsGet, ask).catch((e: unknown) => { throw e instanceof Refusal && e.word === "not_found" ? none(e.why ?? e.message) : e; }));
    const { session: who, gone } = got, memory = got.files.filter(isMemory), rows = got.files.find((f) => f.path === SESSION_FILE);
    return {
      who, point: who.point, ...(gone ? { gone } : {}), remembers: memory.length > 0,
      // файлы точки глазами отметки: архив их и отдал
      note: { point: who.point, ...memoOf(got.files.map((f) => ({ path: f.path, size: f.size, blocks: f.blocks.map((b) => b.hash) }))) } satisfies Mark,
      rows: async () => rows && (JSON.parse((await download([rows])).get(SESSION_FILE)!.toString("utf8")) as unknown),
      memory: () => download(memory),
      files: async () => new Map([...(await download(got.files.filter((f) => f.path.startsWith(HOST_DIR))))].map(([path, data]) => [path.slice(HOST_DIR.length), data])),
    };
  }

  return {
    name: NAME,
    archive: { put, get },
    row(s) {
      const error = markOf(s).get()?.error;
      return error ? { archiveError: error } : {};
    },
    // правка документа
    applied: (s) => changed(s),
    on: {
      state(s, state) {
        // первая точка — при открытии; у остановленной — мимо очереди: следом сессию могут убрать, и строк её в базе не будет
        if (state === "stopped") void auto(s);
        else if (!markOf(s).get()?.point && !queue.has(s.serial)) changed(s, 0);
      },
      // ход взял сообщение, ход кончился, разговор сжат, очищен или откачен
      record(s, r) {
        if (r.kind === "in" || r.kind === "end" || r.kind === "mark") changed(s);
      },
      // сообщение встало в очередь ввода или снято с неё
      live(s, l) {
        if (l.t === "queue") changed(s);
      },
      removed: calm,
    },
    api: { save } satisfies PointsApi,
    start(h) {
      host = h;
      // прежний Host ушёл, не сохранив разговор до конца, или места точки не записал: снимок — тем же сроком
      for (const s of host.sessions()) {
        const m = markOf(s).get();
        if (m?.error || (m?.seq ?? -1) < s.info.seq) changed(s);
      }
    },
    async save() {
      await written();
      for (const s of host.sessions()) {
        if (!isBusy(s.state) && !due.has(s.callsign) && markOf(s).get()?.point) continue;
        await save(s);
      }
    },
    async stop() {
      down = true;
      for (const callsign of [...due.keys()]) calm(callsign);
      await written();
    },
  };
}
