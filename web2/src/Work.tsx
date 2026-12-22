// Работа проекта. Мастерская: числа вне цели → что держит остальных → карта досок → стопки → роли. Круг — сессия, квадрат — тикет.
// Проект без досок показывает сделанное за сутки.
import { boardDo, boardGet, type BookNumber, goalUnit, HUMAN, roleKnock, type RoleDef, roleSessions, type WsBoard, type WsOutcome, type WsPieces, type WsPace } from "@sb/protocol";
import { useState } from "react";
import { act, again, useRead } from "./api.ts";
import { lampOf, type Room, titleOf, useFleet } from "./fleet.ts";
import { Digest } from "./Lists.tsx";
import { go, href, useRoute } from "./route.ts";
import { type Jam, jamsOf, type Shop, type Ticket, useShop, waitingFor } from "./shop.ts";
import { Ago, day, Field, LampDot, Prose } from "./ui.tsx";

const PACE: Record<WsPace, string> = { ready: "можно брать", moves: "движется", stuck: "стоит", wait: "ждёт" };
const OUTCOME: Record<WsOutcome, string> = { done: "сделано", dropped: "снято", dup: "дубль", false: "ложная тревога" };

/** Тикет квадратом: место на карте, цвет — ход. */
function Mark({ t, shop, room }: { t: Ticket; shop: Shop; room: Room }) {
  const r = useRoute(), pace = shop.pace(t);
  return <button className="mark-t" data-pace={pace} data-urgent={t.urgent || undefined} title={`${t.title} — ${PACE[pace]}`} aria-current={r.id === t.id || undefined} onClick={() => go({ at: "ticket", id: t.id, in: room.id })} />;
}

export function Work({ room }: { room: Room }) {
  const shop = useShop(room), [only, setOnly] = useState<string>();
  if (!room.workshop) return <Digest rooms={[room]} />;
  // доска человека стоит в списке слева карточками: брать её тикеты работникам нечего
  const boards = shop.boards.filter((b) => b.owner !== HUMAN), jams = jamsOf(shop.tickets, shop.word);
  const out = shop.numbers.filter((n) => n.out || n.main), fine = shop.numbers.filter((n) => !out.includes(n));
  return (
    <div className="shop">
      {shop.paused && <p className="paused">Мастерская на паузе</p>}
      {shop.error && <p className="mark" data-bad>{shop.error}</p>}
      {out.length > 0 && <div className="numbers">{out.map((n) => <Num key={n.name} n={n} room={room} />)}</div>}
      {jams.length > 0 && <section><h2>Держит остальных</h2>{jams.slice(0, 6).map((j) => <JamRow key={j.on.key} j={j} shop={shop} room={room} />)}</section>}
      <section className="boards">
        <h2>Доски</h2>
        {boards.map((b) => <BoardRow key={b.name} b={b} shop={shop} room={room} on={only === b.name} pick={() => setOnly(only === b.name ? undefined : b.name)} />)}
        <p className="legend">{(["moves", "stuck", "ready", "wait"] as const).map((p) => <span key={p}><i className="mark-t" data-pace={p} />{PACE[p]} {boards.flatMap((b) => b.tickets).filter((t) => shop.pace(t) === p).length}</span>)}</p>
      </section>
      <Piles boards={boards.filter((b) => !only || b.name === only)} shop={shop} room={room} named={!only} />
      {shop.def && <Roles room={room} shop={shop} />}
      {fine.length > 0 && <section><h2>Числа в цели <em>{fine.length}</em></h2><ul className="fine">{fine.map((n) => <li key={n.name}><span>{n.title}</span><b>{valueOf(n)}</b><span className="meta">{n.goal}</span></li>)}</ul></section>}
    </div>
  );
}

const valueOf = (n: BookNumber) => (n.value === undefined ? "—" : [n.value.toLocaleString("ru"), goalUnit(n.goal)].filter(Boolean).join(" "));
function Num({ n, room }: { n: BookNumber; room: Room }) {
  const body = <><b>{valueOf(n)}</b><span className="meta">цель {n.goal}</span><p>{n.title}</p></>;
  return n.ticket ? <a className="number" data-out={n.out || undefined} href={href({ at: "ticket", id: n.ticket, in: room.id })}>{body}</a> : <div className="number" data-out={n.out || undefined}>{body}</div>;
}

