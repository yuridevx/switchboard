// Документы проекта в памяти сессии. В начале разговора и после его сжатия или очистки сессия получает оглавление своего
// проекта: что в нём закреплено — дословно — и какие документы есть. Оглавление складывает служба документов (doc.list);
// машина только кладёт его в контекст штатным путём Claude Code — добавкой хука. Закреплённое держит служба, а не эта добавка:
// она нужна, чтобы сессия знала о нём до работы, а не узнавала по отказу.
// Хуков два, добавка одна. Начало разговора после очистки и сжатия — хук начала сессии. На старте процесса Claude Code этот хук
// не зовёт (опыт 30 нояб. 2026, SDK 0.3.332: старт — 0 вызовов, очистка и сжатие — по одному), поэтому первому ходу процесса
// оглавление даёт хук перед ходом. Проект без документов оглавления не получает. Служба не ответила в предел — ход идёт без
// оглавления, в журнале машины строка с причиной, следующий ход спросит снова. Записей модуль не держит.
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { docGet, docList, docStore, personOf, READ_MS, Refusal } from "@sb/protocol";
import { limited } from "../../core/clock.ts";
import type { Ctx, HostApi, Module, SessionApi } from "../../core/contract.ts";
import type { ChatApi } from "../chat/contract.ts";
import type { FilesApi } from "../files/contract.ts";

/** Предел хука у Claude Code, секунды: один вопрос службе документов с пределом чтения. */
const HOOK_S = READ_MS / 1000 + 5;

/** Оглавление с тем, как им пользоваться: одна форма у начала разговора, его сжатия и очистки. */
export const briefing = (project: string, index: string) =>
  `Документы проекта ${project}: что закреплено и какие документы есть. Закреплённому (🔒) нельзя противоречить: изменить его может только слово человека — предложи правку в документе (doc_put, offers). Перед работой в месте проекта возьми его оглавление: doc_list {place}; документ — doc_get.\n\n${index}`;

export function make(): Module {
  let host: HostApi;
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
  return {
    name: "host-docs",
    start(h) {
      host = h;
    },
    requests: {
      // Документ — один файл: его читает машина, а не модель. Файл уходит в хранилище флота под своим хэшем, службе — имя и хэш
      async "doc.put"({ to, path, why, words, word }: { to: string; path: string; why: string; words?: string; word?: boolean }, ctx: Ctx) {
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
        const r = await host.call(docStore, { callsign: to, doc, hash: put.hash, size: put.size, why, ...(words ? { words } : {}), ...(said ? { said } : {}) });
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
    compose(s) {
      // есть ли оглавление в разговоре этого процесса: запуск процесса начинает с «нет»
      let briefed = false;
      const brief = async (event: "SessionStart" | "UserPromptSubmit") => {
        const project = s.spec.project;
        if (!project) return {};
        try {
          const got = await limited(host.clock, host.call(docList, { project }), READ_MS, () => new Refusal("timeout", "служба документов не ответила в предел"));
          briefed = true;
          if (!got.docs.length && !got.parts.length) return {};
          return { hookSpecificOutput: { hookEventName: event, additionalContext: briefing(project, got.index) } };
        } catch (e) {
          host.log.warn("docs", { callsign: s.callsign, project, word: (e as Refusal).word ?? "offline", why: `оглавление проекта не получено — ${(e as Error).message}` });
          return {};
        }
      };
      return {
        hooks: {
          // разговор начался заново — очистка или сжатие: прежнего оглавления в нём нет
          SessionStart: [{ timeout: HOOK_S, hooks: [() => brief("SessionStart")] }],
          // первый ход процесса: на старте хук начала сессии не зовётся
          UserPromptSubmit: [{ timeout: HOOK_S, hooks: [async () => (briefed ? {} : brief("UserPromptSubmit"))] }],
        },
      };
    },
  };
}
