// Решение прохода — чистое: мир на входе, на выходе записи одной пачкой, обращения наружу и ближайший час. Чем проход занят, выводится из записей, а не помнится:
// задача без часа отправки — везти, ответа нет — спросить, ведущей нет — открыть. Поэтому Worker, умерший посреди, ничего не теряет: следующий проход решит то же.
import { awake, bySerial, caseId, caseOf, isUp, numberLink, sessionName, type SessionRow, WORKSHOP, YARD } from "@sb/protocol";
import type { Op } from "../../records.ts";
import { addOps, BARE, cut, deedOf, down, editOps, FLIGHT_MS, folderIn, type Full, goalOf, heardOps, held, isDue, met, nameOf, newCase, ours, overOp, roundOps, type Say, seatName, seats, sendId, sooner, taskOp, unsent, withHuman } from "./base.ts";
import { digestText, due, type News, SHOWN } from "./digest.ts";
import { askOf, isWork, keyOf, next, opened, seen, unsettled } from "./flow.ts";
import type { Slot } from "./pick.ts";
import { type Goal, leadOf, POST, postsOf, seatOf, termsOf, titleOf, type Tree, underLead } from "./tree.ts";
import { dueOp, hushed, madeTask, walk, wordsFor } from "./walk.ts";
import { bare, caseSays, loadOf, loadText, mendsOf, queueOf, shown, type World } from "./world.ts";

const MIN = 60_000, DAY = 24 * 60 * MIN;
/** Что решил проход: ops — записи; calls — обращения; till — раньше какого часа прийти снова; logs — строки истории. */
export type Plan = {
  ops: Op[]; calls: { id: string; input: Record<string, unknown> }[]; news: News[]; logs: { kind: string; n: number; text: string; data: Record<string, unknown> }[]; till: number;
  /** обратиться наружу, если такое же обращение не в пути */
  call(id: string, input: Record<string, unknown>): void;
  soon(at: number): void;
  log(kind: string, n: number, text: string, data?: Record<string, unknown>): void;
};
export function decide(w: World): Plan {
  const { now } = w, p: Plan = {
    ops: [], calls: [], news: [], logs: [], till: Infinity,
    call(id, input) { const went = w.calls.get(id); if (went !== undefined && now - went < FLIGHT_MS) return p.soon(went + FLIGHT_MS); p.ops.push(["INSERT OR REPLACE INTO calls (id, at) VALUES (?, ?)", id, now]); p.calls.push({ id, input }); },
    soon(at) { p.till = Math.min(p.till, Math.max(at, now)); },
    log(kind, n, text, data = {}) { p.logs.push({ kind, n, text, data }); },
  };
  for (const f of w.open) step(w, f, p);
  // ответ родился в этом же проходе: его везут, и ждущая нужна, пока не услышит
  w.unsaid.push(...w.open.flatMap(({ c }) => (c.over !== null && c.asker ? [c] : [])));
  w.open = w.open.filter((f) => f.c.over === null), w.mends = mendsOf(w);
  hands(w, p);
  for (const f of w.open) carry(w, f, p);
  for (const c of w.unsaid) if (!down(bySerial(w.sessions, c.asker))) p.call(`report/${c.n}/${c.over}`, { n: c.n, over: c.over });
  words(w, p);
  sweep(w, p);
  brief(w, p);
  // обращение, о котором больше не просят: везли то, чего уже нет
  for (const [id, at] of w.calls) if (now - at > DAY) p.ops.push(["DELETE FROM calls WHERE id = ?", id]);
  return p;
}
/** Кто сейчас услышит слово: сессия; час — пока некому, и раньше него смотреть незачем (Infinity — пока не случится новое); пусто — уже некому или оно ей известно. Слово делу ждёт
 *  задачи, чья бы она ни была: пришедшей на дело хронология приходит вместе с нею, а сказанное позже — следом. */
