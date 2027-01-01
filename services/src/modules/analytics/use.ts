// Чем пользуются люди: действия человека → раз, дней и запинки по фичам. Чистый счёт: строки журнала даёт хозяин истории.
import { USES, type UseBy, type UseKey, type UseRow } from "@sb/protocol";

/** Действие человека из журнала: to — адресат запроса, word — слово отказа, ms — сколько отвечал флот. */
export type Deed = { at: number; person: string; use: UseKey; phone: boolean; ok: boolean; word: string; ms: number; to: string };

const DAY = 86_400_000;
/** Сутки счёта — календарные, UTC: и у дней человека, и у окна, и у «за сколько дней есть записи». Иначе вышло бы «2 дня из 1». */
const dayOf = (at: number): number => Math.floor(at / DAY);
/** Начало окна: сегодня и дни до него — столько суток, сколько спросили. */
export const since = (days: number, now: number): number => (dayOf(now) - days + 1) * DAY;
/** Второй раз за это время — не увидел, что сработало; отказы ближе друг к другу, чем серия, — одна запинка: авария не должна выглядеть привычкой;
 *  после формы ждут действия её фичи, а занялся другим сразу — только взглянул; дольше SLOW — долгое ожидание. */
const AGAIN = 30_000, SERIES = 60_000, LEFT = 10 * 60_000, LOOK = 5_000, SLOW = 3_000;

const lineOf = (k: UseKey) => { const v = USES[k]; return v && (typeof v === "string" ? { page: v } : v as { page: string; again?: true; long?: true }); };
const PAGES = [...new Set((Object.keys(USES) as UseKey[]).flatMap((k) => lineOf(k)?.page ?? []))];

/** Счёт по фичам за окно, которое кончается сейчас (now). «Раз» человека — действия, экраны, нажатия и брошенные формы; доля запинок — только
 *  от действий и брошенных форм: экран открывают, чтобы смотреть. Форма, за которой действие пришло или ещё может прийти, и взгляд на форму своего раза не дают. */
export function countUse(deeds: Deed[], now: number): UseRow[] {
  type Sum = Omit<UseRow, "sign" | "people"> & { tries: number; people: Map<string, UseBy & { on: Set<number> }> };
  const rows = new Map<string, Sum>(PAGES.map((page) => [page, { page, tries: 0, stuck: 0, refused: 0, again: 0, slow: 0, left: 0, people: new Map() }]));
  const all = deeds.filter((d) => lineOf(d.use)).sort((a, b) => a.at - b.at);
  /** последний отказ и последний раз того же действия: чей и о чём — в ключе */
  const refusedAt = new Map<string, number>(), doneAt = new Map<string, number>();
  for (const [n, d] of all.entries()) {
    const line = lineOf(d.use)!, row = rows.get(line.page)!, [kind] = d.use.split(":"), seen = kind === "screen" || kind === "tap", why: ("refused" | "again" | "slow" | "left")[] = [];
    if (kind === "open") {
      const after = all.slice(n + 1).filter((x) => x.person === d.person && x.at - d.at <= LEFT), looked = after[0] && after[0].at - d.at <= LOOK;
      if (looked || now - d.at <= LEFT || after.some((x) => !/^(screen|open|tap):/.test(x.use) && lineOf(x.use)!.page === line.page)) continue;
      why.push("left");
    } else if (!seen) {
      const own = `${d.person} ${d.use}`, same = `${own} ${d.to}`, no = !d.ok && d.word !== "offline", inSeries = d.at - (refusedAt.get(own) ?? -Infinity) <= SERIES;
      if (no) refusedAt.set(own, d.at);
      const repeat = line.again && d.at - (doneAt.get(same) ?? -Infinity) <= AGAIN;
      // не вышло — и повторить: это попытка, а не «не увидел»
      if (d.ok) doneAt.set(same, d.at);
      if (inSeries) continue;
      if (no) why.push("refused");
      if (repeat) why.push("again");
      if (d.ok && !line.long && d.ms > SLOW) why.push("slow");
    }
    const by = row.people.get(d.person) ?? { person: d.person, n: 0, days: 0, phone: 0, last: 0, on: new Set<number>() };
    row.people.set(d.person, by);
    by.n++; by.phone += d.phone ? 1 : 0; by.last = d.at; by.days = by.on.add(dayOf(d.at)).size;
    if (!seen) row.tries++;
    if (!why.length) continue;
    row.stuck++; row.stuckAt = d.at;
    for (const w of why) row[w]++;
    if (why.includes("refused")) (row.words ??= {})[d.word] = (row.words[d.word] ?? 0) + 1;
  }
  return [...rows.values()].map(({ tries, people, ...row }) => ({
    ...row, sign: row.stuck > 1 && row.stuck * 5 >= tries ? "stuck" as const : people.size ? "ok" as const : "none" as const,
    people: [...people.values()].map(({ on: _on, ...by }) => by),
  }));
}
/** За сколько последних суток есть записи: от самой ранней строки окна до сегодня. */
export const daysOf = (deeds: Deed[], now: number): number => (deeds.length ? dayOf(now) - dayOf(deeds.reduce((m, d) => Math.min(m, d.at), now)) + 1 : 0);
