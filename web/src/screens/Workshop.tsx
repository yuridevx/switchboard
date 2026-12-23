// «Мастерская» — экран проекта, который ведёт мастерская: тикеты лежат на досках, работники берут их сами. Вкладки: «Доски» —
// у доски три стопки: можно брать, в работе, ждёт — у ждущего видно, чего и сколько; справа — чем кончились закрытые; «Панель» — кто что делает сейчас: строка на работника,
// её целиком собирают службы в момент чтения — своей картины работников у страницы нет. Тикет — страница со своим адресом.
// «Книга» — строка на число: значение и цель, кого число будит и открытый тикет о нём; «Устройство» — что настроено: проект, роли,
// подключения к базам. Числа и подключения отдаёт книга, определение — мастерская; своей копии определения у страницы нет.
// Экран только показывает: кнопок и форм здесь нет — тикеты и определение меняют сессии своими инструментами. Порядок тикетов
// (срочные впереди, потом старшие) отдают службы; экран лишь раскладывает их по стопкам и ставит доску человека первой.
// Определение мастерской ещё не применено — обычное состояние проекта, а не сбой чтения: под шапкой строка состояния, без «Повторить».
import { actingDef, bookGet, boardGet, CallError, forHuman, goalUnit, HUMAN, kindOf, linkOf, panelGet, peopleList, pileOf, sessionName, termMs, workshopGet, workshopPause, type WsPile, type BookConnection, type BookNumber, type OutputOf, type PanelRow, type Project, type WorkshopDef, type WsBoard, type WsOutcome, type WsRow } from "@sb/protocol";
import { Select, Switch, Text, Tooltip } from "@mantine/core";
import { Fragment, useEffect } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { act } from "../api.ts";
import { Failed, STATE_WORD, useCall, useShown } from "../common.tsx";
import { useLocal } from "../lib/local.ts";
import { ago, byDay, day, duration, hhmm, resetWord } from "../lib/time.ts";
import { ticketPath } from "../session/index.ts";
import { Deeds } from "./WorkshopDeeds.tsx";
import { RoutePage } from "../shell/Page.tsx";
import { useFleet } from "../store/fleet.ts";
import { foremost, Marks, standing, Stands } from "./WorkshopStands.tsx";

const TIP = { hover: true, focus: true, touch: true } as const;
type Tab = "" | "boards" | "panel" | "book" | "setup";
const TABS: Array<[Tab, string]> = [["", "Обзор"], ["boards", "Доски"], ["panel", "Панель"], ["book", "Книга"], ["setup", "Устройство"]];
const NO_DEF = "Определение мастерской ещё не применено";
const OUTCOME: Record<WsOutcome, string> = { done: "сделано", dropped: "снято", dup: "дубль", false: "ложная тревога" };
const OUTCOMES = Object.keys(OUTCOME) as WsOutcome[];
/** Отказ «определение не применено»: им отвечают доски, панель и определение такого проекта. */
const bare = (e: unknown) => (e instanceof CallError && e.word === "no_workshop" ? e : null);
const path = (project: string, tab: Tab = "") => `/workshop/${project}${tab ? `/${tab}` : ""}`;
const callName = (call: string) => (call.includes("@") ? sessionName(call) : call);
/** Держатель: сессия — ссылкой на её разговор, человек — словом. */
const Holder = ({ who }: { who: string }) => (kindOf(who) === "session" ? <Link className="linkish mono" to={`/work/${who}`} data-holder>{callName(who)}</Link> : <span className="mono" data-holder>{who}</span>);

/** В чьих руках тикет: у поручения — от кого к кому, на приёмке у поручившей — «принимает»; у обычного — держатель. */
const hands = (t: WsRow) => (!t.asker ? callName(t.holder!) : t.asker === t.holder ? `принимает ${callName(t.asker)}` : `${callName(t.asker)} → ${callName(t.holder!)}`);
/** Передач больше двух — видно, что дело ходит туда и обратно. */
const Passes = ({ t }: { t: WsRow }) => ((t.passes ?? 0) > 2 ? <span className="chip" data-passes>передач {t.passes}</span> : null);

