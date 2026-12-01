// Мок флота — модуль служб docs: документы двух проектов (страницы — web/public/mock-site), их части, связи, версии и журнал,
// и рабочие сессии — те, с кем человек говорит на экране «Документы»: какая из сессий проекта работает, выбирает он.
// Служба исполняет договор doc.*: кладёт документ и его версию (doc.put), убирает одноразовый (doc.remove), принимает исход
// проверки (doc.check) и слова человека (doc.say); сама складывает оглавление места (из имён и описаний документов) и версию
// документа для агента (из частей, свободного текста, связей и схемы вида); сама пишет журнал: каждая версия, предложение,
// слово человека и исход проверки — строкой, с разговором, где это сказано. Закреплённое, к которому жизнь надо свести, зовёт
// правило устава fixed: кто сводит, решает устав. Странице документа служба отвечает на /_sb/parts всем, что нужно пузырю части.
// Мок играет за рабочую сессию и за проверку: по словам человека сессия рисует срез (пока в нём ничего не закреплено, он
// одноразовый), по комментариям к странице перерисовывает её — это новая версия — и вписывает предложения, по «закрепи: …»
// рисует предложение на странице открытого документа или правил места; всё это она делает через doc.put. Сообщения сессии шлёт
// только пульт: и комментарии человека, и весть о закреплённом. Комментарии и метки «прочитано» лежат в базе сайта; страницу
// к ним мок знает сам — у базы настоящего сайта её в ключе ещё нет. Страницы сайта говорят с моком сообщениями окна.
import { DOCS_SITE, type DocsFixed, type DocsLine, type DocsSkill, LINE_MAX, HELD_WORD, PART_WORD, Refusal, fixed, under, type Entity, type KindDef, type LogEntry, type Part, type PlaceDef, type Ref, type Say, type TagDef } from "@sb/protocol";
import { done, type Ev, got, reply, say as said, text, uid, use } from "./convo.ts";
import { BOT_DRAWN, BOT_KINDS, BOT_PICS, BOT_PLACES, BOT_REDRAW, BOT_TAG_DEFS, SB_FREE, SB_KINDS, SB_PLACES, SB_REFS, SB_TAG_DEFS, VIEW, YOU, botFree, botRefs, botRows, botParts, freeOf, rulesId, rulesRow, sbRows, sbParts, type Seed } from "./registry.ts";
import type { MockCtx } from "./screens.ts";

type H = Record<string, (f: any) => unknown>;
type Step = () => Ev[];
/** Комментарий человека к элементу страницы — строка базы сайта; ticket — кому отправлен. */
type Note = { id: number; page: string; block: string; el: string; label: string; quote: string | null; text: string; at: number; ticket: string | null; reply: string | null };
/** Что агент кладёт вызовом doc.put. */
type Put = { doc: string; place: string; kind: string; title: string; about: string; page: string; free?: string; why: string; tags?: string[]; state?: Entity["state"]; quality?: number; note?: string; made?: Entity["made"]; offers?: Array<{ id: string; text: string; held?: Part["held"]; whole?: boolean }> };
/** Откуда: слова человека и разговор, в котором они сказаны. */
type Talk = { words?: string; session?: string };
/** Проект в модуле docs и сайт его фабрики: rows — документы; places — места из устава; parts — закреплённые и предложенные
 *  части; said — свободная часть документов, написанная агентами; refs — что показывают страницы; log — журнал; vers — версии:
 *  страница и текст каждой; thens — что скажет проверка о части
 *  (мок играет и за неё); kinds — виды из устава; notes и marks — база сайта: комментарии и «прочитано» (страница → блок →
 *  правки); revs — сколько раз сессия дорисовывала страницу; by — сессия, что ведёт сайт. */
type Site = { rows: Entity[]; places: PlaceDef[]; tags: TagDef[]; parts: Seed[]; said: Record<string, string[]>; refs: Ref[]; log: LogEntry[]; vers: Record<string, Array<{ rev: number; page: string; md: string }>>; thens: Record<string, Seed["then"]>; kinds: KindDef[]; notes: Note[]; marks: Record<string, Record<string, string>>; revs: Record<string, number>; by: string; redraw: typeof BOT_REDRAW; commit: string; /** секции, которые нарисованы, а не стоят текстом */ pics: Set<string> };

const MIN = 60_000, HOUR = 60 * MIN;
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const day = (t: number) => new Date(t).toLocaleDateString("ru", { day: "numeric", month: "short" });

