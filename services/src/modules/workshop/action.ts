// Действие с тикетом — board.do: завести, дописать, взять, отдать, поручить, перенести, слить, закрыть. Кто вызвал, что ему можно и что меняется.
import { LINE_MAX, SERVICE } from "@memory/core";
import { boardDo, forHuman, HUMAN, kindOf, newId, type Note, prOf, Refusal, type SessionRow, termMs, utcWord, wordsIn, WS_GIST_LINES, WS_TITLE_MAX, type WsTerm } from "@sb/protocol";
import { type Bound, type Ctx, handle } from "../../env.ts";
import type { Op } from "../../records.ts";
import { cited } from "../analytics/contract.ts";
import { applied, asking, checksOf, cut, type Edit, history, holderName, hot, idOf, LINE, type Line, onTime, OUTCOME, parse, placeIn, roleIn, type Row, ROW, said, shop, shopOf, type Stored, watched } from "./base.ts";
import { type Actor, closes, give, giveBack, pass, type Passed, unfit } from "./errands.ts";
import { accepts, crew, deliver, errandsOf, handed, handOf, wasOf } from "./hands.ts";
import { factOf, proof, ring, ringless, vetted } from "./links.ts";
import { rowOf } from "./read.ts";
import { asked, change, closing, COLS, type Fresh, fresh, keyed, spread } from "./ticket.ts";
import { handsIn, toHolder } from "./wake.ts";

/** Тикет сменился между чтением и записью. */
const stale = (id: string) => new Refusal("changed", `тикет ${id} изменился, пока шла правка: перечитай его — board_get {ticket} — и повтори`);

/** Кто пришёл: человек (с устройства или своим Claude) либо сессия. holder — чем он записан держателем: человек — адресом,
 *  сессия — постоянным номером. */
function actor(ctx: Ctx, sessions: SessionRow[]): { addr: string; human: boolean; holder: string | null } {
  const kind = kindOf(ctx.who.addr);
  if (kind === "person" || kind === "device") return { addr: ctx.who.person, human: true, holder: ctx.who.person };
  return { addr: ctx.who.addr, human: false, holder: sessions.find((s) => s.callsign === ctx.who.addr)?.serial ?? null };
}

/** Значимые слова текста: от четырёх знаков, без повторов — предлоги и союзы сходства не дают. */
const keyWords = (text: string): string[] => [...new Set(text.toLowerCase().match(/[\p{L}\d]{4,}/gu) ?? [])];
/** Сколько похожих называет ответ на пост. */
const SIMILAR_MAX = 5;

/** Похожие открытые тикеты: слова заголовка одного стоят в заголовке и сути другого — не меньше двух и не меньше половины, в любую
 *  сторону; сверяет то же правило слов, что ищет сессии. Ближе — больше общих слов. */
function similar(title: string, gist: string, open: Row[]): Row[] {
  const mine = keyWords(title), text = `${title} ${gist}`;
  const common = (words: string[], hay: string) => {
    const hits = wordsIn(hay, words.join(" ")).length;
    return hits >= 2 && hits * 2 >= words.length ? hits : 0;
  };
  return open.map((s) => ({ s, hits: Math.max(common(mine, `${s.title} ${s.gist}`), common(keyWords(s.title), text)) })).filter((x) => x.hits).sort((a, b) => b.hits - a.hits).slice(0, SIMILAR_MAX).map((x) => x.s);
}

/** Замечания к части для людей — подсказка, запись прошла: человек читает заголовок, суть и строки глазами. Мера строки и шаблон
 *  служебного — те же, что у секции записи памяти, которая ждёт слова. */
