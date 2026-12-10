// «Фабрика»: четыре вкладки. «Цех» — работа в ходу: сверху тикеты, которые ждут человека; ниже дорожки исполнителей — пост или сессия
// с работой: тикеты в работе, очередь и спящие. «Бэклог» — тикеты до и после работы: без исполнителя и закрытые по дням.
// «Входы» — что заводит тикеты само, со всеми подробностями определения. «Схема» — определение одним рисунком: входы, роли и циклы.
// У поста с линиями над дорожками стоит карточка «Линии»: строка на линию с работой, сколько линий ждут разбора и главный блокер —
// всё из ответа фабрики. Линия — страница со своим адресом: её тикеты по порядку выдачи.
// В цехе место отдано тикетам: то, что не меняется изо дня в день (названия дорожек, свободные посты), стоит мелко и тихо,
// подробности — в подсказке. Пустых разделов цех не рисует. Тикет и новый тикет — страницы со своим адресом. Правил экран не считает:
// очереди постов и то, что можно сделать с тикетом, отдают службы.
import { factoryGet, factoryPause, peopleList, postSessions, ticketList, ticketNew, ticketSet, type FactoryDef, type FactoryState, type InputOf, type RuleDef, type Ticket } from "@sb/protocol";
import { Badge, Button, Group, Select, Switch, Text, Textarea, TextInput, Tooltip } from "@mantine/core";
import { IconClock, IconHandFinger, IconPlus, IconWebhook } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { act } from "../api.ts";
import { Failed, Lamp, personWord, useCall } from "../common.tsx";
import { type Tickets, useTickets } from "../lib/tickets.ts";
import { inOrder, lineRows, needsHuman, ofDoer, postStep, ruleWord, sleepWord, STATE_LAMP, stateWord, targetsOf, VERDICT_WORD } from "../lib/factory.ts";
import { useLocal } from "../lib/local.ts";
import { ago, byDay, day, hhmm, leftWord } from "../lib/time.ts";
import { RoutePage } from "../shell/Page.tsx";
import { useFleet } from "../store/fleet.ts";
import { FactoryMap } from "./factory/Map.tsx";
import { Workshop, WorkshopTicket } from "./Workshop.tsx";

/** Подсказка с подробностями определения — тем, что не нужно видеть каждый день: по наведению, фокусу и касанию. */
const TIP = { hover: true, focus: true, touch: true } as const;
/** Вкладки: цех — без имени в адресе. */
type Tab = "" | "backlog" | "inputs" | "map";
const TABS: Array<[Tab, string]> = [["", "Цех"], ["backlog", "Бэклог"], ["inputs", "Входы"], ["map", "Схема"]];
const factoryPath = (project: string, tab: Tab = "") => `/factory/${project}${tab ? `/${tab}` : ""}`;
const byWord = (by: string) => (by.startsWith("~") ? personWord(by) : by);
const ticketPath = (project: string, id: string) => `/factory/${project}/t/${id}`;
const linePath = (project: string, line: string) => `/factory/${project}/line/${line}`;
/** Позывной без машины — для тесной строки. */
const callName = (call: string) => call.slice(0, call.indexOf("@"));
const onKey = (run: () => void) => (e: React.KeyboardEvent) => e.key === "Enter" && run();

/** Знак состояния тикета: лампа цветом состояния. */
function Mark({ t }: { t: Ticket }) {
  return <span className={`lamp ${t.dropped ? "stopped" : STATE_LAMP[t.state]}`} role="img" aria-label={stateWord(t)} />;
}
/** Сколько тикет стоит на месте. */
const whenWord = (t: Ticket) => ago(t.moved);
/** Чего ждёт спящий тикет: названных тикетов и своего срока. */
const sleeps = (t: Ticket) => sleepWord(t, t.start && t.start > Date.now() ? leftWord(t.start) : undefined);

/** Плашка тикета в дорожке: заголовок целиком и сколько стоит; между ними — только то, что есть что сказать: причина у вставшего,
 *  кого ждёт спящий, срочность, возврат. Всё встаёт в одну строку, пока помещается, и переносится под заголовок на узкой дорожке.
 *  Номер — в подсказке и на странице тикета.
 *  Состояние — знаком и видом плашки: залитая — в работе, пунктир — очередь, жёлтая — спит, красная — встал. */
