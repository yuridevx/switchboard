// Запись тикета и её последствия: новый тикет и пост по ключу, правка прочитанного, событие о ссылке — и кому об этом сказать: страницам, людям,
// держателю, тем, кто закрытого ждал.
import { bySerial, errFields, forHuman, linkOf, newId, OUTCOME_WORD, prOf, ticketPath, utcWord, WORKSHOP, type WsOutcome, type WsTerm } from "@sb/protocol";
import type { Op } from "../../records.ts";
import type { PrEnd } from "../github/contract.ts";
import { sendTo } from "../reach/contract.ts";
import { cut, type Edit, edit, history, hot, idOf, LINE, lineOp, NAME, OPEN, peopleOf, said, type Shop, type Stored, watched } from "./base.ts";
import { decide, lacks, ring } from "./links.ts";
import { awoke, mention, toHolder } from "./wake.ts";

/** Новый тикет: что кладётся на доску. */
export type Fresh = { board: string; title: string; gist?: string; ready?: string; machine?: string; links?: string[]; urgent?: boolean; line?: string; by: string };
export const COLS = "board, title, gist, ready, machine, links, state, urgent, by, since, moved, rev";
export const fresh = (f: Fresh, now: number) => [f.board, f.title, f.gist ?? "", f.ready ?? "", f.machine ?? "", JSON.stringify(f.links ?? []), f.urgent ? 1 : 0, f.by, now, now, newId("w")];
/** Тикет ключа — последний: по записи keys, а ключа без записи — по колонке тикета. Параметры — ключ дважды. */
const KEY_OWNER = "n = COALESCE((SELECT n FROM keys WHERE key = ?), (SELECT max(n) FROM tickets WHERE key = ?))";
/** Пост по ключу лёг: t — тикет ключа, again — событие легло в открытый; rings — пути колец, чьи ссылки не легли: ссылка в пути — вторая. */
type Keyed = { t: Stored; again: boolean; key: string; rings: string[][] };

/** Пост по ключу: открытый тикет ключа получает счёт и строку «повтор N», нового тикета нет; открытого нет — тикет заводится, ключ
 *  переходит к нему. Ключ помнит закрытое: новый тикет первой строкой называет прежний тикет ключа и его исход. Одна пачка.
 *  Повтор — не движение тикета: час последней правки прежний. Ссылка повтора, замыкающая кольцо ожиданий, не ложится, событие идёт.
 *  again — событие легло в открытый тикет. */
export async function keyed(sh: Pick<Shop, "d" | "project" | "def">, key: string, f: Fresh, now: number): Promise<Keyed> {
  const { d, project } = sh;
  const open = `${KEY_OWNER} AND state <> 'closed'`, more = f.machine ?? "";
  const prev = await d.first<Pick<Stored, "n" | "state" | "outcome" | "moved" | "count" | "links">>(`SELECT n, state, outcome, moved, count, links FROM tickets WHERE ${KEY_OWNER}`, key, key);
  const had = prev && prev.state !== "closed" ? (JSON.parse(prev.links) as string[]) : null;
  const rings: string[][] = [];
  for (const l of had ? (f.links ?? []).filter((l) => !had.includes(l)) : []) { const path = await ring(sh, prev!.n, [l]); if (path) rings.push(path); }
  const laid = (f.links ?? []).filter((l) => !rings.some((path) => path[1] === l));
  const row = fresh({ ...f, links: laid }, now), links = JSON.stringify(laid), rev = row.at(-1) as string;
  const [again, made] = await d.batch([
    [`UPDATE tickets SET count = count + 1, machine = CASE WHEN ? = '' THEN machine WHEN machine = '' THEN ? ELSE machine || char(10) || ? END,
        links = CASE WHEN ? = '[]' THEN links ELSE (SELECT json_group_array(value) FROM (SELECT value FROM json_each(tickets.links) UNION SELECT value FROM json_each(?))) END,
        rev = ? WHERE ${open} RETURNING *`, more, more, more, links, links, newId("w"), key, key],
    [`INSERT INTO tickets (${COLS}, key) SELECT ?, ?, ?, ?, ?, ?, 'free', ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM tickets WHERE ${open}) RETURNING *`, ...row, key, key, key],
    ["INSERT INTO keys (key, n) SELECT ?, n FROM tickets WHERE rev = ? ON CONFLICT (key) DO UPDATE SET n = excluded.n", key, rev],
    [`INSERT INTO lines (n, at, by, text, sys) SELECT n, ?, ?, 'повтор ' || count || ' — ' || ?, ${LINE.again} FROM tickets WHERE ${open} AND count > 1 AND rev <> ?`, now, f.by, f.line ?? f.title, key, key, rev],
    // прежний тикет ключа закрыт, а событие вернулось: кто возьмёт новый, видит, чем кончился прежний
    ...(prev?.state === "closed" ? [lineOp({ text: `прежний тикет ключа ${idOf(project, prev.n)}: ${OUTCOME_WORD[prev.outcome!]}, ${utcWord(prev.moved)}; событий ключа в нём: ${prev.count}`, sys: LINE.service }, f.by, now, ["rev = ?", rev])] : []),
    ...(f.line ? [lineOp({ text: f.line, sys: LINE.words }, f.by, now, ["rev = ?", rev])] : []),
  ]);
  return { t: (again![0] ?? made![0]) as unknown as Stored, again: !!again!.length, key, rings };
}

