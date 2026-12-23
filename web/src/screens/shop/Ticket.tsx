// Страница тикета: одно дело целиком. Сверху — что с ним и последнее слово; рисунок цепочки — чего ждёт и кто ждёт за ним; у дела — его части.
// Ниже — суть, условие готовности, хронология. Внизу — одно поле: слово человека к делу.
import { actingDef, boardGet, CallError, forHuman, linkOf, peopleList, workshopGet, type WsTicket } from "@sb/protocol";
import { IconArrowRight, IconClock, IconExternalLink, IconGitPullRequest, IconRuler2 } from "@tabler/icons-react";
import { Fragment, type ReactNode, useMemo } from "react";
import { Link, useParams } from "react-router";
import { Failed, useCall } from "../../common.tsx";
import { byDay, count, hhmm } from "../../lib/time.ts";
import { RoutePage } from "../../shell/Page.tsx";
import { useFleet } from "../../store/fleet.ts";
import { TicketRow, Who } from "./Boards.tsx";
import { FATE_WORD, type Item, type Shop, shopOf } from "./model.ts";
import { Peek } from "./Peek.tsx";
import { Acts, Quick, Say } from "./Act.tsx";
import { Words } from "./Words.tsx";
import { checkWord, dueWord, long, nameOf, shopPath } from "./words.ts";
import "./shop.css";

const OUTCOME = { done: "сделано", dropped: "снято", dup: "дубль", false: "ложная тревога" } as const;
const URL_AT = /https?:\/\/[^\s)»"',]+/g;
/** Ссылки, которые сессии назвали в тикете: посмотреть сделанное. Поздние — первыми, каждая один раз. */
const linksIn = (t: WsTicket) => [...new Set([...t.lines].reverse().flatMap((l) => l.text.match(URL_AT) ?? []).concat(t.gist.match(URL_AT) ?? []))].slice(0, 6);

const Node = ({ x }: { x: Item }) => <Link to={`../${x.t.id}`} relative="path" className={`ch-node ${x.fate}`} data-ticket={x.t.id}><i className={`tmk ${x.fate}`} /><span className="clamp2">{x.t.title}</span></Link>;
/** Цепочка: чего ждёт — это дело — кто ждёт за ним. */
function Chain({ t, me, s, checks }: { t: WsTicket; me: Item; s: Shop; checks: Record<string, { title: string }> }) {
  const parts = new Set(t.parts ?? []), after = s.open.filter((x) => x.t.waits?.includes(t.id)), all = s.open.filter((x) => x.t.root === t.id).length || after.length;
  const waits: ReactNode[] = [];
  if (t.term) waits.push(<span key="term" className="ch-node hour"><IconClock size={16} stroke={1.8} /><span><b>{dueWord(t.term.at, s.now)}</b> {t.term.or}</span></span>);
  for (const w of t.waits ?? []) {
    const l = linkOf(w), x = s.items.get(w);
    if (x && !parts.has(w)) waits.push(<Node key={w} x={x} />);
    else if (l.kind === "check") { const [, name = "", said] = /^(\S+)(?: — (.*))?$/s.exec(l.name) ?? []; waits.push(<span key={w} className="ch-node hour"><IconRuler2 size={16} stroke={1.8} /><span><b>{checks[name]?.title ?? "мера"}</b> {checkWord(said)}</span></span>); }
    else if (l.kind === "pr") waits.push(<span key={w} className="ch-node hour"><IconGitPullRequest size={16} stroke={1.8} /><span><b>запрос {l.name.split("#")[1]}</b> ещё не слит</span></span>);
  }
  if (!waits.length && !after.length) return null;
  return (
    <div className="ch" aria-label="Цепочка">
      {waits.length > 0 && <><div className="ch-col"><h3>ждёт</h3>{waits}</div><IconArrowRight className="ch-arrow" size={20} stroke={1.6} /></>}
      <div className="ch-col mid"><h3>это дело</h3><span className={`ch-node self ${me.fate}`}><i className={`tmk ${me.fate}`} /><span className="clamp2">{t.title}</span></span></div>
      {after.length > 0 && <><IconArrowRight className="ch-arrow" size={20} stroke={1.6} /><div className="ch-col"><h3>за ним ждут {all}</h3>{after.slice(0, 5).map((x) => <Node key={x.t.id} x={x} />)}{all > 5 && <small>и ещё {all - Math.min(5, after.length)}</small>}</div></>}
    </div>
  );
}

