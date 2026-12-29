// Действие с тикетом — board.do: завести, дописать, взять, отдать, поручить, перенести, слить, закрыть. Вызов разбирается один раз (Call): кто, чьё
// слово, какой срок; каждое действие отвечает, что меняется у тикета (Turn), и ничего не пишет; пишет и говорит кому следует act — одинаково для всех.
import { LINE_MAX, SERVICE } from "@memory/core";
import { boardDo, forHuman, HUMAN, type InputOf, kindOf, newId, type Note, OUTCOME_WORD, type OutputOf, Refusal, sealed, type SessionRow, termMs, utcWord, WS_GIST_LINES, WS_TITLE_MAX, type WsDo } from "@sb/protocol";
import { type Bound, type Ctx, handle } from "../../env.ts";
import type { Op } from "../../records.ts";
import { cited } from "../analytics/contract.ts";
import { keep } from "../secrets/contract.ts";
import { applied, asking, askerOp, AWAITS, boardIn, checksOf, cut, deskOf, type Edit, errandOp, full, history, holderName, hot, idOf, type Line, LINE, lineOp, onTime, OPEN, ownOf, parse, placeIn, questionOf, roleIn, ROW, type Row, said, type Shop, shopOf, shopOfTicket, type Stored, type Term, termOps, tookLine, watched } from "./base.ts";
import { type Actor, closes, type Errand, give, giveBack, type Hand, type Handing, own as ownErrand, pass, unfit } from "./errands.ts";
import { accepts, crew, deliver, errandsOf, handed, handOf, wasOf } from "./hands.ts";
import { closable, proof, ring, ringless, vain, vetted } from "./links.ts";
import { rowOf } from "./read.ts";
import { asked, change, closing, COLS, type Fresh, fresh, keyed, spread } from "./ticket.ts";
import { handsIn, rouse, toHolder } from "./wake.ts";

type Input = InputOf<typeof boardDo>;
type Answer = OutputOf<typeof boardDo>;
/** Кто вызвал: адрес; holder — чем он записан держателем: человек — адресом, сессия — постоянным номером; role — его роль в мастерской. */
type Caller = { addr: string; human: boolean; holder: string | null; role?: string };
/** Вызов: что просят, кто, слово человека (spoke) и срок. */
type Call = { i: Input; ctx: Ctx; sh: Shop; sessions: SessionRow[]; now: number; me: Caller; spoke?: { by: string; text: string; words: string }; term?: Term };
/** Вызов о прочитанном тикете: question — им спрошен человек: кем и до какого часа; mine — держит вызвавший; errand и hand — его поручение и чьи руки, acting — вызвавший глазами правил поручения. */
type Case = Call & { id: string; was: Stored; mine: boolean; question: { asker?: string; term?: number }; errand?: Errand; hand: Hand; acting: Actor };
/** Что меняет действие: поля тикета, строки хронологии, данные строки истории. closed — слова о закрытии; to — кому уходит поручение; also и guard —
 *  записи и условие на другой тикет (слияние), fellow — его держатель: строка о слиянии ему побудкой. */
type Turn = { set?: NonNullable<Edit["set"]>; lines?: Line[]; data?: Record<string, unknown>; closed?: string; to?: Handing; also?: Edit["also"]; guard?: Op; fellow?: string | null };

/* ===== Что проверяют все ===== */

const bad = (why: string) => new Refusal("bad_input", why);
const need = <T>(v: T | undefined, why: string): T => {
  if (v === undefined) throw bad(why);
  return v;
};
/** Тикет сменился между чтением и записью. */
const stale = (id: string) => new Refusal("changed", `тикет ${id} изменился, пока шла правка: перечитай его — board_get {ticket} — и повтори`);
const ownerOf = ({ def }: Shop, board: string): string | undefined => def.boards[board]?.owner;
async function load({ sh }: Call, n: number, name: string): Promise<Stored> {
  const s = await sh.d.first<Stored>("SELECT * FROM tickets WHERE n = ?", n);
  if (!s) throw new Refusal("no_ticket", `тикета ${name} нет`);
  if (s.state === "closed") throw new Refusal("closed", `тикет ${name} закрыт (${OUTCOME_WORD[s.outcome!]}): заведите новый — board_do {do: "post"}`);
  return s;
}
/** Кто пришёл: человек (с устройства или своим Claude) либо сессия. asker — запрос шлёт машина от имени открывшей сессии: та бывает и на другой
 *  машине. */
