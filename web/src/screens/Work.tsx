// «Работа»: сессии по проектам. Свои фильтры, список или доска, закрепление, свой порядок; строка переносится в другой проект мышью и пальцем.
import { factoryGet, peopleList, projectRemove, projectSet, sessionUpdate, ticketList, type SessionRow, type Ticket } from "@sb/protocol";
import { ActionIcon, Button, Chip, Group, Menu, MultiSelect, Popover, SegmentedControl, Stack, Switch, TextInput, Tooltip } from "@mantine/core";
import { Page } from "../shell/Page.tsx";
import { useHotkeys } from "@mantine/hooks";
import { IconAdjustmentsHorizontal, IconCheck, IconChevronDown, IconChevronRight, IconDots, IconFilter, IconPencil, IconPin, IconPinFilled, IconPlus, IconTrash } from "@tabler/icons-react";
import { useQueries } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { act, api } from "../api.ts";
import { confirmDanger, Lamp, personWord, ROW_PARTS, rowMark, SessionLine, useCall, useMyPrefs, useWide, type RowParts } from "../common.tsx";
import { newPath } from "../shell/NewSession.tsx";
import { useRowDrag } from "../lib/drag.ts";
import { Sortable } from "../lib/Sortable.tsx";
import { getLocal, useLocal } from "../lib/local.ts";
import { clampSplit, useSplit } from "../lib/Split.tsx";
import { ago } from "../lib/time.ts";
import { BUILTIN, type Filter, foldOf, groupsByMachine, groupsOf, holderOf, isLit, litOf, mapOf, NO_PROJECT, projectOf, reorder, rowsOf, STATE_GROUPS, treeOf, whyMine } from "../lib/work.ts";
import { Conversation, pairKey, type Side } from "../session/index.ts";
import { isMine, machineOfCall, useFleet } from "../store/fleet.ts";

import { needsHuman } from "../lib/factory.ts";

/** Вставшие тикеты проектов, которые ждут человека: по сессии, которая их вела. Тот же запрос, что у «Фабрики». */
function useStuck(projects: string[]): Map<string, { by: Map<string, Ticket[]>; all: Ticket[] }> {
  return useQueries({
    queries: projects.map((project) => ({ queryKey: [ticketList.name, { project, state: "stop" }], queryFn: () => api.call(ticketList, { project, state: "stop" }), retry: false, refetchInterval: 30_000 })),
    combine: (qs) => new Map(projects.map((project, i) => {
      const all = (qs[i]?.data?.tickets ?? []).filter(needsHuman);
      const by = new Map<string, Ticket[]>();
      for (const t of all) if (t.session) (by.get(t.session) ?? (by.set(t.session, []), by.get(t.session)!)).push(t);
      return [project, { by, all }];
    })),
  });
}

const askLine = (s: SessionRow) => (s.ask ? (s.ask.kind === "plan" ? "ждёт решения по плану" : s.ask.text) : s.wait ? `ждёт сброса лимита до ${new Date(s.wait).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}` : s.doing);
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
        <SegmentedControl value={edit.who} onChange={(who) => set({ who: who as Filter["who"] })} data={[{ value: "mine", label: "Мои" }, { value: "all", label: "Все" }]} aria-label="Чьи сессии" />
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

/** Какую сессию «Работа» открывает сама: последнюю, с которой человек работал на этом устройстве; её нет — первую, что ждёт ответа; иначе самую свежую. */
export function pickOpen(sessions: Record<string, SessionRow>, shown: string[], last?: string): string | undefined {
  if (last && sessions[last]) return last;
  const rows = shown.map((c) => sessions[c]).filter((s): s is SessionRow => !!s);
  return (rows.find((s) => s.ask) ?? [...rows].sort((a, b) => (b.last ?? b.since) - (a.last ?? a.since))[0])?.callsign;
}

/** Ширина списка «Работы»: ни список, ни разговор не схлопываются. */
export const LIST_W = 280, LIST_MIN = 220, TALK_MIN = 420;
export const clampList = (w: number, total: number): number => clampSplit(w, total, LIST_MIN, TALK_MIN);

