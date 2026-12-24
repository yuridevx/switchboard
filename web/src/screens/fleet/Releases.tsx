// «Флот → Выпуски»: два вида — «По машинам» (что где стоит и как встаёт, перезапуск Host) и «Сборки» (на каких машинах каждая). Сборку назначают
// выкладка и сессия.
import { buildsList, dueOf, keeperState, type MachineRow, partIn } from "@sb/protocol";
import { Badge, Button, Group, SegmentedControl, Stack, Table, Text, TextInput } from "@mantine/core";
import { IconSearch } from "@tabler/icons-react";
import { useQueries } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router";
import { Failed, readOf, useCall } from "../../common.tsx";
import { useLocal } from "../../lib/local.ts";
import { type Catalog, filesOf, type Keeper, rollState, type RollState } from "../../lib/roll.ts";
import { day, hhmm } from "../../lib/time.ts";
import { StackTable } from "../../lib/StackTable.tsx";
import { restartHost } from "./restart.ts";
import { hostDown, keeperOn, useFleet } from "../../store/fleet.ts";

/** Опрос Keeper машин, где он на связи. */
function useKeepers(machines: MachineRow[]) {
  const states = useQueries({ queries: machines.map((m) => ({ ...readOf(keeperState, { to: ".keeper@" + m.name }), enabled: keeperOn(m), refetchInterval: 15_000 })) });
  return Object.fromEntries(machines.map((m, i) => [m.name, states[i]?.data ?? (states[i]?.error ? null : undefined)])) as Record<string, Keeper | null | undefined>;
}

export function Releases() {
  const go = useNavigate();
  const machines = useFleet((f) => f.machines);
  const admin = useFleet((f) => !!f.you?.admin);
  const me = useFleet((f) => f.you?.person);
  const b = useCall(buildsList, { full: true }), catalog = b.data as Catalog | undefined;
  const [view, setView] = useLocal<"machines" | "builds">("releases.view", "machines");
  const [q, setQ] = useState("");
  const all = Object.values(machines).sort((x, y) => x.name.localeCompare(y.name));
  const keepers = useKeepers(all);
  if (b.error) return <Failed error={b.error} retry={b.refetch} />;
  const stable = catalog?.stable ?? null;
  const pins = catalog?.pins ?? {};
  const builds = catalog?.builds ?? [];
  /** Сборка, на которой машина стоит: назначенная, если она на неё встала, иначе — последняя, чьи части на ней; без связи — сборка её Host. */
  const standsOn = (m: MachineRow) => {
    const due = dueOf(catalog, m.name), k = keepers[m.name];
    if (!keeperOn(m) || !k) return m.build;
    return [...(due === null ? [] : [due]), ...builds.map((x) => x.build)].find((n) => filesOf(catalog, n) && rollState(m, n, k, filesOf(catalog, n)).done);
  };
  const shown = all.filter((m) => !q || m.name.includes(q.toLowerCase()));
  const mine = (m: MachineRow) => admin || m.owner === me;
  return (
    <Stack>
      <Group gap="md" align="center" wrap="wrap">
        <Text size="xl" fw={700}>Сборка {stable ?? "—"}</Text>
        <SegmentedControl size="xs" value={view} onChange={(v) => setView(v)} data={[{ value: "machines", label: "По машинам" }, { value: "builds", label: "Сборки" }]} aria-label="Вид выпусков" />
      </Group>
      {view === "machines" ? (
        <>
          <TextInput size="xs" w={200} leftSection={<IconSearch size={14} />} placeholder="Машина" aria-label="Поиск машины" value={q} onChange={(e) => setQ(e.currentTarget.value)} />
          <StackTable verticalSpacing={8} head={["Машина", "Host", "Keeper", "Состояние", ""]}>
            {shown.map((m) => {
              const k = keepers[m.name];
              const target = dueOf(catalog, m.name);
              const s = target === null ? { lamp: m.online ? "idle" : "off", word: m.online ? "сборка не назначена" : hostDown(m) ? "Host не на связи" : "без связи", done: true } as RollState : rollState(m, target, k, filesOf(catalog, target));
              return (
                <Table.Tr key={m.name}>
                  <Table.Td data-l="Машина"><Text span fw={600} component="button" type="button" className="linklike" onClick={() => go(`/machine/${m.name}`)}>{m.name}</Text></Table.Td>
                  <Table.Td data-l="Host">{m.kind === "scripts" ? "—" : partIn(k, "host")?.build ?? m.build ?? "—"}{pins[m.name] !== undefined && <Badge ml={6} size="xs" variant="light" color="orange">закреплена на {pins[m.name]}</Badge>}</Table.Td>
                  <Table.Td data-l="Keeper">{k?.build ?? "—"}</Table.Td>
                  <Table.Td data-l="Состояние"><Group gap={6} wrap="nowrap" align="start" justify="flex-end" style={{ justifyContent: "inherit" }}><span className={`lamp ${s.lamp}`} /><Text size="sm" c={s.lamp === "failed" ? "red" : undefined} style={{ minWidth: 0, overflowWrap: "anywhere" }}>{s.word}</Text></Group></Table.Td>
                  <Table.Td ta="right">
                    {(m.online || hostDown(m)) && m.kind !== "scripts" && mine(m) && <Button size="compact-xs" variant={hostDown(m) ? "filled" : "subtle"} onClick={() => restartHost(m)}>Перезапустить Host</Button>}
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </StackTable>
        </>
      ) : (
        <StackTable verticalSpacing={8} head={["Сборка", "Собрана", "Где стоит"]}>
          {builds.map((x) => {
            const on = all.filter((m) => standsOn(m) === x.build);
            return (
              <Table.Tr key={x.build}>
                <Table.Td data-l="Сборка"><Text fw={x.build === stable ? 700 : 400} span>{x.build}</Text> <Text size="xs" className="mono muted" span>{x.commit}</Text>{x.build === stable && <Badge ml={6} color="teal">на флоте</Badge>}</Table.Td>
                <Table.Td data-l="Собрана" className="muted">{day(x.at)}, {hhmm(x.at)}</Table.Td>
                <Table.Td data-l="Где стоит" className="mono" style={{ overflowWrap: "anywhere" }}>{on.map((m) => m.name).join(", ")}</Table.Td>
              </Table.Tr>
            );
          })}
        </StackTable>
      )}
    </Stack>
  );
}
