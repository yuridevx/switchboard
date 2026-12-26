// Убранные сессии. Строки убранной живут, пока архив не принял её последнюю точку: дописать её больше не из чего. Принял — её разговоры встают в список
// ушедших, и через сутки обход снимает их память с диска. Разговор, который снова ведёт живая сессия или на котором стоит её копия, он минует:
// открытию из архива ждать его незачем, а сессия, чьей памяти на диске не оказалось, встаёт на истории флота. Чужого — разговоров, которых флот
// не вёл, — в списке нет.
import { rmSync } from "node:fs";
import { join } from "node:path";
import { Refusal, say, within } from "@sb/protocol";
import type { Store } from "./contract.ts";
import type { Kernel } from "./kernel.ts";
import type { CoreRecord, RemovedRow } from "./store.ts";

/** Сколько ждут, пока архив примет последнюю точку убранной сессии: память бывает в сотни мегабайт. */
const KEPT_MS = 10 * 60_000;
/** Сколько подъём ждёт, пока с диска снимут прежнюю память того же разговора. */
const DROP_MS = 30_000;
/** Сколько ушедший разговор ещё лежит на диске; как часто идёт обход. */
export const IDLE_MS = 24 * 3_600_000, SWEEP_MS = 3_600_000;

export class Removed {
  /** есть что дописывать: сессию убрали или Host только встал; next — час следующего обхода */
  private owing = true;
  private next = 0;
  private cleaning = false;
  /** чью последнюю точку архив не принял и чью память не дала снять программа: журнал говорит об этом один раз */
  private refused = new Set<string>();
  /** последняя точка пишется: постоянный номер → чем кончится */
  private readonly paying = new Map<string, Promise<void>>();
  /** чью память снимают сейчас: по одной; done — снята или нет, номер из списка уже ушёл */
  private dropping?: { id: string; done: Promise<void> };
  private readonly k: Kernel;

  constructor(k: Kernel) {
    this.k = k;
  }

  /** Сессию убрали: её строки — в запись убранной. Прежние с тем же именем по нему больше не поднимают. */
  add(rec: CoreRecord): void {
    const { disk } = this.k, { serial } = rec, rows = { session: rec, section: disk.sections(serial), input: disk.inputs(serial) };
    disk.tx(() => {
      disk.dropSession(serial);
      disk.removed(serial).set(rows);
      for (const { session: s } of disk.removedAll()) if (s.callsign === rec.callsign && s.serial !== serial) disk.removed(s.serial).update((r) => r && { ...r, later: true });
    });
    this.owing = true;
  }

  /** Раздел модуля в записи убранной сессии. */
  section<T>(serial: string, owner: string): Store<T> {
    const row = this.k.disk.removed(serial), get = () => row.get()?.section[owner] as T | undefined;
    const set = (value: T | undefined) => void row.update((r) => r && { ...r, section: { ...r.section, [owner]: value } });
    return { get, set, update: (fn) => (set(fn(get())), get()) };
  }

  /** Последняя точка — в архив, строки убранной — из базы. Архив не принял — отказ, строки ждут. Строк уже нет — делать
   *  нечего: их закрыл другой, и под этим номером могла вернуться живая. */
  private last(serial: string): Promise<void> {
    const r = this.k.disk.removed(serial).get(), going = this.paying.get(serial);
    if (going || !r) return going ?? Promise.resolve();
    const { sessionId, talk, spec: { key }, old = [], base } = r.session;
    const work = (async () => {
      const m = this.k.sole("kept");
      if (!m) throw new Error("подтвердить, что разговор лежит в архиве, некому");
      let memory;
      try {
        memory = this.k.engine({ key }).memory.files(sessionId, true);
      } catch (e) {
        throw new Refusal("memory_broken", say(e));
      }
      await within(m.kept!({ serial, ...memory, rows: r }), KEPT_MS, `архив не принял последнюю точку за ${KEPT_MS / 60_000} мин`, this.k.clock);
      this.k.disk.tx(() => {
        this.drop(serial);
        this.k.disk.bury([{ id: sessionId, key }, ...old.map((o) => ({ id: o.id, key: o.key, talk })), ...(base ? [{ id: base, key }] : [])], this.k.clock.now());
      });
      this.refused.delete(serial);
    })().finally(() => this.paying.delete(serial));
    this.paying.set(serial, work);
    return work;
  }

  /** Дописывать нечего: строки уходят из базы, файлы модулей — с диска. */
  private drop(serial: string): void {
    this.k.disk.removed(serial).set(undefined);
    for (const f of this.k.files(serial)) rmSync(join(this.k.o.home, f));
  }

