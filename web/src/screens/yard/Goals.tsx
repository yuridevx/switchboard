// Цели проекта: где мы, что чинят, что ждёт человека. Экран один на любую глубину — цель и те, что прямо под ней: сколько бы их ни было, на виду те, которыми заняты, и пять
// следующих по очереди; остальные ждущие и взятые — счётом. Нажал на цель — такой же экран о ней и её дела; на дело — по чему его примут и кто что сделал.
import { caseOf, HUMAN, Refusal, type YardAsk, type YardCase, type YardCell, yardDo, yardGet, type YardRow, type YardWord } from "@sb/protocol";
import { IconArrowUp, IconCheck, IconChevronLeft, IconMap2, IconMessage, IconX } from "@tabler/icons-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { act } from "../../api.ts";
import { Failed, useCall } from "../../common.tsx";
import { mapPath } from "../../lib/map.ts";
import { confirmDanger } from "../../lib/Page.tsx";
import { ago, back } from "../../lib/time.ts";
import { Say } from "../shop/Say.tsx";
import { Spark, valueWord } from "../shop/Spark.tsx";
import { dueWord, nameOf } from "../shop/words.ts";
import { Words } from "../shop/Words.tsx";
import { onMap, seatOf } from "./marks.ts";
import { type Goal, goalWord, HANDS, handsIn, heldWord, holding, leadOf, nearWord, nthOf, numberWord, pathOf, RANK, share, type Yard } from "./model.ts";
import { askKey, goalPath, hearsOf, typed, useWords, type YardOn } from "./useYard.ts";

const DAY = 86_400_000;
export const STAGES = [["plan", "замысел"], ["work", "работа"], ["judge", "приёмка"], ["watch", "присмотр"]] as const;

/** Число цели и куда оно идёт; у места, которым пользуются все, — скольких оно держит. */
export function Num({ g }: { g: Goal }) {
  const n = numberWord(g), held = holding(g);
  return n ? <span className="gl-num"><b>{n.now}</b><span>{n.to}</span></span> : held ? <span className="gl-num"><b>{heldWord(held)}</b></span> : null;
}
const partState = (p: NonNullable<Goal["parts"]>[number]) => (!p.out ? "won" : p.case ? "go" : "waits");
/** Какая часть дороги до цели пройдена и где были сутки назад; у одинаковых — по клетке на предмет. Концы у всех целей одни, поэтому строки сравнимы. */
function Way({ g, on }: { g: Goal; on: YardOn }) {
  if (g.parts) return <span className="gl-ticks" role="img" aria-label={`${g.value} из ${g.parts.length}`}>{g.parts.map((p) => <i key={p.key} className={partState(p)} />)}</span>;
  if (g.value === undefined || !g.goal) return null;
  const at = share(g.value, g.goal), day = on.points[g.number!]?.findLast(([t]) => t <= on.now - DAY)?.[1], was = day === undefined ? undefined : share(day, g.goal);
  return at === undefined ? null : <span className={`gl-way ${g.state}`} role="img" aria-label={`пройдено ${Math.round(at * 100)} % дороги`}><i style={{ width: `${at * 100}%` }} />{was !== undefined && Math.abs(was - at) > 0.015 && <b style={{ left: `${was * 100}%` }} title="сутки назад" />}</span>;
}
/** Руки, которые сейчас чинят цель и всё под ней, — тем же знаком, что работа во всём продукте. */
export const Hands = ({ of }: { of: YardRow[] }) => <span className="gl-marks">{of.length > HANDS ? <><i className="tmk work" />{of.length}</> : of.map((d) => <i key={d.id} className="tmk work" title={d.title} />)}</span>;
const Talk = ({ on, g }: { on: YardOn; g: Goal }) => <>{useWords(on, g)}</>;