/** Стопка открытого тикета — одно правило доске и панели: есть открытое ожидание — «ждёт», взят он или нет; иначе взят — «в работе»;
 *  иначе — «можно брать»: правило — pileOf договора. Ожидания считают службы при чтении; своей картины ожиданий у страницы нет. */
type Pile = WsPile;
const PILES: Array<[Pile, string]> = [["ready", "можно брать"], ["work", "в работе"], ["wait", "ждёт"]];
/** Заголовки открытых тикетов по номеру: ожидание называют заголовком. */
type Titles = Map<string, string>;
const titlesOf = (boards: WsBoard[]): Titles => new Map(boards.flatMap((b) => b.tickets.map((t) => [t.id, t.title])));
/** Чего ждёт тикет — словами: корень цепочки, на котором она кончается, иначе первое ожидание, и счёт остальных; ждёт только срока — до какого
 *  часа и что будет сделано. say — слова ссылки, которая не тикет. */
const waitWord = ({ waits = [], term, root }: Pick<WsRow, "waits" | "term" | "root">, titles?: Titles, say?: (w: string) => string) => {
  if (!waits.length) return term ? `ждёт до ${resetWord(term.at)}: ${term.or}` : "";
  const on = root ?? waits[0], title = titles?.get(on);
  return `ждёт${title || !say ? `: ${title ?? on}` : ` ${say(on)}`}${waits.length > 1 ? ` и ещё ${waits.length - 1}` : ""}`;
};

/** Плашка тикета на доске — ссылка на его страницу: «можно брать» — пунктиром, «в работе» — залитая, «ждёт» — с тем, чего ждёт,
 *  и сколько; держатель — у взятого, в какой бы стопке он ни лежал. */
function Tile({ t, project, human, titles }: { t: WsRow; project: string; human: boolean; titles: Titles }) {
  const pile = pileOf(t);
  return (
    <Link className={`ftile ${human ? "human" : pile}`} to={ticketPath(t.id)} title={t.id} data-ticket={t.id} data-state={t.state} data-pile={pile}>
      <span className="ftile-h"><span className={`lamp ${pile === "ready" ? "stopped" : pile === "work" ? "busy" : "waiting"}`} role="img" aria-label={PILES.find(([p]) => p === pile)![1]} /><span className="clamp2">{t.title}</span></span>
      {t.holder && <span className="fnote mono" data-holder>{hands(t)}</span>}
      <Passes t={t} />
      {t.urgent && <span className="chip warn" data-urgent>срочно</span>}
      {t.count !== undefined && t.count > 1 && <span className="chip" data-count>×{t.count}</span>}
      <Marks t={t} />
      {human && t.term ? <span className="fnote wwait" data-or>идём так: {t.term.or} · до {resetWord(t.term.at)}</span>
        : pile === "wait" ? <span className="fnote wwait" data-waits>{waitWord(t, titles)} · {ago(t.since)}</span> : <span className="fwhen">{ago(t.since)}</span>}
    </Link>
  );
}