function notesOf(i: { title?: string; gist?: string; ready?: string; line?: string }): Note[] {
  const notes: Note[] = [];
  const cut = (l: string) => (l.length > 60 ? `${l.slice(0, 60)}…` : l);
  if (i.title && i.title.length > WS_TITLE_MAX) notes.push({ sign: "длинно", text: `заголовок — ${i.title.length} знаков при мере ${WS_TITLE_MAX}: в заголовке — что болит, одной фразой; остальное — в суть (gist) и часть для машин (machine). Переписать — do: "edit"` });
  const gist = (i.gist ?? "").split("\n").filter((l) => l.trim());
  if (gist.length > WS_GIST_LINES) notes.push({ sign: "длинно", text: `суть — ${gist.length} строк при мере ${WS_GIST_LINES}: в сути — что и зачем; журналы, шаги и сырьё — в часть для машин (machine). Переписать — do: "edit"` });
  const people = [i.title, ...gist, i.ready, i.line].filter((l): l is string => !!l);
  const long = [...gist, i.ready, i.line].find((l) => l !== undefined && l.length > LINE_MAX);
  if (long) notes.push({ sign: "длинно", text: `«${cut(long)}» — строка в ${long.length} знаков при мере ${LINE_MAX}: строка для людей — одна фраза; подробности — в часть для машин (machine)` });
  for (const l of people) {
    const hit = SERVICE.exec(l);
    if (hit) { notes.push({ sign: "служебное", text: `«${hit[0]}» в строке «${cut(l)}» — путь, имя инструмента или номер тикета в части для людей: человек по ним не пойдёт. Назови вещь человеческим именем, а это перенеси в machine или links` }); break; }
  }
  return notes;
}

/** Строка хронологии о сроке. */
const termLine = (t: WsTerm) => `срок ${utcWord(t.at)}: ${t.or}`;