function callerOf({ i, ctx, sh, sessions }: Pick<Call, "i" | "ctx" | "sh" | "sessions">): Caller {
  const { addr, person } = ctx.who, kind = kindOf(addr);
  if (i.asker !== undefined && kind !== "machine") throw bad("asker называет только машина: поручение — от того, кто зовёт board_do");
  if (i.asker === undefined && (kind === "person" || kind === "device")) return { addr: person, human: true, holder: person };
  const row = sessions.find((s) => s.callsign === (i.asker ?? addr)), role = roleIn(sh.def, sh.project, row);
  if (i.asker !== undefined && !row?.serial) throw new Refusal("not_given", `сессии ${i.asker} в картине нет: поручать не от кого`);
  return { addr: i.asker ?? addr, human: false, holder: row?.serial ?? null, ...(role ? { role } : {}) };
}
const actorOn = ({ sh, me }: Call, board: string): Actor => ({ serial: me.human ? null : me.holder, human: me.human, owner: me.role === ownerOf(sh, board) });
/** Слово человека: кто сказал и где — из записи истории флота, а не из вызова; строка встаёт от его имени. Его фразы в тикете нет: смысл с контекстом
 *  пишет сессия (line, у действий, где она — своя строка), фраза остаётся в разговоре, и на неё ведёт ссылка. */
async function spokenIn(i: Input, ctx: Ctx, sh: Shop, sessions: SessionRow[], me: Caller): Promise<Call["spoke"]> {
  if (!i.word) return undefined;
  const session = i.word.session ?? (me.human ? undefined : me.addr);
  if (!session) throw bad("word: назовите session — кому человек это сказал");
  const said = await cited(ctx, sessions, sh.project, { session, text: i.word.text }, "Строку от имени человека в тикет пишет только его сообщение; пересказ — своей строкой (line)");
  return { by: said.who, text: `${(MEANS.has(i.do) && i.line) || "слово человека"} (сообщение ${said.id} в разговоре ${session})`, words: said.words };
}
/** Чьё слово легло и чем начинается — в ответ: спросившая видит, то ли сообщение нашлось. */
const heard = (spoke: Call["spoke"]) => (spoke ? { said: { by: spoke.by, text: cut(spoke.words, 120) } } : {});
function termIn(i: Input, now: number): Term | undefined {
  if ((i.in === undefined) !== (i.or === undefined)) throw bad("срок — час и что будет сделано, когда он придёт: in и or вместе");
  if (i.when && i.in === undefined) throw bad("when — к сроку: час, раньше которого команда может ответить, и что тогда сделаешь — in и or");
  return i.in === undefined ? undefined : { at: now + termMs(i.in), or: i.or!, ...(i.when ? { when: i.when } : {}) };
}
/** Строка хронологии о сроке. */
const termLine = (t: Term): Line => ({ text: `срок ${utcWord(t.at)}${t.when ? " или раньше, по команде" : ""}: ${t.or}`, sys: LINE.service });
/** Срок называет тот, на ком тикет после действия: держатель — своему, роль-хозяин доски — свободному; человек — любому. Свободному
 *  на доске человека — тот, кто его туда кладёт. Слова человека не ждут: свободным на его доску сессия кладёт либо вопрос со сроком, либо
 *  то, что он сам просил показать, — с его словом. Команду к сроку (when) — только держатель-сессия: она идёт на его машине. */
function mayTerm({ i, sh, me, spoke, term }: Call, t: Pick<Stored, "state" | "holder" | "board">, asker?: string): void {
  const owner = ownerOf(sh, t.board);
  if (t.state === "free" && owner === HUMAN && !me.human && ["post", "move", "give"].includes(i.do) && !term && !spoke)
    throw bad("слова человека не ждут: делай по рекомендации, а вопрос положи с in и or — до какого часа он открыт и что ты делаешь без ответа; просил показать сам — word с его сообщением");
  if (!term) return;
  if (t.state === "closed") throw bad("закрытому тикету срок не нужен");
  if (term.when && (me.human || t.state !== "taken" || t.holder !== me.holder)) throw new Refusal("not_yours", "команда (when) идёт на машине держателя, и ставит её он сам: возьми тикет — take, in, or и when одним вызовом");
  if (me.human || (t.state === "taken" ? t.holder === me.holder : owner === HUMAN ? i.do !== "add" || asker === me.holder : me.role === owner)) return;
  throw new Refusal("not_yours", `срок тикету называет его держатель, а свободному — роль-хозяин доски (${owner}) и человек`);
}
/** Кому отдают: сессия проекта по позывному или живой работник роли. asker — номер поручившей: вернуть ей можно и тогда, когда с ней человек. */
async function taker({ sh, sessions, me }: Call, to: string, asker?: string): Promise<SessionRow & { serial: string }> {
  const role = kindOf(to) !== "session" && sh.def.roles[to] ? to : undefined;
  const s = role ? await handsIn(sh, role, me.human ? null : me.holder) : sessions.find((x) => x.callsign === to), why = role ? undefined : unfit(s, sh.project, !!asker && s?.serial === asker);
  if (role && !s) throw new Refusal("not_given", `у роли ${role} некому: нужен живой работник, с которым не говорит человек`);
  if (why || !s?.serial) throw new Refusal("not_given", `${to}: ${why ?? "у сессии нет постоянного номера"}`);
  return { ...s, serial: s.serial };
}
/** Не дошло до держателя — вызвавшему отказ с причиной; тикет уже там, где был. */
const missed = (to: string, why: string | undefined): void => { if (why) throw new Refusal("not_given", `${to} поручение не получила: ${why}`); };
/** Чужой взятый тикет возвращают на доску, правят, переносят, снимают с него ссылки, делают срочным и закрывают («снято», «ложная тревога»)
 *  человек — сам или словом, которое привела сессия, — и роль-хозяин доски; поручение — и поручившая. */
