// Документы проекта у сессии. Четыре дела, все — про один источник текста, систему документов:
// 1. Положить и взять. Документ — один файл страницы: сессия кладёт его с диска (файл читает машина, текст в вызове не едет)
//    и берёт на правку (файл последней версии встаёт в её папку). «По слову» принимается, только если в идущий ход взято
//    сообщение человека: его слова машина берёт из самого сообщения.
// 2. Описание системы — в системном промпте сессии проекта: текст из договора документов, ставится штатной добавкой SDK.
// 3. Оглавление проекта — в начале разговора и после его сжатия или очистки. Складывает его служба документов страницами не
//    длиннее предела добавки хука; машина отдаёт каждую страницу своей добавкой. На старте процесса Claude Code хук начала
//    сессии не зовёт (опыт 30 нояб. 2026, SDK 0.3.332), поэтому первому ходу процесса оглавление даёт хук перед ходом.
// 4. Заметки об изменениях. Служба шлёт сигнал «изменилось» без данных; на ближайшей границе хода — перед ходом и после пачки
//    вызовов инструментов — машина спрашивает журнал документов после строки, которую сессия уже видела, по её подпискам.
//    Подписки и номер строки — в разделе сессии: они живут, пока жива сессия.
// Служба не ответила в предел — ход идёт без добавки, в журнале машины строка с причиной, следующая граница спросит снова.
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { DOCS_BRIEF, docGet, docList, docLog, docsChanged, docStore, type LogEntry, personOf, READ_MS, Refusal } from "@sb/protocol";
import { limited } from "../../core/clock.ts";
import type { Ctx, HostApi, Module, SessionApi } from "../../core/contract.ts";
import type { ChatApi } from "../chat/contract.ts";
import type { FilesApi } from "../files/contract.ts";

/** Предел хука у Claude Code, секунды: один вопрос службе документов с пределом чтения. */
const HOOK_S = READ_MS / 1000 + 5;
/** Сколько страниц оглавления машина отдаёт за раз: у события хука столько добавок, сколько у него обработчиков. */
export const BRIEF_SLOTS = 6;
/** Раздел сессии: на что она подписана и какую строку журнала документов уже видела. */
type Seen = { watch: string[]; line: number };

/** Заметка об изменениях — утверждениями о том, что случилось: кто, что и где это прочитать. */
export function notice(log: LogEntry[]): string {
  const lines = [...log].reverse().map((e) => {
    if (e.what === "drew") return `- Документ ${e.doc}, версия ${e.rev ?? "новая"}, ${e.who}: «${e.text}». Текст — doc_get {doc: "${e.doc}"}.`;
    if (e.what === "offer") return `- В документе ${e.doc} предложено закрепить: «${e.text}» (${e.who}).`;
    if (e.what === "yes") return `- В документе ${e.doc} закреплено словом ${e.who}: «${e.text}».`;
    if (e.what === "no") return `- В документе ${e.doc} отклонено словом ${e.who}: «${e.text}».`;
    if (e.what === "drop") return `- В документе ${e.doc} снято словом ${e.who}: «${e.text}».`;
    return `- В документе ${e.doc} исход проверки части ${e.part ?? ""}: ${e.text}.`;
  });
  return `Документы проекта изменились с оглавления или прошлой заметки:\n${lines.join("\n")}`;
}

