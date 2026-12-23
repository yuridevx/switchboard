// Область проекта: куда она идёт, что в ней есть — картинками, — и что с ней делается. Фича ниже — та же страница на ступень глубже.
import { message } from "@sb/protocol";
import { IconAlertTriangle, IconArrowUp, IconChevronRight, IconDeviceMobile } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { count, lasts, plural } from "../../lib/time.ts";
import { act } from "../../api.ts";
import { ticketPath } from "../../session/index.ts";
import { useFleet } from "../../store/fleet.ts";
import type { Item, Shop } from "./model.ts";
import { type Feat, inPlace, levelOf, onFeat, type Place as At, uses, type Whole } from "./whole.ts";
import { useNear } from "./Road.tsx";
import { dueWord, nameOf, WIDE } from "./words.ts";

/** Тикет в узкой колонке: имя в две строки, под ним — кто и когда. */
const Mini = ({ x, s }: { x: Item; s: Shop }) => <Link to={ticketPath(x.t.id)} className="mini" data-ticket={x.t.id}><i className={`tmk ${x.fate}`} /><span><b className="clamp2">{x.t.title}</b><small>{x.fate === "done" ? [nameOf(x.t.holder), `${lasts(x.at!, s.now)} назад`].filter(Boolean).join(" · ") : x.fate === "work" ? `${nameOf(x.t.holder)} · ${lasts(x.t.moved, s.now)}` : x.at !== undefined ? `не раньше ${dueWord(x.at, s.now)}` : s.why(x)}</small></span></Link>;
const live = (l: Item[]) => l.filter((x) => x.fate === "work");
/** Чем пользуются — словами: сколько раз, во сколько дней, с телефона ли. */
export function UseLine({ f }: { f: Feat }) {
  const p = f.use?.people ?? [], n = uses(f), days = Math.max(0, ...p.map((x) => x.days)), phone = p.some((x) => x.phone > 0);
  if (!f.use) return null;
  if (!n) return <span className="ul none">никто не пользуется</span>;
  return <span className="ul"><i className={`ft l${levelOf(f)}`} />{days > 24 ? "каждый день" : count(days, "день", "дня", "дней") + " из 30"}{p.filter((x) => x.n).length > 1 && ` · ${count(p.filter((x) => x.n).length, "человек", "человека", "человек")}`}{phone && <IconDeviceMobile size={14} stroke={1.7} aria-label="и с телефона" />}{f.use.refused > 1 && <em><IconAlertTriangle size={13} stroke={1.9} />{count(f.use.refused, "отказ", "отказа", "отказов")}</em>}</span>;
}
/** Слово о том, что открыто: уходит корневой сессии проекта вместе с адресом места — выбирать, кому писать, не нужно. */
export function Say({ project, about, addr }: { project: string; about: string; addr: string }) {
  const [text, set] = useState(""), root = useFleet((f) => Object.values(f.sessions).find((x) => x.spec.project === project && /ведущ|lead/i.test(`${x.title} ${x.callsign}`))?.callsign);
  if (!root) return null;
  const send = async () => { if (await act(message, { to: root, text: `[${about} · ${addr}]\n${text.trim()}` }, `Ушло: ${nameOf(root)}`)) set(""); };
  return (
    <form className="act pl-say" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void send(); }}>
      <span className="say"><input value={text} onChange={(e) => set(e.currentTarget.value)} placeholder={addr.startsWith("project/") ? "Сказать проекту" : `Сказать о «${about}»`} aria-label={`Сказать: ${about}`} enterKeyHint="send" /><button type="submit" aria-label="Отправить" disabled={!text.trim()}><IconArrowUp size={16} stroke={2.2} /></button></span>
    </form>
  );
}
/** Уменьшенная страница: первый рисунок фичи узнают глазами. */
const Thumb = ({ f }: { f: Feat }) => <span className="fc-pic">{f.drawn ? <iframe src={`/whole/${f.id}.html?thumb`} title="" tabIndex={-1} loading="lazy" onLoad={(e) => { const d = e.currentTarget.contentDocument; d?.documentElement.classList.add("thumb"); }} /> : <span className="fc-none">{f.about}</span>}</span>;

function Card({ f, s, w, home }: { f: Feat; s: Shop; w: Whole; home: string }) {
  const on = live(onFeat(s, w, f.id));
  return (
    <Link to={`${home}/page/${f.id}`} className={`fc${f.drawn ? "" : " bare"}`}>
      <Thumb f={f} />
      <b>{f.title}</b>
      {on.length > 0 ? <span className="fc-now"><i className="tmk work" />{on[0].t.title}</span> : f.news ? <span className="fc-new"><i className="tmk done" />{f.news}</span> : f.drawn && <span className="fc-about">{f.about}</span>}
      <UseLine f={f} />
    </Link>
  );
}

/** Что стало иначе за неделю: сперва то, чем пользуются чаще; нарисованное узнают глазами. */
export function News({ w, home }: { w: Whole; home: string }) {
  const l = w.feats.filter((f) => f.news).sort((a, b) => Number(b.drawn) - Number(a.drawn) || uses(b) - uses(a)), [all, setAll] = useState(false);
  if (!l.length) return null;
  return (
    <section className="nw" aria-label="Новое за неделю">
      <h2><b>{l.length}</b> {plural(l.length, "фича стала", "фичи стали", "фич стали")} иначе за неделю</h2>
      <div className="fcs">{l.slice(0, all ? undefined : 5).map((f) => <Link key={f.id} to={`${home}/page/${f.id}`} className="fc"><Thumb f={f} /><b>{f.title}</b><span className="fc-new">{f.news}</span></Link>)}</div>
      {l.length > 5 && !all && <button type="button" className="nw-more" onClick={() => setAll(true)}>ещё {l.length - 5}</button>}
    </section>
  );
}

