// Работа проекта: три стопки его досок и числа вне цели; тикет целиком. Проект без досок показывает сделанное за сутки.
import { boardDo, boardGet, bookGet, type BookNumber, goalUnit, HUMAN, pileOf, type WsBoard, type WsOutcome, type WsPile, type WsRow } from "@sb/protocol";
import { useState } from "react";
import { act, again, useRead } from "./api.ts";
import { lampOf, type Room, titleOf, useFleet } from "./fleet.ts";
import { Digest } from "./Lists.tsx";
import { href, useRoute } from "./route.ts";
import { Ago, Field, LampDot, Prose } from "./ui.tsx";

const PILES: Array<[WsPile, string]> = [["ready", "Можно брать"], ["work", "В работе"], ["wait", "Ждёт"]];

export function Work({ room }: { room: Room }) {
  const got = useRead(boardGet, room.workshop ? { project: room.id } : null), book = useRead(bookGet, room.workshop ? { project: room.id } : null).data;
  const [only, setOnly] = useState<string>();
  if (!room.workshop) return <Digest rooms={[room]} />;
  // доска человека стоит в списке слева карточками: брать её тикеты работникам нечего
  const boards = got.data?.boards?.filter((b) => b.owner !== HUMAN) ?? [], tickets = boards.filter((b) => !only || b.name === only).flatMap((b) => b.tickets.map((t) => ({ b, t })));
  const out = book?.numbers.filter((n) => n.out || n.main) ?? [];
  return (
    <div className="work">
      {out.length > 0 && <div className="numbers">{out.map((n) => <Num key={n.name} n={n} room={room} />)}</div>}
      {got.error && <p className="mark" data-bad>{got.error}</p>}
      <div className="chips" role="group" aria-label="Доска">{boards.filter((b) => b.tickets.length).map((b) => <button key={b.name} aria-pressed={only === b.name} onClick={() => setOnly(only === b.name ? undefined : b.name)}>{b.title} <em>{b.tickets.length}</em></button>)}</div>
      <div className="piles">
        {PILES.map(([pile, word]) => {
          const mine = tickets.filter((x) => pileOf(x.t) === pile);
          return <section key={pile}><h2>{word} <em>{mine.length}</em></h2>{mine.map(({ b, t }) => <TicketRow key={t.id} t={t} b={b} room={room} />)}</section>;
        })}
      </div>
    </div>
  );
}

function Num({ n, room }: { n: BookNumber; room: Room }) {
  const body = <><b>{n.value === undefined ? "—" : n.value.toLocaleString("ru")}{goalUnit(n.goal) && ` ${goalUnit(n.goal)}`}</b><span className="meta">цель {n.goal}</span><p>{n.title}</p></>;
  return n.ticket ? <a className="number" data-out={n.out || undefined} href={href({ at: "ticket", id: n.ticket, in: room.id })}>{body}</a> : <div className="number" data-out={n.out || undefined}>{body}</div>;
}

/** Чего ждёт тикет — словами: запрос на слияние, число, событие, другой тикет. */
const waitWord = (w: string) => (w.startsWith("number:") ? "числа" : w.startsWith("check:") ? "проверки" : w.startsWith("wait:") ? w.slice(5).replaceAll("-", " ") : /[#/]/.test(w) ? `запрос ${w.split(/[#/]/).at(-1)}` : w);
function TicketRow({ t, b, room }: { t: WsRow; b: WsBoard; room: Room }) {
  const f = useFleet(), r = useRoute(), by = t.holder ? f.sessions[t.holder] : undefined;
  return (
    <a className="ticket" href={href({ at: "ticket", id: t.id, in: room.id })} aria-current={r.id === t.id ? "page" : undefined} data-urgent={t.urgent || undefined}>
      <b>{t.title}</b>
      <span className="meta">{by && <LampDot lamp={lampOf(f, by)} />}{[t.urgent && "срочно", by ? titleOf(by) : t.holder, t.round && `круг ${t.round}`, t.waits?.length && `ждёт ${t.waits.map(waitWord).join(", ")}`, b.title].filter(Boolean).join(" · ")}</span>
      <Ago at={t.since} />
    </a>
  );
}

const OUTCOME: Record<WsOutcome, string> = { done: "сделано", dropped: "снято", dup: "дубль", false: "ложная тревога" };
export function TicketPage({ id }: { id: string }) {
  const got = useRead(boardGet, { ticket: id }), t = got.data?.ticket, r = useRoute(), f = useFleet();
  const [line, setLine] = useState("");
  const run = async (x: Omit<Parameters<typeof act<typeof boardDo>>[1], "ticket">, done: string) => {
    if (await act(boardDo, { ...x, ticket: id, ...(line.trim() ? { line: line.trim() } : {}) }, done)) (setLine(""), again(boardGet));
  };
  if (!t) return <p className="mark" data-bad={!!got.error}>{got.error}</p>;
  const who = (by: string) => (f.sessions[by] ? <a href={href({ at: "session", id: by, in: r.in })}>{titleOf(f.sessions[by]!)}</a> : by.startsWith("~") && by === f.you?.person ? "вы" : by.replace(/^[.~]/, "").split("@")[0]);
  return (
    <div className="talk">
      <header className="head"><a className="back" href={href(r.in !== undefined ? { at: "room", id: r.in } : { at: "today" })} aria-label="Назад">‹</a><h1>{t.title}</h1></header>
      <div className="feed"><div className="page">
        <p className="meta">{[t.outcome && OUTCOME[t.outcome], t.urgent && "срочно", t.waits?.length && `ждёт ${t.waits.map(waitWord).join(", ")}`].filter(Boolean).join(" · ")}{t.holder && <> · {who(t.holder)}</>}</p>
        <Prose text={t.gist} />
        <p className="ready"><b>Готово, когда</b> {t.ready}</p>
        <ol className="lines">{t.lines.map((l, i) => <li key={i} data-sys={l.sys || undefined}><Ago at={l.at} /><div><b>{who(l.by)}</b><Prose text={l.text} /></div></li>)}</ol>
        {t.machine && <details className="folder"><summary><b>Сырьё</b></summary><pre>{t.machine}</pre></details>}
      </div></div>
      {t.state !== "closed" && <form className="composer" onSubmit={(e) => (e.preventDefault(), void (line.trim() && run({ do: "add" }, "Записано")))}>
        <Field value={line} onChange={setLine} onSend={() => line.trim() && void run({ do: "add" }, "Записано")} label="Ответить" />
        {line.trim() ? <button className="solid">Ответить</button> : <button type="button" onClick={() => run({ do: "urgent", urgent: !t.urgent }, t.urgent ? "Не срочно" : "Срочно")}>{t.urgent ? "Не срочно" : "Срочно"}</button>}
        <button type="button" onClick={() => run({ do: "close", outcome: "done" }, "Закрыт: сделано")}>Сделано</button>
        <button type="button" onClick={() => run({ do: "close", outcome: "dropped", ...(line.trim() ? {} : { line: "снято человеком" }) }, "Снят")}>Снять</button>
      </form>}
    </div>
  );
}