export function hearer(w: Pick<World, "sessions" | "project" | "now">, f: Full | undefined, s: Say): SessionRow | number | undefined {
  // открытую только что картина узнаёт с опозданием: взглянуть снова, прождав ещё столько же
  const t = f && opened(f), look = (since: number): number => w.now + Math.max(1_000, w.now - since);
  if (s.kind === "word" || s.kind === "note") {
    // поручение кончилось раньше, чем слово дошло, а давшая вправе вернуть его той же сессии: неделю оно ждёт
    if (s.back && !s.who && w.now - s.at < 7 * DAY) return Infinity;
    // приёмщице — пока принимает она
    if (!f || (s.who && (t?.kind !== "judge" || (t.who !== s.who && seatName(w.project, f, t) !== s.who)))) return undefined;
    if (!t || t.sent === null || (!s.who && !isWork(t))) return Infinity;
    if (!s.who && !isDue(t) && !met(f, t, t.who) && s.at <= t.at) return undefined;
  } else if (!s.who) return undefined;
  const who = s.who || t!.who, row = bySerial(w.sessions, who) ?? w.sessions.find((x) => x.by === YARD && ours(w, x) && sessionName(x.callsign) === who);
  // «остановись» опоздало, если та не на ногах или занята новой задачей дела
  if (s.kind === "stop") return row ? (isUp(row.state) && !f?.tasks.some((x) => x.who === row.serial && x.at >= s.at) ? row : undefined) : w.now - s.at < FLIGHT_MS ? look(s.at) : undefined;
  if (!row) return s.kind === "news" ? undefined : look(t!.sent!);
  return down(row) || (s.kind === "note" && !isUp(row.state)) ? Infinity : row;
}
function words(w: World, p: Plan): void {
  for (const s of w.says) if (s.kind !== "edit") {
    const to = hearer(w, w.open.find((f) => f.c.n === s.n), s);
    if (to === undefined) p.ops.push(["DELETE FROM says WHERE id = ?", s.id]);
    else if (typeof to === "number") p.soon(to);
    else p.call(`say/${s.id}`, { who: to.serial });
  }
}
/** Правка дела: пустая записи не трогает. */
const put = (p: Plan, n: number, e: Parameters<typeof editOps>[1], now: number): void => { if (Object.keys(e.set ?? {}).length || e.ops?.length || e.lines?.length) p.ops.push(...editOps(n, e, now)); };

/** Ход дела, поручения или вопроса. */
function step(w: World, f: Full, p: Plan): void {
  const { c } = f, { now, sessions } = w, open = opened(f), id = caseId(w.project, c.n), row = open?.who ? bySerial(sessions, open.who) : undefined;
  // отвезённая задача, чьей сессии больше нет; только что открытой в картине может ещё не быть
  const lost = !open?.who || open.who === "human" || open.who.startsWith("~") || open.sent === null || now - open.sent < FLIGHT_MS ? undefined : !row ? "сессии в проекте больше нет" : row.state === "failed" ? `сессия ${row.callsign} упала` : undefined;
  if (lost) {
    Object.assign(open!, { over: now, end: "lost", line: lost });
    put(p, c.n, { ops: [overOp(open!.k, "lost", lost, now)], lines: [{ text: lost, by: YARD, sys: true }], ...(c.tag === null ? { set: { over: now, end: "dropped", answer: `ответа не будет: ${lost}` } } : {}) }, now);
    if (c.tag === null) { c.over = now; p.soon(now); return; }
  }
  // остановила её не Верфь — поднимать не ей: решает ведущая
  if (!lost && row && held(row)) p.news.push({ goal: goalOf(w.tree, c.tag), key: `halt:${c.n}`, stands: true, text: `${id} «${c.title}»: ${row.callsign} остановлена не Верфью и сама не поднимется` });
  put(p, c.n, { ops: hushed(w, f) }, now);
  if (c.tag === null) errand(w, f, p); else put(p, c.n, walk(w, f, p), now);
}
/** Поручение, вопрос человеку, ожидание себе: ответа ждёт та, кто дала. В свой час себе скажут, а вопрос решён названным умолчанием; ожидание дел из ссылок кончают и сами дела — раньше часа. */
function errand(w: World, { c, tasks, answers }: Full, p: Plan): void {
  const { now } = w, t = tasks.find((x) => x.over === null)!, mine = c.asker === t.who, human = t.kind === "ask", heard = unsettled({ tasks, answers }, null), late = t.heard + termsOf(w.tree.top, c.pace).early;
  const its = mine ? c.links.flatMap((id) => { const at = caseOf(id); return at && (at.project ?? w.project) === w.project ? [{ id, ...caseSays(w, id) }] : []; }) : [], came = its.length > 0 && its.every((x) => x.word !== "early"), due = t.till !== null && now >= t.till;
  if (t.till !== null && !due && !came) return p.soon(t.till);
  if (came || (due && (human || mine))) {
    const said = came ? sooner(`дождалась: ${its.map((x) => `${x.id} — ${x.word === "no" ? "снято" : x.text}`).join(", ")}`, t.or) : human ? `человек не возразил — делай, как сказала: ${t.or}` : `час пришёл: ${t.or}`;
    c.over = now;
    put(p, c.n, { set: { over: now, end: "done", answer: said }, ops: [overOp(t.k, "done", came ? said : t.or, now)], lines: [{ text: human ? `возражений нет: ${t.or}` : said, by: YARD, sys: true }] }, now);
    p.soon(now);
  } else if (due) put(p, c.n, { ops: [dueOp(t, now)] }, now);
  // вопрос, о котором человек что-то сказал, сам уже не решится: решает спросившая, а молчит и она — скажет ведущая
  else if (human ? heard !== undefined : !mine) { if (now < late) p.soon(late); else p.news.push({ goal: w.tree.top, key: `silent:${c.n}`, stands: true, text: `${caseId(w.project, c.n)} «${c.title}»: ${human ? `человек сказал «${cut(heard!)}», а вопрос всё открыт — решает ${nameOf(c.asker ?? "", w.sessions)}` : `${nameOf(t.who!, w.sessions)} молчит по поручению от ${nameOf(c.asker ?? "", w.sessions)}`}` }); }
}

