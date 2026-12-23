// Раскладка одна: табло → список → разговор. На широком экране все три рядом, на телефоне — тот, до которого дошёл адрес.
import { useEffect, useEffectEvent, useState } from "react";
import { enter, isMock, pass, sayError } from "./api.ts";
import { FleetPage } from "./Fleet.tsx";
import { openFleet, useFleet, useHumanTickets, useRooms } from "./fleet.ts";
import { Digest, Found, Sessions, Today, waitingOf } from "./Lists.tsx";
import { NewSession } from "./New.tsx";
import { Rooms } from "./Rooms.tsx";
import { go, href, useRoute } from "./route.ts";
import { TalkPage } from "./Talk.tsx";
import { RolePage, TicketPage, Work } from "./Work.tsx";
import { Toast, useKey } from "./ui.tsx";

export function App() {
  const [inside, setInside] = useState(() => isMock || !!pass.get());
  useEffect(() => void (inside && openFleet()), [inside]);
  return <>{inside ? <Desk /> : <Enter onDone={() => setInside(true)} />}<Stale /><Toast /></>;
}

/** Форма кадров сменилась — страница об этом говорит, а не молчит с прежней картиной. */
function Stale() {
  const f = useFleet();
  return f.stale || f.why === "proto" ? <p className="stale" role="alert">Вышла новая версия<button onClick={() => location.reload()}>Обновить</button></p> : null;
}

function Desk() {
  const f = useFleet(), r = useRoute(), rooms = useRooms(), [q, setQ] = useState("");
  const waiting = waitingOf(rooms).length + useHumanTickets(rooms).length;
  const home = r.at === "room" ? r.id : r.in, room = home === undefined ? undefined : rooms.find((x) => x.id === home);
  // найденное закрывается выбором: дальше человек в разговоре
  useEffect(() => setQ(""), [r.at, r.id]);
  useEffect(() => void (document.title = waiting ? `(${waiting}) Коммутатор` : "Коммутатор"), [waiting]);
  useKey("/", (e) => (e.preventDefault(), document.getElementById("find")?.focus()));
  useKey("j", () => step(rooms, r.id, 1));
  useKey("k", () => step(rooms, r.id, -1));
  if (f.link === "stopped" && f.why !== "proto") return <Enter onDone={() => location.reload()} why={f.why} />;
  if (!f.you) return <p className="boot">{f.link === "closed" ? "Нет связи с флотом" : "Подключаюсь"}</p>;
  const pane = q ? "list" : r.at === "rooms" ? "rooms" : r.at === "today" || r.at === "room" ? "list" : "main";
  return (
    <div className="desk" data-pane={pane} data-at={r.at}>
      <Rooms rooms={rooms} waiting={waiting} q={q} setQ={setQ} />
      <aside>{q ? <Found rooms={rooms} q={q} /> : room ? <Sessions key={room.id} room={room} /> : <Today rooms={rooms} />}</aside>
      <main>
        {r.at === "session" ? <TalkPage callsign={r.id} /> : r.at === "ticket" ? <TicketPage key={r.id} id={r.id} rooms={rooms} /> : r.at === "role" && room ? <RolePage key={r.id} room={room} role={r.id} /> : r.at === "new" ? <NewSession key={r.id + r.name} rooms={rooms} />
          : r.at === "fleet" ? <FleetPage /> : room ? <Work key={room.id} room={room} /> : <Digest rooms={rooms} />}
      </main>
      <nav className="tabs" aria-label="Разделы">
        {([["today", "Сегодня"], ["rooms", "Проекты"], ["new", "Новая"], ["fleet", "Флот"]] as const).map(([at, word]) => <a key={at} href={href({ at })} aria-current={r.at === at ? "page" : undefined}>{word}{at === "today" && waiting > 0 && <em className="count">{waiting}</em>}</a>)}
      </nav>
    </div>
  );
}

/** j и k — следующее и прежнее из того, что ждёт ответа или чтения. */
function step(rooms: Parameters<typeof waitingOf>[0], id: string, d: 1 | -1): void {
  const all = waitingOf(rooms, true).map((x) => x.seat.s.callsign), next = all[(all.indexOf(id) + d + all.length) % all.length];
  if (next) go({ at: "session", id: next });
}

const STOP: Record<string, string> = { revoked: "Пропуск отозван", bad_key: "Пропуск не принят" };
function Enter({ onDone, why }: { onDone(): void; why?: string }) {
  const [text, setText] = useState(() => /invite=([^&]+)/.exec(location.hash + location.search)?.[1] ?? ""), [bad, setBad] = useState("");
  const run = () => void enter(text).then(() => (go({ at: "today" }), onDone()), (e) => setBad(sayError(e)));
  // приглашение из адреса — вход один раз, при открытии
  const invited = useEffectEvent(() => void (text && run()));
  useEffect(() => invited(), []);
  return <form className="enter" onSubmit={(e) => (e.preventDefault(), run())}><h1>Коммутатор</h1>{(bad || why) && <p data-bad>{bad || STOP[why!] || why}</p>}<input aria-label="Приглашение" placeholder="Приглашение" value={text} onChange={(e) => setText(e.target.value)} autoFocus /><button className="solid" disabled={!text.trim()}>Войти</button></form>;
}
