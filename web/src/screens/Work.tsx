// «Работа»: сессии по проектам. Свои фильтры, список или доска, закрепление, свой порядок; строка переносится в другой проект мышью и пальцем.
import { asks, found, peopleList, projectRemove, projectSet, sessionUpdate, type SessionRow, type WsRow } from "@sb/protocol";
import { ActionIcon, Button, Chip, Group, Menu, MultiSelect, Popover, SegmentedControl, Stack, Switch, TextInput, Tooltip } from "@mantine/core";
import { Page } from "../shell/Page.tsx";
import { useHotkeys } from "@mantine/hooks";
import { IconAdjustmentsHorizontal, IconCheck, IconChevronDown, IconChevronRight, IconDots, IconFilter, IconPencil, IconPin, IconPinFilled, IconPlus, IconSearch, IconTrash, IconX } from "@tabler/icons-react";
import { memo, type PointerEvent, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { act } from "../api.ts";
import { ago } from "../lib/time.ts";
import { confirmDanger, Lamp as LampOf, personWord, ROW_PARTS, SessionLine, useCall, useMyPrefs, useWide, type RowParts } from "../common.tsx";
import { newPath } from "../shell/NewSession.tsx";
import { useRowDrag } from "../lib/drag.ts";
import { Sortable } from "../lib/Sortable.tsx";
import { useLocal } from "../lib/local.ts";
import { useSplit } from "../lib/Split.tsx";
import { BUILTIN, type Filter, groupsByMachine, groupsOf, holderOf, litOf, NO_PROJECT, reorder, rowsOf, shortCall, STATE_GROUPS, treeOf, whyMine } from "../lib/work.ts";
import { cellOf, holding, isShut, type Layout, layoutOf, type Pose, posed, toggled, within } from "../lib/worklist.ts";
import { Conversation } from "../session/index.ts";
import { groupOf, isMine, lampOf, machineOfCall, useFleet } from "../store/fleet.ts";
import { deedOf, humanOf, Stuck, Sum, useBoards } from "./WorkTop.tsx";

/** Группа списка — проект или машина — со своей раскладкой. */
type Block = Layout & { id: string; name: string; rows: SessionRow[]; shut: boolean };
const blank = (): Filter => ({ id: "f" + Date.now().toString(36), name: "", who: "all", states: [], projects: [], machines: [], pieces: [] });

/** Свои фильтры: создать, править, порядок, удалить. Лежат в настройках человека и видны на всех его устройствах. */
function Filters({ filters, save, onClose }: { filters: Filter[]; save: (next: Filter[]) => void; onClose: () => void }) {
  const machines = useFleet((f) => f.machines);
  const sessions = useFleet((f) => f.sessions);
  const projects = useCall(peopleList, {});
  const [edit, setEdit] = useState<Filter | null>(null);
  // кусочки — те, что стоят у сессий флота: чаще встречающиеся раньше
  const pieces = useMemo(() => {
    const n = new Map<string, number>();
    for (const s of Object.values(sessions)) for (const p of s.spec.pieces ?? []) n.set(p, (n.get(p) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1]).map(([p]) => p);
  }, [sessions]);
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
        <MultiSelect label="Кусочки" searchable data={pieces} value={edit.pieces ?? []} onChange={(v) => set({ pieces: v })} clearable />
        <Group>
          <Button disabled={!edit.name.trim()} onClick={() => { save(filters.some((f) => f.id === edit.id) ? filters.map((f) => (f.id === edit.id ? edit : f)) : [...filters, edit]); setEdit(null); }}>Сохранить</Button>
          <Button variant="default" onClick={() => setEdit(null)}>Назад</Button>
        </Group>
      </Stack>
    );
  }
  return (
    <Stack gap="xs">
      <Sortable ids={filters.map((f) => f.id)} label={(id) => filters.find((f) => f.id === id)?.name ?? id} onOrder={(ids) => save(ids.map((id) => filters.find((f) => f.id === id)!))} row={(id) => {
        const f = filters.find((x) => x.id === id)!;
        return (
          <div className="line" style={{ borderTop: 0 }}>
            <span className="grow trunc">{f.name}</span>
            <ActionIcon variant="subtle" size="sm" aria-label={`Изменить: ${f.name}`} onClick={() => setEdit(f)}><IconPencil size={14} /></ActionIcon>
            <ActionIcon variant="subtle" size="sm" color="red" aria-label={`Удалить: ${f.name}`} onClick={() => save(filters.filter((x) => x.id !== f.id))}><IconTrash size={14} /></ActionIcon>
          </div>
        );
      }} />
      <Group><Button size="xs" onClick={() => setEdit(blank())}>Новый фильтр</Button><Button size="xs" variant="default" onClick={onClose}>Готово</Button></Group>
    </Stack>
  );
}

