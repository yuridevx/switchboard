// «Работа»: сессии по проектам. Свои фильтры, список или доска, закрепление, свой порядок; строка переносится в другой проект мышью и пальцем.
import { found, peopleList, projectRemove, projectSet, sessionUpdate, type SessionRow, type Space, spacesOf } from "@sb/protocol";
import { ActionIcon, Button, Chip, Group, Menu, MultiSelect, Popover, SegmentedControl, Stack, Switch, TextInput, Tooltip } from "@mantine/core";
import { Page } from "../shell/Page.tsx";
import { useHotkeys } from "@mantine/hooks";
import { IconAdjustmentsHorizontal, IconCheck, IconChevronDown, IconChevronRight, IconDots, IconFilter, IconPencil, IconPin, IconPinFilled, IconPlus, IconSearch, IconTrash, IconX } from "@tabler/icons-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { act } from "../api.ts";
import { confirmDanger, Lamp, personWord, ROW_PARTS, SessionLine, useCall, useMyPrefs, useWide, type RowParts } from "../common.tsx";
import { newPath } from "../shell/NewSession.tsx";
import { useRowDrag } from "../lib/drag.ts";
import { Sortable } from "../lib/Sortable.tsx";
import { getLocal, useLocal } from "../lib/local.ts";
import { clampSplit, useSplit } from "../lib/Split.tsx";
import { ago, hhmm } from "../lib/time.ts";
import { BUILTIN, type Filter, groupsByMachine, groupsOf, heldBy, holderOf, litOf, NO_PROJECT, projectOf, reorder, rowsOf, shortCall, STATE_GROUPS, treeOf, type TreeRow, whyMine } from "../lib/work.ts";
import { Conversation, pairKey, type Side } from "../session/index.ts";
import { isMine, machineOfCall, useFleet } from "../store/fleet.ts";