/** Вопрос человеку: что нужно, варианты и что будет без ответа. Ответ уходит спросившей; приёмка — «да» или «нет» со словами, что исправить. */
export function Asked({ on, a, more, here }: { on: YardOn; a: YardAsk; /** сколько вопросов стоит за этим */ more?: number; /** на странице самой цели её имя лишнее */ here?: boolean }) {
  const key = askKey(on.project, a), [text, set] = useState(() => typed.get(key)?.text ?? ""), [busy, wait] = useState(false), goal = a.tag && !here ? on.y.of.get(a.tag)?.title : undefined, words = text.trim();
  // принимают сделанное или замысел: что сказала сдавшая — рядом с вопросом, иначе после «нет» карточка та же, что была
  const made = useCall(yardGet, a.accept ? { project: on.project, ticket: a.id } : null).data?.case?.tasks.findLast((t) => (t.kind === "do" || t.kind === "plan") && t.end === "done")?.line;
  // ответ — на тот вопрос, что на экране: его тем временем решили или сменили (changed), само дело кончили (closed) — он не уходит, и слова человека целы в отказе
  const late = (e: unknown, line: string) => (e instanceof Refusal && ["changed", "closed"].includes(e.word) ? `Ответ «${line}» не ушёл: ${e.why}` : undefined);
  const write = (v: string) => { set(v); if (v.trim()) typed.set(key, { text: v, about: a.text, id: a.id }); else typed.delete(key); };
  // «Принять» — ответ без слов: название кнопки ушло бы ведущей как его слова
  const send = async (line: string, no?: true) => { wait(true); typed.delete(key); if (!(await act(yardDo, { do: "done", project: on.project, ticket: a.id, question: a.question, ...(no ? { line, no } : a.accept ? {} : { line }) }, (e) => late(e, line) ?? void write(text)))) wait(false); };
  return (
    <section className={here || a.accept ? "gl-ask gl-full" : "gl-ask"} aria-label="Вопрос вам">
      <p><Words text={a.accept ? `Принять: ${a.text}` : a.text} />{made && <span className="gl-made"><Words text={made} /></span>}{a.said && <span className="gl-said">Вы сказали: <Words text={a.said} /></span>}<small>{goal && <b>{goal}</b>}{a.title !== a.text && <Link to={`${on.home}?d=${a.id}`}>{a.title}</Link>}{a.till && <span>{dueWord(a.till, on.now)} — {a.or}</span>}</small></p>
      <div>
        {(a.accept ? ["Принять"] : a.options ?? []).map((o) => <button type="button" key={o} disabled={busy} onClick={() => void send(o)}>{o}</button>)}
        <form onSubmit={(e) => { e.preventDefault(); if (words && !busy) void send(words, a.accept); }}><input value={text} onChange={(e) => write(e.currentTarget.value)} placeholder={a.accept ? "Нет: что исправить" : "Ответить словами"} aria-label={a.accept ? "Нет: что исправить" : "Ответить словами"} enterKeyHint="send" /><button type="submit" aria-label="Отправить" disabled={!words || busy}><IconArrowUp size={17} stroke={2.2} /></button></form>
        {!!more && <Link to={on.home} className="gl-rest">ещё {more}</Link>}
      </div>
    </section>
  );
}

