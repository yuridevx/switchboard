// Документы проекта у сессии. Два дела, оба — про один источник текста, систему документов:
// 1. Положить и взять. Документ — один файл страницы: сессия кладёт его с диска (файл читает машина, текст в вызове не едет)
//    и берёт на правку (файл последней версии встаёт в её папку). «По слову» принимается, только если в идущий ход взято
//    сообщение человека: его слова машина берёт из самого сообщения.
// 2. Живая сверка. Служба документов отвечает, что сессия должна иметь по своим тегам (ключ tags её документа): закреплённые
//    секции, скилы, строки индекса. Что сессии уже дано, машина помнит в её разделе. Сессии уходит разница — по роду содержимого:
//    закреплённое — на старте процесса в системный промпт (после описания системы документов), на ходу заметкой; скилы — папкой
//    плагина Claude Code и штатным «перечитать плагины»; индекс — в начале разговора и после сжатия целиком, страницами не
//    длиннее предела добавки хука, на ходу — заметкой строками изменившихся документов.
//    Поводы сверки: старт процесса; разговор начался заново (сжатие, очистка); сигнал службы «документы проекта изменились»;
//    у сессии сменили теги — процесс при этом тот же. На ходу сверка идёт на границе хода: перед ходом и после пачки вызовов
//    инструментов. На старте процесса Claude Code хук начала сессии не зовёт (опыт 30 нояб. 2026, SDK 0.3.332), поэтому
//    индекс первому ходу процесса даёт хук перед ходом.
// Служба не ответила в предел — сессия работает с тем, что ей дано, в журнале машины строка с причиной; следующий повод
// сверит заново: данное не менялось, значит, разница придёт вся.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { BRIEF_MAX, DOCS_BRIEF, docGet, docsChanged, docSession, type DocsFixed, type DocsLine, type DocsSkill, docStore, personOf, READ_MS, Refusal, SKILLS_PLUGIN } from "@sb/protocol";
import { limited } from "../../core/clock.ts";
import type { Ctx, HostApi, Module, SessionApi } from "../../core/contract.ts";
import type { ChatApi } from "../chat/contract.ts";
import type { FilesApi } from "../files/contract.ts";

/** Предел хука у Claude Code, секунды: один вопрос службе документов с пределом чтения. */
const HOOK_S = READ_MS / 1000 + 5;
/** Сколько страниц индекса машина отдаёт за раз: у события хука столько добавок, сколько у него обработчиков. */
export const BRIEF_SLOTS = 6;

/** Что сессия должна иметь: ответ службы документов по её тегам. */
export type Want = { prompt: DocsFixed[]; skills: DocsSkill[]; index: DocsLine[]; unknown: string[] };
/** Раздел сессии — что ей уже дано: её теги на момент сверки, закреплённые секции (когда закреплена и имя), версии скилов
 *  и версии документов индекса. Живёт, пока жива сессия, и переживает перезапуск машины. */
export type Has = { tags: string[]; parts: Record<string, { at: number; title: string }>; skills: Record<string, number>; docs: Record<string, number> };
export const NOTHING = (tags: string[]): Has => ({ tags: [...tags], parts: {}, skills: {}, docs: {} });