function ours({ sh, sessions, me, id, was, mine, errand, spoke }: Case): void {
  const owner = ownerOf(sh, was.board);
  if (was.state === "taken" && !mine && !me.human && !spoke && me.role !== owner && !(errand && me.holder === errand.asker))
    throw new Refusal("not_yours", `тикет ${id} держит ${holderName(was.holder!, sessions)}: вернуть на доску, править, перенести, снять с него ссылку, сделать срочным и закрыть чужой тикет может ${errand ? "поручившая, " : ""}человек (его просьба — word {text}) и роль-хозяин доски (${owner}). Остальные дописывают строку (line): держатель её увидит`);
}
/** Закрыть, слить и переписать поручение — строже: держателю нельзя и своё. */
const over = (c: Case): void => (c.errand ? closes(c.hand, c.acting) : ours(c));
const reason = (i: Input, act: string): string => need(i.line, `${act} — со строкой line: кто решил и почему`);
/** Строка службы о действии; пояснение вызвавшего — в ней же. */
const did = (i: Input, word: string, sys: number = LINE.service): Line => ({ text: i.line ? `${word} — ${i.line}` : word, sys });
/** Действия, где line со словом человека — его смысл. У остальных она о самом действии: чем кончилось, что сделано. */
const MEANS = new Set<WsDo>(["post", "add", "edit"]);
/** Слова того, кто действует, — своей строкой, отдельно от слов службы. */
const own = (i: Input): Line[] => (i.line && !(i.word && MEANS.has(i.do)) ? [{ text: i.line, sys: LINE.words }] : []);
const linksOf = (t: Pick<Stored, "links">): string[] => JSON.parse(t.links) as string[];
/** Кого записать спросившей: сессию, которая кладёт тикет на доску человека. */
const askerOf = ({ sh, me }: Call, board: string): string | undefined => (ownerOf(sh, board) === HUMAN && kindOf(me.addr) === "session" ? me.holder ?? me.addr : undefined);

/** Значимые слова текста: от четырёх знаков, без повторов — предлоги и союзы сходства не дают. */
const keyWords = (text: string): string[] => [...new Set(text.toLowerCase().match(/[\p{L}\d]{4,}/gu) ?? [])];
/** Сколько похожих называет ответ на пост. */
const SIMILAR_MAX = 5;

/** Похожие открытые тикеты: слова заголовка одного стоят в заголовке и сути другого — не меньше двух и не меньше половины, в любую
 *  сторону. Слово сверяется буква в букву: без окончаний лишних похожих вдвое больше, а дублей названо столько же (53 слитых дубля, 24 дек. 2026). Ближе — больше общих слов. */
function similar(title: string, gist: string, open: Row[]): Row[] {
  const mine = keyWords(title), text = `${title} ${gist}`;
  const common = (words: string[], hay: string) => {
    const low = hay.toLowerCase(), hits = words.filter((w) => low.includes(w)).length;
    return hits >= 2 && hits * 2 >= words.length ? hits : 0;
  };
  return open.map((s) => ({ s, hits: Math.max(common(mine, `${s.title} ${s.gist}`), common(keyWords(s.title), text)) })).filter((x) => x.hits).sort((a, b) => b.hits - a.hits).slice(0, SIMILAR_MAX).map((x) => x.s);
}

/** Замечания к части для людей — подсказка, запись прошла: человек читает заголовок, суть и строки глазами. Мера строки и шаблон
 *  служебного — те же, что у страниц памяти. */
function notesOf(i: { title?: string; gist?: string; ready?: string; line?: string; or?: string }): Note[] {
  const notes: Note[] = [];
  const cut = (l: string) => (l.length > 60 ? `${l.slice(0, 60)}…` : l);
  if (i.title && i.title.length > WS_TITLE_MAX) notes.push({ sign: "длинно", text: `заголовок — ${i.title.length} знаков при мере ${WS_TITLE_MAX}: в заголовке — что болит, одной фразой; остальное — в суть (gist) и часть для машин (machine). Переписать — do: "edit"` });
  const gist = (i.gist ?? "").split("\n").filter((l) => l.trim());
  if (gist.length > WS_GIST_LINES) notes.push({ sign: "длинно", text: `суть — ${gist.length} строк при мере ${WS_GIST_LINES}: в сути — что и зачем; журналы, шаги и сырьё — в часть для машин (machine). Переписать — do: "edit"` });
  const people = [i.title, ...gist, i.ready, i.line, i.or].filter((l): l is string => !!l);
  const long = [...gist, i.ready, i.line, i.or].find((l) => l !== undefined && l.length > LINE_MAX);
  if (long) notes.push({ sign: "длинно", text: `«${cut(long)}» — строка в ${long.length} знаков при мере ${LINE_MAX}: строка для людей — одна фраза; подробности — в часть для машин (machine)` });
  for (const l of people) {
    const hit = SERVICE.exec(l);
    if (hit) { notes.push({ sign: "служебное", text: `«${hit[0]}» в строке «${cut(l)}» — путь, имя инструмента или номер тикета в части для людей: человек по ним не пойдёт. Назови вещь человеческим именем, а это перенеси в machine или links` }); break; }
  }
  return notes;
}

