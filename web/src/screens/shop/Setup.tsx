// «Устройство»: кто за что отвечает — путём работы. Слева — что будит роль, посередине — роль и её сессии, справа — доски, которые она держит. Меняют словом.
import { type BookConnection, HUMAN, type OutputOf, termMs, type WorkshopDef, type workshopGet } from "@sb/protocol";
import { IconBolt, IconClock, IconDatabase, IconFileText, IconGitPullRequest, IconWebhook } from "@tabler/icons-react";
import { Link } from "react-router";
import { ModelIcon } from "../../lib/ModelIcon.tsx";
import { StateMark } from "../../lib/state.tsx";
import { ago, count, day, duration, hhmm } from "../../lib/time.ts";
import type { Hand } from "./Pulse.tsx";
import type { Shop } from "./model.ts";
import { nameOf } from "./words.ts";

/** Что будит роль: каждое — значком и словом. */
function Wakes({ def, w }: { def: WorkshopDef; w?: WorkshopDef["roles"][string]["wake"] }) {
  const all = [
    w?.every && [IconClock, `раз в ${duration(termMs(w.every))}`], w?.pr && [IconGitPullRequest, "запрос слит"], w?.hook && [IconWebhook, "событие снаружи"], w?.work?.length && [IconFileText, w.work.some((x) => x.when === "site") ? "запись или страница" : "запись памяти"],
    w?.numbers?.length && [IconBolt, w.numbers.length === 1 ? `число «${def.numbers[w.numbers[0]]?.title ?? w.numbers[0]}»` : `чисел ${w.numbers.length}`, w.numbers.map((n) => def.numbers[n]?.title ?? n).join("\n")],
  ].filter(Boolean) as Array<[typeof IconClock, string, string?]>;
  return <span className="su-wake">{all.length ? all.map(([I, text, more]) => <span key={text} title={more}><I size={15} stroke={1.8} /><span className="trunc">{text}</span></span>) : <span>только стук</span>}</span>;
}

export function Setup({ a, s, hands, connections, now }: { a?: OutputOf<typeof workshopGet>; s: Shop; hands: Hand[]; connections?: BookConnection[]; now?: number }) {
  if (!a) return <p className="bd-none">Своего определения нет — работает одна доска «Задачи»</p>;
  const { def } = a, open = (b: string) => s.open.filter((x) => x.t.board === b).length, owner = (name: string) => Object.values(def.boards).some((b) => b.owner === name);
  // кому сказать: корневая сессия проекта; её пока нет в записи проекта — хозяйка первой доски
  const lead = hands.find((h) => h.role && h.role === Object.values(def.boards).find((b) => b.owner !== HUMAN)?.owner);
  const roles = Object.entries(def.roles).sort(([x], [y]) => Number(owner(y)) - Number(owner(x)));
  return (
    <div className="su">
      <header className="su-top"><b>{count(roles.length, "роль", "роли", "ролей")}</b><span>меняют словом{lead && <> — <Link to={`/work/${lead.s.callsign}`} data-session={lead.s.callsign}>скажите {nameOf(lead.s.callsign)}</Link></>}</span><span>действует с {day(a.at)} {hhmm(a.at)}, <span className="mono">{a.repo.split("/").at(-1)} {a.commit.slice(0, 7)}</span></span><span>непрерывный режим — {def.persist ? "свой текст" : "текст флота"}</span></header>
      {roles.map(([name, r]) => {
        const owns = r.boards.filter((b) => def.boards[b]?.owner === name), more = r.boards.filter((b) => !owns.includes(b)), crew = hands.filter((h) => h.role === name);
        return (
          <div key={name} className="su-row" data-role={name}>
            <Wakes def={def} w={r.wake} />
            <span className="su-role"><b><span className="su-crew">{crew.length ? crew.map((h) => <Link key={h.s.callsign} to={`/work/${h.s.callsign}`} data-session={h.s.callsign}><StateMark st={h.st} /></Link>) : <small>сессии нет</small>}</span>{r.title}<ModelIcon model={crew[0]?.s.spec.model ?? r.model} /></b><span className="clamp2" title={r.duties}>{r.duties}</span></span>
            <span className="su-boards">{owns.map((b) => <Link key={b} to={`../boards?b=${b}`} relative="path" className="own">{def.boards[b].title}<b>{open(b) || ""}</b></Link>)}{more.map((b) => <Link key={b} to={`../boards?b=${b}`} relative="path">{def.boards[b]?.title ?? b}</Link>)}{!!r.tags?.length && <small>{r.tags.map((t) => `#${t}`).join(" ")}</small>}</span>
          </div>
        );
      })}
      {!!connections?.length && <footer className="su-foot">{connections.map((c) => <span key={c.name} className={c.silent ? "hot" : ""}><IconDatabase size={15} stroke={1.8} />{c.name} — {c.silent ? `не отвечает ${ago(c.silent.at, now)}` : c.at ? `ответила ${ago(c.at, now)}` : "мер ещё не было"}, чисел {Object.values(def.numbers).filter((n) => n.from === c.name).length}, вход {c.user}</span>)}</footer>}
    </div>
  );
}
