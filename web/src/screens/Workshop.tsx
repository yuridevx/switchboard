// «Мастерская» — экран проекта, который ведёт мастерская: тикеты лежат на досках, работники берут их сами. Вкладки: «Доски» —
// у доски три стопки: можно брать, в работе, ждёт — у ждущего видно, чего и сколько; справа — чем кончились закрытые; «Панель» — кто что делает сейчас: строка на работника,
// её целиком собирают службы в момент чтения — своей картины работников у страницы нет. Тикет — страница со своим адресом.
// «Книга» — строка на число: значение и цель, кого число будит и открытый тикет о нём; «Устройство» — что настроено: проект, роли,
// подключения к базам. Числа и подключения отдаёт книга, определение — мастерская; своей копии определения у страницы нет.
// Экран только показывает: кнопок и форм здесь нет — тикеты и определение меняют сессии своими инструментами. Порядок тикетов
// (срочные впереди, потом старшие) отдают службы; экран лишь раскладывает их по стопкам и ставит доску человека первой.
// Определение мастерской ещё не применено — обычное состояние проекта, а не сбой чтения: под шапкой строка состояния, без «Повторить».
import { bookGet, boardGet, CallError, goalUnit, HUMAN, panelGet, peopleList, pileOf, termMs, workshopGet, workshopPause, type WsPile, type BookConnection, type BookNumber, type OutputOf, type PanelRow, type Project, type WorkshopDef, type WsBoard, type WsOutcome, type WsRow } from "@sb/protocol";
import { Select, Switch, Text, Tooltip } from "@mantine/core";
import { Fragment, useEffect } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { act } from "../api.ts";
import { Failed, STATE_WORD, useCall, useShown } from "../common.tsx";
import { useLocal } from "../lib/local.ts";
import { ago, byDay, day, duration, hhmm, nDays } from "../lib/time.ts";
import { RoutePage } from "../shell/Page.tsx";

const TIP = { hover: true, focus: true, touch: true } as const;
type Tab = "" | "boards" | "panel" | "book" | "setup";
const TABS: Array<[Tab, string]> = [["", "Обзор"], ["boards", "Доски"], ["panel", "Панель"], ["book", "Книга"], ["setup", "Устройство"]];
const NO_DEF = "Определение мастерской ещё не применено";
const OUTCOME: Record<WsOutcome, string> = { done: "сделано", dropped: "снято", dup: "дубль", false: "ложная тревога" };
const OUTCOMES = Object.keys(OUTCOME) as WsOutcome[];
/** Отказ «определение не применено»: им отвечают доски, панель и определение такого проекта. */
const bare = (e: unknown) => (e instanceof CallError && e.word === "no_workshop" ? e : null);
const path = (project: string, tab: Tab = "") => `/workshop/${project}${tab ? `/${tab}` : ""}`;
const ticketPath = (project: string, id: string) => `/workshop/${project}/t/${id}`;
const callName = (call: string) => (call.includes("@") ? call.slice(0, call.indexOf("@")) : call);
/** Держатель: сессия — ссылкой на её разговор, человек — словом. */
const Holder = ({ who }: { who: string }) => (/^[^~@]+@/.test(who) ? <Link className="linkish mono" to={`/work/${who}`} data-holder>{callName(who)}</Link> : <span className="mono" data-holder>{who}</span>);

/** Стопка открытого тикета — одно правило доске и панели: есть открытое ожидание — «ждёт», взят он или нет; иначе взят — «в работе»;
 *  иначе — «можно брать»: правило — pileOf договора. Ожидания считают службы при чтении; своей картины ожиданий у страницы нет. */
