// «Архив»: каталог разговоров флота с поиском по словам; разговор — той же лентой, что у живой сессии; поднять, копия, перенос, вызовы модели,
// удаление. Разговор, памяти которого в архиве нет, только читается.
import { isRecord, peopleList, pointsDelete, pointsList, pointsStats, sessionHistory, sessionName, talkFind, type FeedEvent, type OutputOf, type OutRecord, type TalkHit, type TalkRecord, type Usage } from "@sb/protocol";
import { ActionIcon, Badge, Button, Loader, Menu, Select, Table, TextInput } from "@mantine/core";
import { Page } from "../shell/Page.tsx";
import { useDebouncedValue } from "@mantine/hooks";
import { IconArrowLeft, IconDots, IconSearch } from "@tabler/icons-react";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useNavigate, useParams } from "react-router";
import { create } from "zustand";
import { act } from "../api.ts";
import { fold } from "../chat/fold.ts";
import { Failed, useCall, useWide } from "../common.tsx";
import { useModelWord } from "../lib/ModelPicker.tsx";
import { ago, bytesWord, day, hhmm, kilo, nSessions } from "../lib/time.ts";
import { usePages } from "../lib/pages.ts";
import { useSplit } from "../lib/Split.tsx";
import { Unsent } from "../lib/Unsent.tsx";
import { right, StackTable } from "../lib/StackTable.tsx";
import { type FeedEnv, FeedEnvProvider, placed, Rows } from "../session/index.ts";
import { machineOfCall, useFleet } from "../store/fleet.ts";
import { DeleteTyped } from "../lib/DeleteTyped.tsx";
import { Raise, RAISE_TITLE, type RaiseKind, useRow } from "./archive/Raise.tsx";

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
  const line = (x: { sessions: number; bytes: number }) => `${nSessions(x.sessions)}${x.bytes ? ` · ${bytesWord(x.bytes)}` : ""}`;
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
  }, [box, q, ready]);
}

/** Вызовы модели в прочитанных записях разговора: записи ответа со счётом токенов. */
export const modelCalls = (records: readonly TalkRecord[]): Array<OutRecord & { usage: Usage }> =>
  records.filter((r): r is OutRecord & { usage: Usage } => r.kind === "out" && !!r.usage);

