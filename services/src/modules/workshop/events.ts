// Что приходит мастерской от соседей по службам и снаружи: пост службы, число книги, запрос на слияние, событие на адрес роли, работа автора.
import { errFields, HUMAN, kindOf, linkOf, prOf, Refusal, roleOf, roleSessions, workFits, WORKSHOP, WORKSHOP_FILE, WorkshopDef, WS_TITLE_MAX } from "@sb/protocol";
import type { Ctx, Env, Outside } from "../../env.ts";
import { ask } from "../../machine.ts";
import { projects, sessionsOf } from "../../project.ts";
import type { PrEvent } from "../github/contract.ts";
import { applied, boardIn, cut, db, deskOf, holderName, idOf, LINE, NAME, OPEN, ownOf, placeOf, quietly, said, shop, type Shop, shopIn, shopOf, type Stored } from "./base.ts";
import { lacks } from "./links.ts";
import { change, closing, type Fresh, keyed, linked, spread } from "./ticket.ts";
import { put, rouse, toHolder } from "./wake.ts";

/** Пост службы по ключу — соседу по службам: тикет на доску от её адреса; пока тикет ключа открыт, событие — строка «повтор N» в нём.
 *  Ответ — номер тикета и счёт событий ключа. Доски нет в определении — отказ no_board. */
export async function post(env: Env, w: Outside, fleet: string, project: string, key: string, f: Fresh): Promise<{ id: string; count: number }> {
  const sh = await shopIn(env, w, fleet, project);
  boardIn(sh, f.board);
  const p = await keyed(sh, key, f, Date.now());
  await spread(sh, p, f.by, f.line ?? f.title);
  return { id: idOf(project, p.t.n), count: p.t.count };
}

/** Закрыть с фактом открытые тикеты, которые несут ссылку link, — соседу по службам: факт называет он (число книги в цели).
 *  Тикет, в который писала роль или человек либо который завела не служба, закрыт «сделано».
 *  Тикет службы без единой их строки — взят он или нет — «ложная тревога»: число вернулось само, сигнал не подтвердился; счёт таких исходов — мера
 *  пользы сторожа.
 *  line и fact — слова о тикете id: строка хронологии и факт. Прежнего держателя — сессию проекта — будит строка о закрытии, источник побудки —
 *  source: иначе он узнал бы о закрытии отказом на своём следующем действии. Тикетам, которые ждали закрытых, — строка с исходом и побудка их
 *  держателей. Ответ — номера закрытых; таких тикетов нет — пусто, записи нет. */
export async function settle(env: Env, w: Outside, fleet: string, project: string, by: string, o: { link: string; line: (id: string) => string; fact: (id: string) => string; source: string; /** ссылки, которые тикет ещё держат: с любой из них он не закрывается */ held?: string[] }): Promise<string[]> {
  const p = placeOf(env, w, fleet, project), tied = await p.d.all<Stored>(`SELECT * FROM tickets WHERE ${OPEN} AND EXISTS (SELECT 1 FROM json_each(tickets.links) WHERE value = ?) ORDER BY n`, o.link);
  if (!tied.length) return [];
  const { def } = await applied(env, fleet, project), sh = shopOf(p, def), closed: string[] = [];
  // дело закрыто, когда больше ничего не хватает: открытый кусок, запрос, проверка без «да», другое число вне цели тикет держат. Срок закрыть не мешает
  const left = await lacks(sh, tied, (l) => linkOf(l).kind === "number" && !o.held?.includes(l));
  // тронут — слова роли или человека в хронологии: своя строка либо пояснение к действию («взял — смотрю арену», «отдал — …»).
  // Держатель и голая строка «взял» работой не считаются
  const touched = new Set((await p.d.all<{ n: number }>(`SELECT DISTINCT n FROM lines WHERE n IN (SELECT value FROM json_each(?)) AND by NOT LIKE '.%' AND sys <> ${LINE.took}`, JSON.stringify(tied.map((t) => t.n)))).map((l) => l.n));
  for (const t of tied) {
    if (left.get(t.n)!.length) continue;
    const id = idOf(project, t.n), done = !t.by.startsWith(".") || touched.has(t.n);
    const how = done ? closing("done", o.line(id), o.fact(id), "number") : closing("false", `число вернулось само, в тикете нет ни одной строки — ${o.line(id)}`);
    // тикет сменился, пока шёл проход: закроет следующий
    if (await change(sh, t, { ...how, by, source: o.source })) closed.push(id);
  }
  return closed;
}

