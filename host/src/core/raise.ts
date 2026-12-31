// Сессия с прошлым: копия, убранная, перенесённая с другой машины и все сессии машины — на её новом компьютере. Архив отдаёт последний снимок; что с ним
// делать, решает ядро. Файлов папки снимок не несёт, и здесь их не трогают.
import { homedir } from "node:os";
import { basename } from "node:path";
import { fleetList, type InputOf, machineOf, type OpenSource, pointsSave, READ_MS, Refusal, sessionName, sessionRemove, type SessionRow, sessionStart, type Spec, within } from "@sb/protocol";
import type { Ctx, Saved } from "./contract.ts";
import type { Kernel, Landing, OpenOpts } from "./kernel.ts";
import { tildePath, writeFiles } from "./paths.ts";
import type { Session } from "./session.ts";
import { type Rows, unseen } from "./store.ts";

/** Чем начинается лента поднятой сессии: у копии своих слов нет — её называет страница. */
const RAISED = "Сессия поднята из архива";

/** Просьба открыть сессию с прошлым, кроме источника и документа. */
export type Ask = Pick<OpenOpts, "mkdir" | "number" | "title" | "opener">;

/** Документ сессии без того, что дано ей самой: места в дереве, отметки «с человеком» и срока непрерывного режима. Берёт его копия; та же сессия на
 *  другой машине оставляет себе всё. */
const shared = <T extends Partial<Spec>>({ under: _under, at: _at, human: _human, persist: _persist, ...same }: T) => same;

export class Raise {
  private readonly k: Kernel;
  constructor(k: Kernel) {
    this.k = k;
  }

  private get archive() {
    const m = this.k.sole("archive");
    if (!m) throw new Refusal("no_memory", "памяти этого разговора на машине нет, а модуля, который взял бы её из архива, в этом Host нет");
    return { owner: m.name, ...m.archive! };
  }

  /** Снимок по просьбе. move — сессию отпускают на другую машину: перед ним она останавливается, и ход прерывает сама остановка — прерванный раньше неё, он
   *  кончился бы, и очередь начала бы следующий. */
  async save(s: Session, { move, serial }: Omit<InputOf<typeof pointsSave>, "to">, by: string): Promise<{ point: string; same?: boolean }> {
    if (serial && s.rec.serial !== serial) throw new Refusal("not_found", `${s.callsign}: под этим именем уже другая сессия`);
    if (move) await s.stop({ why: "move", by });
    const { owner, put } = this.archive;
    return this.k.shot(owner, s.rec, put);
  }

  /** Открыть сессию, чьё прошлое вёл харнес was. Своей памятью харнеса — когда до нужного места она полна (memory); иначе прошлое даст запуск — видом из
   *  разговора флота, который называет отметка «открыт». */
  open(doc: Spec, past: { memory?: OpenOpts["memory"]; way: "own" | "memory"; was: string; place: Pick<NonNullable<OpenOpts["opened"]>, "from" | "upto" | "at" | "text"> } & Pick<OpenOpts, "note" | "files">, o: Ask, ctx: Ctx): Promise<Session> {
    const { way, was, place, ...rest } = past;
    return this.k.open(doc, { by: ctx.from, ...o, ...rest, opened: { way: rest.memory ? way : "history", ...(this.k.engine(doc).harness === was ? {} : { was }), ...place } });
  }
  /** Документ сессии с прошлым: названное просившим сильнее. Копия места в дереве и прочего, что дано исходной, не берёт. */
  docOf(whole: Partial<Spec>, given: Partial<Spec>, name: string, same = false): Spec {
    return { ...(same ? whole : shared(whole)), ...given, name: given.name ?? name } as Spec;
  }

