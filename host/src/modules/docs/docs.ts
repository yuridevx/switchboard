// Документы проекта в памяти сессии. В начале разговора и после его сжатия или очистки сессия получает оглавление своего
// проекта: что в нём закреплено — дословно — и какие документы есть. Оглавление складывает служба документов (doc.list);
// машина только кладёт его в контекст штатным путём Claude Code — добавкой хука. Закреплённое держит служба, а не эта добавка:
// она нужна, чтобы сессия знала о нём до работы, а не узнавала по отказу.
// Хуков два, добавка одна. Начало разговора после очистки и сжатия — хук начала сессии. На старте процесса Claude Code этот хук
// не зовёт (опыт 30 нояб. 2026, SDK 0.3.332: старт — 0 вызовов, очистка и сжатие — по одному), поэтому первому ходу процесса
// оглавление даёт хук перед ходом. Проект без документов оглавления не получает. Служба не ответила в предел — ход идёт без
// оглавления, в журнале машины строка с причиной, следующий ход спросит снова. Записей модуль не держит.
import { docList, READ_MS, Refusal } from "@sb/protocol";
import { limited } from "../../core/clock.ts";
import type { HostApi, Module } from "../../core/contract.ts";

/** Предел хука у Claude Code, секунды: один вопрос службе документов с пределом чтения. */
const HOOK_S = READ_MS / 1000 + 5;

/** Оглавление с тем, как им пользоваться: одна форма у начала разговора, его сжатия и очистки. */
export const briefing = (project: string, index: string) =>
  `Документы проекта ${project}: что закреплено и какие документы есть. Закреплённому (🔒) нельзя противоречить: изменить его может только слово человека — предложи правку в документе (doc_put, offers). Перед работой в месте проекта возьми его оглавление: doc_list {place}; документ — doc_get.\n\n${index}`;

export function make(): Module {
  let host: HostApi;
  return {
    name: "host-docs",
    start(h) {
      host = h;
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