function Board({ b, def, project, titles }: { b: WsBoard; def?: WorkshopDef; project: string; titles: Titles }) {
  // порядок внутри стопки отдают службы: срочные, потом старшие; у ждущих выше то, что ждёт дольше
  const piles = PILES.map(([pile, word]) => ({ pile, word, tickets: b.tickets.filter((t) => pileOf(t) === pile) }));
  piles[2].tickets.sort((x, y) => x.since - y.since);
  const human = b.owner === HUMAN;
  const ended = OUTCOMES.filter((o) => b.closed[o]);
  return (
    <section className="wboard" data-board={b.name} aria-label={b.title}>
      <header className="wboard-h">
        <Tooltip label={`${b.about} · хозяин доски: ${human ? "вы" : def?.roles[b.owner]?.title ?? b.owner}`} events={TIP}><h2 tabIndex={0}>{b.title}</h2></Tooltip>
        <span className="fnote" data-piles>{piles.map((p) => `${p.word} ${p.tickets.length}`).join(" · ")}</span>
        <span className="grow" />
        {ended.length > 0 && <span className="fnote" data-closed>закрыто: {ended.map((o) => `${OUTCOME[o]} ${b.closed[o]}`).join(" · ")}</span>}
      </header>
      {/* на доске человека первым стоит то, что ждёт его; дела держателей — ниже */}
      {[true, false].flatMap((you) => piles.map((p) => ({ ...p, you, tickets: p.tickets.filter((t) => forHuman(b, t) === you) }))).filter((p) => p.tickets.length).map((p) => (
        <div key={`${p.you}${p.pile}`} className="wtiles" role="group" aria-label={p.word} data-pile={p.pile}>{p.tickets.map((t) => <Tile key={t.id} t={t} project={project} human={p.you} titles={titles} />)}</div>
      ))}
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
                <Link className="chip mono" to={ticketPath(t.id)} title={t.title} data-ticket={t.id}>{t.id}</Link>
                {t.asker && <span className="fnote" data-asker>{t.asker === t.holder ? "принимает" : `от ${callName(t.asker)}`}</span>}
                {pileOf(t) === "wait" && <span className="fnote" data-waits>{waitWord(t)}</span>}
              </Fragment>
            ))}
          </span>
          <span className="fwhen">{w.state ? STATE_WORD[w.state] : ""}</span>
        </div>
      ))}
    </div>
  );
}

/** Ожидание словами человека: мера — её имя из определения и ответ, остальное — ссылкой. */
const waitHuman = (w: string, def?: WorkshopDef) => {
  const { kind, name } = linkOf(w);
  if (kind === "check") {
    const [, check = name, said] = /^(\S+)(?: — (.*))?$/.exec(name) ?? [];
    return `меру «${def?.checks[check]?.title ?? check}»${said ? ` — ${said}` : ""}`;
  }
  return w;
};
/** Чего ждёт тикет стопки «ждёт» — одним словом. */
const waitKind = (t: WsRow) => {
  const kind = t.waits?.length ? linkOf(t.waits[0]).kind : undefined;
  return !kind ? "срок" : kind === "check" ? "меру" : kind === "pr" ? "запрос" : "тикет";
};

/** Определение, по которому живёт проект. Своего нет — это ответ, а не сбой чтения. */
function useDef(project: string) {
  const read = useCall(workshopGet, { project }), none = bare(read.error);
  useShown(none);
  return { read, def: read.data || none ? actingDef(project, read.data?.def) : undefined };
}

/** «Обзор»: страница из трёх чтений — доски, панель работы, книга; своих данных у неё нет. Сверху — что ждёт человека, главное число
 *  проекта и стены: числа вне цели с их тикетами — в какой стопке, чего ждёт, кто ведёт и что он сейчас делает. Ниже — правки
 *  (сколько держат, сколько ждут меру), стопки по всем доскам ролей и чем кончились закрытые. */