  /** Прошлое разговора из архива: копия, подъём убранной или перенос. saved — сессию перенесли, и её первая точка пишется, без отказа: открытие ждёт её последней.
   *  Перенос — та же сессия: прежняя машина снимает свежую точку и останавливает её, здесь она садится на свои строки; поднялась — там её
   *  убирают, не поднялась — запускают снова. Прежняя машина не на связи — отказ: её сессии ждут её или нового компьютера под её именем. */
  async from({ upto, move, talk, session }: OpenSource, spec: Partial<Spec>, o: Ask, ctx: Ctx): Promise<{ callsign: string; saved?: Promise<unknown> }> {
    if (upto !== undefined) throw new Refusal("bad_input", "upto — у копии сессии этой машины: из архива разговор берётся целиком");
    const named = talk ? { talk } : { session: session! }, { get } = this.archive;
    // сессию убрали: её последняя точка ещё пишется либо архив её не принял. Открывать надо её, а не предыдущую: та легла бы поверх последних слов
    await this.k.removed.settled(named);
    // перенос решает хозяин сессии: архив сверяет человека, начавшего его
    const got = await get({ ...named, ...(move ? { move: true } : {}), by: ctx.from }), { who } = got, whose = this.k.engine(who.spec ?? {}).harness;
    // перенос ведёт тот же харнес: его память едет файлами. Другой харнес — отказ до того, как прежнюю машину попросят отпустить сессию
    if (move && spec.key !== undefined && this.k.engine(spec).harness !== whose) throw new Refusal("bad_input", `перенос ведёт тот же харнес — ${whose}: на другой сессию переводит session.update после переноса`);
    const here = machineOf(who.callsign) === this.k.machine;
    // машины сессии во флоте больше нет — отпускать её некому: поднимается копия последней точки. Машина во флоте, но молчит — её ждут
    if (move && !got.gone && !here) {
      const moved = await this.move(who, named, spec, ctx);
      // сессию там убрали: поднимается копия её последней точки
      if (moved) return moved;
    }
    return this.bring(got, spec, { raised: !!move, same: !!move && here }, o, ctx);
  }

  /** Копия или убранная сессия. raised — прежней больше нет: эта — она, а не вторая рядом; same — убрана с этой машины: документ и запись архива
   *  продолжаются, у копии начинаются. */
  private async bring(got: Saved, given: Partial<Spec>, { raised, same }: { raised: boolean; same: boolean }, o: Ask, ctx: Ctx): Promise<{ callsign: string }> {
    const { who: { sid, callsign, talk, seq, project }, point } = got, whole: Partial<Spec> = got.who.spec ?? {};
    // разговор харнеса ведёт или вела сессия этой машины: память точки легла бы поверх её памяти
    const there = [...this.k.sessions.values()].find((s) => s.rec.sessionId === sid || s.rec.old?.some((x) => x.id === sid));
    if (there && same) throw new Refusal("bad_input", `${there.callsign} уже на этой машине: move поднимает убранную, а рядом со стоящей встаёт копия — source без move`);
    // памяти не берёт и та, у которой прошлого в ней нет: её вёл другой харнес, модель ещё не взяла вид или к часу точки не отвечала. Прошлое
    // до места точки даст запуск — из разговора, который называет отметка «открыт»
    const was = this.k.engine(whole).harness, key = given.key ?? whole.key, rows = (await got.rows()) as Rows | undefined, bare = !!there || this.k.engine({ key }).harness !== was || (!!rows && unseen(rows.session)) || !got.remembers;
    if (bare && !talk) throw new Refusal("no_history", `${callsign}: памяти точки не взять, а места в разговоре флота у неё нет`);
    const dir = this.k.folder(given.cwd ?? got.who.cwd ?? "", true), cwd = tildePath(dir, homedir()), name = sessionName(callsign) ?? basename(dir);
    const memory = bare ? undefined : { id: await this.lay(got, dir, key), copy: !same, upto: rows?.session.upto }, files = same ? await this.own(got) : undefined;
    // документ — тот, с каким сессия сохранялась: теги, модель, режим, аккаунт, у той же сессии — и место. Провайдер и модель, названные при подъёме,
    // сильнее: у точки прежней системы их нет, а модель точки провайдер мог уже снять
    const doc = { ...this.docOf({ ...whole, ...(project ? { project } : {}) }, given, name, same), cwd };
    const s = await this.homed(got, given, ctx, ({ project: at, ...rest }) => this.open(at ? { ...rest, project: at } : rest, {
      memory, way: "memory", was, place: { ...(talk ? { from: talk, ...(seq !== undefined ? { upto: seq } : {}) } : {}), ...(raised ? { text: RAISED } : {}) }, ...(files ? { files, note: { owner: this.archive.owner, value: got.note } } : {}),
    }, o, ctx), doc);
    ctx.log.info("raise", { callsign: s.callsign, sid, point, why: same ? "убранная сессия этой машины" : "копия" });
    return { callsign: s.callsign };
  }