/** Держатель тикета: лампа, имя и что он делает сейчас. */
function Holder({ t, shop, now }: { t: Ticket; shop: Shop; now?: boolean }) {
  const f = useFleet(), s = t.holder ? f.sessions[t.holder] : undefined;
  if (!t.holder) return <>{t.waits?.length ? "никто не взял" : `свободен · ${t.boardTitle}`}</>;
  return <>{s && <LampDot lamp={lampOf(f, s)} />}{s ? titleOf(s) : t.holder}{shop.pace(t) === "stuck" && <i className="stuckword"> · стоит</i>}{now && s?.now?.text && ` · ${s.now.text}`}</>;
}

/** Узкое место: слева — чего ждут и кто это ведёт, справа — кто за ним стоит, прямо и по цепочке. */
function JamRow({ j, shop, room }: { j: Jam; shop: Shop; room: Room }) {
  const t = j.on.ticket, n = j.first.length + j.then.length;
  return (
    <article className="jam" data-pace={t && shop.pace(t)}>
      <div>
        {t ? <a className="cover" href={href({ at: "ticket", id: t.id, in: room.id })}><b>{t.title}</b></a> : <b>{j.on.word}</b>}
        {t && <p className="meta"><Holder t={t} shop={shop} now /></p>}
      </div>
      <span className="behind"><b>{n}</b><span className="marks">{j.first.map((x) => <Mark key={x.id} t={x} shop={shop} room={room} />)}{j.then.length > 0 && <i>›</i>}{j.then.map((x) => <Mark key={x.id} t={x} shop={shop} room={room} />)}</span></span>
    </article>
  );
}

const ORDER: WsPace[] = ["stuck", "moves", "ready", "wait"];
/** Доска строкой: её тикеты квадратами по ходу; нажатие оставляет в стопках только её. */
function BoardRow({ b, shop, room, on, pick }: { b: WsBoard; shop: Shop; room: Room; on: boolean; pick(): void }) {
  const mine = b.tickets.map((t) => shop.tickets.get(t.id)!), old = Math.min(...mine.filter((t) => shop.pace(t) === "ready").map((t) => t.since));
  return (
    <article className="board-row" aria-current={on || undefined}>
      <button className="cover" aria-pressed={on} onClick={pick}><b>{b.title}</b></button>
      <span className="marks">{ORDER.map((p) => mine.filter((t) => shop.pace(t) === p)).filter((x) => x.length).map((group, i) => <span key={i} className="marks">{group.map((t) => <Mark key={t.id} t={t} shop={shop} room={room} />)}</span>)}</span>
      <span className="meta">{Number.isFinite(old) && <>не берут <Ago at={old} /></>}</span>
      <span className="meta">{b.closed.done ? `сделано ${b.closed.done}` : ""}</span>
    </article>
  );
}

const PILES: Array<[string, WsPace[]]> = [["Можно брать", ["ready"]], ["В работе", ["stuck", "moves"]], ["Ждёт", ["wait"]]];
function Piles({ boards, shop, room, named }: { boards: WsBoard[]; shop: Shop; room: Room; named: boolean }) {
  const all = boards.flatMap((b) => b.tickets.map((t) => shop.tickets.get(t.id)!)).sort((a, b) => Number(!!b.urgent) - Number(!!a.urgent));
  return <div className="piles">{PILES.map(([word, paces]) => {
    const mine = all.filter((t) => paces.includes(shop.pace(t)));
    const row = (t: Ticket) => <TicketRow key={t.id} t={t} shop={shop} room={room} named={named} />;
    // ждущие — по тому, чего ждут: причина одна строкой на всех, а не у каждого тикета
    const why = [...Map.groupBy(mine, shop.wait)].sort((a, b) => b[1].length - a[1].length);
    return <section key={word}><h2>{word} <em>{mine.length}</em></h2>{paces[0] === "wait" ? why.map(([key, list]) => <div key={key} className="why"><h3>{key}</h3>{list.map(row)}</div>) : mine.map(row)}</section>;
  })}</div>;
}
function TicketRow({ t, shop, room, named }: { t: Ticket; shop: Shop; room: Room; named: boolean }) {
  const r = useRoute();
  return (
    <a className="ticket" href={href({ at: "ticket", id: t.id, in: room.id })} aria-current={r.id === t.id ? "page" : undefined} data-urgent={t.urgent || undefined}>
      <b>{t.title}</b>
      <span className="meta">{t.holder ? <Holder t={t} shop={shop} /> : named && t.boardTitle}{t.round ? ` · круг ${t.round}` : ""}{t.urgent ? " · срочно" : ""}</span>
      <Ago at={t.since} />
      {!!t.waits && t.waits.length > 1 && <p>и ещё: {t.waits.slice(1).map(shop.word).join("; ")}</p>}
    </a>
  );
}

