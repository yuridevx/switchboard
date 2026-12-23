// Точки сессий: сессия → блоки → архив (points.put двумя шагами, блоки по ссылкам) и открытие сессии из точки.
// Точка — место в разговоре флота, память харнеса и строки сессии в базе Host; сам разговор точка не хранит — его отдаёт история флота. Файлов папки
// в ней нет: код живёт в git (слово пользователя 22 дек.: «хранить нужно только сессию, без файлов»). Какие файлы — память, говорит движок.
// Блок — часть файла до 1 МиБ под именем SHA-256 своего содержимого; разговор режется по переводу строки. Тело блока идёт в хранилище сжатым (gzip), имя — хэш несжатого.
import { mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { type FileHandle, open } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { sha256, storePut } from "../files/contract.ts";
import { randomUUID } from "node:crypto";
import { isBusy, isUp, machineOf, type OutputOf, pointsGet, pointsList, pointsPut, pointsSave, Refusal, sessionName, sessionRemove, type SessionRow, sessionStart, type Spec } from "@sb/protocol";
import { envelope } from "../chat/contract.ts";
import { type Ctx, type HostApi, type Landing, type Left, type MemoryFile, type Module, type OpenAsk, type SessionApi, shared, unseen } from "../../core/contract.ts";
import { clientPath, realDir, tildePath } from "../../core/paths.ts";
import { download, HOST_DIR, isMemory, SESSION_FILE, writeFiles } from "./files.ts";

const NAME = "host-points";
const BLOCK = 1 << 20;
/** Сессия изменилась — снимок не позже этого времени; не удался — следующий через него же. */
export const SAVE_MS = 2 * 60_000;
/** Что говорят сессии, которая встала на другом компьютере. */
const MOVED = "Ты перенесена на новую машину, файлы с прежней не переезжали. Код возьми из git: неотправленного там нет. Фоновые команды остановлены.";
const zip = promisify(gzip);
type PointFile = { path: string; blocks: string[]; size: number };
/** Блоки точки: хэш → откуда взять содержимое. */
type Blocks = Map<string, () => Buffer | Promise<Buffer>>;
/** Идущее сохранение сессии: чьё. */
type Saving = { serial: string; last: Promise<unknown> };
/** Раздел сессии: последняя точка, отпечаток её файлов и место в разговоре; saved — файлы памяти, которые архив подтвердил: путь → отпечаток,
 *  у всех разговоров, что сессия вела; error — причина сбоя последней точки; origin — от какой точки архива поднята: `сессия/точка`. */
type Mark = { point?: string; digest?: string; seq?: number; error?: string; origin?: string; saved?: Record<string, string> };
/** Ход, который шёл, когда сессию отпустили. */
type Turn = ReturnType<SessionApi["rows"]>["session"]["turn"];
/** Отпечаток файла точки: размер и блоки. */
const stamp = (f: { size: number; blocks: string[] }) => sha256(Buffer.from(JSON.stringify([f.size, f.blocks])));
const stamps = (files: PointFile[]) => Object.fromEntries(files.filter(isMemory).map((f) => [f.path, stamp(f)]));
/** Что из записи убранной сессии нужно её последней точке. */
type CoreRow = { sessionId: string; callsign: string; serial: string; spec: Spec; cwd: string; talk?: string; seq?: number };
type SaveOpts = { label?: string; stop?: boolean; interrupt?: boolean; move?: boolean };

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

export function make(): Module {
  let host: HostApi;
  let down = false;
  /** сессии, которые изменились и ждут снимка: с какого часа и таймер */
  const due = new Map<string, { at: number; timer?: unknown }>();
  /** снимки, о которых не просили, идут по одному на машину, короткие раньше: после выкладки их ждут все сессии разом. ready — чей срок пришёл
   *  и сколько байт в её памяти */
  let line = Promise.resolve();
  const ready = new Map<string, number>();
  /** размеры считаются по одной сессии на оборот цикла событий: срок у всех приходит в один миг, а папка памяти бывает в десятки тысяч файлов */
  let scales = Promise.resolve();
  /** точки одной сессии идут по очереди */
  const queue = new Map<string, Saving>();
  /** последние точки убранных сессий, ещё не дописанные: они читают память разговора с диска */
  const leaving = new Set<Saving>();
  /** отметки убранных сессий: что подтвердил архив, пока их строк в базе уже нет */
  const late = new Map<string, Mark>();
  /** Все начатые точки дописаны — и у сессий, которых уже нет. */
  const written = () => Promise.allSettled([...queue.values(), ...leaving].map((q) => q.last));
  const markOf = (s: SessionApi) => s.store<Mark>();
  /** сессии уже нет — её строки базы убраны: отметка ждёт удаления памяти; had — какой она была */
  const setMark = (s: SessionApi, had: Mark | undefined, fn: (m: Mark | undefined) => Mark) => {
    if (host.session(s.callsign)?.serial === s.serial) markOf(s).update(fn);
    else late.set(s.serial, fn(late.get(s.serial) ?? had));
  };

  /** Сколько байт в памяти сессии. Не посчиталось — в конец очереди: причину назовёт сам снимок. */
  function weight(s: SessionApi): number {
    try {
      const { root, files } = host.memory.of(s);
      return files.reduce((n, f) => n + (f.bytes ?? statSync(join(root, f.path)).size), 0);
    } catch {
      return Infinity;
    }
  }

  /** Сессия изменилась: снимок — через ms от первой несохранённой перемены; пока он ждёт очереди машины, второй срок не ставится. */
  function changed(s: SessionApi, ms = SAVE_MS): void {
    const { callsign } = s;
    if (down || due.has(callsign)) return;
    const mine: { at: number; timer?: unknown } = { at: host.clock.now() };
    const turn = () => {
      // пока до неё дошёл счёт, снимок мог пройти по просьбе: новая перемена ждёт своего срока
      scales = scales.then(() => nextTurn()).then(() => void (due.get(callsign) === mine && ready.set(callsign, weight(s))));
      line = line.then(() => scales).then(() => {
        const [next] = [...ready].sort((a, b) => a[1] - b[1])[0] ?? [], now = next ? host.session(next) : undefined;
        if (next) ready.delete(next);
        return now ? auto(now) : undefined;
      });
    };
    due.set(callsign, mine);
    if (ms) mine.timer = host.clock.setTimeout(turn, ms);
    else turn();
  }
  const calm = (callsign: string) => {
    host.clock.clearTimeout(due.get(callsign)?.timer);
    due.delete(callsign);
    ready.delete(callsign);
  };

  type Shot = Pick<ReturnType<typeof shoot>, "files" | "rows" | "seq"> & { head: ReturnType<typeof headOf> };
  /** Чья точка. */
  const headOf = (x: { sid: string; callsign: string; serial: string; spec: Spec; cwd: string; talk?: string; seq?: number }) => ({
    sid: x.sid, callsign: x.callsign, serial: x.serial, spec: x.spec, cwd: tildePath(x.cwd, homedir()),
    ...(x.spec.project ? { project: x.spec.project } : {}),
    // место точки в разговоре флота: по нему её находят при открытии и по нему откат скрывает записи после неё
    ...(x.talk ? { talk: x.talk, seq: x.seq } : {}),
  });
  /** Файлы памяти разговора с диска — в точку. */
  const memoryIn = (root: string, files: MemoryFile[]) => files.map((f) => ({ path: f.path, copy: f.copy, file: join(root, f.path), size: f.bytes ?? statSync(join(root, f.path)).size }));

  /** Точка переноса: оборванный ход сессия продолжит на новой машине. */
  type Moving = { turn?: Turn };
  /** Сессия в этот миг: место в разговоре, строки базы, файлы памяти и сколько в них байт — одним шагом, чтобы они были об одном. Перенос везёт и
   *  субагентов: иначе прежняя машина дописывала бы их своей точкой, когда сессия уже идёт на новой. */
  function shoot(s: SessionApi, moving?: Moving) {
    const { root, files } = host.memory.of(s, !!moving);
    // своя строка раздела — об архиве, а не о сессии: с ней каждая точка отличалась бы от прошлой
    const { section: { [NAME]: _own, ...section }, session: rec, ...rows } = s.rows();
    return {
      files: [
        ...memoryIn(root, files),
        ...host.files(s).map((path) => ({ path: HOST_DIR + path, copy: undefined, file: join(host.dataDir, path), size: statSync(join(host.dataDir, path)).size })),
      ],
      rows: Buffer.from(JSON.stringify({ ...rows, session: { ...rec, ...(moving?.turn ? { turn: moving.turn } : {}) }, section })),
      head: headOf({ sid: s.info.sessionId, callsign: s.callsign, serial: s.serial, spec: s.spec, cwd: s.info.cwd, talk: s.info.talk, seq: s.info.seq }),
      seq: s.info.seq,
    };
  }

  /** Снимок — в архив: назвать блоки, загрузить недостающие по ссылкам, записать точку. С прошлой точки ничего не изменилось — новая не пишется. */
  async function put(shot: Shot, was: Mark | undefined, tmp: string, keep: (fn: (m: Mark | undefined) => Mark) => void, label?: string): Promise<{ point: string; same?: boolean }> {
    const blocks: Blocks = new Map(), files: PointFile[] = [];
    for (const f of shot.files) {
      const file = f.copy ? join(tmp, basename(f.path)) : f.file;
      await f.copy?.(file);
      files.push(await toBlocks(file, f.path, f.copy ? statSync(file).size : f.size, blocks));
    }
    const rows = sha256(shot.rows);
    blocks.set(rows, () => shot.rows);
    files.push({ path: SESSION_FILE, size: shot.rows.length, blocks: [rows] });
    const digest = sha256(Buffer.from(JSON.stringify(files)));
    if (was?.point && was.digest === digest && !label) return { point: was.point, same: true };
    const point = `p${Date.now().toString(36)}`;
    const frame = {
      ...shot.head, point,
      // ветка линии: от прошлой точки этой сессии; первая точка поднятой копии — от точки, с которой подняли
      ...(was?.point ? { base: was.point } : was?.origin ? { base: was.origin } : {}),
      ...(label ? { label } : {}), files,
    };
    const first = await host.call(pointsPut, frame);
    if (!first.done) {
      for (const [hash, url] of Object.entries(first.upload)) await storePut(url, await zip(await blocks.get(hash)!()));
      const second = await host.call(pointsPut, { ...frame, commit: true });
      if (!second.done) throw new Refusal("store_failed", `${shot.head.callsign}: архив не записал точку — не хватает блоков: ${Object.keys(second.upload).length}`);
    }
    keep((m) => ({ ...m, point, digest, seq: shot.seq, saved: { ...m?.saved, ...stamps(files) } }));
    return { point };
  }

  /** Точка: снимок — сразу, в архив — по очереди сессии. Что изменится после снимка, — следующей точке. */
  function save(s: SessionApi, label?: string, moving?: Moving): Promise<{ point: string; same?: boolean }> {
    const before = queue.get(s.callsign)?.last;
    const turn = (async () => {
      const t0 = host.clock.now(), since = due.get(s.callsign)?.at;
      calm(s.callsign);
      // сколько перемена ждала снимка и сколько он шёл
      const times = () => ({ ...(since === undefined ? {} : { waited: t0 - since }), ms: host.clock.now() - t0 });
      const had = markOf(s).get();
      let error: string | undefined;
      const tmp = mkdtempSync(join(tmpdir(), "sb-point-"));
      try {
        const shot = shoot(s, moving);
        await before?.catch(() => {});
        const r = await put(shot, markOf(s).get() ?? had, tmp, (fn) => setMark(s, had, fn), label);
        host.log.info("point", { callsign: s.callsign, point: r.point, ...times(), ...(r.same ? { why: "то же, что прошлая" } : {}) });
        return r;
      } catch (e) {
        error = (e as Error).message;
        host.log.warn("point", { callsign: s.callsign, word: e instanceof Refusal ? e.word : "module_failed", why: error, ...times() });
        throw e;
      } finally {
        rmSync(tmp, { recursive: true, force: true });
        const was = markOf(s).get()?.error;
        if (was !== error) setMark(s, had, (m) => ({ ...m, error }));
        if (host.session(s.callsign)) {
          if (error) changed(s);
          if (was !== error) s.sync();
        }
      }
    })();
    queue.set(s.callsign, { serial: s.serial, last: turn });
    return turn;
  }

  /** Память разговора — харнеса, который называет ключ документа: точка несёт документ, и поднимают её по его ключу. У живого процесса
   *  прежней сборки харнес другой — его память под этим ключом не поднять. */
  const own = (s: SessionApi) => s.harness === host.harness(s.spec.key);

  /** Точка по запросу: прервать ход перед ней, остановить сессию после. */
  async function saveNow(s: SessionApi, o: SaveOpts): Promise<{ point: string; same?: boolean }> {
    // отказ до остановки и до точки: перенос такой сессии встал бы на другой машине пустым разговором, а исходную убрали бы
    if (!own(s)) throw new Refusal("bad_input", `${s.callsign} идёт на харнесе ${s.harness}, а ключ её документа ведёт ${host.harness(s.spec.key)}: точка и перенос — после перезапуска сессии`);
    // ход прерывает сама остановка: прерванный раньше неё, он кончился бы, и очередь начала бы следующий. Оборванный перенос называет в снимке —
    // на новой машине сессия его продолжит
    const moving = o.move ? { turn: s.rows().session.turn } : undefined;
    if (o.interrupt && !o.move) await s.halt();
    if (o.stop || o.move) await s.stop(o.move || undefined);
    return save(s, o.label, moving);
  }

  /** Точка по правилу машины: сбой — в журнале, запрашивать некому. */
  async function auto(s: SessionApi): Promise<void> {
    if (down || !own(s)) return calm(s.callsign);
    await save(s).catch(() => {});
  }

  /** идущие подтверждения: у убранной сессии — по одному */
  const asking = new Map<string, Promise<void>>();
  /** Все файлы разговора убранной сессии — в архиве? Чего нет, дописывается последней точкой: из строк сессии и файлов на диске. Прошлые разговоры
   *  сессии (до очистки) и исходный разговор копии так не дописать: точка без своей сессии встала бы поверх её последней. */
  function kept(x: Left): Promise<void> {
    const key = x.serial ?? x.id, next = (asking.get(key) ?? Promise.resolve()).catch(() => {}).then(() => confirm(x));
    asking.set(key, next);
    return next.finally(() => asking.get(key) === next && asking.delete(key));
  }
  async function confirm(x: Left): Promise<void> {
    for (const q of leaving) if (q.serial === x.serial) await q.last.catch(() => {});
    const { rows, serial } = x;
    let mark = (serial ? late.get(serial) : undefined) ?? (rows?.section[NAME] as Mark | undefined);
    // отметка последней точки пришла, когда строк сессии в базе уже не было: место ей — в них
    if (serial && late.delete(serial)) x.update(NAME, mark);
    const tmp = mkdtempSync(join(tmpdir(), "sb-point-"));
    try {
      const files = memoryIn(x.root, x.files), missing: string[] = [];
      for (const f of files) {
        const file = f.copy ? join(tmp, basename(f.path)) : f.file;
        const read = async () => (await f.copy?.(file), stamp(await toBlocks(file, f.path, f.copy ? statSync(file).size : f.size, new Map())));
        if (mark?.saved?.[f.path] !== (await read().catch((e: unknown) => { throw new Refusal("memory_broken", `${f.path}: ${(e as Error).message}`); }))) missing.push(f.path);
      }
      if (!missing.length) return;
      const session = rows?.session as CoreRow | undefined;
      if (session?.sessionId !== x.id) throw new Refusal("not_saved", `в архиве нет файлов разговора: ${missing.length} из ${files.length}, первый — ${missing[0]}`);
      const { [NAME]: _own, ...section } = rows!.section;
      const shot: Shot = { files, rows: Buffer.from(JSON.stringify({ session, section, input: rows!.input })), head: headOf({ ...session, sid: x.id }), seq: session.seq ?? 0 };
      const { point } = await put(shot, mark, tmp, (fn) => x.update(NAME, (mark = fn(mark))));
      host.log.info("point", { callsign: x.callsign, point, why: `последняя точка убранной сессии дописана: в архиве не было файлов — ${missing.length}` });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }

  type Got = OutputOf<typeof pointsGet>;
  /** Файлы точки глазами отметки: архив их и отдал. */
  const known = (got: Got) => stamps(got.files.map((f) => ({ path: f.path, size: f.size, blocks: f.blocks.map((b) => b.hash) })));
  /** Рабочая папка сессии на этой машине: нет — создаётся пустой. */
  function folder(cwd: string | undefined): string {
    const dir = cwd ? clientPath(cwd, homedir()) : null;
    if (!dir) throw new Refusal("bad_dir", `папка ${cwd}: нужен путь от ~ или полный`);
    mkdirSync(dir, { recursive: true });
    return realDir(dir);
  }
  /** Память харнеса из точки — на диск; ответ — номер разговора, под которым она встала. */
  async function lay(got: Got, dir: string, key: string | undefined): Promise<string> {
    const memory = host.memory.place(got.session.sid, dir, await download(got.files.filter(isMemory)), key);
    writeFiles(memory.root, memory.files);
    return memory.id;
  }
  type Rows = ReturnType<SessionApi["rows"]>;
  /** Строки сессии из точки; у точки прежней сборки их нет. */
  async function rowsOf(got: Got): Promise<Rows | undefined> {
    const file = got.files.find((f) => f.path === SESSION_FILE);
    return file && (JSON.parse((await download([file])).get(SESSION_FILE)!.toString("utf8")) as Rows);
  }

  /** Сессия из точки — та же сессия на этом компьютере: файлы на месте, строки готовы к посадке. */
  async function landing(got: Got, spec: Partial<Spec> = {}, moved?: boolean): Promise<Landing> {
    const rows = await rowsOf(got);
    if (!rows) throw new Refusal("no_memory", `${got.session.callsign}: точку ${got.point.point} снимала прежняя сборка — строк сессии в ней нет`);
    const cwd = folder(spec.cwd ?? got.session.cwd), files = await download(got.files.filter((f) => f.path.startsWith(HOST_DIR)));
    writeFiles(host.dataDir, new Map([...files].map(([path, data]) => [path.slice(HOST_DIR.length), data])));
    return { rows, cwd, memory: await lay(got, cwd, spec.key ?? got.session.spec?.key), at: got.point.seq, spec: { ...spec, cwd: tildePath(cwd, homedir()) }, moved };
  }

  /** Сессия встала на другом компьютере: точка её линии — прежняя; в разговоре — отметка; ей самой — одно уведомление: вложением к первому
   *  сообщению, а оборванный ход оно начинает само. */
  function landed(s: SessionApi, got: Got, rows: Rows, by: string): void {
    markOf(s).set({ point: got.point.point, saved: known(got) });
    s.mark({ what: "open", way: "memory", by });
    const from = `@${host.machine}`, broken = !!rows.session.turn && !s.info.queue;
    s.input(broken ? envelope(from, "news", MOVED) : MOVED, broken ? { uuid: randomUUID(), from, words: MOVED, tag: { kind: "news" } } : { attach: "moved", uuid: randomUUID() });
    host.log.info("raise", { callsign: s.callsign, sid: got.session.sid, point: got.point.point, why: "сессия с другого компьютера" });
  }

  /** Сессии своего имени — на новый компьютер: каждая из своей последней точки, садятся все вместе. Точки, из которой её поднять, нет —
   *  сессия не поднимается: причина в журнале, переписка — в истории флота. */
  async function claim(list: SessionRow[]): Promise<void> {
    const t0 = host.clock.now(), found: Array<{ got: Got; land: Landing }> = [];
    for (const { callsign, serial } of list) {
      const { sessions: [last] } = serial ? await host.call(pointsList, { serial }) : { sessions: [] };
      const got = last && (await host.call(pointsGet, { sid: last.sid }));
      if (!got?.files.some((f) => f.path === SESSION_FILE)) {
        host.log.error("claim", { callsign, word: "no_memory", why: `${callsign}: в архиве нет точки, из которой её поднять, — на новом компьютере её не будет` });
        continue;
      }
      const land = await landing(got).catch((e: unknown) => { throw new Refusal((e as Refusal).word ?? "open_failed", `${callsign}: ${(e as Refusal).why ?? (e as Error).message}`); });
      found.push({ got, land });
    }
    const seated = await host.seat(found.map((f) => f.land));
    for (const [i, s] of seated.entries()) landed(s, found[i]!.got, found[i]!.land.rows, `@${host.machine}`);
    host.log.info("claim", { sessions: seated.length, of: list.length, ms: host.clock.now() - t0 });
  }

  /** Прошлое разговора из архива: откат на месте, копия или перенос. Файлы папки не трогаются.
   *  Перенос — та же сессия: прежняя машина снимает свежую точку и останавливает её, здесь она садится на свои строки; поднялась — там её
   *  убирают, не поднялась — запускают снова. Прежняя машина не на связи — отказ: её сессии ждут её или нового компьютера под её именем. */
  async function source({ source: src, spec, mkdir, number, title, parent }: OpenAsk, ctx: Ctx) {
    if (src.upto !== undefined) throw new Refusal("bad_input", "upto — у копии сессии этой машины: из точки разговор берётся целиком, до самой точки");
    const named = src.talk ? { talk: src.talk } : { session: src.session! };
    // сессию убрали: её последняя точка ещё пишется либо архив её не принял. Открывать надо её, а не предыдущую: та легла бы поверх последних слов
    await host.memory.settled(named);
    // перенос решает хозяин сессии: архив сверяет человека, начавшего его
    const got = await host.call(pointsGet, { ...named, ...(src.point ? { point: src.point } : {}), ...(src.move ? { move: true } : {}), by: ctx.from }).catch((e: unknown) => {
      // точек нет — памяти харнеса взять неоткуда; запасного способа нет
      if (e instanceof Refusal && e.word === "not_found") throw new Refusal("no_memory", `памяти разговора нет: ${e.why ?? e.message}`);
      throw e;
    });
    const origin = got.session.callsign;
    // перенос ведёт тот же харнес: его память едет файлами. Другой харнес — отказ до того, как прежнюю машину попросят отпустить сессию
    if (src.move && other(got, spec)) throw new Refusal("bad_input", `перенос ведёт тот же харнес — ${host.harness(got.session.spec?.key)}: на другой сессию переводит session.update после переноса`);
    if (src.move && !src.point && machineOf(origin) !== host.machine) {
      const moved = await move(origin, named, spec, ctx);
      // сессию там убрали: поднимается копия её последней точки
      if (moved) return moved;
    }
    return bringUp(got, { spec, same: !!src.move && machineOf(origin) === host.machine, mkdir, number, title, parent }, ctx);
  }

  /** Прежняя машина снимает свежую точку и отпускает сессию, здесь она садится и поднимается. Не вышло на любом шаге — отсюда её убирают, а
   *  прежняя машина запускает свою снова: постоянный номер у них один. Сессии там уже нет — пусто. */
  async function move(origin: string, named: { talk: string } | { session: string }, spec: Partial<Spec>, ctx: Ctx): Promise<{ callsign: string } | undefined> {
    const say = (what: string) => (x: unknown) => ctx.log.warn(what, { callsign: origin, why: (x as Error).message }), there = machineOf(origin);
    let s: SessionApi | undefined, freed = false;
    try {
      const { point } = await host.call(pointsSave, { to: origin, move: true }, { from: ctx.from, trace: ctx.trace });
      freed = true;
      // номер разговора харнеса мог смениться с последней точки архива: свежая ищется по тому же имени
      const got = await host.call(pointsGet, { ...named, point }).catch((e: unknown) => { throw new Refusal("no_memory", `архив не отдал свежую точку ${origin}: ${(e as Refusal).why ?? (e as Error).message}`); });
      // родитель остаётся на прежнем месте
      const land = await landing(got, { parent: undefined, ...spec }, true);
      [s] = await host.seat([land]).catch((e: unknown) => {
        // точка — снимок прошлого: проекта во флоте может уже не быть. Сессия поднимается без него, остальные отказы идут как есть
        if (!(e instanceof Refusal) || e.word !== "no_project" || spec.project) throw e;
        ctx.log.warn("raise_project", { sid: got.session.sid, point: got.point.point, word: "no_project", why: `проекта сессии ${got.session.project} во флоте нет — она поднята без проекта` });
        return host.seat([{ ...land, spec: { ...land.spec, project: undefined } }]);
      });
      landed(s!, got, land.rows, ctx.from);
      await s!.start(undefined, true);
    } catch (e) {
      // что ответила на просьбу отпустить сама прежняя машина; отказы следующих шагов идут своими словами
      const word = freed ? undefined : (e as Refusal).word;
      if (word === "not_found") return undefined;
      if (word === "offline") throw new Refusal("offline", `машина ${there} не на связи — сессия осталась за ней. Компьютера больше нет — поставьте машину заново под тем же именем: её сессии поднимутся на нём сами`);
      if (s) await host.call(sessionRemove, { to: s.callsign }, { from: ctx.from, trace: ctx.trace }).catch(say("raise_return"));
      await host.call(sessionStart, { to: origin }, { from: ctx.from, trace: ctx.trace }).catch(say("raise_return"));
      if (word === "timeout") throw new Refusal("timeout", `машина ${there} не отпустила ${origin} вовремя — перенос отменён, сессия запускается там снова`);
      throw s ? new Refusal("open_failed", (e as Refusal).why ?? (e as Error).message) : e;
    }
    // отказ — в журнале, сессию там уберёт человек
    await host.call(sessionRemove, { to: origin }, { from: ctx.from }).catch(say("raise_release"));
    return { callsign: s!.callsign };
  }

  /** Провайдер, названный при открытии, ведёт другой харнес, чем тот, что снял точку. */
  const other = (got: Got, given: Partial<Spec>) => given.key !== undefined && host.harness(given.key) !== host.harness(got.session.spec?.key);

  /** Откат на месте, копия точки или прежняя сессия этой машины, которую уже убрали (same). */
  async function bringUp(got: Got, { spec: given, same, mkdir, number, title, parent }: Pick<OpenAsk, "spec" | "mkdir" | "number" | "title" | "parent"> & { same: boolean }, ctx: Ctx) {
    const sid = got.session.sid;
    const there = host.sessions().find((s) => s.info.sessionId === sid)
      // точка прежнего разговора этой сессии — до очистки или прошлого отката: он больше ничей, и сессия возвращается к нему
      ?? host.sessions().find((s) => s.info.old.includes(sid) && s.harness === host.harness(got.session.spec?.key) && (!given.name || given.name === sessionName(s.callsign)));
    // сессия этого разговора харнеса стоит на этой машине. Под своим именем это откат на месте; под другим — копия рядом с ней: память точки
    // легла бы поверх её памяти, поэтому копия памяти не берёт — прошлое до места точки даёт ей запуск
    const beside = !!there && !!given.name && given.name !== sessionName(there.callsign), here = beside ? undefined : there;
    // move поднимает убранную сессию ею самой: пока она стоит, вторая с её документом была бы двойником
    if (beside && same) throw new Refusal("bad_input", `${there.callsign} уже на этой машине: move поднимает убранную, а рядом со стоящей встаёт копия — source без move`);
    if (beside && !got.point.talk) throw new Refusal("no_history", `${there.callsign} стоит на этой машине, и память точки легла бы поверх её памяти, а места в разговоре флота у точки нет: копию откройте на другой машине`);
    // родителя ставит ядро, когда просит сессия: просивший его не называл
    const extra = here ? Object.entries(given).filter(([k, v]) => k !== "name" && k !== "parent" && v !== undefined).map(([k]) => k) : [];
    if (extra.length) throw new Refusal("bad_input", `откат ведёт ту же сессию: ${extra.join(", ")} при нём не меняют — session.update после отката`);
    if (here && isUp(here.state)) throw new Refusal("running", `${here.callsign} ещё идёт: остановите её перед откатом`);
    // не берёт её копия и тогда, когда прошлого в ней нет: её вёл другой харнес, модель ещё не взяла вид или к часу точки не отвечала. Прошлое
    // до места точки даст запуск — из разговора, который называет отметка «открыт». Откат на месте ведёт тот же харнес — та же сессия
    const foreign = !here && other(got, given), rows = await rowsOf(got);
    const bare = !here && (beside || foreign || (!!rows && unseen(rows.session)) || !got.files.some(isMemory));
    if (foreign && !got.point.talk) throw new Refusal("no_history", "у точки нет места в разговоре флота: другим харнесом она не открывается");
    if ((bare && !got.point.talk) || (here && !got.files.some(isMemory))) throw new Refusal("no_memory", `памяти разговора в точке нет: ${got.session.callsign} к её часу ещё не отвечала`);
    // сохранение этой сессии ещё идёт — дождаться: блоки точки могут быть в пути
    if (here) await queue.get(here.callsign)?.last.catch(() => {});
    const dir = folder(given.cwd ?? got.session.cwd), memory = bare ? undefined : await lay(got, dir, given.key ?? got.session.spec?.key);
    // место точки в разговоре флота: у точки прежней системы его нет
    const place: { from?: string; upto?: number } = got.point.talk ? { from: got.point.talk, ...(got.point.seq !== undefined ? { upto: got.point.seq } : {}) } : {};
    // откат: та же сессия запускается с памятью точки; отметка в её разговоре скрывает записи после точки
    if (here) {
      await here.start(memory);
      here.mark({ what: "open", way: "memory", by: ctx.from, ...(place.upto !== undefined ? { upto: place.upto } : {}), text: `Откат к точке${got.point.label ? ` «${got.point.label}»` : ""}` });
      ctx.log.info("raise", { callsign: here.callsign, sid, point: got.point.point, why: "откат на месте" });
      return { callsign: here.callsign };
    }
    // документ — тот, с каким сессия сохранялась: теги, модель, режим, аккаунт; родитель остаётся на прежнем месте.
    const { parent: _parent, ...whole } = got.session.spec ?? ({} as Partial<Spec>), kept = same ? whole : shared(whole);
    // провайдер и модель, названные при подъёме, сильнее документа точки: у точки прежней системы их нет, а модель точки провайдер мог уже снять
    const spec: Spec = { ...kept, ...(got.session.project ? { project: got.session.project } : {}), ...given, name: given.name ?? sessionName(got.session.callsign) ?? basename(dir), cwd: tildePath(dir, homedir()) };
    // точка — снимок прошлого: её проекта во флоте может уже не быть (проект убран, у точки прежней системы записано имя вместо номера).
    // Такая сессия поднимается без проекта, и это названо в журнале; остальные отказы открытия идут как есть
    const open = (doc: Spec) => host.open(doc, {
      by: ctx.from, title, mkdir, number, ...(parent ? { parent } : {}),
      ...(bare
        ? { opened: { way: "history" as const, ...(foreign ? { was: host.harness(got.session.spec?.key) } : {}), ...place } }
        : { memory: { id: memory!, copy: !same }, opened: { way: "memory" as const, ...place } }),
    });
    const s = await open(spec).catch((e: unknown) => {
      if (!(e instanceof Refusal) || e.word !== "no_project" || !spec.project) throw e;
      ctx.log.warn("raise_project", { sid, point: got.point.point, word: "no_project", why: `проекта точки ${spec.project} во флоте нет — сессия поднята без проекта` });
      const { project: _gone, ...rest } = spec;
      return open(rest);
    });
    // ветка линии: та же сессия продолжает свою точку, копия — чужую
    markOf(s).update((m) => ({ ...m, saved: { ...m?.saved, ...known(got) }, ...(same ? { point: got.point.point } : { origin: `${sid}/${got.point.point}` }) }));
    ctx.log.info("raise", { callsign: s.callsign, sid, point: got.point.point, why: same ? "убранная сессия этой машины" : "копия" });
    return { callsign: s.callsign };
  }

  return {
    name: NAME,
    // память из точки ложится на диск раньше, чем её назовёт запись сессии: всё это время память убранных сессий не удаляется
    source: (ask, ctx) => host.memory.laid(() => source(ask, ctx)),
    claim: (list) => host.memory.laid(() => claim(list)),
    kept,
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
        else if (!markOf(s).get()?.point && !queue.has(s.callsign)) changed(s, 0);
      },
      // ход взял сообщение, ход кончился, разговор сжат, очищен или откачен
      record(s, r) {
        if (r.kind === "in" || r.kind === "end" || r.kind === "mark") changed(s);
      },
      // сообщение встало в очередь ввода или снято с неё
      live(s, l) {
        if (l.t === "queue") changed(s);
      },
      // последняя точка читает память с диска
      removed(cs) {
        calm(cs);
        const q = queue.get(cs);
        queue.delete(cs);
        if (!q) return;
        leaving.add(q);
        return q.last.catch(() => {}).finally(() => leaving.delete(q));
      },
    },
    requests: {
      "points.save": ({ to, ...o }: { to: string } & SaveOpts) => saveNow(host.session(to)!, o),
    },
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
        // под ключом документа память прежнего харнеса не поднять: новый процесс ей нужен здесь
        if (!own(s)) throw new Refusal("not_saved", `${s.callsign} идёт на прежнем харнесе — ей нужен перезапуск`);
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