  /** Прежняя машина снимает свежую точку и отпускает сессию, здесь она садится и поднимается. Не вышло на любом шаге — отсюда её убирают, а
   *  прежняя машина запускает свою снова: номер у них один. Позывной называет того, кто под ним сейчас, разговор — только свою сессию; её там нет — пусто. */
  private async move({ callsign: origin, serial }: Saved["who"], named: { talk: string } | { session: string }, spec: Partial<Spec>, ctx: Ctx): Promise<{ callsign: string; saved: Promise<unknown> } | undefined> {
    const { k } = this, note = (what: string) => (x: unknown) => ctx.log.warn(what, { callsign: origin, why: (x as Error).message }), there = machineOf(origin), as = { from: ctx.from, trace: ctx.trace };
    let s: Session | undefined, freed = false;
    try {
      const { point } = await k.call(pointsSave, { to: origin, move: true, ...("talk" in named ? { serial } : {}) }, as);
      freed = true;
      const got = await this.archive.get(named).catch((e: unknown) => { throw new Refusal("no_memory", `архив не отдал свежую точку ${origin}: ${(e as Refusal).why ?? (e as Error).message}`); });
      if (got.point !== point) throw new Refusal("no_memory", `в архиве не та точка ${origin}, что сняла прежняя машина: ${got.point} вместо ${point}`);
      // место в дереве — под той же верхней: оно по постоянному номеру, а не по позывному
      const land = await this.landing(got, ctx.from, `Сессия перенесена с ${there}`, spec, true);
      [s] = await this.homed(got, spec, ctx, (patch) => k.seat([{ ...land!, spec: patch }]), land!.spec!);
      await s!.start(ctx.from, true);
    } catch (e) {
      // что ответила на просьбу отпустить сама прежняя машина; отказы следующих шагов идут своими словами
      const word = freed ? undefined : (e as Refusal).word;
      if (word === "not_found") return undefined;
      if (word === "offline") throw new Refusal("offline", `машина ${there} не на связи — сессия осталась за ней. Компьютера больше нет — поставьте машину заново под тем же именем: её сессии поднимутся на нём сами`);
      if (s) await k.call(sessionRemove, { to: s.callsign }, as).catch(note("raise_return"));
      await k.call(sessionStart, { to: origin }, as).catch(note("raise_return"));
      if (word === "timeout") throw new Refusal("timeout", `машина ${there} не отпустила ${origin} вовремя — перенос отменён, сессия запускается там снова`);
      throw s ? new Refusal("open_failed", (e as Refusal).why ?? (e as Error).message) : e;
    }
    // отказ — в журнале, сессию там уберёт человек
    await k.call(sessionRemove, { to: origin }, { from: ctx.from }).catch(note("raise_release"));
    // до первой точки отсюда архив знает сессию на прежней машине: перенос, начатый следом, поднял бы оттуда вторую. Причину сбоя пишет сама точка
    return { callsign: s!.callsign, saved: this.save(s!, {}, ctx.from).catch(() => {}) };
  }

