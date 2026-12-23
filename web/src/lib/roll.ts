// Машина в раскатке: назначена ли ей сборка, встала ли на неё и что мешает — словами. Правило «встала» — договора (behind), его же зовёт выкладка.
import { behind, buildParts, type BuildFile, type buildsList, type keeperState, type MachineRow, type OutputOf } from "@sb/protocol";
import { partWord } from "../common.tsx";
import { hostDown, keeperOn } from "../store/fleet.ts";

export type Keeper = OutputOf<typeof keeperState>;
type Catalog = OutputOf<typeof buildsList>;
export type RollState = { lamp: "idle" | "busy" | "failed" | "off"; word: string; done: boolean };

/** Сборка, назначенная машине: своя, если закреплена, иначе — флота. */
export const dueOf = (c: Pick<Catalog, "pins" | "stable"> | undefined, machine: string): number | null => c?.pins[machine] ?? c?.stable ?? null;
export const filesOf = (c: Pick<Catalog, "builds"> | undefined, build: number): BuildFile[] | undefined => c?.builds.find((x) => x.build === build)?.parts;

/** Часть ставится, останавливается или ещё не сказала «готов». */
const MOVING = ["installing", "started", "stopping"];

/** Состояние машины в раскатке сборки target: files — файлы её частей из каталога; keeper — ответ службы машины: null — не ответила, нет — ещё не спрошена. */
export function rollState(m: Pick<MachineRow, "online" | "keeper" | "build" | "kind">, target: number, keeper?: Keeper | null, files?: BuildFile[]): RollState {
  if (!keeperOn(m)) return { lamp: "off", word: "без связи — обновится, когда вернётся", done: false };
  // причину служба держит только у части, которая не встала, и у себя, когда не смогла подменить свой файл
  const bad = keeper?.parts?.find((p) => p.why);
  if (bad) return { lamp: "failed", word: `сбой: ${partWord(bad.name)} — ${bad.why} · стоит сборка ${bad.build}`, done: false };
  if (keeper === undefined) return { lamp: "busy", word: "…", done: false };
  if (hostDown(m)) return keeper?.parts?.some((p) => MOVING.includes(p.state)) ? { lamp: "busy", word: "Host поднимается", done: false } : { lamp: "off", word: "Host не на связи", done: false };
  // сборка без частей или старше каталога: сверять нечем
  if (!files) return { lamp: "idle", word: `назначена сборка ${target}`, done: true };
  if (!behind(keeper, m, buildParts(files))) return { lamp: "idle", word: `на сборке ${target}`, done: true };
  if (!keeper) return { lamp: "busy", word: "служба машины не отвечает", done: false };
  if (keeper.parts?.some((p) => MOVING.includes(p.state))) return { lamp: "busy", word: `обновляется: Keeper ставит ${target}`, done: false };
  return { lamp: "busy", word: `${m.kind === "scripts" ? `Keeper сборки ${keeper.build}` : `сборка ${keeper.host.build}`}, ждёт план ${target}`, done: false };
}