export const actionHandlers: Bound[] = [
  handle(boardDo, async (i, ctx) => {
    const project = await shop(ctx, i.project ?? (i.ticket !== undefined ? parse(i.ticket).project : undefined));
    const { def } = await applied(ctx.env, ctx.fleet, project);
    const p = placeIn(ctx, project), { d } = p, sessions = await crew(p), sh = shopOf(p, def, sessions);
    // asker — запрос шлёт машина от имени открывшей сессии: та бывает и на другой машине
    if (i.asker !== undefined && kindOf(ctx.who.addr) !== "machine") throw new Refusal("bad_input", "asker называет только машина: поручение — от того, кто зовёт board_do");
    const from = i.asker === undefined ? undefined : sessions.find((s) => s.callsign === i.asker);
    if (i.asker !== undefined && !from?.serial) throw new Refusal("not_given", `сессии ${i.asker} в картине нет: поручать не от кого`);
    const me = from?.serial ? { addr: from.callsign, human: false, holder: from.serial } : actor(ctx, sessions);
    const now = Date.now();
    const need = <T>(v: T | undefined, why: string): T => {
      if (v === undefined) throw new Refusal("bad_input", why);
      return v;
    };
    const board = (name: string) => {
      if (!def.boards[name]) throw new Refusal("no_board", `доски ${name} нет; есть: ${Object.keys(def.boards).join(", ") || "досок нет"}`);
      return name;
    };
    const noted = (notes: Note[]) => (notes.length ? { notes } : {});

    // слово человека: кто и что сказал — из записи истории флота по ссылке на сообщение, а не из вызова; строка встаёт от его имени
    const quoted = i.word ? await cited(ctx, sessions, project, i.word, "Строку от имени человека в тикет пишет только его сообщение: перечитай номер в разговоре либо допиши пересказ своей строкой (line)") : null;
    const spoke = quoted ? { by: quoted.who, text: `${quoted.words} (сообщение ${i.word!.id} в разговоре ${i.word!.session})` } : null;

    if ((i.in === undefined) !== (i.or === undefined)) throw new Refusal("bad_input", "срок — час и что будет сделано, когда он придёт: in и or вместе");
    if (i.or && i.or.length > LINE_MAX) throw new Refusal("bad_input", `or — ${i.or.length} знаков при мере ${LINE_MAX}: одной фразой, что будет сделано в этот час`);
    const term = i.in !== undefined ? { at: now + termMs(i.in), or: i.or! } : undefined;
    /** Срок называет тот, на ком тикет после действия: держатель — своему, роль-хозяин доски — свободному; человек — любому. Свободному
     *  на доске человека — тот, кто его туда кладёт. Слова человека не ждут: свободным на его доску сессия кладёт либо вопрос со сроком, либо
     *  то, что он сам просил показать, — с его словом */
    const mayTerm = (t: Pick<Stored, "state" | "holder" | "board" | "by">) => {
      if (t.state === "free" && def.boards[t.board]?.owner === HUMAN && !me.human && ["post", "move", "give"].includes(i.do) && !term && !spoke)
        throw new Refusal("bad_input", "слова человека не ждут: делай по рекомендации, а вопрос положи с in и or — до какого часа он открыт и что ты делаешь без ответа; просил показать сам — word с его сообщением");
      if (!term) return;
      if (t.state === "closed") throw new Refusal("bad_input", "закрытому тикету срок не нужен");
      const owner = def.boards[t.board]?.owner;
      if (me.human || (t.state === "taken" ? t.holder === me.holder : owner === HUMAN ? i.do !== "add" || t.by === me.addr : roleIn(def, project, sessions.find((s) => s.callsign === me.addr)) === owner)) return;
      throw new Refusal("not_yours", `срок тикету называет его держатель, а свободному — роль-хозяин доски (${owner}) и человек`);
    };

    /** Кому отдают: сессия проекта по позывному или живой работник роли. asker — номер поручившей: вернуть ей можно и тогда, когда с ней человек. */
    const taker = async (to: string, asker?: string): Promise<SessionRow & { serial: string }> => {
      const role = kindOf(to) !== "session" && def.roles[to] ? to : undefined;
      const s = role ? await handsIn(sh, role, me.human ? null : me.holder) : sessions.find((x) => x.callsign === to), why = role ? undefined : unfit(s, project, !!asker && s?.serial === asker);
      if (role && !s) throw new Refusal("not_given", `у роли ${role} некому: нужен живой работник, с которым не говорит человек`);
      if (why || !s?.serial) throw new Refusal("not_given", `${to}: ${why ?? "у сессии нет постоянного номера"}`);
      return { ...s, serial: s.serial };
    };
    const actorOn = (on: string): Actor => ({ serial: me.human ? null : me.holder, human: me.human, owner: roleIn(def, project, sessions.find((s) => s.callsign === me.addr)) === def.boards[on]?.owner });
    /** Не дошло до держателя — вызвавшему отказ с причиной; тикет уже там, где был. */
    const missed = (to: string, why: string | undefined) => { if (why) throw new Refusal("not_given", `${to} поручение не получила: ${why}`); };

    if (i.do === "post") {
      if (i.key !== undefined && (spoke || term)) throw new Refusal("bad_input", "слово человека (word) и срок (in, or) — не посту службы по ключу");
      const taking = i.to === undefined ? undefined : await taker(i.to), given = taking && give(actorOn(""), taking.serial);
      if (given && (i.key !== undefined || term)) throw new Refusal("bad_input", "поручению (to) ни ключ (key), ни срок (in, or) не нужны: срок назовёт тот, у кого оно");
      if (given) need(i.ready?.trim() || undefined, "поручению нужно условие готовности: ready — по нему ты его и примешь");
      const mineRole = given && roleIn(def, project, sessions.find((s) => s.callsign === me.addr));
      const to = board(need(i.board ?? (given ? def.roles[mineRole ?? ""]?.boards[0] ?? def.events ?? Object.keys(def.boards)[0] : undefined), "новому тикету нужна доска: board"));
      const title = need(i.title, "новому тикету нужен заголовок: title");
      const notes = noted(notesOf(i));
      const facts = await vetted(ctx, sh, null, i.links ?? []);
      const f: Fresh = { board: to, title, gist: i.gist, ready: i.ready, machine: i.machine, links: i.links, urgent: i.urgent, line: i.line, by: me.addr };
      if (i.key === undefined) mayTerm({ state: given ? "taken" : "free", holder: null, ...f });
      if (i.key !== undefined) {
        const p = await keyed(sh, i.key, f, now, facts), { t } = p;
        ctx.after(spread(sh, p, me.addr, i.line ?? title));
        return { id: idOf(project, t.n), state: t.state, board: t.board, count: t.count, ...notes };
      }
      const open = await d.all<Row>(`SELECT ${ROW} FROM tickets WHERE state <> 'closed'`);
      const [made] = await d.batch([
        [`INSERT INTO tickets (${COLS}, holder) VALUES (?, ?, ?, ?, ?, ?, '${given ? "taken" : "free"}', ?, ?, ?, ?, ?, ?) RETURNING n`, ...fresh(f, now), taking?.serial ?? null],
        ...(i.line ? [["INSERT INTO lines (n, at, by, text, sys) VALUES ((SELECT max(n) FROM tickets), ?, ?, ?, 0)", now, me.addr, i.line] as Op] : []),
        ...(spoke ? [["INSERT INTO lines (n, at, by, text, sys) VALUES ((SELECT max(n) FROM tickets), ?, ?, ?, 0)", now, spoke.by, spoke.text] as Op] : []),
        ...(term ? [["INSERT INTO lines (n, at, by, text, sys) VALUES ((SELECT max(n) FROM tickets), ?, ?, ?, 1)", now, me.addr, termLine(term)], ["INSERT INTO terms (n, at, text) VALUES ((SELECT max(n) FROM tickets), ?, ?)", term.at, term.or]] as Op[] : []),
        ...(taking ? [["INSERT INTO errands (n, asker, passes, told) VALUES ((SELECT max(n) FROM tickets), ?, 1, 0)", me.holder!], [`INSERT INTO lines (n, at, by, text, sys) VALUES ((SELECT max(n) FROM tickets), ?, ?, ?, ${LINE.passed})`, now, me.addr, `поручил ${taking.callsign}`]] as Op[] : []),
        ...facts.map((x): Op => factOf(x, now, ["n = (SELECT max(n) FROM tickets)"])),
      ]);
      const n = (made![0] as { n: number }).n, like = similar(title, i.gist ?? "", open).map((s) => rowOf(project, s, sessions));
      await watched(sh);
      if (term) await onTime(sh, n, term.at);
      if (taking && given && given.kind !== "board") {
        const why = await deliver(sh, { n, title, gist: i.gist ?? "", ready: i.ready ?? "", machine: i.machine ?? "" }, given, { from: me.addr, line: i.line });
        // не дошло — тикета не было: держать его некому, а поручившая зовёт другую
        if (why) await d.batch(["tickets", "lines", "errands", "facts"].map((x): Op => [`DELETE FROM ${x} WHERE n = ?`, n]));
        missed(taking.callsign, why);
      }
      ctx.after(said(sh));
      ctx.after(history(sh, { msg: "ticket", kind: "post", who: me.addr, text: title, data: { ticket: idOf(project, n), board: to, state: given ? "taken" : "free", by: me.addr, ...(taking ? { holder: taking.serial, to: taking.callsign } : {}), ...hot(f) } }));
      ctx.after(asked(sh, { n, ...f, ...(given ? { asker: me.addr } : {}) }, term));
      return { id: idOf(project, n), state: given ? "taken" as const : "free" as const, board: to, ...(like.length ? { similar: like } : {}), ...notes };
    }

    const id = need(i.ticket, "назовите тикет: ticket");
    const load = async (n: number, name: string): Promise<Stored> => {
      const s = await d.first<Stored>("SELECT * FROM tickets WHERE n = ?", n);
      if (!s) throw new Refusal("no_ticket", `тикета ${name} нет`);
      if (s.state === "closed") throw new Refusal("closed", `тикет ${name} закрыт (${OUTCOME[s.outcome!]}): заведите новый — board_do {do: "post"}`);
      return s;
    };
    const was = await load(parse(id).n, id);
    const mine = was.holder !== null && was.holder === me.holder, errand = (await errandsOf(d)).get(was.n), hand = handOf(project, was, errand), acting = actorOn(was.board);
    /** куда поручение уходит этим действием: новому держателю или на доску */
    let passed: Passed | undefined, next = "";
    // чужой взятый тикет возвращают на доску, переписывают и закрывают («снято», «ложная тревога») человек и роль-хозяин доски
    const over = () => {
      if (errand) return closes(hand, acting);
      if (was.state === "taken" && !mine && !me.human && roleIn(def, project, sessions.find((s) => s.callsign === me.addr)) !== def.boards[was.board]?.owner)
        throw new Refusal("not_yours", `тикет ${id} держит ${holderName(was.holder!, sessions)}: вернуть на доску, переписать и закрыть чужой тикет может человек и роль-хозяин доски (${def.boards[was.board]?.owner})`);
    };
    const why = (act: string) => need(i.line, `${act} — со строкой line: кто решил и почему`);

    /** что меняется у тикета, строки хронологии этой правки и данные её строки истории */
    const sets: NonNullable<Edit["set"]> = {}, data: Record<string, unknown> = {};
    const lines: Line[] = spoke ? [{ ...spoke, sys: LINE.words }] : [];
    const sys = (word: string, kind: number = LINE.service) => lines.push({ text: i.line ? `${word} — ${i.line}` : word, sys: kind });
    /** записи другого тикета той же пачкой (слияние): идут, только если правка этого прошла; guard — другой тикет не менялся с чтения */
    const also: ((passed: Op) => Op[])[] = [];
    let guard: Op | undefined, closed: string | undefined;
    /** держатель тикета, в который слили этот: строка о слиянии — ему побудкой */
    let fellow: string | null = null;

    switch (i.do) {
      case "add":
        if (i.line === undefined && i.machine === undefined && i.links === undefined && i.unlink === undefined && !spoke && !term) throw new Refusal("bad_input", "дописать нечего: line, machine, links, unlink, срок (in и or) или word");
        if (i.line) lines.push({ text: i.line, sys: LINE.words });
        break;
      case "edit": {
        const parts = ([["заголовок", "title"], ["суть", "gist"], ["условие", "ready"]] as const).filter(([, k]) => i[k] !== undefined && i[k] !== was[k]);
        if (!parts.length) throw new Refusal("bad_input", "переписать нечего: title, gist или ready");
        over();
        for (const [, k] of parts) sets[k] = i[k]!;
        // прежний заголовок уходит в строку: хронология не теряет, что было
        sys(`переписал: ${parts.map(([word]) => word).join(" / ")}${sets.title !== undefined ? ` — было «${was.title}»` : ""}`);
        break;
      }
      case "take":
        if (!me.holder) throw new Refusal("bad_input", "взять тикет может сессия флота или человек");
        if (was.state === "taken") throw new Refusal("taken", `тикет ${id} уже взят: держит ${holderName(was.holder!, sessions)}`);
        Object.assign(sets, { state: "taken", holder: me.holder });
        sys("взял", i.line ? LINE.tookWhy : LINE.took);
        break;
      case "give":
        if (was.state !== "taken") throw new Refusal("bad_input", `тикет ${id} никто не держит: он свободен`);
        why("отдать");
        if (i.to !== undefined) passed = pass(hand, acting, errand ? (await taker(i.to, errand.asker)).serial : i.to);
        else if (errand) passed = giveBack({ ...hand, errand }, acting, accepts(project, sessions, errand));
        else over();
        if (passed && passed.kind !== "board") {
          next = holderName(passed.holder, sessions);
          Object.assign(sets, { state: "taken", holder: passed.holder });
          sys(`${passed.kind === "back" ? "вернул" : "передал"} ${next}`, LINE.passed);
          data.to = next;
          break;
        }
        Object.assign(sets, { state: "free", holder: null });
        sys(mine ? "отдал" : `вернул на доску от ${holderName(was.holder!, sessions)}`);
        break;
      case "move": {
        const to = board(need(i.board, "куда перенести: board"));
        if (to === was.board) throw new Refusal("bad_input", `тикет ${id} уже на доске ${to}`);
        sets.board = to;
        sys(`перенёс: ${def.boards[was.board]?.title ?? was.board} → ${def.boards[to]!.title}`);
        break;
      }
      case "merge": {
        const into = need(i.into, "с каким тикетом слить: into");
        const t = parse(into);
        if (t.project !== project || t.n === was.n) throw new Refusal("bad_input", `слить можно с другим тикетом проекта ${project}`);
        const target = await load(t.n, into);
        over();
        why("слить");
        // ссылки, данные самим слиянием, ложатся в основной тикет — та же проверка, что при записи; ссылка дубля на основной в него не идёт
        const had = JSON.parse(target.links) as string[], carried = (JSON.parse(was.links) as string[]).filter((l) => l !== into);
        const facts = await vetted(ctx, sh, target.n, (i.links ?? []).filter((l) => !had.includes(l) && !carried.includes(l)), was.n);
        // ссылки дубля переезжают в основной тикет: кольца они замкнуть не должны; сам дубль закрывается — через него путь не идёт
        await ringless(sh, target.n, carried.filter((l) => !had.includes(l)), was.n);
        if (target.state === "taken" && target.holder !== me.holder) fellow = target.holder;
        Object.assign(sets, { state: "closed", holder: null, outcome: "dup" });
        guard = [" AND (SELECT rev FROM tickets WHERE n = ?) = ?", target.n, target.rev];
        closed = `слит с ${into} — ${i.line}`;
        data.into = into;
        // строки переезжают в тикет, с которым слили; часть для машин, ссылки — и тикета, и данные самим действием — и факты ссылок дописываются туда же
        also.push(([done, ...mark]) => [
          [`UPDATE lines SET n = ? WHERE n = ? AND ${done}`, target.n, was.n, ...mark],
          [`UPDATE tickets SET machine = ?, links = ?, moved = ?, rev = ? WHERE n = ? AND ${done}`, [target.machine, was.machine, i.machine].filter(Boolean).join("\n"),
            JSON.stringify([...new Set([...had, ...carried, ...(i.links ?? [])])]), now, newId("w"), target.n, ...mark],
          [`INSERT INTO lines (n, at, by, text, sys) SELECT ?, ?, ?, ?, ${LINE.service} WHERE ${done}`, target.n, now, me.addr, `слит ${id} «${was.title}» — ${i.line}`, ...mark],
          // факты ссылок дубля — исход запроса — переезжают со ссылками: иначе тикет ждал бы уже слитый запрос. Факт, который у основного тикета по этой ссылке уже есть, остаётся его
          [`INSERT OR IGNORE INTO facts (n, link, word, at) SELECT ?, link, word, at FROM facts WHERE n = ? AND ${done}`, target.n, was.n, ...mark],
          ...facts.map((x): Op => factOf(x, now, [`n = ? AND ${done}`, target.n, ...mark])),
          // ключи дубля переходят к основному тикету: следующее событие ключа — строка «повтор» в нём, а не новый тикет
          [`UPDATE keys SET n = ? WHERE n = ? AND ${done}`, target.n, was.n, ...mark],
          [`INSERT INTO keys (key, n) SELECT key, ? FROM tickets WHERE n = ? AND key IS NOT NULL AND ${done} ON CONFLICT (key) DO NOTHING`, target.n, was.n, ...mark],
        ]);
        sys(`слил с ${into}`);
        break;
      }
      case "close": {
        const outcome = need(i.outcome, "чем закрыть: outcome — done, dropped или false");
        if (outcome === "dup") throw new Refusal("bad_input", `дубль закрывает слияние: board_do {do: "merge", ticket, into}`);
        over();
        // «сделано» — только с фактом: человек закрывает сам, сессии факт называет proof
        const by = outcome !== "done" ? undefined : me.human ? { fact: `подтвердил человек ${me.addr}`, way: "human" }
          // условие назвала поручившая: её слово и есть приёмка
          : errand ? { fact: `принял поручивший ${me.addr}: ${why("принять поручение")}`, way: "asker" } : await proof(ctx, d, project, def, was, mine, me.addr);
        if (!by) why(`«${OUTCOME[outcome]}»`);
        Object.assign(sets, { state: "closed", holder: null, outcome, ...(by ? { fact: by.fact } : {}) });
        if (by) data.way = by.way;
        closed = `закрыт: ${OUTCOME[outcome]} — ${by?.fact ?? i.line}`;
        sys(`закрыл: ${OUTCOME[outcome]}`);
        break;
      }
      case "urgent":
        sets.urgent = i.urgent === false ? 0 : 1;
        sys(i.urgent === false ? "снял срочность" : "пометил срочным");
        break;
    }
    if (i.do !== "merge") {
      if (i.machine) sets.machine = [was.machine, i.machine].filter(Boolean).join("\n");
      const had = JSON.parse(was.links) as string[], gone = (i.unlink ?? []).filter((l) => had.includes(l));
      const facts = await vetted(ctx, sh, was.n, (i.links ?? []).filter((l) => !had.includes(l)));
      if (facts.length) also.push(([done, ...mark]) => facts.map((x): Op => factOf(x, now, [`n = ? AND ${done}`, was.n, ...mark])));
      if (i.links || gone.length) sets.links = JSON.stringify([...new Set([...had, ...(i.links ?? [])])].filter((l) => !gone.includes(l)));
      // снятая ссылка больше не держит и не служит основанием: её факт уходит с ней
      if (gone.length) {
        lines.push({ text: `снял ссылки: ${gone.join(", ")}`, sys: LINE.service });
        // только если правка прошла: при отказе «изменился» ссылка остаётся — и её факт с ней
        also.push(([done, ...mark]) => [
          [`DELETE FROM facts WHERE n = ? AND link IN (SELECT value FROM json_each(?)) AND ${done}`, was.n, JSON.stringify(gone.map((l) => prOf(l) ?? l)), ...mark],
          [`DELETE FROM answers WHERE n = ? AND name IN (SELECT value FROM json_each(?)) AND ${done}`, was.n, JSON.stringify(checksOf(gone)), ...mark],
        ]);
      }
    }

    // вопрос человеку никого не держал; взяли его или унесли с доски — держит, и его ссылка, замыкающая кольцо, уходит
    if ((i.do === "take" || i.do === "move") && def.boards[was.board]?.owner === HUMAN && was.state === "free" && (sets.state === "taken" || def.boards[sets.board ?? was.board]?.owner !== HUMAN)) {
      const links = JSON.parse(sets.links ?? was.links) as string[], bad: string[] = [];
      for (const l of links) if (await ring(sh, was.n, [l], { holds: true })) bad.push(l);
      if (bad.length) {
        sets.links = JSON.stringify(links.filter((l) => !bad.includes(l)));
        lines.push({ text: `снял ссылки: ${bad.join(", ")} — замкнули бы кольцо ожиданий`, sys: LINE.service });
      }
    }
    // строка человека в вопросе на его доске — сама или словом сессии — и есть ответ: вопрос закрыт. Назвал заодно новый час — вопрос открыт
    const answer = i.do !== "add" ? undefined : spoke ?? (me.human && i.line ? { by: me.addr, text: i.line } : undefined);
    const open = answer && !term && asking(def, was, !!(await d.first("SELECT n FROM terms WHERE n = ?", was.n)));
    const { closed: ended, ...reply } = open ? closing("done", `ответил человек ${answer.by}: ${cut(answer.text)}`, `ответил человек ${answer.by}`, "human") : { closed };
    if ("set" in reply) { Object.assign(sets, reply.set); Object.assign(data, reply.data); lines.push(...reply.lines); }
    // поручение вернули, а принять некому: на доску его положили правила, а не держатель — вопроса человеку он не задавал
    if (passed?.kind !== "board" || acting.human || acting.serial === errand?.asker || term) mayTerm({ ...was, ...sets });
    if (term) lines.push({ text: termLine(term), sys: LINE.service });
    const before = passed && passed.kind !== "board" ? await wasOf(sh, was, errand) : undefined;
    if (!(await change(sh, was, { kind: open ? "close" : passed && passed.kind !== "board" ? passed.kind : i.do, by: me.addr, source: "ticket", set: sets, lines, data, term, ...(passed && passed.kind !== "board" ? { errand: passed.errand } : {}), also: (passed) => also.flatMap((x) => x(passed)), guard, closed: ended, mine }))) {
      // тикет сменился между чтением и записью: второму из двух «взять» — отказ с именем держателя
      const s = await d.first<Stored>("SELECT * FROM tickets WHERE n = ?", was.n);
      if (i.do === "take" && s?.state === "taken") throw new Refusal("taken", `тикет ${id} уже взят: держит ${holderName(s.holder!, sessions)}`);
      throw stale(id);
    }
    if (term) await onTime(sh, was.n, term.at);
    const { state, board: to } = { ...was, ...sets };
    if (before && passed && passed.kind !== "board") missed(next, await handed(sh, before, passed, { from: me.addr, line: i.line, machine: i.machine }));
    if (errand) {
      // решила одно — остальные поручения в её руках назовут снова, а не вернут: она идёт по списку
      if (me.holder && (["give", "close", "merge"].includes(i.do) || (i.do === "add" && (term || i.links)))) await d.run("UPDATE errands SET told = 0 WHERE told = 1 AND n IN (SELECT n FROM tickets WHERE holder = ?)", me.holder);
      // ушло из рук не своим действием: иначе прежняя держательница доделывает снятое. О закрытом скажет сама правка
      if (passed && !mine) ctx.after(toHolder(sh, was.holder, "ticket", { text: `— ${id} «${was.title}» больше не у тебя: ${lines.at(-1)!.text}` }));
    }
    // стал вопросом человеку — перенесён с доски роли или больше не поручение: зовут людей из call
    if (!forHuman({ owner: def.boards[was.board]?.owner ?? "" }, { asker: errand?.asker })) ctx.after(asked(sh, { ...was, board: to, by: me.addr, asker: passed?.kind === "board" ? undefined : errand?.asker }, term));
    if (fellow) ctx.after(toHolder(sh, fellow, "ticket"));
    return { id, state, board: to, ...noted(notesOf(i.do === "edit" ? i : { line: i.line })) };
  }),
];
