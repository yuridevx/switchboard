// «Чем пользуются люди»: обзор по фичам проекта и та же строка в самой записи фичи. Считает служба, экран только показывает.
import { useGet, type UseRow } from "@sb/protocol";
import { IconDeviceMobile } from "@tabler/icons-react";
import { Failed, useCall } from "../../common.tsx";
import { ago } from "../../lib/time.ts";
import { useDocs } from "./shared.tsx";

const DAYS = 30;
const useRows = () => { const t = useDocs(); return useCall(useGet, { project: t.project, days: DAYS }); };
const who = (p: string) => p.slice(1).split("@")[0]!;
/** «1 раз, 2 раза, 5 раз» и подобное. */
const many = (n: number, one: string, few: string, lot: string) => `${n.toLocaleString("ru")} ${n % 10 === 1 && n % 100 !== 11 ? one : n % 10 > 1 && n % 10 < 5 && (n % 100 < 12 || n % 100 > 14) ? few : lot}`;
/** Где споткнулись — словами: только то, что было. */
const stumbles = (r: Omit<UseRow, "sign">) => [
  r.refused && many(r.refused, "отказ", "отказа", "отказов"), r.again && many(r.again, "повтор", "повтора", "повторов"),
  r.slow && many(r.slow, "долгое ожидание", "долгих ожидания", "долгих ожиданий"), r.left && many(r.left, "раз бросили", "раза бросили", "раз бросили"),
].filter(Boolean).join(" · ");

/** Строка в записи фичи: кто, сколько раз и в скольких днях из тридцати, где споткнулись. */
export function UseLine({ id }: { id: string }) {
  const r = useRows().data?.rows.find((x) => x.page === id);
  if (!r) return null;
  return (
    <div className="tuse" data-use-line={id}>
      {r.people.length ? r.people.map((p) => <span key={p.person}><b>{who(p.person)}</b> {many(p.n, "раз", "раза", "раз")}, {many(p.days, "день", "дня", "дней")} из {r.of}{p.phone > 0 && <><IconDeviceMobile size={13} stroke={1.7} aria-label="с телефона" />{p.phone}</>}</span>)
        : <span>за {many(r.of, "день", "дня", "дней")} никто</span>}
      {r.stuck > 0 && <span className={r.sign === "stuck" ? "bad" : ""}>{stumbles(r)} · последний {ago(r.stuckAt!)}</span>}
    </div>
  );
}

const GROUPS = [["stuck", "Спотыкаются"], ["none", "Никто"], ["ok", "Пользуются"], ["keep", "Держим, хоть и редко"]] as const;
/** Тег записи: человек решил держать фичу, даже если ею не пользуются. */
const KEEP = "держим";

/** Обзор: сначала где спотыкаются, потом чего никто не трогал, потом остальное — по дням. Столбец на человека: полоска — дни из тридцати. */
export function UsePage() {
  const t = useDocs(), q = useRows();
  if (q.error) return <Failed error={q.error} retry={() => void q.refetch()} />;
  const doc = (page: string) => t.rows.find((d) => d.id === page);
  const rows = (q.data?.rows ?? []).map((r) => ({ ...r, title: doc(r.page)?.title ?? r.page, sign: r.sign === "none" && doc(r.page)?.tags?.includes(KEEP) ? "keep" as const : r.sign })), people = [...new Set(rows.flatMap((r) => r.people.map((p) => p.person)))];
  const total = (p: string) => rows.reduce((n, r) => n + (r.people.find((x) => x.person === p)?.days ?? 0), 0), days = (r: Omit<UseRow, "sign">) => Math.max(0, ...r.people.map((p) => p.days));
  people.sort((a, b) => total(b) - total(a));
  return (
    <div className="scroll tuses" style={{ "--people": people.length } as React.CSSProperties}>
      {GROUPS.map(([sign, word]) => {
        const list = rows.filter((r) => r.sign === sign).sort((a, b) => (sign === "stuck" ? b.stuck - a.stuck : days(b) / b.of - days(a) / a.of));
        if (!list.length) return null;
        return (
          <section key={sign} data-sign={sign}>
            <h3>{word} <span>{list.length}</span></h3>
            {sign === "none" || sign === "keep" ? <div className="tnobody">{list.map((r) => <button key={r.page} type="button" onClick={() => t.toPage(r.page, list.map((x) => x.page))}>{r.title}</button>)}</div> : (
              <div className="utable">
                <div className="uhead"><span />{people.map((p) => <span key={p}>{who(p)}</span>)}<span /></div>
                {list.map((r) => (
                  <button key={r.page} type="button" className="urow" data-page={r.page} onClick={() => t.toPage(r.page, list.map((x) => x.page))}>
                    <b>{r.title}</b>
                    {people.map((p) => { const u = r.people.find((x) => x.person === p); return u ? (
                      <span key={p} className="ucell" data-who={who(p)} title={`${who(p)}: ${many(u.n, "раз", "раза", "раз")}, ${u.days} дней из ${r.of}${u.phone ? `, с телефона ${u.phone}` : ""}`}>
                        <i><i style={{ width: `${Math.max(4, (u.days / r.of) * 100)}%` }} /></i>{u.n.toLocaleString("ru")}{u.phone > 0 && <IconDeviceMobile size={12} stroke={1.7} />}
                      </span>) : <span key={p} className="ucell no" data-who={who(p)}>—</span>; })}
                    <span className={`ustuck${sign === "stuck" ? " bad" : ""}`}>{r.stuck > 0 && stumbles(r)}</span>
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