function Calls({ records }: { records: readonly TalkRecord[] }) {
  const modelWord = useModelWord();
  const go = useNavigate();
  return (
    <StackTable verticalSpacing={4} horizontalSpacing="sm" wrap={{ maxHeight: "60vh", overflowY: "auto" }} head={["Когда", "Модель", ...["Ввод", "Вывод", "Из кэша", "В кэш"].map(right), ""]}>
      {modelCalls(records).map((x) => (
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
    </StackTable>
  );
}

/** Сколько записей берёт страница разговора и сколько — дочитка до найденной записи (предел запроса истории). */
const PAGE = 80, REACH = 200;

/** Разговор из истории флота событиями ленты: отрезок с конца, earlier дочитывает предыдущий. reach — место найденной записи:
 *  она может лежать раньше прочитанного отрезка — дочитываем назад до её места; отказ дочитки её останавливает. */
function useHistory(talk: string, reach?: number) {
  const far = (seq = 0) => reach !== undefined && seq > reach;
  const h = usePages(sessionHistory, { talk, limit: PAGE }, (r) => (r.cut && r.records.length ? { before: r.records[0].seq, limit: far(r.records[0].seq) ? REACH : PAGE } : undefined));
  const events = useMemo<FeedEvent[]>(() => h.pages.toReversed().flatMap((r) => placed(r.records, r.troubles)), [h.pages]);
  const records = useMemo(() => events.filter(isRecord), [events]);
  const reached = !h.more || !far(records[0]?.seq);
  const { busy, refused, earlier } = h;
  useEffect(() => { if (!reached && !busy && !refused) earlier(); }, [reached, busy, refused, earlier, records.length]);
  return { ...h, events, records, reached };
}

function Detail({ talk, found, q, onBack }: { talk: string; found?: TalkHit; q: string; onBack: () => void }) {
  const go = useNavigate();
  const wide = useWide();
  const you = useFleet((f) => f.you), modelWord = useModelWord();
  // память разговора — у архива; у разговора сессии без архива ответ пуст
  const s = useCall(pointsList, { talk }).data?.sessions[0];
  const history = useHistory(talk, found?.hit?.seq);
  const { events, records } = history;
  const callsign = found?.session ?? s?.callsign ?? records.at(-1)?.session;
  // «идёт» — поле live строки архива; строка самой сессии в картине — по её постоянному номеру: к ней идут переход в разговор, откат и перенос
  const live = !!s?.live;
  const row = useRow(s);
  const [dialog, setDialog] = useState<RaiseKind | "calls" | "delete" | null>(null);
  // записи разговора → строки: свёртка у страницы одна, та же, что у живой сессии; хода здесь не бывает
  const view = useMemo(() => fold(events, false), [events]);
  // лента только читается: кто смотрит и имена людям — как у живой сессии, действий с сессией нет
  const env = useMemo<FeedEnv>(() => ({ canAct: false, me: you?.person }), [you?.person]);
  const feed = useRef<HTMLDivElement>(null);
  useHits(feed, q, history.reached ? events.length : 0);
  // удаляет владелец машины и админ — правило архива; владелец не назван — только админ
  const canDelete = !!s && !live && !row && !!you && (you.admin || s.owner === you.person);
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
          // сессия стоит на машине: её место — «Работа»; здесь путь к ней и перенос
          <Button size="xs" onClick={() => go(`/work/${row.callsign}`)}>Открыть разговор</Button>
        ) : s && !live && <Button size="xs" onClick={() => setDialog("raise")}>Поднять…</Button>}
        <Menu withinPortal position="bottom-end">
          <Menu.Target><ActionIcon variant="default" size="lg" aria-label="Действия с разговором"><IconDots size={16} /></ActionIcon></Menu.Target>
          <Menu.Dropdown>
            {s && row && <Menu.Item onClick={() => setDialog("move")}>Перенести на машину…</Menu.Item>}
            {s && <Menu.Item onClick={() => setDialog("copy")}>Копия…</Menu.Item>}
            <Menu.Item onClick={() => setDialog("calls")}>Вызовы модели</Menu.Item>
            {canDelete && <Menu.Item color="red" onClick={() => setDialog("delete")}>Удалить из архива…</Menu.Item>}
          </Menu.Dropdown>
        </Menu>
      </div>
      <div className="talk" style={{ flex: 1 }}>
        <div className="feed" ref={feed}>
          <div className="feed-in">
            {/* на большом экране эти слова стоят рядом, над каталогом */}
            {!wide && callsign && <Unsent machine={machineOfCall(callsign)} />}
            {history.more && <Button size="compact-xs" variant="default" loading={history.busy} style={{ alignSelf: "center" }} onClick={history.earlier}>Раньше</Button>}
            <FeedEnvProvider value={env}>
            {history.error ? <Failed error={history.error} retry={history.retry} /> : history.loading && !events.length ? <Loader size="sm" style={{ alignSelf: "center" }} /> : !events.length ? <div className="hole">Записей этого разговора в истории нет</div>
              : runsOfRecord(view.rows, found?.hit ? [found.hit.seq] : undefined).map((run, j) => (run.hit
                ? <div key={j} data-hit className="hit-record"><Rows rows={run.rows as never} view={view} /></div>
                : <Rows key={j} rows={run.rows as never} view={view} />))}
            </FeedEnvProvider>
          </div>
        </div>
      </div>
      <Page opened={!!dialog} onClose={() => setDialog(null)} name={dialog ?? undefined} wide={dialog === "calls"}
        title={!dialog ? "" : dialog === "calls" ? "Вызовы модели" : dialog === "delete" ? "Удалить сессию из архива" : RAISE_TITLE[dialog]}>
        {dialog === "calls" && <Calls records={records} />}
        {s && dialog === "delete" && (
          <DeleteTyped name={sessionName(s.callsign)} body={`Память сессии «${found?.title ?? s.callsign}» на ${s.machine} будет удалена, поднять её станет нельзя. Разговор останется в истории.`}
            onDelete={async () => { if (await act(pointsDelete, { sid: s.sid, expect: s.point }, "Удалено из архива")) { setDialog(null); onBack(); } }} />
        )}
        {s && dialog && dialog !== "calls" && dialog !== "delete" && (
          // источник открытия — этот разговор флота
          <Raise kind={dialog} s={{ ...s, talk }} onClose={() => setDialog(null)} onDone={(c) => { setDialog(null); go(`/work/${c}`); }} />
        )}
      </Page>
    </>
  );
}

export function Archive() {
  const { talk } = useParams();
  const go = useNavigate();
  const projects = useCall(peopleList, {});
  const ui = useArchiveUi();
  const [term] = useDebouncedValue(ui.q.trim(), 250);
  // каталог — разговоры из истории флота: живых, остановленных и удалённых сессий
  const list = useCall(talkFind, { ...(term ? { q: term } : {}), ...(ui.project ? { project: ui.project } : {}) });
  const rows = list.data?.talks ?? [];
  const [byMachine, setByMachine] = useState(false);
  // сводка — от службы: всё, что лежит в архиве точек
  const stats = useCall(pointsStats, {});
  const st = stats.data ? statsLines(stats.data) : null;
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
          <Unsent style={{ padding: "8px 14px 2px" }} />
          {st && !term && (
            <div className="sub" style={{ padding: "8px 14px 2px" }}>
              В архиве {st.total}
              {st.machines.length > 1 && <> · <button type="button" className="linklike" style={{ fontWeight: 400 }} aria-expanded={byMachine} onClick={() => setByMachine(!byMachine)}>по машинам</button></>}
              {byMachine && <div style={{ paddingTop: 6 }}>{st.machines.map((m) => <div key={m.machine}>{m.line}</div>)}</div>}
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