function Tile({ t, onOpen, who }: { t: Ticket; onOpen: () => void; /** сессия поста, которая ведёт тикет, — у поста на несколько сессий */ who?: string }) {
  return (
    <div className={`ftile ${t.state}`} role="button" tabIndex={0} title={t.id} data-ticket={t.id} onClick={(e) => (e.stopPropagation(), onOpen())} onKeyDown={onKey(onOpen)}>
      <span className="ftile-h"><Mark t={t} /><span className="clamp2">{t.title}</span></span>
      {t.state === "stop" && <span className="why">{t.why}</span>}
      {t.state === "wait" && <span className="fnote trunc" data-sleep>{sleeps(t)}</span>}
      {who && <span className="fnote mono">{who}</span>}
      {t.first && t.state === "ready" && <span className="chip warn" data-first>срочный</span>}
      {t.returns > 0 && <span className="chip warn">возврат {t.returns}</span>}
      <span className="fwhen">{whenWord(t)}</span>
    </div>
  );
}

/** Строка тикета в списке: знак состояния, номер, заголовок, время. Место или причина — в той же строке (цех) либо,
 *  на вкладке «Бэклог», второй строкой под заголовком: там заголовок виден целиком. */
function TicketRow({ t, onOpen, where, why, sub, when }: { t: Ticket; onOpen: () => void; where?: string; why?: string; /** вторая строка под заголовком */ sub?: string; when?: string }) {
  return (
    <div className={sub === undefined ? "frow" : "frow two"} role="button" tabIndex={0} data-ticket={t.id} onClick={onOpen} onKeyDown={onKey(onOpen)}>
      <Mark t={t} />
      <span className="mono muted fid">{t.id}</span>
      <span className="ftitle">{t.title}</span>
      {sub === undefined && <span className="fwhere">{why && <span className="why">{why}</span>}{why && where ? " · " : ""}{where}</span>}
      <span className="fwhen">{when ?? whenWord(t)}</span>
      {sub && <span className="fsubline">{sub}</span>}
    </div>
  );
}

/** Очередь поста числами служб: сколько ждёт, сколько ждёт старший, сколько срочных. Пустая очередь — ничего. */
function Queue({ load }: { load?: FactoryState["load"][string] }) {
  if (!load?.ready) return null;
  const words = [`ждёт ${load.ready}`, ...(load.oldest ? [`старший ${ago(Date.now() - load.oldest)}`] : []), ...(load.first ? [`срочных ${load.first}`] : [])];
  return <span className="fslots" data-load>{words.join(" · ")}</span>;
}

const RULE_ICON = (r: RuleDef) => (r.hook ? IconWebhook : r.every || r.cron ? IconClock : IconHandFinger);
/** Имя исполнителя для человека: название поста из определения, иначе как есть (позывной сессии). */
const toWord = (def: FactoryDef, to: string) => def.posts[to]?.title ?? to;
/** Место тикета словами: пост или сессия. */
const whereWord = (def: FactoryDef, t: Ticket) => (t.to ? toWord(def, t.to) : "бэклог");
const old = (a: Ticket, b: Ticket) => a.since - b.since;

type View = { f: FactoryState; tickets: Ticket[]; more: Tickets["more"]; open: (t: Ticket) => void };

