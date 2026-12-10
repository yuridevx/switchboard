// «Мастерская» — экран проекта, который ведёт мастерская: тикеты лежат на досках, работники берут их сами. Вкладки: «Доски» —
// у доски свободные тикеты и взятые с держателем, справа — чем кончились закрытые; «Панель» — кто что делает сейчас: строка на работника,
// её целиком собирают службы в момент чтения — своей картины работников у страницы нет. Тикет — страница со своим адресом.
// Экран только показывает: кнопок и форм здесь нет — тикеты и определение меняют сессии своими инструментами. Порядок тикетов
// (срочные впереди, потом старшие) отдают службы; экран лишь ставит свободные перед взятыми и доску человека первой.
// Определение мастерской ещё не применено — обычное состояние проекта, а не сбой чтения: под шапкой строка состояния, без «Повторить».
import { boardGet, CallError, HUMAN, panelGet, peopleList, workshopGet, type PanelRow, type WorkshopDef, type WsBoard, type WsOutcome, type WsRow } from "@sb/protocol";
import { Select, Text, Tooltip } from "@mantine/core";
import { Fragment } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Failed, STATE_WORD, useCall, useShown } from "../common.tsx";
import { ago, byDay, hhmm } from "../lib/time.ts";
import { RoutePage } from "../shell/Page.tsx";

const TIP = { hover: true, focus: true, touch: true } as const;
type Tab = "" | "panel";
const TABS: Array<[Tab, string]> = [["", "Доски"], ["panel", "Панель"]];
const OUTCOME: Record<WsOutcome, string> = { done: "сделано", dropped: "снято", dup: "дубль", false: "ложная тревога" };
const OUTCOMES = Object.keys(OUTCOME) as WsOutcome[];
/** Отказ «определение не применено»: им отвечают доски, панель и определение такого проекта. */
const bare = (e: unknown) => (e instanceof CallError && e.word === "no_workshop" ? e : null);
const path = (project: string, tab: Tab = "") => `/factory/${project}${tab ? `/${tab}` : ""}`;
const ticketPath = (project: string, id: string) => `/factory/${project}/t/${id}`;
const callName = (call: string) => (call.includes("@") ? call.slice(0, call.indexOf("@")) : call);
/** Держатель: сессия — ссылкой на её разговор, человек — словом. */
const Holder = ({ who }: { who: string }) => (/^[^~@]+@/.test(who) ? <Link className="linkish mono" to={`/work/${who}`} data-holder>{callName(who)}</Link> : <span className="mono" data-holder>{who}</span>);

/** Плашка тикета на доске — ссылка на его страницу: свободный — пунктиром, взятый — залитый и с держателем. */
function Tile({ t, project, human }: { t: WsRow; project: string; human: boolean }) {
  const free = t.state === "free";
  return (
    <Link className={`ftile ${human ? "human" : free ? "ready" : "work"}`} to={ticketPath(project, t.id)} title={t.id} data-ticket={t.id} data-state={t.state}>
      <span className="ftile-h"><span className={`lamp ${free ? "stopped" : "busy"}`} role="img" aria-label={free ? "свободен" : "взят"} /><span className="clamp2">{t.title}</span></span>
      {t.holder && <span className="fnote mono" data-holder>{callName(t.holder)}</span>}
      {t.urgent && <span className="chip warn" data-urgent>срочно</span>}
      {t.count !== undefined && t.count > 1 && <span className="chip" data-count>×{t.count}</span>}
      <span className="fwhen">{ago(t.moved)}</span>
    </Link>
  );
}

function Board({ b, def, project }: { b: WsBoard; def?: WorkshopDef; project: string }) {
  const free = b.tickets.filter((t) => t.state === "free"), taken = b.tickets.filter((t) => t.state === "taken");
  const human = b.owner === HUMAN;
  const ended = OUTCOMES.filter((o) => b.closed[o]);
  return (
    <section className="wboard" data-board={b.name} aria-label={b.title}>
      <header className="wboard-h">
        <Tooltip label={`${b.about} · хозяин доски: ${human ? "вы" : def?.roles[b.owner]?.title ?? b.owner}`} events={TIP}><h2 tabIndex={0}>{b.title}</h2></Tooltip>
        <span className="fnote">свободных {free.length} · взято {taken.length}</span>
        <span className="grow" />
        {ended.length > 0 && <span className="fnote" data-closed>закрыто: {ended.map((o) => `${OUTCOME[o]} ${b.closed[o]}`).join(" · ")}</span>}
      </header>
      <div className="wtiles">{[...free, ...taken].map((t) => <Tile key={t.id} t={t} project={project} human={human} />)}</div>
    </section>
  );
}

/** «Панель»: строка на работника — роль, позывной, фраза «сейчас» (пишет сам) с её возрастом, тикеты, которые он держит, и чего они ждут.
 *  Строка без позывного — роль, у которой сессии нет: пустое место видно. */
function Panel({ workers, def, project }: { workers: PanelRow[]; def?: WorkshopDef; project: string }) {
  return (
    <div className="wlist" role="table" aria-label="Панель работы">
      {workers.map((w) => (
        <div key={w.callsign ?? w.role} className="wrow" role="row" data-worker={w.callsign ?? w.role}>
          <span className={`lamp ${w.callsign ? w.state : "failed"}`} role="img" aria-label={w.state ? STATE_WORD[w.state] : "сессии нет"} />
          <span className="wwho">
            {w.role && <b>{def?.roles[w.role]?.title ?? w.role}</b>}
            {w.callsign ? <Holder who={w.callsign} /> : <span className="why" data-none>сессии нет</span>}
          </span>
          <span className="wnow" data-now>{w.now && <>{w.now.text}<span className="fnote"> · {ago(w.now.at)}</span></>}</span>
          <span className="wheld">
            {w.tickets.map((t) => (
              <Fragment key={t.id}>
                <Link className="chip mono" to={ticketPath(project, t.id)} title={t.title} data-ticket={t.id}>{t.id}</Link>
                {t.waits.length > 0 && <span className="fnote" data-waits>ждёт: {t.waits.join(", ")}</span>}
              </Fragment>
            ))}
          </span>
          <span className="fwhen">{w.state ? STATE_WORD[w.state] : ""}</span>
        </div>
      ))}
    </div>
  );
}

