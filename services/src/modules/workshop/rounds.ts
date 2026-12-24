// Часы мастерской: такт роли, проход по стоящим и срокам, проверки по расписанию, отложенный стук.
import { bySerial, checkLink, errFields, HUMAN, kindOf, machineOf, newId, Refusal, roleKnock, roleOf, termMs, utcWord, WORKSHOP, type WorkshopDef, type WsWhen } from "@sb/protocol";
import { type Bound, handle } from "../../env.ts";
import type { Op } from "../../records.ts";
import { drop, on, set, sync } from "../clock/contract.ts";
import { applied, asking, cut, full, holderName, idOf, LINE, NAME, OPEN, ours, parse, paused, type Place, placeIn, placeOf, quietly, running, type Shop, shopOf, shopOfTicket, STAND, type Stored, watched, WHEN } from "./base.ts";
import { own } from "./errands.ts";
import { crew, errandsOf } from "./hands.ts";
import { about, lacks, ran, told } from "./links.ts";
import { nudge } from "./stand.ts";
import { standings } from "./standing.ts";
import { change, closing } from "./ticket.ts";
import { awoke, type Knock, knocked, leftover, pauseDue, type PauseTerm, rouse, tick } from "./wake.ts";

/** Вид правила часов: такт расписания роли. */
const TICK = "workshop.tick";
/** Вид правила часов: отложенный стук. Имя вида в хранилище часов прежнее: под ним стоят ждущие таймеры. */
const KNOCK = "workshop.kick";
/** Правила часов тактов проекта: по правилу на роль с расписанием. */
const tickTimers = (project: string) => `${NAME}/${project}/tick/`;
/** Проход проверки проекта с расписанием: открытые тикеты со ссылкой на неё спрашиваются её командой. */
const CHECK = "workshop.check";
const checkTimers = (project: string) => `${NAME}/${project}/check/`;

/** Час паузы: о нём говорят той, что его назвала. Сам срок — в записях мастерской. */
const PAUSE = "workshop.pause";
const pauseTimer = (project: string) => `${NAME}/${project}/pause`;
export async function pauseTill(p: Place, t: PauseTerm): Promise<void> {
  await p.d.run("INSERT INTO pauseterm (one, at, text, who) VALUES (1, ?1, ?2, ?3) ON CONFLICT (one) DO UPDATE SET at = ?1, text = ?2, who = ?3", t.at, t.text, t.who);
  await set(p.env, p.fleet, { id: pauseTimer(p.project), kind: PAUSE, at: t.at, input: { project: p.project } });
}
export async function pauseOver(p: Place): Promise<void> {
  await p.d.run("DELETE FROM pauseterm");
  await drop(p.env, p.fleet, { id: pauseTimer(p.project) });
}
// час паузы пришёл: слышит поставивший, один раз; саму паузу система не снимает — она могла поставить её ради работы, которая ещё идёт
on(PAUSE, async (env, fleet, input, w) => {
  const { project } = input as { project: string }, p = placeOf(env, w, fleet, project), term = await p.d.first<PauseTerm>("SELECT at, text, who FROM pauseterm");
  const def = term && (await quietly(env, w, fleet, project, "срок паузы не дошёл"))?.def;
  if (def) await pauseDue(shopOf(p, def), term);
});

/** Правила часов по определению: такт на роль с расписанием, проход на проверку с расписанием */
export async function scheduled(p: Place, def: WorkshopDef, now: number): Promise<void> {
  const terms = <T extends { every?: string }>(of: [string, T | undefined][], input: (name: string) => object) => new Map(of.flatMap(([name, x]) => (x?.every ? [[name, { every: termMs(x.every), input: { project: p.project, ...input(name) } }] as const] : [])));
  await sync(p.env, p.fleet, TICK, tickTimers(p.project), terms(Object.entries(def.roles).map(([role, r]) => [role, r.wake]), (role) => ({ role })), now);
  await sync(p.env, p.fleet, CHECK, checkTimers(p.project), terms(Object.entries(def.checks), (check) => ({ check })), now);
  await watched(p);
}

on(TICK, async (env, fleet, input, w) => {
  const { project, role } = input as { project: string; role: string };
  const def = (await running(env, w, fleet, project, "такт роли не прошёл", { role }))?.def;
  if (!def) return;
  if (!def.roles[role]) return w.log.warn("роли такта нет в определении мастерской", { module: NAME, fleet, project, role });
  const p = placeOf(env, w, fleet, project);
  await tick(shopOf(p, def, await crew(p)), role);
});

