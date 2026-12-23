// Память убранных сессий на диске машины: какие разговоры харнесов ещё лежат, чьи они и когда уходят. Разговор, на котором сессия кончила, — когда
// архив подтвердил каждый файл; прошлые её разговоры — когда история флота приняла разговор целиком: поднимают сессию не на них; исходный разговор
// копии, который машина сама положила из архива, — с последней копией. Не подтвердили — файлы на месте, причина в журнале, пробует следующий проход.
import { READ_MS, Refusal, say, sessionHistory, within } from "@sb/protocol";
import type { MemoryFile, Shipped, Store } from "./contract.ts";
import type { Kernel } from "./kernel.ts";
import type { CoreRecord, Old, RemovedRow } from "./store.ts";

/** Сколько удаление памяти и подъём ждут, пока архив примет последнюю точку убранной сессии: память бывает в сотни мегабайт. */
const KEPT_MS = 10 * 60_000;

export class Removed {
  /** есть что пробовать: сессию убрали или Host только встал; cleaning — проход идёт; stay — почему память осталась, давний отказ первым:
   *  журнал говорит о причине один раз */
  private owing = true;
  private cleaning = false;
  private stay = new Map<string, string>();
  /** разговоры убранных, чью последнюю точку подъём уже дождался: файлы убранной не меняются, и второй раз их не сверяют */
  private safe = new Set<string>();
  /** сколько сессий открывается на памяти с диска: пока они есть, новое удаление не начинается; wiping — идущее: чей разговор и когда кончится */
  private laying = 0;
  private wiping: { id: string; done: Promise<unknown> } | undefined;
  /** Удалять ли файлы. Выключено на первую выкладку (решение code-chief, 23 дек. 2026): проход идёт со всеми сверками, последняя точка дописывается, запись
   *  уходит, а файлы лежат, как в сборке 134. Вернуть — true; накопленное уберёт разовая сверка диска с архивом. Включают его тесты. */
  erasing = false;
  private readonly k: Kernel;

  constructor(k: Kernel) {
    this.k = k;
  }

  /** Открытие на памяти с диска — от её файлов до записи сессии, которая их называет: удаление памяти убранных сессий в это время не
   *  начинается. Начатое открытие не держит — ждать его надо, только когда удаляют тот же разговор (free). */
  async laid<T>(work: () => Promise<T>): Promise<T> {
    this.laying++;
    try {
      return await work();
    } finally {
      this.laying--;
    }
  }

  /** Файлы разговора id свободны: удаление, которое их сейчас уносит, дождались. paths — что кладут на диск вместе с ним: копия Codex везёт и файлы
   *  разговора, на котором стоит. */
  async free(id: string, paths: Iterable<string> = []): Promise<void> {
    const w = this.wiping;
    if (!w || !(w.id === id || [...paths].some((p) => p.includes(w.id)))) return;
    await within(w.done, READ_MS, `память этого разговора ещё удаляется с диска — ${READ_MS / 1000} с ожидания вышли, откройте снова`, this.k.clock);
  }

  /** Сессию убрали: её строки и разговоры харнеса, которые она вела, — в запись убранной. Разговор на машине стоит в одной записи. */
  add(rec: CoreRecord): void {
    const { disk } = this.k, { serial } = rec, { key } = rec.spec;
    // от нынешнего к первому: Codex держит разговор, пока на нём стоит более поздний
    const own: Old[] = [...(rec.old ?? []), { id: rec.sessionId, key }].reverse();
    const rows = { session: rec, section: disk.sections(serial), input: disk.inputs(serial) };
    disk.tx(() => {
      disk.dropSession(serial);
      for (const t of own) this.taken(t.id);
      // сессию уже убирали и подняли: её прежние разговоры, которых она больше не вела, ещё ждут
      const talks = [...own, ...(disk.removed(serial).get()?.talks ?? [])];
      // исходный разговор копии: своей сессии у него может не быть — его положили на диск из точки архива
      if (rec.base && !talks.some((t) => t.id === rec.base) && !this.holding(rec.base)) talks.push({ id: rec.base, key, ...(rec.laid ? { laid: true } : {}) });
      disk.removed(serial).set({ ...rows, talks });
      for (const { session: s } of disk.removedAll()) if (s.callsign === rec.callsign && s.serial !== serial) disk.removed(s.serial).update((r) => r && { ...r, later: true });
    });
    this.owing = true;
  }