const noted = (i: Parameters<typeof notesOf>[0]) => { const notes = notesOf(i); return notes.length ? { notes } : {}; };

/* ===== Новый тикет ===== */

async function post(c: Call): Promise<Answer> {
  const { i, ctx, sh, sessions, now, me, spoke, term } = c, { d, def, project } = sh;
  if (i.key !== undefined && (spoke || term)) throw bad("слово человека (word) и срок (in, or) — не посту службы по ключу");
  // человек назвал роль — это не поручение: тикет ждёт её на доске, а письмо от человека сняло бы с неё побудки
  const theirs = me.human && i.to !== undefined && kindOf(i.to) !== "session" ? deskOf(sh, i.to) ?? need(i.board, `ни роли ${i.to} с доской, ни доски событий в мастерской нет: назови доску — board`) : undefined;
  // себе — ожидание: письма не везут, условие готовности не нужно, а будит его срок или ссылка
  const taking = i.to === undefined || theirs ? undefined : await taker(c, i.to, me.holder ?? undefined), given = taking && give(actorOn(c, ""), taking.serial), self = ownErrand(given?.errand);
  if (given && (i.key !== undefined || (term && !self))) throw bad("поручению (to) ни ключ (key), ни срок (in, or) не нужны: срок назовёт тот, у кого оно");
  if (self && !term && !i.links?.length) throw bad("тикет себе — для ожидания: назови час (in, or) или то, чего ждёшь (links); дело берут с доски — take");
  if (given && !self) need(i.ready?.trim() || undefined, "поручению нужно условие готовности: ready — по нему ты его и примешь");
  const board = boardIn(sh, need(i.board ?? theirs ?? (given || me.human ? def.roles[me.role ?? ""]?.boards[0] ?? def.events ?? Object.keys(def.boards)[0] : undefined), "новому тикету нужна доска: board"));
  const title = need(i.title, "новому тикету нужен заголовок: title"), notes = noted(i);
  closable(def, i.links ?? []);
  await vetted(ctx, sh, null, i.links ?? []);
  if (self && !term && (await vain(sh, i.links!))) throw bad(`ждать нечего: ${i.links!.join(", ")} — уже кончилось, или о нём никто не скажет. Делай сразу либо назови час: in и or`);
  const f: Fresh = { board, title, gist: i.gist, ready: i.ready, machine: i.machine, links: i.links, urgent: i.urgent, line: i.line, by: me.addr }, state = given ? "taken" as const : "free" as const;
  if (i.key !== undefined) {
    const p = await keyed(sh, i.key, f, now), { t } = p, asker = p.again ? undefined : askerOf(c, t.board);
    if (asker) await d.batch([askerOp(asker, ["n = ?", t.n])]);
    ctx.after(spread(sh, p, me.addr, i.line ?? title));
    return { id: idOf(project, t.n), state: t.state, board: t.board, count: t.count, ...notes };
  }
  mayTerm(c, { state, holder: taking?.serial ?? null, board });
  const asker = given ? undefined : askerOf(c, board);
  const open = self ? [] : await d.all<Row>(`SELECT ${ROW} FROM tickets WHERE ${OPEN} AND NOT ${AWAITS}`), row = fresh(f, now), it: Op = ["rev = ?", row.at(-1)!];
  const lines: Line[] = [
    ...own(i), ...(spoke ? [{ by: spoke.by, text: spoke.text, sys: LINE.words }] : []), ...(term ? [termLine(term)] : []),
    ...(taking && !self ? [{ text: `поручил ${taking.callsign}`, sys: LINE.passed }] : []),
  ];
  const [made] = await d.batch([
    [`INSERT INTO tickets (${COLS}, holder) VALUES (?, ?, ?, ?, ?, ?, '${state}', ?, ?, ?, ?, ?, ?) RETURNING n`, ...row, taking?.serial ?? null],
    ...lines.map((l) => lineOp(l, me.addr, now, it)), ...(term ? termOps(term, it) : []), ...(given ? [errandOp(given.errand, it)] : []), ...(asker ? [askerOp(asker, it)] : []),
  ]);
  const n = (made![0] as { n: number }).n, id = idOf(project, n), like = similar(title, i.gist ?? "", open).map((s) => rowOf(project, s, sessions));
  await watched(sh);
  if (term) await onTime(sh, n, term);
  if (given && !self) {
    const why = await deliver(sh, { n, title, gist: i.gist ?? "", ready: i.ready ?? "", machine: i.machine ?? "" }, given, { from: me.addr, line: i.line });
    // не дошло — тикета не было: держать его некому, а поручившая зовёт другую
    if (why) await d.batch(["tickets", "lines", "errands", "questions"].map((x): Op => [`DELETE FROM ${x} WHERE n = ?`, n]));
    missed(taking.callsign, why);
  }
  ctx.after(said(sh));
  // слово человека такта не ждёт: хозяйку доски зовут сразу — одну и одним путём. Доску она не смотрит — новое на ней назовёт строка
  const { owner, title: desk } = def.boards[board]!, role = def.roles[owner];
  if (me.human && role) ctx.after(rouse(sh, owner, "said", role.boards.includes(board) ? undefined : `— новый на доске «${desk}»: ${id} «${title}» — от ${me.addr}`, true));
  ctx.after(history(sh, { msg: "ticket", kind: "post", who: me.addr, text: title, data: { ticket: id, board, state, by: me.addr, ...(taking ? { holder: taking.serial, to: taking.callsign } : {}), ...hot(f) } }));
  ctx.after(asked(sh, { n, ...f, holder: taking?.serial }, term));
  return { id, state, board, ...heard(spoke), ...(like.length ? { similar: like } : {}), ...notes };
}