const ICON: Record<YardWord, ReactNode> = { yes: <IconCheck size={14} stroke={2.6} />, no: <IconX size={14} stroke={2.6} />, early: null };
const Bullet = ({ word }: { word: YardWord | "go" | "next" }) => <i className={`gl-dot ${word}`}>{word === "yes" || word === "no" ? ICON[word] : null}</i>;
/** Ступени дела: пройденные залиты, нынешняя — в его цвете, дальше пусто; замысла нет — места под него не видно. Ждёт часа или другого дела — его не делают; сняли — ничего не пройдено. */
function Steps({ d }: { d: YardRow }) {
  const at = d.end ? (d.end === "done" ? STAGES.length : -1) : STAGES.findIndex(([s]) => s === d.stage), tone = d.state === "you" || d.state === "stuck" ? "ask" : d.state === "next" || (d.state === "wait" && d.stage !== "judge") ? undefined : d.state === "watch" ? "past watch" : "go";
  return <span className="gl-steps" role="img" aria-label={`ступень: ${STAGES[at]?.[1] ?? d.step}`}>{STAGES.map(([s], i) => <i key={s} className={!i && !d.plan ? "none" : i < at ? "past" : i === at ? tone : undefined} />)}</span>;
}
const TASK = { plan: "замысел", do: "работа", judge: "приёмка", ask: "вопрос вам" };
/** Дело целиком: по чему его примут, кто что сделал и что о нём сказали. */
function More({ on, c, me }: { on: YardOn; c: YardCase; me: YardRow }) {
  const doer = me.who && me.who !== HUMAN ? me.who : c.tasks.findLast((t) => t.who && t.who !== HUMAN)?.who, said = c.lines.filter((l) => !l.sys).slice(-6);
  const take = () => confirmDanger({ title: `Принять «${c.title}»?`, confirm: "Принять", body: "Дело станет сделанным как есть: проверять его больше не будут, а кто делает — остановится.", onConfirm: () => act(yardDo, { do: "done", project: on.project, ticket: c.id, all: true, line: "принято" }) }), drop = () => confirmDanger({ title: `Снять «${c.title}»?`, confirm: "Снять", body: "Делать его больше не будут; кто делает — остановится. Вернуть дело нельзя — только завести новое.", onConfirm: () => act(yardDo, { do: "drop", project: on.project, ticket: c.id, line: "не нужно" }) });
  return (
    <div className="gl-more">
      {c.gist && <p className="gl-gist"><Words text={c.gist} /></p>}
      {c.ready.length > 0 && <section><h3>Готово, когда</h3><ul>{c.ready.map((r) => <li key={`${r.ask} ${r.text}`}><Bullet word={r.word === "early" ? "go" : r.word ?? "next"} /><span><Words text={r.text} />{r.note && <small><Words text={r.note} /></small>}</span></li>)}</ul></section>}
      {c.tasks.length > 0 && <section><h3>Кто что делал</h3><ul>{c.tasks.map((t, i) => <li key={i}><Bullet word={!t.end ? "go" : t.end === "done" ? "yes" : "no"} /><span><Words text={t.line ?? (t.or && !t.end && t.kind !== "ask" ? `ждёт: ${t.or}` : t.text)} /></span><em>{t.who === HUMAN ? "вы" : t.who ? nameOf(t.who) : ""} · {TASK[t.kind]}{t.over ? ` · ${ago(t.over, on.now)}` : ""}</em></li>)}</ul></section>}
      {said.length > 0 && <section className="gl-said"><h3>Сказали</h3><ul>{said.map((l, i) => <li key={i}><span><Words text={l.text} /></span><em>{nameOf(l.by)} · {ago(l.at, on.now)}</em></li>)}</ul></section>}
      {me.state !== "over" && <footer>
        {doer && <Link to={`/work/${doer}`} data-session={doer}><IconMessage size={16} stroke={1.8} />{nameOf(doer)}</Link>}
        {me.state === "next" && !me.urgent && <button type="button" onClick={() => void act(yardDo, { do: "edit", project: on.project, ticket: c.id, urgent: true })}><IconArrowUp size={16} stroke={2} />Сначала это</button>}
        <button type="button" onClick={take}><IconCheck size={16} stroke={2} />Принять</button>
        <button type="button" onClick={drop}><IconX size={16} stroke={2} />Не нужно</button>
      </footer>}
    </div>
  );
}
function DeedRow({ on, id, d: row, open, flip, far }: { on: YardOn; id: string; /** в списке его нет — что прочёл лист */ d?: YardRow; open: boolean; flip: () => void; /** дело другой цели, а эта его ждёт */ far?: string }) {
  const got = useCall(yardGet, open ? { project: on.project, ticket: id } : null), c = got.data?.case, d = row ?? c, box = useRef<HTMLDivElement>(null);
  // раскрыто адресом — перед глазами, даже когда над ним длинная цель
  useEffect(() => { if (open) box.current!.scrollIntoView({ block: "center" }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={box} className={`gl-deed${open ? " open" : ""}`} data-deed={id}>
      {d && <button type="button" className="gl-line" aria-expanded={open} onClick={flip}><span className="gl-title">{d.title}{far && <mark>{far}</mark>}</span><Steps d={d} /><span className={`gl-step ${d.end ?? d.state}`}>{d.step}</span><span className="gl-who">{d.who && d.who !== HUMAN ? nameOf(d.who) : ""}</span><span className="gl-when">{ago(d.moved, on.now)}</span></button>}
      {open && (c && d ? <More on={on} c={c} me={d} /> : got.error ? <Failed error={got.error} retry={() => void got.refetch()} /> : <div className="gl-more" />)}
    </div>
  );
}
const byRank = (a: YardRow, b: YardRow) => RANK[a.state] - RANK[b.state] || (a.queue ?? 1e9) - (b.queue ?? 1e9) || b.moved - a.moved;
/** Дела цели и те, которых она ждёт у других. Раскрытое из списка ушло — сняли, слили — и лист стоит, пока его не закроют: над сделанными. */
function Deeds({ on, g, all }: { on: YardOn; g?: Goal; all: Array<{ d: YardRow; far?: string }> }) {
  const [q] = useSearchParams(), [open, set] = useState(q.get("d") ?? ""), done = g?.own.filter((c) => c.state === "over" && c.end === "done" && c.moved > on.now - DAY).length ?? 0;
  const rows: Array<{ id: string; d?: YardRow; far?: string }> = all.map((x) => ({ id: x.d.id, ...x })), over = all.findIndex(({ d }) => d.state === "over");
  if (open && !rows.some((x) => x.id === open)) rows.splice(over < 0 ? rows.length : over, 0, { id: open });
  return rows.length ? (
    <div className="gl-deeds">
      <div className="gl-line gl-head"><span className="gl-title">{done > 0 && `готово за сутки ${done}`}</span><span className="gl-steps">{STAGES.map(([s, w]) => <span key={s}>{w}</span>)}</span></div>
      {rows.map((x) => <DeedRow key={x.id} on={on} {...x} open={open === x.id} flip={() => set(open === x.id ? "" : x.id)} />)}
    </div>
  ) : null;
}

/** Из чего складывается цель: на чём она держится, а у общего места — кого держит оно. На виду красное; что в порядке — счётом. */
function Parts({ on, g }: { on: YardOn; g: Goal }) {
  const [all, open] = useState(false), out = g.holds.length > 0 && !g.cells.length, cells = out ? g.holds : g.cells, good = cells.filter((c) => !c.out), shown = [...cells.filter((c) => c.out), ...(all ? good : [])], { of, goals } = on.y;
  const to = (c: YardCell) => (out ? of.get(c.tag) : c.from ? of.get(c.from) : goals.find((x) => x.place && x.place === c.place)) ?? g;
  return cells.length ? (
    <div className="gl-parts">
      {shown.map((c) => { const at = to(c); return <Link key={c.number} to={c.case ? `${on.home}?d=${c.case}` : goalPath(on, at.tag)} className={c.out ? c.case ? "go" : "red" : "ok"}><span>{at === g ? c.title : at.title}</span><b>{c.value === undefined ? "—" : c.out ? <>{nearWord(c.value, c.goal)}<i> → {goalWord(c.goal)}</i></> : valueWord(c)}</b>{at !== g && <small>{c.title}</small>}</Link>; })}
      {!all && good.length > 0 && <button type="button" className="ok" onClick={() => open(true)}><IconCheck size={17} stroke={2.4} />в порядке {good.length}</button>}
    </div>
  ) : null;
}
/** Одно и то же у многих: клетка — предмет, от худшего. Нажали клетку — он словами. */
function Strip({ on, g }: { on: YardOn; g: Goal }) {
  const parts = g.parts!, [key, pick] = useState(parts[0]?.key), p = parts.find((x) => x.key === key) ?? parts[0];
  return p ? (
    <div className="gl-strip"><div>{parts.map((x) => <button type="button" key={x.key} className={partState(x)} aria-pressed={x === p} aria-label={`${x.key}: ${valueWord({ value: x.value, goal: g.goal! })}`} title={x.key} onClick={() => pick(x.key)} />)}</div>
      <p><b>{p.key}</b><span>{p.out ? `${nearWord(p.value, g.goal!)} → ${goalWord(g.goal!)}` : valueWord({ value: p.value, goal: g.goal! })}</span>{p.case && <Link to={`${on.home}?d=${p.case}`}>дело {p.case.split("-").at(-1)}</Link>}</p></div>
  ) : null;
}

/** О чём цель: свои слова, а их нет — что меряет её число. */
const aboutOf = (g: Goal) => g.about ?? (g.what === g.title ? undefined : g.what);
const fresh = (g: Goal, now: number) => { const at = Math.max(g.at ?? 0, ...g.own.map((c) => c.moved)); return at ? back(at, now) : ""; };
const Row = ({ on, g, top }: { on: YardOn; g: Goal; /** цель, в которой остальные */ top?: true }) => (
  <Link to={goalPath(on, g.tag)} className={`gl-row ${g.state}${top ? " top" : ""}`} data-goal={g.tag}>
    <span className="gl-name"><b>{g.title}</b><span>{aboutOf(g)}</span></span>
    <span className="gl-path"><Num g={g} /><Way g={g} on={on} /></span>
    <span className="gl-talk"><Talk on={on} g={g} /></span>
    <span className="gl-end"><Hands of={handsIn(g)} /><small>{fresh(g, on.now)}</small></span>
  </Link>
);
/** Ждущая, взятая и ещё без числа — одной строкой: слов о них нет. at — место в очереди. */
const Slim = ({ on, g, at }: { on: YardOn; g: Goal; at?: number }) => <Link to={goalPath(on, g.tag)} className={`gl-slim ${g.state}`} data-goal={g.tag}><b>{g.title}</b><span>{aboutOf(g)}</span><Num g={g} /><em>{at ? `${at}-я в очереди` : g.state === "won" ? <IconCheck size={17} stroke={2.4} aria-label="в цели" /> : ""}</em></Link>;
const NEXT = 5;
const Fold = ({ list, word, won, open }: { list: Goal[]; word: string; won?: boolean; open: () => void }) => (list.length ? <button type="button" className={`gl-slim gl-fold${won ? " won" : ""}`} onClick={open}>{won && <IconCheck size={17} stroke={2.4} />}{word} {list.length}<span>{list.slice(0, 3).map((g) => g.title).join(", ")}{list.length > 3 && " и другие"}</span></button> : null);
/** Цели прямо под этой: те, которыми заняты, и пять следующих по очереди; прочие — счётом. Экран не растёт, сколько бы их ни было. */
function Kids({ on, of, head }: { on: YardOn; of: Goal; head?: ReactNode }) {
  const [more, open] = useState<{ waits?: true; won?: true; blank?: true }>({}), { kids } = of, nth = (g: Goal) => nthOf(on.y, g), is = (s: Goal["state"]) => kids.filter((g) => g.state === s), waits = is("waits").sort((a, b) => (a.queue ?? 1e9) - (b.queue ?? 1e9)), won = is("won"), blank = is("blank"), rest = waits.slice(NEXT);
  return kids.length || head ? (
    <div className="gl-list">{head}
      {kids.filter((g) => !["waits", "won", "blank"].includes(g.state)).map((g) => <Row key={g.tag} on={on} g={g} />)}
      {(more.waits || rest.length === 1 ? waits : waits.slice(0, NEXT)).map((g) => <Slim key={g.tag} on={on} g={g} at={g.queue ? nth(g) : undefined} />)}
      {!more.waits && rest.length > 1 && <Fold list={rest} word="Ждут ещё" open={() => open({ ...more, waits: true })} />}
      {more.blank ? blank.map((g) => <Slim key={g.tag} on={on} g={g} />) : <Fold list={blank} word="Без числа" open={() => open({ ...more, blank: true })} />}
      {more.won ? won.map((g) => <Slim key={g.tag} on={on} g={g} />) : <Fold list={won} word="В цели" won open={() => open({ ...more, won: true })} />}
    </div>
  ) : null;
}

/** Куда ведёт «На карте»: есть что показать вокруг — сама цель, остальная карта гаснет; иначе — лист, на котором стоит её место. */
const mapOf = (project: string, y: Yard, g: Goal, root: string) => (onMap(g) ? `${mapPath(project)}?by=${encodeURIComponent(g.tag)}` : mapPath(project, seatOf(g.place!, root).leaf));
function One({ on, g, map }: { on: YardOn; g: Goal; /** корень карты; карты нет — нет */ map?: string }) {
  const up = pathOf(g), lead = leadOf(g), hears = hearsOf(on, g), n = g.number && g.goal && !g.parts ? { name: g.number, title: g.what ?? g.title, goal: g.goal, owner: "", every: "1h", value: g.value } : undefined;
  const all = [...g.own.map((d) => ({ d })), ...g.far.map((d) => ({ d, far: on.y.of.get(d.tag ?? "")?.title }))].sort((a, b) => byRank(a.d, b.d));
  return (
    <div className={`gl gl-one ${g.state}`}>
      <nav className="gl-nav" aria-label="Над целью"><span className="gl-chain"><Link to={on.home} className="gl-back"><IconChevronLeft size={18} stroke={2} />Цели</Link>{up.map((x) => <Link key={x.tag} to={goalPath(on, x.tag)} className="gl-back">{x.title}</Link>)}</span>{map !== undefined && g.place && <Link to={mapOf(on.project, on.y, g, map)} className="gl-back"><IconMap2 size={17} stroke={1.8} />На карте</Link>}</nav>
      <header><div><h1>{g.title}</h1><p>{aboutOf(g)}</p><Num g={g} /></div>{n && (on.points[n.name]?.length ?? 0) > 1 && <Spark n={n} points={on.points} w={420} h={84} />}</header>
      {g.parts && <Strip on={on} g={g} />}
      <p className={`gl-word ${g.state}`}><Talk on={on} g={g} /></p>
      {hears && <Say to={hears} at={`${on.project}/goal/${g.tag}`} ask={lead && lead !== g ? `Сказать ведущей «${lead.title}»` : "Сказать ведущей"} head={`Цель: ${g.title} · ${g.tag}`} />}
      {on.y.asks.filter((a) => a.tag === g.tag).map((a) => <Asked key={a.question} on={on} a={a} here />)}
      <Parts on={on} g={g} />
      <Kids on={on} of={g} />
      <Deeds on={on} g={g} all={all} />
    </div>
  );
}
/** Найти цель по слову: их бывает больше сотни. */
function Search({ on }: { on: YardOn }) {
  const [text, set] = useState(""), word = text.trim().toLowerCase(), found = word.length > 1 ? on.y.goals.filter((g) => `${g.title} ${g.about ?? ""} ${g.what ?? ""}`.toLowerCase().includes(word)).slice(0, 8) : [];
  return (
    <div className="gl-find"><input type="search" value={text} onChange={(e) => set(e.currentTarget.value)} placeholder="Найти цель" aria-label="Найти цель" />
      {found.length > 0 && <nav aria-label="Найденные цели">{found.map((g) => <Link key={g.tag} to={goalPath(on, g.tag)} className={g.state}><b>{g.title}</b><span>{pathOf(g).slice(1).map((x) => x.title).join(" › ")}</span><Num g={g} /></Link>)}</nav>}</div>
  );
}

export function Goals({ on, map }: { on: YardOn; map?: string }) {
  const [q] = useSearchParams(), { y } = on, id = q.get("d"), row = id && caseOf(id) ? y.goals.flatMap((g) => g.own).find((c) => c.id === id) ?? y.asks.find((a) => a.id === id) : undefined;
  // в списке его нет — сняли, слили, кончилось давно: цель называет оно само
  const read = useCall(yardGet, id && !row ? { project: on.project, ticket: id } : null).data?.case, d = row ?? (read?.id === id ? read : undefined), g = y.of.get(q.get("g") ?? d?.tag ?? "");
  // дело названо адресом: открывается цель, в которой оно лежит, и само оно; поручение — одно
  if (g) return <One key={`${g.tag} ${id}`} on={on} g={g} map={map} />;
  if (id) return <div className="gl"><nav className="gl-nav"><Link to={on.home} className="gl-back"><IconChevronLeft size={18} stroke={2} />Цели</Link></nav><Lone key={id} on={on} id={id} d={d} /></div>;
  return (
    <div className="gl">
      {y.goals.length > 12 && <Search on={on} />}
      {y.asks.map((a) => <Asked key={a.question} on={on} a={a} />)}
      <Kids on={on} of={y.top} head={<Row on={on} g={y.top} top />} />
      <Deeds on={on} g={y.top} all={y.top.own.map((d) => ({ d })).sort((a, b) => byRank(a.d, b.d))} />
    </div>
  );
}
/** Работа без цели на странице: поручение, вопрос или прежний тикет. */
function Lone({ on, id, d }: { on: YardOn; id: string; d?: YardRow }) {
  const got = useCall(yardGet, { project: on.project, ticket: id }), c = got.data?.case;
  return got.error ? <Failed error={got.error} retry={() => void got.refetch()} /> : c ? <div className="gl-deeds"><div className="gl-deed open"><div className="gl-line"><span className="gl-title">{c.title}</span><Steps d={d ?? c} /><span className={`gl-step ${c.end ?? c.state}`}>{c.step}</span><span className="gl-who">{c.who && c.who !== HUMAN ? nameOf(c.who) : ""}</span><span className="gl-when">{ago(c.moved, on.now)}</span></div><More on={on} c={c} me={d ?? c} /></div></div> : <div className="sh-wait" />;
}
