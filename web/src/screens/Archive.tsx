// «Архив»: каталог разговоров флота с поиском по словам; разговор — той же лентой, что у живой сессии, с точками архива на их местах в ленте
// и линией точек по дням; поднять, копия, перенос, откат, вызовы модели, удаление. Разговор без точек (сессия без архива) только читается.
import { isRecord, peopleList, pointsDelete, pointsList, pointsStats, sessionHistory, talkFind, type ArchPoint, type FeedEvent, type OutputOf, type OutRecord, type PointGit, type TalkHit, type TalkRecord, type Usage } from "@sb/protocol";
import { ActionIcon, Badge, Button, Group, Loader, Menu, SegmentedControl, Select, Table, Text, TextInput } from "@mantine/core";
import { Page } from "../shell/Page.tsx";
import { useDebouncedValue } from "@mantine/hooks";
import { IconArrowLeft, IconDots, IconSearch } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { create } from "zustand";
import { act, api } from "../api.ts";
import { fold } from "../chat/fold.ts";
import { Failed, useCall, useWide } from "../common.tsx";
import { useModelWord } from "../lib/ModelPicker.tsx";
import { ago, byDay, bytesWord, day, hhmm, kilo, nPoints, nSessions } from "../lib/time.ts";
import { useSplit } from "../lib/Split.tsx";
import { type FeedEnv, FeedEnvProvider, placed, Rows } from "../session/index.ts";
import { useFleet } from "../store/fleet.ts";
import { DeleteTyped } from "../lib/DeleteTyped.tsx";
import { Raise, RAISE_TITLE, type RaiseKind, useRow } from "./archive/Raise.tsx";
import { fireCount } from "./fleet/Machines.tsx";

/** Живые сессии, которые точек в архив не сохраняют. */
export const bareOf = (live: Array<{ callsign: string; spec: { backup?: boolean } }>): string[] => live.filter((s) => !s.spec.backup).map((s) => s.callsign).sort();

/** Ветки линии точек: точка с base, которая не стоит сразу за своей основой, — начало ветки; ответ — глубина отступа и основа. */
export function branches(points: Array<{ point: string; base?: string }>): Record<string, { depth: number; from?: string }> {
  const out: Record<string, { depth: number; from?: string }> = {};
  points.forEach((p, i) => {
    const prev = points[i - 1]?.point;
    if (!p.base || p.base === prev) return void (out[p.point] = { depth: prev && out[prev] ? out[prev].depth : 0 });
    out[p.point] = { depth: (out[p.base]?.depth ?? 0) + 1, from: p.base };
  });
  return out;
}

/** Git точки словами: ветка и короткий номер коммита. */
function gitWord(git: string): string {
  const { branch, commit } = JSON.parse(git) as PointGit;
  return `${branch && branch !== "HEAD" ? `${branch} ` : ""}${commit.slice(0, 7)}`;
}

/** Запрос и фильтр архива живут, пока открыта страница: уход в другой раздел их не стирает. */
type Ui = { q: string; project: string | null };
const useArchiveUi = create<Ui & { set(p: Partial<Ui>): void }>((set) => ({ q: "", project: null, set: (p) => set(p) }));

/** Найденное слово — подсветкой в строке. */
export function Hit({ text, q }: { text: string; q: string }) {
  const at = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (at < 0) return <>{text}</>;
  return <>{text.slice(0, at)}<mark>{text.slice(at, at + q.length)}</mark>{text.slice(at + q.length)}</>;
}

/** Строки ленты, сложенные из найденных записей разговора, — отдельным куском: ключ строки начинается с места её записи. */
export function runsOfRecord<R extends { key: string }>(rows: R[], places: readonly number[] = []): Array<{ hit: boolean; rows: R[] }> {
  const out: Array<{ hit: boolean; rows: R[] }> = [];
  for (const r of rows) {
    const hit = places.some((seq) => r.key.startsWith(seq + ":"));
    const last = out.at(-1);
    if (last && last.hit === hit) last.rows.push(r);
    else out.push({ hit, rows: [r] });
  }
  return out;
}