  /** Компьютер под именем машины новый: сессии, которые стоят под ним во флоте, встают здесь — до связи: первый же снимок картины без них стёр бы их
   *  строки. Каждая — из своего последнего снимка, все вместе; прервалось — следующий старт начинает заново. Снимка у сессии нет — она не поднимается: причина в
   *  журнале, переписка — в истории флота. Архива в Host нет — не поднимается ни одна. */
  async claim(): Promise<void> {
    const { k } = this, t0 = k.clock.now(), found: Landing[] = [];
    const { sessions } = await within(k.call(fleetList, { machine: k.machine, full: true }), READ_MS, `картина флота не ответила за ${READ_MS / 1000} с`, k.clock);
    if (!sessions.length || !k.sole("archive")) return;
    for (const { callsign, serial } of sessions as SessionRow[]) {
      const got = serial ? await this.archive.get({ serial }).catch((e: unknown) => { if ((e as Refusal).word !== "no_memory") throw e; }) : undefined;
      const named = (e: unknown) => { throw new Refusal((e as Refusal).word ?? "open_failed", `${callsign}: ${(e as Refusal).why ?? (e as Error).message}`); };
      const land = got && (await this.landing(got, `@${k.machine}`, RAISED).catch(named));
      if (land) found.push({ ...land, lay: () => land.lay().catch(named) });
      else k.log.error("claim", { callsign, word: "no_memory", why: `${callsign}: в архиве нет точки, из которой её поднять, — на новом компьютере её не будет` });
    }
    await k.seat(found);
    k.log.info("claim", { sessions: found.length, of: sessions.length, ms: k.clock.now() - t0 });
  }

  /** Сессия из снимка — та же сессия на этом компьютере: строки готовы к посадке, и отметка архива среди них, файлы положит посадка. Строк в снимке нет — нет и посадки:
   *  их нет у точек прежних сборок; при переносе снимок — только что снятый. */
  private async landing(got: Saved, by: string, text: string, spec: Partial<Spec> = {}, moved?: boolean): Promise<Landing | undefined> {
    const { who, point } = got, rows = (await got.rows()) as Rows | undefined;
    if (!rows) return undefined;
    const cwd = this.k.folder(spec.cwd ?? who.cwd ?? "", true);
    const lay = async () => {
      const files = await this.own(got), id = await this.lay(got, cwd, spec.key ?? who.spec?.key);
      // прежняя её запись здесь могла ждать архива: файлы модулей у них под одним номером, и снять их надо раньше, чем лягут новые
      await this.k.removed.settled({ back: who.serial });
      files(who.serial);
      return id;
    };
    return { rows: { ...rows, section: { ...rows.section, [this.archive.owner]: got.note } }, cwd, lay, at: who.seq, spec: { ...spec, cwd: tildePath(cwd, homedir()) }, moved, by, text, point };
  }

  /** Снимок — прошлое: проекта сессии во флоте может уже не быть. Просивший проекта не назвал — она встаёт без него, и это названо в журнале; прочие отказы идут
   *  как есть. */
  private async homed<D extends Partial<Spec>, T>({ who, point }: Saved, given: Partial<Spec>, ctx: Ctx, work: (doc: D) => Promise<T>, doc: D): Promise<T> {
    return work(doc).catch((e: unknown) => {
      if (!(e instanceof Refusal) || e.word !== "no_project" || given.project) throw e;
      ctx.log.warn("raise_project", { sid: who.sid, point, word: "no_project", why: `проекта сессии ${who.project} во флоте нет — она поднята без проекта` });
      return work({ ...doc, project: undefined });
    });
  }

  /** Файлы модулей из снимка; ответ кладёт их на диск под постоянным номером сессии: у поднятой он новый. */
  private async own({ who, files }: Saved): Promise<(serial: string) => void> {
    const all = [...(await files())];
    return (serial) => writeFiles(this.k.o.home, new Map(all.map(([path, data]) => [path.replace(who.serial, serial), data])));
  }

  /** Память харнеса из снимка — на диск; ответ — номер разговора, под которым она встала. Положенное назовёт запись сессии, но позже: до неё, а не вышел
   *  подъём — и после, это ушедший разговор, и сутки его ещё не трогают. */
  private async lay(got: Saved, dir: string, key: string | undefined): Promise<string> {
    const { sid: id } = got.who, files = await got.memory();
    return this.k.removed.lay(id, key, () => {
      const to = this.k.engine({ key }).memory.place(id, dir, files);
      writeFiles(to.root, to.files);
      return to.id;
    });
  }
}