/** Какую сессию «Работа» открывает сама: последнюю, с которой человек работал на этом устройстве; её нет — первую, что ждёт его ответа; иначе самую свежую. */
export function pickOpen(sessions: Record<string, SessionRow>, shown: string[], me: string, last?: string): string | undefined {
  if (last && sessions[last]) return last;
  const rows = shown.map((c) => sessions[c]).filter((s): s is SessionRow => !!s);
  return (rows.find((s) => asks(s, me)) ?? [...rows].sort((a, b) => (b.last ?? b.since) - (a.last ?? a.since))[0])?.callsign;
}

/** Ширина списка «Работы»: ни список, ни разговор не схлопываются. */
export const LIST_W = 280, LIST_MIN = 220, TALK_MIN = 420;

/** Направляющие: по линии на каждый уровень выше строки. */
const Guides = ({ n }: { n: number }) => <>{Array.from({ length: Math.min(n, 4) }, (_, k) => <span key={k} className="guide" style={{ left: 12 + k * 18 }} />)}</>;
/** Лампы свёрнутого — проекта, папки или родителя: что в нём работает и ждёт человека. */
const Lamps = ({ of }: { of: SessionRow[] }) => (of.length ? <span className="lamps">{of.map((s) => <Lamp key={s.callsign} s={s} />)}</span> : null);
function Lamp({ s }: { s: SessionRow }) {
  return <LampOf state={lampOf(s)} offline={useFleet((f) => f.machines[machineOfCall(s.callsign)]?.online === false)} />;
}

/** Действия списка: один объект на всё его время — нынешнее берут при нажатии. */
type On = { open: (c: string) => void; pin: (c: string) => void; fold: (id: string, self?: boolean) => void; grab: (c: string, e: PointerEvent) => void; go: (to: string) => void; order: () => void; rename: (id: string, name: string) => void };
type LineProps = {
  s: SessionRow; group: string; depth: number; on: On; parts: RowParts; selected: boolean; dragging: boolean; /** строку можно взять и перенести */ free: boolean;
  /** слова строки: позывной, дело, как давно, почему в «Моих», чья */ call: string; deed?: string; when: string; why: string; owner?: string;
  /** под строкой есть дочерние; lit — свёрнуты, и светятся эти */ kids?: true; folded: boolean; lit?: SessionRow[]; /** вставшие тикеты в руках */ stuck?: WsRow[];
  /** закрепление: по наведению; на телефоне — в меню разговора, закреплённая помечена значком */ pin: "on" | "off" | null;
};
/** Свойства те же — строка не рисуется: списки сверяются по содержимому, их складывают заново на каждый кадр. */
const alike = <P extends object>(a: P, b: P): boolean => (Object.keys({ ...a, ...b }) as Array<keyof P>).every((k) => {
  const x: unknown = a[k], y: unknown = b[k];
  return Object.is(x, y) || (Array.isArray(x) && Array.isArray(y) && x.length === y.length && x.every((v, i) => Object.is(v, y[i])));
});
/** Заголовок в списке — проекта, машины, складки или папки: свернуть, лампы свёрнутого, новая сессия. level — ступень; у проекта и машины её нет.
 *  plus — куда ведёт плюс, plusTip — его подсказка; menu — действия с проектом. */