/* ===== Действия с прочитанным тикетом ===== */

const PARTS = [["заголовок", "title"], ["суть", "gist"], ["условие", "ready"]] as const;
const ACTIONS: Record<Exclude<WsDo, "post">, (c: Case) => Turn | Promise<Turn>> = {
  add({ i, spoke, term }) {
    if (i.line === undefined && i.machine === undefined && i.links === undefined && i.unlink === undefined && !spoke && !term) throw bad(`${i.do === "edit" ? "переписать нечего: title, gist, ready," : "дописать нечего:"} line, machine, links, unlink, срок (in и or) или word`);
    return { lines: own(i) };
  },
  edit(c) {
    const { i, was } = c, parts = PARTS.filter(([, k]) => i[k] !== undefined && i[k] !== was[k]);
    // меняют не слова, а ссылки, строку, часть для машин или срок — это и есть add, с его правами
    if (!parts.length) return ACTIONS.add(c);
    over(c);
    const set = Object.fromEntries(parts.map(([, k]) => [k, i[k]!])) as NonNullable<Turn["set"]>;
    // прежний заголовок уходит в строку: хронология не теряет, что было
    return { set, lines: [did(i, `переписал: ${parts.map(([word]) => word).join(" / ")}${set.title !== undefined ? ` — было «${was.title}»` : ""}`)] };
  },
  take({ i, me, id, was, sessions }) {
    if (!me.holder) throw bad("взять тикет может сессия флота или человек");
    if (was.state === "taken") throw new Refusal("taken", `тикет ${id} уже взят: держит ${holderName(was.holder!, sessions)}`);
    return { set: { state: "taken", holder: me.holder }, lines: [did(i, "взял", i.line ? LINE.tookWhy : LINE.took)] };
  },
  async give(c) {
    const { i, sh, id, was, mine, errand, hand, acting, sessions } = c;
    if (was.state !== "taken") throw bad(`тикет ${id} никто не держит: он свободен`);
    reason(i, "отдать");
    const to = i.to !== undefined ? pass(hand, acting, errand ? (await taker(c, i.to, errand.asker)).serial : i.to) : errand ? giveBack({ ...hand, errand }, acting, accepts(sh.project, sessions, errand)) : over(c);
    if (!to || to.kind === "board") return { set: { state: "free", holder: null }, lines: [did(i, mine ? "отдал" : `вернул на доску от ${holderName(was.holder!, sessions)}`)] };
    const name = holderName(to.holder, sessions);
    return { to, set: { state: "taken", holder: to.holder }, lines: [did(i, `${to.kind === "back" ? "вернул" : "передал"} ${name}`, LINE.passed)], data: { to: name } };
  },
  move(c) {
    const { i, sh, id, was } = c, board = boardIn(sh, need(i.board, "куда перенести: board"));
    if (board === was.board) throw bad(`тикет ${id} уже на доске ${board}`);
    ours(c);
    return { set: { board }, lines: [did(i, `перенёс: ${sh.def.boards[was.board]?.title ?? was.board} → ${sh.def.boards[board]!.title}`)] };
  },
  async merge(c) {
    const { i, ctx, sh, me, now, id, was } = c, into = need(i.into, "с каким тикетом слить: into"), t = parse(into);
    if (t.project !== sh.project || t.n === was.n) throw bad(`слить можно с другим тикетом проекта ${sh.project}`);
    const target = await load(c, t.n, into);
    over(c);
    reason(i, "слить");
    // ссылки, данные самим слиянием, ложатся в основной тикет — та же проверка, что при записи; ссылка дубля на основной в него не идёт
    const had = linksOf(target), carried = linksOf(was).filter((l) => l !== into), links = [...new Set([...had, ...carried, ...(i.links ?? [])])];
    closable(sh.def, links);
    await vetted(ctx, sh, target.n, (i.links ?? []).filter((l) => !had.includes(l) && !carried.includes(l)), was.n);
    // ссылки дубля переезжают в основной тикет: кольца они замкнуть не должны; сам дубль закрывается — через него путь не идёт
    await ringless(sh, target.n, carried.filter((l) => !had.includes(l)), was.n);
    return {
      set: { state: "closed", holder: null, outcome: "dup" }, lines: [did(i, `слил с ${into}`)], data: { into }, closed: `слит с ${into} — ${i.line}`,
      guard: [" AND (SELECT rev FROM tickets WHERE n = ?) = ?", target.n, target.rev], fellow: target.state === "taken" && target.holder !== me.holder ? target.holder : null,
      // строки переезжают в тикет, с которым слили; часть для машин и ссылки — и тикета, и данные самим действием — дописываются туда же
      also: ([done, ...mark]) => [
        [`UPDATE lines SET n = ? WHERE n = ? AND ${done}`, target.n, was.n, ...mark],
        [`UPDATE tickets SET machine = ?, links = ?, moved = ?, rev = ? WHERE n = ? AND ${done}`, [target.machine, was.machine, i.machine].filter(Boolean).join("\n"),
          JSON.stringify(links), now, newId("w"), target.n, ...mark],
        lineOp({ text: `слит ${id} «${was.title}» — ${i.line}`, sys: LINE.service }, me.addr, now, [`n = ? AND ${done}`, target.n, ...mark]),
        // ключи дубля переходят к основному тикету: следующее событие ключа — строка «повтор» в нём, а не новый тикет
        [`UPDATE keys SET n = ? WHERE n = ? AND ${done}`, target.n, was.n, ...mark],
        [`INSERT INTO keys (key, n) SELECT key, ? FROM tickets WHERE n = ? AND key IS NOT NULL AND ${done} ON CONFLICT (key) DO NOTHING`, target.n, was.n, ...mark],
      ],
    };
  },
  async close(c) {
    const { i, ctx, sh, me, was, mine, errand } = c, outcome = need(i.outcome, "чем закрыть: outcome — done, dropped или false");
    if (outcome === "dup") throw bad(`дубль закрывает слияние: board_do {do: "merge", ticket, into}`);
    if (outcome === "done" && !me.human && asking(sh.def, was, c.question)) {
      if (!c.spoke) throw new Refusal("no_fact", "это вопрос человеку: «сделано» ему — только ответ человека. Он ответил тебе в разговоре — приведи начало его ответа: word {text}");
      const reply = replied(c.spoke);
      return { ...reply, lines: [...own(i), ...reply.lines] };
    }
    over(c);
    // «сделано» — только с фактом: человек закрывает сам, сессии факт называет proof; у поручения условие назвала поручившая — её слово и есть приёмка
    const by = outcome !== "done" ? undefined : me.human ? { fact: `подтвердил человек ${me.addr}`, way: "human" }
      : ownErrand(errand) ? { fact: reason(i, "закрыть тикет себе"), way: "self" } : errand ? { fact: `принял поручивший ${me.addr}: ${reason(i, "принять поручение")}`, way: "asker" } : await proof(ctx, sh.d, sh.project, sh.def, { ...was, links: JSON.stringify(relinked(c)) }, mine, me.addr, await accepted(c));
    if (!by) reason(i, `«${OUTCOME_WORD[outcome]}»`);
    return { set: { state: "closed", holder: null, outcome, ...(by ? { fact: by.fact } : {}) }, lines: [...own(i), { text: `закрыл: ${OUTCOME_WORD[outcome]}`, sys: LINE.service }], ...(by ? { data: { way: by.way } } : {}), closed: `закрыт: ${OUTCOME_WORD[outcome]} — ${[by?.fact, (!by || me.human) && i.line].filter(Boolean).join(": ")}` };
  },
  urgent(c) {
    ours(c);
    const off = c.i.urgent === false;
    return { set: { urgent: off ? 0 : 1 }, lines: [did(c.i, off ? "снял срочность" : "пометил срочным")] };
  },
};