/** Число книги — ролям, которые назвали его условием побудки (wake.numbers), — соседу по службам. line — строка сводки о числе вне цели:
 *  ждёт ближайшей побудки роли, одна на число — новая заменяет прежнюю; wake — число только что ушло от цели: роль будят сейчас, строка
 *  уходит этой побудкой. Без line — число в цели: ждущая строка снята. Ответ — кого разбудили. Число никто не назвал — ничего не происходит. */
export async function numberSaid(env: Env, w: Outside, fleet: string, project: string, number: string, o: { line?: string; wake?: boolean }): Promise<string[]> {
  const sh = await shopIn(env, w, fleet, project), { line } = o;
  const roles = Object.entries(sh.def.roles).filter(([, r]) => r.wake?.numbers?.includes(number)).map(([role]) => role), woken: string[] = [];
  if (line === undefined) await sh.d.run("DELETE FROM pending WHERE key = ?", number);
  else for (const role of roles) await put(sh, role, line, number);
  if (line === undefined || !o.wake) return woken;
  for (const role of roles) {
    const r = await rouse(sh, role, "number");
    if (!r.failed) woken.push(r.to);
  }
  return woken;
}

/** Число книги в цели и держится до часа till — соседу по службам: до него тикеты со ссылкой link ждут. Без till — ждать нечего: число ушло,
 *  вернулось или мера сказала «рано». */
export async function numberHolds(env: Env, w: Outside, fleet: string, project: string, link: string, till?: number): Promise<void> {
  const p = placeOf(env, w, fleet, project);
  const [moved] = await p.d.batch([till === undefined ? ["DELETE FROM facts WHERE link = ? RETURNING link", link]
    : ["INSERT INTO facts (n, link, word, at) VALUES (0, ?1, 'holds', ?2) ON CONFLICT (n, link) DO UPDATE SET at = ?2 WHERE at <> ?2 RETURNING link", link, till]]);
  if (moved!.length) await said(p);
}

/** Строка службы в открытые тикеты со ссылкой link — соседу по службам: что случилось с тем, на что тикет ссылается (у числа сменили
 *  цель). Держателя не будит: строка придёт ему со следующей сводкой. Ответ — номера тикетов. */
export const lined = async (env: Env, w: Outside, fleet: string, project: string, by: string, o: { link: string; line: string }): Promise<string[]> =>
  linked(await shopIn(env, w, fleet, project), { links: [o.link], text: o.line, by });

/** Открытые тикеты, чья ссылка начинается с prefix, — соседу по службам, в момент вопроса: номер, кто держит сейчас и сами ссылки. */
export async function byLink(env: Env, w: Pick<Outside, "platform">, fleet: string, project: string, prefix: string): Promise<{ id: string; holder?: string; links: string[] }[]> {
  const rows = await db(env, fleet, project).all<{ n: number; holder: string | null; links: string }>(
    `SELECT n, holder, links FROM tickets WHERE ${OPEN} AND EXISTS (SELECT 1 FROM json_each(tickets.links) WHERE substr(value, 1, length(?1)) = ?1) ORDER BY n`, prefix);
  if (!rows.length) return [];
  const sessions = await sessionsOf(w, fleet);
  return rows.map((r) => ({ id: idOf(project, r.n), ...(r.holder ? { holder: holderName(r.holder, sessions) } : {}), links: JSON.parse(r.links) as string[] }));
}

