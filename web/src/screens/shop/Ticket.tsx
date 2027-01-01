// Страница тикета: одно дело целиком. Сверху — что с ним и последнее слово; рисунок цепочки — чего ждёт и кто ждёт за ним; у дела — его части.
// Ниже — суть, условие готовности, хронология. Внизу — одна полоса: слово к делу и действия с ним.
import { boardGet, HUMAN, forHuman, isHuman, linkOf, memoryBook, OUTCOME_WORD, peopleList, personOf, shopPath, sitesFresh, type WorkshopDef, type WsTicket } from "@sb/protocol";
import { IconArrowRight, IconClock, IconExternalLink, IconFileText, IconGitPullRequest, IconRuler2 } from "@tabler/icons-react";
import { Fragment, type ReactNode } from "react";
import { Link, Navigate, useParams } from "react-router";
import { Failed, useCall } from "../../common.tsx";
import { onYard } from "../../lib/boards.ts";
import { stIn } from "../../lib/state.tsx";
import { titlesOf, waitHuman, whyStands } from "../../lib/tickets.ts";
import { back, byDay, hhmm, lasts, resetWord } from "../../lib/time.ts";
import { docsPath, ticketPath } from "../../session/index.ts";
import { RoutePage } from "../../lib/Page.tsx";
import { useFleet } from "../../store/fleet.ts";
import { Act } from "./Act.tsx";
import { downWord, FATE_WORD, type Item, liveWord, type Shop } from "./model.ts";
import { Peek } from "./Peek.tsx";
import { TicketRow, Who } from "./Row.tsx";
import { Say } from "./Say.tsx";
import { useShop } from "./useShop.ts";
import { checkWord, nameOf } from "./words.ts";
import { URL_AT, Words } from "./Words.tsx";
import "./shop.css";