type Pile = WsPile;
const PILES: Array<[Pile, string]> = [["ready", "можно брать"], ["work", "в работе"], ["wait", "ждёт"]];
/** Заголовки открытых тикетов: ожидание называется заголовком тикета, а не номером. */
type Titles = Map<string, string>;
const titlesOf = (boards: WsBoard[]): Titles => new Map(boards.flatMap((b) => b.tickets.map((t) => [t.id, t.title])));
const stood = (t: number) => { const h = Math.max(1, Math.floor((Date.now() - t) / 3_600_000)); return h < 48 ? `${h} ч` : nDays(Math.floor(h / 24)); };
const until = (t: number) => `${day(t)} ${hhmm(t)}`;
/** Чего ждёт тикет — словами: час, либо корень цепочки — тикет, на котором она кончается, либо первое ожидание и счёт остальных. */
const waitWord = (t: Pick<WsRow, "waits" | "till" | "root">, titles?: Titles) => {
  if (t.till && !t.waits?.length) return `ждёт до ${until(t.till)}`;
  const at = t.root ?? t.waits![0]!, more = t.root ? 0 : t.waits!.length - 1;
  return `ждёт: ${titles?.get(at) ?? at}${more ? ` и ещё ${more}` : ""}`;
};
/** Корень стоит дольше своего предела — сколько; сколько тикетов ждут его, прямо или по цепочке. */
const Stands = ({ t }: { t: WsRow }) => (
  <>
    {t.stands && <span className="chip bad" data-stands>стоит {stood(t.stands)}</span>}
    {t.behind ? <span className={`chip${t.stands ? " bad" : ""}`} data-behind>за ним {t.behind}</span> : null}
  </>
);

/** Плашка тикета на доске — ссылка на его страницу: «можно брать» — пунктиром, «в работе» — залитая, «ждёт» — с тем, чего ждёт,
 *  и сколько; держатель — у взятого, в какой бы стопке он ни лежал. */
function Tile({ t, project, human, titles }: { t: WsRow; project: string; human: boolean; titles?: Titles }) {
  const pile = pileOf(t);
  return (
    <Link className={`ftile ${human ? "human" : pile}`} to={ticketPath(project, t.id)} title={t.id} data-ticket={t.id} data-state={t.state} data-pile={pile}>
      <span className="ftile-h"><span className={`lamp ${pile === "ready" ? "stopped" : pile === "work" ? "busy" : "waiting"}`} role="img" aria-label={PILES.find(([p]) => p === pile)![1]} /><span className="clamp2">{t.title}</span></span>
      {t.holder && <span className="fnote mono" data-holder>{callName(t.holder)}</span>}
      {t.urgent && <span className="chip warn" data-urgent>срочно</span>}
      {t.count !== undefined && t.count > 1 && <span className="chip" data-count>×{t.count}</span>}
      <Stands t={t} />
      {human && t.till ? <span className="fnote wwait" data-or>идём так: {t.or} · до {until(t.till)}</span>
        : pile === "wait" ? <span className="fnote wwait" data-waits>{waitWord(t, titles)} · {ago(t.moved)}</span> : !t.stands && <span className="fwhen">{ago(t.moved)}</span>}
    </Link>
  );
}

