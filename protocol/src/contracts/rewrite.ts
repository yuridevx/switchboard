// Правила переписывания запросов к модели: форма одна — так правило хранит служба rewrite, так его читает прокси машины и проверяет rules.test.
import { z } from "../define.ts";

/** Где лежит текст запроса к модели: system — промпт, user, assistant, tool_result — ответ инструмента. */
export const RuleScope = z.enum(["system", "user", "assistant", "tool_result"]);
export type RuleScope = z.infer<typeof RuleScope>;
/** Правило замены текста запроса к модели — единственная форма: так оно хранится во флоте и так его читает прокси.
 *  on — выключено, только если false; models — шаблоны имени модели (* — любые знаки), пусто — все; kind regex — регулярка RE2;
 *  unit — что править: совпадение, строку, абзац или весь блок; replacement — для replace ($1 и ${имя} — группы регулярки). */
export const ProxyRule = z.object({
  name: z.string().min(1),
  on: z.boolean().optional(),
  scopes: z.array(RuleScope).min(1),
  models: z.array(z.string()).optional(),
  kind: z.enum(["literal", "regex"]),
  icase: z.boolean().optional(),
  unit: z.enum(["match", "line", "paragraph", "block"]),
  action: z.enum(["replace", "delete"]),
  pattern: z.string().min(1),
  replacement: z.string().optional(),
});
export type ProxyRule = z.infer<typeof ProxyRule>;
