// Списки: «Сегодня» — ждёт вас и идёт; сессии проекта папками; найденное; сделанное за сутки.
import { ACTION_WORD, answer, type Space, spacesOf, type WsRow } from "@sb/protocol";
import { type ReactNode, useState } from "react";
import { act } from "./api.ts";
import { questionsOf } from "./ask.ts";
import { calls, finds, type Lamp, type Room, titleOf, useHumanTickets } from "./fleet.ts";
import { go, href, useRoute } from "./route.ts";
import { heldBy, type Ticket, useShop } from "./shop.ts";
import { Ago, LampDot, modelWord, pauseOf, plain } from "./ui.tsx";

type Seat = Room["sessions"][number];

/** Строка сессии: кто, что делает сейчас, на какой модели и когда это было; stuck — её тикеты, которые стоят; waits — чего ждёт тот, что она держит. */
export function Row({ seat: { s, lamp }, room, name, stuck, waits }: { seat: Seat; room: Room; name?: boolean; stuck?: Ticket[]; waits?: string }) {
  const r = useRoute();
  const pause = pauseOf(s), line = lamp === "ask" ? s.ask!.text : pause && lamp !== "new" && lamp !== "fail" ? pause : lamp === "busy" ? s.ask?.text ?? s.now?.text ?? s.doing : lamp === "fail" ? s.error : lamp === "new" ? s.result : lamp === "off" ? undefined : s.now?.text ?? s.result;
  return (
    <article className="row" aria-current={r.id === s.callsign ? "page" : undefined}>
      <LampDot lamp={lamp} />
      <a className="cover" href={href({ at: "session", id: s.callsign, ...(r.at === "today" || (r.at === "session" && r.in === undefined) ? {} : { in: room.id }) })}><b>{titleOf(s)}</b></a>
      <Ago at={lamp === "ask" ? s.ask!.at : lamp === "busy" ? s.now?.at : s.last ?? s.since} />
      {line && <p>{line === s.result ? plain(line) : line}</p>}
      <span className="meta">{name ? room.name : modelWord(s.spec.model)}</span>
      {stuck?.map((t) => <a key={t.id} className="stuck" href={href({ at: "ticket", id: t.id, in: room.id })}>стоит: {t.title}</a>)}
      {waits && <p className="waits">ждёт: {waits}</p>}
    </article>
  );
}

/** Ждёт вас: на вопрос отвечают прямо здесь. */
function Card({ seat: { s, lamp }, room }: { seat: Seat; room: Room }) {
  const r = useRoute(), ask = s.ask;
  // одним нажатием — разрешение и единственный вопрос с одним выбором; остальное отвечают в разговоре
  const qs = ask?.kind === "question" && !ask.gone ? questionsOf(ask) : [], q = qs.length === 1 && !qs[0].multiSelect ? qs[0] : undefined;
  const say = (a: unknown) => act(answer, { to: s.callsign, ask: ask!.id, answer: a });
  return (
    <article className="card" data-lamp={lamp} aria-current={r.id === s.callsign ? "page" : undefined}>
      <a className="cover" href={href({ at: "session", id: s.callsign })}><b>{titleOf(s)}</b></a>
      <Ago at={ask?.at ?? s.last} />
      <p>{ask?.text ?? s.error}</p>
      {ask?.kind === "permission" && !ask.gone && <div className="picks">{(["allow", "deny"] as const).map((x) => <button key={x} onClick={() => say({ action: x })}>{ACTION_WORD.permission[x]}</button>)}</div>}
      {q && <div className="picks">{q.options?.map((o) => <button key={o.label} title={o.description} onClick={() => say({ answers: { [q.question]: o.label } })}>{o.label}</button>)}</div>}
      <span className="meta">{room.name}</span>
    </article>
  );
}

const newest = (a: Seat, b: Seat) => (b.s.last ?? b.s.since) - (a.s.last ?? a.s.since);
const RANK = { ask: 0, fail: 1, new: 2 } as Record<string, number>;
/** Что зовёт человека; read — и законченное непрочитанное: по нему ходят j и k. */
export const waitingOf = (rooms: Room[], read = false) => rooms.flatMap((room) => room.sessions.filter((x) => calls(x.lamp) || (read && x.lamp === "new")).map((seat) => ({ room, seat }))).sort((a, b) => RANK[a.seat.lamp] - RANK[b.seat.lamp] || newest(a.seat, b.seat));