/** Раздать руки: делу — задача его работнику, красному числу — дело. Место уже чинят ради другой цели — дело отложено, а ведущую места спрашивают об одной причине. */
function hands(w: World, p: Plan): void {
  const { now, tree } = w;
  for (const s of queueOf(w).now) {
    if (s.want) {
      const f = w.open.find((x) => x.c.n === s.want.n)!, { move } = next(deedOf(tree, f), now);
      if (move.do !== "give") continue;
      const t = { kind: move.kind, who: s.to ?? null, by: f.c.who ? f.c.asker ?? f.c.by : YARD, text: wordsFor(tree, f, move.kind) };
      put(p, f.c.n, { set: { bid: null }, ops: [taskOp(f.c.n, t, now), ...heardOps(f, now), ...(move.line ? roundOps(tree, f) : [])] }, now);
      f.tasks.push(madeTask(f.c.n, t, now));
      p.log("hand", f.c.n, t.text, { tag: f.c.tag });
      continue;
    }
    // первый час после переезда ведущая правит порядок и строки: ждёт и красное число, кроме сторожа
    if (now < w.calm && !s.red.urgent) { p.soon(w.calm); continue; }
    const { number, part, tag, place } = s.red, x = w.def.numbers[number]!, snap = w.shot.get(number)!, v = part === undefined ? snap.value : snap.parts!.find((q) => q.key === part)!.value, title = part === undefined ? x.title : `${x.title} · ${part}`;
    const other = s.crowded === undefined ? undefined : titleOf(goalOf(tree, s.crowded));
    if (other !== undefined) p.news.push({ goal: seatOf(tree, place) ?? tree.top, key: `one:${number}${part ? `/${part}` : ""}`, text: `«${title}» — о том же месте, что чинят ради цели «${other}»: дело подождёт. Одна причина — слей: yard_do {do: "drop", ticket, into, line}; разные — начни сейчас: {do: "edit", ticket, in: "1m"}` });
    // с чего начать, решает то же правило, что у любого дела: есть строка замысла — с него
    const c = newCase({ tag, title, gist: `Число ${shown(v!)} при цели ${x.goal}.`, by: YARD, ready: [{ text: `${title}: ${x.goal}`, ask: numberLink(part === undefined ? number : `${number}/${part}`) }], place: place ?? null, urgent: !!x.urgent, after: other === undefined ? null : now + termsOf(tree.of.get(tag)!).early }, now);
    const { move } = next(deedOf(tree, { c: { n: 0, ...c }, tasks: [], answers: new Map() }), now), lines = [{ text: other === undefined ? "до числа дошла рука" : `место уже чинят ради цели «${other}»: дело подождёт`, by: YARD, sys: true }];
    p.ops.push(...addOps(c, { tasks: move.do === "give" ? [{ kind: move.kind, who: s.to ?? null, by: YARD, text: move.kind === "do" ? "сделай дело: верни число в цель" : BARE.plan }] : [], lines }, now));
  }
}
/** Отвезти то, что ещё не отвезено. Не вышло дольше предела — слышит ведущая: рука занята, а работать некому. */
function carry(w: World, f: Full, p: Plan): void {
  const t = unsent(f), { c } = f, { now } = w;
  if (!t) return;
  // только что решённая ещё без номера: её отвезёт следующий проход, он уже позван
  if (!t.k) return p.soon(now);
  // сессию открыли, а ответ машины не дошёл: её выдаёт имя
  const row = t.who ? bySerial(w.sessions, t.who) : w.sessions.find((s) => seats(w, f, t, s));
  if (!t.who && row?.serial) { t.who = row.serial; p.ops.push(["UPDATE tasks SET who = ? WHERE k = ?", row.serial, t.k]); }
  // остановил её человек — ведущая это уже слышит
  if (held(row)) return;
  p.call(sendId(t), { n: c.n, k: t.k, at: t.at });
  if (now - t.at > FLIGHT_MS && t.kind !== "ask") p.news.push({ goal: goalOf(w.tree, c.tag), key: `open:${c.n}`, stands: true, text: `${caseId(w.project, c.n)} «${c.title}»: ${t.who ? "задача не доходит" : "сессия не открывается"}${t.line ? `: ${t.line}` : ""}` });
}

