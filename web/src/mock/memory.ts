// Мок флота — память проекта в git: записи папки проекта и общей папки флота, их секции и история коммитов.
// Отвечает на запросы экрана о памяти проекта (memory.*): реестр, журнал, поиск и «что получит сессия». Страницу записи
// (web/public/mock-site/record.html) мок рисует из той же записи. Файл записи текстом — text().
// Папка в git есть у проекта, чья запись называет repo; у остальных — отказ no_memory_dir.
// Записи двух больших проектов стоят на полке docs.ts: она отдаёт их в той же форме, здесь они встают за своими.
import { hasWords, type LogEntry, type MemoryDoc, Refusal, signsOf, under } from "@sb/protocol";
import { done, reply, say as told, text } from "./convo.ts";
import type { Shelf } from "./docs.ts";
import type { MockCtx } from "./screens.ts";

type H = Record<string, (f: any) => unknown>;
/** Секция: pic — рисунок, lines — короткие строки. */
type Section = { name: string; title: string; pic?: string; lines: string[] };
type Record_ = { name: string; place: string; kind: string; about: string; tags: string[]; shared?: boolean; /** час правки страницы, нарисованной рядом */ drawn?: number; /** последнее, что стало иначе */ news?: { at: number; text: string }; work: string; sections: Section[]; commits: string[]; at: number };
type Repo = { records: Record_[]; log: (LogEntry & { shared?: boolean })[] };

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

