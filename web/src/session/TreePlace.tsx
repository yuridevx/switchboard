// Место сессии в дереве: поставить и вернуть, на строку выше или ниже, ветку в другой проект, завести и убрать папку. Место держит документ сессии — его же
// меняют сами сессии своим инструментом. Страница называет верхнюю или соседа, число места считает машина.
import { aboveOf, atBefore, atLast, branchOf, CLAUDE, machineOf, overOf, peersOf, type Place as Spot, sessionOpen, sessionRemove, sessionUpdate, type SessionRow, type SpecEdit } from "@sb/protocol";
import { Button, Group, Select, Stack } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useState } from "react";
import { act, sayError } from "../api.ts";
import { confirmDanger, Undo } from "../common.tsx";
import { bySeat, rootsNow, seated, useRoots } from "../lib/roots.ts";
import { nameOfRow, NO_PROJECT } from "../lib/work.ts";
import { Page } from "../shell/Page.tsx";
import { holdsSessions, useFleet } from "../store/fleet.ts";

/** Строки дерева, какими они стоят в этот миг: корневых проектов среди них нет. */
const rowsNow = () => seated(Object.values(useFleet.getState().sessions), rootsNow());
const rowNow = (c: string): SessionRow | undefined => useFleet.getState().sessions[c];
const fail = (message: string) => void notifications.show({ message, color: "red", autoClose: 10_000 });

/** Соседи по порядку вместе с ней самой: под той же верхней, в том же проекте. */
function matesOf(rows: SessionRow[], s: SessionRow): SessionRow[] {
  const own = rows.filter((x) => x.spec.project === s.spec.project);
  return peersOf(own, overOf(own)(s), bySeat(rootsNow()));
}
/** Все под сессией, на любую глубину: верхние раньше нижних. */
export const belowOf = (rows: SessionRow[], s: SessionRow): SessionRow[] => branchOf(rows, s.callsign)?.all ?? [];

/** Просьба о месте. Машина называет применённое: слова place в ответе нет — она на прежней сборке и поле молча отбросила. */
async function put(to: string, place: Spot, patch: SpecEdit = {}, failed?: (e: unknown) => boolean): Promise<boolean> {
  const r = await act(sessionUpdate, { to, patch, place }, undefined, failed);
  if (r && !r.now.includes("place")) fail(`Место не принято: ${machineOf(to)} на прежней сборке`);
  return !!r?.now.includes("place");
}
/** Поставить сессию на место и дать отменить. how — чем она сдвинута, если верхняя прежняя. */
export async function putAt(c: string, place: Spot, how = "на новом месте"): Promise<void> {
  const rows = rowsNow(), s = rowNow(c), next = place.before ? rowNow(place.before) : undefined;
  if (!s) return;
  const up = overOf(rows), mates = matesOf(rows, s), was = { top: up(s), next: mates[mates.indexOf(s) + 1] }, top = next ? up(next) : place.under ? rowNow(place.under) : undefined;
  // она там и стоит
  if (top === was.top && next === was.next) return;
  // строка стоит на новом месте сразу, число места — то же, что поставит машина; отказала — на прежнем
  const peers = peersOf(rows.filter((x) => x.spec.project === s.spec.project), top).filter((x) => x !== s), restore = useFleet.getState().seat(c, { under: top?.serial, at: next ? atBefore(peers, next) : atLast(peers, Date.now()) });
  if (!(await put(c, place))) return restore();
  const id = "place:" + c, back = () => {
    const now = rowsNow(), mate = was.next && rowNow(was.next.callsign), over = was.top && rowNow(was.top.callsign);
    // соседа на прежнем месте уже нет — последней под прежней верхней; нет и её — в корень
    void put(c, mate && overOf(now)(mate) === over ? { before: mate.callsign } : { under: over?.callsign ?? null });
  };
  notifications.hide(id);
  notifications.show({ id, autoClose: 6000, message: <Undo label={`${nameOfRow(s)} — ${top === was.top ? how : top ? `под: ${nameOfRow(top)}` : "на верхнем уровне проекта"}`} onUndo={() => (notifications.hide(id), back())} /> });
}
/** На строку выше или ниже среди соседей, которых видно: спрятанный фильтром шагом не считается. */
export function shift(c: string, d: -1 | 1, seen: (s: SessionRow) => boolean = () => true): void {
  const rows = rowsNow(), s = rowNow(c);
  if (!s) return;
  const mates = matesOf(rows, s), near = mates.filter((x) => x === s || seen(x)), mate = near[near.indexOf(s) + d];
  if (!mate) return;
  const next = d < 0 ? mate : mates[mates.indexOf(mate) + 1];
  void putAt(c, next ? { before: next.callsign } : { under: overOf(rows)(s)?.callsign ?? null }, d < 0 ? "выше" : "ниже");
}
/** Ветка в другой проект. Нижние едут раньше верхней: под кем стоят, они помнят, и в новом проекте ветка складывается, когда доедет она. Отказ — стоп:
 *  переехавшие уже там, остальные на месте, и тот же перенос довезёт их. */
