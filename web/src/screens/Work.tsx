// «Работа»: сессии деревом — проект, сессия и те, кто под ней. Поиск, свои фильтры; место строки — часть документа сессии, меняют его мышь, палец, меню строки и сами сессии.
import { asks, found, isUp, machineOf, peopleList, projectRemove, projectSet, sessionOpen, sessionRemove, sessionStop, sessionUpdate, type SessionRow, type WsRow, works } from "@sb/protocol";
import { ActionIcon, Button, Chip, Group, Menu, MultiSelect, SegmentedControl, Stack, Text, TextInput, Tooltip } from "@mantine/core";
import { Page } from "../shell/Page.tsx";
import { useHotkeys } from "@mantine/hooks";
import { IconAdjustmentsHorizontal, IconArrowBarToLeft, IconArrowDown, IconArrowUp, IconCheck, IconChevronDown, IconChevronRight, IconCornerDownRight, IconDots, IconFilter, IconFolder, IconFolderOpen, IconFolderPlus, IconMessagePlus, IconGripVertical, IconPencil, IconPlus, IconSearch, IconTrash, IconX } from "@tabler/icons-react";
import { memo, type PointerEvent, type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { act } from "../api.ts";
import { ago } from "../lib/time.ts";
import { confirmDanger, heldMark, Mark, SessionLine, useCall, useMyPrefs, useWide, type RowParts } from "../common.tsx";
import { KEY } from "../shell/nav.ts";
import { newPath } from "../shell/NewSession.tsx";
import { useRowDrag } from "../lib/drag.ts";
import { Sortable } from "../lib/Sortable.tsx";
import { useLocal } from "../lib/local.ts";
import { useSplit } from "../lib/Split.tsx";
import { atBefore, atOf, BUILTIN, type Filter, groupsOf, isShut, labelsOf, matches, nameOfRow, type Node, NO_PROJECT, rowsOf, seenOf, STATE_GROUPS, toggled, treeOf, whyMine } from "../lib/work.ts";
import { Conversation, Place, putAt } from "../session/index.ts";
import { useFleet } from "../store/fleet.ts";
import { Asks, deedOf, Held, humanOf, Sum, useBoards, useView } from "./WorkTop.tsx";

/** Проект списка со своим деревом. */
type Block = { id: string; name: string; rows: SessionRow[]; shut: boolean; nodes: Node[] };
const blank = (): Filter => ({ id: "f" + Date.now().toString(36), name: "", who: "all", states: [], projects: [], machines: [] });

/** Свои фильтры: создать, править, порядок, удалить. Лежат в настройках человека и видны на всех его устройствах. */
function Filters({ filters, save, onClose }: { filters: Filter[]; save: (next: Filter[]) => void; onClose: () => void }) {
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

/** Какую сессию «Работа» открывает сама — из всех, что подошли под фильтр: последнюю, с которой человек работал на этом устройстве; её нет — первую, что ждёт его ответа; иначе самую свежую. */
export function pickOpen(sessions: Record<string, SessionRow>, shown: string[], me: string, last?: string): string | undefined {
  if (last && sessions[last]) return last;
  const rows = shown.map((c) => sessions[c]).filter((s): s is SessionRow => !!s);
  return (rows.find((s) => asks(s, me)) ?? [...rows].sort((a, b) => (b.last ?? b.since) - (a.last ?? a.since))[0])?.callsign;
}

/** Ширина списка «Работы»: ни список, ни разговор не схлопываются. */
export const LIST_W = 340, LIST_MIN = 220, TALK_MIN = 420;

/** Фраза «сейчас» старше последней работы на час — рядом встаёт её возраст: она могла устареть. */
const STALE = 3_600_000;
/** Кто под свёрнутым — проектом или сессией: сколько упало, ждёт ответа и работает. */
function Tally({ of }: { of: SessionRow[] }) {
  const n = { failed: 0, waiting: 0, busy: 0 };
  for (const s of of) if (s.state === "failed") n.failed++; else if (s.ask) n.waiting++; else if (works(s)) n.busy++;
  return <>{([["failed", "упали"], ["waiting", "ждут ответа"], ["busy", "работают"]] as const).map(([k, word]) => n[k] > 0 && <span key={k} className="tally" title={`${word}: ${n[k]}`}><i className={`lamp ${k}`} />{n[k]}</span>)}</>;
}

/** Действия списка: один объект на всё его время — нынешнее берут при нажатии. */
type On = { open: (c: string) => void; /** место: выше, ниже, под кем */ shift: (c: string, d: -1 | 1) => void; place: (c: string) => void; root: (c: string) => void; name: (c: string) => void; drop: (c: string) => void; fold: (id: string, self?: boolean) => void; grab: (c: string, e: PointerEvent) => void; go: (to: string) => void; order: () => void; rename: (id: string, name: string) => void; /** новая папка — под сессией или в корне проекта */ folder: (project: string, top?: string) => void };
type LineProps = {
  s: SessionRow; group: string; depth: number; on: On; parts: RowParts; selected: boolean; dragging: boolean; /** на неё кладут */ target: boolean; /** строку можно взять и перенести */ free: boolean;
  /** имя в строке; тёзок различает имя сессии */ label: string; tag?: string;
  /** слова строки: дело и его возраст, как давно, почему в «Моих», чья */ deed?: string; aged?: string; when: string; why: string;
  /** все, кто под ней */ all?: SessionRow[]; shut: boolean; /** тикеты в руках: они стоят */ stuck?: WsRow[]; /** остальные */ holds?: WsRow[]; me: string;
  /** мышь: ручка и меню строки по наведению; на телефоне место — в меню разговора */ acts: boolean;
};
/** Свойства те же — строка не рисуется: списки сверяются по содержимому, их складывают заново на каждый кадр. */
const alike = <P extends object>(a: P, b: P): boolean => (Object.keys({ ...a, ...b }) as Array<keyof P>).every((k) => {
  const x: unknown = a[k], y: unknown = b[k];
  return Object.is(x, y) || (Array.isArray(x) && Array.isArray(y) && x.length === y.length && x.every((v, i) => Object.is(v, y[i])));
});
/** Заголовок проекта: свернуть, счёт свёрнутого, вопросы человеку, новая сессия. */
const Grp = memo(function Grp({ id, word, rows, me, shut, on, asks, menu }: { id: string; word: string; rows: SessionRow[]; me: string; shut: boolean; on: On; asks?: WsRow[]; menu?: "own" | "admin" }) {
  const I = shut ? IconChevronRight : IconChevronDown;
  return (
    <div className="grp">
      <button type="button" className="grp-name" aria-expanded={!shut} onClick={() => on.fold(id)}><I size={14} /><span className="trunc">{word}</span><span className="n">{rows.length}</span></button>
      {asks && <Asks project={id} tickets={asks} />}
      {shut && <span className="marks"><Tally of={rows} /><Mark mark={heldMark(rows, me)} /></span>}
      <span className="grp-acts">
        <Tooltip label="Новая сессия в проекте"><ActionIcon size="xs" variant="subtle" aria-label={`Новая сессия: ${word}`} onClick={() => on.go(newPath(id ? { project: id } : null))}><IconPlus size={13} /></ActionIcon></Tooltip>
        {menu && (
          <Menu withinPortal position="bottom-end">
            <Menu.Target><ActionIcon size="xs" variant="subtle" aria-label={`Действия с проектом ${word}`}><IconDots size={13} /></ActionIcon></Menu.Target>
            <Menu.Dropdown>
              <Menu.Item leftSection={<IconFolderPlus size={14} />} onClick={() => on.folder(id)}>Новая папка…</Menu.Item>
              <Menu.Divider />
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
    </div>
  );
}, alike);
/** Строка списка. Кадр об одной сессии рисует заново одну её: у остальных слова те же. Под сессией стоят другие — у строки шеврон и их счёт. */
const Line = memo(function Line({ s, group, depth: d, on, parts, selected, dragging, target, free, label, tag, deed, aged, when, why, all, shut, stuck, holds, me, acts }: LineProps) {
  const c = s.callsign, off = all && !isUp(s.state) && s.state !== "failed", F = shut ? IconFolder : IconFolderOpen;
  return (
    <div className={`rowwrap${all ? " over" : ""}${dragging ? " dragging" : ""}${target ? " target" : ""}`} data-drag-id={c} data-drag-group={group} data-depth={d} onPointerDown={free ? (e) => on.grab(c, e) : undefined}>
      {all && (
        <button type="button" className="kidsbtn" style={{ left: Math.min(d, 5) * 18 }} aria-expanded={!shut} aria-label={`${shut ? "Раскрыть" : "Свернуть"}: ${s.title ?? c}`} onClick={() => on.fold(s.serial ?? c, true)}>
          {shut ? <IconChevronRight size={12} /> : <IconChevronDown size={12} />}
        </button>
      )}
      <SessionLine s={s} label={label} tag={tag} depth={d} deed={deed} aged={aged} when={when} count={all?.length} glyph={off ? <F size={14} className="fold" role="img" aria-label="папка" /> : undefined} parts={parts} why={why} selected={selected} onPick={() => on.open(c)}
        lamps={<>{shut && all && <><Tally of={all} /><Mark mark={heldMark(all, me)} /></>}<Held project={s.spec.project ?? ""} stuck={stuck} holds={holds} /></>}
        pin={acts && <span className="rowacts">
          {/* одна кнопка вместо модели и времени: потянуть — перенести, нажать — меню */}
          <Menu withinPortal position="bottom-end" offset={4} width={232}>
            <Menu.Target><button type="button" className="handle" data-grab title={"Потянуть — перенести\nНажать — меню"} aria-label={`Место и действия: ${s.title ?? c}`} onClick={(e) => e.stopPropagation()}><IconGripVertical size={16} stroke={2} /></button></Menu.Target>
            <Menu.Dropdown onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
              <Menu.Item leftSection={<IconCornerDownRight size={15} />} onClick={() => on.place(c)}>Поставить под…</Menu.Item>
              <Menu.Item leftSection={<IconArrowUp size={15} />} onClick={() => on.shift(c, -1)}>Выше</Menu.Item>
              <Menu.Item leftSection={<IconArrowDown size={15} />} onClick={() => on.shift(c, 1)}>Ниже</Menu.Item>
              {s.spec.under && <Menu.Item leftSection={<IconArrowBarToLeft size={15} />} onClick={() => on.root(c)}>В корень проекта</Menu.Item>}
              <Menu.Divider />
              <Menu.Item leftSection={<IconMessagePlus size={15} />} onClick={() => on.go(newPath({ project: s.spec.project, under: c }))}>Новая сессия под ней</Menu.Item>
              <Menu.Item leftSection={<IconFolderPlus size={15} />} onClick={() => on.folder(s.spec.project ?? "", c)}>Новая папка под ней…</Menu.Item>
              <Menu.Divider />
              <Menu.Item leftSection={<IconPencil size={15} />} onClick={() => on.name(c)}>Переименовать…</Menu.Item>
              {off && <Menu.Item color="red" leftSection={<IconTrash size={15} />} onClick={() => on.drop(c)}>Убрать папку</Menu.Item>}
            </Menu.Dropdown>
          </Menu>
        </span>} />
    </div>
  );
}, alike);
/** Открытый разговор на картину подписан сам: список вокруг рисуется — он стоит. */
const Talk = memo(Conversation);

/** Выключатели вида: одна вещь — один выключатель. */
const SHOWS = [["call", "Позывной"], ["doing", "Чем занята"], ["ticket", "Тикет"], ["when", "Время"], ["asks", "Вопросы"], ["count", "Счёт"], ["map", "Карта"]] as const;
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
        <Menu.Target><Button size="compact-sm" variant="default" leftSection={<IconFilter size={14} />} aria-label="Фильтр списка">{filter.name}</Button></Menu.Target>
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

export function Work() {
  const { callsign } = useParams();
  const { pathname } = useLocation();
  const go = useNavigate();
  const wide = useWide();
  const picture = useFleet(), me = picture.you?.person ?? "";
  const people = useCall(peopleList, {});
  const prefs = useMyPrefs();
  // вид, выбранный фильтр и свёрнутые проекты помнит это устройство; фильтры, закрепление и порядок — настройки человека
  const [filterId, setFilterId] = useLocal("work.filter", "mine");
  const [closed, setClosed] = useLocal<string[]>("work.closed", []);
  // «Вид списка»: что стоит в строке и в шапке проекта — помнит устройство
  const [view] = useView();
  // поиск по названию и позывному: по сессиям выбранного фильтра, мимо свёрнутого
  const [q, setQ] = useState("");
  const find = useRef<HTMLInputElement>(null);
  const asked = q.trim();
  // этот поиск человек вывел за фильтр; следующий начинается снова внутри него
  const [past, setPast] = useState(false);
  if (past && !asked) setPast(false);
  // последняя сессия, с которой человек работал, и ширина списка — помнит устройство
  const [last, setLast] = useLocal<string>("work.last", "");
  const split = useSplit({ key: "work.listw", initial: LIST_W, min: LIST_MIN, rest: TALK_MIN, cssVar: "--list", label: "Ширина списка" }, !!callsign && wide);
  const [editFilters, setEditFilters] = useState(false);
  const [rename, setRename] = useState<{ id: string; name: string } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const custom = (prefs.values.filters as Filter[] | undefined) ?? [];
  const projectOrder = (prefs.values.projects as string[] | undefined) ?? [];
  const filters = [...BUILTIN, ...custom];
  const filter = filters.find((f) => f.id === filterId) ?? BUILTIN[0];
  const { boards, hands } = useBoards(people.data?.projects, picture.sessions);
  // все сессии по местам: соседей перетащенной строки берут отсюда — и тех, кого фильтр не показал
  const all = useMemo(() => rowsOf(picture, BUILTIN[1]), [picture.sessions, picture.you]); // eslint-disable-line react-hooks/exhaustive-deps
  const kept = useMemo(() => all.filter((s) => matches(picture, s, filter)), [all, filter]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => (asked ? (past ? all : kept).filter((s) => found(s, asked)) : kept), [all, kept, asked, past]);
  // найденное вне фильтра: сколько его — строкой под списком
  const beyond = useMemo(() => (asked ? all.filter((s) => found(s, asked)).length - rows.length : 0), [all, rows, asked]);
  const names = Object.fromEntries((people.data?.projects ?? []).map((p) => [p.id, p.name]));
  const groups = useMemo(() => groupsOf(rows, projectOrder, names), [rows, projectOrder.join(), people.data]); // eslint-disable-line react-hooks/exhaustive-deps
  // найденное идёт одним списком: без проектов и отступов
  const blocks = useMemo((): Block[] => (asked ? [{ id: NO_PROJECT, name: "", rows, shut: false, nodes: rows.map((s) => ({ s, kids: [], all: [], shut: false })) }]
    : groups.map((g) => { const shut = isShut(closed, g.project); return { id: g.project, name: g.name, rows: g.rows, shut, nodes: shut ? [] : treeOf(g.rows, closed) }; })), [groups, closed.join(), asked]); // eslint-disable-line react-hooks/exhaustive-deps
  const labels = useMemo(() => { const up = new Map(all.map((s) => [s.serial, s])); return new Map(groupsOf(all, [], {}).flatMap((g) => [...labelsOf(g.rows, (s) => (s.spec.under ? up.get(s.spec.under) : undefined))])); }, [all]);
  const flat = blocks.flatMap((b) => seenOf(b.nodes, callsign)).map((s) => s.callsign);
  const held = callsign && flat.includes(callsign) ? callsign : undefined;
  const open = (c: string) => void go(`/work/${c}`);
  // открытая сессия запоминается; на широком экране «Работа» без сессии в адресе сразу открывает её — пустого разговора нет
  useEffect(() => {
    if (callsign && picture.sessions[callsign] && callsign !== last) setLast(callsign);
  }, [callsign, picture.sessions]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!picture.you || !wide || callsign) return;
    // человек уже ушёл с «Работы» (нажал «Новая сессия» до первой картины): экран ещё не снят, а адрес окна уже другой — его переход не перебивается
    const real = window.location.hash.slice(1).split("?")[0];
    if (real && real !== pathname) return;
    const pick = pickOpen(picture.sessions, rows.map((s) => s.callsign), me, last);
    if (pick) go(`/work/${pick}`, { replace: true });
  }, [picture.sessions, wide, callsign]); // eslint-disable-line react-hooks/exhaustive-deps
  const move = (d: number) => {
    const at = held ? flat.indexOf(held) : -1;
    const next = flat[Math.max(0, Math.min(flat.length - 1, at + d))];
    if (next) open(next);
  };
  useHotkeys([["j", () => move(1), KEY], ["k", () => move(-1), KEY], ["/", () => find.current?.focus(), KEY]]);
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

  const ghost = useRef<HTMLDivElement>(null);
  const bySerial = new Map(Object.values(picture.sessions).map((s) => [s.serial, s]));
  /** Все, кто под сессией: ветка переезжает целиком. */
  const branchOf = (s: SessionRow, got = new Set<SessionRow>()): Set<SessionRow> => { for (const k of Object.values(picture.sessions)) if (k.spec.under && k.spec.under === s.serial && !got.has(k) && k !== s) (got.add(k), branchOf(k, got)); return got; };
  const [across, setAcross] = useState<{ s: SessionRow; branch: SessionRow[]; project: string; top: SessionRow | null; at: number } | null>(null);
  const drag = useRowDrag({
    box, nest: true, ghost, onRest: (id) => { const s = picture.sessions[id]; if (s?.serial && isShut(closed, s.serial, true)) toggle(s.serial, true); },
    onDrop: ({ id, before, group, into }) => {
      const s = picture.sessions[id], next = before ? picture.sessions[before] : undefined, branch = s ? [...branchOf(s)] : [];
      // кто сверху: строка, на которую положили, либо верхняя той, перед которой
      const top = into ? picture.sessions[into] : next ? bySerial.get(next.spec.under) : undefined;
      // под саму себя и под своего же подчинённого не кладут
      if (!s || top === s || (top && branch.includes(top))) return;
      const at = atBefore(peersOf(s, group, top), before ?? undefined);
      if (homeIs(s) !== group) return setAcross({ s, branch: branch.filter((x) => homeIs(x) === homeIs(s)), project: group, top: top ?? null, at });
      void putAt(s, { under: top?.serial ?? null, at }, top?.serial === s.spec.under || (!top && !s.spec.under) ? `${nameOfRow(s)} — на новом месте` : `${nameOfRow(s)} — под: ${nameOfRow(top)}`);
    },
  });
  /** Соседи: те, кто стоит под той же верхней в том же проекте, по местам и без самой сессии. */
  const peersOf = (s: SessionRow, project = homeIs(s), top = bySerial.get(s.spec.under)) => all.filter((x) => x !== s && homeIs(x) === project && (top ? x.spec.under === top.serial : !bySerial.has(x.spec.under)));
  /** Выше или ниже на одну строку среди соседей. */
  const shift = (c: string, d: -1 | 1) => {
    const s = picture.sessions[c], peers = peersOf(s), i = peers.filter((x) => atOf(x) < atOf(s)).length + (d < 0 ? -1 : 1);
    if (i >= 0 && i <= peers.length) void putAt(s, { at: atBefore(peers, peers[i]?.callsign) }, `${nameOfRow(s)} — ${d < 0 ? "выше" : "ниже"}`);
  };
  const [placing, setPlacing] = useState<string | null>(null), [naming, setNaming] = useState<{ c: string; name: string } | null>(null);
  const saveNaming = async () => { const { c, name } = naming!; setNaming(null); await act(sessionUpdate, { to: c, patch: { title: name.trim() || null } }); };
  /** Папку убирают, а те, кто под ней, встают туда, где стояла она. */
  const dropFolder = (c: string) => {
    const s = picture.sessions[c], kids = all.filter((x) => x.spec.under === s.serial);
    confirmDanger({ title: `Убрать папку «${nameOfRow(s)}»?`, confirm: "Убрать", body: `Сессии под ней (${kids.length}) останутся и встанут на уровень выше.`, onConfirm: async () => { for (const k of kids) await act(sessionUpdate, { to: k.callsign, patch: { under: s.spec.under ?? null } }); await act(sessionRemove, { to: c }); } });
  };
  const homeIs = (s: SessionRow) => s.spec.project ?? NO_PROJECT;
  const cross = async () => {
    const { s, branch, project, top, at } = across!;
    setAcross(null);
    for (const x of [s, ...branch]) await act(sessionUpdate, { to: x.callsign, patch: { project: project || null, ...(x === s ? { under: top?.serial ?? null, at } : {}) } });
  };
  // папка — сессия, которую ещё не запускали: место и модель — как у соседей, процесса нет, пока ей не напишут
  const [folder, setFolder] = useState<{ project: string; top?: string; name: string } | null>(null);
  const saveFolder = async () => {
    const { project, top, name } = folder!, near = (top ? picture.sessions[top] : undefined) ?? Object.values(picture.sessions).filter((s) => homeIs(s) === project).sort((a, b) => b.since - a.since)[0];
    if (!name.trim() || !near) return;
    setFolder(null);
    const made = await act(sessionOpen, { to: `@${machineOf(near.callsign)}`, number: true, spec: { name: "folder", title: name.trim(), cwd: near.spec.cwd, key: near.spec.key, model: near.spec.model, ...(project ? { project } : {}), under: (top && picture.sessions[top]?.serial) || null } });
    if (made) await act(sessionStop, { to: made.callsign });
  };
  // свёрнутое — одним списком: проект или сессия, под которой стоят
  const toggle = (id: string, self?: boolean) => setClosed(toggled(closed, id, self));
  const [orderProjects, setOrderProjects] = useState(false);
  const saveName = async () => { if (rename?.name.trim() && await act(projectSet, { project: rename.id, name: rename.name.trim() }, "Проект переименован")) setRename(null); };
  const projectIds = groups.map((g) => g.project).filter((p) => p !== NO_PROJECT);
  const admin = !!picture.you?.admin;
  // с новыми действиями на каждый кадр рисовалась бы заново каждая строка: наружу идёт один объект, нынешнее он берёт из latest
  const acts = {
    open, shift, place: setPlacing, root: (c: string) => { const s = picture.sessions[c]; void putAt(s, { under: null, at: Date.now() }, `${nameOfRow(s)} — в корне проекта`); }, name: (c: string) => setNaming({ c, name: nameOfRow(picture.sessions[c]) }), drop: dropFolder, fold: toggle, grab: (c: string, e: PointerEvent) => drag.onPointerDown(c)(e), go: (to: string) => void go(to), order: () => setOrderProjects(true), rename: (id: string, name: string) => setRename({ id, name }), folder: (project: string, top?: string) => setFolder({ project, top, name: "" }),
    filter: (id: string) => (setPast(false), setFilterId(id)), pick: (c: string) => { still.current = c !== callsign; open(c); }, back: () => void go("/work"), first: () => void (flat[0] && open(flat[0])),
  };
  const latest = useRef(acts);
  latest.current = acts;
  const [on] = useState(() => Object.fromEntries(Object.keys(acts).map((k) => [k, (...a: never[]) => { const run: (...a: never[]) => void = latest.current[k as keyof typeof acts]; run(...a); }])) as typeof acts);

  const line = (group: string, s: SessionRow, depth: number, n?: Node) => {
    const c = s.callsign, mine = view.ticket ? hands.get(c) : undefined, deed = deedOf(s, me);
    return <Line s={s} group={group} depth={depth} on={on} parts={view} selected={c === callsign} dragging={drag.dragging === c} target={drag.over?.into === c} free={!asked} me={me} label={labels.get(c)?.label ?? nameOfRow(s)} tag={labels.get(c)?.tag} all={n?.all.length ? n.all : undefined} shut={!!n?.shut}
      deed={deed.text} aged={deed.at && (s.last ?? s.since) - deed.at > STALE ? ago(deed.at) : undefined} when={ago(s.last ?? s.since)} why={whyMine(picture, s)}
      stuck={mine?.stuck} holds={mine?.holds} acts={wide && !asked} />;
  };
  /** Ветка: сессия и под ней её строки; под свёрнутым — только открытая сейчас сессия. */
  const branch = (group: string, n: Node, depth: number): ReactNode => {
    const here = n.shut ? n.all.find((s) => s.callsign === callsign) : undefined;
    return (
      <div key={n.s.callsign} className="branch" style={{ "--x": `${12 + (Math.min(depth, 5) - 1) * 18}px` } as React.CSSProperties}>
        {line(group, n.s, depth, n)}
        {here ? <div className="kids"><div className="branch" style={{ "--x": `${12 + Math.min(depth, 5) * 18}px` } as React.CSSProperties}>{line(group, here, depth + 1)}</div></div>
          : !n.shut && n.kids.length > 0 && <div className="kids">{n.kids.map((k) => branch(group, k, depth + 1))}</div>}
      </div>
    );
  };
  const held0 = drag.dragging ? picture.sessions[drag.dragging] : undefined, along = held0 ? branchOf(held0).size : 0;

  return (
    <div ref={split.box} className={`panes${callsign ? " has-detail" : " solo"}${split.pulling ? " pulling" : ""}`} style={split.style}>
      <section className="pane list" aria-label="Работа">
        <Head q={q} setQ={setQ} field={find} found={asked ? rows.length : undefined} filters={filters} filter={filter} pickFilter={on.filter} editFilters={setEditFilters} openFirst={on.first} />
        <div className="scroll dragbox" ref={box}>
          {!rows.length && !beyond && <div className="hole" style={{ height: "60%" }}>{asked ? "Ничего не найдено." : "Сессий нет. Клавиша N открывает новую."}</div>}
          {drag.line !== null && <div className="dragline" style={{ top: drag.line, left: 16 + 18 * Number(box.current?.querySelector<HTMLElement>(`[data-drag-id="${CSS.escape(drag.over?.before ?? "")}"]`)?.dataset.depth ?? 0) }} />}
          {blocks.map((b) => {
            const real = b.id !== NO_PROJECT, tickets = humanOf(boards.get(b.id));
            return (
              <div key={b.id} className="proj" data-drop-group={asked ? undefined : b.id}>
                {!asked && <Grp id={b.id} word={b.name} rows={b.rows} me={me} shut={b.shut} on={on} asks={view.asks && tickets.length ? tickets : undefined} menu={real ? (admin ? "admin" : "own") : undefined} />}
                {!b.shut && !asked && (view.count || view.map) && <Sum project={b.id} rows={Object.values(picture.sessions).filter((s) => homeIs(s) === b.id)} hands={hands} me={me} open={callsign} count={view.count} map={view.map} onPick={on.pick} />}
                {b.nodes.map((n) => branch(b.id, n, 0))}
              </div>
            );
          })}
          {beyond > 0 && <button type="button" className="linkbtn beyond" onClick={() => setPast(true)}>Ещё {beyond} вне фильтра «{filter.name}»</button>}
        </div>
      </section>
      {held0 && <div ref={ghost} className="dragghost">{held0.title ?? held0.spec.name}{along > 0 && <span className="n">и {along} под ней</span>}</div>}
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
      <Place s={placing ? picture.sessions[placing] : undefined} onClose={() => setPlacing(null)} />
      <Page name="naming" opened={!!naming} onClose={() => setNaming(null)} title="Имя">
        {naming && <Stack gap="sm"><TextInput aria-label="Имя" value={naming.name} onChange={(e) => setNaming({ ...naming, name: e.currentTarget.value })} autoFocus onKeyDown={(e) => e.key === "Enter" && void saveNaming()} /><Button onClick={() => void saveNaming()}>Сохранить</Button></Stack>}
      </Page>
      <Page name="across" opened={!!across} onClose={() => setAcross(null)} title="Перенести в другой проект">
        {across && <Stack gap="sm"><Text size="sm">«{across.s.title ?? across.s.spec.name}»{across.branch.length > 0 && ` и ${across.branch.length} под ней`} → {names[across.project] ?? "Без проекта"}. У них сменится память проекта и доступные аккаунты.</Text><Group><Button onClick={() => void cross()}>Перенести{across.branch.length > 0 && ` ${across.branch.length + 1}`}</Button><Button variant="default" onClick={() => setAcross(null)}>Отменить</Button></Group></Stack>}
      </Page>
      <Page name="folder" opened={!!folder} onClose={() => setFolder(null)} title="Новая папка">
        {folder && <Stack gap="sm"><TextInput aria-label="Название папки" value={folder.name} onChange={(e) => setFolder({ ...folder, name: e.currentTarget.value })} autoFocus onKeyDown={(e) => e.key === "Enter" && void saveFolder()} /><Button disabled={!folder.name.trim()} onClick={() => void saveFolder()}>Создать</Button></Stack>}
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
