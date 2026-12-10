// «Мастерская» — информационные страницы проекта, который переключён с фабрики на мастерскую (дизайн d-workshop).
// Четыре вкладки: «Доски» — тикеты лежат на досках, свободные и взятые; «Панель» — кто что делает сейчас; «Книга» — числа проекта;
// «Устройство» — переключатель проекта, роли и базы. Страница только показывает: кнопок и форм настройки здесь нет —
// доски, тикеты и определение меняют сессии своими инструментами (принцип пользователя 10 дек.).
import { peopleList, workshopGet, workshopTicket, type Workshop as Shop, type WsNumber, type WsOutcome, type WsRow } from "@sb/protocol";
import { Select, Text, Tooltip } from "@mantine/core";
import { useNavigate, useParams } from "react-router";
import { Failed, useCall } from "../common.tsx";
import { ago, hhmm } from "../lib/time.ts";
import { RoutePage } from "../shell/Page.tsx";

const TIP = { hover: true, focus: true, touch: true } as const;
type Tab = "" | "panel" | "book" | "setup";
const TABS: Array<[Tab, string]> = [["", "Доски"], ["panel", "Панель"], ["book", "Книга"], ["setup", "Устройство"]];
const OUTCOME: Record<WsOutcome, string> = { done: "сделано", dropped: "снято", dup: "дубль", false: "ложная тревога" };
const OUTCOMES = Object.keys(OUTCOME) as WsOutcome[];
const STATE_WORD: Record<string, string> = { idle: "свободна", busy: "работает", waiting: "ждёт вас", stopped: "остановлена", failed: "упала", starting: "поднимается" };
const path = (project: string, tab: Tab = "") => `/factory/${project}${tab ? `/${tab}` : ""}`;
const ticketPath = (project: string, id: string) => `/factory/${project}/t/${id}`;
const callName = (call: string) => (call.includes("@") ? call.slice(0, call.indexOf("@")) : call);
const onKey = (run: () => void) => (e: React.KeyboardEvent) => e.key === "Enter" && run();
const roleWord = (s: Shop, name: string) => s.roles.find((r) => r.name === name)?.title ?? name;

/** Плашка тикета на доске: свободный — пунктиром, взятый — залитый; у взятого — кто держит и чего ждёт. */
function Tile({ t, human, open }: { t: WsRow; human?: boolean; open: () => void }) {
  return (
    <div className={`ftile ${human ? "human" : t.state === "free" ? "ready" : "work"}`} role="button" tabIndex={0} title={t.id} data-ticket={t.id} data-state={t.state} onClick={open} onKeyDown={onKey(open)}>
      <span className="ftile-h"><span className={`lamp ${t.state === "free" ? "stopped" : "busy"}`} role="img" aria-label={t.state === "free" ? "свободен" : "взят"} /><span className="clamp2">{t.title}</span></span>
      {t.holder && <span className="fnote mono" data-holder>{callName(t.holder)}</span>}
      {t.waits && <span className="fnote trunc" data-waits>ждёт: {t.waits}</span>}
      {t.urgent && <span className="chip warn" data-urgent>срочно</span>}
      {t.count && t.count > 1 && <span className="chip" data-count>×{t.count}</span>}
      <span className="fwhen">{ago(t.moved)}</span>
    </div>
  );
}