/* ===== Роли ===== */

const workersOf = (room: Room, role: string, d: RoleDef) => roleSessions(role, d).map((c) => ({ callsign: c, seat: room.sessions.find((x) => x.s.callsign === c) }));
/** Имя роли людям: у названий вида «проект · роль: предмет» — без начала, общего всем. */
const nameOf = (d: RoleDef) => d.title.replace(/^[^·]+·\s*/, "");
function Roles({ room, shop }: { room: Room; shop: Shop }) {
  return (
    <section><h2>Роли</h2><div className="roles">{Object.entries(shop.def!.roles).map(([role, d]) => (
      <a key={role} className="role" href={href({ at: "role", id: role, in: room.id })}>
        <b>{nameOf(d)}</b>
        <span className="lamps">{workersOf(room, role, d).map((w) => <LampDot key={w.callsign} lamp={w.seat?.lamp ?? "off"} />)}</span>
        <span className="meta">{d.boards.map((b) => shop.def!.boards[b]?.title).filter(Boolean).join(", ")}</span>
      </a>
    ))}</div></section>
  );
}

const EVERY: Record<string, string> = { s: "с", m: "мин", h: "ч", d: "дн" };
export function RolePage({ room, role }: { room: Room; role: string }) {
  const shop = useShop(room), d = shop.def?.roles[role], [text, setText] = useState("");
  if (!d) return <p className="mark" data-bad={!!shop.error}>{shop.error ?? (shop.def && "Такой роли нет")}</p>;
  const w = d.wake, wakes = [w?.every && `каждые ${w.every.replace(/\D$/, (x) => ` ${EVERY[x]}`)}`, w?.pr && "исход её запроса на слияние", w?.hook && "событие снаружи", w?.work && "сделанное другими: документы, сайты", ...(w?.numbers ?? []).map((n) => `число: ${shop.def!.numbers[n]?.title ?? n}`), "стук"].filter(Boolean);
  const knock = async () => { if (text.trim() && (await act(roleKnock, { project: room.id, role, text: text.trim() }, "Постучали"))) setText(""); };
  return (
    <div className="talk">
      <Head title={nameOf(d)} back={{ at: "room", id: room.id }} />
      <div className="feed"><div className="page">
        <section className="crew">{workersOf(room, role, d).map(({ callsign, seat }) => seat
          ? <a key={callsign} className="opened" href={href({ at: "session", id: callsign, in: room.id })}><LampDot lamp={seat.lamp} /><b>{titleOf(seat.s)}</b><span className="meta">{seat.s.now?.text ?? callsign}</span></a>
          : <p key={callsign} className="mark">{callsign}: сессии нет</p>)}</section>
        <Prose text={d.duties} />
        {d.boards.length > 0 && <p><b>Доски</b> {d.boards.map((b) => shop.def!.boards[b]?.title ?? b).join(", ")}</p>}
        <div><b>Будит</b><ul className="wakes">{wakes.map((x) => <li key={x as string}>{x}</li>)}</ul></div>
      </div></div>
      <form className="composer" onSubmit={(e) => (e.preventDefault(), void knock())}><Field value={text} onChange={setText} onSend={knock} label="Постучать" />{text.trim() && <button className="solid">Постучать</button>}</form>
    </div>
  );
}

const Head = ({ title, back }: { title: string; back: Parameters<typeof href>[0] }) => <header className="head"><a className="back" href={href(back)} aria-label="Назад">‹</a><h1>{title}</h1></header>;

/* ===== Тикет ===== */