function Board({ b, def, project, titles }: { b: WsBoard; def?: WorkshopDef; project: string; titles: Titles }) {
  // порядок внутри стопки отдают службы: срочные, потом старшие; у ждущих выше то, что ждёт дольше
  const piles = PILES.map(([pile, word]) => ({ pile, word, tickets: b.tickets.filter((t) => pileOf(t) === pile) }));
  piles[2].tickets.sort((x, y) => x.moved - y.moved);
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
      {piles.filter((p) => p.tickets.length).map((p) => (
        <div key={p.pile} className="wtiles" role="group" aria-label={p.word} data-pile={p.pile}>{p.tickets.map((t) => <Tile key={t.id} t={t} project={project} human={human} titles={titles} />)}</div>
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
                <Link className="chip mono" to={ticketPath(project, t.id)} title={t.title} data-ticket={t.id}>{t.id}</Link>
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

/** Чего ждёт тикет — словами человека: мера — её имя из определения и ответ, число — его название. */
const waitHuman = (w: string, def?: WorkshopDef) => {
  const check = /^check:(\S+)(?: — (.*))?$/.exec(w);
  if (check) return `меру «${def?.checks[check[1]]?.title ?? check[1]}»${check[2] ? ` — ${check[2]}` : ""}`;
  if (w.startsWith("number:")) return `число «${def?.numbers[w.slice(7)]?.title ?? w.slice(7)}»`;
  if (w.startsWith("wait:")) return `событие ${w.slice(5)}`;
  return w;
};
const waitKind = (w: string) => (w.startsWith("check:") ? "меру" : w.startsWith("number:") ? "число" : w.startsWith("wait:") ? "событие" : /#\d+$|^https?:/.test(w) ? "запрос" : "тикет");

/** «Обзор»: страница из трёх чтений — доски, панель работы, книга; своих данных у неё нет. Сверху — что ждёт человека, главное число
 *  проекта и стены: числа вне цели с их тикетами — в какой стопке, чего ждёт, кто ведёт и что он сейчас делает. Ниже — правки
 *  (сколько держат, сколько ждут меру), стопки по всем доскам ролей и чем кончились закрытые. */
function Overview({ boards, workers, numbers, now, def, project }: { boards: WsBoard[]; workers: PanelRow[]; numbers: BookNumber[]; now: number; def?: WorkshopDef; project: string }) {
  const mine = boards.filter((b) => b.owner === HUMAN).flatMap((b) => b.tickets), work = boards.filter((b) => b.owner !== HUMAN).flatMap((b) => b.tickets);
  const byId = new Map(work.map((t) => [t.id, t]));
  const saying = new Map(workers.filter((w) => w.callsign && w.now).map((w) => [w.callsign!, w.now!]));
  const main = numbers.find((n) => n.main), titles = titlesOf(boards);
  // стоит: корни цепочек, которые не двигаются дольше своего предела; выше тот, за кем ждут больше
  const stuck = work.filter((t) => t.stands).sort((a, b) => (b.behind ?? 0) - (a.behind ?? 0) || a.stands! - b.stands!);
  const walls = numbers.filter((n) => n.out && n.ticket && !late(n, now) && n !== main);
  const measured = (measure: string) => numbers.find((n) => def?.numbers[n.name]?.measure === measure && n.value !== undefined);
  const held = measured("fix-held"), kept = measured("fix-kept"), failed = measured("fix-failed");
  const asking = work.filter((t) => t.waits?.some((w) => w.startsWith("check:"))).length;
  const piles = PILES.map(([pile, word]) => ({ pile, word, n: work.filter((t) => pileOf(t) === pile).length }));
  const kinds = new Map<string, number>();
  for (const t of work) if (t.waits?.length) kinds.set(waitKind(t.waits[0]), (kinds.get(waitKind(t.waits[0])) ?? 0) + 1);
  const ended = OUTCOMES.map((o) => [o, boards.reduce((s, b) => s + (b.closed[o] ?? 0), 0)] as const).filter(([, n]) => n);
  const wall = (n: BookNumber, bare = false) => {
    const t = byId.get(n.ticket!), said = t?.holder ? saying.get(t.holder) : undefined, pile = t ? pileOf(t) : undefined;
    return (
      <Link key={n.name} className="wwall" to={ticketPath(project, n.ticket!)} data-wall={n.name}>
        {!bare && <span className="wwall-h"><b>{n.title}</b><span className="why">✕ {valueWord(n)}</span><span className="fnote">цель {n.goal}</span>{t?.round ? <span className="fnote" data-round>круг {t.round}</span> : null}</span>}
        {bare && t?.round ? <span className="fnote" data-round>круг {t.round}</span> : null}
        {t && <span className="fnote" data-pile={pile}>{pile === "wait" ? `ждёт ${waitHuman(t.waits![0], def)}${t.waits!.length > 1 ? ` и ещё ${t.waits!.length - 1}` : ""} · ${ago(t.moved)}` : pile === "work" ? `в работе · ${ago(t.moved)}` : `можно брать · никто не взял ${ago(t.moved)}`}</span>}
        {t?.holder && <span className="fnote" data-says><span className="mono">{callName(t.holder)}</span>{said ? `: ${said.text} · ${ago(said.at)}` : ""}</span>}
      </Link>
    );
  };
  return (
    <div className="wover">
      {mine.length > 0 && (
        <section className="wboard" aria-label="Ждёт вас" data-over="human">
          <header className="wboard-h"><h2>Ждёт вас</h2><span className="fnote">{mine.length} · старшему {ago(Math.min(...mine.map((t) => t.since)))}</span></header>
          <div className="wtiles">{mine.slice(0, 3).map((t) => <Tile key={t.id} t={t} project={project} human />)}</div>
        </section>
      )}
      {stuck.length > 0 && (
        <section className="wboard" aria-label="Стоит" data-over="stuck">
          <header className="wboard-h"><h2>Стоит</h2><span className="fnote">{stuck.length} · за ними ждут {stuck.reduce((n, t) => n + (t.behind ?? 0), 0)}</span></header>
          <div className="wtiles">{stuck.map((t) => <Tile key={t.id} t={t} project={project} human={false} titles={titles} />)}</div>
        </section>
      )}
      {main && (
        <section className="wboard" aria-label="Главное число" data-over="main">
          <header className="wboard-h"><h2>{main.title}</h2><span className="fnote">{def?.roles[main.owner]?.title ?? main.owner}</span><span className="grow" /><span className="fnote">{main.at !== undefined ? ago(main.at, now) : ""}</span></header>
          <div className="wbig"><b className={main.out ? "why" : "wok"} data-out={!!main.out}>{main.value !== undefined ? `${main.out ? "✕" : "✓"} ${valueWord(main)}` : "—"}</b><span className="fnote">цель {main.goal}</span></div>
          {main.out && main.ticket && wall(main, true)}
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
              {n.ticket && <Link className="chip mono" to={ticketPath(project, n.ticket)} data-ticket={n.ticket}>{n.ticket}</Link>}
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
      </section>
      <section aria-label="Роли">
        <h2>Роли</h2>
        {Object.entries(def.roles).map(([role, r]) => (
          <div key={role} className="wrow wrole" data-role={role}>
            <span className="wwho"><b>{r.title}{(r.size ?? 1) > 1 ? ` × ${r.size}` : ""}</b><span className="fnote">{r.duties}</span></span>
            <span className="wnow" data-wake>{r.wake ? wakeWords(def, r.wake) : ""}</span>
            <span className="wheld">
              {r.boards.map((b) => <span key={b} className="chip" data-board-of>{def.boards[b]?.title ?? b}</span>)}
              {r.tags?.map((t) => <span key={t} className="fnote" data-tag>#{t}</span>)}
              {r.memory && <span className="chip warn" data-memory>новая память</span>}
            </span>
            <span className="fwhen mono">{r.model}</span>
          </div>
        ))}
      </section>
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

/** Раздел «Мастерская»: проект — из адреса, без него — последний открытый, иначе первый. В выборе — проекты, у которых названа папка в
 *  git: определение мастерской лежит в ней, без неё его не применить. */
export function Workshop() {
  const { project, tab } = useParams();
  const go = useNavigate();
  const [last, setLast] = useLocal("workshop.project", "");
  const people = useCall(peopleList, {});
  const projects = (people.data?.projects ?? []).filter((p) => p.repo || p.id === project);
  const pick = project ?? (projects.find((p) => p.id === last) ?? projects[0])?.id;
  useEffect(() => {
    if (!project && pick) go(path(pick), { replace: true });
    if (project && project !== last) setLast(project);
  }, [project, pick]); // eslint-disable-line react-hooks/exhaustive-deps
  if (people.error) return <Failed error={people.error} retry={() => void people.refetch()} />;
  if (!project || !people.data) return <div className="hole">{people.data && !pick ? "Мастерских нет: ни у одного проекта не названа папка в git." : null}</div>;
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
  const defRead = useCall(workshopGet, { project });
  const got = tab === "" || tab === "boards" ? onBoards : tab === "panel" ? onPanel : tab === "book" ? onBook : defRead;
  const def = defRead.data?.def, name = projects.find((p) => p.id === project)?.name ?? project;
  const boards = onBoards.data?.boards, workers = onPanel.data?.workers;
  // определения ещё нет — тем же отказом отвечает каждое чтение экрана: причина стоит строкой, полоса её не повторяет
  const noDef = bare(got.error);
  useShown(bare(onBoards.error));
  useShown(bare(onPanel.error));
  useShown(bare(onBook.error));
  useShown(bare(defRead.error));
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
            ? <Select size="xs" w={172} aria-label="Проект" allowDeselect={false} data={projects.map((p) => ({ value: p.id, label: p.name }))} value={project} onChange={(v) => v && go(path(v))} />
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
          <Stands t={t} />
          {t.till && !t.or && <span className="fnote">ждёт до {until(t.till)}</span>}
          {t.count !== undefined && t.count > 1 && <span className="chip" data-count>×{t.count}</span>}
        </div>
        {t.or && <section><h3>Идём так</h3><p data-or>{t.or}{t.till ? ` · возразить до ${until(t.till)}` : ""}</p></section>}
        {t.pieces && <p className="wpieces" data-pieces>куски: {[...OUTCOMES.map((o) => [t.pieces![o], OUTCOME[o]] as const), ...PILES.map(([pile, word]) => [t.pieces![pile], word] as const)].filter(([n]) => n).map(([n, word]) => `${n} ${word}`).join(" · ")}{t.pieces.round?.length ? ` · на круге: ${t.pieces.round.join(", ")}` : ""}</p>}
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