const PR_WORD = { merged: "слит", closed: "закрыт без слияния", reopened: "открыт снова", changes: "ревью просит правок" };

/** Тикеты, которые запрос закрывает: строка «Закрывает: проект-w41, проект-w42» его описания. Номера в прочем тексте — не в счёт. */
const closes = (body = ""): string[] => [...new Set([...body.matchAll(/^Закрывает:(.*)$/gm)].flatMap((m) => m[1]!.split(/[\s,;]+/).filter(Boolean)))];
/** Названные тикеты проекта получают ссылку на запрос и дальше идут общим путём. Тикета нет или он закрыт — строка журнала. */
async function named(sh: Shop, pr: string, ids: string[]): Promise<void> {
  for (const id of ids) {
    const n = ownOf(sh.project, id);
    if (n === undefined) continue;
    const t = await sh.d.first<Stored>(`SELECT * FROM tickets WHERE n = ? AND ${OPEN}`, n), links = t ? (JSON.parse(t.links) as string[]) : [];
    if (t && (links.some((l) => prOf(l) === pr) || (await change(sh, t, { kind: "add", by: WORKSHOP, source: "pr", set: { links: JSON.stringify([...links, pr]) }, text: `запрос ${pr} закрывает тикет` })))) continue;
    sh.w.log.warn("тикет из описания запроса не закрыт", { module: NAME, fleet: sh.fleet, ticket: id, pr, why: t ? "тикет сменился" : "открытого тикета нет" });
  }
}

/** Событие запроса на слияние от приложения GitHub флота: строка-факт в открытые тикеты мастерских флота со ссылкой на этот запрос и
 *  побудка их держателей. «Слит» и «закрыт» — исход: тикет запроса больше не ждёт; «открыт снова» исход снимает, и делать держателю нечего — его не будят. Слитый
 *  запрос сам называет тикеты, которые закрывает: ссылки на него у них может ещё не быть. */
export async function prEvent(env: Env, w: Outside, fleet: string, e: PrEvent, trace: string): Promise<void> {
  for (const p of await projects(w, fleet)) {
    // определение прежней формы у одного проекта событие остальным не срывает
    const def = (await quietly(env, w, fleet, p.id, "событие запроса на слияние не дошло до мастерской"))?.def;
    if (!def) continue;
    const text = `запрос ${e.pr} ${PR_WORD[e.outcome]}${e.by ? ` (${e.by})` : ""}${e.text ? `: ${cut(e.text)}` : ""}`;
    const sh = shopOf(placeOf(env, w, fleet, p.id, trace), def);
    // тикеты закрывает только слитый запрос
    if (e.outcome === "merged") await named(sh, e.pr, closes(e.body));
    await linked(sh, { links: [e.pr], text, ...(e.outcome === "changes" ? {} : { end: e.end ?? null }), ...(e.outcome === "reopened" ? {} : { source: "pr", pr: true }) });
  }
}

/** Роль с адресом name; нет — отказ. */
function hookRole(def: WorkshopDef, project: string, name: string): string {
  const role = Object.entries(def.roles).find(([, r]) => r.wake?.hook === name)?.[0];
  if (!role) throw new Refusal("no_rule", `роли с адресом ${name} (wake.hook) у мастерской проекта ${project} нет`);
  return role;
}

/** Адрес с секретом у роли: пришедший — участник проекта, и роль с таким адресом есть. Спрашивают «Входы» перед выдачей адреса. */
export async function hookable(ctx: Ctx, named: string | undefined, name: string): Promise<string> {
  const project = await shop(ctx, named);
  hookRole((await applied(ctx.env, ctx.fleet, project)).def, project, name);
  return project;
}

/** Событие на адрес роли. Со ссылками (запрос на слияние, тикет) и без ключа — строка в открытые тикеты с такой ссылкой и побудка их
 *  держателей: так приходит исход проверок запроса из CI. Иначе событие будит роль; с ключом оно ещё и тикет по ключу на первой доске роли:
 *  повтор — строка со счётчиком в нём. Ответ — номер тикета, если событие легло в тикет. */
