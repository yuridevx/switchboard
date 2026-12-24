// «Флот → Выпуски»: два вида — «По машинам» (что где стоит, выбор галочками и закрепление пачкой, перезапуск Host) и «Сборки»
// (назначить или откатить флот, закрепить машину); ход раскатки по машинам.
import { buildsDeploy, buildsList, dueOf, keeperState, type BuildFile, type MachineRow, partIn } from "@sb/protocol";
import { Badge, Button, Checkbox, Group, Menu, SegmentedControl, Stack, Table, Text, TextInput } from "@mantine/core";
import { IconSearch } from "@tabler/icons-react";
import { useQueries } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router";
import { confirmDanger } from "../../lib/Page.tsx";
import { act } from "../../api.ts";
import { Failed, readOf, useCall } from "../../common.tsx";
import { useLocal } from "../../lib/local.ts";
import { type Catalog, filesOf, type Keeper, rollState, type RollState } from "../../lib/roll.ts";
import { day, hhmm, nMachines } from "../../lib/time.ts";
import { StackTable } from "../../lib/StackTable.tsx";
import { restartHost } from "./restart.ts";
import { hostDown, keeperOn, useFleet } from "../../store/fleet.ts";

/** Что изменит закрепление пачкой: по каждой выбранной машине — было и станет. build null — снять закрепление, машина вернётся к сборке флота. */
export function bulkPlan(selected: string[], machines: Array<Pick<MachineRow, "name" | "build" | "online" | "keeper">>, pins: Record<string, number>, stable: number | null, build: number | null) {
  return machines
    .filter((m) => selected.includes(m.name))
    .map((m) => ({ machine: m.name, online: keeperOn(m), from: m.build ?? null, to: build ?? stable, pinned: build !== null }))
    // снимать нечего там, где закрепления нет; закреплять незачем там, где оно уже такое
    .filter((x) => (build === null ? x.machine in pins : pins[x.machine] !== build));
}

/** Опрос Keeper машин, где он на связи: пока кто-то обновляется — раз в три секунды, иначе раз в пятнадцать. */
function useKeepers(machines: MachineRow[], fast: boolean) {
  const states = useQueries({ queries: machines.map((m) => ({ ...readOf(keeperState, { to: ".keeper@" + m.name }), enabled: keeperOn(m), refetchInterval: fast ? 3000 : 15_000 })) });
  return Object.fromEntries(machines.map((m, i) => [m.name, states[i]?.data ?? (states[i]?.error ? null : undefined)])) as Record<string, Keeper | null | undefined>;
}

function Rollout({ build, files, machines, onHide }: { build: number; files?: BuildFile[]; machines: MachineRow[]; onHide: () => void }) {
  const keepers = useKeepers(machines, true);
  const rows = machines.map((m) => ({ m, s: rollState(m, build, keepers[m.name], files) }));
  const left = rows.filter((r) => !r.s.done && keeperOn(r.m)).length;
  const failed = rows.filter((r) => r.s.lamp === "failed").length;
  return (
    <div className="card" role="status" aria-label="Ход раскатки">
      <Group justify="space-between"><Text fw={600}>Раскатка сборки {build}{failed ? ` — сбой на ${nMachines(failed)}` : left ? "" : " закончена"}</Text><Button size="compact-xs" variant="subtle" onClick={onHide}>Скрыть</Button></Group>
      {rows.map(({ m, s }) => (
        <Group key={m.name} gap="sm" wrap="nowrap" align="start">
          <span className={`lamp ${s.lamp}`} />
          <Text size="sm" className="mono" w={90} style={{ flex: "none" }}>{m.name}</Text>
          <Text size="sm" c={s.lamp === "failed" ? "red" : undefined} style={{ minWidth: 0, overflowWrap: "anywhere" }}>{s.word}</Text>
        </Group>
      ))}
    </div>
  );
}