const Grp = memo(function Grp({ id, self, word, mono, level, n, shut, on, lit, plus, plusTip, plusName, menu }: { id: string; self?: boolean; word: string; mono?: boolean; level?: number; n?: number; shut: boolean; on: On; lit?: SessionRow[]; plus?: string; plusTip?: string; plusName?: string; menu?: "own" | "admin" }) {
  const size = level === undefined ? 14 : 12, I = shut ? IconChevronRight : IconChevronDown;
  return (
    <div className={level === undefined ? "grp" : "grp sp"} style={level === undefined ? undefined : { paddingLeft: 6 + Math.min(level, 4) * 18 }}>
      {level !== undefined && <Guides n={level} />}
      <button type="button" className="grp-name" aria-expanded={!shut} onClick={() => on.fold(id, self)}><I size={size} /><span className={`trunc${mono ? " mono" : ""}`}>{word}</span>{n !== undefined && <span className="n">{n}</span>}</button>
      {lit && <Lamps of={lit} />}
      {(plus || menu) && (
        <span className="grp-acts">
          {plus && <Tooltip label={plusTip}><ActionIcon size="xs" variant="subtle" aria-label={`Новая сессия: ${plusName}`} onClick={() => on.go(plus)}><IconPlus size={13} /></ActionIcon></Tooltip>}
          {menu && (
            <Menu withinPortal position="bottom-end">
              <Menu.Target><ActionIcon size="xs" variant="subtle" aria-label={`Действия с проектом ${word}`}><IconDots size={13} /></ActionIcon></Menu.Target>
              <Menu.Dropdown>
                <Menu.Item onClick={on.order}>Порядок проектов…</Menu.Item>
                {menu === "admin" && <Menu.Item onClick={() => on.rename(id, word)}>Переименовать</Menu.Item>}
                {menu === "admin" && <Menu.Item color="red" onClick={() => confirmDanger({
                  title: `Удалить проект «${word}»?`, confirm: "Удалить",
                  body: "Люди проекта перестанут доставать до машин друг друга через него. Сессии останутся и встанут в «Без проекта».",
                  onConfirm: async () => (await act(projectRemove, { project: id }, "Проект удалён")),
                })}>Удалить</Menu.Item>}
              </Menu.Dropdown>
            </Menu>
          )}
        </span>
      )}
    </div>
  );
}, alike);
/** Строка списка. Кадр об одной сессии рисует заново одну её: у остальных слова те же. */
const Line = memo(function Line({ s, group, depth: d, on, parts, selected, dragging, free, call, deed, when, why, owner, kids, folded, lit, stuck, pin }: LineProps) {
  const c = s.callsign;
  return (
    <div className={`rowwrap${dragging ? " dragging" : ""}`} data-drag-id={c} data-drag-group={group} onPointerDown={free ? (e) => on.grab(c, e) : undefined}>
      <Guides n={d} />
      {/* у родителя — шеврон: дочерние сворачиваются в его строку */}
      {kids && (
        <button type="button" className="kidsbtn" style={{ left: Math.min(d, 4) * 18 }} aria-expanded={!folded} aria-label={`${folded ? "Показать" : "Свернуть"} дочерние: ${c}`} onClick={() => on.fold(c)}>
          {folded ? <IconChevronRight size={12} /> : <IconChevronDown size={12} />}
        </button>
      )}
      <SessionLine s={s} depth={d} call={call} deed={deed} when={when} lamps={<>{lit && <Lamps of={lit} />}<Stuck project={s.spec.project ?? ""} stuck={stuck} /></>} parts={parts} why={why} selected={selected} onPick={() => on.open(c)} sub={<>
        {owner && <> <span className="chip">{owner}</span></>}
        {(s.spec.pieces?.length ?? 0) > 1 && <> <span className="chip mono">{s.spec.pieces!.join(" + ")}</span></>}
      </>} />
      {pin && (
        <Tooltip label={pin === "on" ? "Открепить" : "Закрепить"}>
          <ActionIcon size="xs" variant="subtle" className={`pinbtn${pin === "on" ? " on" : ""}`} aria-label={pin === "on" ? "Открепить" : "Закрепить"} onClick={() => on.pin(c)}>
            {pin === "on" ? <IconPinFilled size={13} /> : <IconPin size={13} />}
          </ActionIcon>
        </Tooltip>
      )}
    </div>
  );
}, alike);
/** Плитка доски. */
const Tile = memo(({ s, deed, when, on }: Pick<LineProps, "s" | "deed" | "when" | "on">) => <div className="tile"><SessionLine s={s} deed={deed} when={when} onPick={() => on.open(s.callsign)} /></div>);
/** Открытый разговор на картину подписан сам: список вокруг рисуется — он стоит. */
const Talk = memo(Conversation);