/** Приёмка роли-хозяина доски: последней тикет держала другая сессия — своё принимает только факт. */
async function accepted({ i, sh, me, was, mine }: Case): Promise<string | undefined> {
  if (mine || !me.role || me.role !== ownerOf(sh, was.board)) return undefined;
  const last = await sh.d.first<{ by: string }>(`SELECT by FROM lines WHERE n = ? AND ${tookLine("sys")} ORDER BY rowid DESC`, was.n);
  return last && kindOf(last.by) === "session" && last.by !== me.addr ? `принял хозяин доски ${me.addr}: ${reason(i, "принять чужую работу")}` : undefined;
}
/** Ссылки тикета после действия: названные им ложатся и снимаются до того, как «сделано» ищет факт. */
const relinked = ({ i, was }: Pick<Case, "i" | "was">): string[] => [...new Set([...linksOf(was), ...(i.links ?? [])])].filter((l) => !i.unlink?.includes(l));
/** Часть для машин и ссылки — любому действию, кроме слияния: там они ложатся в основной тикет. Снятая ссылка больше не держит и не служит
 *  основанием, поэтому у чужого взятого тикета её снимает тот, кому можно его править. */
async function carried(c: Case): Promise<Turn> {
  const { i, ctx, sh, was } = c, had = linksOf(was), gone = (i.unlink ?? []).filter((l) => had.includes(l));
  if (gone.length) ours(c);
  const links = relinked(c);
  if (i.links) closable(sh.def, links);
  await vetted(ctx, sh, was.n, (i.links ?? []).filter((l) => !had.includes(l)));
  return {
    set: {
      ...(i.machine ? { machine: [was.machine, i.machine].filter(Boolean).join("\n") } : {}),
      ...(i.links || gone.length ? { links: JSON.stringify(links) } : {}),
    },
    ...(gone.length ? { lines: [{ text: `снял ссылки: ${gone.join(", ")}`, sys: LINE.service }] } : {}),
    also: ([done, ...mark]) => (gone.length ? [[`DELETE FROM answers WHERE n = ? AND name IN (SELECT value FROM json_each(?)) AND ${done}`, was.n, JSON.stringify(checksOf(gone)), ...mark]] : []),
  };
}
/** Вопрос человеку никого не держал; взяли его или унесли с доски — держит, и его ссылка, замыкающая кольцо, уходит. */
async function unringed({ i, sh, was }: Case, set: NonNullable<Turn["set"]>): Promise<Turn> {
  if ((i.do !== "take" && i.do !== "move") || was.state !== "free" || ownerOf(sh, was.board) !== HUMAN || (set.state !== "taken" && ownerOf(sh, set.board ?? was.board) === HUMAN)) return {};
  const links = linksOf({ links: set.links ?? was.links }), rings: string[] = [];
  for (const l of links) if (await ring(sh, was.n, [l], { holds: true })) rings.push(l);
  return rings.length ? { set: { links: JSON.stringify(links.filter((l) => !rings.includes(l))) }, lines: [{ text: `снял ссылки: ${rings.join(", ")} — замкнули бы кольцо ожиданий`, sys: LINE.service }] } : {};
}
/** Человек ответил на вопрос с его доски — вопрос закрыт этим ответом. */
const replied = (said: { by: string; text: string }) => closing("done", `ответил человек ${said.by}: ${cut(said.text)}`, `ответил человек ${said.by}`, "human");
/** Строка человека в вопросе на его доске — сама или словом сессии — и есть ответ. Назвал заодно новый час — вопрос открыт. */
function answered({ i, sh, me, was, question, spoke, term }: Case): ReturnType<typeof closing> | undefined {
  const said = i.do !== "add" || term ? undefined : spoke ?? (me.human && i.line ? { by: me.addr, text: i.line } : undefined);
  return said && asking(sh.def, was, question) ? replied(said) : undefined;
}