export function Releases() {
  const go = useNavigate();
  const machines = useFleet((f) => f.machines);
  const admin = useFleet((f) => !!f.you?.admin);
  const me = useFleet((f) => f.you?.person);
  const b = useCall(buildsList, { full: true }), catalog = b.data as Catalog | undefined;
  const [view, setView] = useLocal<"machines" | "builds">("releases.view", "machines");
  const [picked, setPicked] = useState<string[]>([]);
  const [q, setQ] = useState("");
  /** идущая раскатка: какая сборка назначена и кому */
  const [roll, setRoll] = useState<{ build: number; machines?: string[] } | null>(null);
  const all = Object.values(machines).sort((x, y) => x.name.localeCompare(y.name));
  const keepers = useKeepers(all, false);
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
  const send = async (build: number | null, names?: string[]) => {
    if (names) {
      for (const machine of names) if (!(await act(buildsDeploy, { build, machine }))) break;
    } else if (!(await act(buildsDeploy, { build }))) return;
    const target = build ?? stable;
    if (target !== null) setRoll({ build: target, ...(names ? { machines: names } : {}) });
    setPicked([]);
  };
  /** Назначение и откат сборки — только после подтверждения со списком машин, которых оно коснётся. */
  const deploy = (build: number | null, machine?: string) => {
    const touched = machine ? all.filter((m) => m.name === machine) : all.filter((m) => !(m.name in pins));
    const kept = machine ? [] : all.filter((m) => m.name in pins);
    const down = build !== null && stable !== null && build < stable;
    confirmDanger({
      title: machine ? (build === null ? `Вернуть ${machine} на сборку флота?` : `Закрепить ${machine} на сборке ${build}?`) : `${down ? "Откатить" : "Перевести"} флот на сборку ${build}?`,
      confirm: machine ? (build === null ? "Вернуть" : "Закрепить") : down ? "Откатить флот" : "Назначить флоту",
      body: (
        <>
          <span>Host обновится на {nMachines(touched.length)}; сессии не останавливаются.</span>
          <Stack gap={2}>{touched.map((m) => <span key={m.name}><span className="mono">{m.name}</span> · {m.build ?? "—"} → {build ?? stable ?? "—"}{keeperOn(m) ? "" : " · без связи, обновится, когда вернётся"}</span>)}</Stack>
          {kept.length > 0 && <span className="muted">Не меняются, закреплены: {kept.map((m) => `${m.name} на ${pins[m.name]}`).join(", ")}</span>}
        </>
      ),
      onConfirm: () => send(build, machine ? [machine] : undefined),
    });
  };
  /** Закрепление пачкой выбранных машин. */
  const bulk = (build: number | null) => {
    const plan = bulkPlan(picked, all, pins, stable, build);
    if (!plan.length) return void setPicked([]);
    confirmDanger({
      title: build === null ? `Вернуть ${nMachines(plan.length)} на сборку флота?` : `Закрепить ${nMachines(plan.length)} на сборке ${build}?`,
      confirm: build === null ? "Вернуть" : "Закрепить",
      body: (
        <>
          <span>Host обновится на этих машинах; сессии не останавливаются.</span>
          <Stack gap={2}>{plan.map((x) => <span key={x.machine}><span className="mono">{x.machine}</span> · {x.from ?? "—"} → {x.to ?? "—"}{x.online ? "" : " · без связи, обновится, когда вернётся"}</span>)}</Stack>
        </>
      ),
      onConfirm: () => send(build, plan.map((x) => x.machine)),
    });
  };
  const rolling = roll ? all.filter((m) => (roll.machines ? roll.machines.includes(m.name) : !(m.name in pins))) : [];
  const shown = all.filter((m) => !q || m.name.includes(q.toLowerCase()));
  const recent = builds.slice(0, 3);
  const mine = (m: MachineRow) => admin || m.owner === me;
  return (
    <Stack>
      <Group gap="md" align="center" wrap="wrap">
        <Text size="xl" fw={700}>Сборка {stable ?? "—"}</Text>
        <SegmentedControl size="xs" value={view} onChange={(v) => setView(v)} data={[{ value: "machines", label: "По машинам" }, { value: "builds", label: "Сборки" }]} aria-label="Вид выпусков" />
      </Group>
      {roll && <Rollout build={roll.build} files={filesOf(catalog, roll.build)} machines={rolling} onHide={() => setRoll(null)} />}
      {view === "machines" ? (
        <>
          <Group gap="xs" wrap="wrap">
            <TextInput size="xs" w={200} leftSection={<IconSearch size={14} />} placeholder="Машина" aria-label="Поиск машины" value={q} onChange={(e) => setQ(e.currentTarget.value)} />
            {admin && picked.length > 0 && (
              <>
                <Menu withinPortal>
                  <Menu.Target><Button size="xs">Закрепить выбранные…</Button></Menu.Target>
                  <Menu.Dropdown>{recent.map((x) => <Menu.Item key={x.build} onClick={() => bulk(x.build)}>на сборке {x.build}{x.build === stable ? " — как у флота" : ""}</Menu.Item>)}</Menu.Dropdown>
                </Menu>
                <Button size="xs" variant="default" onClick={() => bulk(null)}>К сборке флота</Button>
                <Button size="xs" variant="subtle" onClick={() => setPicked([])}>Снять выбор</Button>
              </>
            )}
          </Group>
          <StackTable verticalSpacing={8} head={[{ w: 36, children: admin && <Checkbox aria-label="Выбрать все машины" checked={shown.length > 0 && shown.every((m) => picked.includes(m.name))} indeterminate={picked.length > 0 && !shown.every((m) => picked.includes(m.name))} onChange={(e) => setPicked(e.currentTarget.checked ? shown.map((m) => m.name) : [])} /> }, "Машина", "Host", "Keeper", "Состояние", ""]}>
            {shown.map((m) => {
              const k = keepers[m.name];
              const target = dueOf(catalog, m.name);
              const s = target === null ? { lamp: m.online ? "idle" : "off", word: m.online ? "сборка не назначена" : hostDown(m) ? "Host не на связи" : "без связи", done: true } as RollState : rollState(m, target, k, filesOf(catalog, target));
              return (
                <Table.Tr key={m.name}>
                  <Table.Td>{admin && <Checkbox aria-label={`Выбрать ${m.name}`} checked={picked.includes(m.name)} onChange={(e) => setPicked(e.currentTarget.checked ? [...picked, m.name] : picked.filter((x) => x !== m.name))} />}</Table.Td>
                  <Table.Td data-l="Машина"><Text span fw={600} component="button" type="button" className="linklike" onClick={() => go(`/machine/${m.name}`)}>{m.name}</Text></Table.Td>
                  <Table.Td data-l="Host">{m.kind === "scripts" ? "—" : partIn(k, "host")?.build ?? m.build ?? "—"}{pins[m.name] !== undefined && <Badge ml={6} size="xs" variant="light" color="orange">закреплена на {pins[m.name]}</Badge>}</Table.Td>
                  <Table.Td data-l="Keeper">{k?.build ?? "—"}</Table.Td>
                  <Table.Td data-l="Состояние"><Group gap={6} wrap="nowrap" align="start" justify="flex-end" style={{ justifyContent: "inherit" }}><span className={`lamp ${s.lamp}`} /><Text size="sm" c={s.lamp === "failed" ? "red" : undefined} style={{ minWidth: 0, overflowWrap: "anywhere" }}>{s.word}</Text></Group></Table.Td>
                  <Table.Td ta="right">
                    <Group gap={6} justify="flex-end" wrap="wrap">
                      {(m.online || hostDown(m)) && m.kind !== "scripts" && mine(m) && <Button size="compact-xs" variant={hostDown(m) ? "filled" : "subtle"} onClick={() => restartHost(m)}>Перезапустить Host</Button>}
                      {admin && pins[m.name] !== undefined && <Button size="compact-xs" variant="default" onClick={() => deploy(null, m.name)}>Снять закрепление</Button>}
                    </Group>
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </StackTable>
        </>
      ) : (
        <StackTable verticalSpacing={8} head={["Сборка", "Собрана", "Где стоит", ""]}>
          {builds.map((x) => {
            const on = all.filter((m) => standsOn(m) === x.build);
            return (
              <Table.Tr key={x.build}>
                <Table.Td data-l="Сборка"><Text fw={x.build === stable ? 700 : 400} span>{x.build}</Text> <Text size="xs" className="mono muted" span>{x.commit}</Text></Table.Td>
                <Table.Td data-l="Собрана" className="muted">{day(x.at)}, {hhmm(x.at)}</Table.Td>
                <Table.Td data-l="Где стоит" className="mono" style={{ overflowWrap: "anywhere" }}>{on.map((m) => m.name).join(", ")}</Table.Td>
                <Table.Td ta="right">
                  <Group gap={6} justify="flex-end" wrap="wrap">
                    {x.build === stable ? <Badge color="teal">на флоте</Badge> : admin && <Button size="compact-xs" variant={x.build > (stable ?? 0) ? "filled" : "default"} onClick={() => deploy(x.build)}>{x.build > (stable ?? 0) ? "Назначить флоту" : "Откатить флот сюда"}</Button>}
                    {admin && (
                      <Menu withinPortal position="bottom-end">
                        <Menu.Target><Button size="compact-xs" variant="subtle">Закрепить машину</Button></Menu.Target>
                        <Menu.Dropdown>{all.map((m) => <Menu.Item key={m.name} className="mono" onClick={() => deploy(x.build, m.name)}>{m.name}</Menu.Item>)}</Menu.Dropdown>
                      </Menu>
                    )}
                  </Group>
                </Table.Td>
              </Table.Tr>
            );
          })}
        </StackTable>
      )}
    </Stack>
  );
}