/** Шапка списка: поиск на месте заголовка, фильтр и «Вид списка». Вид помнит устройство — шапка читает его сама. */
const Head = memo(function Head({ q, setQ, finding, setFinding, field, found, filters, filter, pickFilter, editFilters, wide, toBoard, openFirst }: { q: string; setQ: (q: string) => void; finding: boolean; setFinding: (v: boolean) => void; field: RefObject<HTMLInputElement | null>; /** сколько найдено; не ищут — нет */ found?: number; filters: Filter[]; filter: Filter; pickFilter: (id: string) => void; editFilters: (v: boolean) => void; wide: boolean; toBoard: () => void; openFirst: () => void }) {
  const [view, setView] = useLocal<"list" | "board">("work.view", "list"), [groupBy, setGroupBy] = useLocal<"project" | "machine">("work.group", "project"), [nested, setNested] = useLocal("work.nested", true), [spaced, setSpaced] = useLocal("work.spaces", true), [parts, setParts] = useLocal<RowParts>("work.row", ROW_PARTS);
  return (
      <div className="pane-head" style={{ flexWrap: "nowrap" }}>
      {finding || found !== undefined ? (
        <TextInput ref={field} size="xs" className="find" aria-label="Поиск сессии" placeholder="Название или позывной" leftSection={<IconSearch size={14} />} value={q} onChange={(e) => setQ(e.currentTarget.value)}
          onBlur={() => found === undefined && setFinding(false)}
          onKeyDown={(e) => { if (e.key === "Enter") openFirst(); if (e.key === "Escape") { setQ(""); setFinding(false); } }}
          rightSection={<><span className="n">{found}</span><ActionIcon size="xs" variant="subtle" aria-label="Закрыть поиск" onMouseDown={(e) => e.preventDefault()} onClick={() => { setQ(""); setFinding(false); }}><IconX size={13} /></ActionIcon></>} rightSectionWidth={56} />
      ) : (
        <>
          <h1>Работа</h1>
          <Tooltip label="Поиск: название или позывной"><ActionIcon variant="default" size="md" aria-label="Поиск сессии" onClick={() => setFinding(true)}><IconSearch size={15} /></ActionIcon></Tooltip>
        </>
      )}
      <Menu position="bottom-end" withinPortal>
        <Menu.Target><Button size="compact-sm" variant="default" leftSection={<IconFilter size={14} />} aria-label="Фильтр списка">{filter.name}</Button></Menu.Target>
        <Menu.Dropdown>
          {filters.map((f) => <Menu.Item key={f.id} onClick={() => pickFilter(f.id)} leftSection={f.id === filter.id ? <IconCheck size={14} /> : <span style={{ width: 14, display: "inline-block" }} />}>{f.name}</Menu.Item>)}
          <Menu.Divider />
          <Menu.Item onClick={() => editFilters(true)}>Свои фильтры…</Menu.Item>
        </Menu.Dropdown>
      </Menu>
      {/* настройка вида — окошко у кнопки: список под ним меняется сразу, и варианты сравниваются на глазах */}
      <Popover position="bottom-end" withinPortal>
        <Popover.Target><Tooltip label="Вид списка"><ActionIcon variant="default" size="md" aria-label="Вид списка"><IconAdjustmentsHorizontal size={15} /></ActionIcon></Tooltip></Popover.Target>
        <Popover.Dropdown>
          <Stack gap="xs">
            {wide && <SegmentedControl size="xs" fullWidth value={view} onChange={(v) => (setView(v), v === "board" && toBoard())} data={[{ value: "list", label: "Список" }, { value: "board", label: "Доска" }]} aria-label="Вид" />}
            <SegmentedControl size="xs" fullWidth value={groupBy} onChange={(v) => setGroupBy(v)} data={[{ value: "project", label: "По проектам" }, { value: "machine", label: "По машинам" }]} aria-label="Группы" />
            <Switch size="xs" label="Неймспейсы" checked={spaced} onChange={(e) => setSpaced(e.currentTarget.checked)} />
            <Switch size="xs" label="Дочерние под родителем" checked={nested} onChange={(e) => setNested(e.currentTarget.checked)} />
            <Switch size="xs" label="Позывной и владелец" checked={parts.call} onChange={(e) => setParts({ ...parts, call: e.currentTarget.checked })} />
            <Switch size="xs" label="Чем занята" checked={parts.doing} onChange={(e) => setParts({ ...parts, doing: e.currentTarget.checked })} />
            <Switch size="xs" label="Время" checked={parts.when} onChange={(e) => setParts({ ...parts, when: e.currentTarget.checked })} />
          </Stack>
        </Popover.Dropdown>
      </Popover>
    </div>
  );
}, alike);

