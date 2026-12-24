// Оборванное не по просьбе — смертью процесса, перезагрузкой, переездом: что записать и продолжит ли сессия сама. Правило одно на все три случая.
import type { Halt, TalkRecord } from "@sb/protocol";
import type { CoreRecord, Task, Turn, Waiting } from "./store.ts";

/** Что оборвалось: почему; шёл ли ход; сколько работ вёл процесс; что было отдано ему и не взято в ход. human — оборванное было за человеком: его велели
 *  прервать или ход ждал ответа. moved — сессия встала на другом компьютере: её перенесли либо прежний погиб. told — весть об этом отдана новому
 *  процессу, а ход её ещё не взял: взял — записи нет. again — оборвано само продолжение, второй раз подряд: дальше решает человек. */
export type Broken = { why: string; turn?: true; works?: number; human?: "stopped" | "asked"; lost?: Array<{ from?: string; text: string }>; moved?: "asked" | "lost"; told?: true; again?: true };

/** Что было с сессией последним, если не чужое сообщение: held — ход прервали, и дальше решает человек; woke — ход взял весть об обрыве. */
export type Lone = "held" | "woke";

type Rec = Pick<CoreRecord, "turn" | "state" | "tasks" | "lone">;

/** Запись, которую могла оставить сборка 137 или раньше: ход она называла с первого ответа модели, а что было до него — отдельными полями. Занята,
 *  а работ и приказа нет — ход уже шёл. Сборка 136 о прерванном ходе писала только «да», и лишь по просьбе прервать; кто просил, не хранила. */
export function current({ early, service, ordered, tasks: held, ...was }: Omit<CoreRecord, "tasks"> & { tasks?: Array<Task | string>; early?: Halt; service?: true; ordered?: true }, machine: string): CoreRecord {
  const rec: CoreRecord = { ...was, ...(held ? { tasks: held.map((x) => (typeof x === "string" ? { t: "task", id: x } : x)) } : {}) };
  const going = rec.turn ?? (rec.state === "busy" && (ordered || !rec.tasks?.length) ? {} : undefined);
  if (!going) return rec;
  const stopped: Halt | undefined = (going.stopped as unknown) === true ? { why: "asked", by: `@${machine}` } : (going.stopped ?? early);
  return { ...rec, turn: { ...going, ...(stopped ? { stopped } : {}), ...(service ? { service } : {}), ...(ordered ? { order: ordered } : {}) } satisfies Turn };
}

/** Чем кончился процесс, убитый сигналом SIGKILL, когда Host его не снимал: снаружи — на деле почти всегда за память. Одни слова ленте и сессии. */
export const KILLED = "убит системой, чаще всего кончилась память";
/** Программа сессии идёт у держателя, о котором на диске нет записи: подключиться не к чему, второй рядом держатель не поднимает. */
export const HIDDEN = "процесс этой сессии жив, а записи о нём нет: второй рядом не поднят. Его номер — в последней строке hold этой сессии в журнале машины; снимите его и запустите сессию";

/** Прерванный так ход — за человеком: его прервали не затем, чтобы сессия взялась дальше сама, как срочным сообщением, и не машина. */
const BY_HAND = new Set<string>(["asked", "clear", "rewind", "save", "stop", "remove"] satisfies Array<Halt["why"]>);
/** Чем ход обрывает машина, а не просьба: такой ход не кончен. */
const BY_MACHINE = new Set<string>(["died", "system", "update"] satisfies Array<Halt["why"]>);
const cutBy = (r: TalkRecord, set: Set<string>) => r.kind === "end" && r.stop === "interrupted" && set.has(r.halt?.why ?? "asked");
const torn = (r: TalkRecord) => cutBy(r, BY_MACHINE);

/** Одно правило на живую сессию и на записи погибшего компьютера: счёт обрывов меняют весть об обрыве, прерванный рукой ход и
 *  чужое сообщение — оно начинает его заново; остальное не трогает. Слова без отправителя — приказ самой машины: сжать, продолжить. */
export function loneAfter(was: Lone | undefined, r: TalkRecord): Lone | undefined {
  if (r.under) return was;
  if (r.kind === "in") return r.tag?.cut ? "woke" : r.from ? undefined : was;
  return cutBy(r, BY_HAND) ? "held" : was;
}

/** Сообщение ждёт в очереди: ход его ещё не взял, но сессии уже написали — счёт заново. */
export const wrote = ({ rec }: Waiting): boolean => rec?.kind === "in" && !!rec.from && !rec.tag?.cut;

/** Оборванное — по записи сессии, какой она была в этот миг; works — счёт работ, когда запись его уже не несёт. Идущий ход судится по тому, кто
 *  прерывал его самого; работы, которые в фоне одни, — по тому, что было с сессией последним. */
export function cutOf({ turn, state, tasks, lone }: Rec, why: string, works = tasks?.length ?? 0): Broken {
  const own = !!turn && !turn.service && !turn.order;
  const human = own ? (BY_HAND.has(turn.stopped?.why ?? "") ? "stopped" : state === "waiting" ? "asked" : undefined) : works && lone === "held" ? "stopped" : undefined;
  return { why, ...(own ? { turn: true } : {}), ...(human ? { human } : {}), ...(works ? { works } : {}) };
}

/** Продолжит ли сессия сама: есть что — ход, итог работ, неотвеченное — и человек её не держит. */
export const goes = (b: Broken): boolean => !b.human && !!(b.turn || b.works || b.lost);

/** Обрыв второй подряд: b оборвано у сессии, которую подняла весть и которой с тех пор никто не писал. Ход по вести идёт и до того, как взял её:
 *  занятая сессия с отданной вестью — уже он. */
export const twice = ({ lone, broken }: Pick<CoreRecord, "lone" | "broken">, b: Broken): boolean => goes(b) && (lone === "woke" || (!!broken?.told && !!b.turn));

/** Оборванное по снимку сессии, когда её компьютера больше нет; talk — записи разговора: он мог уйти дальше снимка, at — место снимка в нём,
 *  input — что ждало хода. Ход кончен — продолжать нечего, и прежний обрыв тоже позади; прерван рукой — он за человеком. Сообщение, взятое после
 *  конченного хода и не отвеченное, само хода не начинает: начат ли он и что успел, снимок не знает. */
export function cutLater(snap: Rec & { broken?: Broken }, talk: TalkRecord[], at = 0, input: Waiting[] = []): Broken {
  const rec = { ...snap, lone: input.some(wrote) ? undefined : talk.reduce(loneAfter, snap.lone) };
  const steps = talk.filter((r) => r.seq > at && !r.under && (r.kind === "in" || r.kind === "out" || r.kind === "end"));
  const over = steps.findLastIndex((r) => r.kind === "end" && !torn(r)), rest = steps.slice(over + 1), last = steps[over];
  const now = cutOf(last ? { ...rec, turn: undefined, state: "idle" } : rec, "");
  const b: Broken = { ...(last ? now : (rec.broken ?? now)), ...(rest.some(torn) ? { turn: true } : {}), ...(last && cutBy(last, BY_HAND) && !rest.length ? { turn: true, human: "stopped" } : {}) };
  // разговор со снимка не двинулся — отданная весть всё ещё не взята; двинулся — о ней говорит rec.lone
  return (steps.length ? twice({ lone: rec.lone }, b) : twice(rec, now)) ? { ...b, again: true } : b;
}
