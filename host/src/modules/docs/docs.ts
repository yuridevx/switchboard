// Документы проекта у сессии. Два дела, оба — про один источник текста, систему документов:
// 1. Положить и взять. Документ — один файл страницы: сессия кладёт его с диска (файл читает машина, текст в вызове не едет)
//    и берёт на правку (файл последней версии встаёт в её папку). «По слову» принимается, только если в идущий ход взято
//    сообщение человека: его слова машина берёт из самого сообщения.
// 2. Живая сверка. Служба документов отвечает, что сессия должна иметь по своим тегам (ключ tags её документа): закреплённые
//    секции, скилы, строки индекса. Что сессии уже дано, машина помнит в её разделе. Сессии уходит разница — по роду содержимого:
//    закреплённое — на старте процесса в системный промпт (после описания системы документов), на ходу заметкой; скилы — папкой
//    плагина Claude Code и штатным «перечитать плагины»; индекс — в начале разговора и после сжатия целиком, страницами не
//    длиннее предела добавки, на ходу — заметкой строками изменившихся документов.
//    Поводы сверки: старт процесса; разговор начался заново (сжатие, очистка); сигнал службы «документы проекта изменились»;
//    у сессии сменили теги — процесс при этом тот же. На ход модуль подписан точками ядра: индекс — точкой «контекст начат
//    заново» (её же движок называет на первом ходе процесса), сверка — перед ходом и на границе пачки вызовов инструментов.
// Служба не ответила в предел — сессия работает с тем, что ей дано, в журнале машины строка с причиной; следующий повод
// сверит заново: данное не менялось, значит, разница придёт вся. Не ответила на старте — папка скилов проекта остаётся как
// есть (она — плагин работающих сессий проекта), а сама сессия в долгу: сверится на первой же границе хода без повода.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { BRIEF_MAX, DOCS_BRIEF, docGet, docSession, type DocsFixed, type DocsLine, type DocsSkill, docStore, personOf, READ_MS, Refusal, SKILLS_PLUGIN, type WordAt, within } from "@sb/protocol";
import type { Ctx, HostApi, Module, SessionApi } from "../../core/contract.ts";
import type { ChatApi } from "../chat/contract.ts";
import type { FilesApi } from "../files/contract.ts";

/** Предел точки, секунды: один вопрос службе документов с пределом чтения. */
const POINT_S = READ_MS / 1000 + 5;
/** Сколько добавок индекса сессия получает за раз: страниц больше — последняя добавка называет остаток. */
export const BRIEF_SLOTS = 6;

/** Что сессия должна иметь: ответ службы документов по её тегам. */
export type Want = { prompt: DocsFixed[]; skills: DocsSkill[]; index: DocsLine[]; unknown: string[] };
/** Раздел сессии — что ей уже дано: её теги на момент сверки, закреплённые секции (когда закреплена и имя), версии скилов
 *  и версии документов индекса. Живёт, пока жива сессия, и переживает перезапуск машины. */
export type Has = { tags: string[]; parts: Record<string, { at: number; title: string; /** заметка нарушения, с которой секция дана сессии */ broken?: string }>; skills: Record<string, number>; docs: Record<string, number> };
export const NOTHING = (tags: string[]): Has => ({ tags: [...tags], parts: {}, skills: {}, docs: {} });

const same = (a: string[], b: string[]) => [...a].sort().join("\n") === [...b].sort().join("\n");

/** Закреплённое проекта для системного промпта: дословно, у каждой секции — её документ и тег, по которому она пришла. */
/** Заметка нарушения секции: есть — проверка или сессия сообщила, что секция расходится с жизнью. */
const brokenOf = (p: DocsFixed): string | undefined => (p.state === "bad" ? p.note ?? "" : undefined);

export function fixedText(prompt: DocsFixed[]): string {
  if (!prompt.length) return "";
  return [
    "## Закреплено в проекте",
    "Эти секции закреплены словом человека и действуют дословно. В скобках — документ секции и имя её части: остальное в документе читай через doc_get.",
    "Видишь в работе, что секция расходится с кодом или свежим документом, — сообщи к ней: doc_check {part, state: \"bad\", note: что и где}. Секцию меняет слово человека, и о разрыве он узнаёт отсюда.",
    ...prompt.map((p) => [`### ${p.title} (документ ${p.doc}, часть ${p.part}${p.tag ? `, тег «${p.tag}»` : ""})`, ...(brokenOf(p) !== undefined ? [`Сообщено, что секция нарушена${brokenOf(p) ? `: ${brokenOf(p)}` : ""}.`] : []), ...(p.text ? [p.text] : [])].join("\n")),
  ].join("\n\n");
}