const same = (a: string[], b: string[]) => [...a].sort().join("\n") === [...b].sort().join("\n");
/** Текст секции без её заголовка: заголовок уже назван строкой выше. */
const bodyOf = (p: DocsFixed) => { const lines = p.text.split("\n"), at = Math.max(0, lines.findIndex((l) => /^#+ /.test(l))); return lines.filter((_, n) => n !== at); };

/** Закреплённое проекта для системного промпта: дословно, у каждой секции — её документ и тег, по которому она пришла. */
export function fixedText(prompt: DocsFixed[]): string {
  if (!prompt.length) return "";
  return [
    "## Закреплено в проекте",
    "Эти секции закреплены словом человека и действуют дословно. В скобках — документ секции: остальное в нём читай через doc_get.",
    ...prompt.map((p) => [`### ${p.title} (документ ${p.doc}${p.tag ? `, тег «${p.tag}»` : ""})`, ...bodyOf(p)].join("\n")),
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
    parts[p.part] = { at: p.at, title: p.title };
    const was = has.parts[p.part];
    if (was?.at === p.at) continue;
    fixed++;
    lines.push([`- ${was ? "Закреплённое изменено" : "Теперь действует"} (${p.tag ? `тег «${p.tag}», ` : ""}документ ${p.doc}): ${p.title}`, ...bodyOf(p).map((l) => `  ${l}`)].join("\n"));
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
  /** запись папки скилов проекта идёт по одной: сессии проекта, стартующие вместе, пишут её друг за другом */
  const writing = new Map<string, Promise<void>>();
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
  /** Папка скилов проекта переписывается целиком из ответа службы: источником она не читается. Содержимое то же — не трогается. */
  const putSkills = (project: string, skills: DocsSkill[]): Promise<void> => {
    const run = (writing.get(project) ?? Promise.resolve()).then(() => {
      const dir = skillsDir(project), want = skillFiles(skills);
      const have = existsSync(join(dir, "skills")) ? readdirSync(join(dir, "skills")).sort() : [];
      const fresh = [...want].every(([f, text]) => existsSync(join(dir, f)) && readFileSync(join(dir, f), "utf8") === text) && have.join("\n") === skills.map((k) => k.doc).sort().join("\n");
      if (fresh) return;
      rmSync(join(dir, "skills"), { recursive: true, force: true });
      for (const [f, text] of want) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), text); }
    });
    writing.set(project, run.catch(() => undefined));
    return run;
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
      changed(what) {
        // сигнал о документах проекта: сессии этого проекта сверятся на своей ближайшей границе хода
        for (const s of host.sessions()) if (s.spec.project && what === docsChanged(s.spec.project)) signals.set(s.spec.project, (signals.get(s.spec.project) ?? 0) + 1);
      },
    },
    requests: {
      // Документ — один файл: его читает машина, а не модель. Файл уходит в хранилище флота под своим хэшем, службе — имя и хэш
      async "doc.put"({ to, path, why, words, word, yes }: { to: string; path: string; why: string; words?: string; word?: boolean; yes?: string[] }, ctx: Ctx) {
        const s = own(to, ctx);
        const t0 = host.clock.now();
        const file = pathOf(s, path);
        if (!existsSync(file) || !statSync(file).isFile()) throw new Refusal("no_file", `${path}: такого файла нет`);
        const doc = basename(file).replace(/\.html?$/i, "");
        if (doc === basename(file)) throw new Refusal("bad_page", `${path}: документ — файл страницы .html`);
        // «по слову»: изменения закреплённого принимаются, только если в идущий ход взято сообщение человека; слова — из него самого
        const spoken = word ? host.module<ChatApi>("host-chat")?.word(to) : null;
        if (word && !spoken) throw new Refusal("no_word", "в идущий ход не взято сообщение человека: закреплённое меняет его слово. Предложи замену — она будет ждать слова");
        const put = await files().put(basename(file), readFileSync(file), ctx.signal);
        const said = spoken ? { who: personOf(spoken.who) ?? spoken.who, words: spoken.words } : undefined;
        const r = await host.call(docStore, { callsign: to, doc, hash: put.hash, size: put.size, why, ...(words ? { words } : {}), ...(said ? { said } : {}), ...(yes?.length ? { yes } : {}) });
        ctx.log.info("doc_put", { callsign: to, doc, rev: r.rev, size: put.size, notes: r.notes.length, ms: host.clock.now() - t0, ...(said ? { word: said.who } : {}) });
        return { doc, rev: r.rev, notes: r.notes };
      },

      // Источник документа — система: файл последней версии встаёт в папку сессии байт в байт
      async "doc.take"({ to, doc, dir }: { to: string; doc: string; dir: string }, ctx: Ctx) {
        const s = own(to, ctx);
        const project = s.spec.project;
        if (!project) throw new Refusal("no_project", "сессия без проекта: документы есть у проекта");
        const got = await host.call(docGet, { project, doc });
        if (!got.doc.hash) throw new Refusal("no_doc", `у документа ${doc} нет файла`);
        const root = pathOf(s, dir);
        mkdirSync(root, { recursive: true });
        const file = join(root, `${doc}.html`);
        await files().take(got.doc.hash, file, ctx.signal);
        ctx.log.info("doc_take", { callsign: to, doc, rev: got.doc.rev ?? 0 });
        return { path: relative(s.info.cwd, file).split(sep).join("/"), rev: got.doc.rev ?? 0 };
      },
    },
    async compose(s) {
      const project = s.spec.project;
      if (!project) return {};
      const tagsOf = () => s.spec.tags ?? [];
      const ask = (): Promise<Want> => limited(host.clock, host.call(docSession, { project, tags: tagsOf() }), READ_MS, () => new Refusal("timeout", "служба документов не ответила в предел"));
      const warn = (e: unknown, what: string) => host.log.warn("docs", { callsign: s.callsign, project, word: (e as Refusal).word ?? "offline", why: `${what} — ${(e as Error).message}` });
      const told = (why: string, t0: number, n: { fixed: number; gone?: number; skills: number; index: number }) => host.log.info("docs", { callsign: s.callsign, project, why, tags: tagsOf(), ...n, ms: host.clock.now() - t0 });

      // старт процесса: сессии ещё ничего не дано. Закреплённое встаёт в системный промпт, папка скилов называется плагином
      // в опциях запуска; индекс уйдёт первым ходом из этого же ответа
      const t0 = host.clock.now();
      const has = NOTHING(tagsOf());
      let first: Want | null = null, fixed = "";
      try {
        first = await ask();
        await putSkills(project, first.skills);
        has.parts = Object.fromEntries(first.prompt.map((p) => [p.part, { at: p.at, title: p.title }]));
        has.skills = Object.fromEntries(first.skills.map((k) => [k.doc, k.rev]));
        fixed = fixedText(first.prompt);
        for (const t of first.unknown) host.log.warn("docs", { callsign: s.callsign, project, word: "no_tag", why: `тега ${t} в словаре устава проекта нет` });
        told("start", t0, { fixed: first.prompt.length, skills: first.skills.length, index: first.index.filter((l) => l.doc).length });
      } catch (e) {
        warn(e, "сверка на старте не прошла: сессия стартует без скилов и закреплённого документов");
        // плагин называется в опциях всегда: папка должна быть, скилы в неё придут следующей сверкой
        await putSkills(project, []).catch((x: unknown) => warn(x, "папка скилов не записана"));
      }
      s.store<Has>().set(has);

      // есть ли индекс в разговоре этого процесса: запуск процесса начинает с «нет»
      let indexed = false;
      // сколько сигналов проекта эта сессия уже отработала
      let heard = signals.get(project) ?? 0;
      // страницы индекса одного события: их спрашивают один раз, а отдают по одной на обработчик
      let pages: Promise<string[]> | null = null, handed = 0;
      const load = async (): Promise<string[]> => {
        try {
          const want = first ?? (await ask());
          first = null;
          indexed = true;
          s.store<Has>().update((h) => ({ ...(h ?? NOTHING(tagsOf())), docs: Object.fromEntries(want.index.flatMap((l) => (l.doc ? [[l.doc, l.rev ?? 0]] : []))) }));
          return pagesOf(want.index);
        } catch (e) {
          warn(e, "индекс проекта не получен");
          return [];
        }
      };
      /** Страница индекса номер n для события: обработчиков BRIEF_SLOTS, каждый отдаёт свою; страниц больше — последняя говорит об этом. */
      const page = (event: "SessionStart" | "UserPromptSubmit", n: number) => async () => {
        const all = await (pages ??= load());
        if (++handed === BRIEF_SLOTS) (pages = null), (handed = 0);
        const text = n === BRIEF_SLOTS - 1 && all.length > BRIEF_SLOTS ? `Индекс проекта длиннее: ещё страниц ${all.length - BRIEF_SLOTS + 1}. Оглавление места — doc_list {place}.` : all[n];
        return text ? { hookSpecificOutput: { hookEventName: event, additionalContext: text } } : {};
      };
      /** Сверка на ходу: был сигнал о документах проекта или у сессии сменили теги — ей уходит разница. */
      const news = (event: "UserPromptSubmit" | "PostToolBatch") => async () => {
        const now = signals.get(project) ?? 0, given = s.store<Has>().get() ?? NOTHING([]), tags = tagsOf(), retag = !same(given.tags, tags);
        // индекса в разговоре ещё нет — его несут страницы этого же события; сверка придёт следующей границей
        if (!indexed || (now === heard && !retag)) return {};
        const at = host.clock.now();
        try {
          const want = await ask();
          heard = now;
          const d = diffOf(given, want, tags, s.callsign, indexed);
          if (d.skills) {
            await putSkills(project, want.skills);
            // «перечитать плагины» — документированный вызов Claude Code; ждать его внутри хука нельзя: хук держит ход
            void s.sdk("reloadPlugins").catch((e: unknown) => warn(e, "плагины не перечитаны"));
          }
          s.store<Has>().set(d.next);
          if (d.note || d.skills) told(retag ? "tags" : "changed", at, { fixed: d.fixed, gone: d.gone, skills: d.skills ? want.skills.length : 0, index: d.index });
          return d.note ? { hookSpecificOutput: { hookEventName: event, additionalContext: d.note } } : {};
        } catch (e) {
          warn(e, "сверка не прошла: сессия работает с тем, что ей дано");
          return {};
        }
      };
      const slots = Array.from({ length: BRIEF_SLOTS }, (_, n) => n);
      return {
        append: fixed ? `${DOCS_BRIEF}\n\n${fixed}` : DOCS_BRIEF,
        plugins: [{ type: "local", path: skillsDir(project) }],
        hooks: {
          // разговор начался заново — очистка или сжатие: прежнего индекса в нём нет
          SessionStart: slots.map((n) => ({ timeout: HOOK_S, hooks: [page("SessionStart", n)] })),
          // первый ход процесса — индекс: на старте хук начала сессии не зовётся; дальше — сверка, если был повод
          UserPromptSubmit: [...slots.map((n) => ({ timeout: HOOK_S, hooks: [async () => (indexed && !pages ? {} : page("UserPromptSubmit", n)())] })), { timeout: HOOK_S, hooks: [news("UserPromptSubmit")] }],
          // посреди долгого хода: заметка встаёт между пачками вызовов инструментов
          PostToolBatch: [{ timeout: HOOK_S, hooks: [news("PostToolBatch")] }],
        },
      };
    },
  };
}
