// «Сейф» — первым в «Устройстве»: чего просят и что лежит. Что это, чем пользуются, до какого дня действует; значений нет ни у кого. Меняет и убирает человек здесь же.
import { peopleList, secretList, secretPut, secretRemove, type SecretRow, sessionName, kindOf } from "@sb/protocol";
import { IconChevronRight } from "@tabler/icons-react";
import { Fragment, useState } from "react";
import { act } from "../../api.ts";
import { NONE, useCall } from "../../common.tsx";
import { confirmDanger } from "../../lib/Page.tsx";
import { Seal, SecretAsk } from "../../lib/Secret.tsx";
import { back, day, daysTo } from "../../lib/time.ts";
import "./safe.css";

/** За сколько дней до конца срока он уже заметен. */
const SOON = 14;
/** Кто: сессия — именем, машина — как есть, человек — именем из списка людей. */
const useWho = () => { const people = useCall(peopleList, {}).data?.people ?? NONE; return (by: string) => (kindOf(by) === "session" ? sessionName(by) : people.find((p) => by.endsWith(p.person))?.name ?? by); };
/** До какого дня действует — когда об этом пора думать; дальний срок стоит в раскрытой строке. */
const till = (s: SecretRow, now: number) => { const d = s.until === undefined ? undefined : daysTo(s.until, now); return d === undefined || d > SOON ? undefined : d < 0 ? `истёк ${day(s.until!)}` : `до ${day(s.until!)}`; };

function One({ s, now }: { s: SecretRow; now: number }) {
  const [open, setOpen] = useState(false), [put, setPut] = useState(false), who = useWho(), last = s.used?.[0], soon = till(s, now), projects = useCall(peopleList, {}).data?.projects ?? NONE, nameOf = (id: string) => projects.find((p) => p.id === id)?.name ?? id;
  const drop = () => confirmDanger({ title: `Убрать «${s.about}»?`, confirm: "Убрать", body: s.same ? `Команды проекта перестанут его получать. Сам секрет останется: ${nameOf(s.same.project)}.` : `Значение сотрётся, вернуть его нельзя: понадобится — введёте заново.${s.given?.length ? ` Пропадёт и у тех, кому открыт: ${s.given.map((g) => nameOf(g.project)).join(", ")}.` : ""}`, onConfirm: () => act(secretRemove, { project: s.project, name: s.name }) });
  const take = (g: NonNullable<SecretRow["given"]>[number]) => confirmDanger({ title: `Забрать доступ: ${nameOf(g.project)}?`, confirm: "Забрать", body: "Команды проекта перестанут получать этот секрет. Если он успел где-то осесть, этого мало — смените ключ.", onConfirm: () => act(secretRemove, { project: g.project, name: g.name }) });
  return (
    <div className="safe-one" data-secret={s.name}>
      <button type="button" className="safe-row" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span><b>{s.about}</b><small className="mono">{s.name}</small></span>
        <span className="safe-use">{last ? <><span className="trunc" style={{ display: "block" }}>{who(last.by)} · <span className="mono">{last.run}</span></span><small>{back(last.at, now)}</small></> : <small>{s.no && !s.put ? `не дали · ${day(s.no.at)}` : "ещё не пользовались"}</small>}</span>
        <span className={`safe-when${soon ? " hot" : ""}`}>{soon}</span>
        <IconChevronRight size={16} stroke={1.8} />
      </button>
      {open && (
        <div className="safe-more">
          <dl>
            <dt>переменная</dt><dd className="mono">{Object.keys(s.vars).join(", ")}</dd>
            {s.same ? <><dt>лежит</dt><dd>у проекта {nameOf(s.same.project)}</dd></> : s.put && <><dt>положен</dt><dd>{day(s.put.at)}, {who(s.put.by)}</dd></>}
            {s.given?.map((g) => <Fragment key={g.project + g.name}><dt>открыт</dt><dd className="safe-given"><span>{nameOf(g.project)} · {day(g.at)}, {who(g.by)}</span><button type="button" onClick={() => take(g)}>Забрать</button></dd></Fragment>)}
            {s.until !== undefined && <><dt>действует</dt><dd>до {day(s.until)}</dd></>}
            {s.where && <><dt>берут</dt><dd><a href={s.where} target="_blank" rel="noreferrer">{new URL(s.where).host}</a></dd></>}
          </dl>
          <div className="safe-uses">{s.used?.map((u) => <div key={u.at + u.by} style={{ display: "contents" }}><span>{who(u.by)}</span><span className="mono trunc">{u.run}</span><time>{back(u.at, now)}</time></div>)}</div>
          {put ? <div className="safe-put"><Seal row={s} go={s.put ? "Сменить" : "Положить"} done={() => setPut(false)}><button type="button" onClick={() => setPut(false)}>Отмена</button></Seal></div>
            : <div className="sec-acts">{!s.same ? <button type="button" onClick={() => setPut(true)}>{s.put ? "Сменить" : "Положить"}</button> : !s.put && <button type="button" onClick={() => void act(secretPut, { project: s.project, name: s.name, same: s.same })}>Дать доступ</button>}<button type="button" onClick={drop}>Убрать</button></div>}
        </div>
      )}
    </div>
  );
}

/** Секреты проекта и ждущие просьбы — одно чтение на шапку, «Устройство» и доску вопросов. */
export const useSafe = (project: string) => { const list = useCall(secretList, { project }).data?.secrets ?? NONE; return { list, asks: list.filter((s) => s.ask) }; };

/** Просьбы — теми же карточками, что в ленте. */
export const SafeAsks = ({ project }: { project: string }) => { const { asks } = useSafe(project); return asks.length ? <div className="safe-asks">{asks.map((s) => <SecretAsk key={s.name} row={s} />)}</div> : null; };

export function Safe({ project, now = Date.now() }: { project: string; now?: number }) {
  const { list } = useSafe(project), kept = list.filter((s) => s.put || s.no).sort((a, b) => Number(!!till(b, now)) - Number(!!till(a, now)) || (b.used?.[0]?.at ?? 0) - (a.used?.[0]?.at ?? 0));
  if (!list.length) return null;
  return (
    <section className="safe" id="safe" aria-label="Сейф">
      <h2>Сейф</h2>
      <SafeAsks project={project} />
      {kept.length > 0 && <div className="safe-list">{kept.map((s) => <One key={s.name} s={s} now={now} />)}</div>}
    </section>
  );
}