export function Factory() {
  const { project, tab: named } = useParams();
  const tab: Tab = named === "backlog" || named === "inputs" || named === "map" ? named : "";
  const go = useNavigate();
  const [last, setLast] = useLocal("factory.project", "");
  const people = useCall(peopleList, {});
  // проекты, у которых применено определение, называет служба одним ответом
  const all = useCall(factoryGet, {});
  const have = all.data?.projects ?? [];
  // какая система ведёт проект, говорит запись проекта: у мастерской раздел показывает её экран, а не фабрику
  const shops = (people.data?.projects ?? []).filter((p) => p.system === "workshop").map((p) => p.id);
  const both = [...have.map((p) => p.project).filter((p) => !shops.includes(p)), ...shops];
  const pick = project ?? (both.find((p) => p === last) ?? both[0]);
  useEffect(() => {
    if (!project && pick) go(factoryPath(pick), { replace: true });
    if (project && project !== last) setLast(project);
  }, [project, pick]); // eslint-disable-line react-hooks/exhaustive-deps
  const isShop = !!project && shops.includes(project);
  const mine = project && !people.isPending && !isShop ? project : null;
  const one = useCall(factoryGet, mine ? { project: mine } : null);
  const list = useTickets(mine);
  const f = one.data?.factory, tickets = list.tickets;
  const nameOf = (id: string) => people.data?.projects.find((p) => p.id === id)?.name ?? id;

  if (isShop) return <Workshop project={project} tab={named} projects={both} />;
  if (all.error) return <Failed error={all.error} retry={() => void all.refetch()} />;
  if (project && (one.error || list.error)) return <Failed error={one.error ?? list.error} retry={() => void (one.refetch(), list.refetch())} />;
  if (!f || !project || !list.ready) return <div className="hole">{all.data && people.data && !both.length ? "Фабрик нет: ни у одного проекта нет определения." : null}</div>;

  const view: View = { f, tickets, more: list.more, open: (t) => go(ticketPath(project, t.id)) };
  return (
    <div className="scroll">
      <div className="page factory">
        <header className={`fhead${f.paused ? " paused" : ""}`}>
          <h1>Фабрика</h1>
          {both.length > 1
            ? <Select size="xs" w={172} aria-label="Проект" allowDeselect={false} data={both.map((p) => ({ value: p, label: nameOf(p) }))} value={project} onChange={(v) => v && go(factoryPath(v, shops.includes(v) ? "" : tab))} />
            : <Text fw={600}>{nameOf(project)}</Text>}
          <nav className="subtabs ftabs" role="tablist" aria-label="Разделы фабрики">
            {TABS.map(([id, word]) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => go(factoryPath(project, id))}>{word}</button>)}
          </nav>
          <span className="grow" />
          <Tooltip label={`${f.repo} · применено ${hhmm(f.at)}`} events={TIP}><span className="chip mono" aria-label={`определение ${f.commit}`}>{f.commit.slice(0, 7)} · {ago(f.at)}</span></Tooltip>
          <Switch label="Пауза" checked={f.paused} onChange={async (e) => { const on = e.currentTarget.checked; await act(factoryPause, { project, on }); }} />
          <Button size="compact-sm" leftSection={<IconPlus size={14} />} onClick={() => go(`/factory/${project}/new`)}>Тикет</Button>
        </header>
        {tab === "" ? <Floor {...view} /> : tab === "backlog" ? <Backlog {...view} /> : tab === "map" ? <FactoryMap f={f} tickets={tickets} open={view.open} /> : <Inputs {...view} />}
      </div>
    </div>
  );
}

