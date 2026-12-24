// «Расход»: вызовы модели и токены по дням и разрезам. Аналитика стоит в стороне: её отказ ничего не ломает.
import { analyticsQuery, CallError, type OutputOf, peopleList } from "@sb/protocol";
import { BarChart } from "@mantine/charts";
import { Button, Group, Loader, SegmentedControl, Stack, Table, Text } from "@mantine/core";
import { useState } from "react";
import { Failed, personWord, useCall, useWide } from "../common.tsx";
import { useModelWord } from "../lib/ModelPicker.tsx";
import { Unsent } from "../lib/Unsent.tsx";
import { day, kilo, num, usd } from "../lib/time.ts";
import { right, StackTable } from "../lib/StackTable.tsx";

const BY = [["model", "Модели"], ["account", "Аккаунты"], ["machine", "Машины"], ["session", "Сессии"], ["person", "Люди"], ["project", "Проекты"]] as const;
/** Строка без имени: вызов был, а чей он по этому разрезу — в записи не сказано. */
const NOBODY: Record<(typeof BY)[number][0], string> = { model: "модель не названа", account: "без аккаунта флота", machine: "машина не названа", session: "сессия не названа", person: "машина без хозяина", project: "без проекта" };
const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
type Row = OutputOf<typeof analyticsQuery>["rows"][number];
/** Строки с одним именем — одна строка: у модели бывает несколько имён в каталогах — уровни линии, второй провайдер. */
export function byName(rows: Row[], word: (key: string) => string): Array<Row & { name: string }> {
  const out = new Map<string, Row & { name: string }>();
  for (const r of rows) {
    const name = word(r.key), had = out.get(name);
    out.set(name, !had ? { ...r, name } : {
      ...had, calls: had.calls + r.calls, input: had.input + r.input, output: had.output + r.output, cacheRead: had.cacheRead + r.cacheRead, cacheWrite: had.cacheWrite + r.cacheWrite,
      ...(had.cost !== undefined || r.cost !== undefined ? { cost: (had.cost ?? 0) + (r.cost ?? 0) } : {}),
    });
  }
  return [...out.values()];
}

export function Spend() {
  const wide = useWide(), modelWord = useModelWord();
  const [days, setDays] = useState("7");
  const [by, setBy] = useState<(typeof BY)[number][0]>("model");
  // until — день, до которого считают: сам он не входит, поэтому за сегодня — завтрашний
  const until = iso(Date.now() + DAY), since = iso(Date.now() - (Number(days) - 1) * DAY);
  const daily = useCall(analyticsQuery, { by: "day", since, until });
  const cut = useCall(analyticsQuery, { by, since, until });
  const projects = useCall(peopleList, {});
  const down = daily.error instanceof CallError && daily.error.word === "analytics_unavailable";
  const word = (key: string) => (!key ? NOBODY[by] : by === "model" ? modelWord(key) : by === "person" ? personWord(key) : by === "project" ? (projects.data?.projects.find((p) => p.id === key)?.name ?? key) : key);
  const rows = daily.data?.rows ?? [];
  const total = rows.reduce((a, r) => ({ cost: a.cost + (r.cost ?? 0), calls: a.calls + r.calls, out: a.out + r.output }), { cost: 0, calls: 0, out: 0 });
  // цена есть только у моделей, чью цену флот знает: ни одной — денег на экране нет, график — в токенах ответа
  const priced = rows.some((r) => r.cost !== undefined);
  // проекты с одинаковым именем — разные проекты; модель с одинаковым именем — одна модель
  const got = cut.data?.rows ?? [];
  const lines = (by === "model" ? byName(got, word) : got.map((r) => ({ ...r, name: word(r.key) }))).toSorted((a, b) => (b.cost ?? 0) - (a.cost ?? 0) || b.output - a.output);
  return (
    <div className="scroll">
      <div className="page">
        <Group justify="space-between" mb="md">
          <h1 style={{ fontSize: 20, margin: 0 }}>Расход</h1>
          <SegmentedControl size="xs" value={days} onChange={setDays} data={[{ value: "7", label: "7 дней" }, { value: "30", label: "30 дней" }]} aria-label="Период" />
        </Group>
        {down ? (
          <div className="card" role="status">
            <Text fw={600}>Аналитика недоступна</Text>
            <Text size="sm">{/не подключена/.test(daily.error instanceof CallError ? daily.error.why ?? "" : "") ? "Хранилище расчётов к флоту не подключено." : "Хранилище расчётов не отвечает."} Сессии, архив и поиск работают; пропущенное машины пришлют, когда оно вернётся.</Text>
            <Button size="xs" variant="default" w="fit-content" onClick={() => (daily.refetch(), cut.refetch())}>Повторить</Button>
          </div>
        ) : daily.error ? <Failed error={daily.error} retry={daily.refetch} /> : !daily.data ? <Loader size="sm" /> : (
          <Stack gap="lg">
            <Unsent />
            <Group gap="xl">
              {priced && <div><Text size="xl" fw={700}>{usd(total.cost)}</Text><Text size="sm" className="muted">расход</Text></div>}
              <div><Text size="xl" fw={700}>{num(total.calls)}</Text><Text size="sm" className="muted">вызовов модели</Text></div>
              <div><Text size="xl" fw={700}>{kilo(total.out)}</Text><Text size="sm" className="muted">токенов ответа</Text></div>
            </Group>
            <SegmentedControl size="xs" w={wide ? "fit-content" : "100%"} value={by} onChange={(v) => setBy(v)} data={BY.map(([value, label]) => ({ value, label }))} aria-label="Разрез" />
            <div className="card">
              <BarChart h={wide ? 240 : 180} data={rows.map((r) => ({ day: day(Date.parse(r.key)), sum: priced ? r.cost ?? 0 : r.output }))} dataKey="day" series={[{ name: "sum", label: priced ? "Расход" : "Токены ответа", color: "var(--muted)" }]} tickLine="none" gridAxis="y" valueFormatter={priced ? usd : kilo} />
            </div>
            {cut.error ? <Failed error={cut.error} retry={cut.refetch} /> : !cut.data ? <Loader size="sm" /> : <StackTable verticalSpacing={6} head={[BY.find(([v]) => v === by)![1], ...[...(priced ? ["Расход"] : []), "Вызовы", "Ввод", "Ответ", "Из кэша"].map(right)]}>
              {lines.map((r) => (
                <Table.Tr key={r.key}>
                  <Table.Td className={r.key && (by === "session" || by === "machine") ? "mono" : undefined} fw={500}>{r.name}</Table.Td>
                  {priced && <Table.Td ta="right" data-l="Расход">{r.cost === undefined ? "нет цены" : usd(r.cost)}</Table.Td>}<Table.Td ta="right" data-l="Вызовы">{num(r.calls)}</Table.Td><Table.Td ta="right" data-l="Ввод">{kilo(r.input)}</Table.Td><Table.Td ta="right" data-l="Ответ">{kilo(r.output)}</Table.Td><Table.Td ta="right" data-l="Из кэша">{kilo(r.cacheRead)}</Table.Td>
                </Table.Tr>
              ))}
            </StackTable>}
          </Stack>
        )}
      </div>
    </div>
  );
}
