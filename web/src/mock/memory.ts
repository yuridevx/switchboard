// Мок флота — память проекта в git: записи папки проекта и общей папки флота, их секции со знаком и история коммитов.
// Отвечает на запросы экрана у службы памяти (memory.project.*): реестр, журнал, поиск, «что получит сессия» и слово человека.
// Слово меняет состояние: «да» делает ждущую секцию закреплённой новым коммитом от имени человека, и служба говорит страницам
// «изменилось» — экран перечитывает реестр. Страницу записи (web/public/mock-site/record.html) мок рисует из той же записи:
// части она несёт в своей разметке, поэтому после слова свежей её делает перезагрузка. Файл записи текстом — text().
// Папка в git есть у проекта, чья запись называет repo; у остальных — отказ no_memory_dir.
// Записи двух больших проектов стоят на полке docs.ts: она отдаёт их в той же форме, здесь они встают за своими.
import { type LogEntry, type LogWhat, type MemoryDoc, type MemoryPart, Refusal, type Say, under } from "@sb/protocol";
import { done, reply, say as told, text } from "./convo.ts";
import type { Shelf } from "./docs.ts";
import type { MockCtx } from "./screens.ts";

type H = Record<string, (f: any) => unknown>;
/** Секция со знаком: ask — ждёт слова (🟡), fixed — закреплена (🔒). pic — рисунок секции, lines — её короткие строки. */
type Section = { name: string; title: string; /** work — рабочая: знака нет, в реестр частью не идёт */ state: "ask" | "fixed" | "work"; held?: MemoryPart["held"]; pic?: string; lines: string[]; by: string; at: number; words?: string; commit: string };
type Record_ = { name: string; place: string; kind: string; about: string; tags: string[]; shared?: boolean; /** закреплена целиком: кто и когда */ whole?: { by: string; at: number }; work: string; sections: Section[]; commits: string[]; at: number };
type Repo = { commit: string; records: Record_[]; log: (LogEntry & { shared?: boolean })[] };

const HOUR = 3_600_000, DAY = 24 * HOUR;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** Рисунок секции под узкий экран: узлы цепочкой сверху вниз, у каждого — пояснение по нажатию (data-tip). */
const chain = (nodes: Array<[label: string, tip: string]>) => {
  const W = 320, BH = 40, GAP = 26, x = 40, w = W - 2 * x;
  const body = nodes.map(([label, tip], i) => {
    const y = 8 + i * (BH + GAP);
    return `${i ? `<path d="M${W / 2},${y - GAP + 2} L${W / 2},${y - 3}" marker-end="url(#mem-ar)"/>` : ""}<g data-tip="${esc(tip)}"><rect x="${x}" y="${y}" width="${w}" height="${BH}" rx="9"/><text x="${W / 2}" y="${y + BH / 2 + 5}" text-anchor="middle">${esc(label)}</text></g>`;
  }).join("");
  return `<svg viewBox="0 0 ${W} ${8 + nodes.length * (BH + GAP) - GAP + 8}" role="img"><defs><marker id="mem-ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z"/></marker></defs>${body}</svg>`;
};