function Overview({ boards, workers, numbers, now, def, project }: { boards: WsBoard[]; workers: PanelRow[]; numbers: BookNumber[]; now: number; def?: WorkshopDef; project: string }) {
  const mine = foremost(boards.flatMap((b) => b.tickets.filter((t) => forHuman(b, t)))), work = boards.flatMap((b) => b.tickets.filter((t) => !forHuman(b, t)));
  const byId = new Map(work.map((t) => [t.id, t])), titles = titlesOf(boards);
  const saying = new Map(workers.filter((w) => w.callsign && w.now).map((w) => [w.callsign!, w.now!]));
  const main = numbers.find((n) => n.main);
  const stands = standing(work, useFleet((f) => f.sessions)), shown = new Set(stands.map((x) => x.t.id));
  const off = numbers.filter((n) => n.out && n.ticket && !late(n, now) && n !== main), walls = off.filter((n) => !shown.has(n.ticket!));
  // тикет числа держит других или стоит — он строкой «Стоит», и значение с целью там же
  const out = (t: WsRow) => off.filter((n) => n.ticket === t.id).map((n) => <span key={n.name} className="wwall-h" data-out={n.name}><span className="fnote">{n.title}</span><span className="why">✕ {valueWord(n)}</span><span className="fnote">цель {n.goal}</span></span>);
  const measured = (measure: string) => numbers.find((n) => def?.numbers[n.name]?.measure === measure && n.value !== undefined);
  const held = measured("fix-held"), kept = measured("fix-kept"), failed = measured("fix-failed");
  const asking = work.filter((t) => t.waits?.some((w) => w.startsWith("check:"))).length;
  const piles = PILES.map(([pile, word]) => ({ pile, word, n: work.filter((t) => pileOf(t) === pile).length }));
  const kinds = new Map<string, number>();
  for (const t of work) if (pileOf(t) === "wait") kinds.set(waitKind(t), (kinds.get(waitKind(t)) ?? 0) + 1);
  const ended = OUTCOMES.map((o) => [o, boards.reduce((s, b) => s + (b.closed[o] ?? 0), 0)] as const).filter(([, n]) => n);
  const says = (t: WsRow) => {
    const said = t.holder ? saying.get(t.holder) : undefined;
    return <span className="fnote" data-says>{t.holder ? <><span className="mono">{hands(t)}</span>{said ? `: ${said.text} · ${ago(said.at)}` : ""}</> : "никто не взял"}</span>;
  };
  const wall = (n: BookNumber, bare = false) => {
    const t = byId.get(n.ticket!), pile = t ? pileOf(t) : undefined;
    return (
      <Link key={n.name} className="wwall" to={ticketPath(n.ticket!)} data-wall={n.name}>
        {!bare && <span className="wwall-h"><b>{n.title}</b><span className="why">✕ {valueWord(n)}</span><span className="fnote">цель {n.goal}</span>{t?.round ? <span className="fnote" data-round>круг {t.round}</span> : null}</span>}
        {bare && t?.round ? <span className="fnote" data-round>круг {t.round}</span> : null}
        {t && <span className="fnote" data-pile={pile}>{pile === "wait" ? `${waitWord(t, titles, (w) => waitHuman(w, def))} · ${ago(t.since)}` : pile === "work" ? `в работе · ${ago(t.since)}` : `можно брать · никто не взял ${ago(t.since)}`}</span>}
        {t?.holder && says(t)}
      </Link>
    );
  };
  return (
    <div className="wover">
      {mine.length > 0 && (
        <section className="wboard" aria-label="Ждёт вас" data-over="human">
          <header className="wboard-h"><h2>Ждёт вас</h2><span className="fnote">{mine.length} · старшему {ago(Math.min(...mine.map((t) => t.since)))}</span></header>
          <div className="wtiles">{mine.slice(0, 3).map((t) => <Tile key={t.id} t={t} project={project} human titles={titles} />)}</div>
          {mine.length > 3 && <Link className="linkish fnote" to={path(project, "boards")} data-more>ещё {mine.length - 3}</Link>}
        </section>
      )}
      <Deeds byId={byId} waits={(t) => waitWord(t, titles, (w) => waitHuman(w, def))} />
      <Stands rows={stands} to={ticketPath} says={(t) => <>{out(t)}{says(t)}</>} />
      {main && (
        <section className="wboard" aria-label="Главное число" data-over="main">
          <header className="wboard-h"><h2>{main.title}</h2><span className="fnote">{def?.roles[main.owner]?.title ?? main.owner}</span><span className="grow" /><span className="fnote">{main.at !== undefined ? ago(main.at, now) : ""}</span></header>
          <div className="wbig"><b className={main.out ? "why" : "wok"} data-out={!!main.out}>{main.value !== undefined ? `${main.out ? "✕" : "✓"} ${valueWord(main)}` : "—"}</b><span className="fnote">цель {main.goal}</span></div>
          {main.out && main.ticket && !shown.has(main.ticket) && wall(main, true)}
        </section>
      )}
      {walls.length > 0 && (
        <section className="wboard" aria-label="Стены" data-over="walls">
          <header className="wboard-h"><h2>Стены</h2><span className="fnote">чисел вне цели {walls.length}</span></header>
          {walls.map((n) => wall(n))}
        </section>
      )}
      <section className="wboard" aria-label="Тикеты" data-over="piles">
        <header className="wboard-h">
          <h2>Тикеты</h2>
          <span className="grow" />
          {ended.length > 0 && <span className="fnote" data-closed>закрыто: {ended.map(([o, n]) => `${OUTCOME[o]} ${n}`).join(" · ")}</span>}
        </header>
        <div className="wpiles">
          {piles.map((p) => <Link key={p.pile} className={`wpile ${p.pile}`} to={path(project, "boards")} data-pile={p.pile}><b>{p.n}</b>{p.word}</Link>)}
          {held && <span className="wpile" data-held><b>{valueWord(held)}</b>правок держат</span>}
          {kept && <span className="wpile" data-kept><b>{valueWord(kept)}</b>держат</span>}
          {failed && <span className="wpile" data-failed><b>{valueWord(failed)}</b>не держат</span>}
          {asking > 0 && <span className="wpile wait" data-asking><b>{asking}</b>ждут меру</span>}
        </div>
        {kinds.size > 0 && <span className="fnote" data-kinds>ждут: {[...kinds].map(([k, n]) => `${k} ${n}`).join(" · ")}</span>}
      </section>
    </div>
  );
}

