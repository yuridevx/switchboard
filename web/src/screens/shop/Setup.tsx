// «Устройство»: кто за что отвечает — путём работы. Слева — что будит роль, посередине — роль и её сессии, справа — доски, которые она держит. Меняют словом.
import { type BookConnection, type OutputOf, peopleList, termMs, type WorkshopDef, type workshopGet } from "@sb/protocol";
import { IconBolt, IconClock, IconDatabase, IconFileText, IconGitPullRequest, IconWebhook } from "@tabler/icons-react";
import { Link } from "react-router";
import { useCall } from "../../common.tsx";
import { ModelIcon } from "../../lib/ModelIcon.tsx";
import { rootOf } from "../../lib/roots.ts";
import { StateMark } from "../../lib/state.tsx";
import { ago, back, count, day, duration, hhmm } from "../../lib/time.ts";
import { useFleet } from "../../store/fleet.ts";
import type { Hand } from "./hands.ts";
import type { Shop } from "./model.ts";
import { Safe } from "./Safe.tsx";
import { nameOf } from "./words.ts";

/** Сколько чисел встаёт именами: дальше — счётом. */
const NUMS = 3;
/** Что будит роль: каждое — значком и словом; число — именем, оно же ведёт к нему. */
function Wakes({ def, w }: { def: WorkshopDef; w?: WorkshopDef["roles"][string]["wake"] }) {
  const all = [
    w?.every && [IconClock, `раз в ${duration(termMs(w.every))}`], w?.pr && [IconGitPullRequest, "запрос слит"], w?.hook && [IconWebhook, "событие снаружи"], w?.work?.length && [IconFileText, w.work.some((x) => x.when === "site") ? "запись или страница" : "запись памяти"],
  ].filter(Boolean) as Array<[typeof IconClock, string]>, nums = w?.numbers ?? [], name = (n: string) => def.numbers[n]?.title ?? n, more = nums.length > NUMS ? nums.slice(NUMS - 1) : [];
  return (
    <span className="su-wake">
      {all.map(([I, text]) => <span key={text}><I size={15} stroke={1.8} /><span className="trunc">{text}</span></span>)}
      {nums.slice(0, nums.length - more.length).map((n) => <Link key={n} to={`../numbers?n=${n}`} relative="path" title={name(n)}><IconBolt size={15} stroke={1.8} /><span className="trunc">{name(n)}</span></Link>)}
      {more.length > 0 && <Link to="../numbers" relative="path" title={more.map(name).join("\n")}><IconBolt size={15} stroke={1.8} /><span>и ещё {count(more.length, "число", "числа", "чисел")}</span></Link>}
      {!all.length && !nums.length && <span>только стук</span>}
    </span>
  );
}

/** Кому сказать: корневая сессия проекта. */
function Tell({ project }: { project: string }) {
  const p = useCall(peopleList, {}).data?.projects.find((x) => x.id === project), c = useFleet((f) => rootOf(Object.values(f.sessions), p)?.callsign);
  return c ? <> — <Link to={`/work/${c}`} data-session={c}>скажите {nameOf(c)}</Link></> : null;
}

export function Setup({ a, s, hands, connections, now, project }: { a?: OutputOf<typeof workshopGet>; project: string; s: Shop; hands: Hand[]; connections?: BookConnection[]; now?: number }) {
  if (!a) return <><Safe project={project} now={now} /><p className="bd-none">Своего определения нет — работает одна доска «Задачи»</p></>;
  const { def } = a, open = (b: string) => s.open.filter((x) => x.t.board === b).length, owner = (name: string) => Object.values(def.boards).some((b) => b.owner === name);
  const roles = Object.entries(def.roles).sort(([x], [y]) => Number(owner(y)) - Number(owner(x)));
  return (
    <div className="su">
      <Safe project={project} now={now} />
      <header className="su-top"><b>{count(roles.length, "роль", "роли", "ролей")}</b><span>меняют словом<Tell project={project} /></span><span>действует с {day(a.at)} {hhmm(a.at)}</span>{def.persist && <span>непрерывный режим — свой текст</span>}</header>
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
      {!!connections?.length && <footer className="su-foot">{connections.map((c) => <span key={c.name} className={c.silent ? "hot" : ""}><IconDatabase size={15} stroke={1.8} />{c.name} — {c.silent ? `не отвечает ${ago(c.silent.at, now)}` : c.at ? `ответила ${back(c.at, now)}` : "мер ещё не было"}, чисел {Object.values(def.numbers).filter((n) => n.from === c.name).length}, вход {c.user}</span>)}</footer>}
    </div>
  );
}