/** Сводка архива от службы: всего и по машинам; машины с пустым архивом не показываются. */
export function statsLines(st: OutputOf<typeof pointsStats>): { total: string; machines: Array<{ machine: string; line: string }> } {
  const line = (x: { sessions: number; points: number; bytes: number }) => `${nSessions(x.sessions)} · ${nPoints(x.points)}${x.bytes ? ` · ${bytesWord(x.bytes)}` : ""}`;
  return { total: line(st), machines: st.machines.filter((m) => m.sessions > 0).sort((a, b) => b.bytes - a.bytes).map((m) => ({ machine: m.machine, line: `${m.machine}: ${line(m)}` })) };
}

/** Найденное в открытом разговоре: слово подсвечено; лента прокручена к найденной записи, а если её нет в ленте — к первому попаданию слова. */
function useHits(box: RefObject<HTMLElement | null>, q: string, ready: unknown) {
  useEffect(() => {
    const reg = (CSS as any).highlights as Map<string, unknown> | undefined;
    const Hl = (globalThis as any).Highlight;
    reg?.delete("hit");
    if (!q || !ready) return;
    // разметка ответов догружается отдельным куском: ищем, когда лента дорисована
    const timer = setTimeout(() => {
      const el = box.current;
      if (!el) return;
      const needle = q.toLowerCase(), ranges: Range[] = [];
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const text = (n.textContent ?? "").toLowerCase();
        for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + needle.length)) {
          const r = document.createRange();
          r.setStart(n, i);
          r.setEnd(n, i + needle.length);
          ranges.push(r);
        }
      }
      if (ranges.length && reg && Hl) reg.set("hit", new Hl(...ranges));
      const record = el.querySelector("[data-hit]");
      (record ?? ranges[0]?.startContainer.parentElement)?.scrollIntoView({ block: "center" });
    }, 250);
    return () => (clearTimeout(timer), void reg?.delete("hit"));
  }, [q, ready]);
}

/** Лента с точками: точка стоит на своём месте в разговоре — за последней строкой записи с местом не дальше места точки.
 *  Ключ строки начинается с места её записи; строка без места идёт с предыдущей. Точка раньше прочитанного отрезка в ленту не встаёт;
 *  у двух точек на одном месте в ленте стоит последняя. Ответ — куски ленты и точка в конце куска; куски после выбранной точки приглушаются. */
export function cutByPoints<R extends { key: string }>(rows: R[], points: Array<{ point: string; seq?: number }>): Array<{ rows: R[]; point?: string }> {
  const at = new Map<number, string>();
  for (const p of points) if (p.seq !== undefined) at.set(p.seq, p.point);
  const places = [...at.keys()].sort((a, b) => a - b);
  const out: Array<{ rows: R[]; point?: string }> = [];
  let cur: R[] = [], k = 0, first: number | undefined;
  /** точки с местом раньше before встают за уже набранными строками */
  const put = (before: number) => {
    for (; k < places.length && places[k] < before; k++) {
      if (first === undefined || places[k] < first) continue;
      out.push({ rows: cur, point: at.get(places[k]) });
      cur = [];
    }
  };
  for (const r of rows) {
    const seq = parseInt(r.key, 10);
    if (!Number.isNaN(seq)) (put(seq), (first ??= seq));
    cur.push(r);
  }
  put(Infinity);
  if (cur.length) out.push({ rows: cur });
  return out;
}

/** Вызовы модели в прочитанных записях разговора: записи ответа со счётом токенов; upto — до этого места (место точки). */
export const modelCalls = (records: readonly TalkRecord[], upto?: number): Array<OutRecord & { usage: Usage }> =>
  records.filter((r): r is OutRecord & { usage: Usage } => r.kind === "out" && !!r.usage && (upto === undefined || r.seq <= upto));