/** «Цех» — работа в ходу: кто ждёт человека и дорожки исполнителей. У кого работы нет: пустая станция — одним именем, свободные посты — рядом меток. */
function Floor({ f, tickets, open }: View) {
  const go = useNavigate();
  const sessions = useFleet((s) => s.sessions);
  const def = f.def;
  const live = tickets.filter((t) => t.state !== "done");
  const calls = live.filter(needsHuman).sort(old);
  // пост: его очередь и тикет по позывному, которым занята его сессия; без того и другого он свободен и стоит в ряду свободных
  const posts = Object.entries(def.posts).map(([name, p]) => {
    // у поста одна очередь и одна или несколько сессий: первая зовётся именем поста
    const calls = postSessions(name, p);
    return { name, call: calls[0]!, calls, title: `${p.title ?? name} · ${calls.join(" ")}`, theirs: ofDoer(name, tickets), step: calls.map((c) => postStep(name, c, live)).find(Boolean) };
  });
  const idle = posts.filter((x) => !x.step && !x.theirs.length).flatMap((x) => x.calls.map((call) => ({ name: callName(call), call, title: x.title })));
  // сессия, которой тикет отдан по позывному, — тот же исполнитель с дорожкой, пока тикет открыт; порядок тикетов у поста и сессии — одно правило
  const direct = live.filter((t) => t.to && !def.posts[t.to]);
  const lanes = [
    ...posts.filter((x) => x.step || x.theirs.length).map((x) => ({ ...x, label: `Пост ${def.posts[x.name]!.title ?? x.name}`, post: x.name as string | undefined })),
    ...[...new Set(direct.map((t) => t.to!))].map((call) => ({ name: call, call, calls: [call], title: call, theirs: ofDoer(call, tickets), step: undefined as Ticket | undefined, label: `Сессия ${call}`, post: undefined as string | undefined })),
  ];
  const talk = (call: string) => () => go(`/work/${call}`);
  const { rows, triage } = lineRows(f, tickets);
  const blocker = f.blocker;

  return (
    <>
      {calls.length > 0 && (
        <section className="fcall" aria-label="Нужен человек">
          {calls.map((t) => <TicketRow key={t.id} t={t} where={whereWord(def, t)} why={`стоп: ${t.why ?? ""}`} onOpen={() => open(t)} />)}
        </section>
      )}

      {(rows.length > 0 || triage > 0 || blocker) && (
        <section className="ffloor flist" aria-label="Линии">
          {triage > 0 && <div className="fline-top" data-triage={triage}>Линий ждут разбора: {triage}</div>}
          {blocker && (
            <div className="fline hot" role="button" tabIndex={0} data-blocker={blocker.id} onClick={() => go(ticketPath(f.project, blocker.id))} onKeyDown={onKey(() => go(ticketPath(f.project, blocker.id)))}>
              <b>{blocker.title}</b>
              <span className="fline-n">ждут {blocker.waiting}</span>
            </div>
          )}
          {rows.map(({ line, title, work, now, ready, wait }) => (
            <div key={line} className="fline" role="button" tabIndex={0} data-line={line} onClick={() => go(linePath(f.project, line))} onKeyDown={onKey(() => go(linePath(f.project, line)))}>
              <b>{title}</b>
              <span className="mono fline-who">{work.map(callName).join(" ")}</span>
              <span className="fline-now trunc">{now?.title}</span>
              <span className="fline-n">{[ready ? `готово ${ready}` : "", wait ? `ждёт ${wait}` : ""].filter(Boolean).join(" · ")}</span>
            </div>
          ))}
        </section>
      )}

      {(posts.length > 0 || lanes.length > 0) && (
        <section className="ffloor" aria-label="Цех">
          {lanes.map(({ name, call, calls, title, theirs, step, label, post }) => (
            <section key={call} className="flane" aria-label={label}>
              {calls.length > 1 ? (
                // пост на несколько сессий: имя очереди и лампа на каждую сессию — нажатие открывает её разговор
                <div className="fwho" data-post={post}>
                  <Tooltip label={title} events={TIP}><div className="t mono">{name}</div></Tooltip>
                  <div className="fcrew">
                    {calls.map((c) => <Tooltip key={c} label={c}><button type="button" aria-label={c} onClick={talk(c)}><Lamp state={sessions[c]?.state ?? "stopped"} /></button></Tooltip>)}
                  </div>
                  <Queue load={post ? f.load[post] : undefined} />
                </div>
              ) : (
                <Tooltip label={title} events={TIP}>
                  <div className="fwho post" role="button" tabIndex={0} data-post={post} onClick={talk(call)} onKeyDown={onKey(talk(call))}>
                    <div className="t"><Lamp state={sessions[call]?.state ?? "stopped"} /><span className="mono trunc">{name}</span></div>
                    <Queue load={post ? f.load[post] : undefined} />
                  </div>
                </Tooltip>
              )}
              <div className="ftrack one">
                <div className="fstop">
                  {step && <button type="button" className="fbusy" onClick={() => open(step)}><span className="lamp busy" aria-hidden />занят <span className="mono">{step.id}</span></button>}
                  {theirs.map((t) => <Tile key={t.id} t={t} who={calls.length > 1 && t.session ? callName(t.session) : undefined} onOpen={() => open(t)} />)}
                </div>
              </div>
            </section>
          ))}

          {idle.length > 0 && (
            <div className="fquiet" aria-label="Свободные посты">
              {idle.map(({ name, call, title }) => (
                <Tooltip key={call} label={title}>
                  <button type="button" className="fchip" data-post={name} onClick={talk(call)}><Lamp state={sessions[call]?.state ?? "stopped"} /><span className="mono">{name}</span></button>
                </Tooltip>
              ))}
            </div>
          )}
        </section>
      )}
    </>
  );
}