  /** Запись, в которой стоит этот разговор. */
  private holding(id: string): RemovedRow | undefined {
    return this.k.disk.removedAll().find((r) => r.talks.some((t) => t.id === id));
  }

  /** Разговор ушёл из записи, more — встали в её конец. Не осталось ни одного — нет и записи. */
  private without(serial: string, id: string, more: Old[] = []): void {
    this.k.disk.removed(serial).update((r) => {
      const talks = [...(r?.talks ?? []).filter((t) => t.id !== id), ...more];
      return r && talks.length ? { ...r, talks } : undefined;
    });
  }

  /** Убранную сессию подняли, и разговор снова ведёт живая: в списке на удаление его больше нет, и дописывать за убранную нечего. */
  taken(id: string): void {
    this.safe.delete(id);
    const r = this.holding(id);
    if (r) this.without(r.session.serial, id);
  }

  /** Раздел модуля в записи убранной сессии. */
  section<T>(serial: string, owner: string): Store<T> {
    const row = this.k.disk.removed(serial), get = () => row.get()?.section[owner] as T | undefined;
    const set = (value: T | undefined) => void row.update((r) => r && { ...r, section: { ...r.section, [owner]: value } });
    return { get, set, update: (fn) => (set(fn(get())), get()) };
  }

  /** Память разговоров убранных сессий — с диска. Проход один на удаление сессии и на старт Host: что осталось (архив не подтвердил, нужно
   *  живой копии, история не полна, удаление не вышло), пробует следующий. Отказанные идут за свежими, давние первыми, и до первого нового
   *  отказа: сколько бы их ни скопилось, проход перечитывает один. */
  async clean(shipped: Shipped): Promise<void> {
    if (!this.owing || this.cleaning) return;
    this.owing = false;
    this.cleaning = true;
    const turn = new Map([...this.stay.keys()].map((id, i) => [id, i + 1]));
    const list = this.k.disk.removedAll().flatMap((r) => r.talks.map((t) => ({ serial: r.session.serial, id: t.id }))).sort((a, b) => (turn.get(a.id) ?? 0) - (turn.get(b.id) ?? 0));
    let refused = false;
    for (const { serial, id } of list) {
      if (this.k.shutting) break;
      const was = this.stay.get(id);
      if (was !== undefined && refused) continue;
      const r = this.k.disk.removed(serial).get(), talk = r?.talks.find((t) => t.id === id), callsign = r?.session.callsign;
      // ушёл раньше своей очереди — вместе с разговором, который на нём стоял, — либо его снова ведёт живая сессия
      if (!r || !talk) continue;
      try {
        const under = await this.wipe(r, talk, shipped);
        if (!under) continue;
        // разговоры, на памяти которых стоял этот, — следом, чьи бы они ни были. Своей записи у них может не быть: прежде их держал он
        const freed = under.map((u) => ({ id: u, serial: this.holding(u)?.session.serial }));
        this.without(serial, id, freed.filter((f) => !f.serial).map((f) => ({ id: f.id, key: talk.key })));
        list.push(...freed.map((f) => ({ id: f.id, serial: f.serial ?? serial })));
        // с ним ушла и причина, по которой отказывали освободившимся
        for (const x of [id, ...under]) this.stay.delete(x);
        this.k.log.info("memory_drop", { callsign, why: `память разговора ${id} ${this.erasing ? "убрана с диска" : "в архиве, её файлы на диске оставлены"}` });
      } catch (e) {
        const why = say(e);
        if (was !== undefined) refused = true;
        if (was !== why) this.k.log.warn("memory_drop", { callsign, word: "memory_kept", why: `память разговора ${id} осталась на диске: ${why}` });
        this.stay.delete(id);
        this.stay.set(id, why);
      }
    }
    this.cleaning = false;
  }

