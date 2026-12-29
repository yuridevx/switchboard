// Место памяти: какой разговор харнеса сессия продолжает и до какого места он дошёл. Эти поля записи пишет только этот класс.
// Он ничего не ждёт: историю и память харнеса спрашивает сессия и отдаёт ответ значением; в базу запись кладёт тоже она.
import { randomUUID } from "node:crypto";
import { harnessOf, transcript, visible, type Spec, type TalkRecord } from "@sb/protocol";
import type { Launch } from "../engine/engine.ts";
import { type CoreRecord, type Old, type Own, type Owner, unseen } from "../store.ts";

export type PlaceMemo = { [F in Exclude<Owner["place"], "unfit">]: CoreRecord[F] };
/** Записи разговора флота, которых в памяти харнеса нет: после места after и до upto включительно. */
type Gap = { after: number; upto?: number };

export class MemoryPlace {
  private readonly rec: Own<Owner["place"], "spec" | "cwd" | "talk" | "seq">;

  constructor(rec: CoreRecord) {
    this.rec = rec;
  }

  /** Вид, который ждёт первого сообщения: модель его ещё не взяла. */
  private get pending(): Gap | undefined {
    return unseen(this.rec) ? this.rec.view : undefined;
  }

  /** Одно правило на любой запуск. gap — каких записей памяти харнеса не хватает; место не отмечено — она полна. Записи сессия читает сама, потом — from. */
  plan(kind: Launch, remembers: boolean): { start: Launch; gap?: Gap } {
    const start = kind !== "resume" || remembers ? kind : this.rec.fork ? "fork" : "spawn", { pending } = this;
    const after = start === "spawn" ? 0 : start === "resume" ? pending?.after : undefined;
    return { start, ...(after === undefined ? {} : { gap: { after, ...(pending?.upto !== undefined ? { upto: pending.upto } : {}) } }) };
  }

  /** После plan, когда записи прочитаны. stale — память кончается откаченным: ей не продолжать. */
  from(kind: Launch, planned: Launch, { records, stale }: { records: TalkRecord[]; stale: boolean }, by: string): { start: Launch; past?: TalkRecord[] } {
    const { rec, pending } = this, start = stale ? "spawn" : planned;
    const past = records.some((r) => r.kind !== "mark") ? records : undefined;
    // память прежнего номера откачена или пропала — номер новый; у номера, под который память ещё только заводится, пропадать нечему
    if (start === "spawn" && kind === "resume" && pending?.after !== 0 && (past || stale)) {
      const said = records.findLast((r) => r.kind === "out" && !!r.harness), was = said?.kind === "out" ? said.harness : undefined;
      if (!pending) rec.open = { ...(was && was !== harnessOf(rec.spec.key) ? { was } : {}), by };
      this.another(randomUUID());
    }
    rec.view = past && { after: start === "spawn" ? 0 : pending!.after, ...(pending?.upto !== undefined ? { upto: pending.upto } : {}) };
    return { start, ...(past ? { past } : {}) };
  }

  shown(v: ReturnType<typeof transcript>): void {
    const { rec } = this;
    if (!v.text) rec.view = undefined;
    if (rec.open && !v.gist && v.of) rec.open = { ...rec.open, carried: { records: v.records, of: v.of } };
  }

  took(id: string): void {
    if (this.rec.view) this.rec.view = { after: this.rec.view.after, msg: id };
  }

  /** Сессия ведёт другой разговор харнеса. Прежний остаётся на диске до её удаления — с местом, до которого дошла его память: вид, который
   *  модель ещё не взяла, в ней не стоит. Источник копии и место обрезки к новому не относятся: запуск до первого хода начнёт его пустым,
   *  а не копией снова. */
  another(id: string): void {
    const { rec } = this, seq = this.pending?.after ?? rec.seq ?? 0;
    rec.old = [...(rec.old ?? []).filter((o) => o.id !== id), { id: rec.sessionId, key: rec.spec.key, seq, ...(rec.ran ? { ran: rec.ran } : {}), ...(rec.upto ? { upto: rec.upto } : {}) }];
    rec.sessionId = id;
    rec.fork = rec.upto = rec.replaced = rec.unfit = rec.ran = undefined;
  }

  cleared(): void {
    this.rec.view = undefined;
  }