/** «Доски»: доска человека первой; у доски — свободные, потом взятые, и чем кончились закрытые. */
function Boards({ s, open }: { s: Shop; open: (id: string) => void }) {
  return (
    <div className="wboards">
      {s.boards.map((b) => {
        const free = b.tickets.filter((t) => t.state === "free").sort((x, y) => Number(!!y.urgent) - Number(!!x.urgent) || x.moved - y.moved);
        const taken = b.tickets.filter((t) => t.state === "taken");
        const human = b.owner === "человек";
        return (
          <section key={b.name} className="wboard" data-board={b.name} aria-label={b.title}>
            <header className="wboard-h">
              <Tooltip label={`${b.about} · хозяин доски: ${human ? "вы" : roleWord(s, b.owner)}`} events={TIP}><h2 tabIndex={0}>{b.title}</h2></Tooltip>
              <span className="fnote">свободных {free.length} · взято {taken.length}</span>
              <span className="grow" />
              {OUTCOMES.some((o) => b.closed[o]) && <span className="fnote" data-closed>закрыто: {OUTCOMES.filter((o) => b.closed[o]).map((o) => `${OUTCOME[o]} ${b.closed[o]}`).join(" · ")}</span>}
            </header>
            <div className="wtiles">
              {[...free, ...taken].map((t) => <Tile key={t.id} t={t} human={human} open={() => open(t.id)} />)}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** «Панель»: строка на работника — что делает сейчас (пишет сам), состояние сессии и взятые тикеты. Роли без сессии — «сессии нет». */
function Panel({ s, open, go }: { s: Shop; open: (id: string) => void; go: (to: string) => void }) {
  return (
    <div className="wlist" role="table" aria-label="Панель работы">
      {s.workers.map((w, i) => (
        <div key={w.callsign ?? `${w.role}-${i}`} className="wrow wpanel" role="row" data-worker={w.callsign ?? w.role}>
          <span className={`lamp ${w.callsign ? w.state : "failed"}`} role="img" aria-label={w.callsign ? STATE_WORD[w.state ?? ""] ?? w.state : "сессии нет"} />
          <span className="wwho">
            <b>{roleWord(s, w.role)}</b>
            {w.callsign
              ? <button type="button" className="linkish mono" onClick={() => go(`/work/${w.callsign}`)}>{callName(w.callsign)}</button>
              : <span className="why">сессии нет</span>}
          </span>
          <span className="wnow" data-now>{w.now ?? ""}{w.nowAt ? <span className="fnote"> · {ago(w.nowAt)}</span> : null}</span>
          <span className="wheld">{w.tickets.map((id) => <button key={id} type="button" className="chip mono" onClick={() => open(id)}>{id}</button>)}</span>
          <span className="fwhen">{w.callsign ? STATE_WORD[w.state ?? ""] ?? w.state : ""}</span>
        </div>
      ))}
    </div>
  );
}

/** Значение числа: в цели, вне цели или мера не ответила — тогда прошлый снимок со своим временем. */
function Value({ n }: { n: WsNumber }) {
  if (n.late || n.value === undefined) return <span className="why" data-late>мера не ответила{n.value ? ` · было ${n.value}` : ""}</span>;
  return <b className={n.ok ? "wok" : "why"} data-ok={n.ok}>{n.value}</b>;
}

/** «Книга»: число, цель, сейчас, хозяин; кого число будит и открыт ли о нём тикет. */
function Book({ s, open }: { s: Shop; open: (id: string) => void }) {
  return (
    <div className="wlist" role="table" aria-label="Книга метрик">
      {[...s.numbers].sort((a, b) => Number(a.ok ?? false) - Number(b.ok ?? false)).map((n) => (
        <div key={n.name} className="wrow wbook" role="row" data-number={n.name}>
          <span className={`lamp ${n.late ? "waiting" : n.ok ? "idle" : "failed"}`} role="img" aria-label={n.late ? "мера не ответила" : n.ok ? "в цели" : "вне цели"} />
          <span className="wwho"><b>{n.title}</b><span className="fnote">{roleWord(s, n.owner)} · {n.from}</span></span>
          <span className="wval"><Value n={n} /><span className="fnote"> цель {n.goal}</span>{n.was && !n.late && n.was !== n.value ? <span className="fnote"> · было {n.was}</span> : null}</span>
          <span className="wheld">
            {n.wakes.map((r) => <span key={r} className="chip" data-wakes>будит: {roleWord(s, r)}</span>)}
            {n.ticket && <button type="button" className="chip mono" onClick={() => open(n.ticket!)}>{n.ticket}</button>}
          </span>
          <span className="fwhen">{n.at ? ago(n.at) : ""}</span>
        </div>
      ))}
    </div>
  );
}

const wakeWords = (s: Shop, w: Shop["roles"][number]["wake"]) =>
  [w.every && `таймер ${w.every}`, w.numbers?.length && `числа: ${w.numbers.map((n) => s.numbers.find((x) => x.name === n)?.title ?? n).join(", ")}`, w.pr && "PR", w.hook && "вебхук", "пинок"].filter(Boolean).join(" · ");

/** «Устройство»: что настроено. Меняет это сессия по просьбе человека — здесь только показ. */
function Setup({ s, name }: { s: Shop; name: string }) {
  return (
    <div className="wsetup">
      <section aria-label="Проект">
        <h2>Проект</h2>
        <div className="wrow wkv"><span>{name}</span><b data-work>мастерская</b><span className="fnote mono">{s.repo} · {s.commit.slice(0, 7)} · применено {hhmm(s.at)}</span></div>
      </section>
      <section aria-label="Роли">
        <h2>Роли</h2>
        {s.roles.map((r) => (
          <div key={r.name} className="wrow wrole" data-role={r.name}>
            <span className="wwho"><b>{r.title}{r.size > 1 ? ` × ${r.size}` : ""}</b><span className="fnote">{r.duties}</span></span>
            <span className="wnow">{wakeWords(s, r.wake)}</span>
            <span className="wheld">
              {r.boards.map((b) => <span key={b} className="chip">{s.boards.find((x) => x.name === b)?.title ?? b}</span>)}
              <span className="chip" data-memory>{r.memory ? "новая память" : "кусочки"}</span>
            </span>
            <span className="fwhen mono">{r.model}</span>
          </div>
        ))}
      </section>
      <section aria-label="Базы">
        <h2>Базы</h2>
        {s.bases.map((b) => (
          <div key={b.name} className="wrow wbase" data-base={b.name}>
            <span className={`lamp ${b.ok ? "idle" : "failed"}`} role="img" aria-label={b.ok ? "отвечает" : "не отвечает"} />
            <span className="wwho"><b>{b.name}</b><span className="fnote">{b.kind} · {b.host}</span></span>
            <span className="wnow mono">{b.user}</span>
            <span className="wheld"><span className="chip">чисел: {b.numbers}</span></span>
            <span className="fwhen">{b.at ? ago(b.at) : ""}</span>
          </div>
        ))}
      </section>
    </div>
  );
}

/** Экран мастерской проекта. projects — все проекты раздела (фабрики и мастерские): переход между ними — тем же выбором. */
export function Workshop({ project, tab: named, projects }: { project: string; tab?: string; projects: string[] }) {
  const tab: Tab = named === "panel" || named === "book" || named === "setup" ? named : "";
  const go = useNavigate();
  const people = useCall(peopleList, {});
  const one = useCall(workshopGet, { project }, { refetch: 15_000 });
  const s = one.data?.workshop;
  const nameOf = (id: string) => people.data?.projects.find((p) => p.id === id)?.name ?? id;
  if (one.error) return <Failed error={one.error} retry={() => void one.refetch()} />;
  if (!s) return <div className="hole" />;
  const open = (id: string) => go(ticketPath(project, id));
  return (
    <div className="scroll">
      <div className="page factory workshop">
        <header className="fhead">
          <h1>Мастерская</h1>
          {projects.length > 1
            ? <Select size="xs" w={172} aria-label="Проект" allowDeselect={false} data={projects.map((p) => ({ value: p, label: nameOf(p) }))} value={project} onChange={(v) => v && go(path(v))} />
            : <Text fw={600}>{nameOf(project)}</Text>}
          <nav className="subtabs ftabs" role="tablist" aria-label="Разделы мастерской">
            {TABS.map(([id, word]) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => go(path(project, id))}>{word}</button>)}
          </nav>
        </header>
        {tab === "" ? <Boards s={s} open={open} /> : tab === "panel" ? <Panel s={s} open={open} go={go} /> : tab === "book" ? <Book s={s} open={open} /> : <Setup s={s} name={nameOf(project)} />}
      </div>
    </div>
  );
}

/** Страница тикета: людям — суть, условие готовности и хронология; часть для машин свёрнута. Только чтение. */
export function WorkshopTicket() {
  const { project = "", id = "" } = useParams();
  const go = useNavigate();
  const got = useCall(workshopTicket, { ticket: id }, { refetch: 15_000 });
  const shop = useCall(workshopGet, { project });
  const t = got.data?.ticket, s = shop.data?.workshop;
  const home = path(project);
  if (got.error) return <RoutePage title={id} home={home}><Failed error={got.error} /></RoutePage>;
  if (!t || !s) return <RoutePage title={id} home={home}>{null}</RoutePage>;
  const board = s.boards.find((b) => b.name === t.board)?.title ?? t.board;
  return (
    <RoutePage home={home} title={<><span className="mono">{t.id}</span> · {t.title}</>}>
      <div className="wticket" data-state={t.state}>
        <div className="wstate">
          <span className={`lamp ${t.state === "free" ? "stopped" : t.state === "taken" ? "busy" : t.outcome === "done" ? "idle" : "stopped"}`} role="img" aria-label={t.state} />
          {t.state === "free" && <span>свободен {ago(t.moved)}</span>}
          {t.state === "taken" && <span>взял <button type="button" className="linkish mono" onClick={() => go(`/work/${t.holder}`)}>{callName(t.holder ?? "")}</button> · {ago(t.moved)}</span>}
          {t.state === "closed" && <span data-outcome={t.outcome}>закрыт: <b>{OUTCOME[t.outcome ?? "done"]}</b>{t.fact ? ` — ${t.fact}` : ""}</span>}
          <span className="chip">{board}</span>
          {t.urgent && <span className="chip warn">срочно</span>}
          {t.waits && <span className="fnote">ждёт: {t.waits}</span>}
        </div>
        {t.gist && <section><h3>Суть</h3><p>{t.gist}</p></section>}
        {t.ready && <section><h3>Готово, когда</h3><p data-ready>{t.ready}</p></section>}
        <section>
          <h3>Хронология</h3>
          <ol className="wlines">
            {t.lines.map((l, i) => (
              <li key={i} className={l.sys ? "sys" : undefined}>
                <time>{hhmm(l.at)}</time><span className="mono">{callName(l.by)}</span><span>{l.text}</span>
              </li>
            ))}
          </ol>
        </section>
        {t.links.length > 0 && <section><h3>Ссылки</h3><div className="wheld">{t.links.map((l) => <span key={l} className="chip">{l}</span>)}</div></section>}
        {t.machine && <details className="wmachine"><summary>Для машин</summary><pre>{t.machine}</pre></details>}
      </div>
    </RoutePage>
  );
}