export async function hooked(env: Env, w: Outside, fleet: string, e: { project: string; name: string; key?: string; text: string; links?: string[]; by: string; trace: string }): Promise<{ id?: string }> {
  const sh = await shopIn(env, w, fleet, e.project, e.trace), role = hookRole(sh.def, e.project, e.name);
  const first = cut(e.text.split("\n")[0]!.trim() || `событие ${e.name}`, WS_TITLE_MAX - 1);
  if (!e.key && e.links?.length) {
    const ids = await linked(sh, { links: e.links, text: first, source: "hook" });
    if (ids.length) return { id: ids[0] };
  }
  const board = sh.def.roles[role]!.boards[0];
  if (!e.key || !board) {
    await rouse(sh, role, "hook", `— событие ${e.name}: ${cut(e.text)}`);
    return {};
  }
  return { id: (await landed(sh, { board, role, key: e.key, text: e.text, links: e.links, by: e.by, source: "hook" })).id };
}

/** Событие работы автора — положена запись памяти, выложен сайт — будит каждую роль, чей будильник work ему подходит: одна побудка
 *  свободному работнику, источник — вид события. Тикета нет и на доски ничего не ложится: проверяющий пишет строку в тикет автора или
 *  сообщение ему. Роль автора своей работой не будят. Событие идёт после записи работы: сбой
 *  (определение не прочлось, платформа не назвала сессии) запись не отменяет и ответом автору не становится — строка журнала; повторов нет. */
export async function worked(env: Env, w: Outside, fleet: string, e: { project: string; when: "doc" | "site"; author: string; text: string; kind?: string; trace: string }): Promise<void> {
  try {
    const sh = await shopIn(env, w, fleet, e.project, e.trace), { roles: all } = sh.def;
    const roles = Object.entries(all).filter(([name, r]) => r.wake?.work?.some((f) => workFits(f, e)) && roleOf(all, e.author) !== name);
    for (const [role] of roles) await rouse(sh, role, e.when, `— ${e.text} Автор: ${e.author}.`);
  } catch (x) {
    w.log.warn("событие работы автора не дошло", { module: NAME, fleet, project: e.project, when: e.when, text: e.text, by: e.author, ...errFields(x) });
  }
}

/** Часть тикета для людей, которую событию даёт сама служба: заголовок, суть и условие готовности — без путей и имён секций. */
export type People = { title: string; gist: string; ready: string };

/** Событие легло на доску тикетом по ключу: заголовок — из части для людей, а без неё первая строка текста; весь текст — часть для машин; пока тикет ключа открыт,
 *  повтор — строка со счётчиком в нём. Роль role будит новое на доске; тикет ключа уже держит сессия проекта — событие идёт ей строкой её
 *  тикета. Роль доску не смотрит (хозяин без неё в boards) — новое на ней сводка сама не назовёт: его называет строка события. */
async function landed(sh: Shop, o: { board: string; role?: string; key: string; text: string; people?: People; links?: string[]; by: string; source: string }): Promise<{ id: string; again: boolean }> {
  const { project, def, d } = sh;
  const first = cut(o.people?.title ?? (o.text.split("\n")[0]!.trim() || `событие ${o.key}`), WS_TITLE_MAX - 1);
  const p = await keyed(sh, o.key, { board: o.board, title: first, gist: o.people?.gist, ready: o.people?.ready, machine: o.text, links: o.links, by: o.by }, Date.now()), { t, again } = p;
  const id = idOf(project, t.n);
  await spread(sh, p, o.by, first);
  if (!(await toHolder(sh, t.holder, o.source)) && o.role) {
    const told = def.roles[o.role]!.boards.includes(t.board) ? undefined : `— ${again ? `повтор ${t.count} на доске` : "новый на доске"} «${def.boards[t.board]?.title ?? t.board}»: ${id} «${first}» — от ${o.by}`;
    // повтор события о свободном тикете роль не будит: о тикете ей уже сказано, счётчик придёт одной строкой с ближайшей побудкой.
    // Сказано ли — знает отметка работников роли (seen): первая побудка не дошла — отметка осталась прежней, и повтор будит. У роли,
    // которая доску не смотрит, тикеты доски в отметку не идут: её повтор не будит, как прежде
    const heard = again && (told !== undefined || (await d.first(
      "SELECT 1 FROM seen WHERE ticket >= ? AND who IN (SELECT value FROM json_each(?))", t.n, JSON.stringify(roleSessions(o.role, def.roles[o.role]!)))) !== null);
    if (!heard) await rouse(sh, o.role, o.source, told);
  }
  return { id, again };
}

