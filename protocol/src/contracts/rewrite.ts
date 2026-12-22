// Правила переписывания запросов к модели: форма одна — так правило хранит служба rewrite, так его читает прокси машины и проверяет rules.test.
import { Done, Empty, request, z } from "../define.ts";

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

/** Правила флота списком, в порядке применения; запись заменяет список целиком. Пишет админ со своего устройства. */
export const rewriteGet = request("rewrite.get", { owner: "rewrite", target: "service", reads: true, input: Empty, output: z.object({ rules: z.array(ProxyRule) }) });
export const rewriteSet = request("rewrite.set", { owner: "rewrite", target: "service", admin: true, deviceOnly: true, input: z.object({ rules: z.array(ProxyRule) }), output: Done });
/** Проверка правил на тексте движком правил — тем же, каким посредник машины правит запросы к модели: страница движок не повторяет.
 *  Без rules — правила флота как есть. flaws — ошибки правил по имени (негодная регулярка); hits — сколько раз сработало каждое. */
export const rulesTest = request("rules.test", {
  owner: "rewrite", target: "service",
  input: z.object({ text: z.string(), scope: RuleScope.optional(), model: z.string().optional(), rules: z.array(ProxyRule.partial().extend({ name: z.string() })).optional() }),
  output: z.object({ after: z.string(), hits: z.record(z.string(), z.number()), flaws: z.record(z.string(), z.string()) }),
});