function TicketCard({ t, room, here }: { t: WsRow; room: Room; here?: true }) {
  const r = useRoute();
  return (
    <article className="card" data-lamp="ask" aria-current={r.id === t.id ? "page" : undefined}>
      <a className="cover" href={href({ at: "ticket", id: t.id, ...(here ? { in: room.id } : {}) })}><b>{t.title}</b></a><Ago at={t.since} />
      <span className="meta">{here ? "" : `${room.name} · `}вопрос на доске</span>
    </article>
  );
}

export function Today({ rooms }: { rooms: Room[] }) {
  const wait = waitingOf(rooms), tickets = useHumanTickets(rooms);
  const busy = rooms.flatMap((room) => room.sessions.filter((x) => x.lamp === "busy").map((seat) => ({ room, seat })));
  return (
    <div className="list today">
      <section>
      {wait.length + tickets.length > 0 && <h2>Ждёт вас <em>{wait.length + tickets.length}</em></h2>}
      {wait.map(({ room, seat }) => <Card key={seat.s.callsign} seat={seat} room={room} />)}
      {tickets.map(({ room, t }) => <TicketCard key={t.id} t={t} room={room} />)}
      </section>
      <section>
        <h2>Идёт <em>{busy.length}</em></h2>
        {busy.map(({ room, seat }) => <Row key={seat.s.callsign} seat={seat} room={room} name />)}
      </section>
    </div>
  );
}

/** Сессии проекта: сверху счёт и карта; строками — кто работает, зовёт, закончил или держит вставшее; остальные — под «Свободны» папками
 *  по словам позывного. Работать некому — «Свободны» раскрыты: больше смотреть не на что. */
export function Sessions({ room }: { room: Room }) {
  const shop = useShop(room), held = heldBy(shop), asks = useHumanTickets([room]);
  const stands = (x: Seat) => !!held.get(x.s.callsign)?.stuck.length;
  // зовёт → закончила → держит вставшее → работает → отдыхает
  const rank = (x: Seat) => RANK[x.lamp] ?? (stands(x) ? 3 : x.lamp === "rest" ? 5 : 4);
  const works = (x: Seat) => x.lamp === "busy" || x.lamp === "rest" || x.lamp === "new" || calls(x.lamp) || stands(x);
  // открытая стоит там, где её открыли, пока не открыли другую: прочтение снимает «закончила», и строка ушла бы из-под руки.
  // Возврат к списку (телефон) места не снимает
  const { at, id } = useRoute(), [kept, keep] = useState<{ id?: string; rank?: number; seat?: Seat }>({});
  if (at === "session" && kept.id !== id) {
    const seat = room.sessions.find((x) => x.s.callsign === id && works(x));
    keep({ id, ...(seat ? { seat, rank: rank(seat) } : {}) });
  }
  const mine = (x: Seat) => kept.seat && x.s.callsign === kept.id;
  const on = (x: Seat) => mine(x) || works(x), rankOf = (x: Seat) => (mine(x) ? kept.rank! : rank(x)), seatOf = (x: Seat) => (mine(x) ? kept.seat! : x);
  const live = room.sessions.filter(on).sort((a, b) => rankOf(a) - rankOf(b) || newest(seatOf(a), seatOf(b))), off = room.sessions.filter((x) => !on(x));
  // держит тикет, который ждёт, — не свободна: видно, чего ждёт
  const wait = off.filter((x) => held.has(x.s.callsign)).sort(newest), free = off.filter((x) => !held.has(x.s.callsign));
  const { spaces, rest } = spacesOf(free, (x) => x.s.callsign);
  const n = (f: (l: Lamp) => boolean) => room.sessions.filter((x) => f(x.lamp)).length;
  return (
    <div className="list">
      <header className="roomhead">
        <h2><a className="title" href={href({ at: "room", id: room.id })}>{room.name}</a></h2>
        <p className="sum">{([["ask", "ждут вас", n(calls) + asks.length], ["stuck", "стоят", live.filter(stands).length], ["busy", "работают", n((l) => l === "busy")], ["rest", "отдыхают", n((l) => l === "rest")], ["idle", "свободны", free.length]] as const).map(([lamp, word, k]) => k > 0 && <span key={word}>{lamp === "stuck" ? <i className="mark-t" data-pace="stuck" /> : <LampDot lamp={lamp} />}{word} {k}</span>)}</p>
        <Lamps room={room} />
      </header>
      {asks.map(({ t }) => <TicketCard key={t.id} t={t} room={room} here />)}
      {live.map((x) => <Row key={x.s.callsign} seat={x} room={room} stuck={held.get(x.s.callsign)?.stuck} />)}
      {wait.length > 0 && <Fold id={`${room.id}/~wait`} word="Держат тикет" n={wait.length}>{wait.map((x) => <Row key={x.s.callsign} seat={x} room={room} waits={shop.wait(held.get(x.s.callsign)!.holds[0])} />)}</Fold>}
      {free.length > 0 && <Fold id={room.id} word="Свободны" n={free.length} open={!live.length && !asks.length && !wait.length}>
        {spaces.map((sp) => <Folder key={sp.prefix} sp={sp} room={room} />)}
        {rest.sort(newest).map((x) => <Row key={x.s.callsign} seat={x} room={room} />)}
      </Fold>}
    </div>
  );
}