/** Срок тикета пришёл — в час или раньше, по команде: строка в тикет, срок снят, держатель разбужен. self — тикет себе: о нём говорят и на паузе. Ответ — прошла ли правка. */
async function came(sh: Shop, t: Stored, text: string, self: boolean): Promise<boolean> {
  if (!(await change(sh, t, { kind: "term", by: WORKSHOP, source: "term", lines: [{ text, sys: self ? LINE.told : LINE.service }], term: null, mine: self }))) return false;
  if (self) await awoke(sh, t, WORKSHOP, text);
  return true;
}
// проход мастерской: сроки, чей час пришёл, потом — о стоящих. Мастерская на паузе — тишина: накопленное скажет первый проход после неё. Кроме
// тикетов себе: ждать поставила сессия, а не мастерская
on(STAND, async (env, fleet, input, w) => {
  const { project } = input as { project: string }, def = (await quietly(env, w, fleet, project, "проход мастерской не прошёл"))?.def;
  if (!def) return;
  const p = placeOf(env, w, fleet, project), rest = await paused(p.d);
  await pass(p, def, w.now, !!rest);
  // последним: молчащая машина держит запрос до самого предела прохода
  if (!rest) await leftover(shopOf(p, def));
});
async function pass(p: Place, def: WorkshopDef, now: number, rest: boolean): Promise<void> {
  const { project } = p, errands = await errandsOf(p.d), self = (n: number) => own(errands.get(n)), due = (await p.d.all<Stored & { due: string; till: number; asker: string | null }>("SELECT t.*, x.text AS due, x.at AS till, q.asker FROM terms x JOIN tickets t ON t.n = x.n LEFT JOIN questions q ON q.n = x.n WHERE x.at <= ? ORDER BY x.at", now)).filter((t) => !rest || self(t.n));
  if (!due.length && (rest || !(await p.d.first(`SELECT n FROM tickets WHERE ${OPEN} LIMIT 1`)))) return;
  // держатель ушёл — тикет свободен, срок снят вместе с ним: прочитанный до этого он не пройдёт
  const sessions = await crew(p), sh = shopOf(p, def, sessions);
  for (const { due: or, till, asker, ...t } of due) {
    // час вопроса вышел: человек не возразил — так и сделано
    if (asking(def, t, { asker, term: till })) {
      const end = closing("dropped", `возражений нет до ${utcWord(till)}`), who = bySerial(sessions, asker), so = who ? `так и сделано: ${or}` : `спросившей уже нет, делать некому: ${or}`;
      await change(sh, t, { ...end, lines: [{ text: so, ...(who ? { sys: LINE.words, by: who.callsign } : { sys: LINE.service }) }, ...end.lines], closed: `${end.closed} — ${so}`, by: WORKSHOP, source: "term" });
      continue;
    }
    // строка в тикет и побудка держателю; у свободного — роли-хозяину доски
    const text = `срок пришёл: ${or}`, owner = def.boards[t.board]?.owner;
    if (!(await came(sh, t, text, self(t.n)))) continue;
    if (t.state === "free" && owner && owner !== HUMAN) await rouse(sh, owner, "term", `— у свободного ${idOf(project, t.n)} «${t.title}» ${text}`);
  }
  if (rest) return;
  const { open, waits, stand } = await standings(p, def, sessions, errands, now);
  await nudge(sh, open.flatMap((t) => { const { stands, limit, behind, steps } = stand.get(t.n)!; return stands === undefined ? [] : [{ t, stands, limit: limit!, waits: waits.get(t.n)!.waits, chain: behind, steps: steps!, asker: errands.get(t.n)?.asker }]; }), now);
}