/** Экран мастерской проекта. projects — все проекты раздела, фабрики и мастерские: переход между ними — тем же выбором. */
export function Workshop({ project, tab: named, projects }: { project: string; tab?: string; projects: string[] }) {
  const tab: Tab = named === "panel" ? named : "";
  const go = useNavigate();
  const people = useCall(peopleList, {});
  const onBoards = useCall(boardGet, tab === "" ? { project } : null);
  // фраза «сейчас» и состояние сессии меняются мимо записей мастерской: панель перечитывается, пока открыта
  const onPanel = useCall(panelGet, tab === "panel" ? { project } : null, { refetch: 15_000 });
  const got = tab === "" ? onBoards : onPanel;
  const defRead = useCall(workshopGet, { project });
  const def = defRead.data?.def;
  const boards = onBoards.data?.boards, workers = onPanel.data?.workers;
  const noDef = bare(got.error);
  useShown(noDef);
  useShown(bare(defRead.error));
  const nameOf = (id: string) => people.data?.projects.find((p) => p.id === id)?.name ?? id;
  return (
    <div className="scroll">
      <div className="page factory workshop">
        <header className="fhead">
          <h1>Мастерская</h1>
          {projects.length > 1
            ? <Select size="xs" w={172} aria-label="Проект" allowDeselect={false} data={projects.map((p) => ({ value: p, label: nameOf(p) }))} value={project} onChange={(v) => v && go(path(v))} />
            : <Text fw={600}>{nameOf(project)}</Text>}
          <nav className="subtabs ftabs" role="tablist" aria-label="Разделы мастерской">
            {TABS.map(([id, word]) => <Link key={id} role="tab" aria-selected={tab === id} to={path(project, id)}>{word}</Link>)}
          </nav>
        </header>
        {noDef ? <Text className="muted" data-no-def>Определение мастерской ещё не применено</Text> : got.error ? <Failed error={got.error} retry={() => void got.refetch()} /> : tab === "panel" ? workers && <Panel workers={workers} def={def} project={project} /> : boards && (
          <div className="wboards">
            {[...boards.filter((b) => b.owner === HUMAN), ...boards.filter((b) => b.owner !== HUMAN)].map((b) => <Board key={b.name} b={b} def={def} project={project} />)}
          </div>
        )}
      </div>
    </div>
  );
}

/** Страница тикета мастерской: состояние одной строкой, людям — суть, условие готовности и хронология; часть для машин свёрнута. */
export function WorkshopTicket() {
  const { project = "", id = "" } = useParams();
  const got = useCall(boardGet, { project, ticket: id });
  const def = useCall(workshopGet, { project }).data?.def;
  const t = got.data?.ticket;
  const home = path(project);
  if (got.error) return <RoutePage title={id} home={home}><Failed error={got.error} retry={() => void got.refetch()} /></RoutePage>;
  if (!t) return <RoutePage title={id} home={home}>{null}</RoutePage>;
  return (
    <RoutePage home={home} whole title={<><span className="mono">{t.id}</span> · {t.title}</>}>
      <div className="wticket" data-state={t.state}>
        <div className="wstate">
          <span className={`lamp ${t.state === "taken" ? "busy" : t.outcome === "done" ? "idle" : "stopped"}`} role="img" aria-label={t.state === "free" ? "свободен" : t.state === "taken" ? "взят" : "закрыт"} />
          {t.state === "free" && <span>свободен · {ago(t.moved)}</span>}
          {t.state === "taken" && <span>взял {t.holder && <Holder who={t.holder} />} · {ago(t.moved)}</span>}
          {t.state === "closed" && <span data-outcome={t.outcome}>закрыт: <b>{t.outcome ? OUTCOME[t.outcome] : ""}</b>{t.fact ? ` — ${t.fact}` : ""}</span>}
          <span className="chip">{def?.boards[t.board]?.title ?? t.board}</span>
          {t.urgent && <span className="chip warn">срочно</span>}
          {t.count !== undefined && t.count > 1 && <span className="chip" data-count>×{t.count}</span>}
        </div>
        {t.gist && <section><h3>Суть</h3><p>{t.gist}</p></section>}
        {t.ready && <section><h3>Готово, когда</h3><p data-ready>{t.ready}</p></section>}
        <section>
          <h3>Хронология</h3>
          <ol className="wlines">
            {byDay(t.lines, (l) => l.at).map(([word, lines]) => (
              <Fragment key={word}>
                <li className="wday">{word}</li>
                {lines.map((l, i) => <li key={i} className={l.sys ? "sys" : undefined}><time>{hhmm(l.at)}</time><span className="mono">{callName(l.by)}</span><span>{l.text}</span></li>)}
              </Fragment>
            ))}
          </ol>
        </section>
        {t.links.length > 0 && <section><h3>Ссылки</h3><div className="wheld">{t.links.map((l) => <span key={l} className="chip">{l}</span>)}</div></section>}
        {t.machine && <details className="wmachine"><summary>Для машин</summary><pre>{t.machine}</pre></details>}
      </div>
    </RoutePage>
  );
}