const PIECES: Array<[Exclude<keyof WsPieces, "round">, string]> = [["done", "сделано"], ["work", "в работе"], ["ready", "можно брать"], ["wait", "ждёт"], ["dropped", "снято"], ["dup", "дубль"], ["false", "ложная тревога"]];
export function TicketPage({ id, rooms }: { id: string; rooms: Room[] }) {
  const got = useRead(boardGet, { ticket: id }), t = got.data?.ticket, r = useRoute(), f = useFleet();
  const room = rooms.find((x) => id.startsWith(x.id + "-w")), shop = useShop(room ?? { id: "", name: "", workshop: false, sessions: [] });
  const [line, setLine] = useState("");
  const run = async (x: Omit<Parameters<typeof act<typeof boardDo>>[1], "ticket">, done: string) => {
    if (await act(boardDo, { ...x, ticket: id, ...(line.trim() ? { line: line.trim() } : {}) }, done)) (setLine(""), again(boardGet));
  };
  if (!t) return <p className="mark" data-bad={!!got.error}>{got.error}</p>;
  const who = (by: string) => (f.sessions[by] ? <a href={href({ at: "session", id: by, in: r.in })}>{titleOf(f.sessions[by])}</a> : by === f.you?.person ? "вы" : by.replace(/^[.~]/, "").split("@")[0]);
  const board = shop.boards.find((b) => b.name === t.board), own: Ticket = { ...t, boardTitle: board?.title ?? "" }, behind = waitingFor(shop.tickets, id);
  const knock = async () => { if (await act(roleKnock, { project: room!.id, role: board!.owner, text: line.trim() || t.title, ticket: id }, "Постучали")) setLine(""); };
  return (
    <div className="talk">
      <Head title={t.title} back={r.in !== undefined ? { at: "room", id: r.in } : { at: "today" }} />
      <div className="feed"><div className="page">
        <p className="meta">{t.outcome ? <>{OUTCOME[t.outcome]}{t.fact && ` · ${t.fact}`}</> : <>{board?.owner !== HUMAN && <><i className="mark-t" data-pace={shop.pace(t)} /> {PACE[shop.pace(t)]}</>}{t.holder && <> · {who(t.holder)}</>}</>}{t.urgent && " · срочно"}{t.round && ` · круг ${t.round}`}</p>
        <Prose text={t.gist} />
        {t.ready && <p className="ready"><b>Готово, когда</b> {t.ready}</p>}
        {t.pieces && <p><b>Куски</b> {PIECES.filter(([k]) => t.pieces![k]).map(([k, word]) => `${word} ${t.pieces![k]}`).join(" · ")}</p>}
        {!t.outcome && t.term && <p><b>Срок</b> {day(t.term.at)}: {t.term.or}</p>}
        {!t.outcome && (own.waits?.length || behind.length > 0) && (
          <div className="chain">
            {own.waits?.map((w) => <Link key={w} to={shop.tickets.get(w)} word={shop.word(w)} side="ждёт" shop={shop} />)}
            <p className="here">{t.title}</p>
            {behind.map((x) => <Link key={x.id} to={x} word={x.title} side="держит" shop={shop} />)}
          </div>
        )}
        <ol className="lines">{t.lines.map((l, i) => <li key={i} data-sys={l.sys || undefined}><Ago at={l.at} /><div><b>{who(l.by)}</b><Prose text={l.text} /></div></li>)}</ol>
        {t.machine && <details className="folder"><summary><b>Сырьё</b></summary><pre>{t.machine}</pre></details>}
      </div></div>
      {t.state !== "closed" && <form className="composer" onSubmit={(e) => (e.preventDefault(), void (line.trim() && run({ do: "add" }, "Записано")))}>
        <Field value={line} onChange={setLine} onSend={() => line.trim() && void run({ do: "add" }, "Записано")} label="Ответить" />
        {line.trim() && <button className="solid">Ответить</button>}
        {board && board.owner !== HUMAN && <button type="button" onClick={knock}>Постучать</button>}
        <button type="button" onClick={() => run({ do: "close", outcome: "done" }, "Закрыт: сделано")}>Сделано</button>
        <button type="button" onClick={() => run({ do: "close", outcome: "dropped", ...(line.trim() ? {} : { line: "снято человеком" }) }, "Снят")}>Снять</button>
      </form>}
    </div>
  );
}

/** Звено цепочки: чего тикет ждёт — над ним, кого держит — под ним. */
function Link({ to, word, side, shop }: { to?: Ticket; word: string; side: "ждёт" | "держит"; shop: Shop }) {
  const r = useRoute();
  return (
    <div className="link" data-side={side}>
      <span className="meta">{side}</span>
      {to ? <a href={href({ at: "ticket", id: to.id, in: r.in })}>{word}</a> : <span>{word}</span>}
      {to && <span className="meta"><Holder t={to} shop={shop} /></span>}
    </div>
  );
}
