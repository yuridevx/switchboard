// Списки: «Сегодня» — ждёт вас и идёт; сессии проекта папками; найденное; сделанное за сутки.
import { answer, type Space, spacesOf } from "@sb/protocol";
import { act } from "./api.ts";
import { calls, finds, type Room, titleOf, useHumanTickets } from "./fleet.ts";
import { href, useRoute } from "./route.ts";
import { Ago, LampDot, modelWord } from "./ui.tsx";

type Seat = Room["sessions"][number];

/** Строка сессии: кто, что делает сейчас, на какой модели и когда это было. */
export function Row({ seat: { s, lamp }, room, name }: { seat: Seat; room: Room; name?: boolean }) {
  const r = useRoute();
  const line = lamp === "ask" ? s.ask!.text : lamp === "busy" ? s.now?.text ?? s.doing : lamp === "fail" ? s.error : lamp === "new" ? s.result : lamp === "off" ? undefined : s.now?.text ?? s.result;
  return (
    <a className="row" href={href({ at: "session", id: s.callsign, ...(r.at === "today" || (r.at === "session" && r.in === undefined) ? {} : { in: room.id }) })} aria-current={r.id === s.callsign ? "page" : undefined}>
      <LampDot lamp={lamp} />
      <b>{titleOf(s)}</b>
      <Ago at={lamp === "ask" ? s.ask!.at : lamp === "busy" ? s.now?.at : s.last ?? s.since} />
      {line && <p>{line}</p>}
      <span className="meta">{name ? room.name : modelWord(s.spec.model)}</span>
    </a>
  );
}

/** Ждёт вас: на вопрос отвечают прямо здесь. */
function Card({ seat: { s, lamp }, room }: { seat: Seat; room: Room }) {
  const r = useRoute(), ask = s.ask;
  const quick = ask && (ask.kind === "question" || ask.kind === "permission") && !ask.multi && ((ask.input as { questions?: unknown[] } | undefined)?.questions?.length ?? 1) === 1;
  const say = (label: string) => act(answer, { to: s.callsign, ask: ask!.id, answer: ask!.kind === "permission" ? { action: label } : { answers: { [ask!.text]: label } } });
  return (
    <article className="card" data-lamp={lamp} aria-current={r.id === s.callsign ? "page" : undefined}>
      <a className="cover" href={href({ at: "session", id: s.callsign })}><b>{titleOf(s)}</b></a>
      <Ago at={ask?.at ?? s.last} />
      <p>{ask?.text ?? s.error}</p>
      {quick && <div className="picks">{ask.kind === "permission"
        ? <><button onClick={() => say("allow")}>Разрешить</button><button onClick={() => say("deny")}>Отклонить</button></>
        : ask.options?.map((o) => <button key={o.label} title={o.about} onClick={() => say(o.label)}>{o.label}</button>)}</div>}
      <span className="meta">{room.name}</span>
    </article>
  );
}

const newest = (a: Seat, b: Seat) => (b.s.last ?? b.s.since) - (a.s.last ?? a.s.since);
const RANK = { ask: 0, fail: 1, new: 2 } as Record<string, number>;
/** Что зовёт человека; read — и законченное непрочитанное: по нему ходят j и k. */
export const waitingOf = (rooms: Room[], read = false) => rooms.flatMap((room) => room.sessions.filter((x) => calls(x.lamp) || (read && x.lamp === "new")).map((seat) => ({ room, seat }))).sort((a, b) => RANK[a.seat.lamp]! - RANK[b.seat.lamp]! || newest(a.seat, b.seat));

export function Today({ rooms }: { rooms: Room[] }) {
  const r = useRoute();
  const wait = waitingOf(rooms), tickets = useHumanTickets(rooms);
  const busy = rooms.flatMap((room) => room.sessions.filter((x) => x.lamp === "busy").map((seat) => ({ room, seat })));
  return (
    <div className="list today">
      <section>
      {wait.length + tickets.length > 0 && <h2>Ждёт вас <em>{wait.length + tickets.length}</em></h2>}
      {wait.map(({ room, seat }) => <Card key={seat.s.callsign} seat={seat} room={room} />)}
      {tickets.map(({ room, t }) => (
        <article key={t.id} className="card" data-lamp="ask" aria-current={r.id === t.id ? "page" : undefined}>
          <a className="cover" href={href({ at: "ticket", id: t.id })}><b>{t.title}</b></a><Ago at={t.since} />
          <span className="meta">{room.name} · вопрос на доске</span>
        </article>
      ))}
      </section>
      <section>
        <h2>Идёт <em>{busy.length}</em></h2>
        {busy.map(({ room, seat }) => <Row key={seat.s.callsign} seat={seat} room={room} name />)}
      </section>
    </div>
  );
}