type Applied = OutputOf<typeof workshopGet>;
/** Значение числа словами: с единицей его цели. */
const valueWord = (n: BookNumber) => [n.value!.toLocaleString("ru-RU", { maximumFractionDigits: 2 }), goalUnit(n.goal)].filter(Boolean).join(" ");
/** Снимок не свежий: мера после него не ответила либо пропущено больше такта расписания — такое значение показывается прошлым. */
const late = (n: BookNumber, now: number) => !!n.silent || (n.at !== undefined && now - n.at > 2 * termMs(n.every));

/** «Книга»: строка на число, главное число проекта — первой, дальше вне цели — сверху. Значение в цели и вне цели различает знак, а не один цвет; мера не ответила —
 *  слова и прошлое значение, возраст в конце строки — возраст снимка. */
function Book({ numbers, now, def, project }: { numbers: BookNumber[]; now: number; def?: WorkshopDef; project: string }) {
  // главное число проекта — первой строкой и крупнее, каким бы ни был его снимок
  const rank = (n: BookNumber) => (n.main ? -1 : n.value === undefined || late(n, now) ? 1 : n.out ? 0 : 2);
  if (!numbers.length) return <Text className="muted">Чисел нет</Text>;
  return (
    <div className="wlist" role="table" aria-label="Книга метрик">
      {[...numbers].sort((a, b) => rank(a) - rank(b)).map((n) => {
        const x = def?.numbers[n.name], old = n.value === undefined || late(n, now);
        return (
          <div key={n.name} className={`wrow${n.main ? " wmain" : ""}`} role="row" data-number={n.name} data-main={n.main || undefined}>
            <span className={`lamp ${old ? "waiting" : n.out ? "failed" : "idle"}`} role="img" aria-label={n.value === undefined && !n.silent ? "снимка ещё нет" : old ? "мера не ответила" : n.out ? "вне цели" : "в цели"} />
            <span className="wwho"><b>{n.title}</b><span className="fnote">{def?.roles[n.owner]?.title ?? n.owner}{x ? ` · ${x.check ? "команда" : x.from ?? "история флота"}` : ""}</span></span>
            <span className="wval" data-value>
              {n.value === undefined && !n.silent ? <span className="fnote">снимка ещё нет</span>
                : old ? <><span className="why" data-late title={n.silent?.why || undefined}>мера не ответила</span>{n.value !== undefined && <span data-was> · было {valueWord(n)}</span>}</>
                : <b className={n.out ? "why" : "wok"} data-out={!!n.out}>{n.out ? "✕" : "✓"} {valueWord(n)}</b>}
              <span className="fnote"> · цель {n.goal}</span>
            </span>
            <span className="wheld">
              {Object.entries(def?.roles ?? {}).filter(([, r]) => r.wake?.numbers?.includes(n.name)).map(([name, r]) => <span key={name} className="chip" data-wakes>будит: {r.title}</span>)}
              {n.ticket && <Link className="chip mono" to={ticketPath(n.ticket)} data-ticket={n.ticket}>{n.ticket}</Link>}
            </span>
            <span className="fwhen">{n.at !== undefined ? ago(n.at, now) : ""}</span>
          </div>
        );
      })}
    </div>
  );
}