export function make(): Module {
  let host: HostApi;
  /** сколько сигналов «изменилось» пришло по проекту: сессия спрашивает журнал, когда её счёт отстал */
  const signals = new Map<string, number>();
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
  const seenOf = (s: SessionApi): Seen => s.store<Seen>().get() ?? { watch: [], line: 0 };
  return {
    name: "host-docs",
    start(h) {
      host = h;
    },
    on: {
      changed(what) {
        // сигнал о документах проекта: сессии этого проекта спросят журнал на своей ближайшей границе хода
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

      // Подписки сессии: подписать, снять, узнать — одним вызовом; отвечает машина из раздела сессии
      "doc.watch"({ to, on, off }: { to: string; on?: string[]; off?: string[] }, ctx: Ctx) {
        const s = own(to, ctx);
        const was = seenOf(s);
        const watch = [...new Set([...was.watch, ...(on ?? [])])].filter((w) => !(off ?? []).includes(w)).sort();
        if (on?.length || off?.length) {
          s.store<Seen>().set({ ...was, watch });
          ctx.log.info("doc_watch", { callsign: to, watch });
        }
        return { watch };
      },
    },
    compose(s) {
      const project = s.spec.project;
      if (!project) return {};
      // есть ли оглавление в разговоре этого процесса: запуск процесса начинает с «нет»
      let briefed = false;
      // сколько сигналов проекта эта сессия уже отработала
      let heard = signals.get(project) ?? 0;
      // страницы оглавления одного события: их спрашивают один раз, а отдают по одной на обработчик
      let pages: Promise<string[]> | null = null, handed = 0;
      const warn = (e: unknown, what: string) => host.log.warn("docs", { callsign: s.callsign, project, word: (e as Refusal).word ?? "offline", why: `${what} — ${(e as Error).message}` });
      const load = async (): Promise<string[]> => {
        try {
          const got = await limited(host.clock, host.call(docList, { project, watch: seenOf(s).watch }), READ_MS, () => new Refusal("timeout", "служба документов не ответила в предел"));
          briefed = true;
          // оглавление — снимок на строку журнала: заметки считаются от неё
          s.store<Seen>().set({ ...seenOf(s), line: got.line });
          heard = signals.get(project) ?? 0;
          return got.docs.length || got.parts.length ? got.brief ?? [] : [];
        } catch (e) {
          warn(e, "оглавление проекта не получено");
          return [];
        }
      };
      /** Страница оглавления номер n для события: обработчиков BRIEF_SLOTS, каждый отдаёт свою; страниц больше — последняя говорит об этом. */
      const page = (event: "SessionStart" | "UserPromptSubmit", n: number) => async () => {
        const all = await (pages ??= load());
        if (++handed === BRIEF_SLOTS) (pages = null), (handed = 0);
        const text = n === BRIEF_SLOTS - 1 && all.length > BRIEF_SLOTS ? `Оглавление проекта длиннее: ещё страниц ${all.length - BRIEF_SLOTS + 1}. Оглавление места — doc_list {place}.` : all[n];
        return text ? { hookSpecificOutput: { hookEventName: event, additionalContext: text } } : {};
      };
      /** Что изменилось после строки, которую сессия видела: по её подпискам и видам «всем»; свои изменения не в счёт. */
      const news = (event: "UserPromptSubmit" | "PostToolBatch") => async () => {
        const now = signals.get(project) ?? 0;
        if (!briefed || now === heard) return {};
        try {
          const seen = seenOf(s);
          const got = await limited(host.clock, host.call(docLog, { project, after: seen.line, for: seen.watch }), READ_MS, () => new Refusal("timeout", "служба документов не ответила в предел"));
          heard = now;
          s.store<Seen>().set({ ...seen, line: got.line });
          const log = got.log.filter((e) => e.who !== s.callsign && e.session !== s.callsign);
          return log.length ? { hookSpecificOutput: { hookEventName: event, additionalContext: notice(log) } } : {};
        } catch (e) {
          warn(e, "заметка об изменениях не получена");
          return {};
        }
      };
      const slots = Array.from({ length: BRIEF_SLOTS }, (_, n) => n);
      return {
        append: DOCS_BRIEF,
        hooks: {
          // разговор начался заново — очистка или сжатие: прежнего оглавления в нём нет
          SessionStart: slots.map((n) => ({ timeout: HOOK_S, hooks: [page("SessionStart", n)] })),
          // первый ход процесса — оглавление: на старте хук начала сессии не зовётся; дальше — заметка, если был сигнал
          UserPromptSubmit: [...slots.map((n) => ({ timeout: HOOK_S, hooks: [async () => (briefed && !pages ? {} : page("UserPromptSubmit", n)())] })), { timeout: HOOK_S, hooks: [news("UserPromptSubmit")] }],
          // посреди долгого хода: заметка встаёт между пачками вызовов инструментов
          PostToolBatch: [{ timeout: HOOK_S, hooks: [news("PostToolBatch")] }],
        },
      };
    },
  };
}
