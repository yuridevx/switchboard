// Табло: весь флот лампами. У каждой сессии своё место, оно не меняется, — занятость и зов видны без чтения.
import { accountList, barsOf, isAccount, resourceLabel } from "@sb/protocol";
import { useRead } from "./api.ts";
import { calls, type Lamp, type Room, titleOf, useFleet } from "./fleet.ts";
import { go, href, useRoute } from "./route.ts";
import { LampDot } from "./ui.tsx";

export function Rooms({ rooms, waiting, q, setQ }: { rooms: Room[]; waiting: number; q: string; setQ(q: string): void }) {
  const r = useRoute(), here = r.in ?? (r.at === "room" ? r.id : undefined);
  const link = useFleet().link;
  return (
    <nav className="rooms" aria-label="Проекты">
      <div className="top">
        <input type="search" id="find" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Найти" aria-label="Найти сессию" onKeyDown={(e) => e.key === "Escape" && (setQ(""), e.currentTarget.blur())} />
        <a className="solid" href={href({ at: "new", id: here ?? "", in: here })}>Новая</a>
      </div>
      <a className="room today" href={href({ at: "today" })} aria-current={r.at === "today" || (!here && r.at !== "fleet") ? "page" : undefined}><b>Сегодня</b>{waiting > 0 && <em className="count">{waiting}</em>}</a>
      <div className="board">
        {rooms.map((room) => {
          const call = room.sessions.filter((x) => calls(x.lamp)).length, of = (l: Lamp) => room.sessions.filter((x) => x.lamp === l).length, fresh = of("new"), busy = of("busy");
          return (
            <section key={room.id} className="room" aria-current={here === room.id ? "page" : undefined}>
              <a className="cover" href={href({ at: "room", id: room.id })}><b>{room.name}</b></a>
              <span className="tally">{call > 0 && <em data-lamp="ask">{call}</em>}{fresh > 0 && <em data-lamp="new">{fresh}</em>}{busy > 0 && <em data-lamp="busy">{busy}</em>}</span>
              <span className="lamps">{room.sessions.map(({ s, lamp }) => <button key={s.callsign} title={titleOf(s)} tabIndex={-1} aria-current={r.id === s.callsign || undefined} onClick={() => go({ at: "session", id: s.callsign, in: room.id })}><LampDot lamp={lamp} /></button>)}</span>
            </section>
          );
        })}
      </div>
      <FleetLine current={r.at === "fleet"} />
      {link !== "open" && <p className="offline" role="alert">{link === "connecting" ? "Подключаюсь" : "Нет связи"}</p>}
    </nav>
  );
}

/** Остаток недели каждого ресурса столбиком: сколько ещё можно потратить, видно, не открывая экран. */
function FleetLine({ current }: { current: boolean }) {
  const accounts = useRead(accountList, {}).data?.accounts ?? [];
  return (
    <a className="room fleetline" href={href({ at: "fleet" })} aria-current={current ? "page" : undefined}>
      <b>Флот</b>
      <span className="cups">{accounts.flatMap((a) => (isAccount(a.kind) ? barsOf(a.kind) : []).map((b) => {
        const left = 1 - Math.min(1, a.limits.find((l) => l.name === b.name)?.used ?? 0);
        return <i key={a.name + b.name} title={`${resourceLabel(a.name)} · ${b.word}: осталось ${Math.round(left * 100)} %`} data-low={left < 0.1 || !a.ok || undefined} style={{ "--left": left } as React.CSSProperties} />;
      }))}</span>
    </a>
  );
}