/** Сессии проекта: занятое и зовущее — сверху строками; остальное — папками по словам позывного. */
export function Sessions({ room }: { room: Room }) {
  const live = room.sessions.filter((x) => x.lamp === "busy" || x.lamp === "new" || calls(x.lamp)).sort((a, b) => (RANK[a.lamp] ?? 3) - (RANK[b.lamp] ?? 3) || newest(a, b));
  const { spaces, rest } = spacesOf(room.sessions.filter((x) => !live.includes(x)), (x) => x.s.callsign);
  return (
    <div className="list">
      <h2><a className="title" href={href({ at: "room", id: room.id })}>{room.name}</a></h2>
      {live.map((x) => <Row key={x.s.callsign} seat={x} room={room} />)}
      {spaces.map((sp) => <Folder key={sp.prefix} sp={sp} room={room} />)}
      {rest.sort(newest).map((x) => <Row key={x.s.callsign} seat={x} room={room} />)}
    </div>
  );
}
const countOf = (sp: Space<Seat>): number => sp.items.length + sp.spaces.reduce((n, x) => n + countOf(x), 0);
function Folder({ sp, room }: { sp: Space<Seat>; room: Room }) {
  const key = `sb2.folder.${room.id}/${sp.prefix}`;
  return (
    <details className="folder" open={localStorage.getItem(key) === "1"} onToggle={(e) => (e.currentTarget.open ? localStorage.setItem(key, "1") : localStorage.removeItem(key))}>
      <summary><b>{sp.space}</b><em>{countOf(sp)}</em><a className="quiet" href={href({ at: "new", id: room.id, name: sp.prefix + "-", in: room.id })} aria-label={`Новая сессия в ${sp.prefix}`}>+</a></summary>
      {sp.spaces.map((x) => <Folder key={x.prefix} sp={x} room={room} />)}
      {[...sp.items].sort(newest).map((x) => <Row key={x.s.callsign} seat={x} room={room} />)}
    </details>
  );
}

export function Found({ rooms, q }: { rooms: Room[]; q: string }) {
  const hits = rooms.flatMap((room) => room.sessions.filter((x) => finds(titleOf(x.s), x.s.callsign, q)).map((seat) => ({ room, seat }))).sort((a, b) => newest(a.seat, b.seat));
  return <div className="list"><h2>Найдено <em>{hits.length}</em></h2>{hits.map(({ room, seat }) => <Row key={seat.s.callsign} seat={seat} room={room} name />)}</div>;
}

/** Что закончено за сутки — итогами по проектам: ответ на «что сделано», который не нужно спрашивать у сессии. */
export function Digest({ rooms }: { rooms: Room[] }) {
  const since = Date.now() - 24 * 3_600_000;
  const done = (x: Seat) => !!x.s.result && (x.lamp === "new" || (x.lamp === "idle" && (x.s.last ?? 0) > since));
  const by = rooms.map((room) => ({ room, seats: room.sessions.filter(done).sort((a, b) => Number(b.lamp === "new") - Number(a.lamp === "new") || newest(a, b)) })).filter((x) => x.seats.length);
  return (
    <div className="digest">
      <h1>Сделано за сутки</h1>
      {by.map(({ room, seats }) => (
        <section key={room.id}>
          <h2><a href={href({ at: "room", id: room.id })}>{room.name}</a> <em>{seats.length}</em></h2>
          {seats.map(({ s, lamp }) => <a key={s.callsign} className="entry" href={href({ at: "session", id: s.callsign })}><b>{lamp === "new" && <LampDot lamp="new" />}{titleOf(s)}</b><Ago at={s.last} /><p>{s.result}</p></a>)}
        </section>
      ))}
    </div>
  );
}