export function WorkshopTicket() {
  const { project = "", id = "" } = useParams(), got = useCall(boardGet, { project, ticket: id }), onBoards = useCall(boardGet, { project }), onDef = useCall(workshopGet, { project }), people = useCall(peopleList, {}), sessions = useFleet((f) => f.sessions);
  const home = shopPath(project), t = got.data?.ticket, boards = onBoards.data?.boards, s = useMemo(() => boards && shopOf(boards, sessions, Date.now()), [boards, sessions]);
  const none = onDef.error instanceof CallError && onDef.error.word === "no_workshop", def = onDef.data || none ? actingDef(project, onDef.data?.def) : undefined;
  if (got.error) return <RoutePage title={id} home={home}><Failed error={got.error} retry={() => void got.refetch()} /></RoutePage>;
  if (!t || !s || !def) return <RoutePage title={people.data?.projects.find((p) => p.id === project)?.name ?? ""} home={home}>{null}</RoutePage>;
  const me: Item = s.items.get(t.id) ?? { t, fate: t.state === "closed" ? (t.outcome === "done" ? "done" : "cut") : "wait" }, board = def.boards[t.board], human = t.state !== "closed" && !!board && forHuman(board, t);
  const parts = (t.parts ?? []).flatMap((p) => s.items.get(p) ?? []), left = parts.filter((x) => x.t.state !== "closed"), done = parts.filter((x) => x.fate === "done"), links = linksIn(t), refs = t.links.map(linkOf).filter((l) => l.kind !== "ticket");
  const spoken = [...t.lines].reverse().find((l) => !l.sys && !l.by.startsWith(".")), shown = [...t.lines].reverse();
  return (
    <RoutePage home={home} whole wide title={t.title}>
      <Peek s={s}>
        <div className="shop tk">
          <div className="tk-state">
            <span className={`tk-fate ${me.fate}`}><i className={`tmk ${me.fate}`} />{t.state === "closed" ? OUTCOME[t.outcome ?? "done"] : FATE_WORD[me.fate]}{me.since !== undefined ? ` ${long(me.since, s.now)}` : t.state === "closed" ? ` ${long(t.moved, s.now)} назад` : ""}</span>
            {t.state !== "closed" && me.at !== undefined && <span>до {dueWord(me.at, s.now)}</span>}
            {t.holder && (t.holder.startsWith("~") ? <span>вы</span> : <Link to={`/work/${t.holder}`}><Who holder={t.holder} /></Link>)}
            {!!t.passes && t.passes > 2 && <span>передач {t.passes}</span>}
            {t.state !== "closed" && !t.asker && t.by && !t.by.startsWith(".") && t.by !== t.holder && <span>{human ? "спрашивает" : "завела"} {nameOf(t.by)}</span>}
            {t.asker && <span>{t.asker === t.holder ? "принимает" : "поручил"} {nameOf(t.asker)}</span>}
            {t.urgent && <span className="hot">срочно</span>}
            {!!t.round && <span className="hot">круг {t.round}: правка не удержала число</span>}
            <Link to={`${home}/boards?b=${t.board}`}>{board?.title ?? t.board}</Link>
            <span className="mono">{t.id.split("-").at(-1)}</span>
            {!!t.count && t.count > 1 && <span title="сколько раз пришло событие">×{t.count}</span>}
            {t.state !== "closed" && <Acts t={t} human={human} />}
          </div>
          {spoken && t.state !== "closed" && <blockquote><Words text={spoken.text} /><cite>{nameOf(spoken.by)}, {long(spoken.at, s.now)}</cite></blockquote>}
          {t.state === "closed" && t.fact && <blockquote>{t.fact}</blockquote>}
          {links.length > 0 && <div className="tk-links">{links.map((u) => <a key={u} href={u} target="_blank" rel="noreferrer"><IconExternalLink size={15} stroke={1.8} />{u.replace(/^https?:\/\//, "").replace(/\/$/, "")}</a>)}</div>}
          {t.state !== "closed" && <Chain t={t} me={me} s={s} checks={def.checks} />}
          {parts.length > 0 && (
            <section>
              <h3>{left.length ? <><b>{done.length}</b> из {done.length + left.length} частей сделано</> : !done.length ? "Части сняты" : done.length === 1 ? "Часть сделана" : <>Все <b>{done.length}</b> {count(done.length, "часть", "части", "частей").split(" ")[1]} сделаны</>}</h3>
              {[...left, ...done.reverse(), ...parts.filter((x) => x.fate === "cut")].map((x) => <TicketRow key={x.t.id} x={x} now={s.now} />)}
            </section>
          )}
          {(t.gist || t.ready) && <div className="tk-what">{t.gist && <section><h3>Суть</h3><p><Words text={t.gist} /></p></section>}{t.ready && <section><h3>Готово, когда</h3><p><Words text={t.ready} /></p></section>}</div>}
          {human && <div className="tk-say"><Quick t={t} /><Say id={t.id} hint={t.term ? `Возразить — иначе ${dueWord(t.term.at, s.now)}: ${t.term.or}` : "Ответить"} /></div>}
          {shown.length > 0 && <section>
            <h3>Как шло</h3>
            <ol className="tk-lines">{byDay(shown, (l) => l.at).map(([d, lines]) => <Fragment key={d}><li className="day">{d}</li>{lines.map((l, i) => <li key={i} className={l.sys || l.by.startsWith(".") ? "sys" : l.by.startsWith("~") ? "you" : undefined}><time>{hhmm(l.at)}</time><span>{!l.by.startsWith(".") && <b>{nameOf(l.by)}</b>} <Words text={l.text} /></span></li>)}</Fragment>)}</ol>
          </section>}
          {refs.length > 0 && <section><h3>Ссылки</h3><p className="tk-refs">{refs.map((l) => l.kind === "pr" ? <a key={l.name} href={`https://github.com/${l.name.replace("#", "/pull/")}`} target="_blank" rel="noreferrer"><IconGitPullRequest size={15} stroke={1.8} />{l.name.split("#")[1]}</a> : l.kind === "number" ? <Link key={l.name} to={`${home}/numbers?n=${l.name}`}><IconRuler2 size={15} stroke={1.8} />{def.numbers[l.name]?.title ?? l.name}</Link> : <span key={l.name}><IconRuler2 size={15} stroke={1.8} />{def.checks[l.name.split(" ")[0]!]?.title ?? l.name}</span>)}</p></section>}
          {t.machine && <details className="tk-machine"><summary>Для машин</summary><pre>{t.machine}</pre></details>}
          {!human && t.state !== "closed" && <div className="tk-say foot"><Say id={t.id} hint={t.holder ? `Сказать ${nameOf(t.holder)} об этом деле` : "Сказать об этом деле"} /></div>}
        </div>
      </Peek>
    </RoutePage>
  );
}
