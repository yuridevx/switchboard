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
import { isBusy, isUp, machineOf, pointsGet, pointsPut, pointsSave, Refusal, sessionName, sessionRemove, sessionStart, type Spec } from "@sb/protocol";
import { waitOr } from "../../core/clock.ts";
import { type Ctx, type HostApi, type Module, type OpenAsk, type SessionApi, shared, unseen } from "../../core/contract.ts";
import { clientPath, realDir, tildePath } from "../../core/paths.ts";
import { download, NOT_MEMORY, SESSION_FILE, writeFiles } from "./files.ts";

const NAME = "host-points";
const BLOCK = 1 << 20;
/** Сессия изменилась — снимок не позже этого времени; не удался — следующий через него же. */
export const SAVE_MS = 2 * 60_000;
const zip = promisify(gzip);
type PointFile = { path: string; blocks: string[]; size: number };
/** Блоки точки: хэш → откуда взять содержимое. */
type Blocks = Map<string, () => Buffer | Promise<Buffer>>;
/** Идущее сохранение сессии: чьё и какого разговора флота — убранную сессию по ним находит открытие из архива. */
type Saving = { callsign: string; talk?: string; last: Promise<unknown> };
/** Сколько ждём конца хода после прерывания перед точкой. */
const INTERRUPT_MS = 30_000;
/** Раздел сессии: последняя точка, отпечаток её файлов и место в разговоре; error — причина сбоя последней точки; origin — от какой точки архива поднята: `сессия/точка`. */
type Mark = { point?: string; digest?: string; seq?: number; error?: string; origin?: string };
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
  /** точка прервала ход и ждёт его конца */
  const halting = new Map<string, () => void>();
  const markOf = (s: SessionApi) => s.store<Mark>();
  /** сессии уже нет — её строки базы убраны, и новых не заводится */
  const setMark = (s: SessionApi, fn: (m: Mark | undefined) => Mark) => void (host.session(s.callsign)?.serial === s.serial && markOf(s).update(fn));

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

  /** Сессия в этот миг: место в разговоре, строки базы, файлы памяти и сколько в них байт — одним шагом, чтобы они были об одном. */
  function shoot(s: SessionApi) {
    const { root, files } = host.memory.of(s);
    // своя строка раздела — об архиве, а не о сессии: с ней каждая точка отличалась бы от прошлой
    const { section: { [NAME]: _own, ...section }, ...rows } = s.rows();
    return {
      files: files.map((f) => ({ path: f.path, copy: f.copy, file: join(root, f.path), size: f.bytes ?? statSync(join(root, f.path)).size })),
      rows: Buffer.from(JSON.stringify({ ...rows, section })),
      head: {
        sid: s.info.sessionId, callsign: s.callsign, serial: s.serial, spec: s.spec, cwd: tildePath(s.info.cwd, homedir()),
        ...(s.spec.project ? { project: s.spec.project } : {}),
        // место точки в разговоре флота: по нему её находят при открытии и по нему откат скрывает записи после неё
        ...(s.info.talk ? { talk: s.info.talk, seq: s.info.seq } : {}),
      },
      seq: s.info.seq,
    };
  }

  /** Снимок — в архив: назвать блоки, загрузить недостающие по ссылкам, записать точку. С прошлой точки ничего не изменилось — новая не пишется. */
  async function put(s: SessionApi, shot: ReturnType<typeof shoot>, tmp: string, label?: string): Promise<{ point: string; same?: boolean }> {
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
    const was = markOf(s).get();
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
      if (!second.done) throw new Refusal("store_failed", `${s.callsign}: архив не записал точку — не хватает блоков: ${Object.keys(second.upload).length}`);
    }
    setMark(s, (m) => ({ ...m, point, digest, seq: shot.seq }));
    return { point };
  }

  /** Точка: снимок — сразу, в архив — по очереди сессии. Что изменится после снимка, — следующей точке. */
  function save(s: SessionApi, label?: string): Promise<{ point: string; same?: boolean }> {
    const before = queue.get(s.callsign)?.last;
    const turn = (async () => {
      const t0 = host.clock.now(), since = due.get(s.callsign)?.at;
      calm(s.callsign);
      // сколько перемена ждала снимка и сколько он шёл
      const times = () => ({ ...(since === undefined ? {} : { waited: t0 - since }), ms: host.clock.now() - t0 });
      let error: string | undefined;
      const tmp = mkdtempSync(join(tmpdir(), "sb-point-"));
      try {
        const shot = shoot(s);
        await before?.catch(() => {});
        const r = await put(s, shot, tmp, label);
        host.log.info("point", { callsign: s.callsign, point: r.point, ...times(), ...(r.same ? { why: "то же, что прошлая" } : {}) });
        return r;
      } catch (e) {
        error = (e as Error).message;
        host.log.warn("point", { callsign: s.callsign, word: e instanceof Refusal ? e.word : "module_failed", why: error, ...times() });
        throw e;
      } finally {
        rmSync(tmp, { recursive: true, force: true });
        const was = markOf(s).get()?.error;
        if (was !== error) setMark(s, (m) => ({ ...m, error }));
        if (host.session(s.callsign)) {
          if (error) changed(s);
          if (was !== error) s.sync();
        }
      }
    })();
    queue.set(s.callsign, { callsign: s.callsign, talk: s.info.talk, last: turn });
    return turn;
  }

  /** Память разговора — харнеса, который называет ключ документа: точка несёт документ, и поднимают её по его ключу. У живого процесса
   *  прежней сборки харнес другой — его память под этим ключом не поднять. */
  const own = (s: SessionApi) => s.harness === host.harness(s.spec.key);

  /** Точка по запросу: прервать ход перед ней, остановить сессию после. */
  async function saveNow(s: SessionApi, o: SaveOpts): Promise<{ point: string; same?: boolean; talk?: string; seq?: number }> {
    // отказ до остановки и до точки: перенос такой сессии встал бы на другой машине пустым разговором, а исходную убрали бы
    if (!own(s)) throw new Refusal("bad_input", `${s.callsign} идёт на харнесе ${s.harness}, а ключ её документа ведёт ${host.harness(s.spec.key)}: точка и перенос — после перезапуска сессии`);
    // прошлое, которого модель ещё не взяла, памятью харнеса не увезти: на другой машине оно пропало бы молча
    if (o.move && unseen(s.rows().session)) throw new Refusal("not_ready", `${s.callsign}: перенос потерял бы часть разговора — новая модель берёт прошлое с первым сообщением, а его ещё не было. Напишите сессии, дождитесь ответа и перенесите снова`);
    if ((o.interrupt || o.move) && isBusy(s.state)) {
      // конец хода — событием состояния, предел — по часам машины
      const calm = new Promise<void>((r) => halting.set(s.callsign, r));
      await s.sdk("interrupt").catch(() => {});
      if (isBusy(s.state)) await waitOr(host.clock, calm, INTERRUPT_MS, () => undefined);
      halting.delete(s.callsign);
    }
    if (o.stop || o.move) await s.stop(o.move || undefined);
    const r = await save(s, o.label);
    // разговор флота и его место — тому, кто сессию переносит: новая машина продолжает с них
    return { ...r, ...(s.info.talk ? { talk: s.info.talk, seq: s.info.seq, serial: s.serial } : {}) };
  }

  /** Точка по правилу машины: сбой — в журнале, запрашивать некому. */
  async function auto(s: SessionApi): Promise<void> {
    if (down || !own(s)) return calm(s.callsign);
    await save(s).catch(() => {});
  }

  /** Прошлое разговора из архива: откат на месте, копия или перенос — один путь: блоки → память харнеса → сессия. Файлы папки не трогаются.
   *  Перенос: прежняя машина снимает свежую точку и останавливает сессию; поднялась здесь — убирает её у себя, не поднялась — запускает снова.
   *  Прежняя машина не на связи — здесь встаёт копия последней точки со своим разговором: у разговора флота одна пишущая машина. */
  async function source({ source: src, spec, mkdir, number, title, parent }: OpenAsk, ctx: Ctx) {
    if (src.upto !== undefined) throw new Refusal("bad_input", "upto — у копии сессии этой машины: из точки разговор берётся целиком, до самой точки");
    const named = src.talk ? { talk: src.talk } : { session: src.session! };
    // сессию убрали, а её последняя точка ещё пишется: открывать надо её, а не предыдущую, и память этого разговора пока читает она
    for (const q of leaving) if (src.talk ? q.talk === src.talk : q.callsign === src.session) await q.last.catch(() => {});
    // перенос решает хозяин сессии: архив сверяет человека, начавшего его
    let got = await host.call(pointsGet, { ...named, ...(src.point ? { point: src.point } : {}), ...(src.move ? { move: true } : {}), by: ctx.from }).catch((e: unknown) => {
      // точек нет — памяти харнеса взять неоткуда; запасного способа нет
      if (e instanceof Refusal && e.word === "not_found") throw new Refusal("no_memory", `памяти разговора нет: ${e.why ?? e.message}`);
      throw e;
    });
    const origin = got.session.callsign;
    // перенос ведёт тот же харнес: его память едет файлами. Другой харнес — отказ до того, как прежнюю машину попросят отпустить сессию
    if (src.move && other(got, spec)) throw new Refusal("bad_input", `перенос ведёт тот же харнес — ${host.harness(got.session.spec?.key)}: на другой сессию переводит session.update после переноса`);
    const away = src.move && machineOf(origin) !== host.machine;
    /** разговор флота, который прежняя машина отпустила: его место — последнее, дальше пишет эта машина */
    let talk: { id: string; seq: number; serial?: string } | undefined;
    let released = false;
    if (away && !src.point) {
      // прежняя машина отпускает: свежая точка и остановка. Не на связи — берём последнюю точку архива: машина могла умереть
      try {
        const fresh = await host.call(pointsSave, { to: origin, move: true }, { from: ctx.from, trace: ctx.trace });
        released = true;
        if (fresh.talk) talk = { id: fresh.talk, seq: fresh.seq ?? 0, ...(fresh.serial ? { serial: fresh.serial } : {}) };
        // номер разговора харнеса мог смениться с последней точки архива: свежая ищется по тому же имени
        got = await host.call(pointsGet, { ...named, point: fresh.point });
      } catch (e) {
        const r = e as Refusal;
        if (r.word !== "offline" && r.word !== "timeout" && r.word !== "not_found") throw e;
        ctx.log.warn("raise_release", { callsign: origin, word: r.word, why: `прежняя машина не отпустила — поднимаю последнюю точку архива копией со своим разговором: ${r.why ?? r.message}` });
      }
    }
    const numbered = () => host.sessions().find((s) => s.serial === talk?.serial);
    // запись с этим номером могла остаться здесь с прошлого раза: она не от этого переноса, и убирать её не ему
    const old = numbered();
    try {
      // тот же разговор харнеса продолжается здесь, только когда его больше никто не ведёт: прежняя машина отпустила или он и был на этой машине.
      // Иначе здесь встаёт копия: прежняя машина может вернуться со своей сессией
      return await bringUp(got, { spec, same: !!src.move && (released || !away), released, talk, mkdir, number, title, parent }, ctx);
    } catch (e) {
      // не поднялась — прежняя машина запускает сессию снова. Та, что открылась здесь, но чей процесс не встал, уходит раньше: разговор и номер
      // у них одни. Её больше нет, поэтому наружу — обычный отказ открытия, а не «открыта, но в сбое»
      if (!released) throw e;
      const half = old ? undefined : numbered();
      if (half) await host.call(sessionRemove, { to: half.callsign }, { from: ctx.from, trace: ctx.trace }).catch((x: unknown) => ctx.log.warn("raise_return", { callsign: half.callsign, why: (x as Error).message }));
      await host.call(sessionStart, { to: origin }, { from: ctx.from, trace: ctx.trace }).catch((x: unknown) => ctx.log.warn("raise_return", { callsign: origin, why: (x as Error).message }));
      throw half ? new Refusal("open_failed", (e as Refusal).why) : e;
    }
  }

  /** Провайдер, названный при открытии, ведёт другой харнес, чем тот, что снял точку. */
  const other = (got: Awaited<ReturnType<typeof host.call<typeof pointsGet>>>, given: Partial<Spec>) => given.key !== undefined && host.harness(given.key) !== host.harness(got.session.spec?.key);

  async function bringUp(got: Awaited<ReturnType<typeof host.call<typeof pointsGet>>>, { spec: given, same, released, talk, mkdir, number, title, parent }: Pick<OpenAsk, "spec" | "mkdir" | "number" | "title" | "parent"> & { same: boolean; released: boolean; talk?: { id: string; seq: number } }, ctx: Ctx) {
    const sid = got.session.sid;
    const where = given.cwd ?? got.session.cwd;
    const dir = where ? clientPath(where, homedir()) : null;
    if (!dir) throw new Refusal("bad_dir", `папка ${where}: нужен путь от ~ или полный`);
    const here = host.sessions().find((s) => s.info.sessionId === sid)
      // точка прежнего разговора этой сессии — до очистки или прошлого отката: он больше ничей, и сессия возвращается к нему
      ?? host.sessions().find((s) => s.info.old.includes(sid) && s.harness === host.harness(got.session.spec?.key) && (!given.name || given.name === sessionName(s.callsign)));
    // сессия этого разговора харнеса стоит на этой машине: память точки легла бы поверх её памяти. Под своим именем это откат на месте;
    // под другим именем — копия, и она берётся своей памятью машины (source без point, с upto), а не из точки
    if (here && given.name && given.name !== sessionName(here.callsign)) throw new Refusal("bad_input", `${here.callsign} стоит на этой машине: копия из её точки легла бы поверх её памяти — копию до записи открывает source.upto без point`);
    if (here && isUp(here.state)) throw new Refusal("running", `${here.callsign} ещё идёт: остановите её перед откатом`);
    // другой харнес памяти точки не читает: прошлое до её места даст запуск — из разговора, который называет отметка «открыт».
    // Откат на месте ведёт тот же харнес — та же сессия
    const foreign = !here && other(got, given);
    if (foreign && !got.point.talk) throw new Refusal("no_history", "у точки нет места в разговоре флота: другим харнесом она не открывается");
    const remembered = got.files.filter((f) => !NOT_MEMORY.includes(f.path));
    if (!foreign && !remembered.length) throw new Refusal("no_memory", `памяти разговора в точке нет: ${got.session.callsign} к её часу ещё не отвечала`);
    // строк сессии в точке нет — она снята до них: спросить не у чего
    const rows = foreign ? undefined : got.files.find((f) => f.path === SESSION_FILE);
    if (rows && unseen((JSON.parse((await download([rows])).get(SESSION_FILE)!.toString()) as ReturnType<SessionApi["rows"]>).session)) throw new Refusal("not_ready", `точка ${got.session.callsign} снята, когда новая модель ещё не взяла прошлого: поднятая из неё сессия потеряла бы часть разговора. Возьмите точку позже — после первого ответа новой модели`);
    // сохранение этой сессии ещё идёт — дождаться: блоки точки могут быть в пути
    if (here) await queue.get(here.callsign)?.last.catch(() => {});
    const files = foreign ? undefined : await download(remembered);
    mkdirSync(dir, { recursive: true });
    const memory = files && host.memory.place(sid, realDir(dir), files, given.key ?? got.session.spec?.key);
    if (memory) writeFiles(memory.root, memory.files);
    // место точки в разговоре флота: у точки прежней системы его нет
    const place: { from?: string; upto?: number } = got.point.talk ? { from: got.point.talk, ...(got.point.seq !== undefined ? { upto: got.point.seq } : {}) } : {};
    // откат: та же сессия запускается с памятью точки; отметка в её разговоре скрывает записи после точки
    if (here) {
      await here.start(memory?.id);
      here.mark({ what: "open", way: "memory", by: ctx.from, ...(place.upto !== undefined ? { upto: place.upto } : {}), text: `Откат к точке${got.point.label ? ` «${got.point.label}»` : ""}` });
      ctx.log.info("raise", { callsign: here.callsign, sid, point: got.point.point, why: "откат на месте" });
      return { callsign: here.callsign };
    }
    // перенос — тот же разговор харнеса продолжает здесь; копия — новый разговор харнеса от памяти точки
    // документ — тот, с каким сессия сохранялась: теги, модель, режим, аккаунт; родитель остаётся на прежнем месте.
    const { parent: _parent, ...whole } = got.session.spec ?? ({} as Partial<Spec>), kept = same ? whole : shared(whole);
    // провайдер и модель, названные при подъёме, сильнее документа точки: у точки прежней системы их нет, а модель точки провайдер мог уже снять
    const spec: Spec = { ...kept, ...(got.session.project ? { project: got.session.project } : {}), ...given, name: given.name ?? sessionName(got.session.callsign) ?? basename(dir), cwd: tildePath(dir, homedir()) };
    // точка — снимок прошлого: её проекта во флоте может уже не быть (проект убран, у точки прежней системы записано имя вместо номера).
    // Такая сессия поднимается без проекта, и это названо в журнале; остальные отказы открытия идут как есть.
    // перенос, который прежняя машина отпустила, продолжает её разговор флота с его места; иначе у сессии свой разговор — «из разговора T до записи N»
    const open = (doc: Spec) => host.open(doc, {
      by: ctx.from, title, mkdir, number, ...(parent ? { parent } : {}),
      ...(foreign
        ? { opened: { way: "history" as const, was: host.harness(got.session.spec?.key), ...place } }
        : { memory: { id: memory!.id, copy: !same }, ...(talk ? { talk, opened: { way: "memory" as const } } : { opened: { way: "memory" as const, ...place } }) }),
    });
    const s = await open(spec).catch((e: unknown) => {
      if (!(e instanceof Refusal) || e.word !== "no_project" || !spec.project) throw e;
      ctx.log.warn("raise_project", { sid, point: got.point.point, word: "no_project", why: `проекта точки ${spec.project} во флоте нет — сессия поднята без проекта` });
      const { project: _gone, ...rest } = spec;
      return open(rest);
    });
    // ветка линии: перенос продолжает точку своей же сессии, копия — точку чужой
    markOf(s).update((m) => ({ ...m, ...(same ? { point: got.point.point } : { origin: `${sid}/${got.point.point}` }) }));
    ctx.log.info("raise", { callsign: s.callsign, sid, point: got.point.point, why: same ? "перенос" : "копия" });
    if (released) {
      // прежняя машина отпустила сессию — убирает её у себя; отказ — в журнале, сессию там уберёт человек
      await host.call(sessionRemove, { to: got.session.callsign }, { from: ctx.from }).catch((e: unknown) => ctx.log.warn("raise_release", { callsign: got.session.callsign, why: (e as Error).message }));
    }
    return { callsign: s.callsign };
  }

  return {
    name: NAME,
    source,
    row(s) {
      const error = markOf(s).get()?.error;
      return error ? { archiveError: error } : {};
    },
    // правка документа
    applied: (s) => changed(s),
    on: {
      state(s, state) {
        if (!isBusy(s.state)) halting.get(s.callsign)?.();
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
    async stop() {
      down = true;
      for (const callsign of [...due.keys()]) calm(callsign);
      await Promise.allSettled([...queue.values()].map((q) => q.last));
    },
  };
}
