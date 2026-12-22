// «Пожар»: машина без связи — её сессии поднимаются на другой машине из последних точек архива.
import { pointsList, sessionOpen, type ArchSession, type InputOf, type SessionRow } from "@sb/protocol";
import { Button, Checkbox, Group, Select, Stack, Text } from "@mantine/core";
import { useState } from "react";
import { api, sayError } from "../../api.ts";
import { Failed, useCall } from "../../common.tsx";
import { ago, nSessions } from "../../lib/time.ts";
import { machineOfCall, useFleet } from "../../store/fleet.ts";
import { sourceOf } from "./Raise.tsx";

export type FireRow = { s: ArchSession; state: "wait" | "run" | "done" | "failed"; word?: string };

/** Что поднимать: сессии, которые стояли на машине, когда она ушла (есть в последней картине), — новейшая запись архива каждой. Сессию в архиве
 *  узнают по постоянному номеру: записей у неё бывает несколько, а позывной мог раньше носить кто-то другой. */
export function fireList(archive: ArchSession[], stood: Pick<SessionRow, "serial">[]): ArchSession[] {
  const newest = [...archive].sort((a, b) => b.last - a.last);
  return stood.flatMap(({ serial }) => (serial && newest.find((a) => a.serial === serial)) || []).sort((a, b) => b.last - a.last);
}

/** Ввод session.open для сессии ушедшей машины: перенос на машину target с последней точки архива — прежняя машина не на связи и свежей не снимет. */
export const fireInput = (s: ArchSession, target: string): InputOf<typeof sessionOpen> => ({ to: "@" + target, spec: {}, source: { ...sourceOf(s), move: true } });

/** Поднять по одной: сбой одной сессии не останавливает остальные. */
export async function fireRun(list: ArchSession[], raise: (s: ArchSession) => Promise<string>, on: (rows: FireRow[]) => void): Promise<FireRow[]> {
  const rows: FireRow[] = list.map((s) => ({ s, state: "wait" }));
  for (const r of rows) {
    r.state = "run";
    on([...rows]);
    try {
      r.word = await raise(r.s);
      r.state = "done";
    } catch (e) {
      r.state = "failed";
      r.word = sayError(e);
    }
    on([...rows]);
  }
  return rows;
}

export function Fire({ machine, onClose }: { machine: string; onClose: () => void }) {
  const machines = useFleet((f) => f.machines);
  const sessions = useFleet((f) => f.sessions);
  const online = Object.values(machines).filter((m) => m.online).map((m) => m.name);
  const [target, setTarget] = useState<string | null>(online[0] ?? null);
  // записей у машины бывает больше, чем в ответе по умолчанию: спрашивается предел архива
  const arch = useCall(pointsList, { machine, limit: 200 });
  const stood = Object.values(sessions).filter((s) => machineOfCall(s.callsign) === machine);
  const list = fireList(arch.data?.sessions ?? [], stood);
  const [off, setOff] = useState<string[]>([]);
  const [rows, setRows] = useState<FireRow[] | null>(null);
  if (arch.error) return <Failed error={arch.error} retry={arch.refetch} />;
  const picked = list.filter((s) => !off.includes(s.sid));
  const lost = stood.filter((s) => !list.some((a) => a.serial === s.serial)).map((s) => s.callsign);
  if (rows) return (
    <Stack gap="sm">
      <div className="steps" role="status" aria-label="Ход подъёма">
        {rows.map((r) => (
          <div key={r.s.sid} className="step">
            <span className={`lamp ${r.state === "done" ? "idle" : r.state === "run" ? "busy" : r.state === "failed" ? "failed" : "off"}`} />
            <span style={{ minWidth: 0 }}><span className="mono">{r.s.callsign}</span>{r.state === "done" ? <> → <span className="mono">{r.word}</span></> : r.state === "failed" ? <Text size="sm" c="red">{r.word}</Text> : null}</span>
          </div>
        ))}
      </div>
      {rows.every((r) => r.state === "done" || r.state === "failed") && <Button w="fit-content" onClick={onClose}>Готово</Button>}
    </Stack>
  );
  return (
    <Stack gap="sm">
      <Text size="sm">Сессии <span className="mono">{machine}</span> продолжатся на другой машине с последней точки архива. Сделанное после точки осталось на {machine}; когда она вернётся, её сессии надо будет убрать руками.</Text>
      <Select label="Поднять на машине" data={online.map((m) => ({ value: m, label: m }))} value={target} onChange={setTarget} allowDeselect={false} error={!online.length ? "Машин на связи нет" : undefined} />
      {list.map((s) => (
        <Checkbox key={s.sid} checked={!off.includes(s.sid)} onChange={(e) => setOff(e.currentTarget.checked ? off.filter((x) => x !== s.sid) : [...off, s.sid])}
          label={<span><span className="mono">{s.callsign}</span> <span className="muted">· точка {ago(s.last)}</span></span>} />
      ))}
      {!list.length && arch.data && <Text size="sm" className="muted">В архиве нет точек сессий этой машины</Text>}
      {lost.length > 0 && <Text size="sm" c="orange">Без точек в архиве, поднять нечего: <span className="mono">{lost.join(", ")}</span></Text>}
      <Group>
        <Button color="red" disabled={!target || !picked.length} onClick={() => target && void fireRun(picked, async (s) => (await api.call(sessionOpen, fireInput(s, target))).callsign ?? "", setRows)}>Поднять {nSessions(picked.length)}</Button>
        <Button variant="default" onClick={onClose}>Отмена</Button>
      </Group>
    </Stack>
  );
}