/** Тикет лёг на доску человека: людей зовут на их устройства, каждого один раз. Зовут только здесь — когда тикет заведён на такой доске или
 *  перенесён на неё: строки, повторы по ключу и правки никого не зовут. Взятый там сессией — её дело (forHuman): людей зовут, когда она его
 *  отдаст. Тому, кто положил тикет сам, не шлют. У вопроса зов несёт час и
 *  то, что сессия делает без ответа. Не ушло — строка журнала. */
export async function asked(sh: Shop, t: { n: number; board: string; title: string; gist?: string; by: string; holder?: string | null }, term?: WsTerm): Promise<void> {
  const { env, w, fleet, project, def } = sh;
  if (!forHuman({ owner: def.boards[t.board]?.owner ?? "" }, t)) return;
  const id = idOf(project, t.n), text = [(t.gist ?? "").split("\n")[0]!.trim(), term ? `Ответа нет до ${utcWord(term.at)} — ${term.or}` : ""].filter(Boolean).join("\n");
  for (const to of (await peopleOf(sh)).filter((to) => to !== t.by)) {
    const miss = (why: Record<string, unknown>) => w.log.warn("человек не позван", { module: NAME, fleet, to, ticket: id, ...why });
    await sendTo({ env, fleet, platform: w.platform, fetch: w.fetch, log: w.log }, { to, title: t.title, text: text ? `${text} — ${id}` : id, kind: "ask", subject: id, path: ticketPath(id), force: true })
      .then((r) => void (r.devices.length || miss({ why: "устройств нет" })), (e: unknown) => miss(errFields(e)));
  }
}

/** Пост по ключу лёг на доску (keyed): о новом вопросе человеку зовут людей, в историю флота — строка с этим текстом, страницам — «изменилось». */
export async function spread(sh: Shop, p: Keyed, by: string, text: string): Promise<void> {
  for (const path of p.rings) sh.w.log.warn("ссылка поста по ключу не легла: замкнула бы кольцо ожиданий", { module: NAME, fleet: sh.fleet, ticket: path[0], key: p.key, link: path[1], ring: path.join(" → "), by });
  // первым: зов людей и история могут отказать, а запись на доске уже есть
  await said(sh);
  await watched(sh);
  if (!p.again) await asked(sh, p.t);
  await history(sh, { msg: "ticket", kind: p.again ? "repeat" : "post", who: by, text, data: { ticket: idOf(sh.project, p.t.n), board: p.t.board, state: p.t.state, by, key: p.key, count: p.t.count, ...(p.t.holder ? { holder: p.t.holder } : {}), ...hot(p.t) } });
}

/** Закрытие службой: исход, строка хронологии и слова держателю и ждущим. way — чем принято «сделано»: по этому полю считает мера. */
export const closing = (outcome: Exclude<WsOutcome, "dup">, why: string, fact?: string, way?: string) => ({
  kind: "close", set: { state: "closed" as const, holder: null, outcome, ...(fact ? { fact } : {}) }, lines: [{ text: `закрыл: ${OUTCOME_WORD[outcome]} — ${why}`, sys: LINE.service }], text: why, ...(way ? { data: { way } } : {}), closed: `закрыт: ${OUTCOME_WORD[outcome]} — ${why}`,
});