export function Work() {
  const { callsign } = useParams();
  const { pathname } = useLocation();
  const go = useNavigate();
  const wide = useWide();
  const picture = useFleet();
  const people = useCall(peopleList, {});
  const prefs = useMyPrefs();
  // вид, выбранный фильтр и свёрнутые проекты помнит это устройство; фильтры, закрепление и порядок — настройки человека
  const [view, setView] = useLocal<"list" | "board">("work.view", "list");
  const [filterId, setFilterId] = useLocal("work.filter", "mine");
  const [closed, setClosed] = useLocal<string[]>("work.closed", []);
  // «Вид списка»: по чему группировать и ставить ли дочерние под родителем — помнит устройство
  const [groupBy, setGroupBy] = useLocal<"project" | "machine">("work.group", "project");
  const [nested, setNested] = useLocal("work.nested", true);
  // состав строки списка: что в ней показывать — помнит устройство
  const [parts, setParts] = useLocal<RowParts>("work.row", ROW_PARTS);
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
  const filter = filters.find((f) => f.id === filterId) ?? BUILTIN[0]!;
  // доска — вид широкого экрана: на телефоне те же сессии идут списком
  const board = wide && !callsign && view === "board";
  const rows = useMemo(() => rowsOf(picture, filter, pins, order), [picture.sessions, picture.you, filter, pins.join(), order.join()]);
  const names = Object.fromEntries((people.data?.projects ?? []).map((p) => [p.id, p.name]));
  const groups = useMemo(() => (groupBy === "machine" ? groupsByMachine(rows) : groupsOf(picture, rows, projectOrder, names)), [rows, projectOrder.join(), people.data, groupBy]); // eslint-disable-line react-hooks/exhaustive-deps
  // строки группы деревом: пара — одной строкой, дочерние — под родителем; свёрнутый родитель держит своих потомков в своей строке
  // вставшая работа, которая ждёт человека, — у сессии, которая её вела
  // спрашиваются только проекты с фабрикой: у остальных тикетов нет
  const factories = useCall(factoryGet, {});
  const withFactory = new Set((factories.data?.projects ?? []).map((x) => x.project));
  const stuck = useStuck(groupBy === "project" ? groups.map((g) => g.project).filter((x) => withFactory.has(x)) : []);
  const stuckKey = [...stuck].map(([k, v]) => k + v.all.map((t) => t.id).join()).join("|");
  const me = picture.you?.person ?? "";
  // строкой стоит то, что требует глаз: работает, ждёт, упала, с непрочитанным, закреплённая, открытая, со вставшей работой — и головы их веток
  const [idleOpen, setIdleOpen] = useLocal<string[]>("work.idle", []);
  const folds = useMemo(() => new Map(groups.map((g) => {
    const st = stuck.get(g.project)?.by;
    const fold = foldOf(picture, g.rows, (s) => isLit(s) || !!rowMark(s, me) || pins.includes(s.callsign) || s.callsign === callsign || !!st?.has(s.callsign));
    return [g.project, { ...fold, tree: treeOf(picture, fold.rows, nested, closed), idleTree: treeOf(picture, fold.idle, nested, closed), map: mapOf(picture, g.rows) }];
  })), [groups, nested, closed.join(), stuckKey, callsign, pins.join(), me]); // eslint-disable-line react-hooks/exhaustive-deps
  const trees = useMemo(() => new Map(groups.map((g) => { const f = folds.get(g.project)!; return [g.project, [...f.tree, ...(idleOpen.includes(g.project) ? f.idleTree : [])]]; })), [folds, idleOpen.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = groups.flatMap((g) => (closed.includes(g.project) ? [] : trees.get(g.project)!));
  const flat = shown.map((r) => r.s.callsign);
  // строка, в которой стоит открытая сессия: своя, строка ведущего или строка свёрнутого родителя
  const held = callsign ? holderOf(shown, callsign) : undefined;
  // пара открывается той стороной, которую человек смотрел последней
  const open = (c: string) => {
    const wing = picture.sessions[c]?.spec.wing;
    go(`/work/${wing && picture.sessions[wing] && getLocal<Side>(pairKey(c), "lead") === "wing" ? wing : c}`);
  };
  // открытая сессия запоминается; на широком экране «Работа» без сессии в адресе сразу открывает её — пустого разговора нет
  useEffect(() => {
    if (callsign && picture.sessions[callsign] && callsign !== last) setLast(callsign);
  }, [callsign, picture.rev]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!picture.rev || !wide || callsign || view !== "list") return;
    // человек уже ушёл с «Работы» (нажал «Новая сессия» до первой картины): экран ещё не снят, а адрес окна уже другой — его переход не перебивается
    const real = window.location.hash.slice(1).split("?")[0];
    if (real && real !== pathname) return;
    const pick = pickOpen(picture.sessions, flat, last);
    if (pick) go(`/work/${pick}`, { replace: true });
  }, [picture.rev, wide, callsign, view]); // eslint-disable-line react-hooks/exhaustive-deps
  const move = (d: number) => {
    const at = held ? flat.indexOf(held) : -1;
    const next = flat[Math.max(0, Math.min(flat.length - 1, at + d))];
    if (next) open(next);
  };
  useHotkeys([["j", () => move(1)], ["k", () => move(-1)]]);
  // открытая сессия видна в списке: прокрутка к её строке
  useEffect(() => {
    if (held) box.current?.querySelector(`[data-call="${CSS.escape(held)}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [held]);

  const drag = useRowDrag({
    box,
    onDrop: ({ id, before, group }) => {
      const s = picture.sessions[id];
      if (!s) return;
      void prefs.save("order", reorder(rows.map((r) => r.callsign), id, before));
      // строка упала в другой проект — меняется документ сессии
      if (projectOf(picture, s) !== group) void act(sessionUpdate, { to: id, patch: { project: group || null } }, `${id} → ${names[group] ?? (group || "без проекта")}`);
    },
  });
  const pin = (c: string) => prefs.save("pins", pins.includes(c) ? pins.filter((p) => p !== c) : [...pins, c]);
  // свёрнутое — одним списком: проект, машина или сессия-родитель
  const toggle = (id: string) => setClosed(closed.includes(id) ? closed.filter((x) => x !== id) : [...closed, id]);
  const [orderProjects, setOrderProjects] = useState(false);
  const projectIds = groups.map((g) => g.project).filter((p) => p !== NO_PROJECT);
  const admin = !!picture.you?.admin;
  const offline = (s: SessionRow) => picture.machines[machineOfCall(s.callsign)]?.online === false;
  // свёрнутое — проект или родитель — показывает лампами, что в нём работает и ждёт человека
  // клетка карты: цвет — состояние, красная — ждёт человека или держит вставшую работу; нажатие открывает сессию
  const cell = (s: SessionRow, kind: string, stop?: boolean) => (
    <Tooltip key={s.callsign} label={`${s.title ?? s.spec.name} · ${s.callsign.slice(0, s.callsign.indexOf("@"))}${stop ? " · стоит работа" : s.doing ? ` · ${s.doing}` : ""}`} openDelay={150}>
      <button type="button" className={`cell ${kind} ${offline(s) ? "off" : stop ? "failed" : s.state}${s.callsign === callsign ? " sel" : ""}`} aria-label={s.callsign} onClick={() => open(s.callsign)} />
    </Tooltip>
  );
  const lamps = (hidden: SessionRow[]) => { const lit = litOf(hidden); return lit.length ? <span className="lamps">{lit.map((s) => <Lamp key={s.callsign} state={s.state} offline={offline(s)} />)}</span> : null; };

  return (
    <div ref={split.box} className={`panes${callsign ? " has-detail" : " solo"}${split.pulling ? " pulling" : ""}`} style={split.style}>
      <section className="pane list" aria-label="Работа">
        <div className="pane-head" style={{ flexWrap: "nowrap" }}>
          <h1>Работа</h1>
          <Menu position="bottom-end" withinPortal>
            <Menu.Target><Button size="compact-sm" variant="default" leftSection={<IconFilter size={14} />} aria-label="Фильтр списка">{filter.name}</Button></Menu.Target>
            <Menu.Dropdown>
              {filters.map((f) => <Menu.Item key={f.id} onClick={() => setFilterId(f.id)} leftSection={f.id === filter.id ? <IconCheck size={14} /> : <span style={{ width: 14, display: "inline-block" }} />}>{f.name}</Menu.Item>)}
              <Menu.Divider />
              <Menu.Item onClick={() => setEditFilters(true)}>Свои фильтры…</Menu.Item>
            </Menu.Dropdown>
          </Menu>
          {/* настройка вида — окошко у кнопки: список под ним меняется сразу, и варианты сравниваются на глазах */}
          <Popover position="bottom-end" withinPortal>
            <Popover.Target><Tooltip label="Вид списка"><ActionIcon variant="default" size="md" aria-label="Вид списка"><IconAdjustmentsHorizontal size={15} /></ActionIcon></Tooltip></Popover.Target>
            <Popover.Dropdown>
              <Stack gap="xs">
                {wide && <SegmentedControl size="xs" fullWidth value={view} onChange={(v) => (setView(v as "list" | "board"), callsign && v === "board" && go("/work"))} data={[{ value: "list", label: "Список" }, { value: "board", label: "Доска" }]} aria-label="Вид" />}
                <SegmentedControl size="xs" fullWidth value={groupBy} onChange={(v) => setGroupBy(v as "project" | "machine")} data={[{ value: "project", label: "По проектам" }, { value: "machine", label: "По машинам" }]} aria-label="Группы" />
                <Switch size="xs" label="Дочерние под родителем" checked={nested} onChange={(e) => setNested(e.currentTarget.checked)} />
                <Switch size="xs" label="Позывной и владелец" checked={parts.call} onChange={(e) => setParts({ ...parts, call: e.currentTarget.checked })} />
                <Switch size="xs" label="Чем занята" checked={parts.doing} onChange={(e) => setParts({ ...parts, doing: e.currentTarget.checked })} />
                <Switch size="xs" label="Время" checked={parts.when} onChange={(e) => setParts({ ...parts, when: e.currentTarget.checked })} />
              </Stack>
            </Popover.Dropdown>
          </Popover>
        </div>
        {board ? (
          <div className="board scroll">
            {STATE_GROUPS.map(([id, word, st]) => (
              <div key={id} className="col" aria-label={word}>
                <div className="grp" style={{ padding: "4px 6px" }}>{word}</div>
                {rows.filter((s) => st.includes(s.state)).map((s) => (
                  <div key={s.callsign} className="tile" role="button" tabIndex={0} onClick={() => go(`/work/${s.callsign}`)} onKeyDown={(e) => e.key === "Enter" && go(`/work/${s.callsign}`)}>
                    <Group gap={8} wrap="nowrap" align="start">
                      <Lamp state={s.state} offline={offline(s)} />
                      <div style={{ minWidth: 0, flex: 1 }}><div className="t trunc" style={{ fontWeight: 500 }}>{s.title ?? s.spec.name}</div><div className="sub trunc muted mono" style={{ fontSize: 12 }}>{s.callsign}</div></div>
                      <span className="muted" style={{ fontSize: 12, whiteSpace: "nowrap" }}>{ago(s.last ?? s.since)}</span>
                    </Group>
                    {askLine(s) && <div className="clamp2 muted" style={{ fontSize: 12.5, marginTop: 4 }}>{askLine(s)}</div>}
                  </div>
                ))}
              </div>
            ))}
          </div>
        ) : (
          <div className="scroll dragbox" ref={box}>
            {!rows.length && <div className="hole" style={{ height: "60%" }}>Сессий нет. Клавиша N открывает новую.</div>}
            {drag.line !== null && <div className="dragline" style={{ top: drag.line }} />}
            {groups.map((g, gi) => {
              const shut = closed.includes(g.project);
              const real = g.project !== NO_PROJECT && groupBy === "project";
              const fold = folds.get(g.project)!;
              return (
                <div key={g.project} data-drop-group={g.project}>
                  <div className="grp">
                    <button type="button" className="grp-name" aria-expanded={!shut} onClick={() => toggle(g.project)}>
                      {shut ? <IconChevronRight size={14} /> : <IconChevronDown size={14} />}<span className="trunc">{g.name}</span>
                    </button>
                    {(() => {
                      const human = stuck.get(g.project)?.all.length ?? 0;
                      const wait = g.rows.filter((s) => s.state === "waiting" || s.state === "failed").length + human, run = g.rows.filter((s) => s.state === "busy" || s.state === "starting").length, idle = g.rows.filter((s) => s.state === "idle").length;
                      return (
                        <span className="tally" aria-label={`ждут вас ${wait}, работают ${run}, свободны ${idle}`}>
                          {wait > 0 && <Tooltip label={human ? `Ждут вас: сессий ${wait - human}, вставших работ ${human}` : "Ждут вас"}><span className="n wait" role="button" onClick={() => human && real && go(`/factory/${g.project}`)}>{wait}</span></Tooltip>}
                          {run > 0 && <Tooltip label="Работают"><span className="n run">{run}</span></Tooltip>}
                          <Tooltip label="Свободны"><span className="n idle">{idle}</span></Tooltip>
                        </span>
                      );
                    })()}
                    <span className="grp-acts">
                      <Tooltip label={groupBy === "machine" ? "Новая сессия на машине" : "Новая сессия в проекте"}><ActionIcon size="xs" variant="subtle" aria-label={`Новая сессия: ${g.name}`} onClick={() => go(newPath(groupBy === "machine" ? { machine: g.project.slice(1) } : real ? { project: g.project } : null))}><IconPlus size={13} /></ActionIcon></Tooltip>
                      {real && (
                        <Menu withinPortal position="bottom-end">
                          <Menu.Target><ActionIcon size="xs" variant="subtle" aria-label={`Действия с проектом ${g.name}`}><IconDots size={13} /></ActionIcon></Menu.Target>
                          <Menu.Dropdown>
                            <Menu.Item onClick={() => setOrderProjects(true)}>Порядок проектов…</Menu.Item>
                            {admin && <Menu.Item onClick={() => setRename({ id: g.project, name: g.name })}>Переименовать</Menu.Item>}
                            {admin && <Menu.Item color="red" onClick={() => confirmDanger({
                              title: `Удалить проект «${g.name}»?`, confirm: "Удалить",
                              body: "Люди проекта перестанут доставать до машин друг друга через него. Сессии останутся и встанут в «Без проекта».",
                              onConfirm: async () => (await act(projectRemove, { project: g.project }, "Проект удалён")),
                            })}>Удалить</Menu.Item>}
                          </Menu.Dropdown>
                        </Menu>
                      )}
                    </span>
                  </div>
                  {/* карта проекта: клетка — сессия, ветка — рядом; есть, когда не каждая сессия стоит строкой */}
                  {!shut && (fold.idle.length > 0 || fold.cells.size > 0) && (
                    <div className="cellmap" aria-label={`Карта: ${g.name}`}>
                      {fold.map.map((cl) => (
                        <span key={cl[0]!.s.callsign} className="cluster">
                          {cl.map(({ s, kind }) => cell(s, kind, stuck.get(g.project)?.by.has(s.callsign)))}
                        </span>
                      ))}
                    </div>
                  )}
                  {!shut && [...fold.tree, null, ...(idleOpen.includes(g.project) ? fold.idleTree : [])].map((r) => {
                    if (!r) return fold.idle.length ? (
                      <button key="idle" type="button" className="idlefold" aria-expanded={idleOpen.includes(g.project)} onClick={() => setIdleOpen(idleOpen.includes(g.project) ? idleOpen.filter((x) => x !== g.project) : [...idleOpen, g.project])}>
                        {idleOpen.includes(g.project) ? <IconChevronDown size={12} /> : <IconChevronRight size={12} />} Свободны · {fold.idle.length}
                      </button>
                    ) : null;
                    const { s, depth, wing, kids, folded } = r;
                    const pinned = pins.includes(s.callsign);
                    const mine = isMine(picture, s);
                    const stops = stuck.get(g.project)?.by.get(s.callsign);
                    const mates = fold.cells.get(s.callsign);
                    return (
                      <div key={s.callsign} className={`rowwrap${drag.dragging === s.callsign ? " dragging" : ""}`} data-drag-id={s.callsign} data-drag-group={g.project} onPointerDown={groupBy === "project" ? drag.onPointerDown(s.callsign) : undefined}>
                        {/* у родителя — шеврон: дочерние сворачиваются в его строку */}
                        {kids && (
                          <button type="button" className="kidsbtn" style={{ left: Math.min(depth, 4) * 18 }} aria-expanded={!folded} aria-label={`${folded ? "Показать" : "Свернуть"} дочерние: ${s.callsign}`} onClick={() => toggle(s.callsign)}>
                            {folded ? <IconChevronRight size={12} /> : <IconChevronDown size={12} />}
                          </button>
                        )}
                        <SessionLine s={s} depth={depth} wing={wing} lamps={<>{stops && <span className="stopmark" role="button" title={stops.map((t) => t.title).join("\n")} onClick={(e) => { e.stopPropagation(); go(stops.length === 1 ? `/factory/${g.project}/t/${stops[0]!.id}` : `/factory/${g.project}`); }}>стоп {stops.length}</span>}{folded && lamps(folded)}</>} parts={parts} why={whyMine(picture, s, pins)} selected={s.callsign === held} onPick={() => open(s.callsign)} sub={<>
                          {askLine(s) ? <> · {askLine(s)}</> : s.state === "failed" ? <> · {s.error ?? "сбой"}</> : null}
                          {!mine && <> <span className="chip">{personWord(s.by.includes("~") ? s.by.slice(s.by.indexOf("~")) : s.by)}</span></>}
                          {(s.spec.pieces?.length ?? 0) > 1 && <> <span className="chip mono">{s.spec.pieces!.join(" + ")}</span></>}
                        </>} />
                        {/* свободные потомки строки — клетками у неё */}
                        {mates && !folded && <div className="rowcells" style={{ paddingLeft: 40 + Math.min(depth, 4) * 18 }}>{mates.map((m, i) => cell(m, m.lead && mates[i - 1]?.callsign === m.lead ? "wing" : m.spec.wing ? "lead" : "one"))}</div>}
                        {/* закрепление: по наведению; на телефоне — в меню разговора, закреплённая помечена значком */}
                        {(wide || pinned) && (
                          <Tooltip label={pinned ? "Открепить" : "Закрепить"}>
                            <ActionIcon size="xs" variant="subtle" className={`pinbtn${pinned ? " on" : ""}`} aria-label={pinned ? "Открепить" : "Закрепить"} onClick={() => pin(s.callsign)}>
                              {pinned ? <IconPinFilled size={13} /> : <IconPin size={13} />}
                            </ActionIcon>
                          </Tooltip>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}
      </section>
      {split.edge}
      {callsign && (
        <section className="pane detail">
          <Conversation callsign={callsign} onBack={() => go("/work")} />
        </section>
      )}
      <Page name="filters" opened={editFilters} onClose={() => setEditFilters(false)} title="Свои фильтры"><Filters filters={custom} save={(next) => void prefs.save("filters", next)} onClose={() => setEditFilters(false)} /></Page>
      <Page name="order" opened={orderProjects} onClose={() => setOrderProjects(false)} title="Порядок проектов">
        <Sortable ids={projectIds} label={(id) => names[id] ?? id} onOrder={(ids) => void prefs.save("projects", ids)} row={(id) => <div className="line" style={{ borderTop: 0 }}><span className="grow trunc">{names[id] ?? id}</span></div>} />
      </Page>
      <Page name="rename" opened={!!rename} onClose={() => setRename(null)} title="Переименовать проект">
        {rename && (
          <Stack gap="sm">
            <TextInput aria-label="Название проекта" value={rename.name} onChange={(e) => setRename({ ...rename, name: e.currentTarget.value })} autoFocus
              onKeyDown={(e) => e.key === "Enter" && rename.name.trim() && void act(projectSet, { project: rename.id, name: rename.name.trim() }, "Проект переименован").then((r) => r && setRename(null))} />
            <Button disabled={!rename.name.trim()} onClick={async () => { if (await act(projectSet, { project: rename.id, name: rename.name.trim() }, "Проект переименован")) setRename(null); }}>Сохранить</Button>
          </Stack>
        )}
      </Page>
    </div>
  );
}