export function memoryMock(c: MockCtx, o: { down?: boolean; /** записи больших проектов */ shelf: (project: string) => Shelf | null }): { handlers: H; text: (url: string) => string; setDown: (v: boolean) => void } {
  // машина проекта не на связи: реестр памяти отказывает — рычаг снимков и тестов (адрес страницы: ?nomemory)
  let down = !!o.down;
  let seq = 0;
  const sha = () => (++seq).toString(16).padStart(4, "0").repeat(10);
  const repos: Record<string, Repo> = {};
  const repo = (project: unknown): Repo => {
    const p = c.projects.find((x) => x.id === project);
    if (!p) throw new Refusal("no_project", `проекта ${String(project)} нет`);
    if (!p.repo) throw new Refusal("no_memory_dir", `у проекта ${p.name} нет папки памяти в git: адрес ставит project_set`);
    // память читает и пишет машина флота из своего клона: с Host и на связи
    if (down || !Object.values(c.machines).some((m) => m.online && m.kind !== "scripts")) throw new Refusal("offline", "нет машины на связи: память проекта читает и пишет машина флота из своего клона");
    return (repos[p.id] ??= { commit: sha(), records: [], log: [] });
  };
  const partId = (r: Record_, s: Section) => `${r.name}#${s.name}`;
  const logged = (g: Repo, r: Record_, e: { at: number; who: string; what: LogWhat; text: string; section?: Section; words?: string; commit: string }) =>
    void g.log.push({ id: `${e.commit}:${r.name}${e.section ? `#${e.section.name}` : ""}:${e.what}`, at: e.at, doc: r.name, ...(e.section ? { part: partId(r, e.section) } : {}), who: e.who, what: e.what, text: e.text, ...(e.words ? { words: e.words } : {}), ...(e.who.includes("@") ? { session: e.who } : {}), ...(r.shared ? { shared: true } : {}) });
  /** Запись в ветку — коммит: кто, что положил и какие секции со знаком в ней стоят. */
  const put = (g: Repo, by: string, at: number, why: string, r: Omit<Record_, "commits" | "at" | "sections"> & { sections: Array<Omit<Section, "by" | "at" | "commit"> & { by?: string; at?: number }> }) => {
    const commit = (g.commit = sha()), rec: Record_ = { ...r, commits: [commit], at, sections: r.sections.map((s) => ({ ...s, by: s.by ?? by, at: s.at ?? at, commit })) };
    g.records.push(rec);
    logged(g, rec, { at, who: by, what: "drew", text: why, commit });
    for (const s of rec.sections) logged(g, rec, { at: s.at, who: s.by, what: s.state === "ask" ? "offer" : "yes", text: s.title, section: s, commit, ...(s.words ? { words: s.words } : {}) });
  };

  /* ===== Папка проекта Switchboard: проект переносят в git — часть текста уже записями, остальное — документами ===== */
  {
    const sb = c.projects.find((p) => p.id === "sb");
    if (sb?.repo) {
      const g = (repos.sb = { commit: sha(), records: [], log: [] }), T = c.T, who = "design@server";
      put(g, who, T - 3 * DAY, "дизайн памяти проекта", {
        name: "d-memory", place: "", kind: "design", about: "Текст проекта — папка в git: записи, скилы и сайты", tags: ["проект"],
        work: "Память читает и пишет машина из своего клона; служба своих копий текста не держит.\n\nПодробности переноса — в записи [Перенос проекта](page/move-plan).",
        sections: [
          { name: "one-home", title: "У текста проекта один дом — папка в git", state: "fixed", held: "code", words: "да, только git", lines: ["Запись — файл в папке проекта.", "Страница и текст для сессии — из одного файла."],
            pic: chain([["запись .md в git", "Сессия пишет файл записи в свою рабочую копию и отправляет коммит в ветку."], ["страница", "Служба читает файл из git в момент запроса и рисует страницу: копии нет."], ["сессия", "Сессия получает память сообщением: целиком в начале разговора, дальше — разницу."]]) },
          { name: "word-is-commit", title: "«Да» человека — коммит от его имени", state: "ask", lines: ["Слово с телефона меняет знак секции.", "Кто и что сказал — в сообщении коммита."],
            pic: chain([["«Да» на карточке", "Человек говорит «Да» секции на странице или карточке разбора."], ["машина проекта", "Машина меняет знак секции 🟡 → 🔒 в файле записи и делает коммит от имени человека."], ["ветка памяти", "Коммит уходит в ветку; сессии проекта получают разницу на следующем шаге."]]) },
          { name: "no-copies", title: "Служба не хранит копий текста", state: "ask", lines: ["Реестр и журнал читает машина из клона.", "История записи — журнал коммитов."],
            pic: chain([["экран", "Экран спрашивает реестр проекта у службы памяти."], ["служба", "Служба сверяет участие в проекте и выбирает машину на связи; своих записей о тексте у неё нет."], ["клон на машине", "Машина читает нынешнюю ветку своего клона и отвечает."]]) },
        ],
      });
      put(g, who, T - 2 * DAY, "порядок переноса", {
        name: "move-plan", place: "", kind: "design", about: "Перенос проекта в git: по записям, прежнее удаляется последним", tags: ["проект"],
        work: "Переносят агенты: документ становится записью, прежний документ убирается после сверки.",
        sections: [
          { name: "by-records", title: "Проект переносят по записям", state: "ask", lines: ["Экран показывает оба источника одним списком.", "Удаление прежнего — последним шагом."],
            pic: chain([["документ", "Документ прежнего реестра: живёт, пока его не перенесли."], ["запись в git", "Агент переносит текст записью в папку проекта."], ["прежнее убрано", "После сверки прежний документ убирается: источник остаётся один."]]) },
        ],
      });
      put(g, "arch@laptop", T - 30 * HOUR, "правило места «Службы»", {
        name: "services-rules", place: "services", kind: "rules", about: "Закреплённое о службах: состояние, записи, файлы", tags: ["проект"], work: "",
        sections: [{ name: "stateless", title: "Worker служб не держит состояния между запросами", state: "fixed", words: "закрепи", lines: ["Записи — у объекта модуля.", "Файлы — в хранилище файлов."] }],
      });
      put(g, "arch@laptop", T - 5 * DAY, "общее правило флота", {
        name: "fleet-writing", place: "", kind: "rules", about: "Как писать записи: коротко, рисунком, с причиной", tags: [], shared: true, work: "Правило общей папки флота: действует во всех проектах.",
        sections: [{ name: "picture-first", title: "Секция на слово — рисунок и короткие строки", state: "fixed", lines: ["Человек читает с телефона.", "Длинный текст — в рабочей части."] }],
      });
      // сессия проекта назвала записи адресами: адрес в ленте открывает запись на экране «Документы»
      if (c.sessions["arch@laptop"]) c.emit("arch@laptop", [
        told("Перенеси дизайн памяти и план переноса в git.", T - 3 * DAY + HOUR),
        reply([text("Перенёс записями в папку проекта: дизайн — page/d-memory, порядок переноса — page/move-plan. В дизайне две секции ждут вашего слова.")], T - 3 * DAY + HOUR + 40_000),
        done(T - 3 * DAY + HOUR + 41_000, 41_000),
      ]);
    }
  }

  const EMPTY: Shelf = { docs: [], parts: [], refs: [], log: [], md: () => undefined, say: () => {} };
  /** Полка проекта без имён, занятых его записями здесь: по имени отвечает одна запись. */
  const rest = (project: unknown): Shelf => {
    const g = repo(project), s = o.shelf(String(project)) ?? EMPTY, busy = new Set(g.records.map((r) => r.name)), free = (x: string) => !busy.has(x);
    return { ...s, docs: s.docs.filter((d) => free(d.id)), parts: s.parts.filter((p) => free(p.doc)), refs: s.refs.filter((r) => free(r.from)), log: s.log.filter((e) => free(e.doc)) };
  };
  const find = (g: Repo, name: string, shared?: boolean) => g.records.find((r) => r.name === name && !!r.shared === !!shared);
  /** Файл записи текстом — то, что читает сессия. */
  const md = (r: Record_) => [
    `---\nname: ${r.name}\ndescription: ${r.about}\ntype: ${r.kind}\ntags: [${r.tags.join(", ")}]${r.whole ? "\nfixed: whole" : ""}\n---`,
    ...(r.work ? [r.work] : []),
    ...r.sections.map((s) => `## ${s.state === "ask" ? "🟡 " : s.state === "fixed" ? "🔒 " : ""}${s.title} {#${s.name}}\n${s.lines.map((l) => `- ${l}`).join("\n")}`),
  ].join("\n\n") + "\n";
  const docOf = (r: Record_): MemoryDoc => ({
    id: r.name, place: r.place, kind: r.kind, title: r.name, about: r.about, tags: r.tags, state: !r.whole && r.sections.some((s) => s.state === "ask") ? "ask" : "ok",
    // у настоящего сайта записей адрес страницы — «место/имя.html»; в прототипе страницу рисует образец по имени записи
    page: `../record.html?${new URLSearchParams({ site: "sb", page: r.name })}`, hash: r.commits.at(-1)!, at: r.at, rev: r.commits.length, ...(r.shared ? { shared: true } : {}),
  });
  const partOf = (r: Record_, s: Section): MemoryPart => ({
    id: partId(r, s), name: s.name, doc: r.name, place: r.place, title: s.title, text: [s.title, ...s.lines].join("\n"), state: s.state === "ask" ? "ask" : s.held ? "ok" : "none", ...(s.held ? { held: s.held } : {}),
    src: { who: s.by, at: s.at, ...(s.words ? { words: s.words } : {}), ...(s.by.includes("@") ? { session: s.by } : {}) }, ...(r.shared ? { shared: true } : {}),
  });

  /** Части записи для реестра и страницы: закреплённая целиком — одна часть с именем записи; иначе — её секции со знаком. */
  const partsOf = (r: Record_): MemoryPart[] => (r.whole
    ? [{ id: r.name, name: "", doc: r.name, place: r.place, title: r.name, text: [r.name, r.work, ...r.sections.flatMap((s) => [s.title, ...s.lines])].filter(Boolean).join("\n"), state: "none", whole: true, src: { who: r.whole.by, at: r.whole.at }, ...(r.shared ? { shared: true } : {}) }]
    : r.sections.filter((s) => s.state !== "work").map((s) => partOf(r, s)));

  // страница записи в рамке спрашивает свою запись: заголовок, секции со знаком и рабочий текст — мок рисует её из того же, что отдаёт реестр
  if (typeof window !== "undefined")
    window.addEventListener("message", (e) => {
      const m = e.data as { sbAsk?: number; site?: string; record?: string } | null;
      if (m?.sbAsk == null || !m.record || !m.site) return;
      const r = repos[m.site]?.records.find((x) => x.name === m.record && !x.shared) ?? repos[m.site]?.records.find((x) => x.name === m.record);
      (e.source as Window | null)?.postMessage({ sbReply: m.sbAsk, ...(r ? {
        title: r.name, about: r.about,
        // рабочие секции — рабочий текст страницы; запись, закреплённая целиком, — один блок с её именем
        work: [r.work, ...(r.whole ? [] : r.sections.filter((s) => s.state === "work").map((s) => `${s.title}: ${s.lines.join(" ")}`))].filter(Boolean).join("\n\n"),
        sections: r.whole ? [{ id: r.name, title: r.name, state: "ok", pic: "", lines: r.sections.flatMap((s) => [s.title, ...s.lines]) }]
          : r.sections.filter((s) => s.state !== "work").map((s) => ({ id: s.name, title: s.title, state: s.state === "ask" ? "ask" : "ok", pic: s.pic ?? "", lines: s.lines })),
      } : {}) }, "*");
    });

  return {
    setDown: (v) => void (down = v),
    /** Текст файла записи по адресу её страницы с .md: имя записи — в адресе. */
    text: (url) => {
      const q = new URL(url, "http://mock/").searchParams, g = repos[q.get("site") ?? ""], r = g?.records.find((x) => x.name === q.get("page") && !x.shared) ?? g?.records.find((x) => x.name === q.get("page"));
      const text = r ? md(r) : o.shelf(q.get("site") ?? "")?.md(q.get("page") ?? "");
      if (!text) throw new Error("сайт ответил 404");
      return text;
    },
    handlers: {
      "memory.project.book": (f) => {
        const g = repo(f.project), more = rest(f.project);
        return {
          commit: g.commit, docs: [...g.records.map(docOf), ...more.docs], parts: [...g.records.flatMap(partsOf), ...more.parts],
          refs: [...g.records.flatMap((r) => [...new Set([...md(r).matchAll(/\]\(((?:page|at)\/[^)\s]*)\)/g)].map((m) => m[1]!))].map((to) => ({ from: r.name, to, ...(r.shared ? { shared: true } : {}) }))), ...more.refs],
        };
      },
      "memory.project.log": (f) => {
        const g = repo(f.project), place = f.place as string | undefined, more = rest(f.project);
        const one = f.record !== undefined || place !== undefined || f.shared !== undefined;
        const log = g.log.filter((e) => (!one || !!e.shared === !!f.shared) && (f.record !== undefined ? e.doc === f.record : place === undefined || under(place, g.records.find((r) => r.name === e.doc && !!r.shared === !!e.shared)?.place ?? "")));
        const others = f.shared ? [] : more.log.filter((e) => (f.record !== undefined ? e.doc === f.record : place === undefined || under(place, more.docs.find((d) => d.id === e.doc)?.place ?? "")));
        return { log: [...log, ...others].reverse().sort((a, b) => b.at - a.at), commit: g.commit };
      },
      "memory.project.grep": (f) => {
        const g = repo(f.project), more = rest(f.project);
        let re: RegExp;
        try { re = new RegExp(String(f.pattern), "iu"); } catch (e) { throw new Refusal("bad_pattern", `шаблон не разобран: ${e instanceof Error ? e.message : String(e)}`); }
        return {
          found: [...g.records.map((r) => ({ id: r.name, place: r.place, title: r.name, shared: r.shared, text: md(r) })), ...more.docs.map((d) => ({ id: d.id, place: d.place, title: d.title, shared: undefined, text: more.md(d.id)! }))].flatMap((r) => {
            const hit = r.text.split("\n").flatMap((l, n): Array<[number, string]> => (re.test(l) ? [[n + 1, l]] : []));
            return hit.length ? [{ doc: r.id, place: r.place, title: r.title, hits: hit.length, ...(f.mode === "docs" ? {} : { lines: hit }), ...(r.shared ? { shared: true } : {}) }] : [];
          }),
        };
      },
      "memory.project.text": (f) => {
        const g = repo(f.project), tags = Array.isArray(f.tags) ? (f.tags as string[]) : [], more = rest(f.project);
        // закреплённое — дословно: общей папки флота и корня проекта — всем, остальных записей — по тегам сессии; дальше индекс
        const held = g.records.filter((r) => r.shared || r.place === "" || !tags.length || r.tags.some((t) => tags.includes(t)));
        const fixed = held.flatMap((r) => r.sections.filter((s) => s.state === "fixed").map((s) => `### ${s.title} (запись ${r.name})\n${s.lines.map((l) => `- ${l}`).join("\n")}`));
        // записи полки: без тегов — корня проекта, с тегами — и своих
        const shelf = new Set(more.docs.filter((d) => d.place === "" || d.tags?.some((t) => tags.includes(t))).map((d) => d.id));
        fixed.push(...more.parts.filter((p) => p.state !== "ask" && !p.whole && shelf.has(p.doc)).map((p) => `### ${p.title} (запись ${p.doc})${p.text !== p.title ? `\n${p.text}` : ""}`));
        return {
          commit: g.commit,
          text: ["# Память проекта", "Память проекта — папка в git: записи лежат файлами в твоей рабочей копии, читай и правь их как файлы.", `## Закреплено\n\n${fixed.join("\n\n")}`, `## Индекс\n${g.records.map((r) => `- [${r.name}](page/${r.name}) — ${r.about}`).concat(more.docs.map((d) => `- [${d.title}](page/${d.id}) — ${d.about ?? ""}`)).join("\n")}`].join("\n\n"),
        };
      },
      "memory.project.say": (f) => {
        const g = repo(f.project), all = f.says as Array<{ record: string; section?: string; whole?: true; shared?: boolean; word: Say }>, more = rest(f.project);
        const onShelf = (x: { record: string; shared?: boolean }) => !x.shared && more.docs.some((d) => d.id === x.record);
        const far = all.filter(onShelf), says = all.filter((x) => !onShelf(x));
        if (far.length) more.say(far.map((x) => ({ ...(x.section === undefined ? { doc: x.record } : { part: x.section }), word: x.word })));
        if (!says.length) return { commit: (g.commit = sha()) };
        // сначала сверка всех слов, потом запись: один вызов — один коммит или ни одного
        const todo = says.map((one) => {
          const r = find(g, one.record, one.shared);
          if (!r) throw new Refusal("no_doc", `записи ${one.record} в ${one.shared ? "общей папке флота" : "папке проекта"} нет: слово сказать не о чем`);
          if (one.whole) {
            if ((one.word === "yes") === !!r.whole) throw new Refusal("no_part", `запись ${one.record} ${one.word === "yes" ? "уже закреплена целиком" : "не закреплена целиком: отпускать нечего"}`);
            return { r, told: [] as Section[], word: one.word, whole: true };
          }
          // «да» — ждущей секции; «снять» — ждущей (её нет в записи) или закреплённой (она снова рабочая); без секции — все ждущие
          const told = r.sections.filter((s) => (one.section === undefined ? s.state === "ask" : s.name === one.section && (s.state === "ask" || (s.state === "fixed" && one.word === "drop"))));
          if (!told.length) throw new Refusal("no_part", one.section === undefined ? `в записи ${one.record} нет секций, которые ждут слова` : `секции ${one.section} в записи ${one.record} уже нет или слово ей не подходит: «да» — ждущей, «снять» — ждущей или закреплённой`);
          return { r, told, word: one.word, whole: false };
        });
        const commit = (g.commit = sha()), at = c.now(), who = c.ME;
        for (const { r, told, word, whole } of todo) {
          if (whole) {
            logged(g, r, { at, who, what: word === "yes" ? "yes" : "drop", text: r.name, commit, words: `целиком — ${word === "yes" ? "да" : "снять"}: запись ${r.name}` });
            if (word === "yes") r.whole = { by: who, at }; else delete r.whole;
          }
          for (const s of told) {
            logged(g, r, { at, who, what: word === "yes" ? "yes" : "drop", text: s.title, section: s, commit, words: `${word === "yes" ? "да" : "снять"}: запись ${r.name}, «${s.title}»` });
            if (word === "yes") Object.assign(s, { state: "fixed", by: who, at, commit });
            else if (s.state === "fixed") Object.assign(s, { state: "work", held: undefined });
            else r.sections = r.sections.filter((x) => x !== s);
          }
          if (r.commits.at(-1) !== commit) r.commits.push(commit);
          r.at = at;
        }
        c.changed("memory");
        return { commit };
      },
    },
  };
}