function Calls({ records, upto }: { records: readonly TalkRecord[]; upto?: number }) {
  const modelWord = useModelWord();
  const go = useNavigate();
  return (
    <div className="table-wrap" style={{ maxHeight: "60vh", overflowY: "auto" }}>
      <Table verticalSpacing={4} horizontalSpacing="sm" className="stack">
        <Table.Thead><Table.Tr><Table.Th>Когда</Table.Th><Table.Th>Модель</Table.Th><Table.Th ta="right">Ввод</Table.Th><Table.Th ta="right">Вывод</Table.Th><Table.Th ta="right">Из кэша</Table.Th><Table.Th ta="right">В кэш</Table.Th><Table.Th /></Table.Tr></Table.Thead>
        <Table.Tbody>
          {modelCalls(records, upto).map((x) => (
            <Table.Tr key={x.seq}>
              <Table.Td className="muted" style={{ whiteSpace: "nowrap" }}>{day(x.at)}, {hhmm(x.at)}</Table.Td>
              <Table.Td data-l="Модель" className="mono">{modelWord(x.model)}</Table.Td>
              <Table.Td data-l="Ввод" ta="right">{kilo(x.usage.in)}</Table.Td>
              <Table.Td data-l="Вывод" ta="right">{kilo(x.usage.out)}</Table.Td>
              <Table.Td data-l="Из кэша" ta="right">{kilo(x.usage.cached ?? 0)}</Table.Td>
              <Table.Td data-l="В кэш" ta="right">{kilo(x.usage.written ?? 0)}</Table.Td>
              <Table.Td ta="right"><Button size="compact-xs" variant="subtle" onClick={() => go(`/settings/proxy?talk=${encodeURIComponent(x.talk)}&seq=${x.seq}`)}>Правила</Button></Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </div>
  );
}

/** Сколько записей берёт страница разговора и сколько — дочитка до найденной записи (предел запроса истории). */
const PAGE = 80, REACH = 200;

/** Разговор из истории флота событиями ленты: отрезок с конца, earlier дочитывает предыдущий. reach — место найденной записи:
 *  она может лежать раньше прочитанного отрезка — дочитываем назад до её места; отказ дочитки её останавливает. */
function useHistory(talk: string, reach?: number) {
  const [events, setEvents] = useState<FeedEvent[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const first = useCall(sessionHistory, { talk, limit: PAGE });
  useEffect(() => {
    if (!first.data) return;
    setEvents(placed(first.data.records, first.data.troubles));
    setMore(first.data.cut);
    setLoading(false);
  }, [first.data]);
  const records = useMemo(() => events.filter(isRecord), [events]);
  const refused = useRef(false);
  const earlier = async (limit = PAGE) => {
    const before = records[0]?.seq;
    if (before === undefined) return;
    setLoading(true);
    const r = await act(sessionHistory, { talk, before, limit });
    refused.current = !r;
    setLoading(false);
    if (r) { setEvents((l) => [...placed(r.records, r.troubles), ...l]); setMore(r.cut); }
  };
  const reached = reach === undefined || !more || (records[0]?.seq ?? 0) <= reach;
  useEffect(() => {
    if (!reached && !loading && !refused.current) void earlier(REACH);
  }, [reached, loading, records.length]); // eslint-disable-line react-hooks/exhaustive-deps
  return { events, records, more, loading: loading && !first.error, error: first.error, retry: first.refetch, earlier, reached };
}

function Detail({ talk, found, q, onBack }: { talk: string; found?: TalkHit; q: string; onBack: () => void }) {
  const go = useNavigate();
  const wide = useWide();
  const you = useFleet((f) => f.you), modelWord = useModelWord();
  // точки разговора — у архива; у разговора сессии без архива ответ пуст
  const points = useQuery({ queryKey: [pointsList.name, { talk }], queryFn: () => api.call(pointsList, { talk }) });
  const s = points.data?.sessions[0];
  const history = useHistory(talk, found?.hit?.seq);
  const { events, records } = history;
  const callsign = found?.session ?? s?.callsign ?? records.at(-1)?.session;
  // «идёт» — поле live строки архива; строка самой сессии в картине — по её постоянному номеру: к ней идут переход в разговор, откат и перенос
  const live = !!s?.live;
  const row = useRow(s);
  // выбранная точка живёт в адресе: ссылкой можно поделиться
  const [sp, setSp] = useSearchParams();
  const point = sp.get("point") ?? undefined;
  const setPoint = (p?: string) => setSp((x) => { const n = new URLSearchParams(x); if (p) n.set("point", p); else n.delete("point"); return n; }, { replace: true });
  const [tab, setTab] = useState("talk");
  const [open, setOpen] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ kind: RaiseKind; point?: string } | { kind: "calls"; point?: string } | { kind: "delete" } | null>(null);
  // записи разговора → строки: свёртка у страницы одна, та же, что у живой сессии
  const view = useMemo(() => fold(events), [events]);
  // лента только читается: кто смотрит и имена людям — как у живой сессии, действий с сессией нет
  const env = useMemo<FeedEnv>(() => ({ canAct: false, me: you?.person }), [you?.person]);
  const feed = useRef<HTMLDivElement>(null);
  useHits(feed, q, history.reached ? events.length : 0);
  // точки — новые первыми, как их отдаёт архив; line — по времени: её читают ветки и лента
  const list = points.data?.points ?? [], last = list[0]?.point;
  const line = useMemo(() => [...(points.data?.points ?? [])].reverse(), [points.data]);
  const selected = point ?? last;
  const pointOf = (id?: string) => list.find((p) => p.point === id);
  // в ленте стоят точки этого разговора; у сессии архива могут быть точки и прежнего её разговора — они только в линии
  const parts = useMemo(() => cutByPoints(view.rows, line.filter((p) => p.talk === talk)), [view.rows, line, talk]);
  const selSeq = pointOf(selected)?.talk === talk ? pointOf(selected)?.seq : undefined;
  const selAt = selSeq === undefined ? -1 : parts.findIndex((p) => p.point !== undefined && pointOf(p.point)?.seq === selSeq);
  // удаляет владелец машины и админ — правило архива; владелец не назван — только админ
  const canDelete = !!s && !live && !row && !!you && (you.admin || s.owner === you.person);
  const days = byDay(list, (p) => p.at);
  const tree = branches(line);
  const pointRow = (p: ArchPoint) => {
    const isOpen = open === p.point;
    const br = tree[p.point];
    return (
      <div key={p.point} style={br?.depth ? { marginLeft: Math.min(br.depth, 3) * 14 } : undefined}>
        {br?.from && <div className="muted" style={{ fontSize: 11.5, padding: "2px 8px 0 32px" }}>ветка от {pointOf(br.from)?.label ?? `точки ${hhmm(pointOf(br.from)?.at ?? 0)}`}</div>}
        <div className={`pt${selected === p.point ? " sel" : ""}`} role="button" tabIndex={0} aria-expanded={isOpen} onClick={() => (setPoint(p.point === last ? undefined : p.point), setOpen(isOpen ? null : p.point))} onKeyDown={(e) => e.key === "Enter" && (setPoint(p.point === last ? undefined : p.point), setOpen(isOpen ? null : p.point))}>
          <i />
          <span style={{ minWidth: 0 }}><span className="trunc" style={{ display: "block" }}>{p.label ?? "точка"}</span><span className="muted" style={{ fontSize: 12 }}>{hhmm(p.at)}</span></span>
        </div>
        {isOpen && (
          <div style={{ padding: "2px 8px 10px 32px", fontSize: 12.5 }}>
            <div className="muted">{[p.bytes && bytesWord(p.bytes), p.git && gitWord(p.git), p.until ? `хранится до ${day(p.until)}` : p.point === last && "последняя, хранится без срока"].filter(Boolean).join(" · ")}</div>
            <Group gap={4} mt={6}>
              {row && <Button size="compact-xs" variant="default" onClick={() => setDialog({ kind: "rollback", point: p.point })}>Откатить сюда…</Button>}
              {!row && !live && <Button size="compact-xs" variant="default" onClick={() => setDialog({ kind: "raise", point: p.point })}>Поднять отсюда…</Button>}
              <Button size="compact-xs" variant="default" onClick={() => setDialog({ kind: "copy", point: p.point })}>Копия…</Button>
              <Button size="compact-xs" variant="subtle" onClick={() => setDialog({ kind: "calls", point: p.point })}>Вызовы модели</Button>
            </Group>
          </div>
        )}
      </div>
    );
  };
  const timeline = (
    <div className="timeline scroll" style={{ padding: "0 8px 12px" }}>
      {days.map(([word, ps]) => <div key={word}><div className="daygrp">{word}</div>{ps.map(pointRow)}</div>)}
    </div>
  );
  return (
    <>
      <div className="pane-head">
        <ActionIcon variant="subtle" className="narrow-only" aria-label="Назад" onClick={onBack}><IconArrowLeft size={18} /></ActionIcon>
        <div style={{ flex: "1 1 220px", minWidth: 0 }}>
          <div className="trunc" style={{ fontWeight: 600 }}>{found?.title ?? callsign}</div>
          <div className="trunc muted" style={{ fontSize: 12.5 }}><span className="mono">{callsign}</span>{s?.model ? ` · ${modelWord(s.model)}` : ""}</div>
        </div>
        {live && <Badge color="blue">идёт</Badge>}
        {row ? (
          // сессия стоит на машине: её место — «Работа»; здесь путь к ней, перенос и работа с точками
          <Button size="xs" onClick={() => go(`/work/${row.callsign}`)}>Открыть разговор</Button>
        ) : s && !live && <Button size="xs" onClick={() => setDialog({ kind: "raise", point })}>Поднять…</Button>}
        <Menu withinPortal position="bottom-end">
          <Menu.Target><ActionIcon variant="default" size="lg" aria-label="Действия с разговором"><IconDots size={16} /></ActionIcon></Menu.Target>
          <Menu.Dropdown>
            {s && row && <Menu.Item onClick={() => setDialog({ kind: "move" })}>Перенести на машину…</Menu.Item>}
            {s && <Menu.Item onClick={() => setDialog({ kind: "copy", point })}>Копия…</Menu.Item>}
            <Menu.Item onClick={() => setDialog({ kind: "calls", point })}>Вызовы модели</Menu.Item>
            {canDelete && <Menu.Item color="red" onClick={() => setDialog({ kind: "delete" })}>Удалить из архива…</Menu.Item>}
          </Menu.Dropdown>
        </Menu>
        {s && !wide && <SegmentedControl size="xs" w="100%" value={tab} onChange={setTab} data={[{ value: "talk", label: "Разговор" }, { value: "points", label: "Точки" }]} aria-label="Что показать" />}
      </div>
      {s && !wide && tab === "points" ? timeline : (
        <div className={`talk${s ? " with-insp" : ""}`} style={{ flex: 1 }}>
          <div className="feed" ref={feed}>
            <div className="feed-in">
              {history.more && <Button size="compact-xs" variant="default" loading={history.loading} style={{ alignSelf: "center" }} onClick={() => void history.earlier()}>Раньше</Button>}
              <FeedEnvProvider value={env}>
              {history.error ? <Failed error={history.error} retry={history.retry} /> : history.loading && !events.length ? <Loader size="sm" style={{ alignSelf: "center" }} /> : !events.length ? <div className="hole">Записей этого разговора в истории нет</div> : parts.map((part, i) => (
                // всё, что после выбранной точки, приглушено: так выглядит разговор «на точке»
                <div key={i} className={selAt >= 0 && i > selAt ? "after-point" : undefined} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  {runsOfRecord(part.rows, found?.hit ? [found.hit.seq] : undefined).map((run, j) => (run.hit
                    ? <div key={j} data-hit className="hit-record"><Rows rows={run.rows as never} view={view} /></div>
                    : <Rows key={j} rows={run.rows as never} view={view} />))}
                  {part.point && <div className="pointmark"><button type="button" aria-pressed={i === selAt} onClick={() => setPoint(part.point === last ? undefined : part.point)}>{pointOf(part.point)?.label ?? "точка"} · {hhmm(pointOf(part.point)?.at ?? 0)}</button></div>}
                </div>
              ))}
              </FeedEnvProvider>
            </div>
          </div>
          {s && <aside className="insp" aria-label="Точки"><div className="grp">Точки</div>{timeline}</aside>}
        </div>
      )}
      <Page opened={!!dialog} onClose={() => setDialog(null)} name={dialog?.kind} wide={dialog?.kind === "calls"}
        title={!dialog ? "" : dialog.kind === "calls" ? "Вызовы модели" : dialog.kind === "delete" ? "Удалить сессию из архива" : RAISE_TITLE[dialog.kind]}>
        {dialog?.kind === "calls" && <Calls records={records} upto={pointOf(dialog.point)?.talk === talk ? pointOf(dialog.point)?.seq : undefined} />}
        {s && dialog?.kind === "delete" && (
          <DeleteTyped name={s.callsign.split("@")[0]} body={`«${found?.title ?? s.callsign}» на ${s.machine}: ${nPoints(s.points)} будут удалены. Вернуть нельзя.`}
            onDelete={async () => { if (await act(pointsDelete, { sid: s.sid, ...(last ? { expect: last } : {}) }, "Удалено из архива")) { setDialog(null); onBack(); } }} />
        )}
        {s && dialog && (dialog.kind === "raise" || dialog.kind === "copy" || dialog.kind === "move" || dialog.kind === "rollback") && (
          // источник открытия — этот разговор флота
          <Raise kind={dialog.kind} s={{ ...s, talk }} point={dialog.point} onClose={() => setDialog(null)} onDone={(c) => { setDialog(null); go(`/work/${c}`); }} />
        )}
      </Page>
    </>
  );
}

export function Archive() {
  const { talk } = useParams();
  const go = useNavigate();
  const machines = useFleet((f) => f.machines);
  const sessions = useFleet((f) => f.sessions);
  const projects = useCall(peopleList, {});
  const ui = useArchiveUi();
  const [term] = useDebouncedValue(ui.q.trim(), 250);
  // каталог — разговоры из истории флота: живых, остановленных и удалённых сессий
  const list = useCall(talkFind, { ...(term ? { q: term } : {}), ...(ui.project ? { project: ui.project } : {}) });
  const rows = list.data?.talks ?? [];
  const [bare, setBare] = useState(false);
  const [byMachine, setByMachine] = useState(false);
  // сводка — от службы: всё, что лежит в архиве точек
  const stats = useCall(pointsStats, {});
  const st = stats.data ? statsLines(stats.data) : null;
  const noBackup = bareOf(Object.values(sessions));
  // «пожар»: машины без связи, чьи сессии ждут на точках архива
  const burning = Object.values(machines).map((m) => ({ m, n: fireCount(m, Object.values(sessions)) })).filter((x) => x.n > 0);
  const wide = useWide();
  const split = useSplit({ key: "archive.listw", initial: 340, min: 240, rest: 420, cssVar: "--list", label: "Ширина списка архива" }, !!talk && wide);
  return (
    <div ref={split.box} className={`panes${talk ? " has-detail" : " solo"}${split.pulling ? " pulling" : ""}`} style={split.style}>
      <section className="pane list" aria-label="Архив">
        <div className="pane-head">
          <h1>Архив</h1>
          <TextInput w="100%" size="sm" leftSection={<IconSearch size={15} />} placeholder="Слова из разговора" aria-label="Поиск по архиву" value={ui.q} onChange={(e) => ui.set({ q: e.currentTarget.value })} autoFocus={!talk} />
          <Select w="100%" size="xs" clearable placeholder="Проект" aria-label="Проект" data={(projects.data?.projects ?? []).map((p) => ({ value: p.id, label: p.name }))} value={ui.project} onChange={(project) => ui.set({ project })} />
        </div>
        <div className="scroll">
          {burning.map(({ m, n }) => (
            <div key={m.name} className="ban bad" style={{ margin: "8px 12px 0", display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <Text size="sm" style={{ flex: "1 1 180px", minWidth: 0 }}><span className="mono">{m.name}</span> без связи с {day(m.since)}, {hhmm(m.since)} · {nSessions(n)} ждут на последних точках</Text>
              <Button size="compact-xs" color="red" variant="light" onClick={() => go(`/machine/${m.name}`)}>Поднять на другой машине</Button>
            </div>
          ))}
          {st && !term && (
            <div className="sub" style={{ padding: "8px 14px 2px" }}>
              В архиве {st.total}
              {st.machines.length > 1 && <> · <button type="button" className="linklike" style={{ fontWeight: 400 }} aria-expanded={byMachine} onClick={() => setByMachine(!byMachine)}>по машинам</button></>}
              {noBackup.length > 0 && <> · <button type="button" className="linklike" style={{ fontWeight: 400 }} aria-expanded={bare} onClick={() => setBare(!bare)}>без архива: {noBackup.length}</button></>}
              {byMachine && <div style={{ paddingTop: 6 }}>{st.machines.map((m) => <div key={m.machine}>{m.line}</div>)}</div>}
              {bare && <div style={{ display: "flex", gap: 6, flexWrap: "wrap", paddingTop: 6 }}>{noBackup.map((c) => <Badge key={c} variant="default" className="mono" component="button" type="button" style={{ cursor: "pointer" }} onClick={() => go(`/work/${c}`)}>{c}</Badge>)}</div>}
            </div>
          )}
          {list.error ? <Failed error={list.error} retry={list.refetch} /> : !rows.length && !list.isLoading ? <div className="hole" style={{ height: "50%" }}>{term ? `Ничего не нашлось по «${term}»` : "Разговоров в истории нет"}</div> : null}
          {rows.map((t) => {
            const to = `/archive/${encodeURIComponent(t.talk)}`;
            return (
              <div key={t.talk} className={`row${t.talk === talk ? " sel" : ""}`} style={{ gridTemplateColumns: "minmax(0,1fr) auto" }} role="button" tabIndex={0} onClick={() => go(to)} onKeyDown={(e) => e.key === "Enter" && go(to)}>
                <div style={{ minWidth: 0 }}>
                  <div className="t trunc"><Hit text={t.title ?? t.session} q={term} /></div>
                  <div className="sub trunc"><span className="mono">{t.session}</span></div>
                  {t.hit && t.hit.text !== t.title && <div className="sub clamp2" style={{ marginTop: 3, color: "var(--mantine-color-text)" }}><Hit text={t.hit.text} q={term} /></div>}
                </div>
                <span className="when">{ago(t.last)}</span>
              </div>
            );
          })}
        </div>
      </section>
      {split.edge}
      {talk && (
        <section className="pane detail">
          <Detail key={talk + term} talk={talk} found={rows.find((t) => t.talk === talk)} q={term} onBack={() => go("/archive")} />
        </section>
      )}
    </div>
  );
}