/** Ждёт ли держатель слов этой сессии: она дала ему поручение либо держит тикет из его ссылок. Такие слова будят его сразу; прочих соседей он
 *  слышит своим тактом. Слово человека, срок и снятая ссылка такта тоже не ждут: они меняют дело сейчас. */
async function awaited({ sh, me, was, errand }: Case): Promise<boolean> {
  if (errand && errand.asker === me.holder) return true;
  const ns = linksOf(was).flatMap((l) => ownOf(sh.project, l) ?? []);
  return ns.length > 0 && !!(await sh.d.first("SELECT n FROM tickets WHERE state = 'taken' AND holder = ? AND n IN (SELECT value FROM json_each(?))", me.holder, JSON.stringify(ns)));
}

/** Действие с прочитанным тикетом: собрать, что меняется, записать одной правкой, отвезти поручение и сказать кому следует. */
async function act(c: Case, what: Exclude<WsDo, "post">): Promise<Answer> {
  const { i, ctx, sh, sessions, me, id, was, mine, errand, spoke, term } = c, turn = await ACTIONS[what](c);
  const rest = what === "merge" ? {} : await carried(c), free = await unringed(c, { ...turn.set, ...rest.set }), reply = answered(c);
  const set = { ...turn.set, ...rest.set, ...free.set, ...reply?.set }, is = { ...was, ...set }, { to } = turn;
  // тикет ушёл не её действием: держательница доделывала бы снятое, поручившая ждала бы ответа, спросившая — часа, которого больше нет
  const lost = (who: string | null | undefined, word: string) => { if (who !== me.holder) ctx.after(toHolder(sh, who, "ticket", { text: `— ${id} «${was.title}» ${word}: ${turn.lines![0]!.text}` })); };
  const lines = [...(spoke ? [{ by: spoke.by, text: spoke.text, sys: LINE.words }] : []), ...[turn, rest, free, reply].flatMap((x) => x?.lines ?? []), ...(term ? [termLine(term)] : [])];
  // поручение вернули, а принять некому: на доску его положили правила, а не держатель — вопроса человеку он не задавал
  if (term || !errand || is.state !== "free" || me.human || me.holder === errand.asker) mayTerm(c, is, c.question.asker);
  const asker = what === "move" || (what === "give" && is.state === "free" && (term || spoke)) ? askerOf(c, is.board) : undefined;
  const before = to && await wasOf(sh, was, errand);
  const passed = await change(sh, was, {
    kind: reply?.kind ?? to?.kind ?? what, by: me.addr, source: "ticket", set, lines, data: { ...turn.data, ...reply?.data }, term, asker, ...(to ? { errand: to.errand } : {}),
    also: (done) => [turn, rest].flatMap((x) => x.also?.(done) ?? []), guard: turn.guard, closed: reply?.closed ?? turn.closed, mine,
    tick: what === "add" && !me.human && !spoke && !term && !rest.lines && !(await awaited(c)),
  });
  if (!passed) {
    // тикет сменился между чтением и записью: второму из двух «взять» — отказ с именем держателя
    const s = await sh.d.first<Stored>("SELECT * FROM tickets WHERE n = ?", was.n);
    if (what === "take" && s?.state === "taken") throw new Refusal("taken", `тикет ${id} уже взят: держит ${holderName(s.holder!, sessions)}`);
    throw stale(id);
  }
  if (term) await onTime(sh, was.n, term);
  if (to && before) missed(holderName(to.holder, sessions), await handed(sh, before, to, { from: me.addr, line: i.line, machine: i.machine }));
  if (errand) {
    // решила одно — остальные поручения в её руках назовут снова, а не вернут: она идёт по списку
    if (me.holder && (["give", "close", "merge"].includes(what) || (what === "add" && (term || i.links)))) await sh.d.run("UPDATE errands SET told = 0 WHERE told = 1 AND n IN (SELECT n FROM tickets WHERE holder = ?)", me.holder);
  }
  // о закрытом скажет сама правка
  if (what === "give") lost(was.holder, "больше не у тебя");
  if (errand && is.state === "free" && errand.asker !== was.holder) lost(errand.asker, "больше не поручение");
  if (is.state !== "closed" && asking(sh.def, was, c.question) && !asking(sh.def, is, c.question)) lost(c.question.asker, "больше не вопрос");
  // стал вопросом человеку — перенесён с доски роли или сессия его отдала: зовут людей из call
  if (is.state !== "closed" && !forHuman({ owner: ownerOf(sh, was.board) ?? "" }, was)) ctx.after(asked(sh, { ...was, board: is.board, by: me.addr, holder: is.holder }, term));
  if (turn.fellow) ctx.after(toHolder(sh, turn.fellow, "ticket"));
  // замечание — просьба поправить; переданное поручение уже не в руках автора: он отдал бы его второй раз и получил отказ
  return { id, state: is.state, board: is.board, ...heard(spoke), ...(to ? {} : noted(what === "edit" ? i : { line: i.line, or: i.or })) };
}