/** Приёмщица своё приняла: последнее её слово — «да», и строк её ответчика, что ещё ждут, у дела нет. Новую правку прочтёт и новая; сказавшая «нет» ждёт исправленного. */
function served(tree: Tree, f: Full, who: string): boolean {
  const last = f.tasks.findLast((t) => t.who === who)!, { ready, answers } = deedOf(tree, f);
  return last.kind === "judge" && last.end === "done" && !ready.some((l) => l.ask === askOf(last.row!) && answers.get(keyOf(l))?.word !== "yes");
}
/** Кого отпустить и с какого часа: молчащую — остановить, ненужную — убрать. Только открытых службами: ведущих — никогда, постоянных не убирают, а с пометкой «с человеком» и не останавливают, с кем говорит человек — пока он говорит, а кого он
 *  остановил — тех вовсе. Нужна сессия, пока открыто её дело, пока ей не ответили, пока под ней стоит другая и пока её не отпустил человек: пометку «с человеком» снимают, когда он
 *  отпустил. Ввод к ней в пути — не трогают вовсе. */
export function rest(w: World): (s: SessionRow) => { type: "session.stop" | "session.remove"; at: number } | undefined {
  const { tree, sessions, open } = w, folder = folderIn(w, sessions)?.serial, leads = new Set([...tree.of.values()].flatMap((g) => w.lead(g)?.serial ?? [])), posts = postsOf(tree);
  const hears = w.says.flatMap((s) => { const to = s.kind === "word" || s.kind === "news" ? hearer(w, open.find((f) => f.c.n === s.n), s) : undefined; return typeof to === "object" ? to.serial! : []; });
  const coming = new Set([...open.map((f) => unsent(f)?.who), ...w.unsaid.map((c) => c.asker).filter((who) => !down(bySerial(sessions, who))), ...hears]), asks = open.flatMap((f) => f.tasks.flatMap((t) => (t.kind === "ask" && t.over === null ? t.by : [])));
  const needed = new Map<string, Full["c"] | undefined>([...w.above, ...open.map((f) => f.c.asker), ...asks].flatMap((x) => (x ? [[x, undefined]] : [])));
  for (const f of open) if (f.c.good === null) for (const { who } of f.tasks) if (who && !served(tree, f, who)) needed.set(who, f.c);
  return (s) => {
    if (!s.serial || s.serial === folder || s.spec.project !== w.project || coming.has(s.serial) || held(s) || leads.has(s.serial) || posts.get(s.spec.name)?.who === "lead" || (posts.has(s.spec.name) && s.spec.human) || (s.by !== YARD && s.by !== WORKSHOP)) return undefined;
    const c = needed.get(s.serial), { quiet } = termsOf(goalOf(tree, c?.tag ?? null), c?.pace), up = isUp(s.state), type = !needed.has(s.serial) && s.by === YARD && !s.spec.human && !posts.has(s.spec.name) ? "session.remove" : up ? "session.stop" : undefined;
    // работа идёт или с ней говорит человек. Дело кончено — ушла бы сразу, но картина могла ещё не узнать о её ходе; у стоящей хода нет
    if (!type || (up && (s.state !== "idle" || awake(s, w.now)))) return undefined;
    return { type, at: Math.max(withHuman(s, quiet), up ? (s.last ?? s.since) + (type === "session.remove" ? Math.min(quiet, FLIGHT_MS) : quiet) : 0) };
  };
}
function sweep(w: World, p: Plan): void {
  const due = rest(w);
  for (const s of w.sessions) { const d = due(s); if (d && w.now < d.at) p.soon(d.at); else if (d) p.call(`leave/${s.serial}`, { who: s.serial, type: d.type }); }
  if (!folderIn(w, w.sessions) && w.open.some(({ c }) => c.tag !== null && !c.who && !leadOf(goalOf(w.tree, c.tag)).up)) p.call("folder", {});
  // ведущая, рука или приёмщица названа, а сессии нет — открыть. Руку и приёмщицу — не раньше той, под кем ей стоять, и не на занятой машине. Остановленную не поднимают: остановил её человек
  for (const [name, { g, who }] of postsOf(w.tree)) if ((who === "lead" || (w.lead(g) && loadOf(w, g) === undefined)) && !w.sessions.some((s) => sessionName(s.callsign) === name)) p.call(`stand/${name}`, { name });
}

