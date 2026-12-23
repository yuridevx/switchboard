// Память убранных сессий на диске машины: какие разговоры харнесов ещё лежат, чьи они и когда уходят. Уходят, только когда архив подтвердил
// каждый файл; не подтвердил — файлы на месте, причина в журнале, пробует следующий проход.
import { READ_MS, Refusal, say, sessionHistory, within } from "@sb/protocol";
import type { MemoryFile, Store } from "./contract.ts";
import type { Kernel } from "./kernel.ts";
import { GONE, LEFT, type CoreRecord, type Gone, type LeftRows } from "./store.ts";

/** Сколько удаление памяти и подъём ждут, пока архив примет последнюю точку убранной сессии: память бывает в сотни мегабайт. */
const KEPT_MS = 10 * 60_000;

export class Removed {
  /** разговоры убранных сессий, чья память ещё на диске; owing — есть что пробовать: сессию убрали или Host только встал; cleaning — проход идёт;
   *  stay — почему память осталась: журнал говорит о причине один раз */
  private readonly gone: Store<Gone[]>;
  private owing = true;
  private cleaning = false;
  private stay = new Map<string, string>();
  /** сколько сессий открывается на памяти с диска; идущее удаление памяти. Разом они не идут: копия Codex стоит на файлах исходного разговора */
  private laying = 0;
  private wiping: Promise<unknown> | undefined;

  private readonly k: Kernel;

  constructor(k: Kernel) {
    this.k = k;
    this.gone = this.k.disk.section<Gone[]>(GONE);
  }

  /** Открытие на памяти с диска — от её файлов до записи сессии, которая их называет: удаление памяти убранных сессий в это время не
   *  начинается, начатое — дожидается. */
  async laid<T>(work: () => Promise<T>): Promise<T> {
    this.laying++;
    try {
      if (this.wiping) await within(this.wiping, READ_MS, `память убранной сессии ещё удаляется с диска — ${READ_MS / 1000} с ожидания вышли, откройте снова`, this.k.clock);
      return await work();
    } finally {
      this.laying--;
    }
  }

  /** Строки сессии уходят из базы, а разговоры харнеса, которые она вела, встают в список на удаление с диска вместе со строками. */
  add(rec: CoreRecord): void {
    const { serial, callsign, talk, seq } = rec, gone = (x: { id: string; key?: string }): Gone => ({ ...x, callsign, serial, talk, seq });
    // от нынешнего к первому: Codex держит разговор, пока на нём стоит более поздний
    const own = [...(rec.old ?? []), { id: rec.sessionId, key: rec.spec.key }].reverse().map(gone);
    // исходный разговор копии: своей сессии у него может не быть — его положили на диск из точки архива
    const base = rec.base ? [gone({ id: rec.base, key: rec.spec.key })] : [];
    const rows: LeftRows = { session: rec, section: this.k.disk.sections(serial), input: this.k.disk.inputs(serial) };
    this.k.disk.tx(() => {
      this.k.disk.dropSession(serial);
      this.left(serial).set(rows);
      this.gone.update((was = []) => {
        const rest = was.filter((g) => !own.some((o) => o.id === g.id));
        return [...rest, ...own, ...base.filter((b) => !rest.some((g) => g.id === b.id))];
      });
    });
    this.owing = true;
  }

  private left(serial: string): Store<LeftRows> {
    return this.k.disk.section<LeftRows>(`${LEFT}/${serial}`);
  }

  /** Убранную сессию подняли, и разговор снова ведёт живая: в списке на удаление его больше нет, и дописывать за убранную нечего. */
  taken(id: string): void {
    for (const g of (this.gone.get() ?? []).filter((x) => x.id === id)) {
      const rest = this.gone.update((was = []) => was.filter((x) => x.id !== id));
      if (g.serial && !rest?.some((x) => x.serial === g.serial)) this.left(g.serial).set(undefined);
    }
  }