/** Что посмотреть: страницы, которые тикет назвал в части для машин, за ними адреса из его строк — поздние первыми, каждый раз один. */
const linksIn = (t: WsTicket) => [...new Set([...(t.refs ?? []).filter((r) => r.startsWith("https:")), ...[...t.lines].reverse().flatMap((l) => l.text.match(URL_AT) ?? []), ...(t.gist.match(URL_AT) ?? [])].map((u) => u.replace(/\/$/, "")))].slice(0, 6);
/** Имя страницы без её секрета: сайт флота зовут «имя-секрет-s». */
const hostOf = (u: string) => u.replace(/^https?:\/\//, "").replace(/^([\w-]+?)-[a-z0-9]{12,}-s\..*$/, "$1");

const Node = ({ x }: { x: Item }) => <Link to={`../${x.t.id}`} relative="path" className={`ch-node ${x.fate}`} data-ticket={x.t.id}><i className={`tmk ${x.fate}`} /><span className="clamp2">{x.t.title}</span></Link>;
/** Цепочка: чего ждёт — это дело — кто ждёт за ним. */
function Chain({ t, me, s, def, human }: { human: boolean; t: WsTicket; me: Item; s: Shop; def: WorkshopDef }) {
  const parts = new Set(t.pieces?.all ?? me.t.pieces?.all ?? []), after = s.open.filter((x) => x.t.waits?.includes(t.id)), all = Math.max(t.behind ?? 0, after.length), I = { check: IconRuler2, pr: IconGitPullRequest, number: IconRuler2, ticket: IconClock };
  const waits: ReactNode[] = t.term ? [<span key="term" className="ch-node hour"><IconClock size={16} stroke={1.8} /><span><b>{resetWord(t.term.at, s.now)}</b> {t.term.or}</span></span>] : [];
  for (const w of t.waits ?? []) {
    const { kind } = linkOf(w), x = s.items.get(w), Sign = I[kind];
    if (x) { if (!parts.has(w)) waits.push(<Node key={w} x={x} />); } else waits.push(<span key={w} className="ch-node hour"><Sign size={16} stroke={1.8} /><span>{waitHuman(w, def)}</span></span>);
  }
  if (!waits.length && !after.length) return null;
  return (
    <div className="ch" aria-label="Цепочка">
      {waits.length > 0 && <><div className="ch-col">{/* час вопроса — не ожидание: это то, что сделают, если человек промолчит */}<h3>{human && t.term && waits.length === 1 ? "без ответа" : "ждёт"}</h3>{waits}</div><IconArrowRight className="ch-arrow" size={20} stroke={1.6} /></>}
      <div className="ch-col"><h3>это дело</h3><span className={`ch-node self ${me.fate}`}><i className={`tmk ${me.fate}`} /><span className="clamp2">{t.title}</span></span></div>
      {after.length > 0 && <><IconArrowRight className="ch-arrow" size={20} stroke={1.6} /><div className="ch-col"><h3>за ним ждут {all}</h3>{after.slice(0, 5).map((x) => <Node key={x.t.id} x={x} />)}{all > 5 && <small>и ещё {all - Math.min(5, after.length)}</small>}</div></>}
    </div>
  );
}

/** Номер в тексте ведёт сюда, чей бы он ни был: проекта нет — это одно слово, а не отказ каждого чтения о нём. */
export function WorkshopTicket() {
  const { project = "", id = "" } = useParams(), all = useCall(peopleList, {}).data?.projects;
  return all && !all.some((p) => p.id === project) ? <RoutePage title={id}><div className="hole">Проекта {project} нет</div></RoutePage> : <Deed project={project} id={id} />;
}

function Deed({ project, id }: { project: string; id: string }) {
  const got = useCall(boardGet, { project, ticket: id, full: true }), { s, def, boards, refused, retry, home, name, root } = useShop(project), t = got.data?.ticket, broken = got.error ?? refused, holder = t?.holder ?? "", seat = useFleet((f) => { const r = f.sessions[holder]; return r && stIn(f, r); });
  // последнее слово о деле, у закрытого — сказанное вместе с закрытием: чем кончилось. Сказавшему и отвечают, а его уже нет — корневой
  const spoken = t?.lines.findLast((l) => !l.sys && !l.by.startsWith(".") && (t.state !== "closed" || l.at === t.moved)), hears = useFleet((f) => (f.sessions[spoken?.by ?? ""] ? spoken!.by : root));
  const docs = useCall(memoryBook, { project }, { quiet: true }).data?.docs, sites = useCall(sitesFresh, { project }, { quiet: true }).data?.sites;
  // проект переехал на Верфь: прежний тикет открывает она
  if (onYard(got.error)) return <Navigate to={`${shopPath(project, "goals")}?d=${id}`} replace />;
  if (broken) return <RoutePage title={t?.title ?? id} home={home}><Failed error={broken} retry={() => (void got.refetch(), retry())} /></RoutePage>;
  if (!t || !s || !def || !boards) return <RoutePage title={name ?? ""} home={home}>{null}</RoutePage>;
  const closed = t.state === "closed", me: Item = s.items.get(t.id) ?? { t, fate: closed ? (t.outcome === "done" ? "done" : "cut") : "wait" }, board = boards.find((b) => b.name === t.board), human = !closed && !!board && forHuman(board, t);
  const parts = (me.t.pieces?.all ?? []).flatMap((p) => s.items.get(p) ?? []), left = parts.filter((x) => x.t.state !== "closed"), crew = [...new Set(left.flatMap((x) => (x.t.holder && !x.t.holder.startsWith("~") ? [x.t.holder] : [])))], done = parts.filter((x) => x.fate === "done").reverse(), cut = parts.filter((x) => x.fate === "cut");
  // чего ждёт и из чего состоит, уже нарисовано выше: здесь — остальное, на что тикет ссылается
  const drawn = new Set([...parts.map((x) => x.t.id), ...(closed ? [] : t.waits ?? []).map((w) => w.split(" ")[0])]), links = linksIn(t), told = (t.refs ?? []).flatMap((r) => docs?.find((d) => !d.shared && r === `page/${d.id}`) ?? []).slice(0, 3), refs = t.links.filter((l) => !drawn.has(l)).map(linkOf), shown = [...t.lines].reverse(), asker = t.asker ?? me.t.asker, from = asker ?? t.by;
  const live = t.outcome === "done" && liveWord({ ...me, t }, s);
  /** почему не движется: держатель не продолжит сам, а стоит — чего ждёт и что с держателем */
  const because = closed || human ? "" : me.down ? (me.down.hold === "stopped" && t.holder ? s.why(me) : downWord(me.down)) : me.since !== undefined ? whyStands(t, titlesOf(boards), { def, seat }) : "";
  return (
    <RoutePage home={home} whole wide title={t.title}>
      <Peek s={s}>
        <div className="shop tp">
          <div className="tp-state">
            <span className={`tp-fate ${me.fate}`}><i className={`tmk ${me.fate}`} />{closed ? OUTCOME_WORD[t.outcome ?? "done"] : FATE_WORD[me.fate]}{closed ? ` ${back(t.moved, s.now)}` : human ? s.now - t.since > 60_000 && ` ${lasts(t.since, s.now)}` : me.since !== undefined ? ` ${lasts(me.since, s.now)}` : ""}{because && `: ${because}`}</span>
            {/* слитое доходит до рабочего флота только выкладкой; закрытому без кода прод ни к чему */}
            {live && <span>{live}</span>}
            {/* на вопрос ответить можно сразу: его час — что будет без ответа — стоит в цепочке */}
            {!closed && !human && me.at !== undefined && <span>{checkWord(me.at, s.now)}</span>}
            {(t.holder ? [t.holder] : crew.slice(0, 3)).map((c) => (isHuman(c) ? <span key={c}>{nameOf(c, s.me)}</span> : <Link key={c} to={`/work/${c}`}><Who holder={c} /></Link>))}
            {!!t.passes && t.passes > 2 && <span>передач {t.passes}</span>}
            {!closed && (human || !asker) && from && !from.startsWith(".") && t.by !== t.holder && <span>{human && asker ? "спрашивает" : "завела"} {isHuman(from) ? nameOf(from, s.me) : <Link to={`/work/${from}`} data-session={from}>{nameOf(from)}</Link>}</span>}
            {!human && t.asker && <span>{t.asker === t.holder ? "принимает" : "поручил"} {nameOf(t.asker, s.me)}</span>}
            {!!t.round && <span className="hot">круг {t.round}: правка не удержала число</span>}
            {board?.owner !== HUMAN && <Link to={`${home}/boards?b=${t.board}`}>{board?.title ?? t.board}</Link>}
            <span className="mono">{t.id.split("-").at(-1)}</span>
            {!!t.count && t.count > 1 && <span title="сколько раз пришло событие">×{t.count}</span>}
          </div>
          {(spoken || (closed && t.fact)) && <blockquote><Words text={spoken?.text ?? t.fact!} />{spoken && <cite>{nameOf(spoken.by, s.me)}, {lasts(spoken.at, s.now)}</cite>}</blockquote>}
          {links.length + told.length > 0 && <div className="tp-links">{told.map((d) => <Link key={d.id} to={docsPath(project, `page/${d.id}`)}><IconFileText size={15} stroke={1.8} />{d.title}</Link>)}{links.map((u) => <a key={u} href={u} target="_blank" rel="noreferrer"><IconExternalLink size={15} stroke={1.8} />{sites?.find((x) => x.url.startsWith(u))?.title ?? hostOf(u)}</a>)}</div>}
          {!closed && <Chain t={t} me={me} s={s} def={def} human={human} />}
          {parts.length > 0 && <section><h3>{left.length ? `${done.length} из ${done.length + left.length} частей сделано` : done.length ? "Все части сделаны" : "Части сняты"}</h3>{[...left, ...done, ...cut].map((x) => <TicketRow key={x.t.id} x={x} s={s} />)}</section>}
          {(t.gist || t.ready) && <div className="tp-what">{t.gist && <section><h3>Суть</h3><p><Words text={t.gist} /></p></section>}{t.ready && <section><h3>Готово, когда</h3><p><Words text={t.ready} /></p></section>}</div>}
          {shown.length > 0 && <section>
            <h3>Как шло</h3>
            <ol className="tp-lines">{byDay(shown, (l) => l.at).map(([d, lines]) => <Fragment key={d}><li className="day">{d}</li>{lines.map((l, i) => <li key={i} className={l.sys || l.by.startsWith(".") ? "sys" : personOf(l.by) === s.me ? "you" : undefined}><time>{hhmm(l.at)}</time><span>{!l.by.startsWith(".") && <b>{nameOf(l.by, s.me)}</b>} <Words text={l.text} /></span></li>)}</Fragment>)}</ol>
          </section>}
          {refs.length > 0 && <section><h3>Ссылки</h3><p className="tp-refs">{refs.map((l) => l.kind === "ticket" ? (/-w\d+$/.test(l.name) ? <Link key={l.name} to={ticketPath(l.name)} data-ticket={l.name}><i className={`tmk ${s.items.get(l.name)?.fate ?? "wait"}`} />{s.items.get(l.name)?.t.title ?? l.name.split("-").at(-1)}</Link> : <Link key={l.name} to={docsPath(project, l.name)}><IconFileText size={15} stroke={1.8} />{l.name.replace(/^page\//, "")}</Link>) : l.kind === "pr" ? <a key={l.name} href={`https://github.com/${l.name.replace("#", "/pull/")}`} target="_blank" rel="noreferrer"><IconGitPullRequest size={15} stroke={1.8} />{l.name.split("#")[1]}</a> : l.kind === "number" ? <Link key={l.name} to={`${home}/numbers?n=${l.name}`}><IconRuler2 size={15} stroke={1.8} />{def.numbers[l.name]?.title ?? l.name}</Link> : <span key={l.name}><IconRuler2 size={15} stroke={1.8} />{def.checks[l.name.split(" ")[0]]?.title ?? l.name}</span>)}</p></section>}
          {t.machine && <details className="tp-machine"><summary>Для машин</summary><pre>{t.machine}</pre></details>}
          {(!closed || hears) && <div className="tp-act">{closed ? <Say to={hears} at={t.id} ask={hears === root ? "Сказать об этом деле" : `Сказать ${nameOf(hears)}`} head={`${t.id} «${t.title}»`} /> : <Act t={{ ...t, asker }} human={human} who={nameOf(t.holder, s.me)} said={!!me.t.said} />}</div>}
        </div>
      </Peek>
    </RoutePage>
  );
}
