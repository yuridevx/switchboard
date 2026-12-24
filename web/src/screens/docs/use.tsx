// «Чем пользуются люди»: обзор по фичам проекта и раздел у самой записи фичи. Считает служба, экран только показывает.
import { sayWord, useGet, type UseRow } from "@sb/protocol";
import { IconDeviceMobile } from "@tabler/icons-react";
import type { CSSProperties } from "react";
import { Failed, useCall } from "../../common.tsx";
import { shortPerson } from "../../lib/names.tsx";
import { ago, num, plural } from "../../lib/time.ts";
import { useFleet } from "../../store/fleet.ts";
import { Part, useDocs } from "./shared.tsx";

const many = (n: number, one: string, few: string, lot: string) => `${num(n)} ${plural(n, one, few, lot)}`;
const times = (n: number) => many(n, "раз", "раза", "раз"), daysWord = (n: number) => many(n, "день", "дня", "дней");
/** Чем отказывал флот: частое — первым. */
const said = (r: UseRow) => { const l = Object.entries(r.words ?? {}).sort((a, b) => b[1] - a[1]); return l.length ? `: ${l.map(([w, n]) => `«${sayWord(w)}»${l.length > 1 ? ` ${num(n)}` : ""}`).join(", ")}` : ""; };
/** Где споткнулись — словами: только то, что было; у записи фичи — и чем отказано. */
const stumbles = (r: UseRow, why?: boolean) => [
  r.refused && `${many(r.refused, "отказ", "отказа", "отказов")}${why ? said(r) : ""}`, r.again && many(r.again, "повтор", "повтора", "повторов"),
  r.slow && many(r.slow, "долгое ожидание", "долгих ожидания", "долгих ожиданий"), r.left && `бросили ${times(r.left)}`,
].filter(Boolean).join(" · ");
/** Не админ видит только свои действия: «никто» о чужих было бы неправдой. */
const useAll = () => useFleet((f) => !!f.you?.admin);
const Phone = () => <IconDeviceMobile size={13} stroke={1.7} role="img" aria-label="с телефона" />;

/** Раздел записи фичи: кто, сколько раз и в скольких днях, где споткнулись. Счёта ещё нет или запись не о фиче — нет и раздела. */
export function Used({ id }: { id: string }) {
  // без счёта строки просто нет: полосе отказов о нём говорить на каждой записи незачем
  const { data } = useCall(useGet, {}, { quiet: true }), all = useAll(), r = data?.rows.find((x) => x.page === id);
  if (!data?.of || !r) return null;
  return (
    <Part title="Кто пользуется">
      <ul data-use-line={id}>
        {r.people.map((p) => <li key={p.person}><b>{shortPerson(p.person)}</b> {times(p.n)}, {daysWord(p.days)} из {data.of}{p.phone > 0 && <> <Phone />{num(p.phone)}</>}</li>)}
        {!r.people.length && <li>{all ? "никто" : "вы — ни разу"} за {daysWord(data.of)}</li>}
        {r.stuck > 0 && <li className={r.sign === "stuck" ? "bad" : undefined}>{stumbles(r, true)}{r.stuckAt !== undefined && ` · последний раз ${ago(r.stuckAt)}`}</li>}
      </ul>
    </Part>
  );
}

const GROUPS = [["stuck", "Спотыкаются", "Спотыкаетесь"], ["none", "Никто", "Вы — ни разу"], ["ok", "Пользуются", "Пользуетесь"], ["keep", "Держим, хоть и редко", "Держим, хоть и редко"]] as const;
/** Тег записи: человек решил беречь фичу, даже если ею не пользуются. */
const KEEP = "держим";

/** Обзор: сначала где спотыкаются, потом чего никто не трогал, потом остальное — по дням. Столбец на человека: полоска — дни из всех, за которые есть счёт. */
export function UsePage() {
  const t = useDocs(), q = useCall(useGet, {}), all = useAll();
  if (q.error) return <Failed error={q.error} retry={() => void q.refetch()} />;
  if (!q.data) return <div className="hole" />;
  const { of } = q.data;
  if (!of) return <div className="hole">Действий пока не записано</div>;
  const rows = q.data.rows.map((r) => { const doc = t.rows.find((d) => d.id === r.page); return { ...r, title: doc?.title ?? r.page, here: !!doc, group: r.sign === "none" && doc?.tags?.includes(KEEP) ? "keep" as const : r.sign, days: Math.max(0, ...r.people.map((p) => p.days)) }; });
  const total = new Map<string, number>();
  for (const p of rows.flatMap((r) => r.people)) total.set(p.person, (total.get(p.person) ?? 0) + p.days);
  const people = [...total.keys()].sort((a, b) => total.get(b)! - total.get(a)!);
  return (
    <div className="scroll tuses" style={{ "--people": people.length } as CSSProperties}>
      {/* в первые дни «никто» значит немногое: за сколько счёт — раньше всего остального */}
      <p className="uspan">за {daysWord(of)}</p>
      {GROUPS.map(([group, word, own]) => {
        const list = rows.filter((r) => r.group === group).sort((a, b) => (group === "stuck" ? b.stuck - a.stuck : b.days - a.days)), among = list.filter((r) => r.here).map((r) => r.page);
        if (!list.length) return null;
        // записи фичи в проекте нет — имя видно, а открыть нечего
        const open = (r: (typeof list)[number]) => ({ type: "button" as const, "data-page": r.page, disabled: !r.here, onClick: () => t.toPage(r.page, among) });
        return (
          <section key={group} data-sign={group}>
            <h3>{all ? word : own} <span>{list.length}</span></h3>
            {group === "none" || group === "keep" ? <div className="tnobody">{list.map((r) => <button key={r.page} {...open(r)}>{r.title}</button>)}</div> : (
              <div>
                <div className="uhead"><span />{people.map((p) => <span key={p}>{shortPerson(p)}</span>)}<span /></div>
                {list.map((r) => (
                  <button key={r.page} className="urow" {...open(r)}>
                    <b>{r.title}</b>
                    {people.map((p) => {
                      const u = r.people.find((x) => x.person === p);
                      return u ? <span key={p} className="ucell" data-who={shortPerson(p)} title={`${times(u.n)}, ${daysWord(u.days)} из ${of}${u.phone ? `, с телефона ${num(u.phone)}` : ""}`}><i><i style={{ width: `${(u.days / of) * 100}%` }} /></i>{num(u.n)}{u.phone > 0 && <Phone />}</span> : <span key={p} className="ucell no">—</span>;
                    })}
                    <span className={`ustuck${group === "stuck" ? " bad" : ""}`}>{stumbles(r)}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
