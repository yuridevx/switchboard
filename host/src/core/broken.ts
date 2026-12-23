// Оборванное не по просьбе — смертью процесса, перезагрузкой, переездом: что записать и продолжит ли сессия сама. Правило одно на все три случая.
import type { Halt, SessionState, TalkRecord } from "@sb/protocol";

/** Что оборвалось: почему; шёл ли ход; сколько работ вёл процесс; что было отдано ему и не взято в ход. human — ход был за человеком: его велели
 *  прервать или он ждал ответа. moved — сессия встала на другом компьютере. told — новый процесс об этом знает и продолжает: умер снова, не кончив
 *  хода, — второй сбой подряд. again — он и случился: оборвано само продолжение, дальше решает человек. */
export type Broken = { why: string; turn?: true; works?: number; human?: "stopped" | "asked"; lost?: Array<{ from?: string; text: string }>; moved?: true; told?: true; again?: true };

type Rec = { turn?: { stopped?: Pick<Halt, "why"> }; early?: Pick<Halt, "why">; service?: true; ordered?: true; state?: SessionState; tasks?: string[] };
/** Ход из записи, которую могла сделать сборка 136: о прерванном ходе она писала только «да», и лишь по просьбе прервать; кто просил, не хранила. */
export const turnOf = <T extends { stopped?: Halt }>(turn: T | undefined, machine: string): T | undefined => ((turn?.stopped as unknown) === true ? { ...turn!, stopped: { why: "asked", by: `@${machine}` } } : turn);

/** Чем кончился процесс, убитый сигналом SIGKILL, когда Host его не снимал: снаружи — на деле почти всегда за память. Одни слова ленте и сессии. */
export const KILLED = "убит системой, чаще всего кончилась память";

/** Оборванное — по записи сессии, какой она была в этот миг; works — счёт работ, когда запись его уже не несёт. Ход назван в записи с первым ответом
 *  модели; занята, а работ и приказа нет — он идёт и до ответа: с живой работой и за приказом сессия занята и между ходами. Прервать велели — ход за
 *  человеком, зачем бы ни велели: откат, точка, очистка; только срочное сообщение прерывает его, чтобы сессия взялась дальше сама. */
export function cutOf({ turn, early, service, ordered, state, tasks }: Rec, why: string, works = tasks?.length ?? 0): Broken {
  const going = !!turn || (state === "busy" && !works && !ordered), halt = (turn?.stopped ?? early)?.why, human = halt && halt !== "message" ? "stopped" : state === "waiting" ? "asked" : undefined;
  return { why, ...(going && !service ? { turn: true, ...(human ? { human } : {}) } : {}), ...(works ? { works } : {}) };
}

/** Чем ход обрывает машина, а не просьба: такой ход не кончен. */
const BY_MACHINE = new Set<string>(["died", "system", "update"] satisfies Array<Halt["why"]>);
const torn = (r: TalkRecord) => r.kind === "end" && r.stop === "interrupted" && BY_MACHINE.has(r.halt?.why ?? "");
/** Оборванное по снимку сессии, когда её компьютера больше нет; later — записи разговора после снимка: он мог уйти дальше. Ход кончен — продолжать
 *  нечего, и прежний обрыв тоже позади; прерван, и не самой машиной, — он за человеком; оборван машиной, и после этого ход снова шёл, — это уже было
 *  продолжение. Сообщение, взятое после конченного хода и не отвеченное, само хода не начинает: начат ли он и что успел, снимок не знает. */
export function cutLater(rec: Rec & { broken?: Broken }, later: TalkRecord[]): Broken {
  const steps = later.filter((r) => !r.under && (r.kind === "in" || r.kind === "out" || r.kind === "end"));
  const over = steps.findLastIndex((r) => r.kind === "end" && !torn(r)), rest = steps.slice(over + 1), cut = rest.findIndex(torn), last = steps[over];
  const idle = cutOf({ ...rec, turn: undefined, early: undefined, state: "idle" }, "");
  if (last?.kind === "end" && cut < 0) return last.stop === "interrupted" && !rest.length ? { ...idle, turn: true, human: "stopped" } : idle;
  const b: Broken = { ...(last ? idle : (rec.broken ?? cutOf(rec, ""))), ...(cut < 0 ? {} : { turn: true }) };
  const again = cut < 0 ? b.told && (rest.length || cutOf(rec, "").turn) : b.told || rest.length > cut + 1;
  return again ? { ...b, again: true } : b;
}

/** Продолжит ли сессия сама: есть что — ход, итог работ, неотвеченное — и человек её не держит. */
export const goes = (b: Broken): boolean => !b.human && !!(b.turn || b.works || b.lost);
