// «Настройки → Сбои и цены»: кого звать о сбоях флота — запись службы наблюдения; цены моделей для расхода — запись службы расхода.
import { alertsGet, alertsSet, peopleList, pricesGet, pricesSet, type AlertPrefs, type Prices } from "@sb/protocol";
import { ActionIcon, Button, Group, MultiSelect, NumberInput, Stack, Switch, Table, Text, TextInput } from "@mantine/core";
import { IconTrash } from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { act } from "../../api.ts";
import { Failed, personWord, useCall } from "../../common.tsx";
import { useFleet } from "../../store/fleet.ts";

type PriceRow = { model: string; input: number | ""; output: number | ""; cacheRead: number | ""; cacheWrite: number | "" };

/** Что уйдёт в настройку: значения службы по умолчанию (defaults из её ответа) не пишутся, выключенные случаи пишутся явно. */
export function alertsToSave(a: AlertPrefs, defaults: { offline: number }): AlertPrefs {
  const { offline, failed, ...rest } = a;
  return { ...rest, ...(offline !== undefined && offline !== defaults.offline ? { offline } : {}), ...(failed === false ? { failed: false } : {}) };
}
const COLS: Array<[keyof Omit<PriceRow, "model">, string]> = [["input", "Ввод"], ["output", "Вывод"], ["cacheRead", "Чтение кэша"], ["cacheWrite", "Запись кэша"]];
export const rowsOfPrices = (p: Prices): PriceRow[] => Object.entries(p).map(([model, v]) => ({ model, input: v.input ?? "", output: v.output ?? "", cacheRead: v.cacheRead ?? "", cacheWrite: v.cacheWrite ?? "" }));
/** Строки таблицы → настройка: пустые ячейки не пишутся, строки без модели пропускаются. */
export function pricesOfRows(rows: PriceRow[]): Prices {
  const out: Prices = {};
  for (const r of rows) {
    if (!r.model.trim()) continue;
    out[r.model.trim()] = Object.fromEntries(COLS.filter(([k]) => r[k] !== "").map(([k]) => [k, Number(r[k])]));
  }
  return out;
}

export function Fleetwide() {
  const qc = useQueryClient();
  const admin = useFleet((f) => !!f.you?.admin);
  const got = useCall(alertsGet, {});
  const priced = useCall(pricesGet, {});
  const people = useCall(peopleList, {});
  const [alerts, setAlerts] = useState<AlertPrefs | null>(null);
  const [prices, setPrices] = useState<PriceRow[] | null>(null);
  useEffect(() => {
    if (got.data && !alerts) setAlerts(got.data.set);
  }, [got.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (priced.data && !prices) setPrices(rowsOfPrices(priced.data.prices));
  }, [priced.data]); // eslint-disable-line react-hooks/exhaustive-deps
  if (got.error) return <Failed error={got.error} retry={got.refetch} />;
  if (priced.error) return <Failed error={priced.error} retry={priced.refetch} />;
  // значения службы для незаданного: числа знает она, страница своих не держит
  const defaults = got.data?.defaults;
  if (!defaults) return null;
  const a = alerts ?? {};
  const rows = prices ?? [];
  const setRow = (i: number, p: Partial<PriceRow>) => setPrices(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const admins = (people.data?.people ?? []).filter((p) => p.admin).map((p) => p.name ?? personWord(p.person));
  return (
    <Stack>
      <div className="card">
        <Text fw={600}>Оповещения о сбоях</Text>
        <Switch label="Звать людей, когда сбоит часть флота или отказов много" checked={!a.off} disabled={!admin} onChange={(e) => setAlerts({ ...a, off: !e.currentTarget.checked })} />
        <NumberInput label="Отказов за 5 минут" w={190} min={1} disabled={!admin || a.off} value={a.min ?? defaults.min} onChange={(v) => setAlerts({ ...a, min: Math.max(1, Number(v)) })} />
        <Group align="end" gap="lg">
          <Switch label="Машина без связи" checked={a.offline !== 0} disabled={!admin || a.off} onChange={(e) => setAlerts({ ...a, offline: e.currentTarget.checked ? defaults.offline : 0 })} />
          <NumberInput label="Дольше, минут" w={150} min={1} disabled={!admin || a.off || a.offline === 0} value={a.offline === 0 ? "" : (a.offline ?? defaults.offline)} onChange={(v) => setAlerts({ ...a, offline: Math.max(1, Number(v)) })} />
          <Switch label="Сессия со сбоем" checked={a.failed !== false} disabled={!admin || a.off} onChange={(e) => setAlerts({ ...a, failed: e.currentTarget.checked ? undefined : false })} />
        </Group>
        <MultiSelect label="Кого звать" placeholder={a.to?.length ? undefined : `админов: ${admins.join(", ")}`} disabled={!admin || a.off} data={(people.data?.people ?? []).map((p) => ({ value: p.person, label: p.name ?? personWord(p.person) }))} value={a.to ?? []} onChange={(v) => setAlerts({ ...a, to: v.length ? v : undefined })} clearable />
        {admin && <Button w="fit-content" size="xs" onClick={async () => (await act(alertsSet, alertsToSave(a, defaults), "Оповещения сохранены")) && qc.invalidateQueries({ queryKey: [alertsGet.name] })}>Сохранить</Button>}
      </div>
      <div className="card">
        <Text fw={600}>Цены моделей, $ за миллион токенов</Text>
        <div className="table-wrap" style={{ border: 0 }}>
          <Table verticalSpacing={5} horizontalSpacing="xs" className="stack">
            <Table.Thead><Table.Tr><Table.Th>Модель или начало имени</Table.Th>{COLS.map(([, w]) => <Table.Th key={w}>{w}</Table.Th>)}<Table.Th /></Table.Tr></Table.Thead>
            <Table.Tbody>
              {rows.map((r, i) => (
                <Table.Tr key={i}>
                  <Table.Td><TextInput size="xs" className="mono" aria-label="Модель" disabled={!admin} value={r.model} onChange={(e) => setRow(i, { model: e.currentTarget.value })} /></Table.Td>
                  {COLS.map(([k, w]) => <Table.Td key={k} data-l={w}><NumberInput size="xs" w={110} aria-label={`${w}: ${r.model}`} disabled={!admin} min={0} decimalScale={4} value={r[k]} onChange={(v) => setRow(i, { [k]: v === "" ? "" : Number(v) })} /></Table.Td>)}
                  <Table.Td ta="right">{admin && <ActionIcon variant="subtle" color="red" aria-label={`Убрать цену ${r.model}`} onClick={() => setPrices(rows.filter((_, j) => j !== i))}><IconTrash size={14} /></ActionIcon>}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </div>
        {!rows.length && <Text size="sm" className="muted">Цен нет: расход считается только в токенах</Text>}
        {admin && (
          <Group>
            <Button size="xs" variant="default" onClick={() => setPrices([...rows, { model: "", input: "", output: "", cacheRead: "", cacheWrite: "" }])}>Добавить модель</Button>
            <Button size="xs" onClick={async () => (await act(pricesSet, { prices: pricesOfRows(rows) }, "Цены сохранены")) && qc.invalidateQueries({ queryKey: [pricesGet.name] })}>Сохранить</Button>
          </Group>
        )}
      </div>
    </Stack>
  );
}