/** «Бэклог» — тикеты до и после работы: слева без исполнителя, старые первыми; справа закрытые по дням, свежие выше.
 *  Работа темы на этапе без исполнителя (проверка числом, совет) идёт, а не ждёт разбора: её показывает «Схема». */
function Backlog({ f, tickets, more, open }: View) {
  const def = f.def;
  const backlog = tickets.filter((t) => t.state !== "done" && !t.to && !t.stage).sort(old);
  const closed = tickets.filter((t) => t.state === "done").sort((a, b) => b.moved - a.moved);
  return (
    <div className="fstore">
      <section aria-label="Бэклог">
        {backlog.length > 0
          ? <div className="ffloor flist">{backlog.map((t) => <TicketRow key={t.id} t={t} sub={`от ${byWord(t.by)}`} onOpen={() => open(t)} />)}</div>
          : <div className="fnone">Тикетов без исполнителя нет</div>}
        {more.open > 0 && <div className="fnone" data-more="open">не вошло открытых: {more.open}</div>}
      </section>
      <section aria-label="Закрытые" className="fdays">
        {closed.length > 0
          ? byDay(closed, (t) => t.moved).map(([word, rows]) => (
            <div key={word}>
              <h2 className="fgrp">{word}</h2>
              <div className="ffloor flist">
                {rows.map((t) => <TicketRow key={t.id} t={t} sub={`${t.to ? toWord(def, t.to) : "бэклог"}${t.dropped ? " · снят" : ""}`} when={hhmm(t.moved)} onOpen={() => open(t)} />)}
              </div>
            </div>
          ))
          : <div className="fnone">Закрытых нет</div>}
        {more.done > 0 && <div className="fnone" data-more="done">ещё {more.done} раньше</div>}
      </section>
    </div>
  );
}

/** «Входы» — что заводит тикеты само: чем срабатывает, проверка, кому идёт тикет, когда сработает и тикет, который вход держит открытым. */
function Inputs({ f, tickets, open }: View) {
  const def = f.def;
  if (!def.on.length) return <div className="fnone">Входов нет: тикеты заводят люди и сессии</div>;
  return (
    <section className="ffloor flist" aria-label="Входы">
      {def.on.map((r) => {
        const I = RULE_ICON(r), next = f.paused ? undefined : f.next[r.name];
        const made = tickets.filter((t) => t.on === r.name && t.state !== "done").sort(old);
        return (
          <div key={r.name} className="frule" data-on={r.name}>
            <I size={16} stroke={1.6} className="fdoer" />
            <div className="frule-cell"><span className="ftitle">{r.title ?? r.name}</span><span className="mono muted fid">{r.name}</span></div>
            <div className="frule-cell">
              <span className={r.cron ? "mono ftitle" : "ftitle"}>{ruleWord(r)}</span>
              {r.check && <span className="mono muted fid trunc" title={r.check.run}>{r.check.run} · {r.check.at}</span>}
            </div>
            <span className="fwhere">→ {r.to !== undefined ? toWord(def, r.to) : (def.cycles?.[r.cycle ?? ""]?.title ?? r.cycle)}</span>
            <span className="fwhen">{next !== undefined ? `через ${leftWord(next)}` : ""}</span>
            <div className="frule-made">
              {made.map((t) => <button key={t.id} type="button" className="fchip" data-ticket={t.id} onClick={() => open(t)}><Mark t={t} /><span className="mono">{t.id}</span>{whenWord(t)}</button>)}
            </div>
          </div>
        );
      })}
    </section>
  );
}

/** Страница тикета проекта: у мастерской — её тикет, только показ; у фабрики — тикет с вердиктами. */
export function TicketPage() {
  const { project = "" } = useParams();
  const people = useCall(peopleList, {});
  if (people.isPending) return null;
  return people.data?.projects.find((p) => p.id === project)?.system === "workshop" ? <WorkshopTicket /> : <FactoryTicket />;
}