/** Слова человека — без ключей, как в разговоре: ключ — в сейф проекта, на его месте имя. Слова сессий полны хэшей и номеров, их не смотрят. */
const keyless = (ctx: Ctx, project: string, words: Input): Promise<Input> => sealed(words, ({ value, about, name }) => keep(ctx, { project, values: { [name]: value }, vars: { [name]: "Ключ" }, about: `${about}: из слов человека на доске` }));

export const actionHandlers: Bound[] = [
  handle(boardDo, async (raw, ctx) => {
    const project = await shopOfTicket(ctx, raw.project, raw.ticket), said = ["person", "device"].includes(kindOf(ctx.who.addr) ?? "") ? await keyless(ctx, project, raw) : raw, named = <T extends string | undefined>(x: T) => (x === undefined ? x : full(project, x)) as T;
    const i = { ...said, ticket: named(said.ticket), into: named(said.into), links: said.links?.map(named), unlink: said.unlink?.map(named) };
    const { def } = await applied(ctx.env, ctx.fleet, project), p = placeIn(ctx, project), sessions = await crew(p), sh = shopOf(p, def, sessions), now = Date.now();
    const me = callerOf({ i, ctx, sh, sessions }), c: Call = { i, ctx, sh, sessions, now, me, spoke: await spokenIn(i, ctx, sh, sessions, me), term: termIn(i, now) };
    if (i.do === "post") return post(c);
    const id = need(i.ticket, "назовите тикет: ticket"), was = await load(c, parse(id).n, id), errand = (await errandsOf(sh.d)).get(was.n);
    const question = await questionOf(sh.d, was.n);
    return act({ ...c, id, was, question, mine: was.holder !== null && was.holder === c.me.holder, ...(errand ? { errand } : {}), hand: handOf(project, was, errand), acting: actorOn(c, was.board) }, i.do);
  }),
];
