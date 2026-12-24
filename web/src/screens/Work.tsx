// «Работа»: сессии деревом — проект, сессия и те, кто под ней. Поиск, свои фильтры; место строки — часть документа сессии, меняют его мышь, палец, меню
// строки и сами сессии.
import { aboveOf, asks, bySerial, type Branch, found, isUp, nameOfRow, overOf, peopleList, type Place as Spot, projectSet, sessionUpdate, type SessionRow, treeOf } from "@sb/protocol";
import { ActionIcon, Button, Chip, Group, Loader, Menu, MultiSelect, SegmentedControl, Stack, Text, TextInput, Tooltip } from "@mantine/core";
import { Page } from "../lib/Page.tsx";
import { useHotkeys } from "@mantine/hooks";
import { IconAdjustmentsHorizontal, IconArrowBarToLeft, IconArrowDown, IconArrowUp, IconCheck, IconCornerDownRight, IconFilter, IconFolderPlus, IconHome, IconMessagePlus, IconPencil, IconSearch, IconTicket, IconTrash, IconX } from "@tabler/icons-react";
import { type CSSProperties, memo, type PointerEvent, type ReactNode, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { act } from "../api.ts";
import { KEY, alienOf, NONE, undoable, useCall, useMyPrefs, useNow, useWide } from "../common.tsx";
import { newPath } from "../shell/NewSession.tsx";
import { useRowDrag } from "../lib/drag.ts";
import { Sortable } from "../lib/Sortable.tsx";
import { type St, stateOf } from "../lib/state.tsx";
import { useProjectBoards } from "../lib/boards.ts";
import { useLocal } from "../lib/local.ts";
import { bySeat, seated, useRoots } from "../lib/roots.ts";
import { useSplit } from "../lib/Split.tsx";
import { ticketLines, titlesOf } from "../lib/tickets.ts";
import { BUILTIN, type Filter, groupsOf, homeOf, isFolder, labelsOf, matches, NO_PROJECT, rowsOf, STATE_GROUPS } from "../lib/work.ts";
import { branchId, folded, type Hands, handsOf, isShut, seenOf, toggled, useList } from "../lib/worklist.ts";
import { belowOf, Conversation, dropFolder, moveBranch, newFolder, Place, putAt, shift } from "../session/index.ts";
import { linkOf, useFleet } from "../store/fleet.ts";
import { ORDER, useProjectOrder } from "./WorkOrder.tsx";
import { Peek, useRowPeek } from "./WorkPeek.tsx";
import { type ProjectActs, ProjectHead } from "./WorkProject.tsx";
import { alike, Row, type RowActs, saysOf, type Shows, ticketsPath, timeOf } from "./WorkRow.tsx";

/** Проект списка со своим деревом: root — его корневая, она в заголовке; rows — остальные. */
type Block = { id: string; name: string; root?: SessionRow; rows: SessionRow[]; shut: boolean; nodes: Array<Branch<SessionRow>> };
const blank = (): Filter => ({ id: "f" + Date.now().toString(36), name: "", who: "all", states: [], projects: [], machines: [] });

/** Свои фильтры: создать, править, порядок, удалить. Лежат в настройках человека и видны на всех его устройствах. */
function Filters({ filters, save, onClose }: { filters: Filter[]; save: (change: (was?: Filter[]) => Filter[]) => void; onClose: () => void }) {
  const machines = useFleet((f) => f.machines);
  const projects = useCall(peopleList, {});
  const [edit, setEdit] = useState<Filter | null>(null);
  if (edit) {
    const set = (p: Partial<Filter>) => setEdit({ ...edit, ...p });
    return (
      <Stack gap="sm">
        <TextInput label="Название" value={edit.name} onChange={(e) => set({ name: e.currentTarget.value })} autoFocus />
        <SegmentedControl value={edit.who} onChange={(who) => set({ who: who })} data={[{ value: "mine", label: "Мои" }, { value: "all", label: "Все" }]} aria-label="Чьи сессии" />
        <Chip.Group multiple value={edit.states ?? []} onChange={(states) => set({ states })}>
          <Group gap={6}>{STATE_GROUPS.map(([id, word]) => <Chip key={id} value={id} size="xs">{word}</Chip>)}</Group>
        </Chip.Group>
        <MultiSelect label="Проекты" searchable data={(projects.data?.projects ?? []).map((p) => ({ value: p.id, label: p.name }))} value={edit.projects ?? []} onChange={(v) => set({ projects: v })} clearable />
        <MultiSelect label="Машины" searchable data={Object.keys(machines)} value={edit.machines ?? []} onChange={(v) => set({ machines: v })} clearable />
        <Group>
          <Button disabled={!edit.name.trim()} onClick={() => { save((was = []) => (was.some((f) => f.id === edit.id) ? was.map((f) => (f.id === edit.id ? edit : f)) : [...was, edit])); setEdit(null); }}>Сохранить</Button>
          <Button variant="default" onClick={() => setEdit(null)}>Назад</Button>
        </Group>
      </Stack>
    );
  }
  return (
    <Stack gap="xs">
      <Sortable ids={filters.map((f) => f.id)} label={(id) => filters.find((f) => f.id === id)?.name ?? id} onOrder={(ids) => save((was = []) => [...was].sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)))} row={(id) => {
        const f = filters.find((x) => x.id === id)!;
        return (
          <div className="line" style={{ borderTop: 0 }}>
            <span className="grow trunc">{f.name}</span>
            <ActionIcon variant="subtle" size="sm" aria-label={`Изменить: ${f.name}`} onClick={() => setEdit(f)}><IconPencil size={14} /></ActionIcon>
            <ActionIcon variant="subtle" size="sm" color="red" aria-label={`Удалить: ${f.name}`} onClick={() => save((was = []) => was.filter((x) => x.id !== f.id))}><IconTrash size={14} /></ActionIcon>
          </div>
        );
      }} />
      <Group><Button size="xs" onClick={() => setEdit(blank())}>Новый фильтр</Button><Button size="xs" variant="default" onClick={onClose}>Готово</Button></Group>
    </Stack>
  );
}

