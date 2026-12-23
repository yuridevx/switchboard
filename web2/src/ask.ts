// Вопрос человеку: его вопросы, подписи действий и ответ словами — одни у карточки списка, у разговора и у итога в ленте.
import { ACTION_WORD, type Ask, type AskAction } from "@sb/protocol";

export type Q = { question: string; multiSelect?: boolean; options?: Array<{ label: string; description?: string }> };
/** Вопросы, как их задала сессия. Машина ждёт ответ под собственным текстом каждого; строка сессии несёт только первый. */
export function questionsOf(ask: Ask): Q[] {
  const asked = (ask.input as { questions?: Q[] } | undefined)?.questions;
  return ask.kind === "question" && asked?.length ? asked : [{ question: ask.text, multiSelect: ask.multi, options: ask.options?.map((o) => ({ label: o.label, description: o.about })) }];
}
/** Подписи действий: у плана свои, у разрешения свои; у вопроса, формы и входа действий этих нет. */
export const wordsOf = (kind: Ask["kind"]): Record<AskAction, string> | undefined => (kind === "permission" || kind === "plan" ? ACTION_WORD[kind] : undefined);

const DONE: Record<string, string> = { accept: "Принято", decline: "Отклонено" };
/** Ответ человека словами: выбранное и своё — у вопроса, действие и причина — у разрешения и плана. Снятый вопрос и вопрос умершего процесса — пусто. */
export function answerWords(ask: Ask, a: unknown): string {
  if (typeof a === "string") return a === "cancelled" || a === "gone" ? "" : a;
  const { answers, action, message } = (a ?? {}) as { answers?: Record<string, string>; action?: string; message?: string };
  if (answers) return Object.values(answers).join("; ");
  return [wordsOf(ask.kind)?.[action as AskAction] ?? DONE[action ?? ""], message].filter(Boolean).join(": ");
}