export function docsMock(c: MockCtx, fleet: () => H): { handlers: H; turn: (callsign: string, text: string) => Step[] | undefined } {
  // документы Switchboard, которых мало, несут общий тег проекта
  const bot = botRows(c.T), sb = sbRows(c.T).map((r) => (r.kind === "test" ? r : { ...r, tags: [...(r.tags ?? []), "проект"] }));
  // сайт фабрики зовётся как её проект
  const fresh = () => ({ log: [], vers: {}, thens: {}, marks: {}, revs: {}, notes: [], pics: new Set<string>() });
  const sites: Record<string, Site> = {
    bot: { ...fresh(), rows: bot, places: BOT_PLACES, tags: BOT_TAG_DEFS, parts: botParts(c.T, bot), said: botFree(bot), refs: botRefs(bot), kinds: BOT_KINDS, by: "show@server", redraw: { ...BOT_REDRAW }, commit: "083fb20", pics: new Set(BOT_DRAWN) },
    sb: { ...fresh(), rows: sb, places: SB_PLACES, tags: SB_TAG_DEFS, parts: sbParts(c.T, sb), said: { ...SB_FREE }, refs: [...SB_REFS], kinds: SB_KINDS, by: "show@laptop", redraw: {}, commit: "32a02bc" },
  };
  const site = (name: unknown) => {
    // адрес документов проекта зовётся по правилу договора: docs-<проект>
    const s = sites[String(name).replace(DOCS_SITE, "")];
    if (!s) throw new Refusal("no_site", `сайта ${String(name)} во флоте нет`);
    return s;
  };
  const project = (name: unknown) => {
    const s = sites[String(name)];
    if (!s) throw new Refusal("no_project", `у проекта ${String(name)} документов нет`);
    return s;
  };
  const plain = ({ then: _then, by: _by, at: _at, ...p }: Seed): Part => ({ ...p, title: p.title ?? p.text });
  const many = (s: Site, kind: string) => !!s.kinds.find((k) => k.name === kind)?.many;
  const kindWord = (s: Site, kind: string) => s.kinds.find((k) => k.name === kind)?.one ?? kind;
  const titleOf = (s: Site, place: string, name: string) => (place ? s.places.find((p) => p.path === place)?.title ?? place : c.projects.find((p) => p.id === name)?.name ?? name);
  const docTitle = (s: Site, id: string) => s.rows.find((r) => r.id === id)?.title ?? id;
  const free = (s: Site, row: Entity) => s.said[row.id] ?? freeOf(row);
  /** Документ, в котором есть предложение, ждёт слова. */
  // секцию, что ждёт слова, человек читает с одного взгляда: длинной — замечание «длинно», сессия видит его при записи
  const shown = (s: Site, r: Entity): Entity => {
    const asks = s.parts.filter((x) => x.doc === r.id && x.state === "ask");
    const long = asks.filter((x) => x.text.length > LINE_MAX).map((x) => ({ sign: "длинно", text: `секция ждёт слова текстом в ${x.text.length} знаков — человек такое не читает: рисунок и короткие подписи`, part: x.id }));
    return asks.length ? { ...r, state: "ask", ...(long.length ? { notes: [...(r.notes ?? []), ...long] } : {}) } : r;
  };

  /* ===== Журнал: пишется сам — каждая версия, предложение, слово человека и исход проверки, с тем, откуда это взялось ===== */
  let logSeq = 0;
  const logged = (s: Site, e: Omit<LogEntry, "id">) => void s.log.push({ id: `log-${++logSeq}`, ...e });
  for (const s of Object.values(sites)) {
    for (const r of s.rows) if (r.made && !many(s, r.kind)) logged(s, { at: r.at ?? c.T, doc: r.id, who: r.made.by, what: "drew", text: "документ", rev: 1 });
    for (const p of s.parts) logged(s, { at: p.src?.at ?? c.T, doc: p.doc, part: p.id, who: p.src?.who ?? YOU, what: p.state === "ask" ? "offer" : "yes", text: p.text, ...(p.src?.words ? { words: p.src.words } : {}), ...(p.src?.session ? { session: p.src.session } : {}) });
  }

  /* ===== Тексты для агента: их складывает служба ===== */
  const from = (p: Seed) => (p.src ? `\n  откуда: ${p.src.words ? `«${p.src.words}» — ` : ""}${p.src.who}, ${day(p.src.at)}${p.src.session ? `, разговор ${p.src.session}` : ""}` : "");
  /** Версия документа для агента: что закреплено, чем держится и откуда оно, что предложено, свободная часть, связи и схема вида. */
  const mdOf = (s: Site, row: Entity): string => {
    const parts = s.parts.filter((x) => x.doc === row.id), held = parts.filter(fixed), asks = parts.filter((x) => x.state === "ask");
    const k = s.kinds.find((x) => x.name === row.kind), kind = kindWord(s, row.kind);
    const shows = s.refs.filter((r) => r.from === row.id && r.part).flatMap((r) => { const p = s.parts.find((x) => x.id === r.part); return p ? [`показывает: «${p.text}» — из документа «${docTitle(s, p.doc)}» (page/${p.doc})`] : []; });
    const shownIn = s.refs.filter((r) => r.part && parts.some((p) => p.id === r.part)).map((r) => `часть «${parts.find((p) => p.id === r.part)!.text}» показана в «${docTitle(s, r.from)}» (page/${r.from})`);
    const to = s.refs.filter((r) => r.from === row.id && r.to).map((r) => `ссылается на: ${r.to}`);
    const back = s.refs.filter((r) => r.to === `page/${row.id}`).map((r) => `на него ссылается: «${docTitle(s, r.from)}» (page/${r.from})`);
    const links = [...shows, ...shownIn, ...to, ...back];
    return [
      `# ${row.title}`,
      `${kind}${row.about ? ` · ${row.about}` : ""}\nместо: ${row.place ? row.place : "корень проекта"} · версия ${row.rev ?? 1}${row.tags?.length ? ` · теги: ${row.tags.join(", ")}` : ""}`,
      ...(held.length ? [held.map((p) => `🔒 **${p.text}** — ${p.whole ? "закреплён целиком: уточнять можно, менять нельзя" : `${PART_WORD[p.state]}${p.held ? `, ${HELD_WORD[p.held]}` : ""}${p.note && p.state !== "ok" ? `: ${p.note}` : ""}`}${from(p)}`).join("\n")] : []),
      ...(asks.length ? [asks.map((p) => `🟡 **${p.text}** — предложено${p.src ? `: ${p.src.who}` : ""}, ждёт слова человека`).join("\n")] : []),
      ...free(s, row),
      ...(links.length ? [`## Связи\n${links.join("\n")}`] : []),
      ...(k?.must?.length ? [`## Вид «${kind}»\nобязательные блоки страницы: ${k.must.map((m) => m.title).join(", ")}${row.notes?.some((n) => n.block) ? `\nне хватает: ${k.must.filter((m) => row.notes!.some((n) => n.block === m.name)).map((m) => m.title).join(", ")}` : ""}`] : []),
    ].join("\n\n");
  };
  /** Оглавление места для агента — то, что сессия получает в память на старте работы. Служба складывает его сама из реестра:
   *  что здесь действует (своё и сверху) — дословно; что ждёт слова; документы места — по строке, из имени и описания; места
   *  внутри — со всем закреплённым в них, тоже дословно. Отбор — по виду документа из устава фабрики: вид, которого сотни (many), —
   *  числом; одноразовый вид (once: срез, разбор) — строкой, только пока в документе есть закреплённое или предложение;
   *  остальные — всегда. Что в оглавление не пошло, названо числом: найти его можно списком и поиском. */
  const indexOf = (s: Site, name: string, at: string): string => {
    const kindOf = (r: Entity) => s.kinds.find((k) => k.name === r.kind);
    const bound = (r: Entity) => s.parts.some((p) => p.doc === r.id && (fixed(p) || p.state === "ask"));
    const few = s.rows.filter((r) => r.place === at && !kindOf(r)?.many), listed = few.filter((r) => !kindOf(r)?.once || bound(r));
    const act = s.parts.filter((p) => fixed(p) && !p.whole && under(p.place, at)), asks = s.parts.filter((p) => p.state === "ask" && p.place === at && !many(s, s.rows.find((r) => r.id === p.doc)?.kind ?? ""));
    const here = s.places.find((p) => p.path === at);
    const marks = (r: Entity) => { const mine = s.parts.filter((p) => p.doc === r.id); return `${mine.some(fixed) ? " 🔒" : ""}${mine.some((p) => p.state === "ask") ? " 🟡" : ""}`; };
    const mass = s.kinds.filter((k) => k.many).flatMap((k) => { const mine = s.rows.filter((r) => r.kind === k.name && under(at, r.place)), off = mine.filter((r) => r.state === "bad").length; return mine.length ? [`- ${k.title}: ${mine.length}${off ? `, ${k.states?.bad ?? "не в порядке"} — ${off}` : ""}${k.about ? ` — ${k.about.charAt(0).toLowerCase()}${k.about.slice(1)}` : ""}`] : []; });
    const said = (p: Seed) => `🔒 ${p.text} — ${PART_WORD[p.state]}; документ «${docTitle(s, p.doc)}» (page/${p.doc})`;
    // места внутри: прямые — всегда, глубже — те, где есть закреплённое; под местом — закреплённое в нём, дословно
    const inside = (parent: string, level: number): string[] => s.places.filter((g) => g.path.startsWith(parent ? `${parent}/` : "") && !g.path.slice(parent ? parent.length + 1 : 0).includes("/")).flatMap((g) => {
      const own = s.parts.filter((p) => fixed(p) && !p.whole && p.place === g.path), deep = inside(g.path, level + 1);
      if (level && !own.length && !deep.length) return [];
      const pad = "  ".repeat(level);
      return [`${pad}- ${g.title} (at/${g.path})${g.about ? ` — ${g.about}` : ""}`, ...own.map((p) => `${pad}  ${said(p)}`), ...deep];
    });
    const kids = inside(at, 0), left = few.length - listed.length;
    return [
      `# ${titleOf(s, at, name)}${here?.about ? `\n${here.about}` : ""}`,
      ...(act.length ? [`## Действует здесь\n${act.map((p) => `${said(p)}${p.place !== at ? `, сверху: ${titleOf(s, p.place, name)}` : ""}`).join("\n")}`] : []),
      ...(asks.length ? [`## Ждёт слова\n${asks.map((p) => `🟡 ${p.text} — документ «${docTitle(s, p.doc)}» (page/${p.doc})`).join("\n")}`] : []),
      ...(listed.length || mass.length || left ? [`## Документы\n${[...listed.map((r) => `- **${r.title}** (page/${r.id}) — ${kindWord(s, r.kind)}: ${r.about ?? ""}${marks(r)}`), ...mass, ...(left ? [`- вне оглавления: ${left} — одноразовые без закреплённого; найти: doc_list {place: "${at}"}`] : [])].join("\n")}`] : []),
      ...(kids.length ? [`## Внутри\n${kids.join("\n")}`] : []),
    ].join("\n\n");
  };
  /** Индекс проекта для сессии — по правилам индекса памяти: он говорит, где искать, а не что внутри. Строки: заголовок места
   *  и по строке на документ — имя, адрес и описание из его шапки. В индексе сессии стоят документы с её тегами и с тегами,
   *  которым устав поставил «в индекс»; вид «сотнями», скилы и одноразовые без частей в него не идут. У строки документа —
   *  версия и кто её положил: по ним компьютер сессии находит разницу. */
  const linesOf = (s: Site, name: string, tags: string[]): DocsLine[] => {
    const kindOf = (r: Entity) => s.kinds.find((k) => k.name === r.kind);
    const seen = new Set([...tags, ...s.tags.filter((t) => t.index).map((t) => t.name)]);
    const listed = (r: Entity) => { const k = kindOf(r); return !k?.many && !k?.skill && (!k?.once || s.parts.some((p) => p.doc === r.id)) && (r.tags ?? []).some((t) => seen.has(t)); };
    const rows = ["", ...s.places.map((g) => g.path)].flatMap((at): DocsLine[] => {
      const here = s.rows.filter((r) => r.place === at && listed(r)), g = s.places.find((p) => p.path === at);
      if (!here.length) return [];
      return [{ text: g ? `## ${g.title} (at/${g.path})${g.about ? ` — ${g.about}` : ""}` : "## Корень проекта (at/)" }, ...here.map((r) => ({ text: `- [${r.title}](page/${r.id}) — ${(r.about ?? "").replace(/\s+/g, " ").trim()}`, doc: r.id, rev: r.rev ?? 1, by: r.made?.by ?? "" }))];
    });
    return rows.length ? [{ text: `# Документы проекта «${titleOf(s, "", name)}»\nИндекс: где что лежит и что несёт. Текст документа — doc_get, оглавление места — doc_list {place}.` }, ...rows] : [];
  };
  /** Скилы проекта — документы видов с пометкой skill: имя, описание, версия и текст для агента; их получают все сессии проекта. */
  const skillsOf = (s: Site): DocsSkill[] => s.rows.filter((r) => s.kinds.find((k) => k.name === r.kind)?.skill).sort((a, b) => a.id.localeCompare(b.id))
    .map((r) => ({ doc: r.id, about: r.about ?? "", rev: r.rev ?? 1, by: r.made?.by ?? "", text: mdOf(s, r) }));
  /** Закреплённое для системного промпта сессии — дословно: документов корня проекта (всем) и документов с тегами сессии.
   *  Предложенное, рабочий текст и документы-скилы в него не идут. */
  const promptOf = (s: Site, tags: string[]): DocsFixed[] => s.parts.filter((p) => fixed(p) && !p.whole).flatMap((p) => {
    const r = s.rows.find((x) => x.id === p.doc), k = r && s.kinds.find((x) => x.name === r.kind);
    if (!r || k?.many || k?.skill) return [];
    const by = r.place === "" ? "" : (r.tags ?? []).find((t) => tags.includes(t));
    return by === undefined ? [] : [{ doc: r.id, part: p.id, title: p.title ?? p.text, place: r.place, at: p.src?.at ?? c.T, text: p.title ? p.text : "", ...(by ? { tag: by } : {}) }];
  });
  /** Версии документа: страница и текст каждой публикации; первая — та, с которой документ пришёл. */
  const versOf = (s: Site, row: Entity) => (s.vers[row.id] ??= [{ rev: 1, page: row.page ?? "", md: mdOf(s, { ...row, rev: 1 }) }]);

  /* ===== Запросы агента: положить документ, убрать одноразовый, сообщить исход проверки ===== */
  /** doc.put: документ и его новая версия. Предложения — целиком: чего в списке нет, то снято. Закрепить агент не может. */
  const put = (s: Site, f: Put, by: string, talk: Talk = {}): { rev: number } => {
    let row = s.rows.find((r) => r.id === f.doc);
    if (row && row.page !== f.page && s.parts.some((p) => p.doc === f.doc && p.whole && fixed(p))) throw new Refusal("whole", `документ ${f.doc} закреплён целиком: менять можно только свободную часть и предложения`);
    if (row) versOf(s, row);
    const rev = row ? (row.rev ?? 1) + 1 : 1;
    const next: Entity = { id: f.doc, place: f.place, kind: f.kind, title: f.title, about: f.about, page: f.page, state: f.state ?? row?.state ?? "ok", rev, at: c.now(), ...(f.tags ? { tags: f.tags } : row?.tags ? { tags: row.tags } : {}), ...(f.quality !== undefined ? { quality: f.quality } : {}), ...(f.note !== undefined ? { note: f.note } : {}), ...(f.made ?? row?.made ? { made: f.made ?? row!.made } : {}) };
    if (row) Object.assign(row, next); else s.rows.push((row = next));
    if (f.free !== undefined) s.said[f.doc] = f.free ? f.free.split(/\n{2,}/) : [];
    logged(s, { at: c.now(), doc: f.doc, who: by, what: "drew", text: f.why, rev, ...talk });
    if (f.offers) {
      const ids = new Set(f.offers.map((o) => o.id));
      s.parts = s.parts.filter((p) => !(p.doc === f.doc && p.state === "ask" && !ids.has(p.id)));
      for (const o of f.offers) {
        if (s.parts.some((p) => p.id === o.id)) continue;
        s.parts.push({ id: o.id, doc: f.doc, place: f.place, text: o.text, state: "ask", ...(o.held ? { held: o.held } : {}), ...(o.whole ? { whole: true } : {}), src: { who: by, at: c.now(), ...talk }, ...(s.thens[o.id] ? { then: s.thens[o.id] } : {}) });
        logged(s, { at: c.now(), doc: f.doc, part: o.id, who: by, what: "offer", text: o.text, rev, ...talk });
      }
    }
    if (rev === 1) s.vers[f.doc] = [{ rev, page: f.page, md: mdOf(s, row) }]; else s.vers[f.doc]!.push({ rev, page: f.page, md: mdOf(s, row) });
    return { rev };
  };
  /** doc.remove: одноразовый документ; закреплённое снимает только человек. */
  const remove = (s: Site, doc: string) => {
    if (s.parts.some((p) => p.doc === doc && fixed(p))) throw new Refusal("has_fixed", `в документе ${doc} есть закреплённое: снять его может только человек`);
    const was = s.rows.find((r) => r.id === doc);
    if (!was) throw new Refusal("no_doc", `документа ${doc} нет`);
    s.rows = s.rows.filter((r) => r.id !== doc);
    s.parts = s.parts.filter((p) => p.doc !== doc);
    s.refs = s.refs.filter((r) => r.from !== doc);
    logged(s, { at: c.now(), doc, who: YOU, what: "gone", text: `убран: «${was.title}»` });
    return {};
  };
  /** doc.check: исход проверки закреплённой части — держится или нарушена. */
  const check = (s: Site, id: string, state: "ok" | "bad", note?: string) => {
    const p = s.parts.find((x) => x.id === id && fixed(x));
    if (!p) throw new Refusal("no_part", `закреплённой части ${id} нет`);
    Object.assign(p, { state, ...(note ? { note } : {}) });
    if (!note) delete p.note;
    logged(s, { at: c.now(), doc: p.doc, part: p.id, who: p.held ? HELD_WORD[p.held] : "проверка", what: "check", text: `${PART_WORD[state]}${note ? `: ${note}` : ""}` });
    return {};
  };
  /** Что агент уже предлагает в документе: doc.put несёт предложения целиком. */
  const offersOf = (s: Site, doc: string) => s.parts.filter((p) => p.doc === doc && p.state === "ask").map((p) => ({ id: p.id, text: p.text, ...(p.held ? { held: p.held } : {}), ...(p.whole ? { whole: true } : {}) }));
  const asPut = (row: Entity, why: string): Put => ({ doc: row.id, place: row.place, kind: row.kind, title: row.title, about: row.about ?? row.title, page: row.page ?? "", why });

  /* ===== Рабочие сессии: с ними человек говорит на экране «Документы» ===== */
  const open = (callsign: string, name: string, title: string, seed: Ev[]) => {
    c.sessions[callsign] = c.row(callsign, "idle", name, { title, last: c.T - 3 * HOUR, cwd: `~/projects/${name}`, pieces: ["base"], context: 0.18 });
    c.talk(callsign).push(...seed);
  };
  {
    const a = uid("t"), t = c.T - 3 * HOUR - 4 * MIN;
    open("show@server", "bot", "Срезы и страницы", [
      said("[Бот]\nПокажи, как баг идёт от входа до ревью", t),
      reply([text("Соберу путь из устава фабрики и тикетов за неделю."), use(a, "Bash", { command: "node tools/draw-flow.mjs bug --days 7", description: "Путь бага по уставу и тикетам" })], t + 5_000),
      got(a, "pages/flow-bug.html  9,4 КБ\nшагов 5 · тикетов 41", t + 21_000),
      reply([text("Нарисовал срез «Как баг идёт от входа до ревью» — он в корне проекта.\n\nНа нём видно закреплённое из устава и из самого среза. Одно предлагаю вписать в устав: **баг без места в коде к кодерам не идёт**. Сейчас груминг такие пропускает.")], t + 26_000),
      done(t + 27_000, 27_000, 0.09, 2, 31_000),
    ]);
    const b = uid("t"), u = c.T - 2 * 24 * HOUR;
    open("show@laptop", "sb", "Срезы и страницы", [
      said("[Switchboard]\nПокажи, как запрос идёт от страницы до сессии", u),
      reply([text("Соберу путь из договора и манифестов частей."), use(b, "Bash", { command: "node tools/draw-flow.mjs request", description: "Путь запроса по договору" })], u + 4_000),
      got(b, "pages/flow-request.html  8,1 КБ\nчастей 4", u + 15_000),
      reply([text("Нарисовал срез «Как запрос идёт от страницы до сессии». Предлагаю вписать в устав: **страница не ходит в платформу мимо служб** — гейт импортов это уже проверяет.")], u + 19_000),
      done(u + 20_000, 20_000, 0.07, 2, 28_000),
    ]);
  }
  open("cto@server", "bot", "СТО", [
    said("Разбери, почему эталоны луж красные, и нарисуй разбор страницей.", c.T - 21 * HOUR),
    reply([text("Четыре эталона из шести красные по одной причине: бот дочитывает умение и только потом уходит из лужи. Разбор — документ «Почему лужи красные» на месте «Лужи и огонь».")], c.T - 20 * HOUR),
    done(c.T - 20 * HOUR + 1_000, 61_000, 0.31, 6, 44_000),
  ]);
  open("arch@laptop", "sb", "Архитектор", [
    said("Сверь манифесты частей с графом импортов.", c.T - 30 * HOUR),
    reply([text("Сверил: импортов мимо контракта нет, объявленные зависимости совпадают с настоящими.")], c.T - 30 * HOUR + 40_000),
    done(c.T - 30 * HOUR + 41_000, 41_000, 0.12, 3, 37_000),
  ]);
  /** Рабочей сессией может быть любая сессия проекта: её фабрика — фабрика её проекта. */
  const siteOf = (callsign: string) => { const p = c.sessions[callsign]?.spec.project; return p && sites[p] ? p : undefined; };

  /** Какую страницу «нарисует» сессия: мок выбирает образец по словам просьбы. */
  let views = 0;
  const draw = (name: string, id: string, title: string, place: string) => {
    if (name === "sb") return `../flow.html?${new URLSearchParams({ site: name, page: id, flow: "request" })}`;
    return /баг|тикет|рол|процесс|ревью|работа|идёт|идет|запрос/i.test(title) ? `../flow.html?${new URLSearchParams({ site: name, page: id, flow: "bug" })}` : `../deps.html?${new URLSearchParams({ site: name, page: id, place: place.split("/")[0] || "fight" })}`;
  };
  /** Ход рабочей сессии по словам человека. Первая строка сообщения — о чём речь: «[Бой / Уклонение · at/fight/dodge]» — место,
   *  «[… · page/flow-bug]» — документ; «[Закреплено]» — весть пульта о словах человека. uuid — само сообщение: на него
   *  ссылается журнал. Дела хода случаются на его шагах; документы сессия кладёт через doc.put. */
  const turn = (callsign: string, raw: string): Step[] | undefined => {
    const name = siteOf(callsign);
    if (!name) return undefined;
    const s = sites[name]!, now = c.now;
    const m = /^\[(.*?)\]\n?([\s\S]*)$/.exec(raw), ctx = m?.[1] ?? "", words = (m?.[2] ?? raw).trim();
    const pageId = / · page\/([\w.-]+)/.exec(ctx)?.[1], row = pageId ? s.rows.find((r) => r.id === pageId) : undefined;
    const place = row?.place ?? / · at\/([\w/.-]*)/.exec(ctx)?.[1] ?? "";
    const where = titleOf(s, place, name);
    // откуда: слова человека и разговор, в котором они сказаны
    const talk: Talk = { words, session: callsign };
    // весть о закреплённом: сессия принимает к сведению
    if (ctx === "Закреплено") {
      const ticket = /^тикет: (\S+)/m.exec(words)?.[1];
      return [() => [reply([text(ticket ? `Принял. Закреплённому ещё надо соответствовать — это ушло тикетом **${ticket}**. Страницы документов перерисую под новое.` : "Принял. Страницы документов перерисую под новое.")], now()), done(now(), 3_000, 0.01, 1, 34_000)]];
    }
    // «закрепи: …» — предложение на странице открытого документа; открыто место — на странице его правил. Закрепит его человек
    const fix = /^закрепи(?:ть)?[:,]?\s+(.+)/i.exec(words)?.[1];
    if (fix) return [() => {
      const id = `said-${uid("s")}`, offer = { id, text: cap(fix.replace(/[.!]+$/, "")) };
      const doc = row ?? s.rows.find((r) => r.id === rulesId(place));
      // страница документа дорисована: блок с новой частью жёлтый, пока человек его не прочитал
      const target = doc ? asPut(doc, "на странице — новое предложение") : asPut(rulesRow(name, place, where, now()), "документ");
      // проверки у сказанного словами ещё нет: её напишет фабрика
      s.thens[id] = { note: "проверку напишет фабрика" };
      put(s, { ...target, offers: [...offersOf(s, target.doc), offer] }, callsign, talk);
      s.revs[target.doc] = (s.revs[target.doc] ?? 0) + 1;
      return [reply([text(`Нарисовал в документе «${target.title}» жёлтым: **${offer.text}**.\n\nПроверки у этого пока нет: после вашего «да» оно будет держаться на слове, а фабрика получит тикет её написать.`)], now()), done(now(), 4_000, 0.02, 1, 33_000)];
    }];
    // слова к документу, который мок умеет перерисовать: новая версия страницы и предложения на ней
    const again = row ? s.redraw[row.id] : undefined;
    if (row && again) {
      const a = uid("t");
      return [
        () => [reply([text("Понял. Перерисую срез: добавлю шаг до груминга и покажу, что через него идёт."), use(a, "Bash", { command: "node tools/draw-flow.mjs bug --days 7 --step dedupe", description: "Перерисовать путь бага с новым шагом" })], now())],
        () => {
          delete s.redraw[row.id];
          // страница перерисована по комментариям: они на неё отвечены
          s.notes = s.notes.filter((n) => n.page !== row.id);
          const add = again.add(now());
          for (const p of add) s.thens[p.id] = p.then;
          put(s, { ...asPut(row, "между инбоксом и грумингом встал шаг «Дедуп»"), page: again.page, offers: [...offersOf(s, row.id), ...add.map((p) => ({ id: p.id, text: p.text, ...(p.held ? { held: p.held } : {}) }))] }, callsign, talk);
          return [got(a, "pages/flow-bug.html  10,2 КБ\nшагов 6 · предложений 2", now())];
        },
        () => [reply([text("Перерисовал: между инбоксом и грумингом встал шаг «Дедуп» — блок с правкой жёлтый.\n\nЧтобы так и осталось, предлагаю закрепить две части — они жёлтые на странице:\n\n1. **Повтор открытого бага дописывается в него заметкой, а не новым тикетом**\n2. **К кодерам баг идёт только после дедупа**\n\nРоли «Дедуп» в уставе ещё нет: после вашего «да» её заведёт СТО.")], now()), done(now(), 9_000, 0.06, 2, 36_000)],
      ];
    }
    // комментарии к секциям документа — строки «имя секции»: слова. Сессия правит секции и кладёт новую версию: «не закрепляй»
    // делает секцию рабочей, «перерисуй» заменяет текст рисунком, остальное она правит по словам — секция снова ждёт слова
    const asked = row ? [...words.matchAll(/^«(.+?)»: (.+)$/gm)].flatMap(([, label, what]) => { const mine = s.parts.filter((x) => x.doc === row.id && x.state === "ask"), p = mine.find((x) => x.whole || x.text.startsWith(label!)) ?? mine[0]; return p ? [{ p, what: what! }] : []; }) : [];
    if (row && asked.length) {
      const freed = asked.filter((x) => /^не закрепляй/i.test(x.what)), drawn = asked.filter((x) => /^перерисуй/i.test(x.what) && BOT_PICS[x.p.id]);
      return [
        () => [reply([text(`Понял. Правлю в документе «${row.title}»: ${asked.map((x) => `«${x.p.whole ? row.title : x.p.text.slice(0, 48)}»`).join(", ")}.`)], now())],
        () => {
          for (const x of drawn) s.pics.add(x.p.id);
          s.parts = s.parts.filter((p) => !freed.some((x) => x.p === p));
          s.notes = s.notes.filter((n) => n.page !== row.id);
          put(s, { ...asPut(row, freed.length === asked.length ? "секции стали рабочими" : "секции поправлены по комментариям"), offers: offersOf(s, row.id) }, callsign, talk);
          s.revs[row.id] = (s.revs[row.id] ?? 0) + 1;
          const left = asked.length - freed.length;
          return [reply([text([freed.length ? `Рабочими стали: ${freed.length}.` : "", left ? `Поправил и положил новую версию — ${left === 1 ? "секция снова ждёт" : "секции снова ждут"} вашего слова.` : ""].filter(Boolean).join(" "))], now()), done(now(), 6_000, 0.03, 2, 34_000)];
        },
      ];
    }
    if (row) return [() => [reply([text(`Записал к документу «${row.title}». В прототипе по комментариям перерисовывается только срез «Как баг идёт от входа до ревью».`)], now()), done(now(), 3_000, 0.01, 1, 33_000)]];
    // просьба показать: новый срез на месте, о котором речь; в нём ничего не закреплено — он одноразовый
    const a = uid("t"), id = `view-${++views}`, title = cap(words.replace(/^(покажи|нарисуй|покажите)[,:]?\s+/i, "").replace(/[.?!]+$/, "")) || "Срез", page = draw(name, id, title, place), code = /deps/.test(page);
    return [
      () => [reply([text(code ? `Соберу срез из графа импортов — только «${where}» и его соседи.` : "Соберу срез из устава фабрики и тикетов за неделю."), use(a, "Bash", { command: code ? `node tools/draw-deps.mjs ${place.split("/")[0] || "."}` : "node tools/draw-flow.mjs --days 7", description: code ? "Соседи системы по графу импортов" : "Путь работы по уставу и тикетам" })], now())],
      () => {
        put(s, { doc: id, place, kind: VIEW, title, about: `Показывает: ${title.charAt(0).toLowerCase()}${title.slice(1)}`, page, why: "документ", made: { from: code ? "код" : "устав фабрики · тикеты за 7 дней", by: callsign, commit: s.commit } }, callsign, talk);
        return [got(a, `pages/${id}.html  8,7 КБ`, now())];
      },
      () => [reply([text(`Нарисовал срез «${title}» — он лежит на месте «${where}». В нём ничего не закреплено: он одноразовый.\n\nСкажите на нём, что должно быть иначе, — перерисую и предложу, что закрепить.`)], now()), done(now(), 8_000, 0.05, 2, 35_000)],
    ];
  };

  /** doc.say — слова человека разом. «Да» закрепляет предложенную часть в её документе: без проверки она «на слове», с проверкой —
   *  «сводят» до первого её исхода; «да» документу целиком делает его источником; снятое уходит. Каждое слово встаёт в журнал своего документа — с теми словами, с которых часть началась,
   *  и разговором. Закреплённое зовёт правило устава fixed: кто сводит, решает устав; правила нет — тикета нет. */
  const sayAll = (name: string, says: Array<{ part?: string; doc?: string; word: Say }>) => {
    const s = sites[name]!, fix: Seed[] = [];
    const note = (p: Seed, what: "yes" | "drop") => logged(s, { at: c.now(), doc: p.doc, part: p.id, who: YOU, what, text: p.whole ? "Документ целиком" : p.text, ...(p.src?.words ? { words: p.src.words } : {}), ...(p.src?.session ? { session: p.src.session } : {}) });
    const accept = (st: Seed) => {
      const row = s.rows.find((r) => r.id === st.doc);
      // закреплённое и есть источник: слово человека, слова, с которых часть началась, и разговор
      Object.assign(st, { state: st.whole ? "ok" : st.held ? "work" : "none", src: { ...st.src, who: YOU, at: c.now() } });
      if (st.then?.note) st.note = st.then.note; else delete st.note;
      if (row && st.then?.row) Object.assign(row, st.then.row);
      note(st, "yes");
      if (!st.whole) fix.push(st);
    };
    const drop = (st: Seed) => {
      // предложение не снимают: его возвращают автору комментарием к секции
      if (st.state === "ask") throw new Refusal("no_part", `часть ${st.id} не закреплена: снять можно закреплённое`);
      s.parts = s.parts.filter((x) => x !== st);
      s.refs = s.refs.filter((r) => r.part !== st.id);
      note(st, "drop");
    };
    for (const { part: id, doc, word } of says) {
      const st = id ? s.parts.find((x) => x.id === id) : s.parts.find((x) => x.doc === doc && x.whole);
      if (id && !st) throw new Refusal("no_part", `части ${id} у проекта ${name} нет`);
      if (!st) {
        // документ целиком, которому этого не предлагали: «да» делает его источником — менять его нельзя, только уточнять
        const row = s.rows.find((r) => r.id === doc);
        if (!row || word !== "yes") throw new Refusal("no_doc", `документа ${String(doc)} у проекта ${name} нет`);
        const whole: Seed = { id: `whole-${row.id}`, doc: row.id, place: row.place, state: "ok", whole: true, text: "Документ закреплён целиком", src: { who: YOU, at: c.now() } };
        s.parts.push(whole);
        note(whole, "yes");
      } else if (word === "drop") drop(st);
      else if (st.state === "ask") accept(st);
    }
    let ticket: string | undefined;
    if (fix.length) {
      // кто сводит и к какому сроку — у правила устава; открытый тикет правила копит такие события
      try { ticket = (fleet()["ticket.new"]!({ project: name, on: "fixed", text: fix.map((x, i) => `${i + 1}. ${x.text}${x.held ? "" : " — написать проверку"}`).join("\n") }) as { id: string }).id; }
      catch (e) { if (!(e instanceof Refusal)) throw e; }
      if (ticket) for (const x of fix) x.ticket = ticket;
      // мок играет и за проверку: та, что уже есть, отвечает сразу
      for (const x of fix) if (x.then?.state) check(s, x.id, x.then.state, x.then.note);
    }
    return { ...(ticket ? { ticket } : {}) };
  };

  /** База сайта: комментарии страницы и метки «прочитано» её блоков — те запросы, что шлёт панель сайта. */
  let noteSeq = 0;
  const siteDb = (s: Site, page: string, sql: string, a: unknown[]): unknown[] => {
    if (/^SELECT block, seen/.test(sql)) return Object.entries(s.marks[page] ?? {}).map(([block, seen]) => ({ block, seen }));
    if (/^DELETE FROM sb_marks/.test(sql)) return delete s.marks[page]?.[String(a[0])], [];
    if (/^INSERT INTO sb_marks/.test(sql)) return ((s.marks[page] ??= {})[String(a[0])] = String(a[1])), [];
    if (/^INSERT INTO sb_comments/.test(sql)) return s.notes.push({ id: ++noteSeq, page, block: String(a[0]), el: String(a[1]), label: String(a[2]), quote: (a[3] as string | null) ?? null, text: String(a[4]), at: Number(a[5]), ticket: null, reply: null }), [];
    if (/^DELETE FROM sb_comments/.test(sql)) return (s.notes = s.notes.filter((n) => !(n.id === a[0] && !n.ticket))), [];
    return s.notes.filter((n) => n.page === page).map(({ page: _page, ...n }) => n);
  };
  /** Ответ странице на /_sb/parts — всё, что нужно пузырю части: слова состояния, имя документа, где ещё показана. */
  const bubble = (s: Site, p: Part) => ({ ...p, docTitle: docTitle(s, p.doc) });
  // страница сайта спрашивает части, что на ней нарисованы (ids), части своего документа (own), свои комментарии и метки (db):
  // служб сайтов в прототипе нет
  if (typeof window !== "undefined")
    window.addEventListener("message", (e) => {
      const m = e.data as { sbAsk?: number; site?: string; page?: string; ids?: string[]; own?: boolean; db?: { sql: string; params: unknown[] } } | null;
      if (m?.sbAsk == null || !m.site || !sites[m.site]) return;
      const s = sites[m.site]!, page = String(m.page);
      const answer = m.db ? { rows: siteDb(s, page, m.db.sql, m.db.params) }
        : m.own ? { rows: s.parts.filter((x) => x.doc === page && !x.whole).map((x) => ({ ...plain(x), ...(s.pics.has(x.id) ? { pic: BOT_PICS[x.id] } : {}) })), rev: s.revs[page] ?? 0 }
        : { rows: s.parts.filter((x) => m.ids?.includes(x.id)).map((x) => bubble(s, plain(x))), own: page };
      (e.source as Window | null)?.postMessage({ sbReply: m.sbAsk, ...answer }, "*");
    });

  return {
    turn,
    handlers: {
      "site.get": (f) => {
        const s = site(f.name);
        return { url: `/mock-site/${f.name}/`, by: s.by, commit: "9f3c2ab" };
      },
      // комментарии — таблица в базе сайта фабрики: пульт читает черновики, убирает лишний и помечает отправленные
      "site.db": (f) => {
        const s = site(f.name);
        if (/^DELETE FROM sb_comments/i.test(f.sql)) return (s.notes = s.notes.filter((n) => !(n.id === f.params?.[0] && !n.ticket))), { rows: [] };
        if (/^UPDATE sb_comments SET ticket/i.test(f.sql)) { for (const n of s.notes) if (!n.ticket) n.ticket = String(f.params?.[0]); return { rows: [] }; }
        if (/sb_comments/.test(f.sql)) return { rows: s.notes.filter((n) => !n.ticket) };
        return { rows: [] };
      },
      "doc.list": (f) => {
        const name = String(f.project), s = project(name), at = f.place as string | undefined;
        if (!f.code) return { index: indexOf(s, name, at ?? "") };
        const code = String(f.code).replace(/\/+$/, "");
        const about = new Set(s.refs.filter((x) => x.to?.startsWith("repo/") && (x.to === code || x.to.startsWith(`${code}/`) || code.startsWith(`${x.to}/`))).map((x) => x.from));
        const found = s.rows.filter((r) => about.has(r.id));
        return { index: [`# Документы о ${code}`, found.length ? found.map((r) => `- [${r.title}](page/${r.id}) — ${r.about}`).join("\n") : "Документов со ссылкой на этот код нет."].join("\n\n") };
      },
      // реестр проекта целиком — его берёт экран
      "doc.book": (f) => {
        const s = project(String(f.project));
        return { docs: s.rows.map((r) => shown(s, r)), parts: s.parts.map(plain), refs: s.refs };
      },
      "doc.grep": (f) => {
        const name = String(f.project), s = project(name), at = f.place as string | undefined;
        let re: RegExp;
        try { re = new RegExp(String(f.pattern), "iu"); } catch (e) { throw new Refusal("bad_pattern", `шаблон не разобран: ${e instanceof Error ? e.message : String(e)}`); }
        return {
          found: s.rows.filter((r) => at === undefined || under(at, r.place)).flatMap((r) => {
            const hit = mdOf(s, r).split("\n").flatMap((l, n): Array<[number, string]> => (re.test(l) ? [[n + 1, l]] : []));
            return hit.length ? [{ doc: r.id, place: r.place, title: r.title, hits: hit.length, ...(f.mode === "docs" ? {} : { lines: hit }) }] : [];
          }),
        };
      },
      "doc.get": (f) => {
        const name = String(f.project), s = project(name), row = s.rows.find((r) => r.id === f.doc);
        if (!row) throw new Refusal("no_doc", `документа ${String(f.doc)} у проекта ${name} нет`);
        const v = f.rev ? versOf(s, row).find((x) => x.rev === f.rev) : undefined;
        if (f.rev && !v) throw new Refusal("no_doc", `версии ${String(f.rev)} у документа ${row.id} нет`);
        const all = (v ? v.md : mdOf(s, row)).split("\n"), from = typeof f.from === "number" ? f.from : 1;
        return { doc: { ...shown(s, row), ...(v ? { page: v.page, rev: v.rev } : {}) }, md: all.slice(from - 1, typeof f.lines === "number" ? from - 1 + f.lines : undefined).join("\n"), total: all.length };
      },
      "doc.session": (f) => {
        const name = String(f.project), s = project(name), asked = Array.isArray(f.tags) ? (f.tags as string[]) : [], tags = asked.filter((t) => s.tags.some((d) => d.name === t));
        return { prompt: promptOf(s, tags), skills: skillsOf(s), index: linesOf(s, name, tags), unknown: asked.filter((t) => !tags.includes(t)) };
      },
      "doc.log": (f) => {
        const s = project(f.project), at = f.place as string | undefined;
        // номер строки журнала — её место по порядку записи: «после строки N» — всё, что записано позже
        const mine = s.log.slice(Number(f.after ?? 0)).filter((e) => (f.doc ? e.doc === f.doc : at === undefined || under(at, s.rows.find((r) => r.id === e.doc)?.place ?? "")));
        return { log: [...mine].reverse().sort((a, b) => b.at - a.at), line: s.log.length };
      },
      "doc.put": (f) => put(project(f.project), f, "агент"),
      "doc.remove": (f) => remove(project(f.project), String(f.doc)),
      "doc.check": (f) => check(project(f.project), String(f.part), f.state, f.note),
      "doc.say": (f) => {
        project(f.project);
        return sayAll(String(f.project), f.says);
      },
    },
  };
}
