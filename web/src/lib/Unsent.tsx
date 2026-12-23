// Чего нет в истории флота: службы новее Host на машине не берут у него журнал и разговоры — они ждут на самой машине и придут, когда Host
// обновится. Живую ленту дополняет машина, а у убранной сессии, в каталоге и в счёте расхода без этих слов была бы молчаливая пустота.
import { Text } from "@mantine/core";
import { buildParts, buildsList, type MachineRow, type OutputOf } from "@sb/protocol";
import type { CSSProperties } from "react";
import { useCall } from "../common.tsx";
import { holdsSessions, useFleet } from "../store/fleet.ts";
import { filesOf } from "./roll.ts";

/** Машины на связи, чей Host старше, чем в сборке флота. Часть, чей код не менялся, сборка называет прежним номером: такая машина не отстала. */
export function outdated(machines: MachineRow[], c: Pick<OutputOf<typeof buildsList>, "stable" | "builds"> | undefined): string[] {
  const want = c?.stable == null ? undefined : buildParts(filesOf(c, c.stable) ?? []).host?.build;
  return want === undefined ? [] : machines.filter((m) => m.online && holdsSessions(m) && m.build !== undefined && m.build < want).map((m) => m.name).sort();
}

/** Слова о записях, которые ещё на машине; machine — только о ней. Всё в истории — ничего. */
export function Unsent({ machine, style }: { machine?: string; style?: CSSProperties }) {
  const machines = useFleet((f) => f.machines), builds = useCall(buildsList, {}, { quiet: true }).data;
  const names = outdated(Object.values(machines), builds).filter((n) => !machine || n === machine);
  if (!names.length) return null;
  const one = names.length === 1;
  return (
    <Text size="sm" role="status" style={{ overflowWrap: "anywhere", ...style }}>
      {one ? "Компьютер" : "Компьютеры"} <span className="mono">{names.join(", ")}</span> ещё не {one ? "обновился" : "обновились"}: новые записи пока только на {one ? "нём" : "них"}
    </Text>
  );
}