// проход проверки с расписанием: без модели. Каждый открытый тикет со ссылкой на проверку спрашивается её командой. «Рано» — запись ответа,
// ни строки, ни побудки: ждать игру — дело системы. «Да» — тикет закрыт «сделано» с фактом проверки, если больше ничего не ждёт. «Нет» сразу
// после «рано» — круг: строка службы в тикет и одна побудка держателю; сбой запуска между ними ответом не считается; «нет» за «нет» — молча:
// момент правки знает скрипт, после неё он отвечает «рано». Чисел, порогов и отыгрыша система не хранит — их держит скрипт проекта по номеру тикета
on(CHECK, async (env, fleet, input, w) => {
  const { project, check } = input as { project: string; check: string };
  const def = (await running(env, w, fleet, project, "проход проверки не прошёл", { check }))?.def, c = def?.checks[check];
  if (!def) return;
  if (!c?.every) return w.log.warn("проверки с расписанием нет в определении мастерской", { module: NAME, fleet, project, check });
  const p = placeOf(env, w, fleet, project), { d, trace } = p, link = checkLink(check);
  const open = await d.all<Stored>(`SELECT * FROM tickets WHERE ${OPEN} AND EXISTS (SELECT 1 FROM json_each(tickets.links) WHERE value = ?) ORDER BY n`, link);
  if (!open.length) return;
  const sessions = await crew(p), sh = shopOf(p, def, sessions);
  for (const t of open) {
    const id = idOf(project, t.n), r = await ran(w, fleet, trace, about(c, project, t.n, t.holder ? holderName(t.holder, sessions) : ""));
    const was = await d.first<{ word: string; rounds: number }>("SELECT word, rounds FROM answers WHERE n = ? AND name = ?", t.n, check);
    // незапущенная проверка не ответила: «рано» до неё остаётся последним ответом
    const early = was?.word === "early" || was?.word === "lost";
    const word = "why" in r ? (early ? "lost" : "failed") : r.word === "pass" ? "yes" : r.word === "early" ? "early" : "no";
    const text = cut("why" in r ? r.why : r.out[0] ?? (r.word === "fail" ? r.end : ""));
    const round = word === "no" && early, rounds = (was?.rounds ?? 0) + (round ? 1 : 0), { now } = w;
    const answer: Op = ["INSERT INTO answers (n, name, word, text, at, rounds) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT (n, name) DO UPDATE SET at = CASE WHEN word = ?3 AND text = ?4 THEN at ELSE ?5 END, word = ?3, text = ?4, rounds = ?6", t.n, check, word, text, now, rounds];
    if ("why" in r) w.log.warn("проверка тикета не запущена", { module: NAME, fleet, project, check, ticket: id, why: r.why });
    if (word === "yes") {
      // «да» закрывает, когда тикету больше ничего не хватает
      if ((await lacks(sh, [t], (l) => l === link)).get(t.n)!.length) { await d.batch([answer]); continue; }
      const fact = `проверка «${c.title}» прошла${text ? `: ${text}` : ""}`;
      // тикет сменился, пока шла команда: следующий проход спросит снова
      await change(sh, t, { ...closing("done", fact, fact, "check"), by: WORKSHOP, source: "check", data: { way: "check", check }, also: ([passed, ...mark]) => [[`DELETE FROM answers WHERE n = ? AND ${passed}`, t.n, ...mark]] });
      continue;
    }
    if (!round) { await d.batch([answer]); continue; }
    const line = `круг ${rounds} не держит${text ? `: ${text}` : ""}`;
    // как закрытие: строка, счёт круга и побудка — только если тикет не менялся, пока шла команда (отдан, взят другим, ссылка снята);
    // сменился — ничего не пишется, прежний ответ «рано» на месте: следующий проход спросит снова
    // круг — событие истории: по нему считается, сколько правок мера назвала «не держит»
    await change(sh, t, {
      kind: "round", by: WORKSHOP, source: "check", lines: [{ text: line, sys: LINE.service }], data: { check, round: rounds, text },
      also: ([passed, ...mark]) => [[`INSERT INTO answers (n, name, word, text, at, rounds) SELECT ?, ?, ?, ?, ?, ? WHERE ${passed} ON CONFLICT (n, name) DO UPDATE SET word = excluded.word, text = excluded.text, at = excluded.at, rounds = excluded.rounds`, t.n, check, word, text, now, rounds, ...mark]],
    });
  }
});