/** Карта проекта: лампа на сессию, место у каждой своё. */
export function Lamps({ room }: { room: Room }) {
  const r = useRoute();
  return <span className="lamps">{room.sessions.map(({ s, lamp }) => <button key={s.callsign} title={titleOf(s)} tabIndex={-1} aria-current={r.id === s.callsign || undefined} onClick={() => go({ at: "session", id: s.callsign, in: room.id })}><LampDot lamp={lamp} /></button>)}</span>;
}

/** Складка списка: раскрытое человеком помнит устройство. */
function Fold({ id, word, n, open = false, more, children }: { id: string; word: string; n: number; open?: boolean; more?: ReactNode; children: ReactNode }) {
  const key = `sb2.folder.${id}`, was = localStorage.getItem(key);
  return (
    <details className="folder" open={was ? was === "1" : open} onToggle={(e) => (e.currentTarget.open === open ? localStorage.removeItem(key) : localStorage.setItem(key, e.currentTarget.open ? "1" : "0"))}>
      <summary><b>{word}</b><em>{n}</em>{more}</summary>
      {children}
    </details>
  );
}
const countOf = (sp: Space<Seat>): number => sp.items.length + sp.spaces.reduce((n, x) => n + countOf(x), 0);
function Folder({ sp, room }: { sp: Space<Seat>; room: Room }) {
  return (
    <Fold id={`${room.id}/${sp.prefix}`} word={sp.space} n={countOf(sp)} more={<a className="quiet" href={href({ at: "new", id: room.id, name: sp.prefix + "-", in: room.id })} aria-label={`Новая сессия в ${sp.prefix}`}>+</a>}>
      {sp.spaces.map((x) => <Folder key={x.prefix} sp={x} room={room} />)}
      {[...sp.items].sort(newest).map((x) => <Row key={x.s.callsign} seat={x} room={room} />)}
    </Fold>
  );
}

export function Found({ rooms, q }: { rooms: Room[]; q: string }) {
  const hits = rooms.flatMap((room) => room.sessions.filter((x) => finds(titleOf(x.s), x.s.callsign, q)).map((seat) => ({ room, seat }))).sort((a, b) => newest(a.seat, b.seat));
  return <div className="list"><h2>Найдено <em>{hits.length}</em></h2>{hits.map(({ room, seat }) => <Row key={seat.s.callsign} seat={seat} room={room} name />)}</div>;
}

/** Что закончено за сутки — итогами по проектам: ответ на «что сделано», который не нужно спрашивать у сессии. */
export function Digest({ rooms }: { rooms: Room[] }) {
  const since = Date.now() - 24 * 3_600_000;
  const done = (x: Seat) => !!x.s.result && (x.lamp === "new" || ((x.lamp === "idle" || x.lamp === "rest") && (x.s.last ?? 0) > since));
  const by = rooms.map((room) => ({ room, seats: room.sessions.filter(done).sort((a, b) => Number(b.lamp === "new") - Number(a.lamp === "new") || newest(a, b)) })).filter((x) => x.seats.length);
  return (
    <div className="digest">
      <h1>Сделано за сутки</h1>
      {by.map(({ room, seats }) => (
        <section key={room.id}>
          <h2><a href={href({ at: "room", id: room.id })}>{room.name}</a> <em>{seats.length}</em></h2>
          {seats.map(({ s, lamp }) => <a key={s.callsign} className="entry" href={href({ at: "session", id: s.callsign })}><b>{lamp === "new" && <LampDot lamp="new" />}{titleOf(s)}</b><Ago at={s.last} /><p>{plain(s.result!)}</p></a>)}
        </section>
      ))}
    </div>
  );
}