export async function moveBranch(c: string, project: string, place: Spot): Promise<void> {
  const s = rowNow(c);
  if (!s) return;
  const way = [...belowOf(rowsNow(), s)].reverse(), patch: SpecEdit = { project: project || null };
  const stopped = (n: number) => (e: unknown) => (fail(`Перенесено ${n} из ${way.length + 1}: ${sayError(e)}`), true);
  for (const [n, x] of way.entries()) if (!(await act(sessionUpdate, { to: x.callsign, patch }, undefined, stopped(n)))) return;
  await put(c, place, patch, stopped(way.length));
}

/** Новая папка: сессия, открытая остановленной, — имя и место есть, процесса не было. Встаёт на машину верхней, а туда нельзя — где у проекта уже есть
 *  сессия: машина нужна на связи и своя, не заказанная. Рабочая папка и модель — как у соседки. Ответ — заведена ли. */
export async function newFolder(project: string, title: string, top?: string): Promise<boolean> {
  const { sessions, machines } = useFleet.getState(), mates = Object.values(sessions).filter((s) => (s.spec.project ?? NO_PROJECT) === project).sort((a, b) => (b.last ?? b.since) - (a.last ?? a.since));
  const near = [...(top && sessions[top] ? [sessions[top]] : []), ...mates].find((s) => { const m = machines[machineOf(s.callsign)!]; return !!s.spec.model && !!m?.online && m.kind !== "hired" && holdsSessions(m); });
  if (!near) return fail("Папку завести негде: своей машины на связи у проекта нет"), false;
  const { cwd, key = CLAUDE, model } = near.spec;
  return !!(await act(sessionOpen, { to: `@${machineOf(near.callsign)}`, spec: { name: "folder", title, cwd, key, model, ...(project ? { project } : {}) }, number: true, stopped: true, ...(top ? { place: { under: top } } : {}) }));
}
/** Убрать папку: стоящих под ней ставит в корень само дерево — верхней у них больше нет. */
export function dropFolder(s: SessionRow): void {
  const rows = rowsNow(), up = overOf(rows), kids = rows.filter((x) => up(x)?.callsign === s.callsign).length;
  confirmDanger({ title: `Убрать папку «${nameOfRow(s)}»?`, confirm: "Убрать", body: kids ? `Сессии под ней (${kids}) встанут на верхний уровень проекта.` : undefined, onConfirm: () => act(sessionRemove, { to: s.callsign }) });
}

/** Место сессии: под кем она стоит и какая по счёту. */
export function Place({ c, onClose }: { c?: string; onClose: () => void }) {
  const s = useFleet((f) => (c ? f.sessions[c] : undefined));
  return <Page name="place" opened={!!s} onClose={onClose} title={s ? `Место: ${nameOfRow(s)}` : ""}>{s && <PlaceForm key={s.callsign} s={s} onClose={onClose} />}</Page>;
}
function PlaceForm({ s, onClose }: { s: SessionRow; onClose: () => void }) {
  const sessions = useFleet((f) => f.sessions), rows = seated(Object.values(sessions), useRoots()), now = overOf(rows)(s)?.callsign ?? null, [top, setTop] = useState(now);
  // саму себя и тех, кто под ней, в выборе нет
  const fit = rows.filter((x) => x.spec.project === s.spec.project && x.callsign !== s.callsign).map((x) => [...aboveOf(rows, x), x]).filter((path) => !path.includes(s));
  return (
    <Stack gap="sm">
      <Select label="Стоит под" placeholder="на верхнем уровне проекта" searchable clearable value={top} onChange={setTop}
        data={fit.map((path) => ({ value: path.at(-1)!.callsign, label: path.map(nameOfRow).join(" › ") })).sort((a, b) => a.label.localeCompare(b.label, "ru"))} />
      <Group>
        <Button disabled={top === now} onClick={() => (onClose(), void putAt(s.callsign, { under: top }))}>Поставить</Button>
        <Button variant="default" onClick={() => shift(s.callsign, -1)}>Выше</Button>
        <Button variant="default" onClick={() => shift(s.callsign, 1)}>Ниже</Button>
      </Group>
    </Stack>
  );
}
