// Числа книги у мастерской: что следует из снимка. Число перешло из цели вне цели — пост по ключу числа на его доску: один тикет на уход. Пока число вне цели, тикет не
// трогается: значение сейчас — в снимке. Число в цели — открытые тикеты со ссылкой на него закрываются «сделано» с фактом «число в цели».
// У числа есть выдержка (hold) — вернулось оно, когда пробыло в цели столько подряд. До того оно не возвращалось: ушло снова — тот же
// уход, ни строки «повтор», ни побудки. Снимок вне цели, «рано» и смена цели начинают отсчёт заново; мера не ответила — отсчёт идёт.
// Число — условие побудки роли, которая назвала его в своих будильниках: на том же переходе роль будят, в сводке — название, значение,
// цель и ответ меры; пока число вне цели, проход кладёт роли строку к её следующей побудке и сам не будит. Отдельного вида «условие» нет.
import { BOOK, numberLink, roleSessions, termMs, type WorkshopDef } from "@sb/protocol";
import type { Env, Outside } from "../../env.ts";
import type { Op } from "../../records.ts";
import { type About, type Counted, type Numbers, shots } from "../work/contract.ts";
import { applied, cut, db, running } from "./base.ts";
import { byLink, lined, numberHolds, numberSaid, post, settle } from "./events.ts";
import { MEASURES } from "./measures.ts";

/** Сколько знаков ответа меры идёт в строку сводки роли. */
const SAID_MAX = 300;
const shown = (v: number) => String(Number(v.toPrecision(6)));

/** Числа проекта — книге метрик. live — проходу меры: мастерская на паузе или её определение прежней формы — null. */
export async function numbers(env: Env, w: Outside, fleet: string, project: string, live: boolean): Promise<Numbers | null> {
  const a = live ? await running(env, w, fleet, project, "проход числа не прошёл") : await applied(env, fleet, project), d = db(env, fleet, project);
  if (!a) return null;
  const { def, row } = a;
  return {
    def, sha: row?.sha, workers: Object.entries(def.roles).flatMap(([role, r]) => roleSessions(role, r)), measure: (name) => MEASURES[name],
    counted: (n, store) => counted(env, w, fleet, project, def, n, store),
    async early(name) {
      if (!(await d.all("UPDATE holds SET since = NULL WHERE name = ? RETURNING name", name)).length) return;
      await numberHolds(env, w, fleet, project, numberLink(name));
    },
    async about() {
      const [open, held] = await Promise.all([byLink(env, w, fleet, project, numberLink("")), d.all<{ name: string; since: number | null }>("SELECT name, since FROM holds")]);
      return new Map(Object.entries(def.numbers).map(([name, x]): [string, About] => {
        const t = open.find((o) => o.links.includes(numberLink(name))), since = held.find((h) => h.name === name)?.since;
        return [name, { ...(x.hold && since != null ? { holds: since + termMs(x.hold) } : {}), ...(t ? { ticket: t.id, ...(t.holder ? { holder: t.holder } : {}) } : {}) }];
      }));
    },
  };
}