/** Какую сессию «Работа» открывает сама — из всех, что подошли под фильтр: последнюю, с которой человек работал на этом устройстве; её нет — первую, что ждёт его ответа; иначе самую свежую. */
export function pickOpen(sessions: Record<string, SessionRow>, shown: string[], me: string, last?: string): string | undefined {
  if (last && sessions[last]) return last;
  const rows = shown.map((c) => sessions[c]).filter((s): s is SessionRow => !!s);
  return (rows.find((s) => asks(s, me)) ?? [...rows].sort((a, b) => (b.last ?? b.since) - (a.last ?? a.since))[0])?.callsign;
}

/** Ширина списка «Работы»: ни список, ни разговор не схлопываются. */
export const LIST_W = 380, LIST_MIN = 220, TALK_MIN = 420;

/** Действия списка: один объект на всё его время — нынешнее берут при нажатии. */
type On = RowActs & ProjectActs & { folder: (project: string, top?: string) => void; place: (c: string) => void; name: (c: string) => void; shift: (c: string, d: -1 | 1) => void; crown: (c: string) => void };
/** Пункты меню строки: тикет в руках, место в дереве, новое под ней, имя. */
function RowItems({ s, flush, hands, on, admin }: { s: SessionRow; /** стоит на верхнем уровне проекта */ flush: boolean; hands?: Hands; on: On; admin: boolean }) {
  const c = s.callsign, project = s.spec.project, tickets = hands ? [...hands.stuck, ...hands.holds] : [];
  return (
    <>
      {tickets.length > 0 && <><Menu.Item leftSection={<IconTicket size={15} />} onClick={() => on.go(ticketsPath(project, tickets))}>{tickets.length > 1 ? `Тикеты: ${tickets.length}` : "Открыть тикет"}</Menu.Item><Menu.Divider /></>}
      <Menu.Item leftSection={<IconCornerDownRight size={15} />} onClick={() => on.place(c)}>Поставить под…</Menu.Item>
      <Menu.Item leftSection={<IconArrowUp size={15} />} onClick={() => on.shift(c, -1)}>Выше</Menu.Item>
      <Menu.Item leftSection={<IconArrowDown size={15} />} onClick={() => on.shift(c, 1)}>Ниже</Menu.Item>
      {!flush && <Menu.Item leftSection={<IconArrowBarToLeft size={15} />} onClick={() => void putAt(c, { under: null })}>На верхний уровень проекта</Menu.Item>}
      <Menu.Divider />
      <Menu.Item leftSection={<IconMessagePlus size={15} />} onClick={() => on.go(newPath({ project, under: c }))}>Новая сессия под ней</Menu.Item>
      <Menu.Item leftSection={<IconFolderPlus size={15} />} onClick={() => on.folder(project ?? NO_PROJECT, c)}>Новая папка под ней…</Menu.Item>
      <Menu.Divider />
      <Menu.Item leftSection={<IconPencil size={15} />} onClick={() => on.name(c)}>Переименовать…</Menu.Item>
      {admin && project && isUp(s.state) && <Menu.Item leftSection={<IconHome size={15} />} onClick={() => on.crown(c)}>Сделать корневой</Menu.Item>}
      {isFolder(s) && <Menu.Item color="red" leftSection={<IconTrash size={15} />} onClick={() => dropFolder(s)}>Убрать папку</Menu.Item>}
    </>
  );
}
const setQ = (q: string) => useList.setState({ q, ...(q.trim() ? {} : /* следующий поиск начинается снова внутри фильтра */ { past: false }) });
/** Открытый разговор на картину подписан сам: список вокруг рисуется — он стоит. */
const Talk = memo(Conversation);