/** Страница тикета: исполнитель, состояние, кого ждёт, текст, заметки с вердиктами и то, что с ним можно сделать, — список действий называют службы. */
function FactoryTicket() {
  const { project = "", id = "" } = useParams();
  const go = useNavigate();
  const sessions = useFleet((f) => f.sessions);
  const one = useCall(factoryGet, { project });
  const got = useCall(ticketList, { ticket: id });
  const [note, setNote] = useState("");
  const [to, setTo] = useState<string | null>(null);
  const def = one.data?.factory?.def, t = got.data?.tickets[0];
  const home = factoryPath(project);
  if (one.error || got.error) return <RoutePage title={id} home={home}><Failed error={one.error ?? got.error} /></RoutePage>;
  if (!def || !t) return <RoutePage title={id} home={home}>{null}</RoutePage>;

  const acts = t.acts ?? [];
  const open = t.state !== "done";
  const set = async (input: Omit<InputOf<typeof ticketSet>, "ticket" | "note">, done: string) => {
    if (await act(ticketSet, { ticket: t.id, ...(note.trim() ? { note: note.trim() } : {}), ...input }, done)) setNote("");
  };
  return (
    <RoutePage home={home} title={<><span className="mono">{t.id}</span> · {t.title}</>}>
      <div className="fpath" aria-label="Место тикета">
        <span className="fpath-st now"><span>{t.to ? toWord(def, t.to) : "бэклог"}</span></span>
      </div>
      <Group gap={8} wrap="wrap" className="fstate" style={{ fontSize: 13.5 }}>
        <Mark t={t} />
        <span data-state={t.state} className={t.state === "stop" ? "why" : undefined}>{t.state === "wait" ? sleepWord({}, t.start && t.start > Date.now() ? leftWord(t.start) : undefined) : t.state === "stop" ? `стоп: ${t.why ?? ""}` : stateWord(t)}</span>
        {t.after?.map((id) => <Button key={id} size="compact-xs" variant="default" className="mono" data-after={id} onClick={() => go(ticketPath(project, id))}>{id}</Button>)}
        {open && t.state !== "work" && <Switch size="xs" label="Срочный" checked={!!t.first} onChange={async (e) => { const first = e.currentTarget.checked; await act(ticketSet, { ticket: t.id, first }, first ? "Срочный" : "Обычный"); }} />}
        {t.session && open && (sessions[t.session]
          ? <Button size="compact-xs" variant="default" className="mono" onClick={() => go(`/work/${t.session}`)}>{t.session}</Button>
          : <span className="mono muted">{t.session}</span>)}
        {t.returns > 0 && <span className="chip warn">возврат {t.returns}</span>}
        {t.until && open && t.until > Date.now() && <span className="chip">срок через {leftWord(t.until)}</span>}
        {t.on && <span className="chip mono">{t.on}</span>}
        {t.parent && <Button size="compact-xs" variant="default" className="mono" data-parent={t.parent} onClick={() => go(ticketPath(project, t.parent!))}>← {t.parent}</Button>}
        <span className="muted">от {byWord(t.by)} · {ago(t.since)}</span>
      </Group>
      {t.text && <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{t.text}</div>}
      {!!t.files?.length && <Group gap={6} aria-label="Файлы тикета">{t.files.map((f) => <Badge key={f.hash} variant="default" className="mono">{f.name}</Badge>)}</Group>}

      {!!t.notes?.length && (
        <div className="fnotes" aria-label="Заметки">
          {t.notes.map((n, i) => (
            <div key={i} className={`fnote-row${n.verdict ? ` ${n.verdict}` : ""}`}>
              <span className="fnote-dot" aria-hidden />
              <div className="grow">
                <Text size="xs" className="muted"><span className="mono">{byWord(n.by)}</span> · {Date.now() - n.at < 86_400_000 ? hhmm(n.at) : day(n.at)}{n.verdict && <> · <b className="fverdict">{VERDICT_WORD[n.verdict]}</b></>}</Text>
                {n.text && <Text size="sm" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{n.text}</Text>}
              </div>
            </div>
          ))}
        </div>
      )}

      {acts.length > 0 && (
        <div className={`fact${t.state === "stop" ? " stop" : ""}`}>
          <Textarea aria-label="Заметка" placeholder="Заметка" autosize minRows={2} value={note} onChange={(e) => setNote(e.currentTarget.value)} />
          <div className="fact-row">
            {open && <Button variant="default" disabled={!note.trim()} data-act="note" onClick={() => set({}, "Заметка записана")}>Написать</Button>}
            {acts.includes("verdict") && <Button onClick={() => set({ verdict: "done" }, "Принято")}>Принять</Button>}
            {acts.includes("verdict") && <Button variant="default" onClick={() => set({ verdict: "back" }, "Возвращено")}>Вернуть</Button>}
            {acts.includes("resume") && <Button onClick={() => set({ resume: true }, t.state === "wait" ? "Разбужен" : "Возвращён в очередь")}>{t.state === "wait" ? "Разбудить" : "Вернуть в очередь"}</Button>}
            {acts.includes("assign") && (
              <span className="fassign">
                <Select aria-label="Куда" placeholder="Куда" data={targetsOf(def)} value={to} onChange={setTo} />
                <Button variant="default" disabled={!to} onClick={() => set({ to: to! }, `Назначен: ${toWord(def, to!)}`)}>Назначить</Button>
              </span>
            )}
            {acts.includes("drop") && <Button variant="subtle" color="red" className="fdrop" style={{ color: "var(--st-failed)" }} onClick={() => set({ drop: true }, "Снят")}>Снять</Button>}
          </div>
        </div>
      )}
    </RoutePage>
  );
}

