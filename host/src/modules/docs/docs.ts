// Документы проекта в памяти сессии. На старте разговора и после его сжатия или очистки сессия получает оглавление своего
// проекта: что в нём закреплено — дословно — и какие документы есть. Оглавление складывает служба документов (doc.list);
// машина только кладёт его в контекст штатным путём Claude Code — добавкой хука начала сессии. Закреплённое держит служба, а не
// эта добавка: она нужна, чтобы сессия знала о нём до работы, а не узнавала по отказу. Проект без документов оглавления не
// получает. Служба не ответила в предел — сессия идёт без оглавления, в журнале машины строка с причиной. Записей модуль не держит.
import { docList, READ_MS, Refusal } from "@sb/protocol";
import { limited } from "../../core/clock.ts";
import type { HostApi, Module } from "../../core/contract.ts";

/** Предел хука начала сессии у Claude Code, секунды: один вопрос службе документов с пределом чтения. */
const START_HOOK_S = READ_MS / 1000 + 5;

/** Оглавление с тем, как им пользоваться: одна форма у старта, сжатия и очистки разговора. */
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
      return {
        hooks: {
          // без matcher: оглавление нужно при каждом начале — старт, возобновление, очистка и сжатие разговора
          SessionStart: [{
            timeout: START_HOOK_S,
            hooks: [async () => {
              const project = s.spec.project;
              if (!project) return {};
              try {
                const got = await limited(host.clock, host.call(docList, { project }), READ_MS, () => new Refusal("timeout", "служба документов не ответила в предел"));
                if (!got.docs.length && !got.parts.length) return {};
                return { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: briefing(project, got.index) } };
              } catch (e) {
                host.log.warn("docs", { callsign: s.callsign, project, word: (e as Refusal).word ?? "offline", why: `оглавление проекта не получено — ${(e as Error).message}` });
                return {};
              }
            }],
          }],
        },
      };
    },
  };
}
