// Прежние «Обзор» и «Доски» мастерской: стоят внутри новой шапки (shop/Shop.tsx), пока роадмап и доски не нарисованы заново, и уйдут вместе с ними.
import { bookGet, boardGet, forHuman, goalUnit, HUMAN, linkOf, panelGet, pileOf, sessionName, termMs, type WsPile, type BookNumber, type PanelRow, type WorkshopDef, type WsBoard, type WsOutcome, type WsRow } from "@sb/protocol";
import { Tooltip } from "@mantine/core";
import { Link } from "react-router";
import { Failed, useCall } from "../common.tsx";
import { type Titles, titlesOf, waitHuman, waitWord } from "../lib/tickets.ts";
import { ago, resetWord } from "../lib/time.ts";
import { ticketPath } from "../session/index.ts";
import { Deeds } from "./WorkshopDeeds.tsx";
import { useFleet } from "../store/fleet.ts";
import { foremost, Marks, Round, standing, Stands } from "./WorkshopStands.tsx";

const TIP = { hover: true, focus: true, touch: true } as const;
const OUTCOME: Record<WsOutcome, string> = { done: "сделано", dropped: "снято", dup: "дубль", false: "ложная тревога" };
const OUTCOMES = Object.keys(OUTCOME) as WsOutcome[];
const callName = (call: string) => (call.includes("@") ? sessionName(call) : call);
/** В чьих руках тикет: у поручения — от кого к кому, на приёмке у поручившей — «принимает»; у обычного — держатель. */
const hands = (t: WsRow) => (!t.asker ? callName(t.holder!) : t.asker === t.holder ? `принимает ${callName(t.asker)}` : `${callName(t.asker)} → ${callName(t.holder!)}`);
/** Передач больше двух — видно, что дело ходит туда и обратно. */
const Passes = ({ t }: { t: WsRow }) => ((t.passes ?? 0) > 2 ? <span className="chip" data-passes>передач {t.passes}</span> : null);

/** Стопка открытого тикета — одно правило доске и панели: есть открытое ожидание — «ждёт», взят он или нет; иначе взят — «в работе»;
 *  иначе — «можно брать»: правило — pileOf договора. Ожидания считают службы при чтении; своей картины ожиданий у страницы нет. */
type Pile = WsPile;
const PILES: Array<[Pile, string]> = [["ready", "можно брать"], ["work", "в работе"], ["wait", "ждёт"]];

/** Плашка тикета на доске — ссылка на его страницу: «можно брать» — пунктиром, «в работе» — залитая, «ждёт» — с тем, чего ждёт,
 *  и сколько; держатель — у взятого, в какой бы стопке он ни лежал. */
function Tile({ t, human, titles }: { t: WsRow; human: boolean; titles: Titles }) {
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

function Board({ b, def, titles }: { b: WsBoard; def?: WorkshopDef; titles: Titles }) {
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
        <div key={`${p.you}${p.pile}`} className="wtiles" role="group" aria-label={p.word} data-pile={p.pile}>{p.tickets.map((t) => <Tile key={t.id} t={t} human={p.you} titles={titles} />)}</div>
      ))}
    </section>
  );
}

/** Чего ждёт тикет стопки «ждёт» — одним словом. */
const waitKind = (t: WsRow) => {
  const kind = t.waits?.length ? linkOf(t.waits[0]).kind : undefined;
  return !kind ? "срок" : kind === "check" ? "меру" : kind === "pr" ? "запрос" : "тикет";
};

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
  const waiting = (t: WsRow) => waitWord(t, titles, (w) => waitHuman(w, def?.checks));
  const says = (t: WsRow) => {
    const said = t.holder ? saying.get(t.holder) : undefined;
    return <span className="fnote" data-says>{t.holder ? <><span className="mono">{hands(t)}</span>{said ? `: ${said.text} · ${ago(said.at)}` : ""}</> : "никто не взял"}</span>;
  };
  const wall = (n: BookNumber, bare = false) => {
    const t = byId.get(n.ticket!), pile = t ? pileOf(t) : undefined;
    return (
      <Link key={n.name} className="wwall" to={ticketPath(n.ticket!)} data-wall={n.name}>
        {!bare && <span className="wwall-h"><b>{n.title}</b><span className="why">✕ {valueWord(n)}</span><span className="fnote">цель {n.goal}</span><Round t={t} /></span>}
        {bare && <Round t={t} />}
        {t && <span className="fnote" data-pile={pile}>{pile === "wait" ? `${waiting(t)} · ${ago(t.since)}` : pile === "work" ? `в работе · ${ago(t.since)}` : `можно брать · никто не взял ${ago(t.since)}`}</span>}
        {t?.holder && says(t)}
      </Link>
    );
  };
  return (
    <div className="wover">
      {mine.length > 0 && (
        <section className="wboard" aria-label="Ждёт вас" data-over="human">
          <header className="wboard-h"><h2>Ждёт вас</h2><span className="fnote">{mine.length} · старшему {ago(Math.min(...mine.map((t) => t.since)))}</span></header>
          <div className="wtiles">{mine.slice(0, 3).map((t) => <Tile key={t.id} t={t} human titles={titles} />)}</div>
          {mine.length > 3 && <Link className="linkish fnote" to={`/workshop/${project}/boards`} data-more>ещё {mine.length - 3}</Link>}
        </section>
      )}
      <Deeds byId={byId} waits={waiting} />
      <Stands rows={stands} says={(t) => <>{out(t)}{pileOf(t) === "wait" && <span className="fnote" data-waits>{waiting(t)}</span>}{says(t)}</>} />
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
          {piles.map((p) => <Link key={p.pile} className={`wpile ${p.pile}`} to={`/workshop/${project}/boards`} data-pile={p.pile}><b>{p.n}</b>{p.word}</Link>)}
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

/** Значение числа словами: с единицей его цели. */
const valueWord = (n: BookNumber) => [n.value!.toLocaleString("ru-RU", { maximumFractionDigits: 2 }), goalUnit(n.goal)].filter(Boolean).join(" ");
/** Снимок не свежий: мера после него не ответила либо пропущено больше такта расписания — такое значение показывается прошлым. */
const late = (n: BookNumber, now: number) => !!n.silent || (n.at !== undefined && now - n.at > 2 * termMs(n.every));

/** Прежние «Обзор» и «Доски» в новой шапке: до нового роадмапа и досок. */
export function Before({ project, tab, def }: { project: string; tab: string; def?: WorkshopDef }) {
  // фраза «сейчас» и состояние сессии меняются мимо записей мастерской: панель перечитывается, пока открыта
  const onBoards = useCall(boardGet, { project }), onPanel = useCall(panelGet, tab === "boards" ? null : { project }, { refetch: 15_000 }), onBook = useCall(bookGet, { project }), boards = onBoards.data?.boards;
  if (onBoards.error) return <Failed error={onBoards.error} retry={() => void onBoards.refetch()} />;
  if (!boards) return null;
  if (tab !== "boards") return onPanel.data && onBook.data && <div className="workshop"><Overview boards={boards} workers={onPanel.data.workers} numbers={onBook.data.numbers} now={onBook.data.now} def={def} project={project} /></div>;
  return <div className="workshop wboards">{[...boards.filter((b) => b.owner === HUMAN), ...boards.filter((b) => b.owner !== HUMAN)].map((b) => <Board key={b.name} b={b} def={def} titles={titlesOf(boards)} />)}</div>;
}