/** Правка тикета и её последствия — одна на службу, проверку, книгу и board_do. Прежнего держателя будит чужая правка (mine — своя; tick — слова соседа, ждут такта; quiet — делать ему нечего, узнает со следующей сводкой): его
 *  тикет изменился строкой или закрыт (closed — слова об этом), иначе он узнал бы о закрытии отказом на своём следующем действии. Тикетам,
 *  которые на закрытый ссылались, — строка с исходом; его же слышат сессия, которая спросила им человека, и та, что его поручила. Ответ — прошла ли: тикет сменился с чтения — не пишется ничего. */
export async function change(sh: Shop, t: Pick<Stored, "n" | "board" | "title" | "state" | "holder" | "rev" | "urgent">, c: Edit & { source: string; closed?: string; mine?: boolean; tick?: boolean; quiet?: boolean }): Promise<boolean> {
  // правка снимет записи о спросившей и поручившей вместе с тикетом; держателю о нём говорят отдельно
  const others = c.closed ? await sh.d.first<{ asker: string | null; gave: string | null }>("SELECT (SELECT asker FROM questions WHERE n = ?1 AND asker IS NOT ?2) AS asker, (SELECT asker FROM errands WHERE n = ?1 AND asker IS NOT ?2) AS gave", t.n, t.holder) : null;
  if (!(await edit(sh, t, c))) return false;
  const id = idOf(sh.project, t.n), same = c.set?.holder === undefined && !!c.lines?.length;
  if (c.closed && c.quiet) await sh.after(mention(sh, t.holder, `closed:${id}`, `— твой ${id} «${t.title}» ${c.closed}`));
  else if (!c.mine && (same || c.closed)) await sh.after(toHolder(sh, t.holder, c.source, c.closed ? { text: `— твой ${id} «${t.title}» ${c.closed}` } : { tick: c.tick }));
  if (c.closed) await sh.after(linked(sh, { links: [id], text: `тикет ${id} «${cut(t.title, 60)}» ${cut(c.closed)}`, source: c.source, by: c.by, done: c.set?.outcome === "done", ...others }));
  return true;
}

/** Событие о ссылке — запросе на слияние или тикете: строка службы в каждый открытый тикет проекта с такой ссылкой; word — исход запроса,
 *  он ложится фактом. «Слит» решает по тому же правилу, что факт «сделано» (proof). Тикету больше ничего не нужно — он закрыт этим фактом, и
 *  держателя не будят. Срок держит: его ставят на дело после слияния. Поручение принимает поручившая, вопрос закрывает человек, проверку без расписания
 *  спрашивает само «сделано» — им строка зовёт закрыть; ждёт другую ссылку или несёт число — называет, что его держит. Держателя тикета будит эта строка: она придёт ему сводкой.
 *  Сделан кусок (done), а тикет ждёт ещё других ссылок — делать держателю пока нечего: строка придёт со следующей сводкой, разбудит последний кусок.
 *  Тикет себе дождался — сессии говорят сразу, как и о его сроке: и на паузе, и роли без будильника запросов.
 *  Ответ человека на вопрос держателя (asker) — не кусок: он будит спросившую сразу, чего бы её тикет ни ждал ещё.
 *  Строку о закрытом тикете пишет тот, кто его закрыл (by): держателю, который закрыл сам, она не новость и его не будит.
 *  Ответ — номера тикетов. */