/** Чем будят роль — словами: расписание, события запросов на слияние, вебхук, числа книги. */
const wakeWords = (def: WorkshopDef, w: NonNullable<WorkshopDef["roles"][string]["wake"]>) =>
  [w.every && `раз в ${duration(termMs(w.every))}`, w.pr && "события PR", w.hook && "вебхук", w.numbers?.length && `числа: ${w.numbers.map((n) => def.numbers[n]?.title ?? n).join(", ")}`].filter(Boolean).join(" · ");

/** «Устройство»: что настроено — проект, роли, подключения к базам. Меняет это сессия по просьбе человека: полей и кнопок нет.
 *  Ключ подключения на страницу не выводится. Отвечает ли база, говорит книга: нет этих полей — строка без этой части. */
function Setup({ a, name, connections, now }: { a: Applied; name: string; connections?: BookConnection[]; now?: number }) {
  const { def } = a, uses = (c: string) => Object.values(def.numbers).filter((n) => n.from === c).length;
  return (
    <div className="wsetup">
      <section aria-label="Проект">
        <h2>Проект</h2>
        <div className="wrow wkv" data-project><span>{name}</span><b>мастерская</b><span className="fnote"><span className="mono">{a.repo} · {a.commit.slice(0, 7)}</span> · применено {day(a.at)} {hhmm(a.at)}</span></div>
        <div className="wrow wkv" data-persist><span>Непрерывный режим</span><b>{def.persist ? "свой текст" : "текст флота"}</b>{def.persist && <span className="fnote mono">{def.persist}</span>}</div>
      </section>
      {Object.keys(def.roles).length > 0 && <section aria-label="Роли">
        <h2>Роли</h2>
        {Object.entries(def.roles).map(([role, r]) => (
          <div key={role} className="wrow wrole" data-role={role}>
            <span className="wwho"><b>{r.title}{(r.size ?? 1) > 1 ? ` × ${r.size}` : ""}</b><span className="fnote">{r.duties}</span></span>
            <span className="wnow" data-wake>{r.wake ? wakeWords(def, r.wake) : ""}</span>
            <span className="wheld">
              {r.boards.map((b) => <span key={b} className="chip" data-board-of>{def.boards[b]?.title ?? b}</span>)}
              {r.tags?.map((t) => <span key={t} className="fnote" data-tag>#{t}</span>)}
            </span>
            <span className="fwhen mono">{r.model}</span>
          </div>
        ))}
      </section>}
      {connections && connections.length > 0 && (
        <section aria-label="Базы">
          <h2>Базы</h2>
          {connections.map((c) => (
            <div key={c.name} className="wrow" data-base={c.name}>
              <span className={`lamp ${c.silent ? "failed" : c.at !== undefined ? "idle" : "stopped"}`} role="img" aria-label={c.silent ? "не отвечает" : c.at !== undefined ? "отвечает" : "мер ещё не было"} />
              <span className="wwho"><b>{c.name}</b><span className="fnote">{c.kind} · {c.url}</span></span>
              <span className="wnow mono" data-user>{c.user}</span>
              <span className="wheld">
                {c.silent && <span className="why" data-silent title={c.silent.why || undefined}>не отвечает · {ago(c.silent.at, now)}</span>}
                <span className="chip" data-uses>чисел: {uses(c.name)}</span>
              </span>
              <span className="fwhen" data-answered>{c.at !== undefined ? `отвечала: ${ago(c.at, now)}` : ""}</span>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

/** Раздел «Мастерская»: проект — из адреса, без него — последний открытый, иначе первый со своей папкой в git: там бывает
 *  своё определение. Доски есть у каждого проекта. */
export function Workshop() {
  const { project, tab } = useParams();
  const go = useNavigate();
  const [last, setLast] = useLocal("workshop.project", "");
  const people = useCall(peopleList, {});
  const projects = people.data?.projects ?? [];
  const pick = project ?? (projects.find((p) => p.id === last) ?? projects.find((p) => p.repo) ?? projects[0])?.id;
  useEffect(() => {
    if (!project && pick) go(path(pick), { replace: true });
    if (project && project !== last) setLast(project);
  }, [project, pick]); // eslint-disable-line react-hooks/exhaustive-deps
  if (people.error) return <Failed error={people.error} retry={() => void people.refetch()} />;
  if (!project || !people.data) return <div className="hole">{people.data && !pick ? "Проектов нет" : null}</div>;
  return <Shop project={project} tab={tab} projects={projects} />;
}

/** Экран мастерской проекта; projects — выбор проекта в шапке. */
function Shop({ project, tab: named, projects }: { project: string; tab?: string; projects: Project[] }) {
  const tab: Tab = named === "boards" || named === "panel" || named === "book" || named === "setup" ? named : "";
  const go = useNavigate();
  const onBoards = useCall(boardGet, tab === "" || tab === "boards" ? { project } : null);
  // фраза «сейчас» и состояние сессии меняются мимо записей мастерской: панель перечитывается, пока открыта
  const onPanel = useCall(panelGet, tab === "" || tab === "panel" ? { project } : null, { refetch: 15_000 });
  // снимок числа и ответ базы меняет проход книги: она говорит «изменилось», и открытое чтение берётся заново
  const onBook = useCall(bookGet, tab === "" || tab === "book" || tab === "setup" ? { project } : null);
  const { read: defRead, def } = useDef(project);
  const got = tab === "" || tab === "boards" ? onBoards : tab === "panel" ? onPanel : tab === "book" ? onBook : defRead;
  const name = projects.find((p) => p.id === project)?.name ?? project;
  const boards = onBoards.data?.boards, workers = onPanel.data?.workers;
  // своего определения нет — «Устройству» показать нечего: причина стоит строкой, полоса её не повторяет
  const noDef = bare(got.error);
  // «Устройство» стоит на определении: книга молчит — строк баз нет, остальное на месте
  useShown(tab === "setup" ? onBook.error : null);
  const body = () => {
    if (tab === "panel") return workers && <Panel workers={workers} def={def} project={project} />;
    if (tab === "book") return onBook.data && <Book numbers={onBook.data.numbers} now={onBook.data.now} def={def} project={project} />;
    if (tab === "setup") return defRead.data && <Setup a={defRead.data} name={name} connections={onBook.data?.connections} now={onBook.data?.now} />;
    if (tab === "") return boards && workers && onBook.data && <Overview boards={boards} workers={workers} numbers={onBook.data.numbers} now={onBook.data.now} def={def} project={project} />;
    return boards && (
      <div className="wboards">
        {[...boards.filter((b) => b.owner === HUMAN), ...boards.filter((b) => b.owner !== HUMAN)].map((b) => <Board key={b.name} b={b} def={def} project={project} titles={titlesOf(boards)} />)}
      </div>
    );
  };
  return (
    <div className="scroll">
      <div className="page workshop">
        <header className={`fhead${defRead.data?.paused ? " paused" : ""}`}>
          <h1>Мастерская</h1>
          {projects.length > 1
            ? <Select size="xs" w={230} aria-label="Проект" allowDeselect={false} data={projects.map((p) => ({ value: p.id, label: p.name }))} value={project} onChange={(v) => v && go(path(v))} />
            : <Text fw={600}>{name}</Text>}
          <nav className="subtabs ftabs" role="tablist" aria-label="Разделы мастерской">
            {TABS.map(([id, word]) => <Link key={id} role="tab" aria-selected={tab === id} to={path(project, id)}>{word}</Link>)}
          </nav>
          <span className="grow" />
          {defRead.data && <Switch label="Пауза" checked={!!defRead.data.paused} onChange={async (e) => { const on = e.currentTarget.checked; await act(workshopPause, { project, on }); }} />}
        </header>
        {noDef ? <Text className="muted" data-no-def>{NO_DEF}</Text> : got.error ? <Failed error={got.error} retry={() => void got.refetch()} /> : body()}
      </div>
    </div>
  );
}

/** Страница тикета мастерской: состояние одной строкой, людям — суть, условие готовности и хронология; часть для машин свёрнута. */
export function WorkshopTicket() {
  const { project = "", id = "" } = useParams();
  const got = useCall(boardGet, { project, ticket: id });
  const { read, def } = useDef(project), known = !read.isPending;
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
          {t.state === "taken" && t.holder && <span>{!t.asker ? <>взял <Holder who={t.holder} /></> : t.asker === t.holder ? <>принимает <Holder who={t.asker} /></> : <>поручил <Holder who={t.asker} /> → <Holder who={t.holder} /></>} · {ago(t.moved)}</span>}
          <Passes t={t} />
          {t.state === "closed" && <span data-outcome={t.outcome}>закрыт: <b>{t.outcome ? OUTCOME[t.outcome] : ""}</b>{t.fact ? ` — ${t.fact}` : ""}</span>}
          {/* служебного имени доски и чужих слов о сроке, пока определение читается, не показывают */}
          {known && <span className="chip">{def?.boards[t.board]?.title ?? t.board}</span>}
          {t.urgent && <span className="chip warn">срочно</span>}
          {t.count !== undefined && t.count > 1 && <span className="chip" data-count>×{t.count}</span>}
          <Marks t={t} />
          {t.root && <span data-root>ждёт <Link className="linkish mono" to={ticketPath(t.root)}>{t.root}</Link></span>}
        </div>
        {t.pieces && <p className="wpieces" data-pieces>куски: {[...OUTCOMES.map((o) => [t.pieces![o], OUTCOME[o]] as const), ...PILES.map(([pile, word]) => [t.pieces![pile], word] as const)].filter(([n]) => n).map(([n, word]) => `${n} ${word}`).join(" · ")}{t.pieces.round?.length ? ` · на круге: ${t.pieces.round.join(", ")}` : ""}</p>}
        {known && t.term && (forHuman({ owner: def?.boards[t.board]?.owner ?? "" }, t)
          ? <section><h3>Идём так</h3><p data-term>{t.term.or} · возразить до {resetWord(t.term.at)}</p></section>
          : <section><h3>Срок</h3><p data-term>до {resetWord(t.term.at)}: {t.term.or}</p></section>)}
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
