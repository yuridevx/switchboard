// Мок флота — записи памяти двух больших проектов (страницы — web/public/mock-site): их секции, связи и журнал, и рабочие сессии — те,
// с кем человек говорит на экране «Документы»: какая из сессий проекта работает, выбирает он. Реестр, журнал, поиск и текст отдаёт
// служба памяти — мок memory.ts, он берёт записи отсюда полкой (shelf).
// Мок играет за рабочую сессию: по словам человека она рисует срез, по комментариям к странице кладёт её новую версию. Сообщения сессии
// шлёт только пульт: комментарии человека к странице. Они лежат в базе сайта; страницу к ним мок знает сам — у базы настоящего
// сайта её в ключе ещё нет. Страницы сайта говорят с моком сообщениями окна.
import { DOCS_SITE, Refusal, type KindDef, type LogEntry, type MemoryDoc, type PlaceDef, type Ref, type TagDef } from "@sb/protocol";
import { done, type Ev, got, reply, say as said, text, uid, use } from "./convo.ts";
import { BOT_KINDS, BOT_PLACES, BOT_REDRAW, BOT_TAG_DEFS, SB_FREE, SB_KINDS, SB_PLACES, SB_TAG_DEFS, VIEW, botFree, botRefs, botRows, botSects, freeOf, arenaDesigns, arenaPlace, arenaFeats, rulesRow, sbRows, sbSects, type Entity, type Sect } from "./registry.ts";
import type { MockCtx } from "./screens.ts";
import { ARENA_WORDS, WORKSHOP_PROJECT } from "./workshop.ts";
import { YARD_PROJECT, YARD_WORDS, yardDocs } from "./yard.ts";

type H = Record<string, (f: any) => unknown>;
type Step = () => Ev[];
/** Комментарий человека к элементу страницы — строка базы сайта; ticket — кому отправлен. */
type Note = { id: number; page: string; block: string; el: string; label: string; quote: string | null; text: string; at: number; ticket: string | null; reply: string | null };
/** Что агент кладёт записью. */
type Put = { doc: string; place: string; kind: string; title: string; about: string; page: string; why: string; made?: Entity["made"] };
/** Проект и сайт его записей: rows — записи; places — места из словаря; sects — секции; said — остальной текст записей; refs — что
 *  показывают страницы; log — журнал; kinds — виды из словаря; notes — база сайта: комментарии; by — сессия, что ведёт сайт. */
type Site = { rows: Entity[]; places: PlaceDef[]; tags: TagDef[]; sects: Sect[]; said: Record<string, string[]>; refs: Ref[]; log: LogEntry[]; kinds: KindDef[]; notes: Note[]; by: string; redraw: Record<string, string>; commit: string };

/** Документы, которых сотни, строками журнала не стоят: он весь был бы о них. */
const HEAPS = new Set(["etalon", "case", "leg", "test"]);
const MIN = 60_000, HOUR = 60 * MIN;
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** Записи проекта, как их отдаёт служба памяти: реестр, секции, журнал и файл записи текстом. Проекта на полке нет — null. */
export type Shelf = { docs: MemoryDoc[]; sects: Sect[]; refs: Ref[]; log: LogEntry[]; md: (name: string) => string | undefined };