/** Индекс проекта страницами не длиннее предела добавки: строки подряд, строка длиннее страницы режется по пределу. */
export function pagesOf(index: DocsLine[]): string[] {
  const pages: string[] = [];
  let page = "";
  for (const row of index) for (let line = row.text; line; line = line.slice(BRIEF_MAX)) {
    const piece = line.slice(0, BRIEF_MAX);
    if (page && page.length + 1 + piece.length > BRIEF_MAX) { pages.push(page); page = ""; }
    page = page ? `${page}\n${piece}` : piece;
  }
  if (page) pages.push(page);
  return pages;
}

/** Разница между тем, что сессия должна иметь, и тем, что ей дано: заметка для неё, новое «дано» и числа для журнала.
 *  Свои изменения документов сессии не идут (у строки индекса подписан автор версии); о скилах модели говорит сам Claude Code,
 *  когда плагины перечитаны, — в заметку они не идут. indexed — индекс уже стоит в разговоре: без него о документах молчим,
 *  индекс придёт целиком. */
export function diffOf(has: Has, want: Want, tags: string[], self: string, indexed: boolean): { note: string; next: Has; fixed: number; gone: number; index: number; skills: boolean } {
  const lines: string[] = [];
  const retag = !same(has.tags, tags);
  if (retag) {
    lines.push(`- Теги сессии теперь: ${tags.join(", ") || "нет"}.`);
    for (const t of want.unknown) lines.push(`- Тега «${t}» в словаре устава проекта нет: по нему ничего не приходит.`);
  }
  const parts: Has["parts"] = {}, docs: Has["docs"] = {};
  let fixed = 0, gone = 0, index = 0;
  for (const p of want.prompt) {
    const broken = brokenOf(p);
    parts[p.part] = { at: p.at, title: p.title, ...(broken !== undefined ? { broken } : {}) };
    const was = has.parts[p.part];
    // исход проверки секции, которая у сессии уже есть: нарушена — с заметкой, что и где; снова держится — одной строкой
    if (was && was.broken !== broken) lines.push(broken !== undefined ? `- Закреплённое нарушено (документ ${p.doc}, часть ${p.part}): ${p.title}${broken ? ` — ${broken}` : ""}` : `- Закреплённое снова держится (документ ${p.doc}): ${p.title}`);
    if (was?.at === p.at) continue;
    fixed++;
    lines.push([`- ${was ? "Закреплённое изменено" : "Теперь действует"} (${p.tag ? `тег «${p.tag}», ` : ""}документ ${p.doc}): ${p.title}`, ...(p.text ? p.text.split("\n").map((l) => `  ${l}`) : [])].join("\n"));
  }
  for (const [id, was] of Object.entries(has.parts)) if (!parts[id]) { gone++; lines.push(`- Больше не действует: «${was.title}».`); }
  if (indexed) {
    for (const l of want.index) {
      if (!l.doc) continue;
      docs[l.doc] = l.rev ?? 0;
      const was = has.docs[l.doc];
      if (was === docs[l.doc] || l.by === self) continue;
      index++;
      lines.push(`- ${was === undefined ? "Новый в индексе" : "Изменён"}: ${l.text.replace(/^- /, "")}`);
    }
    for (const id of Object.keys(has.docs)) if (!(id in docs)) { index++; lines.push(`- Ушёл из индекса: документ ${id}.`); }
  }
  const skills = Object.fromEntries(want.skills.map((k) => [k.doc, k.rev]));
  // заметка длиннее предела добавки модели не видна целиком: остаток называется числом
  let text = "Документы проекта изменились:", shown = 0;
  for (const l of lines) { if (text.length + 1 + l.length > BRIEF_MAX - 200) break; text += `\n${l}`; shown++; }
  if (shown < lines.length) text += `\n- И ещё изменений: ${lines.length - shown}. Закреплённое места — doc_list {place}, текст документа — doc_get.`;
  return {
    note: lines.length ? text : "",
    next: { tags: [...tags], parts, skills, docs: indexed ? docs : has.docs },
    fixed, gone, index,
    skills: JSON.stringify(Object.entries(skills).sort()) !== JSON.stringify(Object.entries(has.skills).sort()),
  };
}

