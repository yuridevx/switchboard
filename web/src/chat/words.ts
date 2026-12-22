// Слова ленты и панели таблицами: что сказала машина → что видит человек. Незнакомое значение показывается как есть.
import { harnessOf, KIND_WORD, KINDS } from "@sb/protocol";

/** Харнес — словом своего провайдера, как на всей странице. */
export const harnessWord = (harness: string): string => { const kind = KINDS.find((k) => harnessOf(k) === harness); return kind ? KIND_WORD[kind] : harness; };

/** Конец фоновой работы словами договора: слово и тон строки. Работа, итога которой харнес не назвал (gone), строки не даёт. */
export const TASK_END: Record<string, [string, "ok" | "bad" | "wait"]> = {
  done: ["Задача завершена", "ok"],
  failed: ["Задача упала", "bad"],
  stopped: ["Задача остановлена", "wait"],
};