export function docsMock(c: MockCtx): { handlers: H; turn: (callsign: string, text: string) => Step[] | undefined; shelf: (project: string) => Shelf | null } {
  // документы Switchboard, которых мало, несут общий тег проекта
  const bot = botRows(c.T), sb = sbRows(c.T).map((r) => (r.kind === "test" ? r : { ...r, tags: [...(r.tags ?? []), "проект"] }));
  // сайт документов зовётся как их проект
  const fresh = () => ({ log: [], notes: [] });
  const sites: Record<string, Site> = {
    bot: { ...fresh(), rows: bot, places: BOT_PLACES, tags: BOT_TAG_DEFS, sects: botSects(bot), said: botFree(bot), refs: botRefs(), kinds: BOT_KINDS, by: "show@server", redraw: { ...BOT_REDRAW }, commit: "083fb20" },
    // проект под мастерской: словарь — из её определения, документы — правила мест
    [WORKSHOP_PROJECT]: { ...fresh(), rows: [rulesRow(WORKSHOP_PROJECT, "", "", c.T - 9 * 24 * HOUR), ...ARENA_WORDS.places.map((g, i) => rulesRow(WORKSHOP_PROJECT, g.path, g.title, c.T - (8 - i) * 24 * HOUR)), arenaPlace(c.T), ...arenaFeats(c.T), ...arenaDesigns(c.T)], places: ARENA_WORDS.places, tags: ARENA_WORDS.tags, sects: [], said: {}, refs: [{ from: "rewind", to: "page/boss-cards" }, { from: "fight", to: "at/move", text: "говорит, куда отойти" }], kinds: ARENA_WORDS.kinds, by: "move-owner@server", redraw: {}, commit: "4c1e9ab" },
    [YARD_PROJECT]: { ...fresh(), rows: yardDocs(c.T), places: YARD_WORDS.places, tags: YARD_WORDS.tags, sects: [], said: {}, refs: [], kinds: YARD_WORDS.kinds, by: "lavka-lead@server", redraw: {}, commit: "083fb20" },
    sb: { ...fresh(), rows: sb, places: SB_PLACES, tags: SB_TAG_DEFS, sects: sbSects(sb), said: { ...SB_FREE }, refs: [], kinds: SB_KINDS, by: "show@laptop", redraw: {}, commit: "32a02bc" },
  };
  const site = (name: unknown) => {
    // адрес документов проекта зовётся по правилу договора: docs-<проект>
    const s = sites[String(name).replace(DOCS_SITE, "")];
    if (!s) throw new Refusal("no_site", `сайта ${String(name)} во флоте нет`);
    return s;
  };
  const titleOf = (s: Site, place: string, name: string) => (place ? s.places.find((p) => p.path === place)?.title ?? place : c.projects.find((p) => p.id === name)?.name ?? name);
  const free = (s: Site, row: Entity) => s.said[row.id] ?? freeOf(row);
  const shown = (r: Entity): MemoryDoc => ({
    ...(r.code ? { code: r.code } : {}), ...(r.drawn ? { drawn: r.drawn } : {}), ...(r.news ? { news: r.news } : {}),
    id: r.id, place: r.place, kind: r.kind, title: r.title, about: r.about, tags: r.tags, page: r.page, at: r.at, rev: r.rev ?? 1, hash: `${r.id}:${r.rev ?? 1}`,
  });

  /* ===== Журнал: пишется сам — каждая версия записи ===== */
  let logSeq = 0;
  // каждая правка встаёт строкой журнала: здесь служба и говорит страницам «изменилось»
  const logged = (s: Site, e: Omit<LogEntry, "id">) => (c.changed("memory"), void s.log.push({ id: `log-${++logSeq}`, ...e }));
  for (const s of Object.values(sites)) {
    for (const r of s.rows) if (r.made && r.at != null && !HEAPS.has(r.kind)) logged(s, { at: r.at, doc: r.id, who: r.made.by, what: "drew", text: "документ" });
  }

  /** Файл записи текстом: шапка, текст, ссылки и секции. */
  const mdOf = (s: Site, row: Entity): string => [
    `---\nname: ${row.title}\ndescription: ${row.about ?? ""}\ntype: ${row.kind}\ntags: [${(row.tags ?? []).join(", ")}]\n---`,
    `# ${row.title}`,
    ...free(s, row),
    ...s.refs.filter((r) => r.from === row.id).map((r) => `Связано: [${r.to}](${r.to})`),
    ...s.sects.filter((x) => x.doc === row.id).map((x) => `## ${x.text} {#${x.id}}`),
  ].join("\n\n");

  /** Запись и её новая версия. */
  const put = (s: Site, f: Put, by: string) => {
    const row = s.rows.find((r) => r.id === f.doc), made = f.made ?? row?.made;
    const next: Entity = { id: f.doc, place: f.place, kind: f.kind, title: f.title, about: f.about, page: f.page, rev: row ? (row.rev ?? 1) + 1 : 1, at: c.now(), ...(row?.tags ? { tags: row.tags } : {}), ...(made ? { made } : {}) };
    if (row) Object.assign(row, next); else s.rows.push(next);
    logged(s, { at: c.now(), doc: f.doc, who: by, what: "drew", text: f.why });
  };
  const asPut = (row: Entity, why: string): Put => ({ doc: row.id, place: row.place, kind: row.kind, title: row.title, about: row.about ?? row.title, page: row.page ?? "", why });

  /* ===== Рабочие сессии: с ними человек говорит на экране «Документы» ===== */
  const open = (callsign: string, name: string, title: string, seed: Ev[]) => {
    c.sessions[callsign] = c.row(callsign, "idle", name, { title, last: c.T - 3 * HOUR, cwd: `~/projects/${name}`, context: 0.18 });
    c.emit(callsign, seed);
  };
  {
    const a = uid("t"), t = c.T - 3 * HOUR - 4 * MIN;
    open("show@server", "bot", "Срезы и страницы", [
      said("[Бот]\nПокажи, как баг идёт от входа до ревью", t),
      reply([text("Соберу путь из устава проекта и тикетов за неделю."), use(a, "Bash", "command", { command: "node tools/draw-flow.mjs bug --days 7", description: "Путь бага по уставу и тикетам" })], t + 5_000),
      got(a, "pages/flow-bug.html  9,4 КБ\nшагов 5 · тикетов 41", t + 21_000),
      reply([text("Нарисовал срез «Как баг идёт от входа до ревью» — `page/flow-bug`, он в корне проекта (at/).\n\nОдно вписал бы в устав: **баг без места в коде к кодерам не идёт**. Сейчас груминг такие пропускает.")], t + 26_000),
      done(t + 27_000, 27_000),
    ]);
    const b = uid("t"), u = c.T - 2 * 24 * HOUR;
    open("show@laptop", "sb", "Срезы и страницы", [
      said("[Switchboard]\nПокажи, как запрос идёт от страницы до сессии", u),
      reply([text("Соберу путь из договора и манифестов частей."), use(b, "Bash", "command", { command: "node tools/draw-flow.mjs request", description: "Путь запроса по договору" })], u + 4_000),
      got(b, "pages/flow-request.html  8,1 КБ\nчастей 4", u + 15_000),
      reply([text("Нарисовал срез «Как запрос идёт от страницы до сессии». Вписал в устав: **страница не ходит в платформу мимо служб** — гейт импортов это уже проверяет.")], u + 19_000),
      done(u + 20_000, 20_000),
    ]);
  }
  open("cto@server", "bot", "СТО", [
    said("Разбери, почему эталоны луж красные, и нарисуй разбор страницей.", c.T - 21 * HOUR),
    reply([text("Четыре эталона из шести красные по одной причине: бот дочитывает умение и только потом уходит из лужи. Разбор — документ «Почему лужи красные» на месте «Лужи и огонь». Правило о них — в page/about.")], c.T - 20 * HOUR),
    done(c.T - 20 * HOUR + 1_000, 61_000),
  ]);
  open("arch@laptop", "sb", "Архитектор", [
    said("Сверь манифесты частей с графом импортов.", c.T - 30 * HOUR),
    reply([text("Сверил: импортов мимо контракта нет, объявленные зависимости совпадают с настоящими.")], c.T - 30 * HOUR + 40_000),
    done(c.T - 30 * HOUR + 41_000, 41_000),
  ]);
  /** Рабочей сессией может быть любая сессия проекта: её проект — её. */
  const siteOf = (callsign: string) => { const p = c.sessions[callsign]?.spec.project; return p && sites[p] ? p : undefined; };

  /** Какую страницу «нарисует» сессия: мок выбирает образец по словам просьбы. */
  let views = 0;
  const draw = (name: string, id: string, title: string, place: string) => {
    if (name === "sb") return `../flow.html?${new URLSearchParams({ site: name, page: id, flow: "request" })}`;
    return /баг|тикет|рол|процесс|ревью|работа|идёт|идет|запрос/i.test(title) ? `../flow.html?${new URLSearchParams({ site: name, page: id, flow: "bug" })}` : `../deps.html?${new URLSearchParams({ site: name, page: id, place: place.split("/")[0] || "fight" })}`;
  };
  /** Ход рабочей сессии по словам человека. Первая строка сообщения — о чём речь: «[Бой / Уклонение · at/fight/dodge]» — место,
   *  «[… · page/flow-bug]» — документ. Дела хода случаются на его шагах; записи сессия кладёт сама. */
  const turn = (callsign: string, raw: string): Step[] | undefined => {
    const name = siteOf(callsign);
    if (!name) return undefined;
    const s = sites[name]!, now = c.now;
    const m = /^\[(.*?)\]\n?([\s\S]*)$/.exec(raw), ctx = m?.[1] ?? "", words = (m?.[2] ?? raw).trim();
    const pageId = / · page\/([\w.-]+)/.exec(ctx)?.[1], row = pageId ? s.rows.find((r) => r.id === pageId) : undefined;
    const place = row?.place ?? / · at\/([\w/.-]*)/.exec(ctx)?.[1] ?? "";
    const where = titleOf(s, place, name);
    // слова к документу, который мок умеет перерисовать: новая версия страницы
    const again = row ? s.redraw[row.id] : undefined;
    if (row && again) {
      const a = uid("t");
      return [
        () => [reply([text("Понял. Перерисую срез: добавлю шаг до груминга и покажу, что через него идёт."), use(a, "Bash", "command", { command: "node tools/draw-flow.mjs bug --days 7 --step dedupe", description: "Перерисовать путь бага с новым шагом" })], now())],
        () => {
          delete s.redraw[row.id];
          // страница перерисована по комментариям: они на неё отвечены
          s.notes = s.notes.filter((n) => n.page !== row.id);
          put(s, { ...asPut(row, "между инбоксом и грумингом встал шаг «Дедуп»"), page: again }, callsign);
          return [got(a, "pages/flow-bug.html  10,2 КБ\nшагов 6", now())];
        },
        () => [reply([text("Перерисовал: между инбоксом и грумингом встал шаг «Дедуп». Повтор открытого бага дописывается в него заметкой.")], now()), done(now(), 9_000)],
      ];
    }
    // комментарии к документу — строки «имя места»: слова. Сессия правит документ и кладёт новую версию
    const asked = [...words.matchAll(/^«(.+?)»(?: \(.+?\))?: .+$/gm)].map((x) => `«${x[1]}»`);
    if (row && asked.length) return [
      () => [reply([text(`Понял. Правлю в документе «${row.title}»: ${asked.join(", ")}.`)], now())],
      () => {
        s.notes = s.notes.filter((n) => n.page !== row.id);
        put(s, asPut(row, "поправлен по комментариям"), callsign);
        return [reply([text("Поправил и положил новую версию.")], now()), done(now(), 6_000)];
      },
    ];
    if (row) return [() => [reply([text(`Записал к документу «${row.title}».`)], now()), done(now(), 3_000)]];
    // просьба показать: новый срез на месте, о котором речь
    const a = uid("t"), id = `view-${++views}`, title = cap(words.replace(/^(покажи|нарисуй|покажите)[,:]?\s+/i, "").replace(/[.?!]+$/, "")) || "Срез", page = draw(name, id, title, place), code = /deps/.test(page);
    return [
      () => [reply([text(code ? `Соберу срез из графа импортов — только «${where}» и его соседи.` : "Соберу срез из устава проекта и тикетов за неделю."), use(a, "Bash", "command", { command: code ? `node tools/draw-deps.mjs ${place.split("/")[0] || "."}` : "node tools/draw-flow.mjs --days 7", description: code ? "Соседи системы по графу импортов" : "Путь работы по уставу и тикетам" })], now())],
      () => {
        put(s, { doc: id, place, kind: VIEW, title, about: `Показывает: ${title.charAt(0).toLowerCase()}${title.slice(1)}`, page, why: "документ", made: { from: code ? "код" : "устав проекта · тикеты за 7 дней", by: callsign, commit: s.commit } }, callsign);
        return [got(a, `pages/${id}.html  8,7 КБ`, now())];
      },
      () => [reply([text(`Нарисовал срез «${title}» — он лежит на месте «${where}».\n\nСкажите на нём, что должно быть иначе, — перерисую.`)], now()), done(now(), 8_000)],
    ];
  };

  /** База сайта: комментарии страницы — те запросы, что шлёт панель сайта. */
  let noteSeq = 0;
  const siteDb = (s: Site, page: string, sql: string, a: unknown[]): unknown[] => {
    if (/^INSERT INTO sb_comments/.test(sql)) return c.changed("sites"), s.notes.push({ id: ++noteSeq, page, block: String(a[0]), el: String(a[1]), label: String(a[2]), quote: (a[3] as string | null) ?? null, text: String(a[4]), at: Number(a[5]), ticket: null, reply: null }), [{ id: noteSeq }];
    if (/^DELETE FROM sb_comments/.test(sql)) return c.changed("sites"), (s.notes = s.notes.filter((n) => !(n.id === a[0] && !n.ticket))), [];
    return s.notes.filter((n) => n.page === page).map(({ page: _page, ...n }) => n);
  };
  // страница сайта спрашивает секции своего документа (own) и свои комментарии (db): служб сайтов в прототипе нет
  if (typeof window !== "undefined")
    window.addEventListener("message", (e) => {
      const m = e.data as { sbAsk?: number; site?: string; page?: string; own?: boolean; db?: { sql: string; params: unknown[] }; record?: string } | null;
      // страница записи из git спрашивает свою запись у памяти проекта (memory.ts), не у документов
      if (m?.sbAsk == null || !m.site || !sites[m.site] || m.record) return;
      const s = sites[m.site]!, page = String(m.page);
      const answer = { rows: m.db ? siteDb(s, page, m.db.sql, m.db.params) : s.sects.filter((x) => x.doc === page) };
      (e.source as Window | null)?.postMessage({ sbReply: m.sbAsk, ...answer }, "*");
    });

  return {
    turn,
    shelf: (name) => {
      const s = sites[name];
      return s ? {
        docs: s.rows.map(shown), sects: s.sects, refs: s.refs, log: s.log,
        md: (id) => { const row = s.rows.find((r) => r.id === id); return row && mdOf(s, row); },
      } : null;
    },
    handlers: {
      "site.get": (f) => {
        const s = site(f.name);
        return { url: `/mock-site/${f.name}/`, by: s.by, commit: "9f3c2ab" };
      },
      // комментарии — таблица в базе сайта документов: пульт читает черновики, убирает лишний и помечает отправленные
      "site.db": (f) => {
        const s = site(f.name);
        if (/^DELETE FROM sb_comments/i.test(f.sql)) return c.changed("sites"), (s.notes = s.notes.filter((n) => !(n.id === f.params?.[0] && !n.ticket))), { rows: [] };
        if (/^UPDATE sb_comments SET ticket/i.test(f.sql)) { c.changed("sites"); for (const n of s.notes) if (!n.ticket) n.ticket = String(f.params?.[0]); return { rows: [] }; }
        if (/sb_comments/.test(f.sql)) return { rows: s.notes.filter((n) => !n.ticket) };
        return { rows: [] };
      },
    },
  };
}