/** Снимок числа: переход через цель — тикет и побудка, возврат — закрытие. Снимок (store) пишется последним: не легли — он прежний, следующий проход повторит переход. */
async function counted(env: Env, w: Outside, fleet: string, project: string, def: WorkshopDef, { name, was, value, out, raw, now }: Counted, store: () => Promise<unknown>): Promise<{ crossed: boolean; data: Record<string, unknown> }> {
  const x = def.numbers[name]!, d = db(env, fleet, project), link = numberLink(name), hold = await d.first<{ since: number | null }>("SELECT since FROM holds WHERE name = ?", name), away = !!was?.out || !!hold;
  const goal = (await d.first<{ goal: string }>("SELECT goal FROM goals WHERE name = ?", name))?.goal, moved = goal !== undefined && goal !== x.goal;
  // в цели подряд с этого часа; till — раньше него число не вернулось
  const since = out || !away ? undefined : (moved ? undefined : hold?.since) ?? now, end = since === undefined || !x.hold ? undefined : since + termMs(x.hold), till = end !== undefined && end > now ? end : undefined;
  const still = out || till !== undefined, words = `${shown(value)} при цели ${x.goal}`;
  let ticket: string | undefined;
  if (out && !away && x.board)
    ticket = (await post(env, w, fleet, project, link, {
      by: BOOK, board: x.board, links: [link], title: `${x.title}: вне цели ${x.goal}`, // без значения: заголовок живёт дольше снимка, нынешнее скажет книга
      gist: `Число книги метрик ушло от цели. Хозяин числа — роль «${def.roles[x.owner]?.title ?? x.owner}».`,
      ready: `число в цели: ${x.goal}`, line: `ушло от цели: ${words}`, machine: raw,
    })).id;
  // условие побудки: на переходе роль будят, дальше — строка к её следующей побудке; в цели — строка снята
  const woken = out ? await numberSaid(env, w, fleet, project, name, { line: `— число «${x.title}» ${away ? "вне цели" : "ушло от цели"}: ${words} · ответ меры: ${cut(raw, SAID_MAX)}`, wake: !away })
    : was?.out ? await numberSaid(env, w, fleet, project, name, {}) : [];
  // цель сменили в определении: строка в открытые тикеты числа. Этот проход их не закрывает — закрывает число, а не правка цели
  if (moved) await lined(env, w, fleet, project, BOOK, { link, line: `цель сменена: ${goal} → ${x.goal}` });
  // «было» тикета — снимок, при котором легла ссылка: между проходами он один, и первый проход после неё его ещё видит; у тикета, который
  // завели сейчас, — нынешнее значение
  const tied = (await byLink(env, w, fleet, project, link)).filter((t) => t.links.includes(link)).map((t) => t.id);
  if (tied.length) await d.batch(tied.map((id): Op => ["INSERT INTO befores (name, ticket, value) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", name, id, id === ticket ? value : was?.value ?? null]));
  const before = new Map((await d.all<{ ticket: string; value: number }>("SELECT ticket, value FROM befores WHERE name = ? AND value IS NOT NULL", name)).map((b) => [b.ticket, `${shown(b.value)} → `]));
  // тикет с несколькими числами закрыт, когда вернулись все: число вне цели, число без снимка и то, что ещё держится, его держат
  const waits = new Set((await d.all<{ name: string }>("SELECT name FROM holds")).map((h) => h.name)), all = await shots(env, fleet, project), held = Object.keys(def.numbers).filter((n) => { const s = all.get(n); return n !== name && (s?.value === undefined || !!s.out || waits.has(n)); }).map(numberLink);
  const closed = still || moved ? [] : await settle(env, w, fleet, project, BOOK, { link, line: (id) => `число в цели: ${before.get(id) ?? ""}${words}`, fact: (id) => `число в цели: ${x.title} — ${before.get(id) ?? ""}${words}`, source: "book", held });
  if (x.hold) await numberHolds(env, w, fleet, project, link, till);
  await d.batch([
    ["INSERT INTO goals (name, goal) VALUES (?1, ?2) ON CONFLICT (name) DO UPDATE SET goal = ?2", name, x.goal],
    till === undefined ? ["DELETE FROM holds WHERE name = ?", name] : ["INSERT INTO holds (name, since) VALUES (?1, ?2) ON CONFLICT (name) DO UPDATE SET since = ?2", name, since!],
    ["DELETE FROM befores WHERE name = ? AND ticket NOT IN (SELECT value FROM json_each(?))", name, JSON.stringify(tied.filter((id) => !closed.includes(id)))],
  ]);
  await store();
  return { crossed: still !== away, data: { ...(ticket ? { ticket } : {}), ...(closed.length ? { closed } : {}), ...(woken.length ? { woken } : {}) } };
}
/** Числа убраны из определения — уходит и то, что мастерская о них помнила. */
export const forget = (names: string[]): Op[] => ["goals", "befores", "holds"].map((t): Op => [`DELETE FROM ${t} WHERE name NOT IN (SELECT value FROM json_each(?))`, JSON.stringify(names)]);