/** Страница линии: её открытые тикеты по порядку выдачи — список по ключу линии отдают службы, со всеми её дорожками. */
export function LinePage() {
  const { project = "", "*": line = "" } = useParams();
  const go = useNavigate();
  const one = useCall(factoryGet, { project });
  const list = useCall(ticketList, { project, key: line });
  const def = one.data?.factory?.def;
  const home = factoryPath(project);
  const title = def?.places.find((p) => p.path === line)?.title ?? line;
  if (one.error || list.error) return <RoutePage title={title} home={home}><Failed error={one.error ?? list.error} /></RoutePage>;
  if (!def || !list.data) return <RoutePage title={title} home={home}>{null}</RoutePage>;
  return (
    <RoutePage title={title} home={home}>
      <section className="ffloor flist" aria-label={`Линия ${title}`}>
        {inOrder(list.data.tickets).map((t) => (
          <TicketRow key={t.id} t={t} why={t.state === "stop" ? `стоп: ${t.why ?? ""}` : undefined} where={t.state === "wait" ? sleeps(t) : t.session ? callName(t.session) : undefined} onOpen={() => go(ticketPath(project, t.id))} />
        ))}
      </section>
    </RoutePage>
  );
}

/** Значение «без исполнителя» в поле «Куда»: имени поста с @ не бывает. */
const BACKLOG = "@";
/** Новый тикет: заголовок, текст, куда и срочность. Экран возвращается туда, где тикет виден: с исполнителем — в цех, без него — в бэклог. */
export function NewTicket() {
  const { project = "" } = useParams();
  const go = useNavigate();
  const one = useCall(factoryGet, { project });
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [to, setTo] = useState(BACKLOG);
  const [first, setFirst] = useState(false);
  const def = one.data?.factory?.def;
  const create = async () => {
    if (!(await act(ticketNew, { project, title: title.trim(), text, ...(to === BACKLOG ? {} : { to }), ...(first ? { first } : {}) }, "Тикет создан"))) return;
    go(factoryPath(project, to === BACKLOG ? "backlog" : ""));
  };
  return (
    <RoutePage title="Новый тикет" home={factoryPath(project)}>
      <TextInput label="Заголовок" value={title} onChange={(e) => setTitle(e.currentTarget.value)} autoFocus />
      <Textarea label="Текст" autosize minRows={4} value={text} onChange={(e) => setText(e.currentTarget.value)} />
      <Select label="Куда" allowDeselect={false} data={[{ value: BACKLOG, label: "Бэклог" }, ...(def ? targetsOf(def) : [])]} value={to} onChange={(v) => v !== null && setTo(v)} />
      <Switch label="Срочный" checked={first} onChange={(e) => setFirst(e.currentTarget.checked)} />
      <Group><Button disabled={!title.trim()} onClick={create}>Создать</Button></Group>
    </RoutePage>
  );
}