/** «Направление» «Арены». */
const ARENA_DIRECTION = {
  vision: "Герой проходит игру сам, а человек только смотрит, где стало лучше.",
  to: [{ place: "fight", text: "бой без смертей на любой карте" }, { place: "move", text: "ни одной остановки дольше минуты" }],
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
    return (repos[p.id] ??= { records: [], log: [] });
  };
  /** Запись в ветку — коммит: кто и что положил. */
  const put = (g: Repo, by: string, at: number, why: string, r: Omit<Record_, "commits" | "at">) => {
    const commit = sha();
    g.records.push({ ...r, commits: [commit], at });
    g.log.push({ id: `${commit}:${r.name}:drew`, at, doc: r.name, who: by, what: "drew", text: why, session: by, ...(r.shared ? { shared: true } : {}) });
  };

  /* ===== Папка проекта Switchboard: проект переносят в git — часть текста уже записями, остальное — документами ===== */
  {
    const sb = c.projects.find((p) => p.id === "sb");
    if (sb?.repo) {
      const g = (repos.sb = { records: [], log: [] }), T = c.T, who = "design@server";
      put(g, who, T - 3 * DAY, "дизайн памяти проекта", {
        name: "d-memory", place: "", kind: "design", about: "Текст проекта — папка в git: записи, скилы и сайты", tags: ["проект"],
        work: "Память читает и пишет машина из своего клона; служба своих копий текста не держит.\n\nПодробности переноса — в записи [Перенос проекта](page/move-plan).",
        sections: [
          { name: "one-home", title: "У текста проекта один дом — папка в git", lines: ["Запись — файл в папке проекта.", "Страница и текст для сессии — из одного файла."],
            pic: chain([["запись .md в git", "Сессия пишет файл записи в свою рабочую копию и отправляет коммит в ветку."], ["страница", "Служба читает файл из git в момент запроса и рисует страницу: копии нет."], ["сессия", "Сессия получает память сообщением: целиком в начале разговора, дальше — разницу."]]) },
          { name: "word-is-commit", title: "Комментарий человека доходит до сессии", lines: ["Человек пишет у любого места страницы.", "Сессия правит запись новым коммитом."],
            pic: chain([["комментарий у места", "Человек пишет комментарий у элемента страницы."], ["рабочая сессия", "Сессия получает его сообщением: запись, место и слова."], ["ветка памяти", "Правка уходит коммитом; остальные сессии проекта получают разницу на следующем шаге."]]) },
          { name: "no-copies", title: "Служба не хранит копий текста", lines: ["Реестр и журнал читает машина из клона.", "История записи — журнал коммитов."],
            pic: chain([["экран", "Экран спрашивает реестр проекта у службы памяти."], ["служба", "Служба сверяет участие в проекте и выбирает машину на связи; своих записей о тексте у неё нет."], ["клон на машине", "Машина читает нынешнюю ветку своего клона и отвечает."]]) },
        ],
      });
      put(g, "lead@server", T - 20 * HOUR, "направление проекта", {
        name: "direction", place: "", kind: "rules", about: "Куда идёт проект и на чём он стоит: пожелания владельца", tags: [], work: "",
        sections: [{ name: "where", title: "Куда идём", lines: ["Один человек ведёт десятки сессий с телефона.", "Страница показывает, настраивает разговор."] }, { name: "taste", title: "Как решаем", lines: ["Простое раньше полного.", "Убрать раньше, чем добавить."] }],
      });
      put(g, who, T - 2 * DAY, "порядок переноса", {
        name: "move-plan", drawn: T - 4 * DAY, news: { at: Math.floor(T / DAY - 1) * DAY, text: "прежнее удаляется только после сверки" }, place: "", kind: "design", about: "Перенос проекта в git: по записям, прежнее удаляется последним", tags: ["проект"],
        work: "Переносят агенты: документ становится записью, прежний документ убирается после сверки.",
        sections: [
          { name: "by-records", title: "Проект переносят по записям", lines: ["Экран показывает оба источника одним списком.", "Удаление прежнего — последним шагом."],
            pic: chain([["документ", "Документ прежнего реестра: живёт, пока его не перенесли."], ["запись в git", "Агент переносит текст записью в папку проекта."], ["прежнее убрано", "После сверки прежний документ убирается: источник остаётся один."]]) },
        ],
      });
      put(g, "arch@laptop", T - 30 * HOUR, "правило места «Службы»", {
        name: "services-rules", place: "services", kind: "rules", about: "Как устроены службы: состояние, записи, файлы", tags: ["проект"], work: "",
        sections: [{ name: "stateless", title: "Worker служб не держит состояния между запросами", lines: ["Записи — у объекта модуля.", "Файлы — в хранилище файлов."] }],
      });
      put(g, "arch@laptop", T - 5 * DAY, "общее правило флота", {
        name: "fleet-writing", place: "", kind: "rules", about: "Как писать записи: коротко, рисунком, с причиной", tags: [], shared: true, work: "Правило общей папки флота: действует во всех проектах.",
        sections: [{ name: "picture-first", title: "Секция — рисунок и короткие строки", lines: ["Человек читает с телефона.", "Длинный текст — в рабочей части."] }],
      });
      // сессия проекта назвала записи адресами: адрес в ленте открывает запись на экране «Документы»
      if (c.sessions["arch@laptop"]) c.emit("arch@laptop", [
        told("Перенеси дизайн памяти и план переноса в git.", T - 3 * DAY + HOUR),
        reply([text("Перенёс записями в папку проекта: дизайн — page/d-memory, порядок переноса — page/move-plan.")], T - 3 * DAY + HOUR + 40_000),
        done(T - 3 * DAY + HOUR + 41_000, 41_000),
      ]);
    }
  }

  const EMPTY: Shelf = { docs: [], sects: [], refs: [], log: [], md: () => undefined };
  /** Полка проекта без имён, занятых его записями здесь: по имени отвечает одна запись. */
  const rest = (project: unknown): Shelf => {
    const g = repo(project), s = o.shelf(String(project)) ?? EMPTY, busy = new Set(g.records.map((r) => r.name)), free = (x: string) => !busy.has(x);
    return { ...s, docs: s.docs.filter((d) => free(d.id)), sects: s.sects.filter((x) => free(x.doc)), refs: s.refs.filter((r) => free(r.from)), log: s.log.filter((e) => free(e.doc)) };
  };
  /** Файл записи текстом — то, что читает сессия. */
  const md = (r: Record_) => [
    `---\nname: ${r.name}\ndescription: ${r.about}\ntype: ${r.kind}\ntags: [${r.tags.join(", ")}]\n---`,
    ...(r.work ? [r.work] : []),
    ...r.sections.map((s) => `## ${s.title} {#${s.name}}\n${s.lines.map((l) => `- ${l}`).join("\n")}`),
  ].join("\n\n") + "\n";
  const docOf = (r: Record_): MemoryDoc => ({
    id: r.name, place: r.place, kind: r.kind, title: r.name === "direction" ? "Направление" : r.name, about: r.about, tags: r.tags,
    // у настоящего сайта записей адрес страницы — «место/имя.html»; в прототипе страницу рисует образец по имени записи
    page: `../record.html?${new URLSearchParams({ site: "sb", page: r.name })}`, hash: r.commits.at(-1)!, at: r.at, rev: r.commits.length, ...(r.drawn ? { drawn: r.drawn } : {}), ...(r.news ? { news: r.news } : {}), ...(r.shared ? { shared: true } : {}),
  });
  // страница записи в рамке спрашивает свою запись: заголовок, секции и рабочий текст — мок рисует её из того же, что отдаёт реестр
  if (typeof window !== "undefined")
    window.addEventListener("message", (e) => {
      const m = e.data as { sbAsk?: number; site?: string; record?: string } | null;
      if (m?.sbAsk == null || !m.record || !m.site) return;
      const r = repos[m.site]?.records.find((x) => x.name === m.record && !x.shared) ?? repos[m.site]?.records.find((x) => x.name === m.record);
      (e.source as Window | null)?.postMessage({ sbReply: m.sbAsk, ...(r ? {
        title: docOf(r).title, about: r.about, work: r.work, sections: r.sections.map((s) => ({ id: s.name, title: s.title, pic: s.pic ?? "", lines: s.lines })),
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
      "memory.book": (f) => {
        const g = repo(f.project), more = rest(f.project);
        return {
          ...(f.project === "arena" ? { direction: ARENA_DIRECTION } : {}), docs: [...g.records.map(docOf), ...more.docs],
          refs: [...g.records.flatMap((r) => [...new Set([...md(r).matchAll(/\]\(((?:page|at)\/[^)\s]*)\)/g)].map((m) => m[1]!))].map((to) => ({ from: r.name, to, ...(r.shared ? { shared: true } : {}) }))), ...more.refs],
        };
      },
      "memory.log": (f) => {
        const g = repo(f.project), place = f.place as string | undefined, more = rest(f.project);
        const one = f.record !== undefined || place !== undefined || f.shared !== undefined;
        const log = g.log.filter((e) => (!one || !!e.shared === !!f.shared) && (f.record !== undefined ? e.doc === f.record : place === undefined || under(place, g.records.find((r) => r.name === e.doc && !!r.shared === !!e.shared)?.place ?? "")));
        const others = f.shared ? [] : more.log.filter((e) => (f.record !== undefined ? e.doc === f.record : place === undefined || under(place, more.docs.find((d) => d.id === e.doc)?.place ?? "")));
        return { log: [...log, ...others].reverse().sort((a, b) => b.at - a.at) };
      },
      // порядок и строку машина считает сама (host-memory); мок отдаёт записи со всеми словами: сначала те, где слова в имени
      "memory.grep": (f) => {
        const g = repo(f.project), more = rest(f.project), q = String(f.q);
        const all = [...g.records.map((r) => ({ doc: r.name, title: docOf(r).title, ...(r.shared ? { shared: true } : {}), text: md(r) })), ...more.docs.map((d) => ({ doc: d.id, title: d.title, text: more.md(d.id)! }))];
        return { found: all.filter((x) => hasWords(`${x.title} ${x.text}`, q)).sort((a, b) => +hasWords(b.title, q) - +hasWords(a.title, q)).map(({ title: _, text, ...x }) => ({ ...x, line: text.split("\n").find((l) => signsOf(q).some((s) => s.test(l))) ?? "" })) };
      },
      "memory.text": (f) => {
        const g = repo(f.project), tags = Array.isArray(f.tags) ? (f.tags as string[]) : [], more = rest(f.project);
        // дословно: общей папки флота и корня проекта — всем, остальных записей — по тегам сессии; дальше индекс
        const own = g.records.filter((r) => r.shared || r.place === "" || !tags.length || r.tags.some((t) => tags.includes(t)));
        const shelf = new Set(more.docs.filter((d) => d.place === "" || d.tags?.some((t) => tags.includes(t))).map((d) => d.id));
        const rules = [...own.flatMap((r) => r.sections.map((s) => `### ${s.title} (запись ${r.name})\n${s.lines.map((l) => `- ${l}`).join("\n")}`)), ...more.sects.filter((x) => shelf.has(x.doc)).map((x) => `### ${x.text} (запись ${x.doc})`)];
        return {
          text: ["# Память проекта", "Память проекта — папка в git: записи лежат файлами в твоей рабочей копии, читай и правь их как файлы.", `## Правила\n\n${rules.join("\n\n")}`, `## Индекс\n${g.records.map((r) => `- [${r.name}](page/${r.name}) — ${r.about}`).concat(more.docs.map((d) => `- [${d.title}](page/${d.id}) — ${d.about ?? ""}`)).join("\n")}`].join("\n\n"),
        };
      },
    },
  };
}