  /** Подъём: последняя точка того, кого поднимают, — в архиве раньше, чем его спросят и чем на диск лягут файлы точки. Называют разговором флота,
   *  позывным (имена повторяются: это тот, кто носил его последним; живая с этим именем — позже любой убранной), номером памяти
   *  или постоянным номером: под ним вернулась сама сессия, и её файлы модулей лягут на место прежних. */
  async settled({ talk, session, id, back }: { talk?: string; session?: string; id?: string; back?: string }): Promise<void> {
    if (session && this.k.sessions.has(session)) return;
    for (const r of this.k.disk.removedAll()) {
      const { serial, callsign, sessionId } = r.session;
      if (back ? serial !== back : id ? sessionId !== id : talk ? r.session.talk !== talk : callsign !== session || r.later) continue;
      await this.last(serial).catch((e: unknown) => {
        // память на диске не читается: беречь и дописывать нечего, сессия поднимается из того, что в архиве есть
        if (!(e instanceof Refusal) || e.word !== "memory_broken") throw e;
        this.k.log.warn("memory_drop", { callsign, word: "memory_broken", why: `память разговора ${sessionId} на диске не читается: ${e.why} — подъём идёт из последней точки архива` });
        this.drop(serial);
      });
    }
  }

  /** Место под память из точки: прежнюю уже не снимают, а положенную обход не тронет сутки. Не дождались — отказ: на полустёртое не кладут. */
  async lay(id: string, key?: string): Promise<void> {
    await this.settled({ id });
    if (this.dropping?.id === id) await within(this.dropping.done, DROP_MS, `память разговора ${id} ещё снимается с диска`, this.k.clock);
    this.k.disk.bury([{ id, key }], this.k.clock.now());
  }

  /** Долги и обход: зовут, когда журнал машины ушёл в историю целиком, — всё, что в стираемых разговорах сказано, она уже приняла. */
  async clean(): Promise<void> {
    const now = this.k.clock.now(), due = now >= this.next;
    if (this.cleaning || !(this.owing || due)) return;
    this.owing = false;
    this.cleaning = true;
    try {
      // отказанные — за свежими, давние первыми, и до первого нового отказа: сколько бы их ни скопилось, проход перечитывает одну
      const turn = new Map([...this.refused].map((id, i) => [id, i + 1])), at = (r: RemovedRow) => turn.get(r.session.serial) ?? 0;
      for (const r of this.k.disk.removedAll().sort((x, y) => at(x) - at(y))) {
        if (this.k.shutting) return;
        const { serial, callsign, sessionId } = r.session;
        try {
          await this.last(serial);
        } catch (e) {
          this.no(serial, () => `последняя точка разговора ${sessionId} в архив не ушла: ${say(e)}`, callsign);
          if (at(r)) break;
        }
      }
      if (due) await this.sweep(now);
    } finally {
      if (due) this.next = now + SWEEP_MS;
      this.cleaning = false;
    }
  }

  /** Не вышло: в журнал — один раз, в очереди отказанных — последним. */
  private no(id: string, why: () => string, callsign?: string): void {
    if (!this.refused.delete(id)) this.k.log.warn("memory_drop", { ...(callsign ? { callsign } : {}), word: "memory_kept", why: why() });
    this.refused.add(id);
  }

  private async sweep(now: number): Promise<void> {
    const { disk, log } = this.k;
    for (const { id, key, talk, at } of disk.dead(now - IDLE_MS)) {
      if (this.k.shutting) return;
      // пока снимали соседей, разговор могли поднять: у номера другой час. Отсюда до начала удаления ожиданий нет
      if (disk.deadAt(id) !== at) continue;
      if ([...disk.records(), ...disk.removedAll().map((r) => r.session)].some((s) => s.sessionId === id || s.base === id || s.old?.some((o) => o.id === id))) continue;
      // прежний разговор сессии хранит одна история: запись длиннее пачки она не приняла и не примет — память остаётся
      const lost = talk && this.k.talk.lost(talk);
      if (lost) {
        this.no(id, () => `память разговора ${id} осталась на диске: в истории флота нет записи ${lost} — она длиннее пачки`);
        continue;
      }
      try {
        const work = this.k.engine({ key }).memory.drop(id).then(() => disk.undead(id, at));
        this.dropping = { id, done: this.k.begin(work.catch(() => {})) };
        await work;
        this.refused.delete(id);
        log.info("memory_drop", { why: `память разговора ${id} убрана с диска` });
      } catch (e) {
        // на нём стоит чужой разговор или программы нет: номер ждёт следующего обхода
        this.no(id, () => `память разговора ${id} осталась на диске: ${say(e)}`);
      } finally {
        this.dropping = undefined;
      }
    }
  }
}