/** Файлы папки-плагина Claude Code со скилами проекта: манифест и по файлу на скил. Формат скила знает только машина. */
export function skillFiles(skills: DocsSkill[]): Map<string, string> {
  const files = new Map<string, string>([[join(".claude-plugin", "plugin.json"), JSON.stringify({ name: SKILLS_PLUGIN, description: "Скилы проекта из системы документов" })]]);
  for (const k of skills) files.set(join("skills", k.doc, "SKILL.md"), `---\nname: ${k.doc}\ndescription: ${JSON.stringify(k.about)}\n---\n\n${k.text}\n`);
  return files;
}

export function make(): Module {
  let host: HostApi;
  /** сколько сигналов «изменилось» пришло по проекту: сессия сверяется, когда её счёт отстал */
  const signals = new Map<string, number>();
  const signal = (project: string) => void signals.set(project, (signals.get(project) ?? 0) + 1);
  /** Положить и взять документ можно только от себя: файл лежит в папке своей сессии. */
  function own(to: string, ctx: Ctx): SessionApi {
    if (ctx.from !== to) throw new Refusal("not_self", `${to}: документ кладёт и берёт сама сессия — to должен быть твоим позывным (${ctx.from})`);
    return host.session(to)!;
  }
  /** Путь от сессии: от её папки, от домашней («~/…») или полный. */
  const pathOf = (s: SessionApi, p: string) => (p === "~" ? homedir() : p.startsWith("~/") ? join(homedir(), p.slice(2)) : isAbsolute(p) ? p : resolve(s.info.cwd, p));
  const files = (): FilesApi => {
    const api = host.module<FilesApi>("host-files");
    if (!api) throw new Refusal("no_files", "модуля файлов нет в этом Host");
    return api;
  };
  /** Папка-плагин со скилами проекта: одна на проект на этой машине. */
  const skillsDir = (project: string) => join(host.dataDir, "docs-skills", project);
  /** Папка скилов проекта переписывается целиком из ответа службы: источником она не читается. Содержимое то же — не трогается.
   *  Запись синхронная: сессии проекта, стартующие вместе, пишут её по одной. */
  const putSkills = (project: string, skills: DocsSkill[]): void => {
    const dir = skillsDir(project), want = skillFiles(skills);
    const have = existsSync(join(dir, "skills")) ? readdirSync(join(dir, "skills")).sort() : [];
    const fresh = [...want].every(([f, text]) => existsSync(join(dir, f)) && readFileSync(join(dir, f), "utf8") === text) && have.join("\n") === skills.map((k) => k.doc).sort().join("\n");
    if (fresh) return;
    rmSync(join(dir, "skills"), { recursive: true, force: true });
    for (const [f, text] of want) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), text); }
  };
  return {
    name: "host-docs",
    start(h) {
      host = h;
    },
    // теги сессии — ключ её документа: по ним служба отбирает закреплённое и индекс; каких тегов нет в уставе, называет сверка
    spec: { tags() {} },
    fill: { tags: (_doc, parent) => parent?.tags },
    on: {
      changed(c) {
        if (c.kind !== "docs" || !c.name) return;
        // сигнал о документах проекта: сессии этого проекта сверятся на своей ближайшей границе хода
        signal(c.name);
      },
      // связь принята заново: сигналы за время обрыва не догоняются — сверяются сессии всех проектов
      linked() {
        for (const project of new Set(host.sessions().map((s) => s.spec.project))) if (project) signal(project);
      },
    },
    requests: {
      // Документ — один файл: его читает машина, а не модель. Файл уходит в хранилище флота под своим хэшем, службе — имя и хэш
      async "doc.put"({ to, path, why, base, words, word, yes }: { to: string; path: string; why: string; base?: number; words?: string; word?: boolean | WordAt; yes?: string[] }, ctx: Ctx) {
        const s = own(to, ctx);
        const t0 = host.clock.now();
        const file = pathOf(s, path);
        if (!existsSync(file) || !statSync(file).isFile()) throw new Refusal("no_file", `${path}: такого файла нет`);
        const doc = basename(file).replace(/\.html?$/i, "");
        if (doc === basename(file)) throw new Refusal("bad_page", `${path}: документ — файл страницы .html`);
        // «по слову»: сообщение человека взято в идущий ход — слова из него самого; сказано другой сессии — ссылку сверяет служба по истории флота
        const cited = typeof word === "object" ? word : undefined;
        const spoken = word === true ? host.module<ChatApi>("host-chat")?.word(to) : null;
        if (word === true && !spoken) throw new Refusal("no_word", "в идущий ход не взято сообщение человека: закреплённое меняет его слово. Сказал он другой сессии — word: {session, id} с номером его сообщения; иначе предложи замену — она будет ждать слова");
        const put = await files().put(basename(file), readFileSync(file), ctx.signal);
        const said = spoken ? { who: personOf(spoken.who) ?? spoken.who, words: spoken.words } : undefined;
        // base — версия, с которой сессия взяла файл (ответ doc.take): ушёл ли документ с неё вперёд, решает служба — её отказ
        // stale с подсказкой «возьми заново» идёт сессии как есть
        const r = await host.call(docStore, { callsign: to, doc, hash: put.hash, size: put.size, why, ...(base !== undefined ? { base } : {}), ...(words ? { words } : {}), ...(said ? { said } : {}), ...(cited ? { word: cited } : {}), ...(yes?.length ? { yes } : {}) });
        ctx.log.info("doc_put", { callsign: to, doc, rev: r.rev, ...(base !== undefined ? { base } : {}), size: put.size, notes: r.notes.length, ms: host.clock.now() - t0, ...(said ? { word: said.who } : {}), ...(cited ? { word: `${cited.session}/${cited.id}` } : {}) });
        return { doc, rev: r.rev, notes: r.notes };
      },

      // Источник документа — система: файл последней версии встаёт в папку сессии байт в байт
      async "doc.take"({ to, doc, dir, rev }: { to: string; doc: string; dir: string; rev?: number }, ctx: Ctx) {
        const s = own(to, ctx);
        const project = s.spec.project;
        if (!project) throw new Refusal("no_project", "сессия без проекта: документы есть у проекта");
        // прежняя версия нужна только её файлом: текст для агента не читаем дальше первой строки
        const got = await host.call(docGet, { project, doc, ...(rev !== undefined ? { rev, lines: 1 } : {}) });
        if (!got.doc.hash) throw new Refusal("no_doc", `у документа ${doc} нет файла`);
        // папку заводит модуль файлов вместе с файлом: нет прав на неё — его отказ словом
        const root = pathOf(s, dir);
        // прежняя версия встаёт рядом под своим номером: файл <doc>.html — тот, что кладут обратно
        const file = join(root, rev !== undefined ? `${doc}.${rev}.html` : `${doc}.html`);
        await files().take(got.doc.hash, file, ctx.signal);
        ctx.log.info("doc_take", { callsign: to, doc, rev: got.doc.rev ?? 0 });
        return { path: relative(s.info.cwd, file).split(sep).join("/"), rev: got.doc.rev ?? 0 };
      },
    },
    async compose(s) {
      const project = s.spec.project;
      // сессия на памяти проекта (ключ memory): добавки к системному промпту, точек хода и плагина скилов-документов ей не идёт
      if (!project || s.spec.memory) return {};
      const tagsOf = () => s.spec.tags ?? [];
      const ask = (): Promise<Want> => within(host.call(docSession, { project, tags: tagsOf() }), READ_MS, "служба документов не ответила в предел", host.clock);
      const warn = (e: unknown, what: string) => host.log.warn("docs", { callsign: s.callsign, project, word: (e as Refusal).word ?? "offline", why: `${what} — ${(e as Error).message}` });
      const told = (why: string, t0: number, n: { fixed: number; gone?: number; skills: number; index: number }) => host.log.info("docs", { callsign: s.callsign, project, why, tags: tagsOf(), ...n, ms: host.clock.now() - t0 });

      // старт процесса: сессии ещё ничего не дано. Закреплённое встаёт в системный промпт, папка скилов называется плагином
      // в опциях запуска; индекс уйдёт первым ходом из этого же ответа.
      // Процесс пережил подмену Host (attach): добавка к промпту ему не применяется — «дано» остаётся тем, что записано в разделе
      // сессии, службу вклад не спрашивает; сессия в долгу, разницу за время подмены несёт её первый ход
      const attach = s.info.launch === "attach";
      const t0 = host.clock.now();
      const has = NOTHING(tagsOf());
      let first: Want | null = null, fixed = "";
      if (!attach) try {
        first = await ask();
        putSkills(project, first.skills);
        has.parts = Object.fromEntries(first.prompt.map((p) => [p.part, { at: p.at, title: p.title }]));
        has.skills = Object.fromEntries(first.skills.map((k) => [k.doc, k.rev]));
        fixed = fixedText(first.prompt);
        for (const t of first.unknown) host.log.warn("docs", { callsign: s.callsign, project, word: "no_tag", why: `тега ${t} в словаре устава проекта нет` });
        told("start", t0, { fixed: first.prompt.length, skills: first.skills.length, index: first.index.filter((l) => l.doc).length });
      } catch (e) {
        warn(e, "сверка на старте не прошла: сессия стартует без закреплённого документов, скилы — какие есть в папке проекта");
        // плагин называется в опциях всегда: папка должна быть. Есть — не трогается: она плагин работающих сессий проекта
        if (!existsSync(skillsDir(project))) try { putSkills(project, []); } catch (x) { warn(x, "папка скилов не записана"); }
      }
      // старт не сверился: сессия в долгу — сверится на первой же границе хода, без сигнала
      let owed = !first;
      if (!attach) s.store<Has>().set(has);

      // есть ли индекс в разговоре этого процесса: запуск процесса начинает с «нет»
      let indexed = false;
      // сколько сигналов проекта эта сессия уже отработала
      let heard = signals.get(project) ?? 0;
      /** Разница из ответа службы уходит сессии: скилы перечитываются, «дано» переписывается; заметка — если есть что сказать. */
      const settle = (want: Want, why: string, at: number): string[] => {
        const d = diffOf(s.store<Has>().get() ?? NOTHING([]), want, tagsOf(), s.callsign, indexed);
        if (d.skills) {
          putSkills(project, want.skills);
          // «перечитать плагины» — документированный вызов Claude Code; ждать его внутри точки нельзя: точка держит ход
          void s.sdk("reloadPlugins").catch((e: unknown) => warn(e, "плагины не перечитаны"));
        }
        s.store<Has>().set(d.next);
        if (d.note || d.skills) told(why, at, { fixed: d.fixed, gone: d.gone, skills: d.skills ? want.skills.length : 0, index: d.index });
        return d.note ? [d.note] : [];
      };
      /** Индекс проекта целиком: добавок не больше BRIEF_SLOTS, страниц больше — последняя добавка говорит об этом. Сессия в долгу —
       *  тот же ответ службы несёт и разницу закреплённого и скилов: второго вопроса службе нет. */
      const index = async (): Promise<string[]> => {
        try {
          const now = signals.get(project) ?? 0, at = host.clock.now();
          const want = first ?? (await ask());
          first = null;
          const late = owed ? settle(want, "start", at) : [];
          if (owed) heard = now;
          owed = false;
          indexed = true;
          s.store<Has>().update((h) => ({ ...(h ?? NOTHING(tagsOf())), docs: Object.fromEntries(want.index.flatMap((l) => (l.doc ? [[l.doc, l.rev ?? 0]] : []))) }));
          const pages = pagesOf(want.index);
          return [...(pages.length > BRIEF_SLOTS ? [...pages.slice(0, BRIEF_SLOTS - 1), `Индекс проекта длиннее: ещё страниц ${pages.length - BRIEF_SLOTS + 1}. Оглавление места — doc_list {place}.`] : pages), ...late];
        } catch (e) {
          warn(e, "индекс проекта не получен");
          return [];
        }
      };
      /** Сверка на ходу: был сигнал о документах проекта, у сессии сменили теги или старт не сверился — ей уходит разница. */
      const news = async (): Promise<string[]> => {
        const now = signals.get(project) ?? 0, given = s.store<Has>().get() ?? NOTHING([]), tags = tagsOf(), retag = !same(given.tags, tags);
        // индекса в разговоре ещё нет — сверять не с чем: он придёт целиком
        if (!indexed || (now === heard && !retag && !owed)) return [];
        const at = host.clock.now();
        try {
          const want = await ask();
          heard = now;
          const late = owed;
          owed = false;
          return settle(want, retag ? "tags" : late ? "start" : "changed", at);
        } catch (e) {
          warn(e, "сверка не прошла: сессия работает с тем, что ей дано");
          return [];
        }
      };
      return {
        append: fixed ? `${DOCS_BRIEF}\n\n${fixed}` : DOCS_BRIEF,
        plugins: [{ type: "local", path: skillsDir(project) }],
        points: {
          // разговор начался заново — очистка или сжатие — либо это первый ход процесса: индекса в контексте нет
          fresh: index,
          // индекс не дошёл (служба не ответила) — его несёт этот ход; дошёл — сверка, если был повод
          turn: () => (indexed ? news() : index()),
          // посреди долгого хода: заметка встаёт между пачками вызовов инструментов
          after: (call) => (call ? undefined : news()),
          limits: { fresh: POINT_S, turn: POINT_S, after: POINT_S },
        },
      };
    },
  };
}
