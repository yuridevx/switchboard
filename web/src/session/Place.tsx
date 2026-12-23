// Место сессии в дереве: под кем она стоит. То же поле документа, что меняют рука в списке и сессии своим инструментом.
import { sessionUpdate, type SessionRow } from "@sb/protocol";
import { Button, Group, Select, Stack } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useState } from "react";
import { act } from "../api.ts";
import { aboveOf } from "../lib/work.ts";
import { Page } from "../shell/Page.tsx";
import { useFleet } from "../store/fleet.ts";

type Spot = { under?: string | null; at?: number };
/** Поставить сессию на место и дать отменить: прежнее место помнит кнопка. words — что случилось. */
export async function putAt(s: SessionRow, spot: Spot, words: string): Promise<void> {
  const was = { under: s.spec.under ?? null, at: s.spec.at ?? s.since };
  if (!(await act(sessionUpdate, { to: s.callsign, patch: spot }))) return;
  const id = "place:" + s.callsign;
  notifications.show({ id, autoClose: 6000, message: (
    <Group justify="space-between" wrap="nowrap" gap="sm"><span className="clamp2" style={{ minWidth: 0 }}>{words}</span><Button size="compact-xs" variant="default" style={{ flex: "none" }} onClick={() => { notifications.hide(id); void act(sessionUpdate, { to: s.callsign, patch: was }); }}>Отменить</Button></Group>
  ) });
}
export const nameOfRow = (s?: SessionRow): string => (s ? s.title ?? s.spec.name : "корень проекта");

/** «Под кем»: выбор верхней из сессий того же проекта; своих подчинённых в нём нет. */
export function Place({ s, onClose }: { s?: SessionRow; onClose: () => void }) {
  const sessions = useFleet((f) => f.sessions);
  const now = s && Object.values(sessions).find((x) => x.serial && x.serial === s.spec.under)?.callsign;
  const [pick, setPick] = useState<string | null | undefined>(undefined);
  const to = pick === undefined ? now ?? null : pick;
  const fit = s ? Object.values(sessions).filter((x) => x !== s && x.spec.project === s.spec.project && !aboveOf(sessions, x).includes(s)) : [];
  const path = (x: SessionRow) => [...aboveOf(sessions, x), x].map(nameOfRow).join(" › ");
  const save = () => { const top = to ? sessions[to] : undefined; onClose(); setPick(undefined); void putAt(s!, { under: top?.serial ?? null, at: Date.now() }, `${nameOfRow(s)} — под: ${nameOfRow(top)}`); };
  return (
    <Page name="place" opened={!!s} onClose={() => (setPick(undefined), onClose())} title={s ? `Место: ${nameOfRow(s)}` : ""}>
      {s && <Stack gap="sm">
        <Select label="Стоит под" placeholder="в корне проекта" searchable clearable data={fit.map((x) => ({ value: x.callsign, label: path(x) })).sort((a, b) => a.label.localeCompare(b.label, "ru"))} value={to} onChange={setPick} />
        <Button disabled={to === (now ?? null)} onClick={save}>Поставить</Button>
      </Stack>}
    </Page>
  );
}
