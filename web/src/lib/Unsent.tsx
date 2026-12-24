// Чего может не быть в истории флота: службы новее Host на машине могут не брать у него журнал и разговоры — тогда они ждут на самой машине
// и придут, когда Host обновится. Взяла ли история, страница не знает. Живую ленту дополняет машина, а каталог и счёт расхода были бы
// неполны молча.
import { Text } from "@mantine/core";
import { buildParts, buildsList, type MachineRow } from "@sb/protocol";
import type { CSSProperties } from "react";
import { useCall } from "../common.tsx";
import { holdsSessions, useFleet } from "../store/fleet.ts";
import { type Catalog, filesOf } from "./roll.ts";

/** Машины на связи, чей Host старше, чем в сборке флота. Часть, чей код не менялся, сборка называет прежним номером: такая машина не отстала. */
export function outdated(machines: MachineRow[], c: Pick<Catalog, "stable" | "builds"> | undefined): string[] {
  const want = c?.stable == null ? undefined : buildParts(filesOf(c, c.stable) ?? []).host?.build;
  return want === undefined ? [] : machines.filter((m) => m.online && holdsSessions(m) && m.build !== undefined && m.build < want).map((m) => m.name).sort();
}

/** Слова об отставших машинах; machine — только о ней. Отставших нет — ничего. */
export function Unsent({ machine, style }: { machine?: string; style?: CSSProperties }) {
  const machines = useFleet((f) => f.machines), builds = useCall(buildsList, { full: true }, { quiet: true }).data as Catalog | undefined;
  const names = outdated(Object.values(machines), builds).filter((n) => !machine || n === machine);
  if (!names.length) return null;
  const one = names.length === 1;
  return (
    <Text size="sm" role="status" style={{ overflowWrap: "anywhere", ...style }}>
      {one ? "Компьютер" : "Компьютеры"} <span className="mono">{names.join(", ")}</span> ещё не {one ? "обновился: его" : "обновились: их"} новых записей здесь может не быть
    </Text>
  );
}