export function Work() {
  const { callsign } = useParams();
  const { pathname } = useLocation();
  const go = useNavigate();
  const wide = useWide();
  const picture = useFleet(), me = picture.you?.person ?? "";
  const people = useCall(peopleList, {});
  const prefs = useMyPrefs();
  // вид, выбранный фильтр и свёрнутые проекты помнит это устройство; фильтры, закрепление и порядок — настройки человека
  const [view] = useLocal<"list" | "board">("work.view", "list");
  const [filterId, setFilterId] = useLocal("work.filter", "mine");
  const [closed, setClosed] = useLocal<string[]>("work.closed", []);
  // «Вид списка»: по чему группировать и ставить ли дочерние под родителем — помнит устройство
  const [groupBy] = useLocal<"project" | "machine">("work.group", "project");
  const [nested] = useLocal("work.nested", true);
  // неймспейсы: строки проекта собраны по первому слову позывного — помнит устройство
  const [spaced] = useLocal("work.spaces", true);
  // поиск по названию и позывному: идёт по всем сессиям, мимо фильтра и свёрнутого
  const [q, setQ] = useState("");
  const find = useRef<HTMLInputElement>(null);
  const asked = q.trim();
  // поле поиска встаёт на место заголовка в шапке списка: своей строки у него нет
  const [finding, setFinding] = useState(false);
  useEffect(() => { if (finding) find.current?.focus(); }, [finding]);
  // состав строки списка: что в ней показывать — помнит устройство
  const [parts] = useLocal<RowParts>("work.row", ROW_PARTS);
  // последняя сессия, с которой человек работал, и ширина списка — помнит устройство
  const [last, setLast] = useLocal<string>("work.last", "");
  const split = useSplit({ key: "work.listw", initial: LIST_W, min: LIST_MIN, rest: TALK_MIN, cssVar: "--list", label: "Ширина списка" }, !!callsign && wide);
  const [editFilters, setEditFilters] = useState(false);
  const [rename, setRename] = useState<{ id: string; name: string } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const pins = (prefs.values.pins as string[] | undefined) ?? [];
  const order = (prefs.values.order as string[] | undefined) ?? [];
  const custom = (prefs.values.filters as Filter[] | undefined) ?? [];
  const projectOrder = (prefs.values.projects as string[] | undefined) ?? [];
  const filters = [...BUILTIN, ...custom];
  const filter = filters.find((f) => f.id === filterId) ?? BUILTIN[0];
  // доска — вид широкого экрана: на телефоне те же сессии идут списком
  // доска раскладывает по состояниям; найденное идёт одним списком и на ней
  const board = wide && !callsign && view === "board" && !asked;
  const { boards, hands, ready } = useBoards(people.data?.projects, picture.sessions);
  // место открытых сессий: правило — holding. Вид запоминается сразу, тикеты к нему — с первым чтением досок. Живёт, пока открыт экран «Работы»
  const poses = useRef(new Map<string, Pose>()), whole = useRef(false);
  const now = (c: string): Pose | undefined => { const s = picture.sessions[c]; return s && { s, hands: hands.get(c) }; };
  const seen = callsign ? now(callsign) : undefined;
  if (seen && !poses.current.has(seen.s.callsign)) poses.current.set(seen.s.callsign, seen);
  if (ready && !whole.current) { whole.current = true; for (const [c, was] of poses.current) poses.current.set(c, { ...was, hands: hands.get(c) }); }
  const stays = poses.current = holding(poses.current, now, callsign, me), key = [...stays.keys()].join();
  const placed = useMemo(() => posed(picture, stays), [picture.sessions, picture.you, key]); // eslint-disable-line react-hooks/exhaustive-deps
  // все сессии в порядке человека: по ним идёт поиск и в них встаёт перетащенная строка — сохранённый порядок не теряет тех, кого фильтр не показал
  const all = useMemo(() => rowsOf(placed, BUILTIN[1], pins, order), [placed, pins.join(), order.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => (asked ? all.filter((s) => found(s, asked)) : rowsOf(placed, filter, pins, order)), [all, filter, asked]); // eslint-disable-line react-hooks/exhaustive-deps
  const names = Object.fromEntries((people.data?.projects ?? []).map((p) => [p.id, p.name]));
  const groups = useMemo(() => (groupBy === "machine" ? groupsByMachine(rows) : groupsOf(rows, projectOrder, names)), [rows, projectOrder.join(), people.data, groupBy]); // eslint-disable-line react-hooks/exhaustive-deps
  // найденное идёт одним списком: без проектов, машин, складок, папок и отступов
  const blocks = useMemo((): Block[] => (asked ? [{ id: NO_PROJECT, name: "", rows, shut: false, start: "", quiet: true, secs: [{ level: -1, rows: treeOf(placed, rows, false) }] }] : groups.map((g) => {
    const shut = isShut(closed, g.project), cell = (s: SessionRow) => cellOf(s, me, (stays.get(s.callsign) ?? now(s.callsign))?.hands);
    return { id: g.project, name: g.name, rows: g.rows, shut, ...(shut ? { start: "", quiet: true, secs: [] } : layoutOf(g.rows, { id: g.project, picture: placed, cell, pins, closed, open: callsign, nested, spaced: spaced && groupBy === "project" })) };
  })), [groups, hands, spaced, nested, closed.join(), pins.join(), asked, callsign, me]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = blocks.flatMap((b) => b.secs.flatMap((x) => x.rows));
  const flat = shown.map((r) => r.s.callsign);
  // строка, в которой стоит открытая сессия: своя или строка свёрнутого родителя
  const held = callsign ? holderOf(shown, callsign) : undefined;
  const open = (c: string) => void go(`/work/${c}`);
  // открытая сессия запоминается; на широком экране «Работа» без сессии в адресе сразу открывает её — пустого разговора нет
  useEffect(() => {
    if (callsign && picture.sessions[callsign] && callsign !== last) setLast(callsign);
  }, [callsign, picture.sessions]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!picture.you || !wide || callsign || view !== "list") return;
    // человек уже ушёл с «Работы» (нажал «Новая сессия» до первой картины): экран ещё не снят, а адрес окна уже другой — его переход не перебивается
    const real = window.location.hash.slice(1).split("?")[0];
    if (real && real !== pathname) return;
    const pick = pickOpen(picture.sessions, flat, me, last);
    if (pick) go(`/work/${pick}`, { replace: true });
  }, [picture.sessions, wide, callsign, view]); // eslint-disable-line react-hooks/exhaustive-deps
  const move = (d: number) => {
    const at = held ? flat.indexOf(held) : -1;
    const next = flat[Math.max(0, Math.min(flat.length - 1, at + d))];
    if (next) open(next);
  };
  useHotkeys([["j", () => move(1)], ["k", () => move(-1)], ["/", () => setFinding(true)]]);
  // открытая сессия видна в списке: прокрутка к её строке
  const still = useRef(false);
  useEffect(() => {
    // открыли клеткой карты: человек смотрит на карту, список под ней не уезжает
    if (still.current) return void (still.current = false);
    if (held) box.current?.querySelector(`[data-call="${CSS.escape(held)}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [held, callsign]);
  // порядок проектов приходит после картины: список встал заново — смотреть его с начала, а не с места, где строка стояла раньше
  useEffect(() => {
    box.current?.scrollTo?.({ top: 0 });
    if (held) box.current?.querySelector(`[data-call="${CSS.escape(held)}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [projectOrder.join()]); // eslint-disable-line react-hooks/exhaustive-deps

  const drag = useRowDrag({
    box,
    onDrop: ({ id, before, group }) => {
      const s = picture.sessions[id];
      if (!s) return;
      const moved = (s.spec.project ?? NO_PROJECT) !== group, whole = all.map((r) => r.callsign);
      const place = moved ? before : within(blocks.find((b) => b.id === group)?.secs ?? [], whole, id, before);
      if (place === undefined) return;
      void prefs.save("order", reorder(whole, id, place));
      // строка упала в другой проект — меняется документ сессии
      if (moved) void act(sessionUpdate, { to: id, patch: { project: group || null } }, `${id} → ${names[group] ?? (group || "без проекта")}`);
    },
  });
  const pin = (c: string) => prefs.save("pins", pins.includes(c) ? pins.filter((p) => p !== c) : [...pins, c]);
  // свёрнутое — одним списком: проект, машина, складка, папка или сессия-родитель
  const toggle = (id: string, self?: boolean) => setClosed(toggled(closed, id, self));
  const [orderProjects, setOrderProjects] = useState(false);
  const saveName = async () => { if (rename?.name.trim() && await act(projectSet, { project: rename.id, name: rename.name.trim() }, "Проект переименован")) setRename(null); };
  const projectIds = groups.map((g) => g.project).filter((p) => p !== NO_PROJECT);
  const admin = !!picture.you?.admin;
  // с новыми действиями на каждый кадр рисовалась бы заново каждая строка: наружу идёт один объект, нынешнее он берёт из latest
  const acts = {
    open, pin: (c: string) => void pin(c), fold: toggle, grab: (c: string, e: PointerEvent) => drag.onPointerDown(c)(e), go: (to: string) => void go(to), order: () => setOrderProjects(true), rename: (id: string, name: string) => setRename({ id, name }),
    pick: (c: string) => { still.current = c !== callsign; open(c); }, back: () => void go("/work"), filter: setFilterId, board: () => void (callsign && go("/work")), first: () => void (flat[0] && open(flat[0])),
  };
  const latest = useRef(acts);
  latest.current = acts;
  const [on] = useState(() => Object.fromEntries(Object.keys(acts).map((k) => [k, (...a: never[]) => { const run: (...a: never[]) => void = latest.current[k as keyof typeof acts]; run(...a); }])) as typeof acts);

  return (
    <div ref={split.box} className={`panes${callsign ? " has-detail" : " solo"}${split.pulling ? " pulling" : ""}`} style={split.style}>
      <section className="pane list" aria-label="Работа">
        <Head q={q} setQ={setQ} finding={finding} setFinding={setFinding} field={find} found={asked ? rows.length : undefined} filters={filters} filter={filter} pickFilter={on.filter} editFilters={setEditFilters} wide={wide} toBoard={on.board} openFirst={on.first} />
        {board ? (
          <div className="board scroll">
            {STATE_GROUPS.map(([id, word]) => (
              <div key={id} className="col" aria-label={word}>
                <div className="grp" style={{ padding: "4px 6px" }}>{word}</div>
                {rows.filter((s) => groupOf(s, me) === id).map((s) => (
                  <Tile key={s.callsign} s={s} deed={deedOf(s, me, hands.get(s.callsign))} when={ago(s.last ?? s.since)} on={on} />
                ))}
              </div>
            ))}
          </div>
        ) : (
          <div className="scroll dragbox" ref={box}>
            {!rows.length && <div className="hole" style={{ height: "60%" }}>{asked ? "Ничего не найдено." : "Сессий нет. Клавиша N открывает новую."}</div>}
            {drag.line !== null && <div className="dragline" style={{ top: drag.line }} />}
            {blocks.map((b) => {
              const real = b.id !== NO_PROJECT && groupBy === "project", tickets = humanOf(boards.get(b.id)), known = b.rows.map((s) => picture.sessions[s.callsign] ?? s);
              return (
                <div key={b.id} data-drop-group={asked ? undefined : b.id}>
                  {!asked && <Grp id={b.id} word={b.name} shut={b.shut} on={on} lit={b.shut ? litOf(known) : undefined} menu={real ? (admin ? "admin" : "own") : undefined}
                    plusTip={groupBy === "machine" ? "Новая сессия на машине" : "Новая сессия в проекте"} plusName={b.name} plus={newPath(groupBy === "machine" ? { machine: b.id.slice(1) } : real ? { project: b.id } : null)} />}
                  {!b.shut && !asked && (!b.quiet || tickets.length > 0) && <Sum project={b.id} rows={groupBy === "machine" ? known : Object.values(picture.sessions).filter((s) => (s.spec.project ?? NO_PROJECT) === b.id)} hands={hands} me={me} open={callsign} tickets={tickets} onPick={on.pick} />}
                  {b.secs.map(({ level, head, rows }, i) => <div key={head?.id ?? i} className={head ? "space" : undefined}>
                    {head && <Grp id={head.id} self={head.self} word={head.word} mono={head.prefix !== undefined} level={level} n={head.held.length} shut={head.shut} on={on} lit={head.shut && head.prefix !== undefined ? litOf(head.held) : undefined}
                      plusTip="Новая сессия в неймспейсе" plusName={head.prefix} plus={head.prefix === undefined ? undefined : newPath({ project: b.id, name: head.prefix + "-" })} />}
                    {rows.map(({ s: was, depth, kids, folded }) => {
                      const c = was.callsign, s = picture.sessions[c] ?? was, pinned = pins.includes(c), mine = hands.get(c);
                      // строка неймспейса стоит на шаг глубже своего заголовка; направляющие — по линии на каждый уровень выше строки
                      return (
                        <Line key={c} s={s} group={b.id} depth={depth + level + 1} on={on} parts={parts} selected={c === held} dragging={drag.dragging === c} free={groupBy === "project" && !asked}
                          call={shortCall(c, b.start)} deed={deedOf(s, me, mine)} when={ago(s.last ?? s.since)} why={whyMine(picture, s, pins)} owner={isMine(picture, s) ? undefined : personWord(s.by.includes("~") ? s.by.slice(s.by.indexOf("~")) : s.by)}
                          kids={kids} folded={!!folded} lit={folded && litOf(folded)} stuck={mine?.stuck} pin={pinned ? "on" : wide ? "off" : null} />
                      );
                    })}
                  </div>)}
                </div>
              );
            })}
          </div>
        )}
      </section>
      {split.edge}
      {callsign && (
        <section className="pane detail">
          <Talk callsign={callsign} onBack={on.back} />
        </section>
      )}
      <Page name="filters" opened={editFilters} onClose={() => setEditFilters(false)} title="Свои фильтры"><Filters filters={custom} save={(next) => void prefs.save("filters", next)} onClose={() => setEditFilters(false)} /></Page>
      <Page name="order" opened={orderProjects} onClose={() => setOrderProjects(false)} title="Порядок проектов">
        <Sortable ids={projectIds} label={(id) => names[id] ?? id} onOrder={(ids) => void prefs.save("projects", ids)} row={(id) => <div className="line" style={{ borderTop: 0 }}><span className="grow trunc">{names[id] ?? id}</span></div>} />
      </Page>
      <Page name="rename" opened={!!rename} onClose={() => setRename(null)} title="Переименовать проект">
        {rename && (
          <Stack gap="sm">
            <TextInput aria-label="Название проекта" value={rename.name} onChange={(e) => setRename({ ...rename, name: e.currentTarget.value })} autoFocus onKeyDown={(e) => e.key === "Enter" && void saveName()} />
            <Button disabled={!rename.name.trim()} onClick={() => void saveName()}>Сохранить</Button>
          </Stack>
        )}
      </Page>
    </div>
  );
}