  /** Память разговоров убранных сессий — с диска. Проход один на удаление сессии и на старт Host: что осталось (архив не подтвердил, нужно
   *  живой копии, история не полна, удаление не вышло), пробует следующий. */
  async clean(): Promise<void> {
    if (!this.owing || this.cleaning) return;
    this.owing = false;
    this.cleaning = true;
    const list = [...(this.gone.get() ?? [])];
    for (const g of list) {
      if (this.k.shutting) break;
      // ушёл раньше своей очереди — вместе с разговором, который на нём стоял
      if (!this.gone.get()?.some((x) => x.id === g.id)) continue;
      try {
        const under = await this.wipe(g);
        if (!under) continue;
        // разговоры, на памяти которых стоял этот, — следом: своей сессии у них может не быть, а прежде их держал он
        const freed = under.map((id): Gone => this.gone.get()?.find((x) => x.id === id) ?? { id, key: g.key, callsign: g.callsign, serial: g.serial });
        const now = this.gone.update((was = []) => [...was.filter((x) => x.id !== g.id && !under.includes(x.id)), ...freed]);
        if (g.serial && !now?.some((x) => x.serial === g.serial)) this.left(g.serial).set(undefined);
        list.push(...freed);
        this.stay.delete(g.id);
        this.k.log.info("memory_drop", { callsign: g.callsign, why: `память разговора ${g.id} убрана с диска` });
      } catch (e) {
        const why = say(e);
        if (this.stay.get(g.id) !== why) this.k.log.warn("memory_drop", { callsign: g.callsign, word: "memory_kept", why: `память разговора ${g.id} осталась на диске: ${why}` });
        this.stay.set(g.id, why);
      }
    }
    this.cleaning = false;
  }

  /** Убрать память одного разговора; ответ — разговоры, на памяти которых он стоял. undefined — её называет живая сессия (ведёт этот разговор
   *  или она его копия) либо на памяти с диска сейчас открывают. */
  private async wipe(g: Gone): Promise<string[] | undefined> {
    const busy = () => (this.laying ? (this.owing = true) : this.k.disk.records().some((r) => r.sessionId === g.id || r.base === g.id || r.old?.some((o) => o.id === g.id)));
    if (busy()) return undefined;
    if (g.talk && g.seq) {
      const { records } = await within(this.k.call(sessionHistory, { talk: g.talk, limit: 1 }), READ_MS, `история флота не ответила за ${READ_MS / 1000} с`, this.k.clock);
      const at = records.at(-1)?.seq ?? 0;
      if (at < g.seq) throw new Error(`в истории флота нет конца разговора: последняя запись ${at}, а у сессии была ${g.seq}`);
    }
    await this.kept(g);
    // пока архив отвечал, на этой памяти могли начать открывать
    if (busy()) return undefined;
    const drop = this.k.engine({ key: g.key }).memory.drop(g.id);
    this.wiping = drop.catch(() => {}).finally(() => (this.wiping = undefined));
    return await drop;
  }

  /** Все файлы разговора — в точках архива; нет — отказ с причиной. */
  private async kept(g: Gone): Promise<void> {
    const m = this.k.keptOwner, left = g.serial ? this.left(g.serial) : undefined;
    let got: { root: string; files: MemoryFile[] };
    try {
      got = this.k.engine({ key: g.key }).memory.files(g.id, true);
    } catch (e) {
      throw new Refusal("memory_broken", say(e));
    }
    const { root, files } = got;
    if (!m) {
      if (files.length) throw new Error("подтвердить, что разговор лежит в архиве, некому");
      return;
    }
    await within(m.kept!({
      id: g.id, callsign: g.callsign, serial: g.serial, root, files, rows: left?.get(),
      update: (owner, value) => void left?.update((r) => (r ? { ...r, section: { ...r.section, [owner]: value } } : r)),
    }), KEPT_MS, `архив не принял последнюю точку за ${KEPT_MS / 60_000} мин`, this.k.clock);
  }

  async settled({ talk, session }: { talk?: string; session?: string }): Promise<void> {
    for (const g of this.gone.get() ?? []) {
      const rec = g.serial ? this.left(g.serial).get()?.session : undefined;
      if (rec?.sessionId !== g.id || !(talk ? rec.talk === talk : rec.callsign === session)) continue;
      await this.kept(g).catch((e: unknown) => {
        // память на диске не читается: беречь и дописывать нечего, сессия поднимается из того, что в архиве есть
        if (!(e instanceof Refusal) || e.word !== "memory_broken") throw e;
        this.k.log.warn("memory_drop", { callsign: g.callsign, word: "memory_broken", why: `память разговора ${g.id} на диске не читается: ${e.why} — подъём идёт из последней точки архива` });
      });
    }
  }
}