export function PlacePage({ at, s, w, home, title, project }: { at: At; s: Shop; w: Whole; home: string; title: string; project: string }) {
  const more = useNear() < WIDE ? 3 : 8;
  const { open, done } = inPlace(s, w, at.path), busy = new Set(live(open).flatMap((x) => w.at[x.t.id]?.f ?? [])), rank = (f: Feat) => (busy.has(f.id) ? 0 : f.drawn ? 1 : 2);
  const feats = w.feats.filter((f) => f.place === at.path || f.place.startsWith(`${at.path}/`)).sort((a, b) => rank(a) - rank(b) || uses(b) - uses(a)), now = live(open), hot = open.filter((x) => x.fate === "stuck"), next = open.filter((x) => x.fate !== "work" && x.fate !== "stuck").sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
  return (
    <div className="pl">
      <nav className="rec-up"><Link to={home}>{title}</Link></nav>
      <header className="pl-head"><h1>{at.title}</h1><p>{at.about}</p>{at.to && <p className="pl-to"><small>направление</small>{at.to}</p>}</header>
      <div className="pl-two">
        <section aria-label="Что есть"><h2><b>{feats.length}</b> {count(feats.length, ...w.unit).replace(/^\d+ /, "")}</h2><div className="fcs">{feats.map((f) => <Card key={f.id} f={f} s={s} w={w} home={home} />)}</div></section>
        <aside aria-label="Что делается">
          <Say project={project} about={at.title} addr={`at/${at.path}`} />
          <h2><b>{open.length}</b> {count(open.length, "тикет открыт", "тикета открыто", "тикетов открыто").replace(/^\d+ /, "")}</h2>
          {([["В руках", now], ["Стоит", hot], ["Дальше", next], ["Сделано за сутки", done.filter((x) => x.at! > s.now - 86_400_000).sort((a, b) => b.at! - a.at!)]] as const).map(([word, l]) => l.length > 0 && <div key={word} className="pl-g"><h3>{word}{l.length > more && ` · ${l.length}`}</h3>{l.slice(0, more).map((x) => <Mini key={x.t.id} x={x} s={s} />)}</div>)}
        </aside>
      </div>
    </div>
  );
}

/** Страница записи: рисунок для человека или текст, который читает сессия; рядом — кто пользуется, что с ней делается и на чём решено. */
export function RecordPage({ f, page, at, s, w, home, title, project }: { project: string; f?: Feat; /** запись не о фиче: «Направление», «Система» */ page: string; at?: At; s: Shop; w: Whole; home: string; title: string }) {
  const id = f?.id ?? page, ref = useRef<HTMLIFrameElement>(null), [h, setH] = useState(900), l = f ? onFeat(s, w, f.id) : [], open = l.filter((x) => x.t.state !== "closed"), done = l.filter((x) => x.fate === "done").sort((a, b) => b.at! - a.at!);
  useEffect(() => { const t = setInterval(() => { const d = ref.current?.contentDocument?.body; if (d) setH(d.scrollHeight + 4); }, 400); return () => clearInterval(t); }, [id]);
  return (
    <div className="rec">
      <nav className="rec-up"><Link to={home}>{title}</Link>{at && <><IconChevronRight size={14} /><Link to={`${home}/at/${at.path}`}>{at.title}</Link></>}</nav>
      <div className="rec-two">
        {!f || f.drawn ? <iframe ref={ref} className="rec-page" src={`/whole/${id}.html`} title={f?.title ?? "Направление"} style={{ height: h }} onLoad={(e) => e.currentTarget.contentDocument?.documentElement.classList.add("framed")} /> : <div className="rec-bare"><h1>{f.title}</h1><p>{f.about}</p></div>}
        <aside>
          <Say project={project} about={f?.title ?? (page === "direction" ? "Направление" : "Как устроено")} addr={`page/${id}`} />
          {f && <>
          {f.use && <section><h3>Кто пользуется</h3><ul className="rec-use">{f.use.people.map((p) => <li key={p.who}><b>{p.who}</b><span>{p.n.toLocaleString("ru")} · {count(p.days, "день", "дня", "дней")} из 30{p.phone > 0 && " · и с телефона"}</span></li>)}{!uses(f) && <li>никто за 30 дней</li>}{f.use.refused > 0 && <li className="bad">{count(f.use.refused, "отказ", "отказа", "отказов")}</li>}{f.use.again > 0 && <li className="bad">{count(f.use.again, "раз", "раза", "раз")} нажали снова</li>}{f.use.slow > 0 && <li className="bad">{count(f.use.slow, "раз", "раза", "раз")} ждали дольше 3 секунд</li>}</ul></section>}
          {open.length > 0 && <section><h3>Что делается</h3>{open.slice(0, 6).map((x) => <Mini key={x.t.id} x={x} s={s} />)}</section>}
          {f.news && <section><h3>Новое за неделю</h3><p>{f.news}</p></section>}
          {done.length > 0 && <section><h3>Сделано</h3>{done.slice(0, 5).map((x) => <Mini key={x.t.id} x={x} s={s} />)}</section>}
          {f.designs.length > 0 && <section><h3>Как решали</h3>{f.designs.map((d) => <a key={d.id} href="#/docs">{d.title}</a>)}</section>}
          </>}
        </aside>
      </div>
    </div>
  );
}