/** Сводки: новое и вставшее — ведущим, а что стоит у верхней слишком долго — человеку. Без повода — ни одной. */
function brief(w: World, p: Plan): void {
  const { now, tree, open } = w, id = (n: number) => caseId(w.project, n), at = (f: Full): Goal => goalOf(tree, f.c.tag), deeds = open.filter((f) => f.c.tag !== null), { news } = p, queued = new Set(queueOf(w).order.map((s) => (s.want ?? s.red).tag));
  for (const g of tree.of.values()) {
    // чужие правки дел её ветки — один повод, сколько бы их ни было
    const edits = w.says.filter((x) => x.kind === "edit" && leadOf(tree.of.get(x.who) ?? goalOf(tree, x.tag ?? null)) === g), rest = [...new Set(edits.slice(SHOWN).map((x) => id(x.n)))];
    if (edits.length) news.push({ goal: g, key: `edits:${edits[0]!.id}`, says: edits.map((x) => x.id), text: ["дела твоей ветки правили другие", ...edits.slice(0, SHOWN).map((x) => `· ${x.text}`), ...(rest.length ? [`· и ещё ${rest.length}: ${rest.join(", ")} — кто и почему, в хронологии`] : [])].join("\n  ") });
    const s = g.main ? w.shot.get(g.main) : undefined, goal = g.main ? w.def.numbers[g.main]!.goal : "";
    if (s?.crossed !== undefined && now - s.crossed < DAY) news.push({ goal: g, key: `${s.out ? "left" : "won"}:${g.tag}:${s.crossed}`, text: `цель «${titleOf(g)}» ${s.out ? "ушла" : "взята"}: ${shown(s.value!)} при ${goal}` });
    // самый дорогой простой. Дела из главного числа сами не заводятся: что делать, решает ведущая, а своей у цели нет — ближайшая сверху
    if (bare(w, g, queued)) news.push({ goal: g, key: `idle:${g.tag}`, stands: true, text: `цель «${titleOf(g)}» вне меры (${shown(s!.value!)} при ${goal}), а дел нет ни у неё, ни под ней, и сами они не заведутся: заведи дело, а не сейчас — поставь на паузу (pace.size: 0)` });
  }
  // постоянная упала — место её пусто, пока её не поднимут: остановленную человеком он и поднимет
  for (const [name, { g, who }] of postsOf(tree)) if (w.sessions.some((s) => sessionName(s.callsign) === name && s.state === "failed")) news.push({ goal: who === "lead" ? g.up! : g, key: `down:${name}`, stands: true, text: `${name}, ${POST[who]} цели «${titleOf(g)}», упала: ${who === "lead" ? "что нового в её ветке, не слышит никто" : "её дела берут пришедшие"}` });
  // своё дело ведущей не новость
  for (const f of deeds) if (f.c.by !== YARD && f.c.by !== w.lead(at(f))?.callsign && now - f.c.since < DAY) news.push({ goal: at(f), key: `new:${f.c.n}`, text: `${id(f.c.n)} «${f.c.title}» — от ${nameOf(f.c.by, w.sessions)}` });
  const told = new Map<string, Map<string, { first: number; at: number }>>();
  for (const r of w.told) told.set(r.who, (told.get(r.who) ?? new Map<string, { first: number; at: number }>()).set(r.key, r));
  const { say, keep } = due(news, (who) => told.get(who) ?? new Map(), (g) => termsOf(g).early, now), key = (x: { who: string; key: string }) => `${x.who} ${x.key}`, stays = new Set(keep.map(key)), had = new Set(w.told.map(key));
  // повод ушёл — забыт: вернётся — это новый. Сказанное за сутки помнится: по нему видна нагрузка ведущей
  p.ops.push(...w.told.filter((r) => !stays.has(key(r)) && now - r.first > DAY).map((r): Op => ["DELETE FROM told WHERE who = ? AND key = ?", r.who, r.key]), ...keep.filter((x) => !had.has(key(x))).map((x): Op => ["INSERT OR IGNORE INTO told (who, key, first, at) VALUES (?, ?, ?, 0)", x.who, x.key, x.first]));
  for (const { lead: g, news: mine } of say) {
    const who = g?.tag ?? "", last = Math.max(0, ...[...(told.get(who)?.values() ?? [])].map((x) => x.at)), from = last + (g ? termsOf(g).beat : DAY), row = g && w.lead(g), human = row ? withHuman(row, termsOf(g).quiet) : 0;
    // рано по такту, ведущей ещё нет, она стоит или с ней говорит человек — поводы ждут следующего прохода
    if (now < Math.max(from, human)) { p.soon(Math.max(from, human)); continue; }
    if (g && (!row || !isUp(row.state))) continue;
    p.call(`digest/${who}`, { who, last, keys: mine.map((n) => n.key), count: mine.length, says: mine.flatMap((n) => n.says ?? []), text: g ? digest(w, g, mine) : mine.map((n) => n.text).join("\n") });
  }
}
function digest(w: World, g: Goal, mine: News[]): string {
  const { now, tree, open } = w, id = (n: number) => caseId(w.project, n), branch = underLead(g), s = g.main ? w.shot.get(g.main) : undefined;
  const live = open.filter((f) => f.c.tag !== null && branch.includes(goalOf(tree, f.c.tag))).flatMap((f) => { const { state } = seen(deedOf(tree, f), now); return state === "go" || state === "wait" ? `${id(f.c.n)} «${f.c.title}»${state === "wait" ? " — ждёт" : ""}` : []; });
  const rest = queueOf(w).order.filter((x) => branch.some((b) => b.tag === (x.want ?? x.red).tag)).map(({ want, red }: Slot) => (want ? `${id(want.n)} «${open.find((f) => f.c.n === want.n)!.c.title}»` : `число «${w.def.numbers[red.number]!.title}»${red.part ? ` · ${red.part}` : ""}`));
  const load = loadText(w, g);
  return digestText(`Сводка цели «${titleOf(g)}»${s?.value === undefined ? "" : `: ${shown(s.value)} при цели ${w.def.numbers[g.main!]!.goal}`}${load ? `. Новых сессий не открываю: ${load}` : ""}`, mine, live, rest);
}
