// Перезапуск Host машины её службой (Keeper) — один на «Выпуски» и экран машины. Упавший Host он поднимает.
import { keeperState, type MachineRow, partRestart } from "@sb/protocol";
import { confirmDanger } from "../../lib/Page.tsx";
import { act } from "../../api.ts";
import { reads } from "../../reads.ts";
import { hostDown } from "../../store/fleet.ts";

export const restartHost = (m: MachineRow) => confirmDanger({
  title: `Перезапустить Host на ${m.name}?`, confirm: "Перезапустить",
  body: `${hostDown(m) ? "Keeper запустит Host" : "Keeper остановит Host и запустит его снова"} на той же сборке. Сессии не останавливаются: их процессы ждут в держателях.`,
  onConfirm: async () => { if (await act(partRestart, { to: ".keeper@" + m.name, part: "host" }, `Host на ${m.name} перезапускается`)) await reads.invalidateQueries({ queryKey: [keeperState.name] }); },
});