  private former(spec: Spec): Old | undefined {
    const harness = harnessOf(spec.key), last = this.rec.old?.findLast((o) => o.key && harnessOf(o.key) === harness);
    return last?.seq ? last : undefined;
  }

  /** Раньше, чем сменился документ: прежняя память уходит в old с его ключом. Годна ли возвращённая оттуда, решает запуск. */
  handOver(spec: Spec, by: string): "spawn" | "resume" {
    const { rec } = this, was = harnessOf(rec.spec.key), own = this.former(spec);
    this.another(own?.id ?? randomUUID());
    rec.ran = own?.ran;
    rec.upto = own?.upto;
    rec.view = { after: own?.seq ?? 0 };
    rec.open = { was, by };
    return own ? "resume" : "spawn";
  }

  /** Достанутся ли харнесу документа spec записи, которых ни одна сводка не пересказала. Хвоста нет или его начало в исходном разговоре копии — да. */
  untold(spec: Spec, tailOf: (talk: string, after: number) => TalkRecord[] | null): boolean {
    const { talk, seq = 0 } = this.rec, after = this.former(spec)?.seq ?? 0;
    if (!talk || seq <= after) return false;
    const tail = tailOf(talk, after), first = tail?.[0];
    if (!tail) return true;
    const v = transcript(visible(tail));
    return v.untold > 0 || (!v.gist && after === 0 && first?.kind === "mark" && first.what === "open" && !!first.from);
  }

  /** Раньше, чем сменилась папка: у разговора, начатого прежней сборкой, она не записана. */
  leaves(): void {
    this.rec.ran ??= this.rec.cwd;
  }

  /** Процесс готов; ответ — ждавшая его отметка «открыт». attached — подключились к живому: папки он не называет. */
  stood(attached: boolean): Own<never, "open">["open"] {
    const { rec } = this, { open } = rec;
    rec.ran = attached ? (rec.ran ?? rec.cwd) : rec.cwd;
    rec.open = undefined;
    return open;
  }

  /** Память для копии: вся или до сообщения next. Вид, которого модель не взяла или взяла с ним, в ней не стоит — тогда своей памяти нет. */
  source(next?: string): { id: string; upto?: string } | undefined {
    const { view, sessionId: id, upto } = this.rec;
    return view && (view.msg === undefined || view.msg === next) ? undefined : { id, upto };
  }

  /** Чем кончить откат до сообщения на месте at: перед первым ничего нет — clear; lost — вид был, а что стояло до сообщения, уже не узнать. */
  ends(kept: string | undefined, at: number | undefined): "cut" | "clear" | "lost" {
    if (kept || (at ?? 1) > 1) return "cut";
    return at === undefined && this.rec.view ? "lost" : "clear";
  }

  /** Память обрежет харнес при запуске. Места kept нет — сообщение брал другой харнес или оно в памяти первое. С сообщением пришёл вид — даётся снова. */
  cutTo(kept: string | undefined, id: string, at: number): "spawn" | "resume" {
    const { rec } = this, { view } = rec, upto = at - 1;
    if (kept === undefined) {
      this.another(randomUUID());
      rec.view = { after: 0, upto };
      return "spawn";
    }
    rec.upto = kept;
    if (view?.msg === id) rec.view = { after: view.after, upto };
    else if (view && upto < view.after) rec.view = undefined;
    return "resume";
  }

  moved(): boolean {
    const { rec } = this;
    if (!rec.upto && !rec.replaced) return false;
    rec.upto = rec.replaced = undefined;
    return true;
  }

  /** Который ход подряд сорван тем, что разговор не помещается в окно (unfit); 0 — не сорван. */
  outgrown(stop: string, unfit: boolean): number {
    const { rec } = this;
    if (!unfit && stop === "done") rec.unfit = undefined;
    return unfit && stop === "error" ? (rec.unfit = (rec.unfit ?? 0) + 1) : 0;
  }

  memo(): PlaceMemo {
    const { sessionId, ran, old, view, open, fork, upto, replaced } = this.rec;
    return { sessionId, ran, old, view, open, fork, upto, replaced };
  }

  restore(memo: PlaceMemo): void {
    const { rec } = this;
    ({ sessionId: rec.sessionId, ran: rec.ran, old: rec.old, view: rec.view, open: rec.open, fork: rec.fork, upto: rec.upto, replaced: rec.replaced } = memo);
  }
}