export async function linked(sh: Shop, o: { links: string[]; text: string; /** чем кончился запрос из ссылки; null — открыт снова */ end?: PrEnd | null; /** чем будят держателя; не назван — держателя не будят: строка придёт ему со следующей сводкой */ source?: string; pr?: boolean; /** чьё действие дало событие: строка — от него */ by?: string; /** закрыт «сделано» тикет из ссылок */ done?: boolean; /** номера сессий, спросившей человека закрытым тикетом и поручившей его: исход говорят и им */ asker?: string | null; gave?: string | null }): Promise<string[]> {
  const { d, project, def } = sh, now = Date.now(), by = o.by ?? WORKSHOP;
  const refs = new Set(o.links.map((l) => prOf(l) ?? l));
  // исход — раньше чтения: он есть и у ссылки, которая ляжет позже, а из двух событий рядом позднее видит оба
  if (o.end !== undefined) await d.batch([...refs].map((l) => decide(l, o.end!)));
  let hit = (await d.all<Pick<Stored, "n" | "board" | "title" | "state" | "holder" | "links" | "rev" | "urgent"> & { passes: number | null; term: number }>(`SELECT n, board, title, state, holder, links, rev, urgent, (SELECT passes FROM errands e WHERE e.n = tickets.n) AS passes, n IN (SELECT n FROM terms) AS term FROM tickets WHERE ${OPEN} AND links <> '[]'`))
    .flatMap((t) => { const got = (JSON.parse(t.links) as string[]).map((l) => prOf(l) ?? l).filter((l) => refs.has(l)); return got.slice(0, 1).map((link) => ({ ...t, link })); });
  const sessions = o.asker || o.gave ? await sh.sessions() : [], other = (serial?: string | null) => { const row = bySerial(sessions, serial); return row && row.callsign !== by ? row.serial : undefined; }, asked = other(o.asker);
  // держит ссылающийся тикет — исход придёт ей его строкой
  for (const who of new Set([asked, other(o.gave)])) if (who && !hit.some((t) => t.holder === who)) await toHolder(sh, who, o.source ?? "ticket", { text: `— твой ${o.text}` });
  if (!hit.length) return [];
  // чего тикету не хватает теперь
  const left = o.end?.word === "merged" || o.done ? await lacks(sh, hit, () => false) : null;
  const closed = new Set<number>();
  // тикет сменился с чтения — строка ляжет в него, как в прочие; закрыт — ни строки, ни побудки
  if (o.end?.word === "merged") for (const t of hit) if (t.passes === null && !t.term && !forHuman({ owner: def.boards[t.board]?.owner ?? "" }, t) && !left!.get(t.n)!.length && (await change(sh, t, { ...closing("done", o.text, `запрос ${t.link} слит`, "pr"), by, source: "pr", quiet: true }))) closed.add(t.n);
  const all = hit.map((t) => idOf(project, t.n));
  hit = hit.filter((t) => !closed.has(t.n));
  const waits = (t: (typeof hit)[number]) => !!left?.get(t.n)!.some((x) => x.kind === "wait"), calls = new Set(!o.source ? [] : o.done ? hit.filter((t) => (asked && t.holder === asked) || !waits(t)) : hit);
  // тикет себе дождался: ждала сессия, а не мастерская, и говорят ей, как о сроке, — мимо паузы и будильников роли
  const own = (t: (typeof hit)[number]) => t.passes === 0 && calls.has(t) && !waits(t);
  const textOf = (t: (typeof hit)[number]) => {
    if (o.end?.word !== "merged") return o.text;
    const lack = left!.get(t.n)!, number = lack.find((x) => x.kind === "number");
    // проверку без расписания спросит само «сделано»
    const rest = lack.filter((x) => x.kind === "wait" || def.checks[linkOf(x.link).name]?.every);
    return `${o.text} — ${number ? `тикет числа ${number.link} закроет книга метрик, когда число в цели` : rest.length ? `тикет ещё ждёт ${rest.map((x) => x.text).join(", ")}` : "тикет можно закрыть: сделано"}`;
  };
  // метка тикета прежняя: строка его полей не меняет, и чужую правку рядом она не отменяет
  const laid = hit.length ? await d.batch(hit.flatMap((t): Op[] => [
    lineOp({ text: textOf(t), sys: own(t) ? LINE.told : LINE.service }, by, now, [`n = ? AND ${OPEN}`, t.n]),
    [`UPDATE tickets SET moved = ? WHERE n = ? AND ${OPEN} RETURNING n`, now, t.n],
  ])) : [];
  hit = hit.filter((_, i) => laid[2 * i + 1]!.length);
  for (const t of hit)
    await history(sh, { msg: "ticket", kind: "fact", who: by, text: textOf(t), data: { ticket: idOf(project, t.n), board: t.board, state: t.state, by, link: t.link, ...(t.holder ? { holder: t.holder } : {}), ...(o.end ? { word: o.end.word } : {}), ...hot(t) } });
  // строка в тикете остаётся при любом ответе
  for (const t of hit.filter(own)) await awoke(sh, t, by, textOf(t));
  for (const holder of new Set(hit.filter((t) => calls.has(t) && !own(t)).map((t) => t.holder))) await toHolder(sh, holder, o.source!, { pr: o.pr });
  await said(sh);
  return all;
}