/** Событие службы — соседу по службам: тикет по ключу на доске событий (events определения); to — роль, которой
 *  событие названо: тогда доска — первая её доска. Хозяина-роль доски событий будит новое на ней; у доски человека побудки нет.
 *  Ответ — номер тикета; note — событие легло в открытый тикет ключа. Доски нет — определение прежней формы или events
 *  в нём не названа — отказ no_rule и строка журнала: сосед читает его как «события некому принять». */
export async function serviceEvent(env: Env, w: Outside, fleet: string, e: { project: string; to?: string; key: string; text: string; people?: People; by: string; trace: string }): Promise<{ id: string; note: boolean }> {
  const lost = (why?: string) => {
    w.log.warn("событие службы не легло на доску мастерской", { module: NAME, fleet, project: e.project, key: e.key, by: e.by, word: "no_rule", why });
    return new Refusal("no_rule", why);
  };
  const { def } = await applied(env, fleet, e.project).catch((x: unknown) => {
    throw x instanceof Refusal ? lost(x.why) : x;
  });
  const named = e.to !== undefined && def.roles[e.to]?.boards[0] ? e.to : undefined;
  const board = deskOf({ def }, e.to);
  if (!board) throw lost(`доска событий служб в определении мастерской проекта ${e.project} не названа: events — имя доски в ${WORKSHOP_FILE}, затем workshop_apply {project}`);
  const owner = def.boards[board]!.owner;
  const { id, again } = await landed(shopOf(placeOf(env, w, fleet, e.project, e.trace), def), { board, ...(named ?? (owner !== HUMAN && def.roles[owner]) ? { role: named ?? owner } : {}), key: e.key, text: e.text, people: e.people, by: e.by, source: "event" });
  return { id, note: again };
}

/** Просьба службы исполнителю to: сессии — одно сообщение от службы, заголовок первой строкой, ответ — номер сообщения; роли — тикет по
 *  ключу subject на её первой доске. Сессия сообщение не приняла (её нет, остановлена) или исполнитель не назван — тикет по ключу subject
 *  на доске событий; нет и её — отказ no_author. */
export async function raise(env: Env, w: Outside, fleet: string, i: { project: string; to?: string; title: string; text: string; subject: string; by: string; trace: string }): Promise<{ id: string; note: boolean }> {
  const text = `${i.title}\n${i.text}`;
  let lost = "исполнитель не назван";
  if (kindOf(i.to) === "session") {
    const r = await ask(w, fleet, i.trace, i.by, { type: "message", to: i.to!, text });
    if (r.ok) return { id: (r.result as { uuid?: string } | undefined)?.uuid ?? i.trace, note: false };
    lost = `сессия ${i.to} сообщение не приняла (${r.why})`;
  }
  try {
    return await serviceEvent(env, w, fleet, { project: i.project, to: i.to, key: i.subject, text, by: i.by, trace: i.trace });
  } catch (x) {
    if (!(x instanceof Refusal) || x.word !== "no_rule") throw x;
    throw new Refusal("no_author", `«${i.title}»: ${lost}, и на доску событий не легло — ${x.why}`);
  }
}
