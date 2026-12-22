// Точки сессий: память харнеса и пакет git → блоки → архив (points.put двумя шагами, блоки по ссылкам) и открытие сессии из точки.
// Точка — место в разговоре флота, память харнеса и снимок папки; сам разговор точка не хранит — его отдаёт история флота. Какие файлы — память, говорит движок.
// Блок — часть файла до 1 МиБ под именем SHA-256 своего содержимого; разговор режется по переводу строки. Тело блока идёт в хранилище сжатым (gzip), имя — хэш несжатого.
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { sha256, storePut } from "../files/contract.ts";
import { machineOf, type PointGit, pointsGet, pointsPut, pointsSave, Refusal, sessionName, sessionRemove, sessionStart, type Spec } from "@sb/protocol";
import { waitOr } from "../../core/clock.ts";
import type { Ctx, HostApi, Module, OpenAsk, SessionApi } from "../../core/contract.ts";
import { clientPath, realDir, tildePath } from "../../core/paths.ts";
import { download, writeFiles } from "./files.ts";
import { bring, BUNDLE, folderOf, snapshot } from "./git.ts";

const BLOCK = 1 << 20;
/** Конец хода — точка не чаще раза в 2 мин; ход идёт 10 мин — точка посреди хода. */
const GAP_MS = 2 * 60_000;
const LONG_MS = 10 * 60_000;
/** Точка не удалась — Host повторит её сам через это время; раньше — при конце хода. */
export const RETRY_MS = 10 * 60_000;
/** Сколько Host сам повторяет неудавшуюся точку, считая от первого сбоя: дальше причина остаётся в строке, повторов нет — решает человек. */
export const WAIT_MS = 6 * 3600_000;
type PointFile = { path: string; blocks: string[]; size: number };
type Blocks = Map<string, Buffer>;
/** Сколько ждём конца хода после прерывания перед точкой. */
const INTERRUPT_MS = 30_000;
/** Раздел сессии: последняя точка и отпечаток её файлов; причина сбоя последней точки. */
type Mark = { point?: string; digest?: string; error?: string; /** когда Host сам повторит неудавшуюся точку */ retryAt?: number; /** первый сбой подряд: от него считается предел повторов */ failedAt?: number; /** от какой точки архива поднята: `сессия/точка` */ origin?: string };
type SaveOpts = { label?: string; stop?: boolean; interrupt?: boolean; move?: boolean };

/** Конец блока с off: у разговора — последний перевод строки до 1 МиБ, чтобы каждая строка блока была целой записью; строка длиннее — целиком. */
function endOf(buf: Buffer, off: number, size: number, lines: boolean): number {
  const end = Math.min(size, off + BLOCK);
  if (!lines || end === size) return end;
  const nl = buf.lastIndexOf(0x0a, end - 1);
  return nl >= off ? nl + 1 : buf.indexOf(0x0a, end) + 1 || size;
}

/** Файл блоками; разговор — по последний перевод строки: хвост ещё дописывается. */
export function toBlocks(path: string, buf: Buffer, blocks: Blocks): PointFile {
  const lines = path.endsWith(".jsonl");
  const size = lines ? buf.lastIndexOf(0x0a) + 1 : buf.length;
  const list: string[] = [];
  for (let off = 0, end = 0; off < size; off = end) {
    end = endOf(buf, off, size, lines);
    const part = buf.subarray(off, end);
    const hash = sha256(part);
    list.push(hash);
    blocks.set(hash, part);
  }
  return { path, size, blocks: list };
}