  /** Убрать память одного разговора; ответ — разговоры, на памяти которых он стоял. undefined — её называет живая сессия (ведёт этот разговор
   *  или она его копия), либо на памяти с диска сейчас открывают, либо последняя запись разговора ещё не отправлена: уйдёт — будет новый проход. */
  private async wipe(r: RemovedRow, { id, key, laid }: Old, { sent, skipped = [] }: Shipped): Promise<string[] | undefined> {
    const busy = () => (this.laying ? (this.owing = true) : this.k.disk.records().some((s) => s.sessionId === id || s.base === id || s.old?.some((o) => o.id === id)));
    if (busy()) return undefined;
    // запись, сделанная уже после ухода, в строках сессии не названа — её знает файл разговора
    const { talk, sessionId, old } = r.session, end = talk ? this.k.talk.end(talk) : undefined, seq = Math.max(r.session.seq ?? 0, end?.seq ?? 0);
    if (end && (sent[end.file] ?? 0) <= end.pos + end.len) return void (this.owing = true);
    if (talk && seq) {
      const { records } = await within(this.k.call(sessionHistory, { talk, limit: 1 }), READ_MS, `история флота не ответила за ${READ_MS / 1000} с`, this.k.clock);
      const at = records.at(-1)?.seq ?? 0;
      if (at < seq) throw new Error(`в истории флота нет конца разговора: последняя запись ${at}, а у сессии была ${seq}`);
    }
    // прошлый разговор: сессия сменила харнес, очистилась или откатилась, и в последней точке его нет. Разговор хранит флот, а память харнеса —
    // ускорение: вернётся поднятая сессия к прежней модели — та начнёт с сути и истории. Положенное из архива он и отдал: сверять его с архивом
    // нечем — agy при запуске копии правит служебные файлы исходного (дев-флот, 23 дек. 2026)
    if (talk && seq && id !== sessionId && old?.some((o) => o.id === id)) {
      const file = skipped.length ? this.k.talk.files(talk).find((f) => skipped.includes(f)) : undefined;
      if (file) throw new Error(`история флота приняла не весь разговор: строка в файле ${file} не ушла`);
    } else if (!laid) await this.kept(r, { id, key });
    // пока архив отвечал, на этой памяти могли начать открывать
    if (busy()) return undefined;
    if (!this.erasing) return [];
    const drop = this.k.engine({ key }).memory.drop(id);
    this.wiping = { id, done: drop.catch(() => {}).finally(() => (this.wiping = undefined)) };
    return await drop;
  }

  /** Все файлы разговора — в точках архива; нет — отказ с причиной. */
  private async kept(r: RemovedRow, { id, key }: Old): Promise<void> {
    const m = this.k.sole("kept");
    let got: { root: string; files: MemoryFile[] };
    try {
      got = this.k.engine({ key }).memory.files(id, true);
    } catch (e) {
      throw new Refusal("memory_broken", say(e));
    }
    const { root, files } = got;
    if (!m) {
      if (files.length) throw new Error("подтвердить, что разговор лежит в архиве, некому");
      return;
    }
    await within(m.kept!({ id, serial: r.session.serial, root, files, rows: r }), KEPT_MS, `архив не принял последнюю точку за ${KEPT_MS / 60_000} мин`, this.k.clock);
  }

  /** Подъём убранной: её последняя точка — в архиве, прежде чем архив спросят о ней. Называет её разговор флота или позывной. Имена повторяются:
   *  по позывному — та, кто носил его последней; живая с этим именем — позже любой убранной. */
  async settled({ talk, session }: { talk?: string; session?: string }): Promise<void> {
    if (!talk && this.k.sessions.has(session!)) return;
    for (const r of this.k.disk.removedAll()) if (talk ? r.session.talk === talk : r.session.callsign === session && !r.later) await this.last(r);
  }

  /** На файлы разговора id сейчас лягут другие, из точки архива: чей он последний — той сначала дописывается её точка. Кого подняли, решает не
   *  имя: копию давней просят и по имени, которое теперь носит другая. */
  async spared(id: string): Promise<void> {
    const r = this.holding(id);
    if (r) await this.last(r, id);
  }

  /** Последняя точка убранной сессии — в архив; id — только если кончила она на этом разговоре. Архив не принял — отказ. */
  private async last(r: RemovedRow, id = r.session.sessionId): Promise<void> {
    const { callsign, sessionId } = r.session, talk = r.talks.find((t) => t.id === id);
    if (!talk || id !== sessionId || this.safe.has(id)) return;
    await this.kept(r, talk).catch((e: unknown) => {
      // память на диске не читается: беречь и дописывать нечего, сессия поднимается из того, что в архиве есть
      if (!(e instanceof Refusal) || e.word !== "memory_broken") throw e;
      this.k.log.warn("memory_drop", { callsign, word: "memory_broken", why: `память разговора ${id} на диске не читается: ${e.why} — подъём идёт из последней точки архива` });
    });
    this.safe.add(id);
  }
}