// команда срока: идёт на машине держателя, в его папке. «Рано» — молча, спросят снова; «да» и сломанная — час пришёл раньше: та же правка и та же
// побудка, что у прохода в свой час. Срок снят, заменён или тикет сменил держателя — строки нет, правило уходит само
on(WHEN, async (env, fleet, input, w) => {
  const { project, n } = input as { project: string; n: number }, def = (await quietly(env, w, fleet, project, "команда срока не прошла", { ticket: n }))?.def;
  if (!def) return;
  const sh = shopOf(placeOf(env, w, fleet, project), def), x = await sh.d.first<Stored & { due: string; json: string; self: number }>("SELECT t.*, x.text AS due, c.json, EXISTS (SELECT 1 FROM errands e WHERE e.n = t.n AND e.passes = 0) AS self FROM conds c JOIN terms x ON x.n = c.n JOIN tickets t ON t.n = c.n WHERE c.n = ?", n);
  if (!x) return drop(env, fleet, { id: w.id });
  const { due, json, self, ...t } = x, row = bySerial(await sh.sessions(), t.holder);
  if (!row || (!self && (await paused(sh.d)))) return;
  const r = await ran(w, fleet, sh.trace, { ...(JSON.parse(json) as WsWhen), at: `@${machineOf(row.callsign)}`, cwd: row.spec.cwd });
  if ("why" in r) return w.log.warn("команда срока не запущена", { module: NAME, fleet, project, ticket: idOf(project, n), why: r.why });
  if (r.word === "early") return;
  const out = r.word === "pass" ? told(r.out) : [r.end, told(r.out)].filter(Boolean).join(": ");
  await came(sh, t, `условие ${r.word === "pass" ? "выполнено" : "сломано"}: ${due}${out ? ` — ${out}` : ""}`, !!self);
});

// отложенный стук дождался срока; роли уже нет или машина отказала — строка журнала
on(KNOCK, async (env, fleet, input, w) => {
  const k = input as Knock, def = (await quietly(env, w, fleet, k.project, "отложенный стук не дошёл", { role: k.role }))?.def;
  if (!def) return;
  const sh = shopOf(placeOf(env, w, fleet, k.project), def);
  await knocked(sh, k, true).catch((e: unknown) => w.log.warn("отложенный стук не дошёл", { module: NAME, fleet, project: k.project, role: k.role, ...errFields(e) }));
});

export const knockHandlers: Bound[] = [
  handle(roleKnock, async (said, ctx) => {
    const project = await shopOfTicket(ctx, said.project, said.ticket), i = { ...said, ...(said.ticket !== undefined ? { ticket: full(project, said.ticket) } : {}) };
    const { def } = await applied(ctx.env, ctx.fleet, project);
    const me = kindOf(ctx.who.addr) === "session" ? ctx.who.addr : ctx.who.person, sh = shopOf(placeIn(ctx, project), def), { d } = sh, row = (await sh.sessions()).find((s) => s.callsign === me);
    // без названной роли стук идёт себе: работнику роли — через его роль; сессии проекта вне ролей — только отложенный: «разбуди меня»
    const role = i.role ?? roleOf(def.roles, me);
    if (!role && (i.in === undefined || !ours(project, row)))
      throw new Refusal("bad_input", "назовите роль: role; без неё стук идёт себе: работнику роли — сразу или в срок, сессии проекта вне ролей — только в срок (in)");
    if (role && !def.roles[role]) throw new Refusal("no_role", `роли ${role} нет в определении мастерской; есть: ${Object.keys(def.roles).join(", ") || "ролей нет"}`);
    if (i.ticket !== undefined) {
      const t = parse(i.ticket);
      if (t.project !== project || !(await d.first("SELECT n FROM tickets WHERE n = ?", t.n))) throw new Refusal("no_ticket", `тикета ${i.ticket} нет`);
    }
    const knock: Knock = { project, ...(role ? { role } : {}), by: me, text: i.text, ...(i.ticket ? { ticket: i.ticket } : {}), ...(i.role === undefined ? { to: me, ...(row?.serial ? { serial: row.serial } : {}) } : {}) };
    if (i.in !== undefined) {
      if (i.ticket !== undefined && i.role === undefined) throw new Refusal("bad_input", `срок тикета — в самом тикете: board_do {do: "add", ticket: "${i.ticket}", in, or}`);
      const at = Date.now() + termMs(i.in), k = newId("k");
      await set(ctx.env, ctx.fleet, { id: `${NAME}/${project}/knock/${k}`, kind: KNOCK, at, input: knock });
      await watched(sh);
      return { at };
    }
    return { to: await knocked(sh, knock) };
  }),
];