/** Что стоит в строке. Помнит устройство; о новой части записи нет — она встаёт по умолчанию. */
const VIEW: Shows = { doing: true, ticket: true, model: true, when: true, call: false };
function useView(): [Shows, (v: Shows) => void] {
  const [kept, save] = useLocal<Partial<Shows>>("work.shows", VIEW);
  return [useMemo(() => ({ ...VIEW, ...kept }), [kept]), save];
}
/** Выключатели вида: одна вещь — один выключатель. */
const SHOWS = [["doing", "Чем занята"], ["ticket", "Тикет"], ["model", "Модель"], ["when", "Время"], ["call", "Позывной"]] as const;
/** Шапка списка: поиск, фильтр и «Вид списка». Вид помнит устройство — шапка читает его сама. */
const Head = memo(function Head({ q, setQ, field, found, filters, filter, pickFilter, editFilters, openFirst }: { q: string; setQ: (q: string) => void; field: RefObject<HTMLInputElement | null>; /** сколько найдено; не ищут — нет */ found?: number; filters: Filter[]; filter: Filter; pickFilter: (id: string) => void; editFilters: (v: boolean) => void; openFirst: () => void }) {
  const [view, setView] = useView(), [shown, setShown] = useState(false);
  return (
    <>
      <div className="pane-head" style={{ flexWrap: "nowrap" }}>
      <TextInput ref={field} size="xs" className="find" aria-label="Поиск сессии" placeholder="Поиск" leftSection={<IconSearch size={14} />} value={q} onChange={(e) => setQ(e.currentTarget.value)}
        onKeyDown={(e) => { if (e.key === "Enter") openFirst(); if (e.key === "Escape") { setQ(""); e.currentTarget.blur(); } }}
        rightSection={found === undefined ? undefined : <><span className="n">{found}</span><ActionIcon size="xs" variant="subtle" aria-label="Очистить поиск" onMouseDown={(e) => e.preventDefault()} onClick={() => setQ("")}><IconX size={13} /></ActionIcon></>} rightSectionWidth={found === undefined ? undefined : 56} />
      <Menu position="bottom-end" withinPortal>
        <Menu.Target><Button size="compact-sm" variant="default" leftSection={<IconFilter size={14} />} aria-label="Фильтр списка" data-use="tap:filter">{filter.name}</Button></Menu.Target>
        <Menu.Dropdown>
          {filters.map((f) => <Menu.Item key={f.id} onClick={() => pickFilter(f.id)} leftSection={f.id === filter.id ? <IconCheck size={14} /> : <span style={{ width: 14, display: "inline-block" }} />}>{f.name}</Menu.Item>)}
          <Menu.Divider />
          <Menu.Item onClick={() => editFilters(true)}>Свои фильтры…</Menu.Item>
        </Menu.Dropdown>
      </Menu>
      <Tooltip label="Вид списка"><ActionIcon variant={shown ? "filled" : "default"} size="md" aria-label="Вид списка" aria-expanded={shown} onClick={() => setShown(!shown)}><IconAdjustmentsHorizontal size={15} /></ActionIcon></Tooltip>
      </div>
      {/* выключатели — полосой над списком: список сдвинут, а не накрыт, и видно, что меняется */}
      {shown && <div className="viewbar">{SHOWS.map(([key, label]) => <Chip key={key} size="xs" checked={view[key]} onChange={(on) => setView({ ...view, [key]: on })}>{label}</Chip>)}</div>}
    </>
  );
}, alike);