const askLine = (s: SessionRow) => (s.ask ? (s.ask.kind === "plan" ? "ждёт решения по плану" : s.ask.text) : s.wait ? `ждёт сброса лимита до ${new Date(s.wait).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}` : s.rest ? `отдыхает до ${hhmm(s.rest)}${s.now ? ` · ${s.now.text}` : ""}` : s.doing);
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
  // неймспейсы: строки проекта собраны по первому слову позывного — помнит устройство
  const [spaced, setSpaced] = useLocal("work.spaces", true);
  // поиск по названию и позывному: идёт по всем сессиям, мимо фильтра и свёрнутого
  const [q, setQ] = useState("");
  const find = useRef<HTMLInputElement>(null);
  const asked = q.trim();
  // поле поиска встаёт на место заголовка в шапке списка: своей строки у него нет
  const [finding, setFinding] = useState(false);
  useEffect(() => { if (finding) find.current?.focus(); }, [finding]);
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
  // доска раскладывает по состояниям; найденное идёт одним списком и на ней
  const board = wide && !callsign && view === "board" && !asked;
  // все сессии в порядке человека: по ним идёт поиск и в них встаёт перетащенная строка — сохранённый порядок не теряет тех, кого фильтр не показал
  const all = useMemo(() => rowsOf(picture, BUILTIN[1]!, pins, order), [picture.sessions, picture.you, pins.join(), order.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => (asked ? all.filter((s) => found(s, asked)) : rowsOf(picture, filter, pins, order)), [all, filter, asked]); // eslint-disable-line react-hooks/exhaustive-deps
  const names = Object.fromEntries((people.data?.projects ?? []).map((p) => [p.id, p.name]));
  // найденное идёт одним списком: без проектов, машин, папок и отступов
  const groups = useMemo(() => (asked ? [{ project: NO_PROJECT, name: "", rows }] : groupBy === "machine" ? groupsByMachine(rows) : groupsOf(picture, rows, projectOrder, names)), [rows, projectOrder.join(), people.data, groupBy, asked]); // eslint-disable-line react-hooks/exhaustive-deps
  // строки группы деревом: пара — одной строкой, дочерние — под родителем; свёрнутый родитель держит своих потомков в своей строке
  const trees = useMemo(() => new Map(groups.map((g) => [g.project, treeOf(picture, g.rows, nested && !asked, asked ? [] : closed)])), [groups, nested, closed.join(), asked]); // eslint-disable-line react-hooks/exhaustive-deps
  // раскладка проекта: закреплённые сверху, дальше неймспейсы по алфавиту, одиночки — строками в конце. Ветка (корень и его дочерние) идёт целиком в неймспейс корня.
  const layouts = useMemo(() => new Map(groups.map((g) => {
    const blocks: TreeRow[][] = [];
    for (const r of trees.get(g.project)!) r.depth ? blocks.at(-1)!.push(r) : blocks.push([r]);
    const top = blocks.filter((b) => pins.includes(b[0]!.s.callsign));
    // в поиске неймспейсов нет: найденное идёт одним списком с полными позывными
    const { head, spaces, rest } = spaced && !asked && groupBy === "project" ? spacesOf(blocks.filter((b) => !top.includes(b)), (b) => b[0]!.s.callsign) : { head: "", spaces: [], rest: blocks.filter((b) => !top.includes(b)) };
    // папки — плоским списком в порядке показа: у каждой уровень, свои строки, все строки внутри и папки над ней
    type Sec = { id: string; space: string; prefix: string; level: number; rows: TreeRow[]; all: TreeRow[]; /** сессии папки: со ведомыми пар и свёрнутыми в родителя дочерними */ held: SessionRow[]; over: string[] };
    const secs: Sec[] = [{ id: "", space: "", prefix: "", level: -1, rows: top.flat(), all: [], held: [], over: [] }];
    const walk = (sp: Space<TreeRow[]>, level: number, over: string[]): TreeRow[] => {
      // как в папке файлов: сначала подпапки, потом свои строки — они идут отдельной записью без заголовка на том же уровне
      const sec: Sec = { id: `${g.project}/${sp.prefix}`, space: sp.space, prefix: sp.prefix, level, rows: [], all: [], held: [], over };
      secs.push(sec);
      const own = sp.items.flat(), under = [...over, sec.id];
      sec.all = [...sp.spaces.flatMap((x) => walk(x, level + 1, under)), ...own];
      sec.held = heldBy(g.rows, sec.all);
      secs.push({ id: "", space: "", prefix: "", level, rows: own, all: [], held: [], over: under });
      return sec.all;
    };
    spaces.forEach((sp) => walk(sp, 0, []));
    secs.push({ id: "", space: "", prefix: "", level: -1, rows: rest.flat(), all: [], held: [], over: [] });
    return [g.project, { head, secs }];
  })), [trees, spaced, groupBy, pins.join(), asked]); // eslint-disable-line react-hooks/exhaustive-deps
  const isShut = (id: string) => !asked && closed.includes(id);
  const shown = groups.flatMap((g) => { const l = layouts.get(g.project)!; return isShut(g.project) ? [] : l.secs.flatMap((sp) => (sp.over.some(isShut) || (sp.id && isShut(sp.id)) ? [] : sp.rows)); });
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
  useHotkeys([["j", () => move(1)], ["k", () => move(-1)], ["/", () => setFinding(true)]]);
  // открытая сессия видна в списке: прокрутка к её строке
  useEffect(() => {
    if (held) box.current?.querySelector(`[data-call="${CSS.escape(held)}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [held]);

  const drag = useRowDrag({
    box,
    onDrop: ({ id, before, group }) => {
      const s = picture.sessions[id];
      if (!s) return;
      // папка строки читается из позывного: в чужой папке своего проекта строка не встанет — такой бросок не принимается
      const moved = projectOf(picture, s) !== group;
      const secs = layouts.get(group)?.secs ?? [];
      const at = (c: string) => secs.findIndex((sp) => sp.rows.some((r) => r.s.callsign === c));
      if (!moved && at(id) !== (before === null ? secs.findLastIndex((sp) => sp.rows.length) : at(before))) return;
      void prefs.save("order", reorder(all.map((r) => r.callsign), id, before));
      // строка упала в другой проект — меняется документ сессии
      if (moved) void act(sessionUpdate, { to: id, patch: { project: group || null } }, `${id} → ${names[group] ?? (group || "без проекта")}`);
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
  const lamps = (hidden: SessionRow[]) => { const lit = litOf(hidden); return lit.length ? <span className="lamps">{lit.map((s) => <Lamp key={s.callsign} state={s.state} offline={offline(s)} />)}</span> : null; };

  return (
    <div ref={split.box} className={`panes${callsign ? " has-detail" : " solo"}${split.pulling ? " pulling" : ""}`} style={split.style}>
      <section className="pane list" aria-label="Работа">
        <div className="pane-head" style={{ flexWrap: "nowrap" }}>
          {finding || asked ? (
            <TextInput ref={find} size="xs" className="find" aria-label="Поиск сессии" placeholder="Название или позывной" leftSection={<IconSearch size={14} />} value={q} onChange={(e) => setQ(e.currentTarget.value)}
              onBlur={() => !asked && setFinding(false)}
              onKeyDown={(e) => { if (e.key === "Enter" && flat[0]) open(flat[0]); if (e.key === "Escape") { setQ(""); setFinding(false); } }}
              rightSection={<><span className="n">{asked ? rows.length : ""}</span><ActionIcon size="xs" variant="subtle" aria-label="Закрыть поиск" onMouseDown={(e) => e.preventDefault()} onClick={() => { setQ(""); setFinding(false); }}><IconX size={13} /></ActionIcon></>} rightSectionWidth={56} />
          ) : (
            <>
              <h1>Работа</h1>
              <Tooltip label="Поиск: название или позывной"><ActionIcon variant="default" size="md" aria-label="Поиск сессии" onClick={() => setFinding(true)}><IconSearch size={15} /></ActionIcon></Tooltip>
            </>
          )}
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
                <Switch size="xs" label="Неймспейсы" checked={spaced} onChange={(e) => setSpaced(e.currentTarget.checked)} />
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
                      <Lamp state={s.state} offline={offline(s)} rest={!!s.rest} />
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
            {!rows.length && <div className="hole" style={{ height: "60%" }}>{asked ? "Ничего не найдено." : "Сессий нет. Клавиша N открывает новую."}</div>}
            {drag.line !== null && <div className="dragline" style={{ top: drag.line }} />}
            {groups.map((g, gi) => {
              const shut = isShut(g.project);
              const l = layouts.get(g.project)!;
              const real = g.project !== NO_PROJECT && groupBy === "project";
              return (
                <div key={g.project} data-drop-group={asked ? undefined : g.project}>
                  {!asked && <div className="grp">
                    <button type="button" className="grp-name" aria-expanded={!shut} onClick={() => toggle(g.project)}>
                      {shut ? <IconChevronRight size={14} /> : <IconChevronDown size={14} />}<span className="trunc">{g.name}</span>
                    </button>
                    {shut && lamps(g.rows)}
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
                  </div>}
                  {!shut && l.secs.filter((sp) => !sp.over.some(isShut)).map((sp, si) => <div key={sp.id || si} className={sp.id ? "space" : undefined}>
                  {sp.id && (
                    <div className="grp sp" style={{ paddingLeft: 6 + Math.min(sp.level, 4) * 18 }}>
                      {Array.from({ length: Math.min(sp.level, 4) }, (_, k) => <span key={k} className="guide" style={{ left: 12 + k * 18 }} />)}
                      <button type="button" className="grp-name" aria-expanded={!isShut(sp.id)} onClick={() => toggle(sp.id)}>
                        {isShut(sp.id) ? <IconChevronRight size={12} /> : <IconChevronDown size={12} />}<span className="trunc mono">{sp.space}</span><span className="n">{sp.held.length}</span>
                      </button>
                      {isShut(sp.id) && lamps(sp.held)}
                      <span className="grp-acts"><Tooltip label="Новая сессия в неймспейсе"><ActionIcon size="xs" variant="subtle" aria-label={`Новая сессия: ${sp.prefix}`} onClick={() => go(newPath({ project: g.project, name: sp.prefix + "-" }))}><IconPlus size={13} /></ActionIcon></Tooltip></span>
                    </div>
                  )}
                  {!(sp.id && isShut(sp.id)) && sp.rows.map(({ s, depth, wing, kids, folded }) => {
                    const pinned = pins.includes(s.callsign);
                    const mine = isMine(picture, s);
                    // строка неймспейса стоит на шаг глубже своего заголовка; направляющие — по линии на каждый уровень выше строки
                    const d = depth + sp.level + 1;
                    return (
                      <div key={s.callsign} className={`rowwrap${drag.dragging === s.callsign ? " dragging" : ""}`} data-drag-id={s.callsign} data-drag-group={g.project} onPointerDown={groupBy === "project" && !asked ? drag.onPointerDown(s.callsign) : undefined}>
                        {Array.from({ length: Math.min(d, 4) }, (_, k) => <span key={k} className="guide" style={{ left: 12 + k * 18 }} />)}
                        {/* у родителя — шеврон: дочерние сворачиваются в его строку */}
                        {kids && (
                          <button type="button" className="kidsbtn" style={{ left: Math.min(d, 4) * 18 }} aria-expanded={!folded} aria-label={`${folded ? "Показать" : "Свернуть"} дочерние: ${s.callsign}`} onClick={() => toggle(s.callsign)}>
                            {folded ? <IconChevronRight size={12} /> : <IconChevronDown size={12} />}
                          </button>
                        )}
                        <SessionLine s={s} depth={d} wing={wing} call={shortCall(s.callsign, l.head)} lamps={folded && lamps(folded)} parts={parts} why={whyMine(picture, s, pins)} selected={s.callsign === held} onPick={() => open(s.callsign)} sub={<>
                          {askLine(s) ? <> · {askLine(s)}</> : s.state === "failed" ? <> · {s.error ?? "сбой"}</> : null}
                          {!mine && <> <span className="chip">{personWord(s.by.includes("~") ? s.by.slice(s.by.indexOf("~")) : s.by)}</span></>}
                          {(s.spec.pieces?.length ?? 0) > 1 && <> <span className="chip mono">{s.spec.pieces!.join(" + ")}</span></>}
                        </>} />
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