const busy = (s: SessionApi) => s.state === "busy" || s.state === "waiting";
export function make(o: { retryMs?: number; waitMs?: number } = {}): Module {
  const retryMs = o.retryMs ?? RETRY_MS, waitMs = o.waitMs ?? WAIT_MS;
  let host: HostApi;
  let down = false;
  const lastAt = new Map<string, number>();
  const turns = new Map<string, unknown>();
  /** повтор неудавшейся точки */
  const retries = new Map<string, unknown>();
  /** точки одной сессии идут по очереди */
  const queue = new Map<string, Promise<unknown>>();
  /** точка прервала ход и ждёт его конца */
  const halting = new Map<string, () => void>();
  const markOf = (s: SessionApi) => s.store<Mark>();
  /** Память харнеса блоками: файлы называет движок. */
  function memory(s: SessionApi, blocks: Blocks): PointFile[] {
    const { root, files } = host.memory.of(s);
    return files.map((f) => toBlocks(f.path, readFileSync(join(root, f.path)).subarray(0, f.bytes), blocks));
  }

  /** Снять точку сессии: назвать блоки, загрузить недостающие по ссылкам, записать точку. С прошлой точки ничего не изменилось — новая не пишется. */
  async function snap(s: SessionApi, label?: string): Promise<{ point: string; same?: boolean }> {
    const blocks: Blocks = new Map();
    const files = memory(s, blocks);
    if (!files.length) throw new Refusal("no_file", `${s.callsign}: памяти разговора на диске ещё нет`);
    const git = await snapshot(s.info.cwd);
    // отпечаток: блоки разговора и состояние папки; сам пакет git каждый раз новый и в сравнение не идёт
    const { snap: _snap, ...folder } = git?.summary ?? ({} as Partial<PointGit>);
    const digest = sha256(Buffer.from(JSON.stringify([files, folder])));
    const was = markOf(s).get();
    if (was?.point && was.digest === digest && !label) return { point: was.point, same: true };
    if (git?.bundle) files.push(toBlocks(BUNDLE, git.bundle, blocks));
    const point = `p${Date.now().toString(36)}`;
    const frame = {
      sid: s.info.sessionId, callsign: s.callsign, serial: s.serial, point, spec: s.spec,
      // место точки в разговоре флота: по нему её находят при открытии и по нему откат скрывает записи после неё
      ...(s.info.talk ? { talk: s.info.talk, seq: s.info.seq } : {}),
      // ветка линии: от прошлой точки этой сессии; первая точка поднятой копии — от точки, с которой подняли
      ...(was?.point ? { base: was.point } : was?.origin ? { base: was.origin } : {}),
      ...(label ? { label } : {}), cwd: tildePath(s.info.cwd, homedir()), ...(s.spec.project ? { project: s.spec.project } : {}),
      ...(git ? { git: JSON.stringify(git.summary) } : {}), files,
    };
    const first = await host.call(pointsPut, frame);
    if (!first.done) {
      for (const [hash, url] of Object.entries(first.upload)) await storePut(url, gzipSync(blocks.get(hash)!));
      const second = await host.call(pointsPut, { ...frame, commit: true });
      if (!second.done) throw new Refusal("store_failed", `${s.callsign}: архив не записал точку — не хватает блоков: ${Object.keys(second.upload).length}`);
    }
    markOf(s).update((m) => ({ ...m, point, digest }));
    return { point };
  }

  /** Причина сбоя последней точки и час повтора — в строку сессии; удалась — их нет. Повтор — сам, через RETRY_MS; раньше — при конце хода. */
  function mark(s: SessionApi, error: string | undefined): void {
    host.clock.clearTimeout(retries.get(s.callsign));
    retries.delete(s.callsign);
    const was = markOf(s).get();
    const now = host.clock.now();
    const failedAt = error ? (was?.failedAt ?? now) : undefined;
    // повтор — пока не вышел предел от первого сбоя; остановленная сессия повторяет так же: её точка ещё не в архиве
    const retryAt = error && s.spec.backup && !down && now + retryMs <= failedAt! + waitMs ? now + retryMs : undefined;
    if (retryAt) {
      retries.set(s.callsign, host.clock.setTimeout(() => {
        retries.delete(s.callsign);
        if (host.session(s.callsign)) auto(s);
      }, retryMs));
    }
    if (was?.error === error && !was?.retryAt === !retryAt) return;
    markOf(s).update((m) => ({ ...m, error, retryAt, failedAt }));
    if (host.session(s.callsign)) s.sync();
  }

  /** Точка по очереди сессии. */
  function save(s: SessionApi, label?: string): Promise<{ point: string; same?: boolean }> {
    const turn = (queue.get(s.callsign) ?? Promise.resolve()).catch(() => {}).then(async () => {
      try {
        const r = await snap(s, label);
        lastAt.set(s.callsign, host.clock.now());
        host.log.info("point", { callsign: s.callsign, point: r.point, ...(r.same ? { why: "то же, что прошлая" } : {}) });
        mark(s, undefined);
        return r;
      } catch (e) {
        // файла разговора ещё нет — не сбой: первый ход не прошёл
        if (e instanceof Refusal && e.word === "no_file") throw e;
        const why = (e as Error).message;
        host.log.warn("point", { callsign: s.callsign, word: e instanceof Refusal ? e.word : "module_failed", why });
        mark(s, why);
        throw e;
      }
    });
    queue.set(s.callsign, turn);
    return turn;
  }

  /** Память разговора — харнеса, который называет ключ документа: точка несёт документ, и поднимают её по его ключу. У живого процесса
   *  прежней сборки харнес другой — его память под этим ключом не поднять. */
  const own = (s: SessionApi) => s.harness === host.harness(s.spec.key);

  /** Точка по запросу: прервать ход перед ней, остановить сессию после. */
  async function saveNow(s: SessionApi, o: SaveOpts): Promise<{ point: string; same?: boolean; talk?: string; seq?: number }> {
    // отказ до остановки и до точки: перенос такой сессии встал бы на другой машине пустым разговором, а исходную убрали бы
    if (!own(s)) throw new Refusal("bad_input", `${s.callsign} идёт на харнесе ${s.harness}, а ключ её документа ведёт ${host.harness(s.spec.key)}: точка и перенос — после перезапуска сессии`);
    if ((o.interrupt || o.move) && busy(s)) {
      // конец хода — событием состояния, предел — по часам машины
      const calm = new Promise<void>((r) => halting.set(s.callsign, r));
      await s.sdk("interrupt").catch(() => {});
      if (busy(s)) await waitOr(host.clock, calm, INTERRUPT_MS, () => undefined);
      halting.delete(s.callsign);
    }
    if (o.stop || o.move) await s.stop();
    const r = await save(s, o.label);
    // разговор флота и его место — тому, кто сессию переносит: новая машина продолжает с них
    return { ...r, ...(s.info.talk ? { talk: s.info.talk, seq: s.info.seq, serial: s.serial } : {}) };
  }

  /** Точка по правилу машины: сбой — в журнале, запрашивать некому. */
  function auto(s: SessionApi): void {
    if (down || !s.spec.backup || !own(s)) return;
    void save(s).catch(() => {});
  }

  function longTurn(s: SessionApi): void {
    turns.set(s.callsign, host.clock.setTimeout(() => {
      turns.delete(s.callsign);
      auto(s);
      if (s.state === "busy") longTurn(s);
    }, LONG_MS));
  }
  const endTurn = (callsign: string) => {
    host.clock.clearTimeout(turns.get(callsign));
    turns.delete(callsign);
  };

  /** Прошлое разговора из архива: откат на месте, копия или перенос — один путь: проверка → блоки → папка и память харнеса → сессия.
   *  dry — только проверка папки. files: keep — файлы папки не трогаются, встаёт только память харнеса.
   *  Перенос: прежняя машина снимает свежую точку и останавливает сессию; поднялась здесь — убирает её у себя, не поднялась — запускает снова.
   *  Прежняя машина не на связи — здесь встаёт копия последней точки со своим разговором: у разговора флота одна пишущая машина. */
  async function source({ source: src, spec, dry, mkdir, number, title, parent }: OpenAsk, ctx: Ctx) {
    if (src.upto !== undefined) throw new Refusal("bad_input", "upto — у копии сессии этой машины: из точки разговор берётся целиком, до самой точки");
    const named = src.talk ? { talk: src.talk } : { session: src.session! };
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
    if (away && !dry && !src.point) {
      // прежняя машина отпускает: свежая точка и остановка. Не на связи — берём последнюю точку архива: машина могла умереть
      try {
        const fresh = await host.call(pointsSave, { to: origin, move: true }, { from: ctx.from, trace: ctx.trace });
        released = true;
        if (fresh.talk) talk = { id: fresh.talk, seq: fresh.seq ?? 0, ...(fresh.serial ? { serial: fresh.serial } : {}) };
        got = await host.call(pointsGet, { sid: got.session.sid, point: fresh.point });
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
      return await bringUp(got, { spec, same: !!src.move && (released || !away), released, mode: src.files ?? "point", dry, talk, mkdir, number, title, parent }, ctx);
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

  async function bringUp(got: Awaited<ReturnType<typeof host.call<typeof pointsGet>>>, { spec: given, same, released, mode, dry: dryRun, talk, mkdir, number, title, parent }: Pick<OpenAsk, "spec" | "dry" | "mkdir" | "number" | "title" | "parent"> & { same: boolean; released: boolean; mode: "keep" | "point"; talk?: { id: string; seq: number } }, ctx: Ctx) {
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
    if (here && here.state !== "stopped" && here.state !== "failed") throw new Refusal("running", `${here.callsign} ещё идёт: остановите её перед откатом`);
    const git = got.point.git ? (JSON.parse(got.point.git) as PointGit) : undefined;
    const near = host.sessions().filter((s) => resolve(s.info.cwd) === resolve(dir) && s.state !== "stopped" && s !== here).map((s) => s.callsign);
    const check = await folderOf(dir, git, near);
    if (dryRun) return { check: { ...check, dir: tildePath(dir, homedir()) } };
    if (check.folder === "other") throw new Refusal("bad_dir", `${dir}: другой репозиторий`);
    // другой харнес памяти точки не читает: прошлое до места точки идёт вложением в первый ход, папка встаёт как у точки.
    // Читается до правок папки: история не ответила — отказ, ничего не тронуто. Откат на месте ведёт тот же харнес — та же сессия
    const foreign = !here && other(got, given);
    if (foreign && !got.point.talk) throw new Refusal("no_history", "у точки нет места в разговоре флота: другим харнесом она не открывается");
    const history = foreign ? await host.past(got.point.talk!, { cwd: dir, ...(got.point.seq !== undefined ? { upto: got.point.seq } : {}) }) : undefined;
    // сохранение этой сессии ещё идёт — дождаться: блоки точки могут быть в пути
    if (here) await queue.get(here.callsign)?.catch(() => {});
    const files = await download(got.files);
    if (mode === "point" && git && (check.folder === "empty" || check.folder === "same")) await bring(dir, git, check.folder, files.get(BUNDLE));
    mkdirSync(dir, { recursive: true });
    files.delete(BUNDLE);
    const memory = foreign ? undefined : host.memory.place(sid, realDir(dir), files, given.key ?? got.session.spec?.key);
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
    // документ — тот, с каким сессия сохранялась: кусочки, модель, режим, аккаунт; родитель остаётся на прежнем месте.
    // Отметка «с человеком» и непрерывный режим идут только с переносом — это та же сессия; копии человек ещё не писал и срока ей не давал
    const { parent: _parent, human, persist, ...kept } = got.session.spec ?? ({} as Partial<Spec>);
    // провайдер и модель, названные при подъёме, сильнее документа точки: у точки прежней системы их нет, а модель точки провайдер мог уже снять
    const spec: Spec = { ...kept, ...(same && human ? { human } : {}), ...(same && persist !== undefined ? { persist } : {}), ...(got.session.project ? { project: got.session.project } : {}), ...given, name: given.name ?? sessionName(got.session.callsign) ?? basename(dir), cwd: tildePath(dir, homedir()), backup: true };
    // точка — снимок прошлого: её проекта во флоте может уже не быть (проект убран, у точки прежней системы записано имя вместо номера).
    // Такая сессия поднимается без проекта, и это названо в журнале; остальные отказы открытия идут как есть.
    // перенос, который прежняя машина отпустила, продолжает её разговор флота с его места; иначе у сессии свой разговор — «из разговора T до записи N»
    const open = (doc: Spec) => host.open(doc, {
      by: ctx.from, title, mkdir, number, ...(parent ? { parent } : {}),
      ...(foreign
        ? { ...(history ? { history } : {}), opened: { way: "history" as const, was: host.harness(got.session.spec?.key), ...place } }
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
    name: "host-points",
    spec: { backup() {} },
    source,
    row(s) {
      const { error, retryAt } = markOf(s).get() ?? {};
      return error ? { archiveError: error, ...(retryAt ? { archiveRetryAt: retryAt } : {}) } : {};
    },
    applied(s, keys) {
      if (keys.includes("backup")) auto(s);
    },
    on: {
      state(s, state) {
        const cs = s.callsign;
        if (!busy(s)) halting.get(cs)?.();
        if (state === "busy" && !turns.has(cs) && s.spec.backup) longTurn(s);
        if (state === "stopped") {
          endTurn(cs);
          auto(s);
        }
        if (state !== "idle") return;
        endTurn(cs);
        if (host.clock.now() - (lastAt.get(cs) ?? 0) >= GAP_MS) auto(s);
      },
      removed(cs) {
        endTurn(cs);
        host.clock.clearTimeout(retries.get(cs));
        retries.delete(cs);
        lastAt.delete(cs);
        queue.delete(cs);
      },
    },
    requests: {
      "points.save": ({ to, ...o }: { to: string } & SaveOpts) => saveNow(host.session(to)!, o),
    },
    start(h) {
      host = h;
    },
    async stop() {
      down = true;
      for (const timer of [...turns.values(), ...retries.values()]) host.clock.clearTimeout(timer);
      await Promise.allSettled(queue.values());
    },
  };
}