/** Поле имени страницей: имя сессии, название папки или проекта. Пустое имя сессии снимает его — заголовок снова даёт разговор. */
type Naming = { title: string; label: string; button: string; name: string; empty?: boolean; save: (name: string) => Promise<unknown> };
function NameForm({ of, onClose }: { of: Naming; onClose: () => void }) {
  const [name, setName] = useState(of.name), [busy, setBusy] = useState(false), can = !busy && (of.empty || !!name.trim());
  const save = async () => { if (!can) return; setBusy(true); if (await of.save(name.trim())) onClose(); else setBusy(false); };
  return <Stack gap="sm"><TextInput aria-label={of.label} value={name} onChange={(e) => setName(e.currentTarget.value)} autoFocus onKeyDown={(e) => e.key === "Enter" && void save()} /><Button loading={busy} disabled={!can} onClick={() => void save()}>{of.button}</Button></Stack>;
}

export function Work() {
  const { callsign: at } = useParams();
  const { pathname } = useLocation();
  const go = useNavigate();
  const wide = useWide();
  // время в строках идёт и тогда, когда флот молчит
  useNow(true, 30_000);
  const { sessions, machines, you } = useFleet(), me = you?.person ?? "", admin = !!you?.admin;
  const people = useCall(peopleList, {});
  const prefs = useMyPrefs();
  // вид, выбранный фильтр и свёрнутое помнит это устройство; фильтры и порядок проектов — настройки человека
  const [filterId, setFilterId] = useLocal("work.filter", "mine");
  const [closed, setClosed] = useLocal<string[]>("work.closed", []);
  // «Вид списка»: что стоит в строке — помнит устройство
  const [view] = useView();
  // поиск по названию и позывному: по сессиям выбранного фильтра, мимо свёрнутого
  const q = useList((l) => l.q), past = useList((l) => l.past), asked = q.trim();
  const find = useRef<HTMLInputElement>(null);
  // последняя сессия, с которой человек работал, и ширина списка — помнит устройство
  const [last, setLast] = useLocal<string>("work.last", "");
  const [editFilters, setEditFilters] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const custom = (prefs.values.filters as Filter[] | undefined) ?? NONE;
  const projectOrder = (prefs.values.projects as string[] | undefined) ?? NONE;
  const filters = [...BUILTIN, ...custom];
  const filter = filters.find((f) => f.id === filterId) ?? BUILTIN[0];
  const { boards } = useProjectBoards(people.data?.projects), tickets = useMemo(() => [...boards.values()].flatMap((r) => r.boards), [boards]);
  const hands = useMemo(() => handsOf(tickets, sessions), [tickets, sessions]), titles = useMemo(() => titlesOf(tickets), [tickets]);
  const all = useMemo(() => rowsOf({ sessions, machines, you }, BUILTIN[1]), [sessions, machines, you]);
  const kept = useMemo(() => all.filter((s) => matches({ sessions, machines, you }, s, filter)), [all, sessions, machines, you, filter]);
  // сессию, которую смотрят, перенесли на другую машину: позывной другой, номер тот же
  const seenAs = useRef<SessionRow>(undefined), gone = at && !sessions[at] && seenAs.current?.callsign === at ? bySerial(all, seenAs.current.serial)?.callsign : undefined;
  // корневая стоит заголовком, какой бы фильтр ни был: у проекта на экране её находит и поиск
  const roots = useRoots(), rows = useMemo(() => { if (!asked) return kept; const on = new Set(kept.map((s) => s.spec.project)); return all.filter((s) => found(s, asked) && (past || kept.includes(s) || (!!s.serial && roots.has(s.serial) && on.has(s.spec.project)))); }, [all, kept, asked, past, roots]);
  // найденное вне фильтра: сколько его — строкой под списком
  const beyond = useMemo(() => (asked ? all.filter((s) => found(s, asked)).length - rows.length : 0), [all, rows, asked]);
  const names = useMemo(() => people.data && Object.fromEntries(people.data.projects.map((p) => [p.id, p.name])), [people.data]);
  // что открыто: названная в адресе; на широком экране «Работа» без сессии в адресе открывает её сама — пустого разговора нет ни на кадр, адрес догоняет
  const pick = gone ?? (you && wide && !at ? pickOpen(sessions, rows.map((s) => s.callsign), me, last) : undefined), callsign = pick ?? at;
  const split = useSplit({ key: "work.listw", initial: LIST_W, min: LIST_MIN, rest: TALK_MIN, cssVar: "--list", label: "Ширина списка" }, !!callsign && wide);
  // имена, корневые и порядок проектов приходят после картины. Список встаёт один раз — когда прочитано и то и другое: раньше он стоял бы под номерами вместо имён и переставлялся на глазах
  const settled = !people.isPending && !prefs.pending;
  const groups = useMemo(() => (settled ? groupsOf(rows, projectOrder, names) : NONE), [settled, rows, projectOrder, names]);
  // корневая — сам заголовок проекта: в дереве её строки нет. Найденное стоит под своими проектами, мимо свёрнутого и без отступов: верхней среди
  // найденных может и не быть, а найденная корневая — такая же строка
  const seats = useMemo(() => seated(all, roots), [all, roots]);
  const blocks = useMemo(() => groups.map((g): Block => {
    const shut = !asked && isShut(closed, g.project), root = bySerial(all, people.data?.projects.find((p) => p.id === g.project)?.root), rows = asked ? g.rows : seated(g.rows, roots);
    return { id: g.project, name: g.name, root, rows, shut, nodes: asked ? rows.map((s) => ({ s, kids: [], all: [] })) : shut ? [] : treeOf(rows, bySeat(roots)) };
  }), [asked, groups, closed, all, roots, people.data]);
  // короткие имена — по всем сессиям группы, а не по фильтру: с ним они не меняются. Группы — те же, что на экране
  const labels = useMemo(() => { const up = overOf(seats); return new Map(groupsOf(all, NONE, names).flatMap((g) => [...labelsOf(g.rows, up)])); }, [all, seats, names]);
  const flat = blocks.flatMap((b) => [...(b.root && !asked ? [b.root] : []), ...seenOf(b.nodes, closed, callsign)]).map((s) => s.callsign);
  const held = callsign && flat.includes(callsign) ? callsign : undefined;
  const open = (c: string) => void go(`/work/${c}`);
  // открытая сессия запоминается
  const known = callsign && sessions[callsign] ? callsign : undefined;
  useEffect(() => { if (known && known !== last) setLast(known); }, [known, last, setLast]);
  useEffect(() => { if (known) seenAs.current = sessions[known]; });
  useEffect(() => {
    if (!pick) return;
    // человек уже ушёл с «Работы» (нажал «Новая сессия» до первой картины): экран ещё не снят, а адрес окна уже другой — его переход не перебивается
    const real = window.location.hash.slice(1).split("?")[0];
    if (real && real !== pathname) return;
    go(`/work/${pick}`, { replace: true });
  }, [pick, pathname, go]);
  const move = (d: number) => {
    const at = held ? flat.indexOf(held) : -1;
    const next = flat[Math.max(0, Math.min(flat.length - 1, at + d))];
    if (next) open(next);
  };
  useHotkeys([["j", () => move(1), KEY], ["k", () => move(-1), KEY], ["/", () => find.current?.focus(), KEY]]);
  // открытая сессия видна в списке: прокрутка к её строке
  useEffect(() => {
    if (held && held !== useList.getState().held) box.current?.querySelector(`[data-call="${CSS.escape(held)}"]`)?.scrollIntoView?.({ block: "nearest" });
    useList.setState({ held });
  }, [held]);
  // вернулись к списку — из раздела или, на телефоне, из разговора: он там, где его оставили
  const seen = settled && (wide || !callsign);
  useLayoutEffect(() => { if (seen) box.current!.scrollTop = useList.getState().top; }, [seen]);

  const stOf = (s: SessionRow): St => stateOf(s, me, linkOf(machines, s.callsign));
  const stands = (list: SessionRow[]) => view.ticket && list.some((s) => !!hands.get(s.callsign)?.stuck.length);
  const { card, watch } = useRowPeek(wide), carded = card ? sessions[card.c] : undefined;

  // свёрнутое — одним списком: проект или сессия, под которой стоят
  const toggle = (id: string, self?: boolean) => setClosed(toggled(closed, id, self));
  const ghost = useRef<HTMLDivElement>(null);
  /** бросок в другой проект: ждёт слова человека */
  const [across, setAcross] = useState<{ c: string; project: string; place: Spot } | null>(null);
  const drag = useRowDrag({
    box, nest: true, ghost,
    // указатель постоял над свёрнутым — оно раскрывается: ветка или проект
    onRest: (id) => { const s = sessions[id]; if (!s) isShut(closed, id) && toggle(id); else if (isShut(closed, branchId(s), true) && belowOf(seats, s).length) toggle(branchId(s), true); },
    onDrop: ({ id, before, group, into }) => {
      // положили на заголовок проекта — на его верхний уровень: сессии с таким позывным нет
      const s = sessions[id], next = before ? sessions[before] : undefined, top = into ? sessions[into] : next && overOf(seats)(next);
      // под саму себя и под ту, что стоит под ней, не кладут
      if (!s || top === s || (top && aboveOf(seats, top).includes(s))) return;
      const place: Spot = next ? { before: next.callsign } : { under: top?.callsign ?? null };
      if (homeOf(s, names) !== group) setAcross({ c: id, project: group, place }); else void putAt(id, place);
    },
  });
  const taken = drag.dragging ? sessions[drag.dragging] : undefined, along = taken ? belowOf(seats, taken).length : 0;
  // проекты: порядок ведут все, кого человек знает, — и те, кого сейчас спрятал фильтр
  const order = useMemo(() => [...new Set([...projectOrder, ...groupsOf(all, projectOrder, names).map((g) => g.project)])].filter((id) => id !== NO_PROJECT && (!names || id in names)), [all, projectOrder, names]);
  const lift = useProjectOrder({ box, ghost, order, saved: projectOrder, seen: groups.map((g) => g.project).filter((id) => id !== NO_PROJECT), nameOf: (id) => names?.[id] ?? id, save: (next) => void prefs.save("projects", () => next) });
  const goes = across ? sessions[across.c] : undefined, goesWith = goes ? belowOf(seats, goes).length : 0;

  const [placing, setPlacing] = useState<string>(), [menu, setMenu] = useState<string>();
  const [naming, setNaming] = useState<Naming | null>(null);
  const nameSession = (c: string) => setNaming({ title: "Имя", label: "Имя", button: "Сохранить", name: nameOfRow(sessions[c]), empty: true, save: (name) => act(sessionUpdate, { to: c, patch: { title: name || null } }) });
  const nameProject = (id: string, name: string) => setNaming({ title: "Переименовать проект", label: "Название проекта", button: "Сохранить", name, save: (name) => act(projectSet, { project: id, name }, "Проект переименован") });
  const nameFolder = (project: string, top?: string) => setNaming({ title: "Новая папка", label: "Название папки", button: "Создать", name: "", save: async (name) => {
    const made = await newFolder(project, name, top), up = top ? sessions[top] : undefined;
    // новую папку видно сразу: свёрнутая ветка раскрывается
    if (made && up && isShut(closed, branchId(up), true)) toggle(branchId(up), true);
    return made;
  } });
  /** Корневая проекта — другая сессия: она встаёт в заголовок, прежняя — обычной строкой на своё место. Снять нельзя, поэтому отмена есть там, где прежняя была. */
  const crown = async (c: string) => {
    const s = sessions[c], project = s?.spec.project, was = project ? bySerial(all, people.data?.projects.find((p) => p.id === project)?.root) : undefined;
    if (!project || !(await act(projectSet, { project, root: c }))) return;
    undoable("crown", `Корневая проекта ${names?.[project] ?? project} — «${nameOfRow(s)}»`, was && (() => act(projectSet, { project, root: was.callsign })));
  };
  // с новыми действиями на каждый кадр рисовалась бы заново каждая строка: наружу идёт один объект, нынешнее он берёт из latest
  const acts = {
    open, fold: toggle, grab: (c: string, e: PointerEvent) => drag.onPointerDown(c)(e), menu: setMenu, go: (to: string) => void go(to), lift: lift.grab, order: lift.shift, rename: nameProject, folder: nameFolder, place: setPlacing, name: nameSession, crown: (c: string) => void crown(c),
    shift: (c: string, d: -1 | 1) => { const seen = new Set(rows.map((s) => s.callsign)); shift(c, d, (s) => seen.has(s.callsign)); },
    filter: (id: string) => (useList.setState({ past: false }), setFilterId(id)), back: () => void go("/work"), first: () => void (flat[0] && open(flat[0])),
  };
  const latest = useRef(acts);
  latest.current = acts;
  const [on] = useState(() => Object.fromEntries(Object.keys(acts).map((k) => [k, (...a: never[]) => { const run: (...a: never[]) => void = latest.current[k as keyof typeof acts]; run(...a); }])) as typeof acts);

  const line = (group: string, s: SessionRow, depth: number, under: SessionRow[] = NONE, shut = false) => {
    const c = s.callsign, mine = hands.get(c), st = stOf(s), name = labels.get(c);
    return <Row s={s} st={st} group={group} depth={depth} on={on} shows={view} label={name?.label ?? nameOfRow(s)} tag={name?.tag} says={saysOf(s, st)} time={timeOf(s, st)} stuck={mine?.stuck} holds={mine?.holds}
      under={under.length ? under.map(stOf) : undefined} jam={shut && stands([s, ...under])} shut={shut} selected={c === callsign} dragging={drag.dragging === c} target={drag.over?.into === c} free={!asked}
      acts={wide && !asked} menu={menu === c ? <RowItems s={s} flush={!depth} hands={mine} on={on} admin={admin} /> : undefined} />;
  };
  const head = (b: Block) => {
    const s = b.root, st = s && stOf(s), mine = s && hands.get(s.callsign), shut = b.shut || !!lift.lifted;
    return <ProjectHead id={b.id} word={b.name} on={on} shows={view} root={s} st={st} says={s && st && saysOf(s, st)} time={s && st && timeOf(s, st)} stuck={mine?.stuck} holds={mine?.holds} sts={b.rows.map(stOf)} jam={shut && stands(s ? [s, ...b.rows] : b.rows)} shut={shut}
      read={boards.get(b.id)} selected={!!s && s.callsign === callsign} target={drag.over?.into === b.id} found={asked ? b.rows.length : undefined} menu={b.id === NO_PROJECT ? undefined : admin ? "admin" : "own"} fixed={b.id === NO_PROJECT || !prefs.ready} />;
  };
  /** Ветка: сессия и под ней её строки; под свёрнутой — только открытая сейчас сессия. */
  const branch = (group: string, n: Branch<SessionRow>, depth: number): ReactNode => {
    const shut = folded(closed, n), here = shut ? n.all.find((s) => s.callsign === callsign) : undefined, kids = here ? line(group, here, depth + 1) : !shut && n.kids.length > 0 && n.kids.map((k) => branch(group, k, depth + 1));
    return (
      <div key={n.s.callsign} className="branch" style={{ "--d": Math.min(depth, 8) } as CSSProperties}>
        {line(group, n.s, depth, n.all, shut)}
        {kids && <div className="kids">{kids}</div>}
      </div>
    );
  };

  return (
    <div ref={split.box} className={`panes${callsign ? " has-detail" : " solo"}${split.pulling ? " pulling" : ""}`} style={split.style}>
      <section className="pane list" aria-label="Работа">
        <Head q={q} setQ={setQ} field={find} found={asked ? rows.length : undefined} filters={filters} filter={filter} pickFilter={on.filter} editFilters={setEditFilters} openFirst={on.first} />
        <div className="scroll dragbox" ref={box} {...watch} onScroll={(e) => (watch.onScroll(), useList.setState({ top: e.currentTarget.scrollTop }))}>
          {!settled && <div className="hole late" style={{ height: "60%" }}><Loader size="sm" aria-label="Список читается" /></div>}
          {settled && !rows.length && !beyond && <div className="hole" style={{ height: "60%" }}>{asked ? "Ничего не найдено." : "Сессий нет. Клавиша N открывает новую."}</div>}
          {drag.line !== null && <div className="dragline" style={{ top: drag.line, "--d": box.current?.querySelector<HTMLElement>(`[data-drag-id="${CSS.escape(drag.over?.before ?? "")}"]`)?.dataset.depth ?? 0 } as CSSProperties} />}
          {lift.line !== null && <div className="dragline whole" style={{ top: lift.line }} />}
          {blocks.map((b) => (
            <div key={b.id} className={`proj${lift.lifted === b.id ? " dragging" : ""}`} data-drop-group={asked ? undefined : b.id} {...(lift.lifted && b.id !== NO_PROJECT ? { "data-drag-id": b.id, "data-drag-group": ORDER } : {})}>
              {head(b)}
              {!lift.lifted && b.nodes.map((n) => branch(b.id, n, 0))}
            </div>
          ))}
          {settled && beyond > 0 && <button type="button" className="linkbtn beyond" onClick={() => useList.setState({ past: true })}>Ещё {beyond} вне фильтра «{filter.name}»</button>}
        </div>
      </section>
      {card && carded && !taken && !lift.lifted && <Peek s={carded} st={stOf(carded)} above={aboveOf(seats, carded)} crown={blocks.find((b) => b.root === carded)?.name} tickets={ticketLines(hands.get(card.c) ?? { stuck: [], holds: [] }, titles, stOf(carded))} owner={alienOf({ sessions, you }, carded)} at={card} />}
      {taken && <div ref={ghost} className="dragghost">{nameOfRow(taken)}{along > 0 && <span className="n">и {along} под ней</span>}</div>}
      {lift.lifted && <div ref={ghost} className="dragghost">{names?.[lift.lifted] ?? lift.lifted}</div>}
      {split.edge}
      {callsign && <section className="pane detail"><Talk callsign={callsign} onBack={on.back} /></section>}
      <Page name="filters" opened={editFilters} onClose={() => setEditFilters(false)} title="Свои фильтры"><Filters filters={custom} save={(next) => void prefs.save("filters", next)} onClose={() => setEditFilters(false)} /></Page>
      <Place c={placing} onClose={() => setPlacing(undefined)} />
      <Page name="naming" opened={!!naming} onClose={() => setNaming(null)} title={naming?.title ?? ""}>{naming && <NameForm of={naming} onClose={() => setNaming(null)} />}</Page>
      <Page name="across" opened={!!goes} onClose={() => setAcross(null)} title="Перенести в другой проект">
        {across && goes && (
          <Stack gap="sm">
            <Text size="sm">«{nameOfRow(goes)}»{goesWith > 0 && ` и ${goesWith} под ней`} → {names?.[across.project] ?? "Без проекта"}. У них сменится память проекта и доступные аккаунты.</Text>
            <Group><Button onClick={() => (setAcross(null), void moveBranch(across.c, across.project, across.place))}>Перенести{goesWith > 0 && ` ${goesWith + 1}`}</Button><Button variant="default" onClick={() => setAcross(null)}>Отменить</Button></Group>
          </Stack>
        )}
      </Page>
    </div>
  );
}
